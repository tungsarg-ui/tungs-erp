import { Router, Request, Response } from 'express';
import pool from '../db';
import { requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/erp/clientes — lista con filtros
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const { q, segmento, condicion_iva, localidad, vendedor_id, bcra, limit = 30, offset = 0 } = req.query;
  try {
    let where = ['c.activo = true'];
    const params: any[] = [];
    let i = 1;

    if (q) {
      where.push(`(c.apellido_razon_soc ILIKE $${i} OR c.cuit ILIKE $${i})`);
      params.push(`%${q}%`); i++;
    }
    if (segmento) { where.push(`c.segmento = $${i}`); params.push(segmento); i++; }
    if (condicion_iva) { where.push(`c.condicion_iva = $${i}`); params.push(condicion_iva); i++; }
    if (localidad) { where.push(`c.localidad ILIKE $${i}`); params.push(`%${localidad}%`); i++; }
    if (vendedor_id) { where.push(`c.vendedor_id = $${i}`); params.push(vendedor_id); i++; }
    if (bcra) { where.push(`c.bcra_situacion = $${i}`); params.push(bcra); i++; }

    const whereClause = where.join(' AND ');

    const { rows: total } = await pool.query(
      `SELECT COUNT(*) FROM clientes c WHERE ${whereClause}`, params
    );

    const { rows } = await pool.query(`
      SELECT 
        c.id, c.apellido_razon_soc, c.cuit, c.localidad, c.segmento,
        c.condicion_iva, c.bcra_situacion, c.bcra_cheques_rech,
        c.calidad_pago, c.vendedor_id, c.telefono, c.email,
        c.condicion_pago_id, c.limite_credito, c.lista_precio_id,
        c.dir_fiscal_calle, c.dir_fiscal_ciudad,
        c.arca_condicion_iva, c.arca_estado,
        COALESCE(cc.saldo_pendiente, 0) as saldo_pendiente,
        COALESCE(cc.ultima_compra, NULL) as ultima_compra,
        COALESCE(cc.total_compras, 0) as total_compras
      FROM clientes c
      LEFT JOIN (
        SELECT 
          cliente_id,
          SUM(CASE WHEN tipo IN ('01','06','19','02','07') AND cobrado = false THEN importe_total ELSE 0 END) as saldo_pendiente,
          MAX(fecha_emision) as ultima_compra,
          COUNT(*) as total_compras
        FROM erp_comprobantes
        WHERE tipo IN ('01','06','19')
        GROUP BY cliente_id
      ) cc ON cc.cliente_id = c.id
      WHERE ${whereClause}
      ORDER BY c.apellido_razon_soc ASC
      LIMIT $${i} OFFSET $${i+1}
    `, [...params, limit, offset]);

    res.json({ ok: true, total: parseInt(total[0].count), data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/clientes/:id — detalle completo
router.get('/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT c.*,
        cp.nombre as condicion_pago_nombre,
        lp.nombre as lista_precio_nombre
      FROM clientes c
      LEFT JOIN erp_condiciones_pago cp ON cp.id = c.condicion_pago_id
      LEFT JOIN erp_listas_precio lp ON lp.id = c.lista_precio_id
      WHERE c.id = $1
    `, [req.params.id]);

    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }

    // Cuenta corriente
    const { rows: cc } = await pool.query(`
      SELECT
        SUM(CASE WHEN tipo IN ('01','06','19') THEN importe_total ELSE 0 END) as total_facturado,
        SUM(CASE WHEN tipo IN ('03','08') THEN importe_total ELSE 0 END) as total_nc,
        SUM(CASE WHEN cobrado = true AND tipo IN ('01','06','19') THEN importe_total ELSE 0 END) as total_cobrado,
        SUM(CASE WHEN cobrado = false AND tipo IN ('01','06','19') THEN importe_total ELSE 0 END) as saldo_pendiente,
        COUNT(CASE WHEN cobrado = false AND tipo IN ('01','06','19') THEN 1 END) as facturas_pendientes,
        MAX(fecha_emision) as ultima_compra,
        AVG(CASE WHEN cobrado = true AND fecha_cobro IS NOT NULL 
          THEN EXTRACT(DAY FROM fecha_cobro - fecha_emision) END) as dias_pago_promedio
      FROM erp_comprobantes
      WHERE cliente_id = $1
    `, [req.params.id]);

    // Últimas facturas
    const { rows: facturas } = await pool.query(`
      SELECT id, tipo, punto_venta_id, numero, fecha_emision, importe_total, cobrado, fecha_cobro
      FROM erp_comprobantes
      WHERE cliente_id = $1 AND tipo IN ('01','06','19')
      ORDER BY fecha_emision DESC LIMIT 10
    `, [req.params.id]);

    // Cheques recibidos
    const { rows: cheques } = await pool.query(`
      SELECT numero_cheque, banco_id, fecha_cobro, importe, estado
      FROM erp_cheques_v2
      WHERE cliente_id = $1
      ORDER BY created_at DESC LIMIT 5
    `, [req.params.id]);

    res.json({ ok: true, data: rows[0], cuenta_corriente: cc[0], facturas, cheques });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/clientes — crear
router.post('/', requireAuth, async (req: Request, res: Response) => {
  const {
    apellido_razon_soc, cuit, email, telefono, localidad, rubro, segmento,
    condicion_iva, condicion_pago_id, limite_credito, lista_precio_id,
    dir_fiscal_calle, dir_fiscal_ciudad, dir_entrega_calle, dir_entrega_ciudad,
    vendedor_id, numero_iibb, nombre_contacto, cargo_contacto, observaciones
  } = req.body;

  if (!apellido_razon_soc) { res.status(400).json({ error: 'Razón social requerida' }); return; }

  try {
    const { rows } = await pool.query(`
      INSERT INTO clientes (
        apellido_razon_soc, cuit, email, telefono, localidad, rubro, segmento,
        condicion_iva, condicion_pago_id, limite_credito, lista_precio_id,
        dir_fiscal_calle, dir_fiscal_ciudad, dir_entrega_calle, dir_entrega_ciudad,
        vendedor_id, numero_iibb, nombre_contacto, cargo_contacto, observaciones,
        activo, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,true,NOW(),NOW())
      RETURNING id
    `, [apellido_razon_soc, cuit, email, telefono, localidad, rubro, segmento,
        condicion_iva || 'consumidor_final', condicion_pago_id, limite_credito || 0, lista_precio_id,
        dir_fiscal_calle, dir_fiscal_ciudad, dir_entrega_calle, dir_entrega_ciudad,
        vendedor_id, numero_iibb, nombre_contacto, cargo_contacto, observaciones]);

    res.json({ ok: true, id: rows[0].id });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// PUT /api/erp/clientes/:id — editar
router.put('/:id', requireAuth, async (req: Request, res: Response) => {
  const {
    apellido_razon_soc, cuit, email, telefono, localidad, rubro, segmento,
    condicion_iva, condicion_pago_id, limite_credito, lista_precio_id,
    dir_fiscal_calle, dir_fiscal_ciudad, dir_entrega_calle, dir_entrega_ciudad,
    vendedor_id, numero_iibb, nombre_contacto, cargo_contacto, observaciones, activo
  } = req.body;

  try {
    await pool.query(`
      UPDATE clientes SET
        apellido_razon_soc=$1, cuit=$2, email=$3, telefono=$4, localidad=$5,
        rubro=$6, segmento=$7, condicion_iva=$8, condicion_pago_id=$9,
        limite_credito=$10, lista_precio_id=$11, dir_fiscal_calle=$12,
        dir_fiscal_ciudad=$13, dir_entrega_calle=$14, dir_entrega_ciudad=$15,
        vendedor_id=$16, numero_iibb=$17, nombre_contacto=$18, cargo_contacto=$19,
        observaciones=$20, activo=$21, updated_at=NOW()
      WHERE id=$22
    `, [apellido_razon_soc, cuit, email, telefono, localidad, rubro, segmento,
        condicion_iva, condicion_pago_id, limite_credito, lista_precio_id,
        dir_fiscal_calle, dir_fiscal_ciudad, dir_entrega_calle, dir_entrega_ciudad,
        vendedor_id, numero_iibb, nombre_contacto, cargo_contacto, observaciones,
        activo !== false, req.params.id]);

    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});


// GET /api/erp/clientes/:id/arca — consultar ARCA
router.get('/:id/arca', requireAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query('SELECT cuit, apellido_razon_soc FROM clientes WHERE id = $1', [req.params.id]);
    const cliente = rows[0];
    const { consultarContribuyente } = await import('../services/arca-padron');
    const resultado = await consultarContribuyente(cliente.cuit);
    if (resultado.ok && resultado.data) {
      await pool.query(
        'UPDATE clientes SET arca_condicion_iva=$1, arca_estado=$2, updated_at=NOW() WHERE id=$3',
        [resultado.data.condicion_iva, resultado.data.estado_clave, req.params.id]
      );
    }
    res.json(resultado);
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/clientes/semaforo — actualizar semaforo desde N8N
router.post('/semaforo', async (req: Request, res: Response) => {
  const apiKey = req.headers['x-internal-key'];
  if (apiKey !== process.env.INTERNAL_API_KEY) { res.status(401).json({ error: 'No autorizado' }); return; }
  const { nombre, semaforo, dias_mora } = req.body;
  if (!nombre || !semaforo) { res.status(400).json({ error: 'nombre y semaforo requeridos' }); return; }
  try {
    const { rowCount } = await pool.query(
      'UPDATE clientes SET semaforo=$1, dias_mora=$2, semaforo_updated_at=NOW() WHERE apellido_razon_soc ILIKE $3',
      [semaforo, dias_mora || 0, '%' + nombre + '%']
    );
    res.json({ ok: true, actualizados: rowCount });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
