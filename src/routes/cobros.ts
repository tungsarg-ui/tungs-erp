import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

const DIAS_ACREDITACION: Record<string, number> = {
  efectivo: 0,
  transferencia: 1,
  cheque: 0,
  echeq: 0,
  tarjeta_debito: 2,
  tarjeta_credito: 18,
  mercadopago: 2,
  otro: 0
};

function fechaAcreditacion(medio: string, fecha: string, cuotas = 1): string | null {
  const dias = DIAS_ACREDITACION[medio] ?? 0;
  if (dias === 0 && cuotas === 1) return fecha;
  const d = new Date(fecha);
  d.setDate(d.getDate() + dias);
  return d.toISOString().split('T')[0];
}

// GET /api/erp/cobros
router.get('/', async (req: Request, res: Response) => {
  try {
    const { medio_pago, estado, cliente_id, fecha_desde, fecha_hasta, limit = '50', offset = '0' } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    if (medio_pago)  { conditions.push(`c.medio_pago = $${p++}`);    params.push(medio_pago); }
    if (estado)      { conditions.push(`c.estado = $${p++}`);         params.push(estado); }
    if (cliente_id)  { conditions.push(`c.cliente_id = $${p++}`);     params.push(cliente_id); }
    if (fecha_desde) { conditions.push(`c.fecha_cobro >= $${p++}`);   params.push(fecha_desde); }
    if (fecha_hasta) { conditions.push(`c.fecha_cobro <= $${p++}`);   params.push(fecha_hasta); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(`
      SELECT
        c.*,
        cl.apellido_razon_soc AS cliente_nombre,
        u.nombre AS creado_por_nombre,
        comp.tipo AS comp_tipo,
        comp.numero AS comp_numero
      FROM erp_cobros c
      LEFT JOIN clientes cl ON cl.id = c.cliente_id
      LEFT JOIN usuarios u ON u.id = c.created_by
      LEFT JOIN erp_comprobantes comp ON comp.id = c.comprobante_id
      ${where}
      ORDER BY c.fecha_cobro DESC, c.id DESC
      LIMIT $${p++} OFFSET $${p++}
    `, [...params, parseInt(limit as string), parseInt(offset as string)]);

    const { rows: tot } = await pool.query(
      `SELECT COUNT(*), SUM(importe_bruto) as total_bruto, SUM(importe_neto) as total_neto
       FROM erp_cobros c ${where}`, params
    );

    res.json({ ok: true, data: rows, total: parseInt(tot[0].count), totales: tot[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/cobros/resumen-dia — para dashboard tesorería
router.get('/resumen-dia', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        medio_pago,
        COUNT(*) as cantidad,
        SUM(importe_bruto) as bruto,
        SUM(importe_neto) as neto,
        SUM(importe_retencion) as retenciones
      FROM erp_cobros
      WHERE fecha_cobro = CURRENT_DATE
      GROUP BY medio_pago
      ORDER BY neto DESC
    `);
    const { rows: pendientes } = await pool.query(`
      SELECT COUNT(*), SUM(importe_bruto) as total
      FROM erp_cobros
      WHERE estado = 'en_transito'
        AND fecha_acreditacion_est <= CURRENT_DATE + INTERVAL '7 days'
    `);
    res.json({ ok: true, data: rows, pendientes_acreditar: pendientes[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/cobros
router.post('/', requirePermiso('erp_tesoreria', 'crear'), async (req: Request, res: Response) => {
  const {
    comprobante_id, medio_pago, importe_bruto, importe_retencion = 0,
    cuotas = 1, fecha_cobro, referencia, procesador, banco,
    cheque_id, cliente_id, notas
  } = req.body as {
    comprobante_id?: number; medio_pago: string; importe_bruto: number;
    importe_retencion?: number; cuotas?: number; fecha_cobro: string;
    referencia?: string; procesador?: string; banco?: string;
    cheque_id?: number; cliente_id?: number; notas?: string;
  };

  if (!medio_pago || !importe_bruto || !fecha_cobro) {
    res.status(400).json({ error: 'medio_pago, importe_bruto y fecha_cobro son requeridos' });
    return;
  }

  // Estado inicial según medio de pago
  const estadoInicial = ['efectivo','cheque','echeq'].includes(medio_pago)
    ? 'acreditado' : 'en_transito';

  const fechaAcred = fechaAcreditacion(medio_pago, fecha_cobro, cuotas);

  try {
    const { rows } = await pool.query(`
      INSERT INTO erp_cobros
        (comprobante_id, medio_pago, estado, importe_bruto, importe_retencion,
         cuotas, fecha_cobro, fecha_acreditacion_est, referencia,
         procesador, banco, cheque_id, cliente_id, notas, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      RETURNING *
    `, [
      comprobante_id||null, medio_pago, estadoInicial,
      importe_bruto, importe_retencion, cuotas, fecha_cobro, fechaAcred,
      referencia||null, procesador||null, banco||null,
      cheque_id||null, cliente_id||null, notas||null, req.user.id
    ]);

    await auditar(req.user.id, 'REGISTRAR_COBRO', 'erp_cobros', rows[0].id,
      null, { medio_pago, importe_bruto, fecha_cobro }, req.ip ?? '');

    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/cobros/:id/acreditar
router.patch('/:id/acreditar', requirePermiso('erp_tesoreria', 'gestionar'), async (req: Request, res: Response) => {
  try {
    const { rows: antes } = await pool.query('SELECT * FROM erp_cobros WHERE id=$1', [req.params.id]);
    if (!antes.length) { res.status(404).json({ error: 'No encontrado' }); return; }
    await pool.query(`
      UPDATE erp_cobros
      SET estado='acreditado', fecha_acreditacion_real=CURRENT_DATE, updated_at=NOW()
      WHERE id=$1
    `, [req.params.id]);
    await auditar(req.user.id, 'ACREDITAR_COBRO', 'erp_cobros',
      parseInt(req.params.id), { estado: antes[0].estado }, { estado: 'acreditado' }, req.ip ?? '');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/cobros/:id/rechazar
router.patch('/:id/rechazar', requirePermiso('erp_tesoreria', 'gestionar'), async (req: Request, res: Response) => {
  try {
    await pool.query(`
      UPDATE erp_cobros SET estado='rechazado', updated_at=NOW() WHERE id=$1
    `, [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
