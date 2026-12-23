import { Workbook, type Column, type Worksheet } from 'exceljs';

export interface BandejaReporte {
  codigo: string;
  siembra_id: string;
  establecimiento: string | null;
  producto: string | null;
  variedad: string | null;
  lote_semilla_id: string;
  lote_semilla: string | null;
  batch: string | null;
  lote_sustrato: string | null;
  lote_vermiculita: string | null;
  grado_vermiculita: number | null;
  /** Fechas como 'YYYY-MM-DD', en hora del invernadero. */
  fecha_siembra: string;
  fecha_entrada: string | null;
  dias_en_nursery: number | null;
  carencia_hasta: string | null;
  responsable: string | null;
  observaciones: string | null;
}

export type BacheReporte = BandejaReporte & { cantidad: number };

/**
 * Una fila por bache. Un bache puede mezclar lotes de semilla, y sus bandejas
 * pueden diferir en entrada o carencia: en ese caso ocupa más de una fila.
 */
export function agruparPorBache(bandejas: BandejaReporte[]): BacheReporte[] {
  const grupos = new Map<string, BacheReporte>();
  for (const b of bandejas) {
    const clave = [
      b.siembra_id,
      b.lote_semilla_id,
      b.fecha_entrada,
      b.carencia_hasta,
    ].join('|');
    const g = grupos.get(clave);
    if (g) g.cantidad++;
    else grupos.set(clave, { ...b, cantidad: 1 });
  }
  return [...grupos.values()];
}

// Excel no tiene zona horaria: medianoche UTC se ve como ese mismo día.
const fecha = (d: string | null) => d && new Date(`${d}T00:00:00Z`);
const FORMATO_FECHA = { numFmt: 'dd/mm/yyyy' };

type Columna = Partial<Column> & { header: string; key: string };
const FECHAS_Y_DIAS: Columna[] = [
  { header: 'Sowing date', key: 'siembra', width: 14, style: FORMATO_FECHA },
  { header: 'Nursery entry', key: 'entrada', width: 14, style: FORMATO_FECHA },
  { header: 'Days in nursery', key: 'dias', width: 16 },
  {
    header: 'Withholding until',
    key: 'carencia',
    width: 18,
    style: FORMATO_FECHA,
  },
  { header: 'Responsible', key: 'responsable', width: 26 },
];
const ORIGEN: Columna[] = [
  { header: 'Site', key: 'establecimiento', width: 22 },
  { header: 'Product', key: 'producto', width: 22 },
  { header: 'Variety', key: 'variedad', width: 20 },
  { header: 'Seed lot', key: 'lote_semilla', width: 20 },
  { header: 'Seed batch', key: 'batch', width: 16 },
];

const fila = (b: BandejaReporte) => ({
  ...b,
  siembra: fecha(b.fecha_siembra),
  entrada: fecha(b.fecha_entrada),
  dias: b.dias_en_nursery,
  carencia: fecha(b.carencia_hasta),
});

function hoja(wb: Workbook, nombre: string, columnas: Columna[]): Worksheet {
  const ws = wb.addWorksheet(nombre, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  ws.columns = columnas;
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columnas.length },
  };
  return ws;
}

export async function generarExcelNursery(
  bandejas: BandejaReporte[],
): Promise<Buffer> {
  const wb = new Workbook();

  const resumen = hoja(wb, 'Summary', [
    ...ORIGEN,
    { header: 'Trays', key: 'cantidad', width: 10 },
    ...FECHAS_Y_DIAS,
    { header: 'Notes', key: 'observaciones', width: 40 },
  ]);
  for (const b of agruparPorBache(bandejas))
    resumen.addRow({ ...fila(b), cantidad: b.cantidad });
  // Fuera del rango del filtro y separado, para que ordenar no lo mueva.
  resumen.addRow({});
  resumen.addRow({
    establecimiento: 'Total',
    cantidad: bandejas.length,
  }).font = { bold: true };

  const detalle = hoja(wb, 'Trays', [
    { header: 'Tray code', key: 'codigo', width: 40 },
    ...ORIGEN,
    { header: 'Substrate lot', key: 'lote_sustrato', width: 20 },
    { header: 'Vermiculite lot', key: 'lote_vermiculita', width: 20 },
    { header: 'Vermiculite grade', key: 'grado_vermiculita', width: 18 },
    ...FECHAS_Y_DIAS,
  ]);
  for (const b of bandejas) detalle.addRow(fila(b));

  return Buffer.from(await wb.xlsx.writeBuffer());
}
