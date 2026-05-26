import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

// GET /api/erp/productos
router.get('/', async (req: Request, res: Response) => {
  try {
    const {
      q, rubro, subrubro, marca, proveedor_id,
      sin_rubro, activo = 'true',
      limit = '50', offset = '0'
    } = req.query;

    const conditions: string[] = ['p.activo = $1'];
    const params: unknown[] = [activo === 'true'];
    let n = 2;

    if (q) {
      conditions.push(`(p.nombre ILIKE $${n} OR p.codigo_dux ILIKE $${n} OR p.codigo_tungs ILIKE $${n} OR p.marca ILIKE $${n})`);
      params.push(`%${q}%`); n++;
    }
    if (rubro)       { conditions.push(`p.rubro = $${n++}`);    params.push(rubro); }
    if (subrubro)    { conditions.push(`p.subrubro = $${n++}`); params.push(subrubro); }
    if (marca)       { conditions.push(`p.marca ILIKE $${n++}`); params.push(`%${marca}%`); }
    if (sin_rubro === 'true') { conditions.push(`p.rubro IS NULL`); }
    if (proveedor_id) {
      conditions.push(`EXISTS (SELECT 1 FROM erp_producto_proveedores pp WHERE pp.producto_id=p.id AND pp.proveedor_id=$${n++})`);
      params.push(proveedor_id);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;

    const { rows } = await pool.query(`
      SELECT p.*,
             pp.proveedor_nombre,
             pv.razon_social as proveedor_razon_social
      FROM erp_productos p
      LEFT JOIN erp_producto_proveedores pp ON pp.producto_id = p.id AND pp.es_principal = true
      LEFT JOIN erp_proveedores pv ON pv.id = pp.proveedor_id
      ${where}
      ORDER BY p.nombre
      LIMIT $${n++} OFFSET $${n++}
    `, [...params, parseInt(limit as string), parseInt(offset as string)]);

    const { rows: tot } = await pool.query(
      `SELECT COUNT(*) as total,
              COUNT(rubro) as con_rubro,
              COUNT(*) - COUNT(rubro) as sin_rubro
       FROM erp_productos p ${where}`,
      params.slice(0, n - 3)
    );

    res.json({ ok: true, data: rows, stats: tot[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/productos/rubros — listado de rubros con cantidad
router.get('/rubros', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT rubro, COUNT(*) as cantidad
      FROM erp_productos
      WHERE activo = true AND rubro IS NOT NULL
      GROUP BY rubro ORDER BY rubro
    `);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/productos/marcas
router.get('/marcas', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT marca, COUNT(*) as cantidad
      FROM erp_productos
      WHERE activo = true AND marca IS NOT NULL
      GROUP BY marca ORDER BY cantidad DESC LIMIT 100
    `);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/productos/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.*,
             json_agg(DISTINCT jsonb_build_object(
               'id', pp.id,
               'proveedor_nombre', pp.proveedor_nombre,
               'proveedor_id', pp.proveedor_id,
               'codigo_proveedor', pp.codigo_proveedor,
               'costo', pp.costo,
               'moneda', pp.moneda,
               'es_principal', pp.es_principal
             )) FILTER (WHERE pp.id IS NOT NULL) as proveedores,
             json_agg(DISTINCT jsonb_build_object(
               'url', pi.url,
               'orden', pi.orden,
               'principal', pi.principal
             )) FILTER (WHERE pi.id IS NOT NULL) as imagenes
      FROM erp_productos p
      LEFT JOIN erp_producto_proveedores pp ON pp.producto_id = p.id
      LEFT JOIN erp_producto_imagenes pi ON pi.producto_id = p.id
      WHERE p.id = $1
      GROUP BY p.id
    `, [req.params.id]);

    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }

    // Stock actual
    const { rows: stock } = await pool.query(`
      SELECT sa.*, d.nombre as deposito_nombre
      FROM erp_stock_actual sa
      LEFT JOIN erp_depositos d ON d.id = sa.deposito_id
      WHERE sa.producto_id = $1
    `, [req.params.id]).catch(() => ({ rows: [] }));

    res.json({ ok: true, data: { ...rows[0], stock } });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/productos/:id
router.patch('/:id', requirePermiso('erp_productos', 'gestionar'), async (req: Request, res: Response) => {
  const b = req.body;
  const CAMPOS_PERMITIDOS = [
    'nombre','descripcion','marca','rubro','subrubro','tipo_producto',
    'unidad_medida','unidades_por_bulto','porcentaje_iva','codigo_barra',
    'costo_base','costo_total','stock_minimo','stock_ideal',
    'stockeable','acepta_stock_negativo','disponible_para',
    'rack','estanteria','posicion','deposito_id',
    'publicado_web','slug_url','palabras_clave','descripcion_web',
    'disponible_venta_movil','requiere_autorizacion',
    'origen_pais','nota_interna','activo'
  ];
  const campos = Object.keys(b).filter(k => CAMPOS_PERMITIDOS.includes(k));
  if (!campos.length) { res.status(400).json({ error: 'Sin campos válidos' }); return; }

  try {
    const { rows: antes } = await pool.query('SELECT * FROM erp_productos WHERE id=$1', [req.params.id]);
    if (!antes.length) { res.status(404).json({ error: 'No encontrado' }); return; }

    const sets = campos.map((c, i) => `${c}=$${i+1}`).join(',');
    await pool.query(
      `UPDATE erp_productos SET ${sets}, updated_at=NOW() WHERE id=$${campos.length+1}`,
      [...campos.map(c => b[c]), req.params.id]
    );
    await auditar(req.user.id, 'EDITAR_PRODUCTO', 'erp_productos',
      parseInt(req.params.id), antes[0], b, req.ip ?? '');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/productos/:id/proveedor — agregar proveedor al producto
router.post('/:id/proveedor', requirePermiso('erp_productos', 'gestionar'), async (req: Request, res: Response) => {
  const { proveedor_nombre, proveedor_id, codigo_proveedor, costo, moneda, es_principal } = req.body;
  try {
    if (es_principal) {
      await pool.query(
        `UPDATE erp_producto_proveedores SET es_principal=false WHERE producto_id=$1`,
        [req.params.id]
      );
    }
    const { rows } = await pool.query(`
      INSERT INTO erp_producto_proveedores
        (producto_id, proveedor_nombre, proveedor_id, codigo_proveedor, costo, moneda, es_principal, activo)
      VALUES ($1,$2,$3,$4,$5,$6,$7,true) RETURNING *
    `, [req.params.id, proveedor_nombre||null, proveedor_id||null,
        codigo_proveedor||null, costo||0, moneda||'ARS', es_principal||false]);
    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
