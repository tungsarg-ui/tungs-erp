import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';
import * as fs from 'fs';

const router = Router();

router.get('/estado', async (_req: Request, res: Response) => {
  const certOk = fs.existsSync('/var/www/tungs-erp/certs/tungs.crt');
  const csrOk  = fs.existsSync('/var/www/tungs-erp/certs/tungs.csr');
  res.json({
    ok: certOk,
    cuit: process.env.ARCA_CUIT || 'no configurado',
    env: process.env.ARCA_ENV || 'homologacion',
    certificado: certOk ? 'presente' : 'pendiente',
    csr_generado: csrOk,
    mensaje: certOk ? 'ARCA listo' : 'Pendiente: contador debe presentar CSR en ARCA'
  });
});

router.get('/ultimo-nro/:pv/:tipo', requirePermiso('erp_comprobantes', 'ver'), async (req: Request, res: Response) => {
  try {
    const pvNum = parseInt(req.params.pv);
    const tipo  = req.params.tipo.padStart(2, '0');
    const { rows } = await pool.query(
      `SELECT MAX(numero) as ultimo FROM erp_comprobantes
       WHERE tipo = $1 AND punto_venta_id = (SELECT id FROM erp_puntos_venta WHERE numero = $2)`,
      [tipo, pvNum]
    );
    const ultimo = parseInt(rows[0]?.ultimo || '0');
    res.json({ ok: true, ultimo, siguiente: ultimo + 1 });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.post('/emitir', requirePermiso('erp_comprobantes', 'emitir'), async (_req: Request, res: Response) => {
  const certOk = fs.existsSync('/var/www/tungs-erp/certs/tungs.crt');
  if (!certOk) {
    res.status(503).json({
      error: 'Certificado ARCA pendiente',
      detalle: 'El contador presenta el CSR en ARCA y devuelve el .crt',
      csr_listo: true,
      accion: 'Reunion con contador el martes'
    });
    return;
  }
  res.status(501).json({ error: 'Activar con certificado' });
});

router.post('/activar-crt', requirePermiso('erp_comprobantes', 'administrar'), async (req: Request, res: Response) => {
  const { crt_content, cuit, punto_venta } = req.body as { crt_content: string; cuit: string; punto_venta: number };
  if (!crt_content || !cuit) { res.status(400).json({ error: 'crt_content y cuit requeridos' }); return; }
  try {
    fs.writeFileSync('/var/www/tungs-erp/certs/tungs.crt', crt_content);
    let env = fs.readFileSync('/var/www/tungs-erp/.env', 'utf8');
    env = env.replace(/ARCA_CUIT=.*/, `ARCA_CUIT=${cuit}`);
    if (punto_venta) env = env.replace(/ARCA_PUNTO_VENTA=.*/, `ARCA_PUNTO_VENTA=${punto_venta}`);
    fs.writeFileSync('/var/www/tungs-erp/.env', env);
    await auditar(req.user.id, 'ACTIVAR_CERT_ARCA', 'sistema', null, null, { cuit, punto_venta }, req.ip ?? '');
    res.json({ ok: true, mensaje: 'Certificado activado — ejecutar: pm2 restart tungs-erp' });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
