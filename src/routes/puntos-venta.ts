import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { PuntoVenta, TipoComprobante } from '../types/erp';

const router = Router();

// Mapa tipo comprobante → columna en erp_puntos_venta
const TIPO_COLUMNA: Record<TipoComprobante, string> = {
  '01': 'ultimo_fa',   // Factura A
  '06': 'ultimo_fb',   // Factura B
  '19': 'ultimo_fe',   // Factura E (exportación)
  '03': 'ultimo_nca',  // Nota Crédito A
  '08': 'ultimo_ncb',  // Nota Crédito B
  '02': 'ultimo_nda',  // Nota Débito A
  '07': 'ultimo_ndb',  // Nota Débito B
  '91': 'ultimo_remito'
};

// GET /api/erp/puntos-venta — listar todos
router.get('/', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query<PuntoVenta>(
      `SELECT * FROM erp_puntos_venta WHERE activo = true ORDER BY numero`
    );
    res.json({ ok: true, data: rows });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// GET /api/erp/puntos-venta/:id — detalle
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query<PuntoVenta>(
      `SELECT * FROM erp_puntos_venta WHERE id = $1 AND activo = true`,
      [req.params.id]
    );
    if (!rows.length) { res.status(404).json({ error: 'Punto de venta no encontrado' }); return; }
    res.json({ ok: true, data: rows[0] });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// POST /api/erp/puntos-venta/next-number — obtener próximo número (ATÓMICO)
// Esta es la función más crítica del ERP — usa FOR UPDATE para evitar duplicados
router.post('/next-number', requirePermiso('erp_comprobantes', 'emitir'), async (req: Request, res: Response) => {
  const { punto_venta_id, tipo } = req.body as {
    punto_venta_id: number;
    tipo: TipoComprobante;
  };

  if (!punto_venta_id || !tipo) {
    res.status(400).json({ error: 'punto_venta_id y tipo son requeridos' });
    return;
  }

  const columna = TIPO_COLUMNA[tipo];
  if (!columna) {
    res.status(400).json({ error: `Tipo de comprobante inválido: ${tipo}` });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // FOR UPDATE — bloquea la fila hasta que termine la transacción
    // Garantiza que dos facturas simultáneas nunca obtengan el mismo número
    const { rows } = await client.query<PuntoVenta>(
      `SELECT * FROM erp_puntos_venta
       WHERE id = $1 AND activo = true
       FOR UPDATE`,
      [punto_venta_id]
    );

    if (!rows.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Punto de venta no encontrado' });
      return;
    }

    const pv = rows[0];
    const actual = Number(pv[columna as keyof PuntoVenta]) || 0;
    const siguiente = actual + 1;

    // Actualizar el último número usado
    await client.query(
      `UPDATE erp_puntos_venta SET ${columna} = $1 WHERE id = $2`,
      [siguiente, punto_venta_id]
    );

    await client.query('COMMIT');

    res.json({
      ok: true,
      data: {
        punto_venta: pv.numero,
        tipo,
        numero: siguiente,
        // Formato ARCA: PPPP-NNNNNNNN
        comprobante: `${String(pv.numero).padStart(4, '0')}-${String(siguiente).padStart(8, '0')}`
      }
    });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release();
  }
});

// PATCH /api/erp/puntos-venta/:id — actualizar último número (solo directivo)
// Usar solo en caso de corrección manual — queda en auditoría
router.patch('/:id', requirePermiso('erp_comprobantes', 'administrar'), async (req: Request, res: Response) => {
  const { tipo, numero } = req.body as { tipo: TipoComprobante; numero: number };

  const columna = TIPO_COLUMNA[tipo];
  if (!columna) { res.status(400).json({ error: 'Tipo inválido' }); return; }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: antes } = await client.query(
      'SELECT * FROM erp_puntos_venta WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (!antes.length) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'No encontrado' });
      return;
    }

    await client.query(
      `UPDATE erp_puntos_venta SET ${columna} = $1 WHERE id = $2`,
      [numero, req.params.id]
    );

    // Auditoría — modificar numeración es una acción crítica
    await client.query(
      `INSERT INTO erp_auditoria
         (usuario_id, accion, tabla, registro_id, datos_anteriores, datos_nuevos, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        req.user.id,
        'MODIFICAR_NUMERACION',
        'erp_puntos_venta',
        req.params.id,
        JSON.stringify({ [columna]: antes[0][columna] }),
        JSON.stringify({ [columna]: numero }),
        req.ip
      ]
    );

    await client.query('COMMIT');
    res.json({ ok: true, mensaje: 'Numeración actualizada' });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release();
  }
});

export default router;
