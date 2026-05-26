import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

// GET /api/erp/proveedores
router.get('/', async (req: Request, res: Response) => {
  try {
    const { q, activo = 'true', limit = '50', offset = '0' } = req.query;
    const conditions: string[] = ['p.activo = $1'];
    const params: unknown[] = [activo === 'true'];
    let n = 2;
    if (q) {
      conditions.push(`(p.razon_social ILIKE $${n} OR p.cuit ILIKE $${n} OR p.nombre_fantasia ILIKE $${n})`);
      params.push(`%${q}%`); n++;
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const { rows } = await pool.query(`
      SELECT p.*,
             COUNT(DISTINCT pp.producto_id) as total_productos
      FROM erp_proveedores p
      LEFT JOIN erp_producto_proveedores pp ON pp.proveedor_id = p.id
      ${where}
      GROUP BY p.id
      ORDER BY p.razon_social
      LIMIT $${n++} OFFSET $${n++}
    `, [...params, parseInt(limit as string), parseInt(offset as string)]);

    const { rows: tot } = await pool.query(
      `SELECT COUNT(*) as total,
              COUNT(*) FILTER (WHERE activo=true) as activos,
              COUNT(*) FILTER (WHERE score_total IS NOT NULL AND score_total > 0) as con_scoring
       FROM erp_proveedores`
    );
    res.json({ ok: true, data: rows, stats: tot[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/proveedores/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT p.*,
              COUNT(DISTINCT pp.producto_id) as total_productos
       FROM erp_proveedores p
       LEFT JOIN erp_producto_proveedores pp ON pp.proveedor_id = p.id
       WHERE p.id = $1 GROUP BY p.id`,
      [req.params.id]
    );
    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }

    const { rows: contactos } = await pool.query(
      `SELECT * FROM erp_proveedor_contactos WHERE proveedor_id=$1 ORDER BY es_principal DESC`,
      [req.params.id]
    );
    const { rows: productos } = await pool.query(
      `SELECT p.nombre, p.marca, p.rubro, p.subrubro, pp.costo, pp.moneda
       FROM erp_producto_proveedores pp
       JOIN erp_productos p ON p.id = pp.producto_id
       WHERE pp.proveedor_id = $1 ORDER BY p.nombre LIMIT 100`,
      [req.params.id]
    );
    res.json({ ok: true, data: { ...rows[0], contactos, productos } });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/proveedores
router.post('/', requirePermiso('erp_proveedores', 'crear'), async (req: Request, res: Response) => {
  const b = req.body;
  try {
    const { rows } = await pool.query(`
      INSERT INTO erp_proveedores (
        razon_social, nombre_fantasia, cuit, condicion_iva, tipo,
        telefono, email, web, whatsapp,
        direccion, ciudad, provincia, cp, pais,
        moneda_habitual, plazo_pago_dias, descuento_habitual_pct,
        minimo_pedido, tiene_lista_precios, frecuencia_actualizacion,
        tiempo_entrega_dias, ciudad_despacho, modalidad_entrega, flete_incluido,
        cbu, alias_cbu, banco, certificaciones, nota_interna,
        fuente_alta, created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
        $15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,
        'manual',$30
      ) RETURNING *
    `, [
      b.razon_social, b.nombre_fantasia||null, b.cuit||null, b.condicion_iva||null,
      b.tipo||'DISTRIBUIDOR', b.telefono||null, b.email||null, b.web||null, b.whatsapp||null,
      b.direccion||null, b.ciudad||null, b.provincia||null, b.cp||null, b.pais||'Argentina',
      b.moneda_habitual||'ARS', b.plazo_pago_dias||0, b.descuento_habitual_pct||0,
      b.minimo_pedido||0, b.tiene_lista_precios||false, b.frecuencia_actualizacion||null,
      b.tiempo_entrega_dias||0, b.ciudad_despacho||null, b.modalidad_entrega||'FLETE',
      b.flete_incluido||false, b.cbu||null, b.alias_cbu||null, b.banco||null,
      b.certificaciones||null, b.nota_interna||null, req.user.id
    ]);
    await auditar(req.user.id,'CREAR_PROVEEDOR','erp_proveedores',rows[0].id,null,{razon_social:b.razon_social},req.ip??'');
    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/proveedores/:id
router.patch('/:id', requirePermiso('erp_proveedores', 'gestionar'), async (req: Request, res: Response) => {
  const b = req.body;
  const campos = Object.keys(b).filter(k => !['id','created_at','created_by','score_total'].includes(k));
  if (!campos.length) { res.status(400).json({ error: 'Sin campos para actualizar' }); return; }
  try {
    const { rows: antes } = await pool.query('SELECT * FROM erp_proveedores WHERE id=$1',[req.params.id]);
    if (!antes.length) { res.status(404).json({ error: 'No encontrado' }); return; }
    const sets = campos.map((c,i) => `${c}=$${i+1}`).join(',');
    const vals = campos.map(c => b[c]);
    await pool.query(
      `UPDATE erp_proveedores SET ${sets}, updated_at=NOW() WHERE id=$${campos.length+1}`,
      [...vals, req.params.id]
    );
    await auditar(req.user.id,'EDITAR_PROVEEDOR','erp_proveedores',parseInt(req.params.id),antes[0],b,req.ip??'');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/proveedores/:id/contactos
router.post('/:id/contactos', requirePermiso('erp_proveedores', 'gestionar'), async (req: Request, res: Response) => {
  const { nombre, cargo, telefono, email, whatsapp, es_principal, notas } = req.body;
  try {
    if (es_principal) {
      await pool.query('UPDATE erp_proveedor_contactos SET es_principal=false WHERE proveedor_id=$1',[req.params.id]);
    }
    const { rows } = await pool.query(
      `INSERT INTO erp_proveedor_contactos (proveedor_id,nombre,cargo,telefono,email,whatsapp,es_principal,notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.params.id,nombre,cargo||null,telefono||null,email||null,whatsapp||null,es_principal||false,notas||null]
    );
    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/proveedores/:id/scoring
router.patch('/:id/scoring', requirePermiso('erp_proveedores', 'gestionar'), async (req: Request, res: Response) => {
  const { score_cumplimiento, score_calidad, score_precio, score_financiero } = req.body;
  try {
    await pool.query(
      `UPDATE erp_proveedores SET
         score_cumplimiento=$1, score_calidad=$2,
         score_precio=$3, score_financiero=$4, updated_at=NOW()
       WHERE id=$5`,
      [score_cumplimiento||0, score_calidad||0, score_precio||0, score_financiero||0, req.params.id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
