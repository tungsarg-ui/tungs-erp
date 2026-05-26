import * as dotenv from 'dotenv'; dotenv.config();
import pool from '../db';

const MARCAS: { palabras: string[]; marca: string }[] = [
  // IDENTIFICADAS POR VOS
  { palabras: ['VARGUS','16ER AG','6ER AG'], marca: 'VARGUS' },
  { palabras: ['RETROBLOK'], marca: 'EVEL' },
  // GRANDES MARCAS
  { palabras: ['MILWAUKEE'], marca: 'MILWAUKEE' },
  { palabras: ['BOSCH'], marca: 'BOSCH' },
  { palabras: ['STANLEY'], marca: 'STANLEY' },
  { palabras: ['BAHCO'], marca: 'BAHCO' },
  { palabras: ['NORTON'], marca: 'NORTON' },
  { palabras: ['IRIMO'], marca: 'IRIMO' },
  { palabras: ['MAKITA'], marca: 'MAKITA' },
  { palabras: ['DEWALT'], marca: 'DEWALT' },
  { palabras: ['HITACHI','HIKOKI'], marca: 'HiKOKI' },
  { palabras: ['DREMEL'], marca: 'DREMEL' },
  { palabras: ['EINHELL'], marca: 'EINHELL' },
  { palabras: ['KNIPEX'], marca: 'KNIPEX' },
  { palabras: ['LOCTITE'], marca: 'LOCTITE' },
  { palabras: ['3M ','3M™'], marca: '3M' },
  { palabras: ['FISCHER','FISHER'], marca: 'FISCHER' },
  { palabras: ['KUSHIRO'], marca: 'KUSHIRO' },
  { palabras: ['TEKBOND'], marca: 'TEKBOND' },
  { palabras: ['HAMILTON'], marca: 'HAMILTON' },
  { palabras: ['ROMALUS'], marca: 'ROMALUS' },
  { palabras: ['BONDHUS'], marca: 'BONDHUS' },
  { palabras: ['GACINOL'], marca: 'GACINOL' },
  { palabras: ['BLUETOOLS'], marca: 'BLUETOOLS' },
  { palabras: ['SIN PAR'], marca: 'SIN PAR' },
  { palabras: ['DUROLL'], marca: 'DUROLL' },
  { palabras: ['CROSSMASTER'], marca: 'CROSSMASTER' },
  { palabras: [' CROSS.'], marca: 'CROSSMASTER' },
  { palabras: ['KWB'], marca: 'KWB' },
  { palabras: ['BAROVO'], marca: 'BAROVO' },
  { palabras: ['EZETA'], marca: 'EZETA' },
  { palabras: ['ETHEOS'], marca: 'ETHEOS' },
  { palabras: ['DRIVEN'], marca: 'DRIVEN' },
  { palabras: ['PERFECTO'], marca: 'PERFECTO' },
  { palabras: ['CHEMPO'], marca: 'CHEMPO' },
  { palabras: ['GLOSS'], marca: 'GLOSS' },
  { palabras: ['DORMER'], marca: 'DORMER' },
  { palabras: ['SIKA'], marca: 'SIKA' },
  { palabras: ['SCOTCH'], marca: 'SCOTCH-3M' },
  { palabras: ['KLINGSPOR'], marca: 'KLINGSPOR' },
  { palabras: ['ENERGIZER'], marca: 'ENERGIZER' },
  { palabras: ['SANDFLEX','BAHCO SANDFLEX'], marca: 'BAHCO' },
  { palabras: ['HONDA'], marca: 'HONDA' },
  { palabras: ['LONCIN'], marca: 'LONCIN' },
  { palabras: ['LAVOR'], marca: 'LAVOR' },
  { palabras: ['RUBI'], marca: 'RUBI' },
  { palabras: ['STANLEY FATMAX'], marca: 'STANLEY' },
  { palabras: ['MORA SUECO','MORA '], marca: 'MORA' },
  { palabras: ['ALEBA'], marca: 'ALEBA' },
  { palabras: ['INTERPUMP'], marca: 'INTERPUMP' },
  { palabras: ['PHILIPS'], marca: 'PHILIPS' },
  { palabras: ['COMMAND BRAND'], marca: 'COMMAND' },
  { palabras: ['SCOTCH-BRITE'], marca: 'SCOTCH-BRITE' },
  { palabras: ['AFIX'], marca: 'AFIX' },
  { palabras: ['DP-MAG','DP '], marca: 'EINHELL' },

  { palabras: ['ALICATE C.DIAG','ALICATE COR','ALICATE CORTA','ALICATE CORTE','ALICATE ENTALLAR','ALICATE P/ CITRICOS','ALICATE PELACABLE','ALICATE CORTAPER'], marca: 'CROSSMASTER' },
  { palabras: ['SMART PAINT'], marca: 'SMART PAINT' },
  { palabras: ['FLEX ONE'], marca: 'MILWAUKEE' },
  { palabras: ['AMOL. BANCO','AMOLAD. ANG','AMOLAD. RECTA'], marca: 'EINHELL' },
  { palabras: ['ALISADORA PISO'], marca: 'GENERICO' },
  { palabras: ['APAREJO ELECT'], marca: 'GENERICO' },
  { palabras: ['AEROGRAFO PRO'], marca: 'GENERICO' },
  { palabras: ['ACEITE MULTIUSO'], marca: 'GENERICO' },
  { palabras: ['ADAPTADOR BOCALLAVE','ADAPTADOR 3/4"H','ACOPLE REMOL'], marca: 'GENERICO' },


  { palabras: ['APAREJO MANUAL A CADENA'], marca: 'DUROLL' },
  { palabras: ['ARANDELA PLANA'], marca: 'GENERICO' },
  { palabras: ['ARCO NIVELADOR/ESPACIADOR'], marca: 'GENERICO' },
  { palabras: ['ARCO SIERRA','ARCO SIERRA BAJO','ARCO SIERRA ECONOMICO','ARCO SIERRA JUNIOR','ARCO SIERRA MECANICO','ARCO SIERRA MINI','ARCO SIERRA PODA','ARCO SIERRA PROF'], marca: 'CROSSMASTER' },
  { palabras: ['ARENADOR PORTATIL'], marca: 'GENERICO' },
  { palabras: ['AROSELLOS'], marca: 'GENERICO' },
  { palabras: ['ASPERSOR DE PISO','ASPERSOR GIRATORIO','ASPERSOR REGADOR'], marca: 'CROSSMASTER' },
  { palabras: ['ASPIRAD/SOPLA','ASPIRADORA POL'], marca: 'EINHELL' },
  { palabras: ['ATOMIZADOR/PULVERIZADOR BTA'], marca: 'GENERICO' },
  { palabras: ['ATORNILLAD. NEUM'], marca: 'GENERICO' },
  { palabras: ['ATORNILLADOR A BATERIA 3','ATORNILLADOR A BATERIA 3.6V'], marca: 'EINHELL' },
  { palabras: ['ATORNILLADOR IMPAC BAT 18V FLEXONE'], marca: 'MILWAUKEE' },
  { palabras: ['ATORNILLADOR IMPAC BATERIA 1/4"-12V-DP'], marca: 'EINHELL' },
  { palabras: ['BANDA SF BIM','BANDA SIN FIN BIMETALICA','BANDA SIN FIN Z'], marca: 'BAHCO' },
  { palabras: ['BANDEJA MAGNETICA REDONDA'], marca: 'GENERICO' },
  { palabras: ['BANDEJA RECOLECTORA FLUIDOS'], marca: 'CROSSMASTER' },
  { palabras: ['BARRA ADHESIVA TRANSP'], marca: 'GENERICO' },
  { palabras: ['BARRA DE EXTENSION','BARRA EXTENSION'], marca: 'GENERICO' },
  { palabras: ['BARRE HOJAS NEGRO'], marca: 'GENERICO' },
  { palabras: ['BASE MAGNETICA ARTICULADA'], marca: 'CROSSMASTER' },
  { palabras: ['BATERIA 12V - 1.5 A - P/9992981 DP','BATERIA 40V -6.0A TRACTOR DP'], marca: 'EINHELL' },
  { palabras: ['BIDON COMBUSTIBLE'], marca: 'CROSSMASTER' },
  { palabras: ['BIT SECCION'], marca: 'GENERICO' },


  { palabras: ['BOCALLAVE CROSS'], marca: 'CROSSMASTER' },
  { palabras: ['BANDA SF BIN INTENSS'], marca: 'EBERLE' },
  { palabras: ['BITS 9.52'], marca: 'GENERICO' },
  { palabras: ['ARANDELA.PLANA ZINC'], marca: 'GENERICO' },


  { palabras: ['BOCALLAVE-IMPACTO CROSS','BOCALLAVE-IMPACTO CORSS'], marca: 'CROSSMASTER' },
  { palabras: ['BOLSO P/HERRRAM','BOLSO P/TERMO+SET','BOLSO PORTA TERMO','BOQUILLA RIEGO AJUSTABLE CROSS','BOQUILLA RIEGO AJUSTAST'], marca: 'CROSSMASTER' },
  { palabras: ['BOLSO ABIERTO P/HERR','BOLSO PORTA HERRAMIENTAS C/RUEDAS'], marca: 'GENERICO' },
  { palabras: ['BOQUILLA TERMOFUSION Ø50 DP','BOQUILLA TERMOFUSION Ø75 DP','BOQUILLA TERMOFUSION Ø90 DP','BORDEADORA ELECTRICA 300W','BORDEADORA ELECTRICA 450W'], marca: 'EINHELL' },
  { palabras: ['BOMBA ENGRASADORA','BOMBA MANUAL APTA','BOMBA NEUM P/TRASV'], marca: 'GENERICO' },
  { palabras: ['BROCA ACERO CON WIDIA','BROCA ACERO WIDIA','BROCA ALAMBR','BROCA Aº Cº','BROCA CILINDRICA AºRº'], marca: 'GENERICO' },


  { palabras: ['CADENA CON CANDADO','CADENA PLASTICA ROJA BLANCA'], marca: 'CROSSMASTER' },
  { palabras: ['CAJA MET.','CAJA MULTIUSO','CAJA PLASTICA','CAJA PORTA HERRAMIENTAS ALU.','CAJA PORTA HERRAMIENTAS FUELLE','CAJA PORTA-HERR'], marca: 'CROSSMASTER' },
  { palabras: ['CALIBRE ACERO INOX. 150MM CROSS','CALIBRE DIGITAL-A.INOX','CALIBRE DIGITAL-PLAST','CALIBRE FIBRA CARBONO'], marca: 'CROSSMASTER' },
  { palabras: ['CAMILLA MECANICO PLASTICA CROSS'], marca: 'CROSSMASTER' },
  { palabras: ['CANDADO BRONCE','CANDADO CON CABLE ACERO','CANDADO PARA DISCO FRENO CROSS','CANDADO TIPO'], marca: 'CROSSMASTER' },
  { palabras: ['CARRO ACERO 200KG','CARRO ALUMINIO PLEGABLE 70KG. CROSS','CARRO PLEGABLE C/PLATAFORMA 150KG','CARRO PLEGABLE C/PLATAFORMA 300KG','CARRO+CARRETILLA ACERO'], marca: 'CROSSMASTER' },
  { palabras: ['CARRO TRASL. P/APAREJO'], marca: 'DUROLL' },
  { palabras: ['CEPILLO ALAMBRE CONI CROS','CEPILLO ALAMBRE CROS','CEPILLO ESCOFINA C. SECO'], marca: 'CROSSMASTER' },
  { palabras: ['CEPILLADORA BANCO PORTATIL 1800W DP','CEPILLADORA MANUAL 82X3MM 850W DP'], marca: 'EINHELL' },
  { palabras: ['C CESPED XAR','C CESPED XEL','C CESPED XER','C. CESPED ELECTRICA 1200W'], marca: 'EINHELL' },
  { palabras: ['C.CESPED 3.5HP','C.CESPED 3.75HP','C.CESPED 5HP'], marca: 'GENERICO' },
  { palabras: ['CABEZAL P/COMPRESOR'], marca: 'GENERICO' },
  { palabras: ['CABO DE VIDA'], marca: 'GENERICO' },
  { palabras: ['CAJA MET. 350X180','CAJA MET. 375X180','CAJA MET. 400X180','CAJA MET. 500X180','CAJA MET.FUELLE'], marca: 'CROSSMASTER' },
  { palabras: ['CAMARA INSPECCION ENDOSCOPICA'], marca: 'GENERICO' },
  { palabras: ['CARGADOR BATERIA 13.5V','CARGADOR BATERIA 21V ENTRADA 12V FLEX','CARGADOR BATERIA 40V-3.0A TRACTOR DP','CARGADOR BATERIA 5.5V'], marca: 'EINHELL' },
  { palabras: ['CARGADOR-ARRANCADOR XP'], marca: 'GENERICO' },
  { palabras: ['CARRO ENROLLA MANGUERA'], marca: 'GENERICO' },
  { palabras: ['CARRO TOOL CHEST'], marca: 'GENERICO' },
  { palabras: ['BROCA DE ACERO SDS-PLUS','BROCA ESCALONADA DE 4-32MM'], marca: 'GENERICO' },

  // BROCAS ACERO RAPIDO SIN MARCA — asignar genérico
  { palabras: ['ACERO RAPIDO Ø','ACERO RAPIDO 9'], marca: 'GENERICO' },
  { palabras: ['SDS PLUS'], marca: 'GENERICO' },
];

async function clasificar(aplicar: boolean) {
  const { rows } = await pool.query(
    `SELECT id, nombre FROM erp_productos WHERE (marca IS NULL OR marca = '') AND activo = true`
  );

  console.log(`\nProductos sin marca: ${rows.length}`);

  let clasificados = 0;
  let sin_match = 0;
  const resultados: { id: number; nombre: string; marca: string }[] = [];

  for (const p of rows) {
    const nombre = (p.nombre || '').toUpperCase();
    let match = false;

    for (const regla of MARCAS) {
      for (const palabra of regla.palabras) {
        if (nombre.includes(palabra.toUpperCase())) {
          resultados.push({ id: p.id, nombre: p.nombre, marca: regla.marca });
          clasificados++;
          match = true;
          break;
        }
      }
      if (match) break;
    }
    if (!match) sin_match++;
  }

  console.log(`\nCLASIFICADOS: ${clasificados}`);
  console.log(`SIN MATCH: ${sin_match}`);

  const resumen: Record<string, number> = {};
  for (const r of resultados) {
    resumen[r.marca] = (resumen[r.marca] || 0) + 1;
  }
  console.log('\nRESUMEN POR MARCA:');
  Object.entries(resumen).sort((a,b) => b[1]-a[1]).forEach(([m,c]) => console.log(`  ${m}: ${c}`));

  if (aplicar) {
    console.log('\nAPLICANDO...');
    for (const r of resultados) {
      await pool.query(`UPDATE erp_productos SET marca=$1 WHERE id=$2`, [r.marca, r.id]);
    }
    console.log(`✓ ${clasificados} productos actualizados`);
  } else {
    console.log('\nMODO PREVIEW — para aplicar: node dist/scripts/clasificador-marcas.js aplicar');
  }

  await pool.end();
}

const aplicar = process.argv[2] === 'aplicar';
clasificar(aplicar).catch(console.error);
