import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso, requireAuth } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';
import {
  TipoComprobante, EstadoComprobante, Moneda,
  Comprobante, ItemComprobante
} from '../types/erp';

const router = Router();

// Tipos válidos por letra de receptor
const TIPOS_FA: TipoComprobante[] = ['01', '02', '03']; // A — RI
const TIPOS_FB: TipoComprobante[] = ['06', '07', '08']; // B — consumidor
const TIPOS_FE: TipoComprobante[] = ['19'];              // E — exportación

// Países válidos para FE (ISO 3166-1 alpha-3)
const MONEDAS_VALIDAS: Moneda[] = ['PES', 'USD', 'EUR'];

interface CrearComprobanteBody {
  tipo: TipoComprobante;
  punto_venta_id: number;
  fecha_emision: string;
  cliente_id?: number;
  cuit_receptor?: string;
  condicion_iva_receptor?: string;
  moneda?: Moneda;
  tipo_cambio?: number;
  pais_destino?: string;        // Obligatorio para FE
  concepto?: number;
  importe_neto_gravado: number;
  importe_neto_no_gravado?: number;
  importe_exento?: number;
  alicuota_iva?: number;
  otros_impuestos?: number;
  items: ItemComprobante[];
  dux_origen?: boolean;
}

// ── GET /api/erp/comprobantes ─────────────────────────────────────────────
router.get('/', async (req: Request, res: Response) => {
  try {
    const {
      tipo, estado, cliente_id, cuit,
      fecha_desde, fecha_hasta,
      dux_origen, limit = '50', offset = '0'
    } = req.query;

    const conditions: string[] = [];
    const params: unknown[] = [];
    let p = 1;

    if (tipo)        { conditions.push(`c.tipo = $${p++}`);           params.push(tipo); }
    if (estado)      { conditions.push(`c.estado = $${p++}`);         params.push(estado); }
    if (cliente_id)  { conditions.push(`c.cliente_id = $${p++}`);     params.push(cliente_id); }
    if (cuit)        { conditions.push(`c.cuit_receptor = $${p++}`);  params.push(cuit); }
    if (fecha_desde) { conditions.push(`c.fecha_emision >= $${p++}`); params.push(fecha_desde); }
    if (fecha_hasta) { conditions.push(`c.fecha_emision <= $${p++}`); params.push(fecha_hasta); }
    if (dux_origen !== undefined) {
      conditions.push(`c.dux_origen = $${p++}`);
      params.push(dux_origen === 'true');
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await pool.query(
      `SELECT
         c.id, c.tipo, c.numero, c.estado,
         c.fecha_emision, c.cae, c.cae_vencimiento,
         c.cuit_receptor, c.moneda, c.tipo_cambio,
         c.importe_neto_gravado, c.importe_iva, c.importe_total,
         c.email_enviado, c.wa_enviado, c.dux_origen,
         c.pais_destino, c.es_fce,
         pv.numero AS punto_venta,
         cl.apellido_razon_soc AS cliente_nombre,
         u.nombre AS creado_por
       FROM erp_comprobantes c
       LEFT JOIN erp_puntos_venta pv ON pv.id = c.punto_venta_id
       LEFT JOIN clientes cl ON cl.id = c.cliente_id
       LEFT JOIN usuarios u ON u.id = c.created_by
       ${where}
       ORDER BY c.fecha_emision DESC, c.id DESC
       LIMIT $${p++} OFFSET $${p++}`,
      [...params, parseInt(limit as string), parseInt(offset as string)]
    );

    const { rows: total } = await pool.query(
      `SELECT COUNT(*) FROM erp_comprobantes c ${where}`,
      params
    );

    res.json({ ok: true, data: rows, total: parseInt(total[0].count) });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ── GET /api/erp/comprobantes/:id ────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         c.*,
         pv.numero AS punto_venta,
         cl.apellido_razon_soc AS cliente_nombre,
         cl.cuit AS cliente_cuit
       FROM erp_comprobantes c
       LEFT JOIN erp_puntos_venta pv ON pv.id = c.punto_venta_id
       LEFT JOIN clientes cl ON cl.id = c.cliente_id
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }

    const { rows: items } = await pool.query(
      `SELECT * FROM erp_items_comprobante WHERE comprobante_id = $1 ORDER BY id`,
      [req.params.id]
    );

    res.json({ ok: true, data: { ...rows[0], items } });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// ── POST /api/erp/comprobantes — crear borrador ───────────────────────────
router.post('/', requirePermiso('erp_comprobantes', 'crear'), async (req: Request, res: Response) => {
  const body = req.body as CrearComprobanteBody;

  // ── Validaciones de negocio ───────────────────────────────────────────
  if (!body.tipo || !body.punto_venta_id || !body.fecha_emision) {
    res.status(400).json({ error: 'tipo, punto_venta_id y fecha_emision son requeridos' });
    return;
  }

  // FA solo a RI con CUIT
  if (TIPOS_FA.includes(body.tipo) && !body.cuit_receptor) {
    res.status(400).json({ error: 'Factura A requiere CUIT del receptor' });
    return;
  }

  // FE requiere país destino
  if (TIPOS_FE.includes(body.tipo)) {
    if (!body.pais_destino) {
      res.status(400).json({ error: 'Factura E requiere país de destino' });
      return;
    }
    const esTDF = body.pais_destino === '250'; // Tierra del Fuego — Ley 19.640
    if (!esTDF) {
      // Exportación al exterior → moneda extranjera + tipo de cambio BNA obligatorios
      if (!body.moneda || body.moneda === 'PES') {
        res.status(400).json({ error: 'Factura E al exterior requiere moneda extranjera (USD, EUR, etc)' });
        return;
      }
      if (!body.tipo_cambio || body.tipo_cambio <= 0) {
        res.status(400).json({ error: 'Factura E al exterior requiere tipo de cambio BNA del día hábil anterior' });
        return;
      }
    } else {
      // TDF → pesos, tipo de cambio no se informa al WSFEXv1
      body.moneda = 'PES';
      body.tipo_cambio = 1;
    }
  }

  if (body.moneda && !MONEDAS_VALIDAS.includes(body.moneda)) {
    res.status(400).json({ error: `Moneda inválida: ${body.moneda}` });
    return;
  }

  if (!body.items || body.items.length === 0) {
    res.status(400).json({ error: 'El comprobante debe tener al menos un ítem' });
    return;
  }

  // ── Cálculos ─────────────────────────────────────────────────────────
  const alicuota = body.alicuota_iva ?? 21;
  const netoGravado = body.importe_neto_gravado;
  const netoNoGravado = body.importe_neto_no_gravado ?? 0;
  const exento = body.importe_exento ?? 0;
  const otrosImp = body.otros_impuestos ?? 0;

  // FE → IVA 0% (exportación)
  const importeIva = TIPOS_FE.includes(body.tipo) ? 0 : netoGravado * (alicuota / 100);
  const importeTotal = netoGravado + netoNoGravado + exento + importeIva + otrosImp;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── Obtener próximo número (atómico) ─────────────────────────────
    const { rows: pvRows } = await client.query(
      `SELECT * FROM erp_puntos_venta WHERE id = $1 AND activo = true FOR UPDATE`,
      [body.punto_venta_id]
    );
    if (!pvRows.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Punto de venta no encontrado' });
      return;
    }

    const TIPO_COLUMNA: Record<TipoComprobante, string> = {
      '01': 'ultimo_fa', '06': 'ultimo_fb', '19': 'ultimo_fe',
      '03': 'ultimo_nca', '08': 'ultimo_ncb',
      '02': 'ultimo_nda', '07': 'ultimo_ndb', '91': 'ultimo_remito'
    };
    const columna = TIPO_COLUMNA[body.tipo];
    const numero = Number(pvRows[0][columna]) + 1;

    await client.query(
      `UPDATE erp_puntos_venta SET ${columna} = $1 WHERE id = $2`,
      [numero, body.punto_venta_id]
    );

    // ── Insertar comprobante ──────────────────────────────────────────
    const { rows: comp } = await client.query<Comprobante>(
      `INSERT INTO erp_comprobantes (
         tipo, punto_venta_id, numero, fecha_emision,
         cliente_id, cuit_receptor, condicion_iva_receptor,
         moneda, tipo_cambio, pais_destino, concepto,
         importe_neto_gravado, importe_neto_no_gravado, importe_exento,
         alicuota_iva, importe_iva, importe_total, otros_impuestos,
         estado, dux_origen, created_by
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
         $12,$13,$14,$15,$16,$17,$18,
         'borrador',$19,$20
       ) RETURNING *`,
      [
        body.tipo, body.punto_venta_id, numero, body.fecha_emision,
        body.cliente_id ?? null, body.cuit_receptor ?? null,
        body.condicion_iva_receptor ?? null,
        body.moneda ?? 'PES',
        body.tipo_cambio ?? 1,
        body.pais_destino ?? null,
        body.concepto ?? 1,
        netoGravado, netoNoGravado, exento,
        alicuota, importeIva, importeTotal, otrosImp,
        body.dux_origen ?? false,
        req.user.id
      ]
    );

    const comprobante = comp[0];

    // ── Insertar ítems ────────────────────────────────────────────────
    for (const item of body.items) {
      const itemIva = item.cantidad * item.precio_unitario * ((item.alicuota_iva ?? alicuota) / 100);
      const itemTotal = item.cantidad * item.precio_unitario + itemIva;
      await client.query(
        `INSERT INTO erp_items_comprobante
           (comprobante_id, descripcion, cantidad, unidad_medida,
            precio_unitario, alicuota_iva, importe_iva, importe_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          comprobante.id, item.descripcion, item.cantidad,
          item.unidad_medida ?? 'UN', item.precio_unitario,
          item.alicuota_iva ?? alicuota, itemIva, itemTotal
        ]
      );
    }

    await client.query('COMMIT');

    await auditar(
      req.user.id, 'CREAR_COMPROBANTE', 'erp_comprobantes',
      comprobante.id, null,
      { tipo: body.tipo, numero, total: importeTotal },
      req.ip ?? ''
    );

    res.status(201).json({
      ok: true,
      data: {
        ...comprobante,
        comprobante_str: `${String(pvRows[0].numero).padStart(4,'0')}-${String(numero).padStart(8,'0')}`
      }
    });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release();
  }
});

// ── POST /api/erp/comprobantes/:id/anular ────────────────────────────────
router.post('/:id/anular', requirePermiso('erp_comprobantes', 'anular'), async (req: Request, res: Response) => {
  // Solo directivo puede anular — requirePermiso lo garantiza
  const { motivo } = req.body as { motivo: string };
  if (!motivo || motivo.trim().length < 10) {
    res.status(400).json({ error: 'Se requiere un motivo de al menos 10 caracteres' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<Comprobante>(
      `SELECT * FROM erp_comprobantes WHERE id = $1 FOR UPDATE`,
      [req.params.id]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'No encontrado' });
      return;
    }

    const comp = rows[0];
    if (comp.estado === 'anulado') {
      await client.query('ROLLBACK');
      res.status(400).json({ error: 'El comprobante ya está anulado' });
      return;
    }
    if (comp.estado === 'autorizado' && comp.cae) {
      // Comprobante con CAE — advertencia crítica
      // En ARCA no existe anulación electrónica real — se hace nota de crédito
      await client.query('ROLLBACK');
      res.status(400).json({
        error: 'Comprobante con CAE no se puede anular directamente. Emitir Nota de Crédito.',
        cae: comp.cae
      });
      return;
    }

    await client.query(
      `UPDATE erp_comprobantes SET estado = 'anulado', updated_at = NOW() WHERE id = $1`,
      [req.params.id]
    );

    await auditar(
      req.user.id, 'ANULAR_COMPROBANTE', 'erp_comprobantes',
      comp.id,
      { estado: comp.estado, cae: comp.cae },
      { estado: 'anulado', motivo },
      req.ip ?? ''
    );

    await client.query('COMMIT');
    res.json({ ok: true, mensaje: 'Comprobante anulado' });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release();
  }
});

export default router;

// ── POST /api/erp/comprobantes/:id/cobro ─────────────────────────────────
router.post('/:id/cobro', requireAuth, async (req: Request, res: Response) => {
  const { cobrado } = req.body as { cobrado: boolean };
  try {
    await pool.query(
      `UPDATE erp_comprobantes SET cobrado=$1, fecha_cobro=$2 WHERE id=$3`,
      [cobrado, cobrado ? new Date() : null, req.params.id]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});
