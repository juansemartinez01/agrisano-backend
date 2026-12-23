import * as path from 'path';
import * as dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { ErrorCodes } from 'src/common/errors/error-codes';
import { diaInvernadero } from 'src/modules/mesas/utils/dias-desde-trasplante.util';

// Este e2e ESCRIBE en la base: crea y borra sus propios datos (prefijo
// E2EBACHE-) y se niega a correr si DATABASE_URL no es local.
process.env.LOG_LEVEL = process.env.E2E_LOG_LEVEL ?? 'silent';
process.env.THROTTLE_LIMIT = '100000';
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
const DB_ES_LOCAL = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(
  process.env.DATABASE_URL ?? '',
);

const T1 = '00000000-0000-0000-0000-000000000001';
const T2 = '00000000-0000-0000-0000-000000000002';
const PREFIJO = 'E2EBACHE-';

interface Fila {
  id: string;
  estado: string;
  lote_semilla_id: string;
  lote_vermiculita_id: string | null;
  fecha_entrada_nursery: string | null;
  carencia_hasta: string | null;
}
interface Res {
  status: number;
  body: {
    data?: {
      fecha: string;
      observaciones: string | null;
      bandejas: Fila[];
      deleted?: boolean;
      bandejas_eliminadas?: number;
      bandejas_conservadas?: number;
    };
    error?: { code: string; message: string };
  };
}

const describeLocal = DB_ES_LOCAL ? describe : describe.skip;

describeLocal('Editar y eliminar baches (e2e, base local)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let userId: string;
  let est: string;
  let loteQuimico: string;
  const lotes: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const creadas: string[] = [];
  const aplicaciones: string[] = [];

  const q = async <T>(sql: string, params: unknown[] = []): Promise<T[]> =>
    await ds.query(sql, params);

  function call(
    method: 'patch' | 'delete' | 'get' | 'post',
    url: string,
    body?: object,
    opts: { rol?: string; tenant?: string } = {},
  ): Promise<Res> {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    return request(server)
      [method](url)
      .set('x-tenant-id', opts.tenant ?? T1)
      .set('Authorization', `Bearer ${tokens[opts.rol ?? 'admin_global']}`)
      .send(body) as unknown as Promise<Res>;
  }
  const editar = (id: string, body: object, opts?: { rol?: string }) =>
    call('patch', `/siembras/${id}`, body, opts);

  /** Siembra del 01/09 con una bandeja por estado pedido, entradas el 05/09. */
  async function crearBache(estados: string[]) {
    const [s] = await q<{ id: string }>(
      `INSERT INTO siembras (tenant_id, establecimiento_id, fecha, observaciones, usuario_id)
       VALUES ($1, $2, '2026-09-01', 'original', $3) RETURNING id`,
      [T1, est, userId],
    );
    creadas.push(s.id);
    const ids: string[] = [];
    for (const estado of estados) {
      const [b] = await q<{ id: string }>(
        `INSERT INTO bandejas (tenant_id, siembra_id, lote_semilla_id, lote_sustrato_id, lote_vermiculita_id,
                               estado, codigo, establecimiento_id, fecha_entrada_nursery)
         VALUES ($1, $2, $3, $4, $5, $6::bandeja_estado, gen_random_uuid()::text, $7,
                 CASE WHEN $6 = 'cooling_period' THEN NULL ELSE timestamptz '2026-09-05 12:00Z' END)
         RETURNING id`,
        [
          T1,
          s.id,
          lotes.semilla,
          lotes.sustrato,
          lotes.vermiculita,
          estado,
          est,
        ],
      );
      ids.push(b.id);
    }
    return { id: s.id, bandejas: ids };
  }

  async function aplicar(bandejas: string[], fecha: string, carencia: string) {
    const [a] = await q<{ id: string }>(
      `INSERT INTO aplicaciones_quimicas (tenant_id, establecimiento_id, contexto, lote_quimico_id, dosis, fecha_hora, usuario_id)
       VALUES ($1, $2, 'nursery', $3, 1, $4, $5) RETURNING id`,
      [T1, est, loteQuimico, fecha, userId],
    );
    aplicaciones.push(a.id);
    await q(
      `INSERT INTO aplicacion_quimica_bandeja (aplicacion_id, bandeja_id) SELECT $1, unnest($2::uuid[])`,
      [a.id, bandejas],
    );
    await q(
      `UPDATE bandejas SET carencia_hasta = $1 WHERE id = ANY($2::uuid[])`,
      [carencia, bandejas],
    );
    return a.id;
  }

  const vinculos = async (aplicacionId: string) =>
    (
      await q<{ bandeja_id: string }>(
        `SELECT bandeja_id FROM aplicacion_quimica_bandeja WHERE aplicacion_id = $1`,
        [aplicacionId],
      )
    ).map((v) => v.bandeja_id);

  const vivas = async (id: string) =>
    q<{ id: string; estado: string }>(
      `SELECT id, estado FROM bandejas WHERE siembra_id = $1 AND deleted_at IS NULL`,
      [id],
    );

  const auditorias = (id: string) =>
    q<{ action: string; payload: { extra: Record<string, unknown> } }>(
      `SELECT action, payload FROM audit_logs WHERE payload->'extra'->>'siembraId' = $1 ORDER BY created_at`,
      [id],
    );

  async function limpiar() {
    await q(
      `DELETE FROM aplicacion_quimica_bandeja WHERE aplicacion_id = ANY($1::uuid[])`,
      [aplicaciones],
    );
    await q(`DELETE FROM aplicaciones_quimicas WHERE id = ANY($1::uuid[])`, [
      aplicaciones,
    ]);
    await q(`DELETE FROM bandejas WHERE siembra_id = ANY($1::uuid[])`, [
      creadas,
    ]);
    await q(`DELETE FROM siembras WHERE id = ANY($1::uuid[])`, [creadas]);
    await q(
      `DELETE FROM audit_logs WHERE payload->'extra'->>'siembraId' = ANY($1::text[])`,
      [creadas],
    );
    await q(`DELETE FROM lotes WHERE numero_lote LIKE $1`, [`${PREFIJO}%`]);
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

    [{ id: userId }] = await q<{ id: string }>(
      `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'admin_global' AND u.tenant_id = $1 LIMIT 1`,
      [T1],
    );
    [{ id: est }] = await q<{ id: string }>(
      `SELECT establecimiento_id AS id FROM siembras WHERE tenant_id = $1 LIMIT 1`,
      [T1],
    );
    [{ id: loteQuimico }] = await q<{ id: string }>(
      `SELECT id FROM lotes_quimicos WHERE tenant_id = $1 LIMIT 1`,
      [T1],
    );
    await limpiar();
    for (const [clave, tipo, estado] of [
      ['semilla', 'semilla', 'habilitado'],
      ['semilla2', 'semilla', 'habilitado'],
      ['semillaConsumida', 'semilla', 'consumido'],
      ['sustrato', 'sustrato', 'habilitado'],
      ['vermiculita', 'vermiculita', 'habilitado'],
    ]) {
      const [l] = await q<{ id: string }>(
        `INSERT INTO lotes (tenant_id, tipo, numero_lote, activo, estado, grado)
         VALUES ($1, $2, $3, true, $4, $5) RETURNING id`,
        [
          T1,
          tipo,
          `${PREFIJO}${clave}`,
          estado,
          tipo === 'vermiculita' ? 1 : null,
        ],
      );
      lotes[clave] = l.id;
    }
    for (const rol of ['operario', 'supervisor', 'admin_global']) {
      tokens[rol] = await app.get(JwtService, { strict: false }).signAsync(
        {
          sub: userId,
          email: 'e2e@baches.local',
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

  it('el supervisor corrige fechas, lotes y observaciones de un bache con aplicaciones', async () => {
    const b = await crearBache(['en_nursery', 'en_nursery']);
    await aplicar(b.bandejas, '2026-09-10T00:00:00Z', '2026-09-20');

    const r = await editar(
      b.id,
      {
        fecha: '2026-09-03',
        fecha_entrada_nursery: '2026-09-07',
        lote_semilla_id: lotes.semilla2,
        lote_vermiculita_id: null,
        observaciones: null,
      },
      { rol: 'supervisor' },
    );
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({
      fecha: '2026-09-03',
      observaciones: null,
    });
    expect(r.body.data?.bandejas).toHaveLength(2);
    for (const x of r.body.data?.bandejas ?? []) {
      expect(x.lote_semilla_id).toBe(lotes.semilla2);
      expect(x.lote_vermiculita_id).toBeNull();
      expect(x.fecha_entrada_nursery).toBe('2026-09-07T12:00:00.000Z');
    }

    const [aud] = await auditorias(b.id);
    expect(aud.action).toBe('siembra_updated');
    expect(aud.payload.extra).toMatchObject({
      antes: {
        fecha: '2026-09-01',
        observaciones: 'original',
        lote_semilla_id: lotes.semilla,
        fecha_entrada_nursery: ['2026-09-05T12:00:00.000Z'],
      },
      despues: { fecha: '2026-09-03', lote_semilla_id: lotes.semilla2 },
    });
  });

  it('no toca lo que no viene y no audita si nada cambia', async () => {
    const b = await crearBache(['en_nursery']);
    expect((await editar(b.id, {})).body.data?.observaciones).toBe('original');
    const r = await editar(b.id, {
      fecha: '2026-09-01',
      fecha_entrada_nursery: '2026-09-05',
      lote_semilla_id: lotes.semilla,
      cantidad: 1,
      observaciones: 'original',
    });
    expect(r.status).toBe(200);
    expect(await auditorias(b.id)).toHaveLength(0);
  });

  it('acepta el día de hoy del invernadero como entrada', async () => {
    const b = await crearBache(['en_nursery']);
    const hoy = diaInvernadero(new Date());
    const r = await editar(b.id, { fecha_entrada_nursery: hoy });
    expect(r.status).toBe(200);
    const entrada = new Date(
      r.body.data?.bandejas[0].fecha_entrada_nursery ?? 0,
    );
    expect(diaInvernadero(entrada)).toBe(hoy);
    expect(entrada.getTime()).toBeLessThanOrEqual(Date.now() + 5000);
  });

  it('rechaza fechas y lotes inválidos sin cambiar nada', async () => {
    const b = await crearBache(['en_nursery']);
    await aplicar(b.bandejas, '2026-09-10T00:00:00Z', '2026-09-20');
    const casos: Array<[object, number, string]> = [
      [{ fecha: '2026-09-06' }, 422, ErrorCodes.SIEMBRA_FECHA_INVALIDA],
      [{ fecha: '2026-02-31' }, 422, ErrorCodes.SIEMBRA_FECHA_INVALIDA],
      [
        { fecha_entrada_nursery: '2026-08-31' },
        422,
        ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
      ],
      [
        { fecha_entrada_nursery: '2026-09-11' },
        422,
        ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
      ],
      [
        { fecha_entrada_nursery: '2999-01-01' },
        422,
        ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
      ],
      [
        { lote_semilla_id: lotes.sustrato },
        422,
        ErrorCodes.LOTE_TIPO_INCORRECTO,
      ],
      [
        { observaciones: 'x', lote_semilla_id: lotes.semillaConsumida },
        422,
        ErrorCodes.LOTE_CONSUMIDO,
      ],
    ];
    for (const [body, status, code] of casos) {
      const r = await editar(b.id, body);
      expect([body, r.status, r.body.error?.code]).toEqual([
        body,
        status,
        code,
      ]);
    }
    for (const body of [
      { cantidad: 0 },
      { cantidad: null },
      { cantidad: 1.5 },
      { fecha: null },
      { lote_semilla_id: null },
      { fecha: '2026-09-02T10:00:00Z' },
      { establecimiento_id: est },
    ]) {
      expect([body, (await editar(b.id, body)).status]).toEqual([body, 400]);
    }
    const [s] = await q<{ observaciones: string }>(
      `SELECT observaciones FROM siembras WHERE id = $1`,
      [b.id],
    );
    expect(s.observaciones).toBe('original');
    expect(await auditorias(b.id)).toHaveLength(0);
  });

  it('bajar la cantidad quita las de menos aplicaciones y conserva el historial', async () => {
    const b = await crearBache(['en_nursery', 'en_nursery', 'en_nursery']);
    const [x, y, z] = b.bandejas;
    const a1 = await aplicar([x, y, z], '2026-09-10T00:00:00Z', '2026-09-20');
    await aplicar([x, z], '2026-09-12T00:00:00Z', '2026-09-22');

    const r = await editar(b.id, { cantidad: 2 });
    expect(r.status).toBe(200);
    expect(r.body.data?.bandejas.map((f) => f.id).sort()).toEqual(
      [x, z].sort(),
    );
    expect((await vinculos(a1)).sort()).toEqual([x, y, z].sort());
    const [aud] = await auditorias(b.id);
    expect(aud.payload.extra.bandejas_eliminadas).toEqual([y]);

    // El detalle de la aplicación la sigue mostrando, marcada.
    const det = (await call(
      'get',
      `/aplicaciones-quimicas/${a1}`,
    )) as unknown as {
      body: {
        data: {
          targets: {
            seedings: { trays: { id: string; eliminada: boolean }[] }[];
          };
        };
      };
    };
    expect(det.body.data.targets.seedings).toHaveLength(1);
    const trays = det.body.data.targets.seedings[0].trays;
    expect(trays.filter((t) => t.eliminada).map((t) => t.id)).toEqual([y]);
  });

  it('subir la cantidad copia lotes, entrada, aplicaciones comunes y la carencia más larga', async () => {
    const b = await crearBache(['en_nursery', 'en_nursery']);
    const comun = await aplicar(
      b.bandejas,
      '2026-09-10T00:00:00Z',
      '2026-09-20',
    );
    const parcial = await aplicar(
      [b.bandejas[1]],
      '2026-09-12T00:00:00Z',
      '2026-09-28',
    );

    const r = await editar(b.id, { cantidad: 4 });
    expect(r.status).toBe(200);
    const nuevas = (r.body.data?.bandejas ?? []).filter(
      (f) => !b.bandejas.includes(f.id),
    );
    expect(nuevas).toHaveLength(2);
    for (const n of nuevas) {
      expect(n).toMatchObject({
        estado: 'en_nursery',
        lote_semilla_id: lotes.semilla,
        fecha_entrada_nursery: '2026-09-05T12:00:00.000Z',
        carencia_hasta: '2026-09-28',
      });
    }
    expect(await vinculos(comun)).toHaveLength(4);
    expect(await vinculos(parcial)).toHaveLength(1);
  });

  it('en cooling_period edita y agrega sin fecha de entrada', async () => {
    const b = await crearBache(['cooling_period']);
    const r = await editar(b.id, { cantidad: 3, fecha: '2026-09-20' });
    expect(r.status).toBe(200);
    expect(r.body.data?.bandejas.map((f) => f.estado)).toEqual(
      Array(3).fill('cooling_period'),
    );
    const e = await editar(b.id, { fecha_entrada_nursery: '2026-09-21' });
    expect(e.body.error?.code).toBe(ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA);
    const i = await call('post', `/siembras/${b.id}/ingresar-nursery`);
    expect(i.status).toBeLessThan(300);
    expect((await vivas(b.id)).map((f) => f.estado)).toEqual(
      Array(3).fill('en_nursery'),
    );
  });

  it('parcial: sólo cantidad y observaciones, sin tocar lo trasplantado', async () => {
    const b = await crearBache(['trasplantada', 'en_nursery', 'en_nursery']);
    for (const body of [
      { fecha: '2026-08-30' },
      { fecha_entrada_nursery: '2026-09-04' },
      { lote_semilla_id: lotes.semilla2 },
    ]) {
      const r = await editar(b.id, body);
      expect([body, r.status, r.body.error?.code]).toEqual([
        body,
        409,
        ErrorCodes.SIEMBRA_HAS_TRASPLANTADAS,
      ]);
    }
    const r = await editar(b.id, {
      fecha: '2026-09-01',
      lote_semilla_id: lotes.semilla,
      cantidad: 1,
      observaciones: 'nueva',
    });
    expect(r.status).toBe(200);
    expect(r.body.data?.observaciones).toBe('nueva');
    expect(r.body.data?.bandejas.map((f) => f.estado).sort()).toEqual([
      'en_nursery',
      'trasplantada',
    ]);
    expect(r.body.data?.bandejas.map((f) => f.id)).toContain(b.bandejas[0]);
  });

  it('con lotes mixtos no edita en bloque; sin disponibles no cambia la cantidad', async () => {
    const b = await crearBache(['en_nursery', 'en_nursery']);
    await q(`UPDATE bandejas SET lote_semilla_id = $1 WHERE id = $2`, [
      lotes.semilla2,
      b.bandejas[0],
    ]);
    for (const body of [{ cantidad: 1 }, { lote_semilla_id: lotes.semilla }]) {
      expect((await editar(b.id, body)).body.error?.code).toBe(
        ErrorCodes.SIEMBRA_BANDEJAS_MIXTAS,
      );
    }
    const t = await crearBache(['trasplantada']);
    expect((await editar(t.id, { cantidad: 2 })).body.error?.code).toBe(
      ErrorCodes.SIEMBRA_SIN_BANDEJAS_DISPONIBLES,
    );
  });

  it('elimina entero, elimina lo que resta de un parcial y rechaza si no resta nada', async () => {
    const entero = await crearBache(['en_nursery', 'en_nursery']);
    const ap = await aplicar(
      entero.bandejas,
      '2026-09-10T00:00:00Z',
      '2026-09-20',
    );
    const r1 = await call('delete', `/siembras/${entero.id}`);
    expect(r1.status).toBe(200);
    expect(r1.body.data).toEqual({
      deleted: true,
      bandejas_eliminadas: 2,
      bandejas_conservadas: 0,
    });
    expect((await call('get', `/siembras/${entero.id}`)).status).toBe(404);
    expect(await vinculos(ap)).toHaveLength(2);
    // El historial de la aplicación sigue identificando al bache eliminado.
    const det = (await call(
      'get',
      `/aplicaciones-quimicas/${ap}`,
    )) as unknown as {
      body: {
        data: {
          targets: {
            seedings: { id: string; seed_lot: { id: string } | null }[];
          };
        };
      };
    };
    expect(det.body.data.targets.seedings).toMatchObject([
      { id: entero.id, seed_lot: { id: lotes.semilla } },
    ]);

    const parcial = await crearBache([
      'trasplantada',
      'descartada',
      'en_nursery',
    ]);
    const r2 = await call('delete', `/siembras/${parcial.id}`);
    expect(r2.body.data).toEqual({
      deleted: false,
      bandejas_eliminadas: 1,
      bandejas_conservadas: 2,
    });
    expect((await call('get', `/siembras/${parcial.id}`)).status).toBe(200);
    expect((await vivas(parcial.id)).map((f) => f.estado).sort()).toEqual([
      'descartada',
      'trasplantada',
    ]);
    const [aud] = await auditorias(parcial.id);
    expect(aud.payload.extra).toMatchObject({
      siembra_eliminada: false,
      bandejas_eliminadas: [parcial.bandejas[2]],
    });

    const r3 = await call('delete', `/siembras/${parcial.id}`);
    expect(r3.status).toBe(409);
    expect(r3.body.error?.code).toBe(ErrorCodes.SIEMBRA_HAS_TRASPLANTADAS);
  });

  it('respeta roles y tenant', async () => {
    const b = await crearBache(['en_nursery']);
    expect(
      (await editar(b.id, { cantidad: 2 }, { rol: 'operario' })).status,
    ).toBe(403);
    expect(
      (
        await call('delete', `/siembras/${b.id}`, undefined, {
          rol: 'supervisor',
        })
      ).status,
    ).toBe(403);
    const ajeno = await call('delete', `/siembras/${b.id}`, undefined, {
      tenant: T2,
    });
    expect(ajeno.status).toBeGreaterThanOrEqual(400);
    expect(await vivas(b.id)).toHaveLength(1);
  });

  it('dos bajas simultáneas no se pisan', async () => {
    const b = await crearBache(Array<string>(6).fill('en_nursery'));
    const rs = await Promise.all([
      editar(b.id, { cantidad: 4 }),
      editar(b.id, { cantidad: 4 }),
    ]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(await vivas(b.id)).toHaveLength(4);
  });

  it('un lote usado sólo por bandejas eliminadas se puede borrar', async () => {
    const [l] = await q<{ id: string }>(
      `INSERT INTO lotes (tenant_id, tipo, numero_lote, activo, estado) VALUES ($1, 'semilla', $2, true, 'habilitado') RETURNING id`,
      [T1, `${PREFIJO}borrable`],
    );
    const b = await crearBache(['en_nursery']);
    await q(`UPDATE bandejas SET lote_semilla_id = $1 WHERE siembra_id = $2`, [
      l.id,
      b.id,
    ]);
    expect((await call('delete', `/lotes/${l.id}`)).status).toBe(409);
    await call('delete', `/siembras/${b.id}`);
    expect((await call('delete', `/lotes/${l.id}`)).status).toBeLessThan(300);
  });
});
