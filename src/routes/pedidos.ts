import { Router, Request, Response } from 'express';
import pool from '../db';
import { requireAuth } from '../middleware/auth';

const router = Router();

const ESTADOS = ['nuevo','aprobado','en_proceso','listo','despachado','entregado','cancelado'];

// GET /api/erp/pedidos
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const { estado, vendedor_id, cliente_id, limit = 50, offset = 0 } = req.query;
  const user = (req as any).user;
  try {
    let where = ['p.estado != \'cancelado\''];
    const params: any[] = [];
    let i = 1;
    if (estado) { where.push(`p.estado = $${i}`); params.push(estado); i++; }
    if (vendedor_id) { where.push(`p.vendedor_id = $${i}`); params.push(vendedor_id); i++; }
    if (cliente_id) { where.push(`p.cliente_id = $${i}`); params.push(cliente_id); i++; }
    if (user.rol === 'vendedor') { where.push(`p.vendedor_id = $${i}`); params.push(user.id); i++; }
    const { rows } = await pool.query(`
      SELECT p.*, c.apellido_razon_soc as cliente_nombre, u.nombre as vendedor_nombre,
        (SELECT COUNT(*) FROM erp_pedidos_items WHERE pedido_id=p.id) as total_items
      FROM erp_pedidos p
      LEFT JOIN clientes c ON c.id = p.cliente_id
      LEFT JOIN usuarios u ON u.id = p.vendedor_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.created_at DESC
      LIMIT $${i} OFFSET $${i+1}
    `, [...params, limit, offset]);
    res.json({ ok: true, data: rows });
  } catch(e) { res.status(500).json({ error: (e as Error).message }); }
});

// GET /api/erp/pedidos/:id
router.get('/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.*, c.apellido_razon_soc as cliente_nombre, c.cuit, u.nombre as vendedor_nombre
      FROM erp_pedidos p
      LEFT JOIN clientes c ON c.id = p.cliente_id
      LEFT JOIN usuarios u ON u.id = p.vendedor_id
      WHERE p.id = $1
    `, [req.params.id]);
    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }
    const { rows: items } = await pool.query('SELECT * FROM erp_pedidos_items WHERE pedido_id=$1', [req.params.id]);
    const { rows: movs } = await pool.query(`
      SELECT m.*, u.nombre as usuario_nombre FROM erp_pedidos_movimientos m
      LEFT JOIN usuarios u ON u.id = m.usuario_id
      WHERE m.pedido_id=$1 ORDER BY m.created_at ASC
    `, [req.params.id]);
    res.json({ ok: true, data: rows[0], items, movimientos: movs });
  } catch(e) { res.status(500).json({ error: (e as Error).message }); }
});

// POST /api/erp/pedidos
router.post('/', requireAuth, async (req: Request, res: Response) => {
  const { cliente_id, modalidad_entrega, observaciones, items, referencia_oc } = req.body;
  const user = (req as any).user;
  if (!cliente_id || !items?.length) { res.status(400).json({ error: 'cliente e items requeridos' }); return; }
  try {
    const { rows: [num] } = await pool.query("SELECT nextval('erp_pedidos_numero_seq') as n");
    const total = items.reduce((s: number, i: any) => s + (parseFloat(i.cantidad)||0) * (parseFloat(i.precio_unitario)||0), 0);
    const { rows: [p] } = await pool.query(`
      INSERT INTO erp_pedidos (numero, cliente_id, vendedor_id, modalidad_entrega, observaciones, referencia_oc, total, estado)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'nuevo') RETURNING id
    `, [num.n, cliente_id, user.id, modalidad_entrega||'local', observaciones, referencia_oc, total]);
    for (const item of items) {
      await pool.query(`
        INSERT INTO erp_pedidos_items (pedido_id, producto_id, codigo, descripcion, cantidad, precio_unitario, subtotal, tiene_stock)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      `, [p.id, item.producto_id||null, item.codigo||'', item.descripcion, item.cantidad, item.precio_unitario||0, (item.cantidad||0)*(item.precio_unitario||0), item.tiene_stock!==false]);
    }
    await pool.query(`INSERT INTO erp_pedidos_movimientos (pedido_id, usuario_id, estado_anterior, estado_nuevo, nota) VALUES ($1,$2,null,'nuevo','Pedido creado')`, [p.id, user.id]);
    res.json({ ok: true, id: p.id, numero: num.n });
  } catch(e) { res.status(500).json({ error: (e as Error).message }); }
});

// PATCH /api/erp/pedidos/:id/estado
router.patch('/:id/estado', requireAuth, async (req: Request, res: Response) => {
  const { estado, nota } = req.body;
  const user = (req as any).user;
  if (!ESTADOS.includes(estado)) { res.status(400).json({ error: 'Estado inválido' }); return; }
  try {
    const { rows } = await pool.query('SELECT estado FROM erp_pedidos WHERE id=$1', [req.params.id]);
    if (!rows.length) { res.status(404).json({ error: 'No encontrado' }); return; }
    const estadoAnterior = rows[0].estado;
    await pool.query('UPDATE erp_pedidos SET estado=$1, updated_at=NOW() WHERE id=$2', [estado, req.params.id]);
    await pool.query(`INSERT INTO erp_pedidos_movimientos (pedido_id, usuario_id, estado_anterior, estado_nuevo, nota) VALUES ($1,$2,$3,$4,$5)`, [req.params.id, user.id, estadoAnterior, estado, nota||null]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
