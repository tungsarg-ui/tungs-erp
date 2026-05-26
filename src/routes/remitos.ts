import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';
import * as fs from 'fs';

const router = Router();

// ── Estado del remito digital ─────────────────────────────────────────────
// El remito digital requiere CAI — similar al CAE pero para remitos
// Se obtiene via WSREMv1 de ARCA con el mismo certificado

router.get('/estado', async (_req: Request, res: Response) => {
  const certOk = fs.existsSync('/var/www/tungs-erp/certs/tungs.crt');
  res.json({
    ok: certOk,
    rg: 'RG 5678/2025',
    vigente_desde: '2025-06-01',
    certificado: certOk ? 'presente' : 'pendiente — mismo cert que facturación',
    mensaje: certOk
      ? 'Remito digital listo'
      : 'Pendiente: mismo certificado que facturación ARCA'
  });
});

// ── GET /api/erp/remitos ──────────────────────────────────────────────────
router.get('/', async (req: Request, res: Response) => {
  try {
    const { estado, cliente_id, fecha_desde, fecha_hasta, limit = '50', offset = '0' } = req.query;
    const conditions: string[] = ["c.tipo = '91'"];
    const params: unknown[] = [];
    let p = 1;
    if (estado)      { conditions.push(`c.estado = $${p++}`);        params.push(estado); }
    if (cliente_id)  { conditions.push(`c.cliente_id = $${p++}`);    params.push(cliente_id); }
    if (fecha_desde) { conditions.push(`c.fecha_emision >= $${p++}`); params.push(fecha_desde); }
    if (fecha_hasta) { conditions.push(`c.fecha_emision <= $${p++}`); params.push(fecha_hasta); }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const { rows } = await pool.query(`
      SELECT c.*, pv.numero as punto_venta,
             cl.apellido_razon_soc as cliente_nombre
      FROM erp_comprobantes c
      LEFT JOIN erp_puntos_venta pv ON pv.id = c.punto_venta_id
      LEFT JOIN clientes cl ON cl.id = c.cliente_id
      ${where}
      ORDER BY c.fecha_emision DESC, c.id DESC
      LIMIT $${p++} OFFSET $${p++}
    `, [...params, parseInt(limit as string), parseInt(offset as string)]);
    const { rows: tot } = await pool.query(
      `SELECT COUNT(*) FROM erp_comprobantes c ${where}`, params
    );
    res.json({ ok: true, data: rows, total: parseInt(tot[0].count) });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// ── POST /api/erp/remitos — crear remito ──────────────────────────────────
router.post('/', requirePermiso('erp_comprobantes', 'crear'), async (req: Request, res: Response) => {
  const {
    punto_venta_id, fecha_emision, cliente_id,
    cuit_receptor, items, comprobante_id, notas
  } = req.body as {
    punto_venta_id: number;
    fecha_emision: string;
    cliente_id?: number;
    cuit_receptor?: string;
    items: { descripcion: string; cantidad: number; unidad_medida?: string }[];
    comprobante_id?: number;
    notas?: string;
  };

  if (!punto_venta_id || !items?.length) {
    res.status(400).json({ error: 'punto_venta_id e items requeridos' }); return;
  }

  const certOk = fs.existsSync('/var/www/tungs-erp/certs/tungs.crt');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Obtener punto de venta con lock
    const { rows: pvRows } = await client.query(
      `SELECT * FROM erp_puntos_venta WHERE id = $1 AND activo = true FOR UPDATE`,
      [punto_venta_id]
    );
    if (!pvRows.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Punto de venta no encontrado' }); return;
    }
    const pv = pvRows[0];
    const numero = parseInt(pv.ultimo_remito) + 1;

    // Insertar remito en erp_comprobantes tipo '91'
    const { rows: remito } = await client.query(`
      INSERT INTO erp_comprobantes (
        tipo, punto_venta_id, numero, fecha_emision,
        cliente_id, cuit_receptor,
        moneda, tipo_cambio, concepto,
        importe_neto_gravado, importe_iva, importe_total,
        estado, remito_id, created_by
      ) VALUES ('91',$1,$2,$3,$4,$5,'PES',1,1,0,0,0,$6,$7,$8)
      RETURNING *
    `, [
      punto_venta_id, numero,
      fecha_emision || new Date().toISOString().split('T')[0],
      cliente_id || null, cuit_receptor || null,
      certOk ? 'borrador' : 'borrador',
      comprobante_id || null,
      req.user.id
    ]);

    const remitoId = remito[0].id;

    // Insertar ítems del remito
    for (const item of items) {
      await client.query(`
        INSERT INTO erp_items_comprobante
          (comprobante_id, descripcion, cantidad, unidad_medida,
           precio_unitario, alicuota_iva, importe_iva, importe_total)
        VALUES ($1,$2,$3,$4,0,0,0,0)
      `, [remitoId, item.descripcion, item.cantidad, item.unidad_medida || 'UN']);
    }

    // Actualizar último número de remito
    await client.query(
      `UPDATE erp_puntos_venta SET ultimo_remito = $1 WHERE id = $2`,
      [numero, punto_venta_id]
    );

    await client.query('COMMIT');

    await auditar(
      req.user.id, 'CREAR_REMITO', 'erp_comprobantes', remitoId,
      null, { numero, cliente_id, cuit_receptor }, req.ip ?? ''
    );

    const compStr = `${String(pv.numero).padStart(4,'0')}-${String(numero).padStart(8,'0')}`;

    if (!certOk) {
      res.status(201).json({
        ok: true,
        data: { ...remito[0], comprobante: compStr },
        advertencia: 'Remito creado SIN CAI — el CAI requiere certificado ARCA (martes con contador)',
        rg: 'RG 5678/2025 — obligatorio desde junio 2025'
      });
    } else {
      // Con certificado → obtener CAI de ARCA (implementar WSREMv1)
      res.status(201).json({
        ok: true,
        data: { ...remito[0], comprobante: compStr },
        pendiente: 'Obtención de CAI via WSREMv1 — activar con certificado'
      });
    }
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release(); }
});

// ── PATCH /api/erp/remitos/:id/vincular — vincular a factura ─────────────
router.patch('/:id/vincular', requirePermiso('erp_comprobantes', 'gestionar'), async (req: Request, res: Response) => {
  const { comprobante_id } = req.body as { comprobante_id: number };
  if (!comprobante_id) { res.status(400).json({ error: 'comprobante_id requerido' }); return; }
  try {
    const { rows: antes } = await pool.query(
      'SELECT * FROM erp_comprobantes WHERE id=$1', [req.params.id]
    );
    if (!antes.length) { res.status(404).json({ error: 'Remito no encontrado' }); return; }
    await pool.query(
      `UPDATE erp_comprobantes SET remito_id=$1, updated_at=NOW() WHERE id=$2`,
      [comprobante_id, req.params.id]
    );
    await auditar(
      req.user.id, 'VINCULAR_REMITO_FACTURA', 'erp_comprobantes',
      parseInt(req.params.id),
      { remito_id: null },
      { remito_id: comprobante_id },
      req.ip ?? ''
    );
    res.json({ ok: true, mensaje: 'Remito vinculado a la factura' });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// ── PATCH /api/erp/remitos/:id/confirmar-entrega ──────────────────────────
router.patch('/:id/confirmar-entrega', requirePermiso('erp_comprobantes', 'gestionar'), async (req: Request, res: Response) => {
  try {
    await pool.query(
      `UPDATE erp_comprobantes SET estado='autorizado', updated_at=NOW() WHERE id=$1 AND tipo='91'`,
      [req.params.id]
    );
    await auditar(
      req.user.id, 'CONFIRMAR_ENTREGA_REMITO', 'erp_comprobantes',
      parseInt(req.params.id), { estado: 'borrador' }, { estado: 'autorizado' }, req.ip ?? ''
    );
    res.json({ ok: true, mensaje: 'Entrega confirmada' });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
