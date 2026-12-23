import type { BandejaReporte } from './nursery-report.excel';

const escapar = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Asunto y cuerpo del mail. `dia` es 'YYYY-MM-DD'. */
export function armarMail(dia: string, bandejas: BandejaReporte[]) {
  const fecha = dia.split('-').reverse().join('/');
  const porProducto = new Map<string, number>();
  for (const b of bandejas) {
    const p = b.producto ?? 'No product';
    porProducto.set(p, (porProducto.get(p) ?? 0) + 1);
  }
  const lineas = [...porProducto].map(([p, n]) => `${p}: ${n}`);
  const intro = bandejas.length
    ? `Trays in the nursery as of ${fecha}: ${bandejas.length}.`
    : `There are no trays in the nursery as of ${fecha}.`;
  const cierre = bandejas.length
    ? 'The attached Excel file has the summary by batch and the detail by tray.'
    : 'The attached Excel file is empty for that reason.';

  return {
    subject: `Weekly nursery report - ${fecha}`,
    text: [intro, ...lineas.map((l) => `- ${l}`), cierre].join('\n'),
    html:
      `<p>${intro}</p>` +
      (lineas.length
        ? `<ul>${lineas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul>`
        : '') +
      `<p>${cierre}</p>`,
  };
}
