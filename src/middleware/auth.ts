import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import pool from '../db';

interface JWTPayload {
  id: number;
  rol: string;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization || '';
    const token  = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) { res.status(401).json({ error: 'Token requerido' }); return; }

    const payload = jwt.verify(token, process.env.JWT_SECRET!) as JWTPayload;

    const { rows } = await pool.query(
      'SELECT id, nombre, email, rol, activo FROM usuarios WHERE id=$1 AND activo=true',
      [payload.id]
    );
    if (!rows.length) { res.status(401).json({ error: 'Usuario inválido' }); return; }

    req.user = rows[0];
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido o expirado' });
  }
}

export function requirePermiso(modulo: string, accion: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (req.user.rol === 'directivo') { next(); return; }

      const { rows } = await pool.query(
        `SELECT 1 FROM permisos
         WHERE rol=$1 AND modulo=$2 AND accion=$3 AND activo=true
         UNION
         SELECT 1 FROM usuarios_permisos_extra
         WHERE usuario_id=$4 AND modulo=$2 AND accion=$3 AND activo=true
         LIMIT 1`,
        [req.user.rol, modulo, accion, req.user.id]
      );
      if (!rows.length) { res.status(403).json({ error: 'Sin permiso' }); return; }
      next();
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  };
}
