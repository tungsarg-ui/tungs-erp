import pool from '../db';

const fetch = (...args: any[]) =>
  import('node-fetch').then(({ default: f }) => (f as any)(...args));

export interface TipoCambio {
  fecha: string;
  vendedor: number;
  comprador: number;
  fuente: string;
}

// Cache en memoria — se actualiza cada hora
let cache: { data: TipoCambio; ts: number } | null = null;
const CACHE_TTL = 60 * 60 * 1000; // 1 hora

export async function getTipoCambioBNA(): Promise<TipoCambio> {
  // Devolver cache si es válido
  if (cache && Date.now() - cache.ts < CACHE_TTL) {
    return cache.data;
  }

  try {
    // API BCRA oficial — tipo de cambio de referencia
    const res = await fetch(
      'https://api.bcra.gob.ar/estadisticas/v3.0/datosvariable/4/2024-01-01/' +
      new Date().toISOString().split('T')[0],
      { headers: { 'User-Agent': 'TUNGS-ERP/1.0' }, timeout: 10000 } as any
    );

    if (!res.ok) throw new Error(`BCRA HTTP ${res.status}`);

    const data = await res.json() as any;
    const resultados = data?.results || [];
    
    if (!resultados.length) throw new Error('Sin datos BCRA');

    // Último valor disponible
    const ultimo = resultados[resultados.length - 1];
    const valor = parseFloat(ultimo.valor) || 0;

    const tc: TipoCambio = {
      fecha: ultimo.fecha || new Date().toISOString().split('T')[0],
      vendedor: valor,
      comprador: valor * 0.98, // aproximación comprador
      fuente: 'BCRA API oficial'
    };

    // Guardar en DB para historial
    await pool.query(
      `INSERT INTO erp_tipo_cambio_hist (fecha, vendedor, comprador, fuente)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (fecha) DO UPDATE SET
         vendedor = EXCLUDED.vendedor,
         comprador = EXCLUDED.comprador`,
      [tc.fecha, tc.vendedor, tc.comprador, tc.fuente]
    ).catch(() => {}); // Si la tabla no existe aún, ignorar

    cache = { data: tc, ts: Date.now() };
    return tc;
  } catch (e) {
    console.error('[TC BNA]', (e as Error).message);

    // Fallback — último valor guardado en DB
    try {
      const { rows } = await pool.query(
        `SELECT * FROM erp_tipo_cambio_hist ORDER BY fecha DESC LIMIT 1`
      );
      if (rows.length) {
        return {
          fecha: rows[0].fecha,
          vendedor: parseFloat(rows[0].vendedor),
          comprador: parseFloat(rows[0].comprador),
          fuente: 'DB cache (BCRA no disponible)'
        };
      }
    } catch {}

    throw new Error('Tipo de cambio BNA no disponible');
  }
}

// Tipo de cambio del día hábil anterior (requerido para Factura E)
export async function getTipoCambioDiaHabilAnterior(): Promise<TipoCambio> {
  const hoy = new Date();
  
  // Retroceder hasta encontrar un día hábil
  const fecha = new Date(hoy);
  fecha.setDate(fecha.getDate() - 1);
  
  // Saltear fines de semana
  while (fecha.getDay() === 0 || fecha.getDay() === 6) {
    fecha.setDate(fecha.getDate() - 1);
  }

  const fechaStr = fecha.toISOString().split('T')[0];

  try {
    // Buscar en DB primero
    const { rows } = await pool.query(
      `SELECT * FROM erp_tipo_cambio_hist WHERE fecha = $1`,
      [fechaStr]
    );
    if (rows.length) {
      return {
        fecha: rows[0].fecha,
        vendedor: parseFloat(rows[0].vendedor),
        comprador: parseFloat(rows[0].comprador),
        fuente: 'DB cache'
      };
    }
  } catch {}

  // Si no está en DB, traer de BCRA
  return getTipoCambioBNA();
}
