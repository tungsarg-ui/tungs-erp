import pool from '../db';

export async function auditar(
  usuario_id: number,
  accion: string,
  tabla: string,
  registro_id: number | null,
  datos_anteriores: object | null,
  datos_nuevos: object | null,
  ip: string
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO erp_auditoria
         (usuario_id, accion, tabla, registro_id, datos_anteriores, datos_nuevos, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        usuario_id, accion, tabla, registro_id,
        datos_anteriores ? JSON.stringify(datos_anteriores) : null,
        datos_nuevos     ? JSON.stringify(datos_nuevos)     : null,
        ip
      ]
    );
  } catch (e) {
    console.error('[AUDITORIA] Error:', (e as Error).message);
  }
}
