import * as fs from 'fs';
import * as https from 'https';

const CERT_PATH = '/var/www/tungs-erp/certs/tungs.crt';
const KEY_PATH  = '/var/www/tungs-erp/certs/tungs.key';
const WSAA_URL_PROD = 'https://wsaa.afip.gov.ar/ws/services/LoginCms';
const WSAA_URL_TEST = 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms';
const PADRON_A4_URL_PROD = 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA4';
const PADRON_A4_URL_TEST = 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA4';
const PADRON_A9_URL_PROD = 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA9';
const PADRON_A9_URL_TEST = 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA9';

let wsaaCache: { token: string; sign: string; expira: Date } | null = null;

function parseXML(xml: string, tag: string): string {
  const match = xml.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>'));
  return match ? match[1].trim() : '';
}

function buildTRA(service: string): string {
  const now = new Date();
  const from = new Date(now.getTime() - 60000 - 10800000).toISOString().slice(0,19) + '-03:00';
  const to   = new Date(now.getTime() + 43200000 - 10800000).toISOString().slice(0,19) + '-03:00';
  const uid  = Math.floor(Math.random() * 2000000000);
  return '<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>' + uid + '</uniqueId><generationTime>' + from + '</generationTime><expirationTime>' + to + '</expirationTime></header><service>' + service + '</service></loginTicketRequest>';
}

async function soapCall(url: string, body: string): Promise<string> {
  const envelope = '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>' + body + '</soapenv:Body></soapenv:Envelope>';
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = https.request({
      hostname: urlObj.hostname, path: urlObj.pathname, method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=UTF-8', 'SOAPAction': '""', 'Content-Length': Buffer.byteLength(envelope) }
    }, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('ARCA timeout')); });
    req.write(envelope); req.end();
  });
}

export async function getWSAAToken(service: string = 'ws_sr_padron_a9'): Promise<{ token: string; sign: string }> {
  if (wsaaCache && new Date() < wsaaCache.expira) return { token: wsaaCache.token, sign: wsaaCache.sign };
  if (!fs.existsSync(CERT_PATH) || !fs.existsSync(KEY_PATH)) throw new Error('Certificado ARCA no configurado');
  const env = process.env.ARCA_ENV || 'homologacion';
  const url = env === 'produccion' ? WSAA_URL_PROD : WSAA_URL_TEST;
  const tra = buildTRA(service);
  const { execSync } = require('child_process');
  const traFile = '/tmp/tra_' + Date.now() + '.xml';
  fs.writeFileSync(traFile, tra);
  const cmsB64 = execSync('openssl smime -sign -in ' + traFile + ' -signer ' + CERT_PATH + ' -inkey ' + KEY_PATH + ' -outform DER -nodetach 2>/dev/null | base64 -w0').toString().trim();
  fs.unlinkSync(traFile);
  const body = '<ser:loginCms xmlns:ser="http://wsaa.view.sua.dvadac.desein.afip.gov"><ser:in0>' + cmsB64 + '</ser:in0></ser:loginCms>';
  const response = await soapCall(url, body);
  const token = parseXML(response, 'token');
  const sign  = parseXML(response, 'sign');
  if (!token || !sign) throw new Error('WSAA error: ' + response.slice(0, 400));
  wsaaCache = { token, sign, expira: new Date(Date.now() + 10 * 3600000) };
  return { token, sign };
}

function parsePersonaA4(xml: string, cuit: string): any {
  const impuestos = xml.match(/<[^:]*:?impuesto>([\s\S]*?)<\/[^:]*:?impuesto>/g) || [];
  let condicionIva = 'NO_INSCRIPTO';
  for (const imp of impuestos) {
    const id = parseXML(imp, 'ns2:idImpuesto') || parseXML(imp, 'idImpuesto');
    const estado = parseXML(imp, 'ns2:estado') || parseXML(imp, 'estado');
    if (estado === 'AC') {
      if (id === '30') { condicionIva = 'RESPONSABLE_INSCRIPTO'; break; }
      if (id === '32') { condicionIva = 'EXENTO'; break; }
      if (id === '163') { condicionIva = 'MONOTRIBUTO'; break; }
    }
  }
  const domicilios = xml.match(/<[^:]*:?domicilio>([\s\S]*?)<\/[^:]*:?domicilio>/g) || [];
  let dom: any = {};
  for (const d of domicilios) {
    const tipo = parseXML(d, 'ns2:tipoDomicilio') || parseXML(d, 'tipoDomicilio');
    if (tipo === 'FISCAL' || !dom.calle) {
      dom = {
        calle: parseXML(d, 'ns2:calle') || parseXML(d, 'calle'),
        numero: parseXML(d, 'ns2:numero') || parseXML(d, 'numero'),
        localidad: parseXML(d, 'ns2:localidad') || parseXML(d, 'localidad'),
        provincia: parseXML(d, 'ns2:descripcionProvincia') || parseXML(d, 'descripcionProvincia'),
        cp: parseXML(d, 'ns2:codPostal') || parseXML(d, 'codPostal')
      };
    }
  }
  const estadoClave = parseXML(xml, 'ns2:estadoClave') || parseXML(xml, 'estadoClave');
  return {
    cuit,
    razon_social: parseXML(xml, 'ns2:razonSocial') || parseXML(xml, 'razonSocial'),
    tipo_persona: parseXML(xml, 'ns2:tipoPersona') || parseXML(xml, 'tipoPersona'),
    estado_clave: estadoClave,
    activo: estadoClave === 'ACTIVO',
    condicion_iva: condicionIva,
    actividad_principal: parseXML(xml, 'ns2:idActividad') || parseXML(xml, 'idActividad'),
    fecha_inicio_actividades: parseXML(xml, 'ns2:fechaInscripcion') || parseXML(xml, 'fechaInscripcion'),
    domicilio_fiscal: dom
  };
}

function parsePersonaA9(xml: string, cuit: string): any {
  const chequesRech = parseInt(parseXML(xml, 'ns2:cantChequesRechazados') || parseXML(xml, 'cantChequesRechazados') || '0');
  const situacion = parseInt(parseXML(xml, 'ns2:situacion') || parseXML(xml, 'situacion') || '1');
  const empleador = xml.includes('>S<') && xml.toLowerCase().includes('empleador');
  const actividades: any[] = [];
  const actMatches = xml.match(/<[^:]*:?actividad>([\s\S]*?)<\/[^:]*:?actividad>/g) || [];
  actMatches.slice(0, 5).forEach((act) => {
    actividades.push({
      id: parseXML(act, 'ns2:idActividad') || parseXML(act, 'idActividad'),
      descripcion: parseXML(act, 'ns2:descripcionActividad') || parseXML(act, 'descripcionActividad'),
      orden: parseXML(act, 'ns2:orden') || parseXML(act, 'orden')
    });
  });
  return { cuit, bcra_situacion: situacion, bcra_cheques_rechazados: chequesRech, es_empleador: empleador, actividades };
}

export async function consultarPadronA4(cuitConsultado: string): Promise<any> {
  const cuit = cuitConsultado.replace(/[-\s]/g, '');
  const { token, sign } = await getWSAAToken('ws_sr_padron_a4');
  const cuitEmpresa = process.env.ARCA_CUIT || '';
  const env = process.env.ARCA_ENV || 'homologacion';
  const url = env === 'produccion' ? PADRON_A4_URL_PROD : PADRON_A4_URL_TEST;
  const body = '<per:getPersona xmlns:per="http://a4.servicios.afip.gov"><per:token>' + token + '</per:token><per:sign>' + sign + '</per:sign><per:cuitRepresentada>' + cuitEmpresa + '</per:cuitRepresentada><per:idPersona>' + cuit + '</per:idPersona></per:getPersona>';
  const response = await soapCall(url, body);
  if (response.includes('faultstring')) throw new Error('A4: ' + parseXML(response, 'faultstring'));
  return parsePersonaA4(response, cuit);
}

export async function consultarPadronA9(cuitConsultado: string): Promise<any> {
  const cuit = cuitConsultado.replace(/[-\s]/g, '');
  const { token, sign } = await getWSAAToken('ws_sr_padron_a9');
  const cuitEmpresa = process.env.ARCA_CUIT || '';
  const env = process.env.ARCA_ENV || 'homologacion';
  const url = env === 'produccion' ? PADRON_A9_URL_PROD : PADRON_A9_URL_TEST;
  const body = '<per:getPersona xmlns:per="http://a9.servicios.afip.gov"><per:token>' + token + '</per:token><per:sign>' + sign + '</per:sign><per:cuitRepresentada>' + cuitEmpresa + '</per:cuitRepresentada><per:idPersona>' + cuit + '</per:idPersona></per:getPersona>';
  const response = await soapCall(url, body);
  if (response.includes('faultstring')) throw new Error('A9: ' + parseXML(response, 'faultstring'));
  return parsePersonaA9(response, cuit);
}

export async function consultarContribuyente(cuit: string): Promise<{ ok: boolean; data?: any; error?: string }> {
  try {
    const cuitLimpio = cuit.replace(/[-\s]/g, '');
    if (cuitLimpio.length !== 11) return { ok: false, error: 'CUIT inválido' };
    const [a4, a9] = await Promise.allSettled([consultarPadronA4(cuitLimpio), consultarPadronA9(cuitLimpio)]);
    const datosA4 = a4.status === 'fulfilled' ? a4.value : null;
    const datosA9 = a9.status === 'fulfilled' ? a9.value : null;
    if (!datosA4 && !datosA9) return { ok: false, error: (a4 as any).reason?.message || (a9 as any).reason?.message || 'Sin datos' };
    return { ok: true, data: {
      cuit: cuitLimpio,
      razon_social: datosA4?.razon_social,
      tipo_persona: datosA4?.tipo_persona,
      estado_clave: datosA4?.estado_clave,
      activo: datosA4?.activo,
      condicion_iva: datosA4?.condicion_iva,
      actividad_principal: datosA4?.actividad_principal,
      fecha_inicio_actividades: datosA4?.fecha_inicio_actividades,
      domicilio_fiscal: datosA4?.domicilio_fiscal,
      bcra_situacion: datosA9?.bcra_situacion ?? 1,
      bcra_cheques_rechazados: datosA9?.bcra_cheques_rechazados ?? 0,
      es_empleador: datosA9?.es_empleador ?? false,
      actividades: datosA9?.actividades ?? [],
      error_a4: a4.status === 'rejected' ? (a4 as any).reason?.message : null,
      error_a9: a9.status === 'rejected' ? (a9 as any).reason?.message : null,
    }};
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}
