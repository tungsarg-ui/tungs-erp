import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';
import { auditar } from '../middleware/auditoria';

const router = Router();

const fetch = (...args: any[]) =>
  import('node-fetch').then(({ default: f }) => (f as any)(...args));

const DUX_URL = process.env.DUX_API_URL;
const DUX_KEY = process.env.DUX_API_KEY;
const DUX_EMP = process.env.DUX_ID_EMPRESA;
const DUX_SUC = process.env.DUX_ID_SUCURSAL;

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function fetchDuxConRetry(url: string, intentos = 4): Promise<any> {
  for (let i = 0; i < intentos; i++) {
    const res = await fetch(url, {
      headers: { authorization: DUX_KEY! },
      timeout: 30000
    } as any);
    if ((res as any).ok) return (res as any).json();
    if ((res as any).status === 429) {
      await sleep((i + 1) * 5000);
      continue;
    }
    throw new Error(`Dux HTTP ${(res as any).status}`);
  }
  throw new Error('Dux rate limit — máximo reintentos');
}

// GET /api/erp/dux/estado — ver qué hay en erp_comprobantes vs Dux
router.get('/estado', requirePermiso('erp_comprobantes', 'administrar'), async (_req: Request, res: Response) => {
  try {
    const { rows: stats } = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE dux_origen = true)  as dux_importados,
        COUNT(*) FILTER (WHERE dux_origen = false) as emitidos_erp,
        COUNT(*)                                    as total,
        MIN(fecha_emision) as desde,
        MAX(fecha_emision) as hasta
      FROM erp_comprobantes
    `);
    const { rows: pv } = await pool.query(`SELECT * FROM erp_puntos_venta ORDER BY numero`);
    res.json({ ok: true, data: { stats: stats[0], puntos_venta: pv } });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

// POST /api/erp/dux/sync-facturas — traer facturas de Dux al ERP
router.post('/sync-facturas', requirePermiso('erp_comprobantes', 'administrar'), async (req: Request, res: Response) => {
  const { fecha_desde, fecha_hasta } = req.body as {
    fecha_desde: string;
    fecha_hasta: string;
  };

  if (!fecha_desde || !fecha_hasta) {
    res.status(400).json({ error: 'fecha_desde y fecha_hasta requeridos' });
    return;
  }

  await auditar(
    req.user.id, 'SYNC_DUX_FACTURAS', 'erp_comprobantes', null,
    null, { fecha_desde, fecha_hasta }, req.ip ?? ''
  );

  // Responder inmediatamente — el proceso corre en background
  res.json({ ok: true, mensaje: 'Sync iniciado en background — revisar logs' });

  // Proceso en background
  (async () => {
    let offset = 0;
    let importados = 0;
    const LIMIT = 50;

    const TIPO_MAP: Record<string, string> = {
      'FACTURA': '01',
      'COMPROBANTE_VENTA': '06',
      'FACTURA_FCE_MIPYMES': '01',
      'NOTA_CREDITO': '03',
      'NOTA_CREDITO_FCE_MI_PYMES': '03',
      'NOTA_DEBITO': '02',
      'NOTA_DEBITO_FCE_MI_PYMES': '02',
    };

    const LETRA_TIPO: Record<string, Record<string, string>> = {
      'A': { 'FACTURA': '01', 'NOTA_CREDITO': '03', 'NOTA_DEBITO': '02' },
      'B': { 'FACTURA': '06', 'NOTA_CREDITO': '08', 'NOTA_DEBITO': '07' },
      'E': { 'FACTURA': '19' },
      'X': { 'COMPROBANTE_VENTA': '06', 'NOTA_CREDITO': '08' },
    };

    try {
      while (true) {
        const url = `${DUX_URL}/facturas?fechaDesde=${fecha_desde}&fechaHasta=${fecha_hasta}` +
                    `&idEmpresa=${DUX_EMP}&idSucursal=${DUX_SUC}&limit=${LIMIT}&offset=${offset}`;

        const data = await fetchDuxConRetry(url);
        const results = data?.results || [];
        if (!results.length) break;

        for (const f of results) {
          try {
            const letra = f.letra_comp || 'B';
            const tipoMap = LETRA_TIPO[letra] || {};
            const tipo = tipoMap[f.tipo_comp] || TIPO_MAP[f.tipo_comp] || '06';

            // Parsear fecha de Dux
            const fechaEmision = new Date(f.fecha_comp).toISOString().split('T')[0];

            // Buscar punto de venta
            const pvNum = parseInt(f.nro_pto_vta) || 1;
            const { rows: pvRows } = await pool.query(
              `SELECT id FROM erp_puntos_venta WHERE numero = $1`,
              [pvNum]
            );
            let pvId = pvRows[0]?.id;

            if (!pvId) {
              // Crear punto de venta si no existe
              const { rows: newPv } = await pool.query(
                `INSERT INTO erp_puntos_venta (numero, descripcion)
                 VALUES ($1, $2) ON CONFLICT (numero) DO UPDATE SET numero=EXCLUDED.numero
                 RETURNING id`,
                [pvNum, `PV ${pvNum} (importado de Dux)`]
              );
              pvId = newPv[0].id;
            }

            const neto = parseFloat(f.monto_gravado) || 0;
            const iva = parseFloat(f.monto_iva) || 0;
            const total = parseFloat(f.total) || 0;
            const cuit = f.cuit || String(f.nro_doc || '0');

            // Insertar comprobante
            const { rows: comp } = await pool.query(
              `INSERT INTO erp_comprobantes (
                tipo, punto_venta_id, numero, fecha_emision,
                cuit_receptor, moneda, tipo_cambio,
                importe_neto_gravado, alicuota_iva, importe_iva,
                importe_total, cae, cae_vencimiento,
                estado, dux_origen, created_by
              ) VALUES ($1,$2,$3,$4,$5,'PES',1,$6,21,$7,$8,$9,$10,'autorizado',true,1)
              ON CONFLICT (punto_venta_id, tipo, numero) DO NOTHING
              RETURNING id`,
              [
                tipo, pvId, f.nro_comp, fechaEmision,
                cuit, neto, iva, total,
                f.nro_cae_cai || null,
                f.fecha_vencimiento_cae_cai
                  ? new Date(f.fecha_vencimiento_cae_cai).toISOString().split('T')[0]
                  : null
              ]
            );

            if (comp.length > 0) {
              importados++;
              // Insertar ítems
              const detalles = f.detalles || [];
              for (const det of detalles) {
                await pool.query(
                  `INSERT INTO erp_items_comprobante
                     (comprobante_id, descripcion, cantidad, unidad_medida,
                      precio_unitario, alicuota_iva, importe_iva, importe_total)
                   VALUES ($1,$2,$3,'UN',$4,21,$5,$6)`,
                  [
                    comp[0].id,
                    det.item || 'Sin descripción',
                    parseFloat(det.ctd) || 1,
                    parseFloat(det.precio_uni) || 0,
                    (parseFloat(det.ctd) || 1) * (parseFloat(det.precio_uni) || 0) * 0.21,
                    (parseFloat(det.ctd) || 1) * (parseFloat(det.precio_uni) || 0) * 1.21
                  ]
                ).catch(() => {});
              }
            }
          } catch (itemErr) {
            console.error('[DUX SYNC] Error factura', f.id, (itemErr as Error).message);
          }
        }

        console.log(`[DUX SYNC] Procesadas: ${offset + results.length} — Importadas: ${importados}`);
        if (results.length < LIMIT) break;
        offset += LIMIT;
        await sleep(3000);
      }
      console.log(`[DUX SYNC] Completado — ${importados} comprobantes importados`);
    } catch (err) {
      console.error('[DUX SYNC] ERROR:', (err as Error).message);
    }
  })();
});

// GET /api/erp/dux/ultimo-numero — ver último número por tipo
router.get('/ultimo-numero', requirePermiso('erp_comprobantes', 'administrar'), async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        tipo,
        punto_venta_id,
        pv.numero as punto_venta,
        MAX(numero) as ultimo_numero,
        COUNT(*) as cantidad
      FROM erp_comprobantes ec
      JOIN erp_puntos_venta pv ON pv.id = ec.punto_venta_id
      WHERE dux_origen = true
      GROUP BY tipo, punto_venta_id, pv.numero
      ORDER BY punto_venta_id, tipo
    `);
    res.json({ ok: true, data: rows });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
