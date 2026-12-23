import * as path from 'path';
import * as dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ErrorCodes } from 'src/common/errors/error-codes';
import type { NurseryReportService } from 'src/modules/reportes/nursery-report.service';
import type { Mail } from 'src/modules/reportes/resend.client';

// Este e2e ESCRIBE en la base, en un tenant propio que borra al terminar, y se
// niega a correr si DATABASE_URL no es local. Nunca manda mails: el cliente de
// Resend está reemplazado.
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'silent';
process.env.THROTTLE_LIMIT = '100000';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
const DB_ES_LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(
  process.env.DATABASE_URL ?? '',
);

const T = randomUUID();
const OTRO = '00000000-0000-0000-0000-000000000002';
Object.assign(process.env, {
  NURSERY_REPORT_ENABLED: 'true',
  NURSERY_REPORT_DAY: 'monday',
  NURSERY_REPORT_TIME: '07:00',
  NURSERY_REPORT_TO: 'a@example.com, b@example.com',
  NURSERY_REPORT_FROM: 'Agrisano <r@example.com>',
  NURSERY_REPORT_TENANT_ID: T,
  RESEND_API_KEY: 'clave-falsa',
});
// Fechas lejanas: el cron real no las toca.
const LUNES_7 = new Date('2030-01-06T20:00:00Z');
const DOMINGO = new Date('2030-01-06T19:50:00Z');

const describeLocal = DB_ES_LOCAL ? describe : describe.skip;

describeLocal('Reporte semanal de nursery (e2e, base local)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let svc: NurseryReportService;
  const tokens: Record<string, string> = {};
  const resend = {
    enviar: jest.fn<Promise<string | null>, [string, string, Mail]>(),
  };

  const q = async <X>(sql: string, params: unknown[] = []): Promise<X[]> =>
    await ds.query(sql, params);
  const envios = () =>
    q<{
      estado: string;
      intentos: number;
      clave_envio: string;
      bandejas: number;
    }>(
      `SELECT * FROM reporte_envios WHERE tenant_id = $1 ORDER BY created_at`,
      [T],
    );
  const http = (
    method: 'get' | 'post',
    url: string,
    rol = 'admin_global',
    t = T,
  ) =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](`/reportes/nursery/${url}`)
      .set('x-tenant-id', t)
      .set('Authorization', `Bearer ${tokens[rol]}`);

  async function limpiar() {
    for (const tabla of [
      'reporte_envios',
      'bandejas',
      'siembras',
      'lotes',
      'productos',
      'establecimientos',
      'audit_logs',
    ])
      await q(`DELETE FROM ${tabla} WHERE tenant_id = $1`, [T]);
  }

  beforeAll(async () => {
    const { AppModule } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../src/app.module') as typeof import('../src/app.module');
    const { NurseryReportService: Svc } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../src/modules/reportes/nursery-report.service') as typeof import('../src/modules/reportes/nursery-report.service');
    const { ResendClient } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../src/modules/reportes/resend.client') as typeof import('../src/modules/reportes/resend.client');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ResendClient)
      .useValue(resend)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    ds = app.get(DataSource);
    svc = app.get(Svc);

    const uno = async (sql: string, params: unknown[]) =>
      (await q<{ id: string }>(sql, params))[0].id;
    const userId = await uno(`SELECT id FROM users LIMIT 1`, []);
    const est = await uno(
      `INSERT INTO establecimientos (tenant_id, nombre) VALUES ($1, 'Farm') RETURNING id`,
      [T],
    );
    const prod = await uno(
      `INSERT INTO productos (tenant_id, nombre) VALUES ($1, 'Choy Sum') RETURNING id`,
      [T],
    );
    const semilla = await uno(
      `INSERT INTO lotes (tenant_id, tipo, numero_lote, producto_id) VALUES ($1, 'semilla', 'SEED-1', $2) RETURNING id`,
      [T, prod],
    );
    const sustrato = await uno(
      `INSERT INTO lotes (tenant_id, tipo, numero_lote) VALUES ($1, 'sustrato', 'SUB-1') RETURNING id`,
      [T],
    );
    const siembra = await uno(
      `INSERT INTO siembras (tenant_id, establecimiento_id, fecha, usuario_id, usuario_email_snapshot, usuario_nombre_snapshot, usuario_apellido_snapshot)
       VALUES ($1, $2, '2026-12-01', $3, 'ana@example.com', 'Ana', 'Paz') RETURNING id`,
      [T, est, userId],
    );
    // Dos en nursery; las demás no tienen que aparecer.
    for (const [estado, borrada] of [
      ['en_nursery', false],
      ['en_nursery', false],
      ['en_nursery', true],
      ['cooling_period', false],
      ['descartada', false],
    ])
      await q(
        // 22:00Z del 4/12 ya es 5/12 en Sydney.
        `INSERT INTO bandejas (tenant_id, siembra_id, lote_semilla_id, lote_sustrato_id, estado, codigo,
                               establecimiento_id, fecha_entrada_nursery, carencia_hasta, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, '2026-12-04 22:00Z', '2026-12-30', CASE WHEN $8 THEN now() END)`,
        [T, siembra, semilla, sustrato, estado, randomUUID(), est, borrada],
      );
    for (const rol of ['supervisor', 'admin_global'])
      tokens[rol] = await app.get(JwtService, { strict: false }).signAsync(
        {
          sub: userId,
          email: 'e2e@reporte.local',
          roles: [rol],
          tenant_id: T,
        },
        { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
      );
  }, 180_000);

  beforeEach(async () => {
    resend.enviar.mockReset().mockResolvedValue('id-resend');
    await q(`DELETE FROM reporte_envios WHERE tenant_id = $1`, [T]);
  });

  afterAll(async () => {
    if (ds?.isInitialized) await limpiar();
    await app?.close();
  }, 60_000);

  it('descarga el Excel solo con lo que está en nursery', async () => {
    const r = await http('get', 'excel')
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (d: Buffer) => partes.push(d));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toMatch(
      /nursery-report-\d{4}-\d\d-\d\d\.xlsx/,
    );
    const wb = new Workbook();
    await wb.xlsx.load(r.body as ArrayBuffer);
    const resumen = (wb.getWorksheet('Summary')!.getRow(2).values as unknown[])
      .slice(1)
      .filter((v) => typeof v !== 'undefined');
    expect(resumen).toEqual(
      expect.arrayContaining([
        'Farm',
        'Choy Sum',
        'SEED-1',
        2,
        new Date('2026-12-01'),
        new Date('2026-12-05'),
        new Date('2026-12-30'),
        'Ana Paz',
      ]),
    );
    expect(wb.getWorksheet('Trays')!.rowCount).toBe(3);
  });

  it('manda una sola vez por semana, aunque haya dos instancias', async () => {
    await svc.tick(DOMINGO);
    expect(resend.enviar).not.toHaveBeenCalled();

    await Promise.all([svc.tick(LUNES_7), svc.tick(LUNES_7)]);
    await svc.tick(new Date(LUNES_7.getTime() + 3_600_000));
    expect(resend.enviar).toHaveBeenCalledTimes(1);
    const [, , mail] = resend.enviar.mock.calls[0];
    expect(mail.to).toEqual(['a@example.com', 'b@example.com']);
    expect(mail.attachments[0].filename).toBe('nursery-report-2030-01-07.xlsx');
    expect(
      Buffer.from(mail.attachments[0].content, 'base64').subarray(0, 2),
    ).toEqual(Buffer.from('PK'));
    expect(await envios()).toMatchObject([{ estado: 'enviado', bandejas: 2 }]);
  });

  it('reintenta: misma clave si es dudoso, nueva si fue rechazado', async () => {
    const { MailError } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../src/modules/reportes/resend.client') as typeof import('../src/modules/reportes/resend.client');
    const envejecer = () =>
      q(
        `UPDATE reporte_envios SET updated_at = now() - interval '31 minutes' WHERE tenant_id = $1`,
        [T],
      );
    resend.enviar.mockRejectedValueOnce(new MailError('timeout', false));
    await svc.tick(LUNES_7);
    expect(await envios()).toMatchObject([{ estado: 'fallido', intentos: 1 }]);
    await svc.tick(LUNES_7); // todavía no pasó media hora
    expect(resend.enviar).toHaveBeenCalledTimes(1);

    await envejecer();
    resend.enviar.mockRejectedValueOnce(new MailError('dominio', true));
    await svc.tick(LUNES_7);
    await envejecer();
    await svc.tick(LUNES_7);
    const claves = resend.enviar.mock.calls.map((c) => c[1]);
    expect(claves).toHaveLength(3);
    expect(claves[1]).toBe(claves[0]);
    expect(claves[2]).not.toBe(claves[1]);
    expect(await envios()).toMatchObject([
      { estado: 'enviado', intentos: 3, error: null },
    ]);
  });

  it('retoma un envío que quedó colgado', async () => {
    await svc.tick(LUNES_7);
    await q(
      `UPDATE reporte_envios SET estado = 'enviando', updated_at = now() - interval '16 minutes' WHERE tenant_id = $1`,
      [T],
    );
    await svc.tick(LUNES_7);
    expect(resend.enviar).toHaveBeenCalledTimes(2);
  });

  it('envío manual: manda, queda registrado y no reemplaza al semanal', async () => {
    const r = await http('post', 'enviar');
    expect(r.status).toBe(200);
    const body = r.body as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({
      origen: 'manual',
      estado: 'enviado',
      bandejas: 2,
    });
    expect(body.data).not.toHaveProperty('clave_envio');
    await svc.tick(LUNES_7);
    expect(resend.enviar).toHaveBeenCalledTimes(2);
    const lista = await http('get', 'envios');
    expect((lista.body as { data: unknown[] }).data).toHaveLength(2);
    expect(
      await q(
        `SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND action = 'reporte_nursery_enviado'`,
        [T],
      ),
    ).toHaveLength(1);
  });

  it('errores: proveedor caído, otro tenant, sin configurar y sin permiso', async () => {
    const code = (r: { body: unknown }) =>
      (r.body as { error: { code: string } }).error.code;
    resend.enviar.mockRejectedValueOnce(new Error('caido'));
    let r = await http('post', 'enviar');
    expect([r.status, code(r)]).toEqual([
      502,
      ErrorCodes.REPORTE_ENVIO_FALLIDO,
    ]);
    expect(await envios()).toMatchObject([{ estado: 'fallido' }]);

    tokens.otro = await app.get(JwtService, { strict: false }).signAsync(
      {
        sub: randomUUID(),
        email: 'e2e@reporte.local',
        roles: ['admin_global'],
        tenant_id: OTRO,
      },
      { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
    );
    r = await http('post', 'enviar', 'otro', OTRO);
    expect([r.status, code(r)]).toEqual([
      409,
      ErrorCodes.REPORTE_TENANT_NO_HABILITADO,
    ]);

    const cfg = app
      .get(ConfigService)
      .get<{ apiKey: string | null }>('nurseryReport')!;
    cfg.apiKey = null;
    r = await http('post', 'enviar');
    cfg.apiKey = 'clave-falsa';
    expect([r.status, code(r)]).toEqual([
      409,
      ErrorCodes.REPORTE_MAIL_NO_CONFIGURADO,
    ]);

    for (const [m, url] of [
      ['get', 'excel'],
      ['get', 'envios'],
      ['post', 'enviar'],
    ] as const)
      expect((await http(m, url, 'supervisor')).status).toBe(403);
    expect(resend.enviar).toHaveBeenCalledTimes(1);
  });
});
