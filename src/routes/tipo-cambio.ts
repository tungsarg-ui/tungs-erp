import { Router, Request, Response } from 'express';
import { getTipoCambioBNA, getTipoCambioDiaHabilAnterior } from '../services/tipo-cambio';
import pool from '../db';

const router = Router();

// GET /api/erp/tipo-cambio/hoy
router.get('/hoy', async (_req: Request, res: Response) => {
  try {
    const tc = await getTipoCambioBNA();
    res.json({ ok: true, data: tc });
  } catch (e) {
    res.status(503).json({ error: (e as Error).message });
  }
});

// GET /api/erp/tipo-cambio/dia-habil-anterior (para Factura E)
router.get('/dia-habil-anterior', async (_req: Request, res: Response) => {
  try {
    const tc = await getTipoCambioDiaHabilAnterior();
    res.json({ ok: true, data: tc });
  } catch (e) {
    res.status(503).json({ error: (e as Error).message });
  }
});

// GET /api/erp/tipo-cambio/historial
router.get('/historial', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM erp_tipo_cambio_hist
       ORDER BY fecha DESC LIMIT 30`
    );
    res.json({ ok: true, data: rows });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
