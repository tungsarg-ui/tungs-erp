import { Router, Request, Response } from 'express';
import pool from '../db';
import { requirePermiso } from '../middleware/auth';

const router = Router();

// ── SALDOS BANCARIOS ──────────────────────────────────────────────────────

router.get('/saldos', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        cb.id, cb.banco, cb.tipo, cb.moneda,
        COALESCE(sb.saldo, 0) as saldo_actual,
        sb.fecha as fecha_actualizacion,
        sb.cargado_por
      FROM erp_cuentas_bancarias cb
      LEFT JOIN LATERAL (
        SELECT saldo, fecha, cargado_por
        FROM erp_saldos_bancarios
        WHERE cuenta_id = cb.id
        ORDER BY fecha DESC LIMIT 1
      ) sb ON true
      WHERE cb.activo = true
      ORDER BY cb.banco
    `);
    const total = rows.reduce((s, r) => s + parseFloat(r.saldo_actual || 0), 0);
    res.json({ ok: true, data: rows, total_pesos: total });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.post('/saldos', requirePermiso('erp_tesoreria', 'gestionar'), async (req: Request, res: Response) => {
  const { cuenta_id, saldo } = req.body as { cuenta_id: number; saldo: number };
  if (!cuenta_id || saldo === undefined) {
    res.status(400).json({ error: 'cuenta_id y saldo requeridos' }); return;
  }
  try {
    await pool.query(`
      INSERT INTO erp_saldos_bancarios (cuenta_id, saldo, fecha, cargado_por)
      VALUES ($1, $2, CURRENT_DATE, $3)
      ON CONFLICT (cuenta_id, fecha) DO UPDATE SET saldo = EXCLUDED.saldo
    `, [cuenta_id, saldo, req.user.id]);
    // Actualizar saldo actual en la tabla de cuentas
    await pool.query(
      `UPDATE erp_cuentas_bancarias SET saldo_actual = $1, updated_at = NOW() WHERE id = $2`,
      [saldo, cuenta_id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// ── EGRESOS PROGRAMADOS ───────────────────────────────────────────────────

router.get('/egresos', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(`
      SELECT * FROM erp_egresos_programados
      WHERE activo = true ORDER BY categoria, dia_del_mes NULLS LAST
    `);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.post('/egresos', requirePermiso('erp_tesoreria', 'gestionar'), async (req: Request, res: Response) => {
  const { descripcion, categoria, importe_estimado, dia_del_mes,
          dia_habil_nro, frecuencia, fecha_unica, notas } = req.body;
  try {
    const { rows } = await pool.query(`
      INSERT INTO erp_egresos_programados
        (descripcion, categoria, importe_estimado, dia_del_mes,
         dia_habil_nro, frecuencia, fecha_unica, notas, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [descripcion, categoria, importe_estimado, dia_del_mes || null,
        dia_habil_nro || null, frecuencia || 'mensual', fecha_unica || null,
        notas || null, req.user.id]);
    res.status(201).json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.patch('/egresos/:id', requirePermiso('erp_tesoreria', 'gestionar'), async (req: Request, res: Response) => {
  const { importe_estimado, activo, notas } = req.body;
  try {
    await pool.query(`
      UPDATE erp_egresos_programados
      SET importe_estimado = COALESCE($1, importe_estimado),
          activo = COALESCE($2, activo),
          notas = COALESCE($3, notas)
      WHERE id = $4
    `, [importe_estimado, activo, notas, req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// ── FLUJO DE CAJA PROYECTADO — el corazón ────────────────────────────────

router.get('/flujo-proyectado', async (req: Request, res: Response) => {
  try {
    const semanas = parseInt(req.query.semanas as string) || 5;
    const hoy = new Date();

    // 1. Saldo bancario actual
    const { rows: saldos } = await pool.query(`
      SELECT COALESCE(SUM(saldo_actual), 0) as total
      FROM erp_cuentas_bancarias WHERE activo = true
    `);
    let saldoActual = parseFloat(saldos[0].total || 0);

    // 2. Cheques en cartera a depositar
    const { rows: cheques } = await pool.query(`
      SELECT fecha_vencimiento, SUM(importe) as total
      FROM erp_cheques
      WHERE estado = 'en_cartera'
        AND fecha_vencimiento >= CURRENT_DATE
        AND fecha_vencimiento <= CURRENT_DATE + INTERVAL '${semanas} weeks'
      GROUP BY fecha_vencimiento ORDER BY fecha_vencimiento
    `);

    // 3. Cobros en tránsito esperados
    const { rows: cobrosTransito } = await pool.query(`
      SELECT fecha_acreditacion_est as fecha, SUM(importe_neto) as total
      FROM erp_cobros
      WHERE estado = 'en_transito'
        AND fecha_acreditacion_est >= CURRENT_DATE
        AND fecha_acreditacion_est <= CURRENT_DATE + INTERVAL '${semanas} weeks'
      GROUP BY fecha_acreditacion_est ORDER BY fecha_acreditacion_est
    `);

    // 4. Egresos programados — calcular fechas reales
    const { rows: egresos } = await pool.query(`
      SELECT * FROM erp_egresos_programados WHERE activo = true
    `);

    // Construir semanas
    const resultado: any[] = [];
    let saldoAcum = saldoActual;

    for (let s = 0; s < semanas; s++) {
      const inicioSem = new Date(hoy);
      inicioSem.setDate(hoy.getDate() + s * 7);
      const finSem = new Date(inicioSem);
      finSem.setDate(inicioSem.getDate() + 6);

      // Ingresos de la semana
      let ingresos = 0;
      const detalle_ingresos: any[] = [];

      // Cheques a depositar esta semana
      cheques.forEach(c => {
        const fv = new Date(c.fecha_vencimiento);
        if (fv >= inicioSem && fv <= finSem) {
          ingresos += parseFloat(c.total);
          detalle_ingresos.push({ tipo: 'cheque', fecha: c.fecha_vencimiento, importe: parseFloat(c.total) });
        }
      });

      // Cobros en tránsito
      cobrosTransito.forEach(c => {
        const fa = new Date(c.fecha);
        if (fa >= inicioSem && fa <= finSem) {
          ingresos += parseFloat(c.total);
          detalle_ingresos.push({ tipo: 'cobro_transito', fecha: c.fecha, importe: parseFloat(c.total) });
        }
      });

      // Egresos de la semana
      let egresos_sem = 0;
      const detalle_egresos: any[] = [];

      egresos.forEach(e => {
        let fechaEgreso: Date | null = null;

        if (e.frecuencia === 'unico' && e.fecha_unica) {
          fechaEgreso = new Date(e.fecha_unica);
        } else if (e.frecuencia === 'mensual' && e.dia_del_mes) {
          // Mes actual y siguiente
          [0, 1].forEach(m => {
            const f = new Date(inicioSem.getFullYear(), inicioSem.getMonth() + m, e.dia_del_mes);
            if (f >= inicioSem && f <= finSem) fechaEgreso = f;
          });
        } else if (e.frecuencia === 'mensual' && e.dia_habil_nro) {
          // Calcular el Nth día hábil del mes
          [0, 1].forEach(m => {
            const mes = new Date(inicioSem.getFullYear(), inicioSem.getMonth() + m, 1);
            let habilCount = 0;
            let dia = new Date(mes);
            while (dia.getMonth() === mes.getMonth()) {
              if (dia.getDay() !== 0 && dia.getDay() !== 6) {
                habilCount++;
                if (habilCount === e.dia_habil_nro) {
                  if (dia >= inicioSem && dia <= finSem) fechaEgreso = new Date(dia);
                  break;
                }
              }
              dia.setDate(dia.getDate() + 1);
            }
          });
        }

        if (fechaEgreso) {
          egresos_sem += parseFloat(e.importe_estimado);
          detalle_egresos.push({
            descripcion: e.descripcion,
            categoria: e.categoria,
            fecha: fechaEgreso.toISOString().split('T')[0],
            importe: parseFloat(e.importe_estimado)
          });
        }
      });

      saldoAcum = saldoAcum + ingresos - egresos_sem;

      resultado.push({
        semana: s + 1,
        desde: inicioSem.toISOString().split('T')[0],
        hasta: finSem.toISOString().split('T')[0],
        saldo_inicio: s === 0 ? saldoActual : resultado[s-1].saldo_fin,
        ingresos: Math.round(ingresos * 100) / 100,
        egresos: Math.round(egresos_sem * 100) / 100,
        saldo_fin: Math.round(saldoAcum * 100) / 100,
        color: saldoAcum >= 0 ? 'verde' : 'rojo',
        detalle_ingresos,
        detalle_egresos
      });
    }

    res.json({
      ok: true,
      saldo_actual: saldoActual,
      semanas: resultado,
      resumen: {
        semanas_verdes: resultado.filter(s => s.color === 'verde').length,
        semanas_rojas: resultado.filter(s => s.color === 'rojo').length,
        todas_verdes: resultado.every(s => s.color === 'verde')
      }
    });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
