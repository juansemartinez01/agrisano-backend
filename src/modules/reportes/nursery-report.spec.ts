import { Workbook } from 'exceljs';
import {
  type NurseryReportConfig,
  periodoVigente,
  problemasDeEnvio,
  problemasDeProgramacion,
} from './nursery-report.config';
import {
  agruparPorBache,
  type BandejaReporte,
  generarExcelNursery,
} from './nursery-report.excel';
import { armarMail } from './nursery-report.mail';
import { type Mail, MailError, ResendClient } from './resend.client';

const bandeja = (extra: Partial<BandejaReporte> = {}): BandejaReporte => ({
  codigo: 'B1',
  siembra_id: 's1',
  establecimiento: 'Farm',
  producto: 'Choy Sum',
  variedad: null,
  lote_semilla_id: 'l1',
  lote_semilla: 'SEED-1',
  batch: null,
  lote_sustrato: 'SUB-1',
  lote_vermiculita: null,
  grado_vermiculita: null,
  fecha_siembra: '2026-12-01',
  fecha_entrada: '2026-12-05',
  dias_en_nursery: 16,
  carencia_hasta: null,
  responsable: 'Ana Paz',
  observaciones: null,
  ...extra,
});

describe('periodoVigente (lunes 07:00 de Sydney)', () => {
  const p = (iso: string) => periodoVigente(new Date(iso), 'monday', '07:00');

  it('abre a la hora exacta y dura 24 horas', () => {
    // Verano: Sydney = UTC+11. Lunes 21/12/2026 07:00 = domingo 20:00Z.
    expect(p('2026-12-20T19:59:59Z')).toBeNull();
    expect(p('2026-12-20T20:00:00Z')).toBe('2026-12-21');
    expect(p('2026-12-21T19:59:00Z')).toBe('2026-12-21');
    expect(p('2026-12-21T20:00:00Z')).toBeNull();
  });

  it('respeta el horario de invierno (UTC+10)', () => {
    // Lunes 06/07/2026 07:00 = domingo 21:00Z.
    expect(p('2026-07-05T20:59:00Z')).toBeNull();
    expect(p('2026-07-05T21:00:00Z')).toBe('2026-07-06');
  });
});

describe('configuración', () => {
  const ok: NurseryReportConfig = {
    enabled: true,
    day: 'monday',
    time: '07:00',
    to: ['a@x.com'],
    from: 'Agrisano <r@x.com>',
    apiKey: 'k',
    tenantId: 't',
  };
  it('nombra las variables que faltan o están mal', () => {
    expect(problemasDeProgramacion(ok)).toEqual([]);
    expect(
      problemasDeEnvio({ ...ok, apiKey: null, to: ['a@x.com', 'mal'] }),
    ).toEqual(['RESEND_API_KEY', 'NURSERY_REPORT_TO']);
    expect(
      problemasDeProgramacion({ ...ok, day: 'lunes', time: '7:00' }),
    ).toEqual(['NURSERY_REPORT_DAY', 'NURSERY_REPORT_TIME']);
  });
});

describe('Excel', () => {
  const filas = [
    bandeja(),
    bandeja({ codigo: 'B2' }),
    bandeja({ codigo: 'B3', carencia_hasta: '2026-12-30' }),
    bandeja({ codigo: 'B4', lote_semilla_id: 'l2', producto: '=1+1' }),
  ];

  it('agrupa por bache, separando lo que difiere', () => {
    expect(agruparPorBache(filas).map((g) => g.cantidad)).toEqual([2, 1, 1]);
  });

  it('genera las dos hojas, con fechas y textos como tales', async () => {
    const wb = new Workbook();
    const archivo = await generarExcelNursery(filas);
    await wb.xlsx.load(archivo as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Trays']);

    const s = wb.getWorksheet('Summary')!;
    const col = (ws: typeof s, nombre: string) =>
      (ws.getRow(1).values as string[]).indexOf(nombre);
    expect(s.getCell(2, col(s, 'Trays')).value).toBe(2);
    expect(s.getCell(s.rowCount, col(s, 'Trays')).value).toBe(4);
    const entrada = s.getCell(2, col(s, 'Nursery entry'));
    expect(entrada.value).toEqual(new Date('2026-12-05T00:00:00Z'));
    expect(entrada.numFmt).toBe('dd/mm/yyyy');

    const t = wb.getWorksheet('Trays')!;
    expect(t.rowCount).toBe(5);
    expect(t.getCell(5, col(t, 'Product')).value).toBe('=1+1');
  });
});

describe('mail', () => {
  it('resume por producto y escapa el HTML', () => {
    const m = armarMail('2026-12-21', [
      bandeja(),
      bandeja({ producto: '<b>' }),
    ]);
    expect(m.subject).toBe('Weekly nursery report - 21/12/2026');
    expect(m.text).toContain('- Choy Sum: 1');
    expect(m.html).toContain('<li>&lt;b&gt;: 1</li>');
  });
  it('avisa cuando nursery está vacío', () => {
    expect(armarMail('2026-12-21', []).text).toContain('There are no trays');
  });
});

describe('ResendClient', () => {
  const mail = {} as Mail;
  const enviar = () => new ResendClient().enviar('k', 'c1', mail);
  const responder = (status: number, body: object) =>
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  afterEach(() => jest.restoreAllMocks());

  it('manda la clave de idempotencia y devuelve el id', async () => {
    const f = responder(200, { id: 'abc' });
    expect(await enviar()).toBe('abc');
    expect(f.mock.calls[0][1]?.headers).toMatchObject({
      'Idempotency-Key': 'nursery-report/c1',
    });
  });
  it('misma clave con otro contenido = ya se había enviado', async () => {
    responder(409, { name: 'invalid_idempotent_request' });
    expect(await enviar()).toBeNull();
  });
  it.each([
    [403, true],
    [429, false],
    [500, false],
    [409, false],
  ])('HTTP %i -> rechazado %s', async (status, rechazado) => {
    responder(status, { message: 'x' });
    await expect(enviar()).rejects.toMatchObject({ rechazado });
  });
  it('un error de red no se toma como rechazo', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    const err: unknown = await enviar().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect(err).toMatchObject({ rechazado: false });
  });
});
