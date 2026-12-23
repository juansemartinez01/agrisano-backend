import * as path from 'path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { ErrorCodes } from 'src/common/errors/error-codes';

// Este e2e ESCRIBE en la base: crea y borra sus propios datos (prefijo
// E2ETUNPROD-) y se niega a correr si DATABASE_URL no es local.
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'silent';
process.env.THROTTLE_LIMIT = '100000';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
const DB_ES_LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(
  process.env.DATABASE_URL ?? '',
);

const T1 = '00000000-0000-0000-0000-000000000001';
const T2 = '00000000-0000-0000-0000-000000000002';
const PREFIJO = 'E2ETUNPROD-';
const INEXISTENTE = '11111111-1111-4111-8111-111111111111';

interface Tunel {
  id: string;
  nombre: string;
  capacidad_maxima: number;
  productos: Array<{ id: string; nombre: string; activo: boolean }>;
}
interface Res<T> {
  status: number;
  body: { data: T; error?: { code: string }; meta?: { total: number } };
}

const describeLocal = DB_ES_LOCAL ? describe : describe.skip;

describeLocal('Productos permitidos por túnel (e2e, base local)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let userId: string;
  let est: string;
  let siembra: string;
  let n = 0;
  const prod: Record<string, string> = {};
  const bandeja: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
    await ds.query(sql, params);

  function call<T = Tunel>(
    method: 'patch' | 'delete' | 'get' | 'post',
    url: string,
    body?: object,
    rol = 'admin_global',
  ): Promise<Res<T>> {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    return request(server)
      [method](url)
      .set('x-tenant-id', T1)
      .set('Authorization', `Bearer ${tokens[rol]}`)
      .send(body) as unknown as Promise<Res<T>>;
  }

  const crear = (extra: object = {}, rol?: string) =>
    call(
      'post',
      '/tuneles',
      {
        establecimiento_id: est,
        nombre: `${PREFIJO}${++n}`,
        capacidad_maxima: 10,
        ...extra,
      },
      rol,
    );
  const ids = (t: Tunel) => t.productos.map((p) => p.id);

  async function limpiar() {
    const like = [`${PREFIJO}%`];
    await q(`DELETE FROM bandejas WHERE codigo LIKE $1`, like);
    await q(`DELETE FROM siembras WHERE observaciones LIKE $1`, like);
    await q(`DELETE FROM lotes WHERE numero_lote LIKE $1`, like);
    await q(
      `DELETE FROM audit_logs WHERE entity = 'tunel' AND actor_email = 'e2e@tunprod.local'`,
    );
    await q(`DELETE FROM tuneles WHERE nombre LIKE $1`, like);
    await q(`DELETE FROM productos WHERE nombre LIKE $1`, like);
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
    await limpiar();

    [{ id: userId }] = await q<{ id: string }>(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'admin_global' AND u.tenant_id = $1 LIMIT 1`,
      [T1],
    );
    [{ id: est }] = await q<{ id: string }>(
      `SELECT establecimiento_id AS id FROM siembras WHERE tenant_id = $1 LIMIT 1`,
      [T1],
    );
    [{ id: siembra }] = await q<{ id: string }>(
      `INSERT INTO siembras (tenant_id, establecimiento_id, fecha, observaciones, usuario_id)
       VALUES ($1, $2, '2026-09-01', $3, $4) RETURNING id`,
      [T1, est, `${PREFIJO}siembra`, userId],
    );
    const [{ id: sustrato }] = await q<{ id: string }>(
      `INSERT INTO lotes (tenant_id, tipo, numero_lote) VALUES ($1, 'sustrato', $2) RETURNING id`,
      [T1, `${PREFIJO}sustrato`],
    );
    for (const [clave, tenant] of [
      ['a', T1],
      ['b', T1],
      ['c', T1],
      ['ajeno', T2],
    ]) {
      [{ id: prod[clave] }] = await q<{ id: string }>(
        `INSERT INTO productos (tenant_id, nombre) VALUES ($1, $2) RETURNING id`,
        [tenant, `${PREFIJO}${clave}`],
      );
      if (tenant !== T1) continue;
      const [{ id: lote }] = await q<{ id: string }>(
        `INSERT INTO lotes (tenant_id, tipo, numero_lote, producto_id) VALUES ($1, 'semilla', $2, $3) RETURNING id`,
        [T1, `${PREFIJO}${clave}`, prod[clave]],
      );
      [{ id: bandeja[clave] }] = await q<{ id: string }>(
        `INSERT INTO bandejas (tenant_id, siembra_id, lote_semilla_id, lote_sustrato_id, estado, codigo,
                               establecimiento_id, fecha_entrada_nursery)
         VALUES ($1, $2, $3, $4, 'en_nursery', $5, $6, '2026-09-05 12:00Z') RETURNING id`,
        [T1, siembra, lote, sustrato, `${PREFIJO}${clave}`, est],
      );
    }
    for (const rol of ['operario', 'supervisor', 'admin_global']) {
      tokens[rol] = await app.get(JwtService, { strict: false }).signAsync(
        {
          sub: userId,
          email: 'e2e@tunprod.local',
          roles: [rol],
          tenant_id: T1,
        },
        { secret: app.get(ConfigService).get<string>('JWT_ACCESS_SECRET') },
      );
    }
  }, 180_000);

  afterAll(async () => {
    if (ds?.isInitialized) await limpiar();
    await app?.close();
  }, 60_000);

  it('crea sin productos, y con varios (deduplicados y por nombre)', async () => {
    const sin = await crear();
    expect(sin.status).toBe(201);
    expect(sin.body.data.productos).toEqual([]);

    const con = await crear(
      { producto_ids: [prod.b, prod.a, prod.b.toUpperCase()] },
      'supervisor',
    );
    expect(con.status).toBe(201);
    expect(con.body.data.productos).toEqual([
      { id: prod.a, nombre: `${PREFIJO}a`, activo: true },
      { id: prod.b, nombre: `${PREFIJO}b`, activo: true },
    ]);
    expect(con.body.data).not.toHaveProperty('producto_ids');
  });

  it('PATCH reemplaza la lista, la conserva si no viene y la vacía con []', async () => {
    const { id } = (await crear({ producto_ids: [prod.a] })).body.data;

    let r = await call('patch', `/tuneles/${id}`, {
      producto_ids: [prod.b, prod.c],
    });
    expect(r.status).toBe(200);
    expect(ids(r.body.data)).toEqual([prod.b, prod.c]);
    // Los campos que no vinieron siguen en la respuesta y en la base.
    expect(r.body.data.capacidad_maxima).toBe(10);
    expect(r.body.data.nombre).toContain(PREFIJO);

    r = await call('patch', `/tuneles/${id}`, { capacidad_maxima: 20 });
    expect(ids(r.body.data)).toEqual([prod.b, prod.c]);
    expect(r.body.data.capacidad_maxima).toBe(20);

    r = await call('patch', `/tuneles/${id}`, { producto_ids: [] });
    expect(r.body.data.productos).toEqual([]);
    expect((await call('get', `/tuneles/${id}`)).body.data).toMatchObject({
      productos: [],
      capacidad_maxima: 20,
    });
  });

  it('muestra los productos en detalle, listado y listado admin', async () => {
    const t = (await crear({ producto_ids: [prod.a] })).body.data;
    const detalle = await call(
      'get',
      `/tuneles/${t.id}`,
      undefined,
      'operario',
    );
    expect(ids(detalle.body.data)).toEqual([prod.a]);
    for (const url of ['/tuneles', '/admin/tuneles']) {
      const r = await call<Tunel[]>('get', `${url}?q=${PREFIJO}&limit=200`);
      expect(r.status).toBe(200);
      expect(r.body.data.length).toBeGreaterThan(1);
      expect(r.body.data.every((x) => Array.isArray(x.productos))).toBe(true);
      expect(ids(r.body.data.find((x) => x.id === t.id)!)).toEqual([prod.a]);
    }
  });

  it('rechaza productos inexistentes, ajenos o inválidos sin cambiar nada', async () => {
    const t = (await crear({ producto_ids: [prod.a] })).body.data;
    for (const [producto_ids, status, code] of [
      [[prod.b, INEXISTENTE], 404, ErrorCodes.PRODUCTO_NOT_FOUND],
      [[prod.ajeno], 404, ErrorCodes.PRODUCTO_NOT_FOUND],
      [['x'], 400, ErrorCodes.BAD_REQUEST],
      [null, 400, ErrorCodes.BAD_REQUEST],
    ] as const) {
      const r = await call('patch', `/tuneles/${t.id}`, {
        capacidad_maxima: 99,
        producto_ids,
      });
      expect([r.status, r.body.error?.code]).toEqual([status, code]);
    }
    expect((await call('get', `/tuneles/${t.id}`)).body.data).toMatchObject({
      capacidad_maxima: 10,
      productos: [{ id: prod.a }],
    });

    const nombre = `${PREFIJO}no-queda`;
    expect((await crear({ nombre, producto_ids: [INEXISTENTE] })).status).toBe(
      404,
    );
    expect(
      await q(`SELECT 1 FROM tuneles WHERE nombre = $1`, [nombre]),
    ).toHaveLength(0);

    const operario = await call(
      'patch',
      `/tuneles/${t.id}`,
      { producto_ids: [] },
      'operario',
    );
    expect(operario.status).toBe(403);
  });

  it('dos ediciones simultáneas no mezclan listas ni fallan', async () => {
    const { id } = (await crear({ producto_ids: [prod.a] })).body.data;
    const rs = await Promise.all(
      [
        [prod.a, prod.b],
        [prod.b, prod.c],
        [prod.a, prod.b],
      ].map((producto_ids) =>
        call('patch', `/tuneles/${id}`, { producto_ids }),
      ),
    );
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(ids((await call('get', `/tuneles/${id}`)).body.data)).toHaveLength(
      2,
    );
  });

  it('un producto configurado en un túnel no se puede eliminar hasta sacarlo', async () => {
    const [{ id: libre }] = await q<{ id: string }>(
      `INSERT INTO productos (tenant_id, nombre) VALUES ($1, $2) RETURNING id`,
      [T1, `${PREFIJO}libre`],
    );
    const { id } = (await crear({ producto_ids: [libre] })).body.data;
    const r = await call('delete', `/productos/${libre}`);
    expect([r.status, r.body.error?.code]).toEqual([
      409,
      ErrorCodes.PRODUCTO_REFERENCED,
    ]);
    await call('patch', `/tuneles/${id}`, { producto_ids: [] });
    expect((await call('delete', `/productos/${libre}`)).status).toBe(200);
  });

  it('GET /bandejas filtra por uno o varios productos', async () => {
    const base = `/bandejas?estado=en_nursery&siembra_id=${siembra}&limit=200`;
    const listar = async (extra: string) => {
      const r = await call<Array<{ id: string }>>('get', base + extra);
      expect(r.status).toBe(200);
      expect(r.body.meta?.total).toBe(r.body.data.length);
      return r.body.data.map((b) => b.id).sort();
    };
    const { a, b, c } = bandeja;
    expect(await listar('')).toEqual([a, b, c].sort());
    expect(await listar(`&producto_ids=${prod.a}`)).toEqual([a]);
    expect(await listar(`&producto_ids=${prod.a},${prod.b}`)).toEqual(
      [a, b].sort(),
    );
    expect(
      await listar(`&producto_ids=${prod.a}&producto_ids=${prod.c}`),
    ).toEqual([a, c].sort());
    expect(await listar(`&producto_ids=${INEXISTENTE}`)).toEqual([]);
    for (const malo of ['', 'x', `${prod.a},x`]) {
      const r = await call('get', `${base}&producto_ids=${malo}`);
      expect(r.status).toBe(400);
    }
  });
});
