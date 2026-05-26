import { Router, Request, Response } from 'express';
import pool from '../db';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { requireAuth } from '../middleware/auth';
const router = Router();

router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body as { email: string; password: string };
  if (!email || !password) { res.status(400).json({ error: 'Email y contraseña requeridos' }); return; }
  try {
    const { rows } = await pool.query(
      'SELECT id, nombre, email, password, rol, activo FROM usuarios WHERE email=$1',
      [email.toLowerCase().trim()]
    );
    if (!rows.length || !rows[0].activo) { res.status(401).json({ error: 'Credenciales incorrectas' }); return; }
    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) { res.status(401).json({ error: 'Credenciales incorrectas' }); return; }
    const token = jwt.sign({ id: user.id, rol: user.rol }, process.env.JWT_SECRET!, { expiresIn: '8h' });
    await pool.query('UPDATE usuarios SET ultimo_login=NOW() WHERE id=$1', [user.id]);
    res.json({ token, user: { id: user.id, nombre: user.nombre, email: user.email, rol: user.rol } });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  res.json({ user: req.user });
});

router.post('/cambiar-password', requireAuth, async (req: Request, res: Response) => {
  const { password_actual, password_nuevo } = req.body as { password_actual: string; password_nuevo: string };
  if (!password_actual || !password_nuevo) { res.status(400).json({ error: 'Faltan campos' }); return; }
  if (password_nuevo.length < 4) { res.status(400).json({ error: 'La contraseña debe tener al menos 4 caracteres' }); return; }
  try {
    const { rows } = await pool.query('SELECT password FROM usuarios WHERE id=$1', [(req as any).user.id]);
    if (!rows.length) { res.status(404).json({ error: 'Usuario no encontrado' }); return; }
    const valid = await bcrypt.compare(password_actual, rows[0].password);
    if (!valid) { res.status(401).json({ error: 'Contraseña actual incorrecta' }); return; }
    const hash = await bcrypt.hash(password_nuevo, 10);
    await pool.query('UPDATE usuarios SET password=$1 WHERE id=$2', [hash, (req as any).user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
