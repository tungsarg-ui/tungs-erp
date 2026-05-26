import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

// GET /api/erp/novedades-fiscales — listar todas
router.get('/', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        n.*,
        u.nombre AS creado_por_nombre
      FROM erp_novedades_fiscales n
      LEFT JOIN usuarios u ON u.id = n.created_by
      WHERE n.activo = true
      ORDER BY n.fecha_pub DESC
    `);
    res.json({ ok: true, data: rows });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// POST /api/erp/novedades-fiscales — cargar nueva norma
router.post('/', requirePermiso('erp_novedades', 'crear'), async (req: Request, res: Response) => {
  const { titulo, descripcion, url, tipo, organismo, fecha_pub, impacto } = req.body as {
    titulo: string;
    descripcion: string;
    url?: string;
    tipo?: string;
    organismo?: string;
    fecha_pub: string;
    impacto?: 'alto' | 'medio' | 'bajo';
  };

  if (!titulo || !descripcion || !fecha_pub) {
    res.status(400).json({ error: 'titulo, descripcion y fecha_pub son requeridos' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO erp_novedades_fiscales
         (titulo, descripcion, url, tipo, organismo, fecha_pub, impacto, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        titulo, descripcion, url || null,
        tipo || 'resolucion_general',
        organismo || 'ARCA',
        fecha_pub,
        impacto || 'medio',
        req.user.id
      ]
    );

    const novedad = rows[0];

    // Notificar a todos los roles relevantes
    const { rows: usuarios } = await client.query(
      `SELECT id FROM usuarios
       WHERE rol IN ('directivo','contador','administrativo','tesoreria')
       AND activo = true`
    );

    const iconos: Record<string, string> = {
      alto: '🔴', medio: '🟡', bajo: '🟢'
    };
    const icono = iconos[impacto || 'medio'];

    for (const u of usuarios) {
      await client.query(
        `INSERT INTO notificaciones
           (usuario_id, tipo, titulo, cuerpo, creado_por)
         VALUES ($1, 'legislacion', $2, $3, $4)`,
        [
          u.id,
          `${icono} Nueva norma: ${titulo.slice(0, 70)}`,
          `${descripcion}\n\nOrganismo: ${organismo || 'ARCA'}\nFecha: ${fecha_pub}\nImpacto: ${impacto || 'medio'}${url ? `\n\nVer: ${url}` : ''}`,
          req.user.id
        ]
      );
    }

    await auditar(
      req.user.id, 'CREAR_NOVEDAD_FISCAL', 'erp_novedades_fiscales',
      novedad.id, null, { titulo, impacto }, req.ip ?? ''
    );

    await client.query('COMMIT');
    res.status(201).json({ ok: true, data: novedad, notificados: usuarios.length });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: (e as Error).message });
  } finally {
    client.release();
  }
});

// DELETE /api/erp/novedades-fiscales/:id — desactivar (solo directivo)
router.delete('/:id', requirePermiso('erp_novedades', 'eliminar'), async (req: Request, res: Response) => {
  try {
    await pool.query(
      `UPDATE erp_novedades_fiscales SET activo = false WHERE id = $1`,
      [req.params.id]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
