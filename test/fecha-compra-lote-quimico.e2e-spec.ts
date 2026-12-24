import * as path from 'path';
import * as dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';

// Este e2e ESCRIBE en la base, en un tenant propio que borra al terminar, y se
// niega a correr si DATABASE_URL no es local.
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'silent';
process.env.THROTTLE_LIMIT = '100000';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
const DB_ES_LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(
  process.env.DATABASE_URL ?? '',
);
const T = randomUUID();

interface Lote {
  id: string;
  fecha_compra: string | null;
  dom: string | null;
}
interface Res<X> {
  status: number;
  body: { data: X };
}

const describeLocal = DB_ES_LOCAL ? describe : describe.skip;

describeLocal('Fecha de compra del lote de químico (e2e, base local)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let token: string;
  let base: object;
  let n = 0;

  const uno = async (sql: string, params: unknown[]) =>
    (await ds.query<Array<{ id: string }>>(sql, params))[0].id;

  const call = <X = Lote>(
    method: 'get' | 'post' | 'patch',
    url: string,
    body?: object,
  ) =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      [method](url)
      .set('x-tenant-id', T)
      .set('Authorization', `Bearer ${token}`)
      .send(body) as unknown as Promise<Res<X>>;
  const crear = (extra: object = {}) =>
    call('post', '/lotes-quimicos', {
      ...base,
      numero_lote: `L${++n}`,
      ...extra,
    });

  beforeAll(async () => {
    const { AppModule } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../src/app.module') as typeof import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    ds = app.get(DataSource);

    const est = await uno(
      `INSERT INTO establecimientos (tenant_id, nombre) VALUES ($1, 'Farm') RETURNING id`,
      [T],
    );
    const proveedor = await uno(
      `INSERT INTO proveedores (tenant_id, establecimiento_id, nombre) VALUES ($1, $2, 'P') RETURNING id`,
      [T, est],
    );
    const quimico = await uno(
      `INSERT INTO quimicos (tenant_id, establecimiento_id, nombre, unidad_medida) VALUES ($1, $2, 'Q', 'kg') RETURNING id`,
      [T, est],
    );
    base = {
      quimico_id: quimico,
      proveedor_id: proveedor,
      cantidad_inicial: 10,
    };
    token = await app.get(JwtService, { strict: false }).signAsync(
      {
        sub: await uno(`SELECT id FROM users LIMIT 1`, []),
        email: 'e2e@fechacompra.local',
        roles: ['supervisor'],
        tenant_id: T,
      },
      { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
    );
  }, 180_000);

  afterAll(async () => {
    if (ds?.isInitialized)
      for (const tabla of [
        'lotes_quimicos',
        'quimicos',
        'proveedores',
        'establecimientos',
        'audit_logs',
      ])
        await ds.query(`DELETE FROM ${tabla} WHERE tenant_id = $1`, [T]);
    await app?.close();
  }, 60_000);

  it('se guarda al crear y vuelve en el detalle', async () => {
    const r = await crear({ fecha_compra: '2026-10-05' });
    expect(r.status).toBe(201);
    const d = await call('get', `/lotes-quimicos/${r.body.data.id}`);
    expect(d.body.data.fecha_compra).toBe('2026-10-05');
  });

  it('por ahora es opcional: sin ella o con null queda en null', async () => {
    for (const extra of [{}, { fecha_compra: null }]) {
      const r = await crear(extra);
      expect(r.status).toBe(201);
      expect(r.body.data.fecha_compra).toBeNull();
    }
  });

  it('rechaza fechas futuras o mal formadas', async () => {
    for (const fecha_compra of ['2999-01-01', '2026-02-30', '05/10/2026', '']) {
      expect((await crear({ fecha_compra })).status).toBe(400);
    }
  });

  it('se completa y corrige, pero no se borra', async () => {
    const { id } = (await crear()).body.data;
    const url = `/lotes-quimicos/${id}`;
    for (const fecha_compra of ['2026-10-01', '2026-10-02']) {
      const r = await call('patch', url, { fecha_compra });
      expect([r.status, r.body.data.fecha_compra]).toEqual([200, fecha_compra]);
    }
    expect((await call('patch', url, { fecha_compra: null })).status).toBe(400);
    expect(
      (await call('patch', url, { fecha_compra: '2999-01-01' })).status,
    ).toBe(400);
    // Editar otro campo no la toca.
    await call('patch', url, { dom: '2026-01-15' });
    expect((await call('get', url)).body.data).toMatchObject({
      fecha_compra: '2026-10-02',
      dom: '2026-01-15',
    });
  });

  it('el listado la trae y ordena por ella', async () => {
    const r = await call<Lote[]>(
      'get',
      '/lotes-quimicos?sortBy=fecha_compra&sortOrder=ASC',
    );
    const fechas = r.body.data.map((l) => l.fecha_compra);
    expect(fechas.filter(Boolean)).toEqual(['2026-10-02', '2026-10-05']);
    expect(fechas.slice(0, 2)).toEqual(['2026-10-02', '2026-10-05']);
  });
});
