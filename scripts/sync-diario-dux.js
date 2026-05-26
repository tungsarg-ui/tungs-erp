"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * TUNGS — Sync diario Dux → ERP
 * Corre todos los días a las 6:30am
 * - Importa facturas, NC y ND del día anterior
 * - Crea/actualiza fichas de clientes por CUIT
 * - No toca nada en Dux — solo lectura
 */
require("dotenv/config");
const pg_1 = require("pg");
const pool = new pg_1.Pool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    database: process.env.DB_NAME || 'tungs_crm',
    user: process.env.DB_USER || 'tungs',
    password: process.env.DB_PASSWORD,
});
const fetch = (...args) => Promise.resolve().then(() => __importStar(require('node-fetch'))).then(({ default: f }) => f(...args));
const DUX_URL = process.env.DUX_API_URL;
const DUX_KEY = process.env.DUX_API_KEY;
const DUX_EMP = process.env.DUX_ID_EMPRESA;
const DUX_SUC = process.env.DUX_ID_SUCURSAL;
const LIMIT = 50;
function log(msg) { console.log(`[${new Date().toISOString()}] ${msg}`); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
// Mapa tipo+letra → código ARCA
const TIPO_ARCA = {
    'A': { 'FACTURA': '01', 'FACTURA_FCE_MIPYMES': '01', 'NOTA_CREDITO': '03', 'NOTA_CREDITO_FCE_MI_PYMES': '03', 'NOTA_DEBITO': '02', 'NOTA_DEBITO_FCE_MI_PYMES': '02' },
    'B': { 'FACTURA': '06', 'COMPROBANTE_VENTA': '06', 'NOTA_CREDITO': '08', 'NOTA_DEBITO': '07' },
    'C': { 'FACTURA': '11', 'NOTA_CREDITO': '13', 'NOTA_DEBITO': '12' },
    'E': { 'FACTURA': '19' },
    'X': { 'COMPROBANTE_VENTA': '06', 'NOTA_CREDITO': '08' },
};
function getTipoARCA(letra, tipo) {
    return TIPO_ARCA[letra]?.[tipo] || '06';
}
async function fetchDux(url, intentos = 4) {
    for (let i = 0; i < intentos; i++) {
        const res = await fetch(url, {
            headers: { authorization: DUX_KEY },
            timeout: 30000
        });
        if (res.ok)
            return res.json();
        if (res.status === 429) {
            log(`  ⏳ Rate limit — esperando ${(i + 1) * 5}s`);
            await sleep((i + 1) * 5000);
            continue;
        }
        throw new Error(`Dux HTTP ${res.status}`);
    }
    throw new Error('Dux rate limit — máximo reintentos');
}
// ── SYNC CLIENTES ──────────────────────────────────────────────────────────
async function syncCliente(f) {
    const cuit = f.cuit || String(f.nro_doc || '');
    if (!cuit || cuit === '0')
        return null;
    const razonSoc = [f.apellido_razon_soc, f.nombre].filter(Boolean).join(' ').trim() || 'SIN NOMBRE';
    try {
        // Buscar si ya existe
        const { rows: existe } = await pool.query(`SELECT id FROM clientes WHERE cuit = $1`, [cuit]);
        if (existe.length > 0) {
            // Actualizar razón social si cambió
            await pool.query(`UPDATE clientes SET apellido_razon_soc = $1 WHERE cuit = $2 AND apellido_razon_soc != $1`, [razonSoc, cuit]);
            return existe[0].id;
        }
        // Crear cliente nuevo
        const { rows: nuevo } = await pool.query(`INSERT INTO clientes
         (apellido_razon_soc, cuit, activo, fuente_alta)
       VALUES ($1, $2, true, 'dux_sync')
       ON CONFLICT (cuit) DO UPDATE SET
         apellido_razon_soc = EXCLUDED.apellido_razon_soc
       RETURNING id`, [razonSoc, cuit]);
        log(`  👤 Cliente nuevo: ${razonSoc} (${cuit})`);
        return nuevo[0]?.id || null;
    }
    catch (e) {
        // La columna fuente_alta puede no existir — intentar sin ella
        try {
            const { rows } = await pool.query(`INSERT INTO clientes (apellido_razon_soc, cuit, activo)
         VALUES ($1, $2, true)
         ON CONFLICT (cuit) DO UPDATE SET apellido_razon_soc = EXCLUDED.apellido_razon_soc
         RETURNING id`, [razonSoc, cuit]);
            return rows[0]?.id || null;
        }
        catch (e2) {
            log(`  ⚠ Error cliente ${cuit}: ${e2.message}`);
            return null;
        }
    }
}
// ── SYNC COMPROBANTE ───────────────────────────────────────────────────────
async function syncComprobante(f, clienteId) {
    const letra = f.letra_comp || 'B';
    const tipo = getTipoARCA(letra, f.tipo_comp);
    const pvNum = parseInt(f.nro_pto_vta) || 1;
    try {
        // Verificar/crear punto de venta
        let { rows: pv } = await pool.query(`SELECT id FROM erp_puntos_venta WHERE numero = $1`, [pvNum]);
        if (!pv.length) {
            const { rows: newPv } = await pool.query(`INSERT INTO erp_puntos_venta (numero, descripcion)
         VALUES ($1, $2)
         ON CONFLICT (numero) DO UPDATE SET numero = EXCLUDED.numero
         RETURNING id`, [pvNum, `PV ${pvNum} (Dux)`]);
            pv = newPv;
        }
        const pvId = pv[0].id;
        const fechaEmision = new Date(f.fecha_comp).toISOString().split('T')[0];
        const neto = parseFloat(f.monto_gravado) || 0;
        const iva = parseFloat(f.monto_iva) || 0;
        const total = parseFloat(f.total) || 0;
        const cuit = f.cuit || String(f.nro_doc || '0');
        const cae = f.nro_cae_cai || null;
        const caeVenc = f.fecha_vencimiento_cae_cai
            ? new Date(f.fecha_vencimiento_cae_cai).toISOString().split('T')[0]
            : null;
        // NC y ND → importe negativo en neto para identificarlas
        const esNC = f.tipo_comp.includes('NOTA_CREDITO');
        const esND = f.tipo_comp.includes('NOTA_DEBITO');
        const { rows: comp } = await pool.query(`INSERT INTO erp_comprobantes (
         tipo, punto_venta_id, numero, fecha_emision,
         cliente_id, cuit_receptor,
         moneda, tipo_cambio,
         importe_neto_gravado, alicuota_iva, importe_iva, importe_total,
         cae, cae_vencimiento,
         estado, dux_origen, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,'PES',1,$7,21,$8,$9,$10,$11,'autorizado',true,1)
       ON CONFLICT (punto_venta_id, tipo, numero) DO NOTHING
       RETURNING id`, [
            tipo, pvId, f.nro_comp, fechaEmision,
            clienteId || null, cuit || null,
            esNC || esND ? -Math.abs(neto) : neto,
            esNC || esND ? -Math.abs(iva) : iva,
            esNC || esND ? -Math.abs(total) : total,
            cae, caeVenc
        ]);
        if (!comp.length)
            return false; // Ya existía
        const compId = comp[0].id;
        // Insertar ítems
        const detalles = f.detalles || [];
        for (const det of detalles) {
            const ctd = parseFloat(det.ctd) || 1;
            const precio = parseFloat(det.precio_uni) || 0;
            await pool.query(`INSERT INTO erp_items_comprobante
           (comprobante_id, descripcion, cantidad, unidad_medida,
            precio_unitario, alicuota_iva, importe_iva, importe_total)
         VALUES ($1,$2,$3,'UN',$4,21,$5,$6)`, [compId, det.item || 'Sin descripción', ctd, precio,
                ctd * precio * 0.21, ctd * precio * 1.21]).catch(() => { });
        }
        // Actualizar último número en punto de venta
        const COL_MAP = {
            '01': 'ultimo_fa', '06': 'ultimo_fb', '19': 'ultimo_fe',
            '03': 'ultimo_nca', '08': 'ultimo_ncb', '02': 'ultimo_nda', '07': 'ultimo_ndb'
        };
        const col = COL_MAP[tipo];
        if (col) {
            await pool.query(`UPDATE erp_puntos_venta
         SET ${col} = GREATEST(${col}, $1)
         WHERE id = $2`, [f.nro_comp, pvId]);
        }
        return true;
    }
    catch (e) {
        log(`  ⚠ Error comprobante ${f.tipo_comp} ${f.nro_comp}: ${e.message}`);
        return false;
    }
}
// ── MAIN ──────────────────────────────────────────────────────────────────
async function main() {
    log('════ TUNGS Sync Diario Dux → ERP ════');
    // Determinar rango de fechas
    // Por defecto: últimos 2 días (para no perder nada)
    const args = process.argv.slice(2);
    const fechaDesde = args[0] || (() => {
        const d = new Date();
        d.setDate(d.getDate() - 2);
        return d.toISOString().split('T')[0];
    })();
    const fechaHasta = args[1] || new Date().toISOString().split('T')[0];
    log(`  Rango: ${fechaDesde} → ${fechaHasta}`);
    let offset = 0;
    let totalComprobantes = 0;
    let totalClientes = 0;
    let totalNuevos = 0;
    try {
        while (true) {
            const url = `${DUX_URL}/facturas?fechaDesde=${fechaDesde}&fechaHasta=${fechaHasta}` +
                `&idEmpresa=${DUX_EMP}&idSucursal=${DUX_SUC}&limit=${LIMIT}&offset=${offset}`;
            const data = await fetchDux(url);
            const results = data?.results || [];
            if (!results.length)
                break;
            log(`  Procesando ${offset + 1}–${offset + results.length} de ${data.paging?.total || '?'}`);
            for (const f of results) {
                // 1. Sync cliente
                const clienteId = await syncCliente(f);
                if (clienteId)
                    totalClientes++;
                // 2. Sync comprobante
                const esNuevo = await syncComprobante(f, clienteId);
                if (esNuevo)
                    totalNuevos++;
                totalComprobantes++;
            }
            if (results.length < LIMIT)
                break;
            offset += LIMIT;
            await sleep(3000);
        }
        log(`════ Sync completo ════`);
        log(`  Comprobantes procesados: ${totalComprobantes}`);
        log(`  Nuevos importados: ${totalNuevos}`);
        log(`  Clientes sincronizados: ${totalClientes}`);
    }
    catch (err) {
        log(`ERROR CRÍTICO: ${err.message}`);
        process.exit(1);
    }
    finally {
        await pool.end();
    }
}
main();
