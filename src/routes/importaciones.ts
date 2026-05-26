import { Router, Request, Response } from 'express';
const router = Router();
router.get('/', (_req: Request, res: Response) => {
  res.json({ modulo: 'importaciones', status: 'en construccion' });
});
export default router;
