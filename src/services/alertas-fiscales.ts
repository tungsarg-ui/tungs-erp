import pool from '../db';

interface AlertaFiscal {
  titulo: string;
  cuerpo: string;
  dias_anticipacion: number;
  fecha_vencimiento: Date;
  tipo: string;
}

// ── Calcular vencimientos del mes actual y siguiente ──────────────────────

function ultimoDiaMes(anio: number, mes: number): Date {
  return new Date(anio, mes + 1, 0);
}

function primerDiaHabil(fecha: Date): Date {
  const d = new Date(fecha);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() + 1);
  }
  return d;
}

function diasHasta(fecha: Date): number {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const diff = fecha.getTime() - hoy.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function getVencimientos(): AlertaFiscal[] {
  const hoy = new Date();
  const anio = hoy.getFullYear();
  const mes = hoy.getMonth();
  const alertas: AlertaFiscal[] = [];

  // ── IVA mensual — vence el 18-22 del mes siguiente según CUIT ────────
  // TUNGS: verificar terminación de CUIT con contador
  // Usamos día 20 como aproximación segura
  const vtoIVA = primerDiaHabil(new Date(anio, mes + 1, 20));
  alertas.push({
    titulo: '📋 Vencimiento IVA Mensual',
    cuerpo: `El Libro IVA Digital (F.2002 ventas + F.731 compras) vence el ${vtoIVA.toLocaleDateString('es-AR')}. Verificar con el contador la fecha exacta según terminación de CUIT.`,
    dias_anticipacion: 7,
    fecha_vencimiento: vtoIVA,
    tipo: 'iva_mensual'
  });

  // ── SICORE quincenal — F.744 ──────────────────────────────────────────
  // 1ra quincena: vence el 21 del mismo mes
  // 2da quincena: vence el 6 del mes siguiente
  const vtoCEA1 = primerDiaHabil(new Date(anio, mes, 21));
  alertas.push({
    titulo: '💼 SICORE 1ra Quincena',
    cuerpo: `Vencimiento retenciones/percepciones Ganancias e IVA (F.744) — 1ra quincena. Fecha: ${vtoCEA1.toLocaleDateString('es-AR')}`,
    dias_anticipacion: 5,
    fecha_vencimiento: vtoCEA1,
    tipo: 'sicore_1'
  });

  const vtoCEA2 = primerDiaHabil(new Date(anio, mes + 1, 6));
  alertas.push({
    titulo: '💼 SICORE 2da Quincena',
    cuerpo: `Vencimiento retenciones/percepciones Ganancias e IVA (F.744) — 2da quincena. Fecha: ${vtoCEA2.toLocaleDateString('es-AR')}`,
    dias_anticipacion: 5,
    fecha_vencimiento: vtoCEA2,
    tipo: 'sicore_2'
  });

  // ── SIRE mensual — F.997 ──────────────────────────────────────────────
  const vtoSIRE = primerDiaHabil(new Date(anio, mes + 1, 15));
  alertas.push({
    titulo: '📊 SIRE Mensual',
    cuerpo: `DJ mensual de retenciones electrónicas (F.997). Fecha: ${vtoSIRE.toLocaleDateString('es-AR')}`,
    dias_anticipacion: 5,
    fecha_vencimiento: vtoSIRE,
    tipo: 'sire_mensual'
  });

  // ── CAEA quincenal ────────────────────────────────────────────────────
  // Solicitar entre los días 1-5 y 16-20 de cada mes
  const dia = hoy.getDate();
  if (dia >= 25) {
    // Avisar que hay que solicitar CAEA para la próxima quincena
    const vtoCaea = new Date(anio, mes + 1, 1);
    alertas.push({
      titulo: '🔑 Solicitar CAEA — Próxima Quincena',
      cuerpo: `Recordar solicitar CAEA (Código de Autorización Electrónico Anticipado) entre los días 1 y 5 del próximo mes para contingencia de facturación.`,
      dias_anticipacion: 3,
      fecha_vencimiento: vtoCaea,
      tipo: 'caea_solicitud'
    });
  }
  if (dia >= 10 && dia <= 15) {
    const vtoCaea2 = new Date(anio, mes, 16);
    alertas.push({
      titulo: '🔑 Solicitar CAEA — 2da Quincena',
      cuerpo: `Recordar solicitar CAEA entre los días 16 y 20 de este mes para contingencia de la 2da quincena.`,
      dias_anticipacion: 3,
      fecha_vencimiento: vtoCaea2,
      tipo: 'caea_solicitud_2'
    });
  }

  // ── Cierre de ejercicio fiscal ────────────────────────────────────────
  const vtoCierre = new Date(anio, 11, 31); // 31 dic
  alertas.push({
    titulo: '📅 Cierre Ejercicio Fiscal',
    cuerpo: `Fin del ejercicio fiscal ${anio}. Coordinar con el contador: balance, ajuste por inflación, anticipos Ganancias, declaración anual.`,
    dias_anticipacion: 30,
    fecha_vencimiento: vtoCierre,
    tipo: 'cierre_ejercicio'
  });

  // ── RG 5824/2026 — nuevos obligados desde 01/07/2026 ─────────────────
  const vtoRG5824 = new Date(2026, 6, 1);
  alertas.push({
    titulo: '⚠️ RG 5824/2026 — Nuevos Obligados',
    cuerpo: `Desde el 01/07/2026 entran en vigor nuevas obligaciones de facturación electrónica (RG 5824/2026). Verificar con el contador si TUNGS SA queda comprendida y qué cambios aplican.`,
    dias_anticipacion: 30,
    fecha_vencimiento: vtoRG5824,
    tipo: 'rg5824_2026'
  });

  // ── Remito Digital obligatorio (RG 5678/2025) ─────────────────────────
  const vtoRemito = new Date(2025, 5, 1); // ya vigente
  if (hoy < vtoRemito) {
    alertas.push({
      titulo: '🚚 Remito Digital Obligatorio',
      cuerpo: `Desde junio 2025 el remito digital con CAI es obligatorio para todo traslado de bienes (RG 5678/2025). Verificar implementación antes de esa fecha.`,
      dias_anticipacion: 30,
      fecha_vencimiento: vtoRemito,
      tipo: 'remito_digital'
    });
  }

  return alertas;
}

// ── Insertar notificaciones en la tabla del CRM ───────────────────────────

async function notificarUsuarios(alerta: AlertaFiscal, usuarioIds: number[]): Promise<void> {
  for (const uid of usuarioIds) {
    // Verificar si ya existe esta notificación este mes para este usuario
    const { rows } = await pool.query(
      `SELECT id FROM notificaciones
       WHERE usuario_id = $1
         AND tipo = $2
         AND DATE_TRUNC('month', creado_at) = DATE_TRUNC('month', NOW())`,
      [uid, alerta.tipo]
    );
    if (rows.length > 0) continue; // Ya notificado este mes

    await pool.query(
      `INSERT INTO notificaciones
         (usuario_id, tipo, titulo, cuerpo, creado_por)
       VALUES ($1, $2, $3, $4, 0)`,
      [uid, alerta.tipo, alerta.titulo, alerta.cuerpo]
    );
  }
}

// ── Main ──────────────────────────────────────────────────────────────────

export async function procesarAlertasFiscales(): Promise<void> {
  console.log(`[${new Date().toISOString()}] Procesando alertas fiscales...`);

  // Obtener directivos y contadores
  const { rows: usuarios } = await pool.query(
    `SELECT id FROM usuarios WHERE rol IN ('directivo', 'contador') AND activo = true`
  );
  const ids = usuarios.map((u: { id: number }) => u.id);

  if (!ids.length) {
    console.log('  No hay directivos/contadores activos');
    return;
  }

  const alertas = getVencimientos();
  let enviadas = 0;

  for (const alerta of alertas) {
    const dias = diasHasta(alerta.fecha_vencimiento);
    if (dias >= 0 && dias <= alerta.dias_anticipacion) {
      await notificarUsuarios(alerta, ids);
      console.log(`  ✅ ${alerta.titulo} — faltan ${dias} días`);
      enviadas++;
    }
  }

  console.log(`  Total alertas enviadas: ${enviadas}`);
}
