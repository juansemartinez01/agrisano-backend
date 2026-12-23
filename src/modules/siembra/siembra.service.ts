import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryRunner, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { AppError } from 'src/common/errors/app-error';
import { ErrorCodes, type ErrorCode } from 'src/common/errors/error-codes';
import { clampPagination } from 'src/common/query/query-utils';
import {
  buildUsuariosMap,
  fetchUsuarioSnapshot,
  resolveUsuarioResumen,
  UsuarioResumen,
} from 'src/common/utils/usuario-resumen.util';
import {
  esFechaDiaValida,
  hoyISO,
  resolveFechaDia,
} from 'src/common/utils/fecha-dia.util';
import { diaInvernadero } from 'src/modules/mesas/utils/dias-desde-trasplante.util';
import { AuditService } from 'src/modules/audit/audit.service';
import { TenancyService } from 'src/modules/tenancy/tenancy.service';
import { LotesService } from 'src/modules/lotes/lotes.service';
import { LoteEstado, LoteTipo } from 'src/modules/lotes/entities/lote.entity';
import { EstablecimientosService } from 'src/modules/establecimientos/establecimientos.service';
import { Siembra } from './entities/siembra.entity';
import { Bandeja, BandejaEstado } from './entities/bandeja.entity';
import { CreateSiembraDto } from './dto/create-siembra.dto';
import { UpdateSiembraDto } from './dto/update-siembra.dto';
import { QuerySiembrasDto } from './dto/query-siembras.dto';
import { IngresarNurseryDto } from './dto/ingresar-nursery.dto';

export const AUDIT = {
  CREATED: 'siembra_created',
  UPDATED: 'siembra_updated',
  DELETED: 'siembra_deleted',
  INGRESO_NURSERY: 'siembra_ingreso_nursery',
} as const;

/** Quién pidió la operación, para la constancia de auditoría. */
export interface AuditActor {
  requestId: string;
  method: string;
  path: string;
  userId: string | null;
  email: string | null;
}

export interface DeleteSiembraResult {
  /** true sólo si se fue el bache entero; false si quedó con lo ya trasplantado. */
  deleted: boolean;
  bandejas_eliminadas: number;
  bandejas_conservadas: number;
}

const TIPO_POR_CAMPO = {
  lote_semilla_id: LoteTipo.SEMILLA,
  lote_sustrato_id: LoteTipo.SUSTRATO,
  lote_vermiculita_id: LoteTipo.VERMICULITA,
} as const;
type CampoLote = keyof typeof TIPO_POR_CAMPO;
const CAMPOS_LOTE = Object.keys(TIPO_POR_CAMPO) as CampoLote[];

interface SiembraBloqueada {
  id: string;
  establecimiento_id: string;
  fecha: string;
  observaciones: string | null;
}

interface BandejaBloqueada {
  id: string;
  estado: BandejaEstado;
  lote_semilla_id: string;
  lote_sustrato_id: string;
  lote_vermiculita_id: string | null;
  fecha_entrada_nursery: Date | null;
}

interface BacheBloqueado {
  siembra: SiembraBloqueada;
  bandejas: BandejaBloqueada[];
  /** Sin trasplantar ni descartar: lo único que se puede editar o eliminar. */
  disponibles: BandejaBloqueada[];
  trasplantadas: number;
  descartadas: number;
}

interface LoteRef {
  id: string;
  numero_lote: string;
  tipo: string;
}

// El grado solo existe en los lotes de vermiculita, así que no se sube a
// LoteRef: semilla y sustrato lo tienen siempre en null.
interface LoteVermiculitaRef extends LoteRef {
  grado: number;
}

type BandejaWithRefs = Bandeja & {
  lote_semilla?: LoteRef;
  lote_sustrato?: LoteRef;
  lote_vermiculita?: LoteVermiculitaRef;
};

export interface SiembraWithBandejas extends Siembra {
  usuario: UsuarioResumen | null;
  bandejas: BandejaWithRefs[];
}

@Injectable()
export class SiembraService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Siembra)
    private readonly siembraRepo: Repository<Siembra>,
    @InjectRepository(Bandeja)
    private readonly bandejaRepo: Repository<Bandeja>,
    private readonly lotesService: LotesService,
    private readonly estService: EstablecimientosService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  async listSiembras(
    q: QuerySiembrasDto,
  ): Promise<{
    items: (Siembra & { usuario: UsuarioResumen | null })[];
    total: number;
  }> {
    const tenantId = this.tenancy.requireTenantId();
    const { page, limit, skip } = clampPagination(q.page, q.limit, 200);
    const SORT_ALLOWED = ['fecha', 'created_at'];
    const sortBy = SORT_ALLOWED.includes(q.sortBy ?? '') ? (q.sortBy as string) : 'created_at';
    const sortOrder = q.sortOrder ?? 'DESC';

    const qb = this.siembraRepo
      .createQueryBuilder('s')
      .where('s.tenant_id = :tenantId', { tenantId });

    if (q.establecimiento_id) {
      qb.andWhere('s.establecimiento_id = :estId', { estId: q.establecimiento_id });
    }
    if (q.fecha_desde) {
      qb.andWhere('s.fecha >= :desde', { desde: q.fecha_desde });
    }
    if (q.fecha_hasta) {
      qb.andWhere('s.fecha <= :hasta', { hasta: q.fecha_hasta });
    }

    qb.orderBy(`s.${sortBy}`, sortOrder).skip(skip).take(limit);

    const [items, total] = await qb.getManyAndCount();
    const userIds = items.map((s) => s.usuario_id);
    const usuarios = await buildUsuariosMap(this.dataSource, userIds, tenantId);
    const enriched = items.map((s) => ({
      ...s,
      usuario: resolveUsuarioResumen(s.usuario_id, s, usuarios.get(s.usuario_id)),
    }));
    return { items: enriched, total };
  }

  async getSiembraWithBandejas(id: string): Promise<SiembraWithBandejas> {
    const tenantId = this.tenancy.requireTenantId();

    const siembra = await this.siembraRepo.findOne({
      where: { id, tenant_id: tenantId },
    });
    if (!siembra) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_NOT_FOUND,
        message: 'Siembra no encontrada',
        status: 404,
      });
    }

    const usuarios = await buildUsuariosMap(this.dataSource, [siembra.usuario_id], tenantId);
    const usuario = resolveUsuarioResumen(siembra.usuario_id, siembra, usuarios.get(siembra.usuario_id));

    const bandejas = await this.bandejaRepo
      .createQueryBuilder('b')
      .leftJoinAndMapOne('b.lote_semilla', 'lotes', 'ls', 'ls.id = b.lote_semilla_id')
      .leftJoinAndMapOne('b.lote_sustrato', 'lotes', 'lsu', 'lsu.id = b.lote_sustrato_id')
      .leftJoinAndMapOne(
        'b.lote_vermiculita',
        'lotes',
        'lv',
        'lv.id = b.lote_vermiculita_id',
      )
      .where('b.siembra_id = :id', { id })
      .andWhere('b.tenant_id = :tenantId', { tenantId })
      .select([
        'b.id',
        'b.siembra_id',
        'b.lote_semilla_id',
        'b.lote_sustrato_id',
        'b.lote_vermiculita_id',
        'b.estado',
        'b.fecha_entrada_nursery',
        'b.fecha_trasplante',
        'b.mesa_id',
        'b.codigo',
        'b.establecimiento_id',
        'b.carencia_hasta',
        'b.created_at',
        'b.updated_at',
        'ls.id',
        'ls.numero_lote',
        'ls.tipo',
        'lsu.id',
        'lsu.numero_lote',
        'lsu.tipo',
        'lv.id',
        'lv.numero_lote',
        'lv.tipo',
        'lv.grado',
      ])
      .getMany() as BandejaWithRefs[];

    return { ...siembra, usuario, bandejas };
  }

  /** El lote existe, es del tipo que pide el campo y se puede usar en el establecimiento. */
  private async assertLoteUsable(
    campo: CampoLote,
    loteId: string,
    establecimientoId: string,
  ): Promise<void> {
    const lote = await this.lotesService.mustFindById(loteId, {
      strictTenant: true,
    });
    const rechazar = (code: ErrorCode, motivo: string) =>
      new AppError({
        code,
        message: `${campo} '${loteId}' ${motivo}`,
        status: 422,
      });

    if (lote.tipo !== TIPO_POR_CAMPO[campo]) {
      throw rechazar(
        ErrorCodes.LOTE_TIPO_INCORRECTO,
        `debe ser tipo ${TIPO_POR_CAMPO[campo]}`,
      );
    }
    if (
      lote.establecimiento_id !== null &&
      lote.establecimiento_id !== establecimientoId
    ) {
      throw rechazar(
        ErrorCodes.LOTE_ESTABLECIMIENTO_MISMATCH,
        'no pertenece al establecimiento de la siembra',
      );
    }
    if (lote.estado === LoteEstado.CONSUMIDO) {
      throw rechazar(
        ErrorCodes.LOTE_CONSUMIDO,
        'está consumido y no puede usarse en una siembra',
      );
    }
    if (!lote.activo) {
      throw rechazar(
        ErrorCodes.LOTE_INACTIVO,
        'está dado de baja y no puede usarse en una siembra',
      );
    }
  }

  async createSiembra(
    dto: CreateSiembraDto,
    userId: string,
  ): Promise<SiembraWithBandejas> {
    const tenantId = this.tenancy.requireTenantId();

    await this.estService.mustFindById(dto.establecimiento_id, { strictTenant: true });

    // La vermiculita va última para no cambiar qué error se reporta primero.
    for (const group of dto.bandejas) {
      for (const campo of CAMPOS_LOTE) {
        const loteId = group[campo];
        if (loteId) {
          await this.assertLoteUsable(campo, loteId, dto.establecimiento_id);
        }
      }
    }

    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const usuarioSnapshot = await fetchUsuarioSnapshot(qr.manager, userId, tenantId);
      const siembra = qr.manager.create(Siembra, {
        tenant_id: tenantId,
        establecimiento_id: dto.establecimiento_id,
        fecha: dto.fecha ?? hoyISO(),
        observaciones: dto.observaciones ?? null,
        usuario_id: userId,
        ...usuarioSnapshot,
      });
      const savedSiembra = await qr.manager.save(Siembra, siembra);

      for (const group of dto.bandejas) {
        for (let i = 0; i < group.cantidad; i++) {
          const bandeja = qr.manager.create(Bandeja, {
            tenant_id: tenantId,
            siembra_id: savedSiembra.id,
            lote_semilla_id: group.lote_semilla_id,
            lote_sustrato_id: group.lote_sustrato_id,
            lote_vermiculita_id: group.lote_vermiculita_id ?? null,
            estado: BandejaEstado.COOLING_PERIOD,
            fecha_entrada_nursery: null,
            establecimiento_id: dto.establecimiento_id,
            codigo: randomUUID(),
          });
          await qr.manager.save(Bandeja, bandeja);
        }
      }

      await qr.commitTransaction();
      return this.getSiembraWithBandejas(savedSiembra.id);
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }

  /**
   * Valida la fecha de entrada a nursery informada por el usuario.
   *
   * Las comparaciones son entre strings 'YYYY-MM-DD': en ISO 8601 el orden
   * lexicográfico coincide con el cronológico, así que se compara día calendario
   * contra día calendario sin construir objetos Date ni arriesgar corrimientos.
   */
  private assertFechaEntradaValida(fecha: string, fechaSiembra: string): void {
    if (!esFechaDiaValida(fecha)) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
        message: `La fecha de entrada ${fecha} no existe en el calendario`,
        status: 422,
      });
    }

    const hoy = hoyISO();
    if (fecha > hoy) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
        message: `La fecha de entrada no puede ser posterior a hoy (${hoy})`,
        status: 422,
      });
    }

    if (fecha < fechaSiembra) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA,
        message: `La fecha de entrada no puede ser anterior a la fecha de siembra (${fechaSiembra})`,
        status: 422,
      });
    }
  }

  /**
   * Resuelve el valor a persistir en bandejas.fecha_entrada_nursery.
   *
   * - Sin fecha informada o fecha == hoy: now() de la base (comportamiento histórico).
   *   Usar el ancla de mediodía para "hoy" guardaría un instante futuro si el registro
   *   ocurre antes de las 12:00 UTC.
   * - Fecha pasada: mediodía UTC de ese día, que preserva el día calendario en cualquier
   *   huso entre UTC-11 y UTC+11 (el proyecto no maneja zonas horarias).
   */
  private resolveFechaEntradaNursery(
    fecha: string | undefined,
  ): Date | (() => string) {
    // El util devuelve null para "usar now()"; acá eso se expresa como la
    // función que TypeORM interpreta como SQL crudo dentro de un save().
    return resolveFechaDia(fecha) ?? (() => 'now()');
  }

  async ingresarNursery(
    id: string,
    dto?: IngresarNurseryDto,
  ): Promise<SiembraWithBandejas> {
    const tenantId = this.tenancy.requireTenantId();

    const siembra = await this.siembraRepo.findOne({
      where: { id, tenant_id: tenantId },
    });
    if (!siembra) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_NOT_FOUND,
        message: 'Siembra no encontrada',
        status: 404,
      });
    }

    // Antes de abrir la transacción: un rechazo no debe tocar la base.
    if (dto?.fecha_entrada) {
      this.assertFechaEntradaValida(dto.fecha_entrada, siembra.fecha);
    }

    const fechaEntrada = this.resolveFechaEntradaNursery(dto?.fecha_entrada);

    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      // Espera a una edición o borrado en curso: si no, las bandejas que esa
      // edición agrega quedarían en cooling_period fuera de este ingreso.
      await this.lockSiembra(qr, id, tenantId);

      const result = await qr.manager
        .createQueryBuilder()
        .update(Bandeja)
        .set({
          estado: BandejaEstado.EN_NURSERY,
          fecha_entrada_nursery: fechaEntrada,
        })
        .where('siembra_id = :id', { id })
        .andWhere('estado = :estado', { estado: BandejaEstado.COOLING_PERIOD })
        .andWhere('tenant_id = :tenantId', { tenantId })
        .andWhere('deleted_at IS NULL')
        .execute();

      if (!result.affected) {
        throw new AppError({
          code: ErrorCodes.SIEMBRA_SIN_BANDEJAS_EN_COOLING,
          message: 'La siembra no tiene bandejas en cooling_period para ingresar a nursery',
          status: 422,
        });
      }

      await qr.commitTransaction();
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }

    return this.getSiembraWithBandejas(id);
  }

  private async lockSiembra(
    qr: QueryRunner,
    id: string,
    tenantId: string,
  ): Promise<SiembraBloqueada> {
    const [siembra] = (await qr.query(
      `SELECT id, establecimiento_id, to_char(fecha, 'YYYY-MM-DD') AS fecha, observaciones
         FROM siembras
        WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [id, tenantId],
    )) as SiembraBloqueada[];
    if (!siembra) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_NOT_FOUND,
        message: 'Siembra no encontrada',
        status: 404,
      });
    }
    return siembra;
  }

  /**
   * Bloquea el bache entero. Todo lo que se decide después (qué está
   * trasplantado, cuántas quedan) sale de filas que ya nadie puede mover: un
   * trasplante o una aplicación simultáneos esperan al commit y revalidan.
   */
  private async lockBache(
    qr: QueryRunner,
    id: string,
    tenantId: string,
  ): Promise<BacheBloqueado> {
    const siembra = await this.lockSiembra(qr, id, tenantId);
    const bandejas = (await qr.query(
      `SELECT id, estado, lote_semilla_id, lote_sustrato_id, lote_vermiculita_id,
              fecha_entrada_nursery
         FROM bandejas
        WHERE siembra_id = $1 AND tenant_id = $2 AND deleted_at IS NULL
        ORDER BY id
          FOR UPDATE`,
      [id, tenantId],
    )) as BandejaBloqueada[];

    const contar = (estado: BandejaEstado) =>
      bandejas.filter((b) => b.estado === estado).length;
    return {
      siembra,
      bandejas,
      disponibles: bandejas.filter(
        (b) =>
          b.estado === BandejaEstado.COOLING_PERIOD ||
          b.estado === BandejaEstado.EN_NURSERY,
      ),
      trasplantadas: contar(BandejaEstado.TRASPLANTADA),
      descartadas: contar(BandejaEstado.DESCARTADA),
    };
  }

  /** 409 si el bache ya tiene bandejas trasplantadas o descartadas. */
  private assertSinSalidas(bache: BacheBloqueado, accion: string): void {
    const { trasplantadas, descartadas } = bache;
    if (!trasplantadas && !descartadas) return;
    throw new AppError({
      code: trasplantadas
        ? ErrorCodes.SIEMBRA_HAS_TRASPLANTADAS
        : ErrorCodes.SIEMBRA_HAS_DESCARTADAS,
      message: `No se puede ${accion} una siembra con bandejas ${
        trasplantadas ? 'trasplantadas' : 'descartadas'
      }`,
      status: 409,
      details: { trasplantadas, descartadas },
    });
  }

  /**
   * Edita un bache. Sólo cuenta como cambio lo que difiere de lo guardado, así
   * un formulario que reenvía todos los campos no choca con reglas de campos
   * que el usuario no tocó.
   *
   * Lotes y fechas son del bache completo y alimentan la trazabilidad de lo ya
   * cosechado: con bandejas trasplantadas o descartadas quedan fijos. Cantidad
   * y observaciones se pueden cambiar igual.
   */
  async updateSiembra(
    id: string,
    dto: UpdateSiembraDto,
    actor: AuditActor,
  ): Promise<SiembraWithBandejas> {
    const tenantId = this.tenancy.requireTenantId();

    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const bache = await this.lockBache(qr, id, tenantId);
      const { siembra, bandejas, disponibles } = bache;

      const cambiaFecha =
        dto.fecha !== undefined && dto.fecha !== siembra.fecha;
      const cambiaEntrada =
        dto.fecha_entrada_nursery !== undefined &&
        bandejas.some((b) => this.diaEntrada(b) !== dto.fecha_entrada_nursery);
      const lotesACambiar = CAMPOS_LOTE.filter(
        (campo) =>
          dto[campo] !== undefined &&
          bandejas.some((b) => b[campo] !== dto[campo]),
      );
      const cambiaCantidad =
        dto.cantidad !== undefined && dto.cantidad !== disponibles.length;
      const cambiaObservaciones =
        dto.observaciones !== undefined &&
        dto.observaciones !== siembra.observaciones;

      if (cambiaFecha || cambiaEntrada || lotesACambiar.length) {
        this.assertSinSalidas(bache, 'cambiar las fechas o los lotes de');
      }
      if (cambiaFecha || cambiaEntrada) {
        await this.assertFechasEditadas(qr, bache, {
          fecha: cambiaFecha ? dto.fecha : undefined,
          entrada: cambiaEntrada ? dto.fecha_entrada_nursery : undefined,
        });
      }
      for (const campo of lotesACambiar) {
        this.assertUniformes(disponibles, [campo]);
        const loteId = dto[campo];
        if (loteId) {
          await this.assertLoteUsable(
            campo,
            loteId,
            siembra.establecimiento_id,
          );
        }
      }
      if (cambiaCantidad) {
        if (!disponibles.length) {
          throw new AppError({
            code: ErrorCodes.SIEMBRA_SIN_BANDEJAS_DISPONIBLES,
            message:
              'La siembra ya no tiene bandejas sin trasplantar: no se puede cambiar la cantidad',
            status: 409,
          });
        }
        this.assertUniformes(disponibles, ['estado', ...CAMPOS_LOTE]);
      }

      const antes: Record<string, unknown> = {};
      const despues: Record<string, unknown> = {};
      const extra: Record<string, unknown> = { siembraId: id, antes, despues };
      const ids = disponibles.map((b) => b.id);

      if (cambiaFecha) {
        antes.fecha = siembra.fecha;
        despues.fecha = dto.fecha;
      }
      if (cambiaObservaciones) {
        antes.observaciones = siembra.observaciones;
        despues.observaciones = dto.observaciones;
      }

      for (const campo of lotesACambiar) {
        antes[campo] = disponibles[0][campo];
        despues[campo] = dto[campo];
        // `campo` sale de CAMPOS_LOTE, nunca del request.
        await qr.query(
          `UPDATE bandejas SET ${campo} = $1, updated_at = now() WHERE id = ANY($2::uuid[])`,
          [dto[campo], ids],
        );
      }

      if (cambiaEntrada) {
        antes.fecha_entrada_nursery = [
          ...new Set(
            disponibles.map(
              (b) => b.fecha_entrada_nursery?.toISOString() ?? null,
            ),
          ),
        ];
        despues.fecha_entrada_nursery = dto.fecha_entrada_nursery;
        await qr.query(
          `UPDATE bandejas SET fecha_entrada_nursery = COALESCE($1::timestamptz, now()), updated_at = now()
            WHERE id = ANY($2::uuid[]) AND estado = $3`,
          [
            // Hoy va como now(): el mediodía UTC podría ser un instante futuro.
            dto.fecha_entrada_nursery === diaInvernadero(new Date())
              ? null
              : `${dto.fecha_entrada_nursery}T12:00:00.000Z`,
            ids,
            BandejaEstado.EN_NURSERY,
          ],
        );
      }

      if (cambiaCantidad) {
        const cantidad = dto.cantidad as number;
        antes.cantidad = ids.length;
        despues.cantidad = cantidad;
        if (cantidad < ids.length) {
          extra.bandejas_eliminadas = await this.quitarBandejas(
            qr,
            ids,
            ids.length - cantidad,
          );
        } else {
          extra.bandejas_agregadas = await this.agregarBandejas(
            qr,
            ids,
            cantidad - ids.length,
          );
        }
      }

      if (Object.keys(despues).length) {
        await qr.query(
          `UPDATE siembras SET fecha = $1, observaciones = $2, updated_at = now() WHERE id = $3`,
          [
            cambiaFecha ? dto.fecha : siembra.fecha,
            cambiaObservaciones ? dto.observaciones : siembra.observaciones,
            id,
          ],
        );
        await this.auditar(qr, tenantId, actor, AUDIT.UPDATED, extra);
      }

      await qr.commitTransaction();
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }

    return this.getSiembraWithBandejas(id);
  }

  private diaEntrada(b: BandejaBloqueada): string | null {
    return b.fecha_entrada_nursery && diaInvernadero(b.fecha_entrada_nursery);
  }

  /**
   * siembra <= entrada a nursery <= primera aplicación, y nada en el futuro.
   * Los días se comparan en hora del invernadero, que es la de quien los carga.
   */
  private async assertFechasEditadas(
    qr: QueryRunner,
    { siembra, disponibles }: BacheBloqueado,
    nuevas: { fecha?: string; entrada?: string },
  ): Promise<void> {
    const rechazar = (message: string) =>
      new AppError({
        code: nuevas.entrada
          ? ErrorCodes.SIEMBRA_FECHA_ENTRADA_INVALIDA
          : ErrorCodes.SIEMBRA_FECHA_INVALIDA,
        message,
        status: 422,
      });

    const hoy = diaInvernadero(new Date());
    for (const dia of [nuevas.fecha, nuevas.entrada]) {
      if (dia === undefined) continue;
      if (!esFechaDiaValida(dia)) {
        throw rechazar(`La fecha ${dia} no existe en el calendario`);
      }
      if (dia > hoy) {
        throw rechazar(`La fecha ${dia} no puede ser posterior a hoy (${hoy})`);
      }
    }

    const enNursery = disponibles.filter(
      (b) => b.estado === BandejaEstado.EN_NURSERY,
    );
    if (nuevas.entrada && !enNursery.length) {
      throw rechazar(
        'Las bandejas todavía no entraron a nursery: la fecha se informa al ingresarlas',
      );
    }

    const fecha = nuevas.fecha ?? siembra.fecha;
    const entrada =
      nuevas.entrada ??
      enNursery
        .map((b) => this.diaEntrada(b))
        .filter((d): d is string => d !== null)
        .sort()[0];
    if (entrada && fecha > entrada) {
      throw rechazar(
        `La fecha de siembra (${fecha}) no puede ser posterior a la entrada a nursery (${entrada})`,
      );
    }

    if (nuevas.entrada) {
      const [{ primera }] = (await qr.query(
        `SELECT MIN(COALESCE(a.fecha_hora_inicio, a.fecha_hora)) AS primera
           FROM aplicacion_quimica_bandeja aqb
           JOIN aplicaciones_quimicas a ON a.id = aqb.aplicacion_id
          WHERE aqb.bandeja_id = ANY($1::uuid[])`,
        [enNursery.map((b) => b.id)],
      )) as Array<{ primera: Date | null }>;
      const diaPrimera = primera && diaInvernadero(primera);
      if (diaPrimera && nuevas.entrada > diaPrimera) {
        throw rechazar(
          `La entrada a nursery no puede ser posterior a la primera aplicación química (${diaPrimera})`,
        );
      }
    }
  }

  /**
   * El alta admite varios grupos de bandejas con lotes distintos. En un bache
   * así no se puede saber a qué grupo se refiere el cambio, y elegir uno
   * borraría la diferencia sin avisar.
   */
  private assertUniformes(
    bandejas: BandejaBloqueada[],
    campos: Array<'estado' | CampoLote>,
  ): void {
    const mixtos = campos.filter(
      (campo) => new Set(bandejas.map((b) => b[campo])).size > 1,
    );
    if (mixtos.length) {
      throw new AppError({
        code: ErrorCodes.SIEMBRA_BANDEJAS_MIXTAS,
        message: `Las bandejas de la siembra no comparten el mismo valor de ${mixtos.join(', ')}: no se puede editar en bloque`,
        status: 409,
        details: { campos: mixtos },
      });
    }
  }

  /**
   * Quita primero las bandejas con menos aplicaciones, que son las que menos
   * historial pierden. El vínculo con las aplicaciones queda: es lo que
   * conserva la cantidad de bandejas de las que ya se registraron.
   */
  private async quitarBandejas(
    qr: QueryRunner,
    ids: string[],
    cuantas: number,
  ): Promise<string[]> {
    const filas = (await qr.query(
      `SELECT b.id
         FROM bandejas b
         LEFT JOIN aplicacion_quimica_bandeja aqb ON aqb.bandeja_id = b.id
        WHERE b.id = ANY($1::uuid[])
        GROUP BY b.id
        ORDER BY COUNT(aqb.aplicacion_id), b.created_at DESC, b.id
        LIMIT $2`,
      [ids, cuantas],
    )) as Array<{ id: string }>;
    const elegidas = filas.map((f) => f.id);
    await this.softDeleteBandejas(qr, elegidas);
    return elegidas;
  }

  /**
   * Las bandejas nuevas son bandejas que estaban y no se cargaron: heredan las
   * aplicaciones que recibieron todas las demás y la carencia más larga, para
   * que ninguna figure liberada antes de tiempo.
   */
  private async agregarBandejas(
    qr: QueryRunner,
    ids: string[],
    cuantas: number,
  ): Promise<string[]> {
    const filas = (await qr.query(
      `INSERT INTO bandejas
         (tenant_id, siembra_id, lote_semilla_id, lote_sustrato_id, lote_vermiculita_id,
          estado, fecha_entrada_nursery, establecimiento_id, codigo, carencia_hasta)
       SELECT b.tenant_id, b.siembra_id, b.lote_semilla_id, b.lote_sustrato_id, b.lote_vermiculita_id,
              b.estado, b.fecha_entrada_nursery, b.establecimiento_id, c.codigo,
              (SELECT MAX(carencia_hasta) FROM bandejas WHERE id = ANY($2::uuid[]))
         FROM bandejas b CROSS JOIN unnest($3::text[]) AS c(codigo)
        WHERE b.id = $1
       RETURNING id`,
      [ids[0], ids, Array.from({ length: cuantas }, () => randomUUID())],
    )) as Array<{ id: string }>;
    const nuevas = filas.map((f) => f.id);

    await qr.query(
      `INSERT INTO aplicacion_quimica_bandeja (aplicacion_id, bandeja_id)
       SELECT comunes.aplicacion_id, n.id
         FROM (SELECT aplicacion_id
                 FROM aplicacion_quimica_bandeja
                WHERE bandeja_id = ANY($1::uuid[])
                GROUP BY aplicacion_id
               HAVING COUNT(*) = $2::int) AS comunes
        CROSS JOIN unnest($3::uuid[]) AS n(id)`,
      [ids, ids.length, nuevas],
    );
    return nuevas;
  }

  private async softDeleteBandejas(
    qr: QueryRunner,
    ids: string[],
  ): Promise<void> {
    await qr.query(
      `UPDATE bandejas SET deleted_at = now(), updated_at = now() WHERE id = ANY($1::uuid[])`,
      [ids],
    );
  }

  /** Dentro de la transacción: sin constancia de qué se tocó, no se toca. */
  private async auditar(
    qr: QueryRunner,
    tenantId: string,
    actor: AuditActor,
    action: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.writeInTransaction(qr.manager, 'admin', {
      tenant_id: tenantId,
      request_id: actor.requestId,
      method: actor.method,
      path: actor.path,
      status_code: 200,
      actor_user_id: actor.userId,
      actor_email: actor.email,
      action,
      entity: 'siembra',
      payload: {
        requestId: actor.requestId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action,
        entity: 'siembra',
        extra,
      },
    });
  }

  /**
   * Elimina (borrado lógico) lo que el bache tiene sin trasplantar. Si no salió
   * nada de él, se va entero; si tiene trasplantadas o descartadas, la siembra
   * queda con ellas, porque son hechos registrados que otros módulos leen.
   */
  async deleteSiembra(
    id: string,
    actor: AuditActor,
  ): Promise<DeleteSiembraResult> {
    const tenantId = this.tenancy.requireTenantId();

    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const bache = await this.lockBache(qr, id, tenantId);
      const conservadas = bache.trasplantadas + bache.descartadas;
      const ids = bache.disponibles.map((b) => b.id);
      if (!ids.length) this.assertSinSalidas(bache, 'eliminar');

      await this.softDeleteBandejas(qr, ids);
      if (!conservadas) await qr.manager.softDelete(Siembra, id);

      await this.auditar(qr, tenantId, actor, AUDIT.DELETED, {
        siembraId: id,
        siembra_eliminada: !conservadas,
        bandejas_eliminadas: ids,
        bandejas_conservadas: conservadas,
      });
      await qr.commitTransaction();

      return {
        deleted: !conservadas,
        bandejas_eliminadas: ids.length,
        bandejas_conservadas: conservadas,
      };
    } catch (err) {
      await qr.rollbackTransaction();
      throw err;
    } finally {
      await qr.release();
    }
  }
}
