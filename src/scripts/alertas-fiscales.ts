import 'dotenv/config';
import { procesarAlertasFiscales } from '../services/alertas-fiscales';
import pool from '../db';

async function main() {
  console.log('════ TUNGS Alertas Fiscales ════');
  try {
    await procesarAlertasFiscales();
    console.log('════ Completado ════');
  } catch (err) {
    console.error('ERROR:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
