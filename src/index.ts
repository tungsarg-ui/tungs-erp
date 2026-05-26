import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { requireAuth } from './middleware/auth';

import auth from './routes/auth';
import tipoCambio from './routes/tipo-cambio';
import stockRoute from './routes/stock';
import cobrosRoute from './routes/cobros';
import tesoreriaRoute from './routes/tesoreria';
import facturacionRoute from './routes/facturacion';
import remitosRoute from './routes/remitos';
import proveedoresRoute from './routes/proveedores';
import clientesRoute from './routes/clientes';
import condicionesPagoRoute from './routes/condiciones-pago';
import listasPrecioRoute from './routes/listas-precio';
import productosRoute from './routes/productos';
import chequesRoute from './routes/cheques';
import comprobantes  from './routes/comprobantes';
import puntosVenta   from './routes/puntos-venta';
import stock         from './routes/stock';
import cheques       from './routes/cheques';
import tesoreria     from './routes/tesoreria';
import importaciones from './routes/importaciones';
import auditoria     from './routes/auditoria';
import pedidos       from './routes/pedidos';
import novedadesFiscales from './routes/novedades-fiscales';
import dux          from './routes/dux';

const app  = express();
const PORT = parseInt(process.env.PORT || '3002');

// ── Seguridad ────────────────────────────────────────────────
// helmet deshabilitado — CSP manejado por nginx
// app.use(helmet());
app.use(cors({
  origin: (process.env.CORS_ORIGIN || '').split(','),
  credentials: true
}));
app.set('trust proxy', 1);
app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { error: 'Demasiadas requests' }
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// ── Health ───────────────────────────────────────────────────
app.use('/api/auth', auth);
app.use('/api/erp/tipo-cambio', requireAuth, tipoCambio);
app.use('/api/erp/stock', requireAuth, stockRoute);
app.use('/api/erp/cobros', requireAuth, cobrosRoute);
app.use('/api/erp/tesoreria', requireAuth, tesoreriaRoute);
app.use('/api/erp/facturacion', requireAuth, facturacionRoute);
app.use('/api/erp/remitos', requireAuth, remitosRoute);
app.use('/api/erp/proveedores', requireAuth, proveedoresRoute);
app.use('/api/erp/clientes', requireAuth, clientesRoute);
app.use('/api/erp/condiciones-pago', requireAuth, condicionesPagoRoute);
app.use('/api/erp/listas-precio', requireAuth, listasPrecioRoute);
app.use('/api/erp/productos', requireAuth, productosRoute);
app.use('/api/erp/cheques', requireAuth, chequesRoute);
app.use(express.static('/var/www/tungs-erp/public'));
app.get('/health', (_req, res) => res.json({
  ok: true,
  servicio: 'tungs-erp',
  version: '1.0.0',
  timestamp: new Date().toISOString()
}));

// ── Rutas ────────────────────────────────────────────────────
app.use('/api/erp/comprobantes',  requireAuth, comprobantes);
app.use('/api/erp/puntos-venta',  requireAuth, puntosVenta);
app.use('/api/erp/stock',         requireAuth, stock);
app.use('/api/erp/cheques',       requireAuth, cheques);
app.use('/api/erp/tesoreria',     requireAuth, tesoreria);
app.use('/api/erp/importaciones', requireAuth, importaciones);
app.use('/api/erp/auditoria',     requireAuth, auditoria);
app.use('/api/erp/novedades-fiscales', requireAuth, novedadesFiscales);
app.use('/api/erp/dux',           requireAuth, dux);
app.use('/api/erp/pedidos',        requireAuth, pedidos);

// ── Error handler ─────────────────────────────────────────────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[ERP ERROR]', err.message);
  res.status(500).json({ error: 'Error interno del servidor' });
});

app.listen(PORT, () => {
  console.log(`TUNGS ERP corriendo en puerto ${PORT}`);
});
