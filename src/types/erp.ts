export type TipoComprobante = '01' | '06' | '19' | '03' | '08' | '02' | '07' | '91';
export type EstadoComprobante = 'borrador' | 'autorizado' | 'anulado';
export type Moneda = 'PES' | 'USD' | 'EUR';
export type TipoInstrumento = 'fisico' | 'echeq';
export type TipoOperacion = 'recibido' | 'emitido';
export type EstadoCheque =
  | 'en_cartera' | 'depositado' | 'rechazado'
  | 'endosado' | 'avalado' | 'descontado' | 'pagado' | 'vencido';
export const PAIS_TDF = '250';
export type DestinoFE = 'exterior' | 'tdf';
export type TipoMovStock =
  | 'entrada' | 'salida' | 'reserva' | 'ajuste' | 'transferencia';

export interface PuntoVenta {
  id: number;
  numero: number;
  descripcion: string;
  ultimo_fa: number;
  ultimo_fb: number;
  ultimo_fe: number;
  ultimo_nca: number;
  ultimo_ncb: number;
  ultimo_nda: number;
  ultimo_ndb: number;
  ultimo_remito: number;
  activo: boolean;
}

export interface Comprobante {
  id: number;
  tipo: TipoComprobante;
  punto_venta_id: number;
  numero: number;
  cae: string | null;
  cae_vencimiento: string | null;
  fecha_emision: string;
  cliente_id: number | null;
  cuit_receptor: string | null;
  moneda: Moneda;
  tipo_cambio: number;
  importe_neto_gravado: number;
  importe_iva: number;
  importe_total: number;
  estado: EstadoComprobante;
  dux_origen: boolean;
  created_by: number;
}

export interface ItemComprobante {
  id?: number;
  comprobante_id: number;
  descripcion: string;
  cantidad: number;
  unidad_medida?: string;
  precio_unitario: number;
  alicuota_iva: number;
  importe_iva: number;
  importe_total: number;
}

export interface Cheque {
  id?: number;
  tipo_instrumento: TipoInstrumento;
  tipo_operacion: TipoOperacion;
  banco: string;
  numero: string;
  cuit_librador: string;
  importe: number;
  fecha_emision: string;
  fecha_vencimiento: string;
  estado: EstadoCheque;
  cliente_id?: number;
  echeq_id?: string;
}
