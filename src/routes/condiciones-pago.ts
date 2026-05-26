import { Router, Request, Response } from 'express';
import pool from '../db';
import { requireAuth } from '../middleware/auth';
const router = Router();

router.get('/', requireAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query('SELECT * FROM erp_condiciones_pago WHERE activo=true ORDER BY nombre');
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
