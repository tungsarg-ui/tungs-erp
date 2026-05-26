import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { q, deposito_id } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    if (q) { conditions.push(`producto_id ILIKE $${p++}`); params.push(`%${q}%`); }
    if (deposito_id) { conditions.push(`deposito_id = $${p++}`); params.push(deposito_id); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT * FROM erp_stock_actual ${where} ORDER BY producto_id LIMIT 200`,
      params
    );
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.post('/movimiento', requirePermiso('erp_stock', 'gestionar'), async (req: Request, res: Response) => {
  const { tipo, producto_id, deposito_id, cantidad, costo_unitario, referencia_tipo, referencia_id } = req.body;
  if (!tipo || !producto_id || !cantidad) {
    res.status(400).json({ error: 'tipo, producto_id y cantidad requeridos' }); return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO erp_movimientos_stock
         (tipo, producto_id, deposito_id, cantidad, costo_unitario, referencia_tipo, referencia_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tipo, producto_id, deposito_id||1, cantidad, costo_unitario||0, referencia_tipo||null, referencia_id||null, req.user.id]
    );
    if (tipo === 'entrada') {
      await client.query(
        `INSERT INTO erp_stock_actual (producto_id, deposito_id, cantidad, costo_promedio, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (producto_id, deposito_id) DO UPDATE SET
           costo_promedio = (
             (erp_stock_actual.cantidad * erp_stock_actual.costo_promedio + $3 * $4)
             / (erp_stock_actual.cantidad + $3)
           ),
           cantidad = erp_stock_actual.cantidad + $3,
           updated_at = NOW()`,
        [producto_id, deposito_id||1, cantidad, costo_unitario||0]
      );
    } else if (tipo === 'salida') {
      await client.query(
        `UPDATE erp_stock_actual SET cantidad = cantidad - $3, updated_at=NOW()
         WHERE producto_id=$1 AND deposito_id=$2`,
        [producto_id, deposito_id||1, cantidad]
      );
    }
    await client.query('COMMIT');
    await auditar(req.user.id, 'MOVIMIENTO_STOCK', 'erp_movimientos_stock', null,
      null, { tipo, producto_id, cantidad }, req.ip ?? '');
    res.status(201).json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally { client.release(); }
});

export default router;
