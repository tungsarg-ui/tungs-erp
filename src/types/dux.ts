export interface DetalleDux {
  cod_item: string;
  item: string;
  ctd: string | number;
  precio_uni: string | number;
  porc_desc: string | number;
  porc_iva: string | number;
  comentarios: string | null;
  costo: string | number;
  moneda: string;
}

export type TipoCompDux =
  | 'FACTURA'
  | 'COMPROBANTE_VENTA'
  | 'FACTURA_FCE_MIPYMES'
  | 'NOTA_CREDITO'
  | 'NOTA_CREDITO_FCE_MI_PYMES'
  | 'NOTA_DEBITO'
  | 'NOTA_DEBITO_FCE_MI_PYMES';

export type LetraComp = 'A' | 'B' | 'C' | 'X';

export interface FacturaDux {
  id: number;
  id_cliente: number;
  id_empresa: number;
  id_personal: number;
  nro_pto_vta: string;
  nro_doc: number | null;
  tipo_comp: TipoCompDux;
  letra_comp: LetraComp;
  nro_comp: number;
  fecha_comp: string;
  nro_pedido: number | null;
  monto_exento: string | number;
  monto_gravado: string | number;
  monto_iva: string | number;
  monto_desc: string | number;
  total: string | number;
  apellido_razon_soc: string;
  nombre: string | null;
  cuit: string | null;
  nro_cae_cai: string | null;
  fecha_vencimiento_cae_cai: string | null;
  anulada: 'S' | 'N';
  anulada_boolean: boolean;
  fecha_registro: string;
  url_factura: string | null;
  detalles: DetalleDux[];
}

export interface PaginadoDux<T> {
  paging: { total: number; offset: number | null; limit: number; };
  results: T[];
}
