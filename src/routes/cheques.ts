import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { estado, tipo_instrumento, limit = '50', offset = '0' } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    if (estado) { conditions.push(`estado = $${p++}`); params.push(estado); }
    if (tipo_instrumento) { conditions.push(`tipo_instrumento = $${p++}`); params.push(tipo_instrumento); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT * FROM erp_cheques ${where} ORDER BY fecha_vencimiento ASC LIMIT $${p++} OFFSET $${p++}`,
      [...params, parseInt(limit as string), parseInt(offset as string)]
    );
    const { rows: total } = await pool.query(
      `SELECT COUNT(*) FROM erp_cheques ${where}`, params
    );
    res.json({ ok: true, data: rows, total: parseInt(total[0].count) });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.post('/', requirePermiso('erp_cheques', 'crear'), async (req: Request, res: Response) => {
  const { tipo_instrumento, tipo_operacion, banco, numero, cuit_librador,
          importe, fecha_emision, fecha_vencimiento, estado, cliente_id, echeq_id } = req.body;
  if (!importe || !fecha_vencimiento) {
    res.status(400).json({ error: 'importe y fecha_vencimiento requeridos' }); return;
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO erp_cheques
         (tipo_instrumento, tipo_operacion, banco, numero, cuit_librador,
          importe, fecha_emision, fecha_vencimiento, estado, cliente_id, echeq_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [tipo_instrumento||'fisico', tipo_operacion||'recibido', banco, numero,
       cuit_librador, importe, fecha_emision||null, fecha_vencimiento,
       estado||'en_cartera', cliente_id||null, echeq_id||null]
    );
    await auditar(req.user.id, 'CREAR_CHEQUE', 'erp_cheques', rows[0].id,
      null, { importe, banco, numero }, req.ip ?? '');
    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.patch('/:id/estado', requirePermiso('erp_cheques', 'gestionar'), async (req: Request, res: Response) => {
  const { estado, motivo } = req.body as { estado: string; motivo?: string };
  const ESTADOS_VALIDOS = ['en_cartera','depositado','rechazado','endosado','avalado','descontado','pagado','vencido'];
  if (!ESTADOS_VALIDOS.includes(estado)) {
    res.status(400).json({ error: 'Estado inválido' }); return;
  }
  try {
    const { rows: antes } = await pool.query('SELECT * FROM erp_cheques WHERE id=$1', [req.params.id]);
    if (!antes.length) { res.status(404).json({ error: 'No encontrado' }); return; }
    await pool.query('UPDATE erp_cheques SET estado=$1, updated_at=NOW() WHERE id=$2', [estado, req.params.id]);
    await auditar(req.user.id, 'CAMBIAR_ESTADO_CHEQUE', 'erp_cheques',
      parseInt(req.params.id), { estado: antes[0].estado }, { estado, motivo }, req.ip ?? '');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
