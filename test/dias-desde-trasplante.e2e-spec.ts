import * as path from 'path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';

// Escribe en la base (datos propios, prefijo E2EDIAS-): sólo corre si
// DATABASE_URL es local. Mismo criterio que reversiones.e2e-spec.ts.
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'silent';
process.env.THROTTLE_LIMIT = '100000';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
const DB_ES_LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(
  process.env.DATABASE_URL ?? '',
);

const T1 = '00000000-0000-0000-0000-000000000001';
const PREFIJO = 'E2EDIAS-';
const TAG = `${PREFIJO}${Date.now().toString(36)}`;
const OBS_INIT =
  'INIT - carga de arranque para posicionar las mesas en el mapa';

interface MesaRes {
  id: string;
  dias_desde_trasplante: number | null;
}

const describeLocal = DB_ES_LOCAL ? describe : describe.skip;

describeLocal('dias_desde_trasplante (e2e, base local)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let token: string;
  let userId: string;
  let est: string;
  let tunel: string;
  const ids: Record<string, string> = {};

  const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
    await ds.query(sql, params);

  async function call<T>(
    method: 'get' | 'post' | 'patch',
    url: string,
    body?: object,
  ): Promise<T> {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const r = await request(server)
      [method](url)
      .set('x-tenant-id', T1)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    const res = r.body as { ok: boolean; data: T };
    if (!res.ok) throw new Error(`${method} ${url} -> ${r.status} ${r.text}`);
    return res.data;
  }

  /** Mediodía en Sydney de hace n días: no depende de la hora de la corrida. */
  const hace = (n: number) =>
    `(((now() AT TIME ZONE 'Australia/Sydney')::date - ${n}) + time '12:00') AT TIME ZONE 'Australia/Sydney'`;

  /** Mesa con sus trasplantes, del más viejo al más nuevo. */
  async function crearMesa(
    nombre: string,
    posicion: number | null,
    estado: string,
    trasplantes: Array<{ hace: number; obs: string | null }>,
  ) {
    const ultimo = trasplantes.at(-1);
    const [m] = await q<{ id: string }>(
      `INSERT INTO mesas (tenant_id, establecimiento_id, tunel_id, codigo_qr, nombre,
                          posicion_actual, estado, fecha_ultimo_trasplante)
       VALUES ($1, $2, $3, $4, $5, $6, $7::mesa_estado, ${ultimo ? hace(ultimo.hace) : 'NULL'})
       RETURNING id`,
      [T1, est, tunel, `${TAG}-${nombre}`, nombre, posicion, estado],
    );
    ids[nombre] = m.id;
    for (const t of trasplantes) {
      await q(
        `INSERT INTO historial_mesa (tenant_id, mesa_id, tipo_evento, fecha_hora, detalle, usuario_id)
         VALUES ($1, $2, 'trasplante', ${hace(t.hace)}, $3::jsonb, $4)`,
        [T1, m.id, JSON.stringify({ observaciones: t.obs }), userId],
      );
    }
  }

  async function limpiar() {
    const mesas = `(SELECT id FROM mesas WHERE codigo_qr LIKE $1)`;
    const like = [`${PREFIJO}%`];
    await q(
      `DELETE FROM audit_logs WHERE action IN ('mesa_dar_de_baja', 'mesa_reactivada')
          AND payload->'extra'->>'mesaId' IN (SELECT id::text FROM mesas WHERE codigo_qr LIKE $1)`,
      like,
    );
    await q(`DELETE FROM historial_mesa WHERE mesa_id IN ${mesas}`, like);
    await q(`DELETE FROM mesas WHERE codigo_qr LIKE $1`, like);
    await q(`DELETE FROM tuneles WHERE nombre LIKE $1`, like);
  }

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

    const [u] = await q<{ id: string }>(
      `SELECT u.id FROM users u
         JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'admin_global' AND u.tenant_id = $1 LIMIT 1`,
      [T1],
    );
    userId = u.id;
    token = await app.get(JwtService, { strict: false }).signAsync(
      {
        sub: userId,
        email: 'e2e@dias.local',
        roles: ['admin_global'],
        tenant_id: T1,
      },
      { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
    );
    await limpiar();

    const [e] = await q<{ id: string }>(
      `SELECT id FROM establecimientos WHERE tenant_id = $1 AND deleted_at IS NULL LIMIT 1`,
      [T1],
    );
    est = e.id;
    const [t] = await q<{ id: string }>(
      `INSERT INTO tuneles (tenant_id, establecimiento_id, nombre, capacidad_maxima)
       VALUES ($1, $2, $3, 50) RETURNING id`,
      [T1, est, TAG],
    );
    tunel = t.id;

    await crearMesa('real', 1, 'activa', [
      { hace: 40, obs: OBS_INIT },
      { hace: 5, obs: null },
    ]);
    await crearMesa('hoy', 2, 'activa', [{ hace: 0, obs: 'INIT dudoso' }]);
    await crearMesa('init', 3, 'activa', [{ hace: 40, obs: OBS_INIT }]);
    await crearMesa('nunca', 4, 'activa', []);
    await crearMesa('cosechada', null, 'en_cosecha', [{ hace: 9, obs: null }]);
  }, 180_000);

  afterAll(async () => {
    if (ds?.isInitialized) await limpiar();
    await app?.close();
  }, 60_000);

  const porNombre = (items: MesaRes[]) =>
    Object.fromEntries(
      Object.entries(ids).map(([n, id]) => [
        n,
        items.find((m) => m.id === id)?.dias_desde_trasplante,
      ]),
    );

  it('GET /mesas', async () => {
    const items = await call<MesaRes[]>('get', `/mesas?tunel_id=${tunel}`);
    expect(porNombre(items)).toEqual({
      real: 5,
      hoy: 0,
      init: null,
      nunca: null,
      cosechada: null,
    });
  });

  it('GET /tuneles/:id/mesas (sólo las posicionadas)', async () => {
    const items = await call<MesaRes[]>('get', `/tuneles/${tunel}/mesas`);
    expect(porNombre(items)).toEqual({
      real: 5,
      hoy: 0,
      init: null,
      nunca: null,
      cosechada: undefined,
    });
  });

  it('GET /mesas/:id y por QR, sin perder el tunel', async () => {
    const porId = await call('get', `/mesas/${ids.real}`);
    const porQr = await call('get', `/mesas/qr/${TAG}-real`);
    expect(porId).toMatchObject({
      dias_desde_trasplante: 5,
      tunel: { nombre: TAG },
    });
    expect(porQr).toEqual(porId);
    expect(await call('get', `/mesas/${ids.init}`)).toMatchObject({
      dias_desde_trasplante: null,
    });
  });

  it('las escrituras también lo devuelven; baja y reactivación lo dejan en null', async () => {
    const url = `/mesas/${ids.real}`;
    expect(await call('patch', url, { plantas_estimadas: 400 })).toMatchObject({
      plantas_estimadas: 400,
      dias_desde_trasplante: 5,
    });
    expect(await call('post', `${url}/dar-de-baja`)).toMatchObject({
      dias_desde_trasplante: null,
    });
    expect(await call('post', `${url}/reactivar`)).toMatchObject({
      dias_desde_trasplante: null,
    });
    expect(await call('get', url)).toMatchObject({
      dias_desde_trasplante: null,
    });
  });
});
