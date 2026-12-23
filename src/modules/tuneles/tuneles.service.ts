import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { BaseCrudTenantService } from 'src/common/crud/base-crud.service';
import { AppError } from 'src/common/errors/app-error';
import { ErrorCodes } from 'src/common/errors/error-codes';
import { EstablecimientosService } from 'src/modules/establecimientos/establecimientos.service';
import { Tunel } from './entities/tunel.entity';
import { TunelProducto } from './entities/tunel-producto.entity';
import { CreateTunelDto } from './dto/create-tunel.dto';
import { UpdateTunelDto } from './dto/update-tunel.dto';
import { QueryTunelesDto } from './dto/query-tuneles.dto';

export const AUDIT = {
  CREATED: 'tunel_created',
  UPDATED: 'tunel_updated',
  DELETED: 'tunel_deleted',
} as const;

export interface ProductoPermitido {
  id: string;
  nombre: string;
  activo: boolean;
}

/** `productos` vacio = el tunel acepta cualquier producto. */
export type TunelConProductos = Tunel & { productos: ProductoPermitido[] };

@Injectable()
export class TunelesService extends BaseCrudTenantService<Tunel> {
  constructor(
    @InjectRepository(Tunel)
    private readonly tunelRepo: Repository<Tunel>,
    private readonly estService: EstablecimientosService,
  ) {
    super(tunelRepo);
  }

  async listTuneles(
    q: QueryTunelesDto,
  ): Promise<{ items: TunelConProductos[]; total: number }> {
    const filters: Record<string, unknown> = {};
    if (q.establecimiento_id !== undefined)
      filters['establecimiento_id'] = q.establecimiento_id;
    if (q.activo !== undefined) filters['activo'] = q.activo; // NO default (FR-010)

    const { items, total } = await this.list(
      { ...q, filters },
      {
        searchColumns: ['nombre'],
        filterAllowed: ['establecimiento_id', 'activo'],
        sortAllowed: ['nombre', 'created_at'],
        sortFallback: { by: 'created_at', order: 'DESC' },
        strictTenant: true,
      },
    );
    return { items: await this.conProductos(items), total };
  }

  async getTunel(id: string): Promise<TunelConProductos> {
    const tunel = await this.mustFindById(id, { strictTenant: true });
    return (await this.conProductos([tunel]))[0];
  }

  /** Agrega los productos permitidos a cada tunel, en una sola consulta. */
  private async conProductos(
    tuneles: Tunel[],
    manager: EntityManager = this.tunelRepo.manager,
  ): Promise<TunelConProductos[]> {
    if (!tuneles.length) return [];
    const filas = await manager.query<
      Array<ProductoPermitido & { tunel_id: string }>
    >(
      `SELECT tp.tunel_id, p.id, p.nombre, p.activo
         FROM tunel_productos tp
         JOIN productos p ON p.id = tp.producto_id
        WHERE tp.tunel_id = ANY($1::uuid[])
        ORDER BY p.nombre, p.id`,
      [tuneles.map((t) => t.id)],
    );
    return tuneles.map((t) => ({
      ...t,
      productos: filas
        .filter((f) => f.tunel_id === t.id)
        .map(({ id, nombre, activo }) => ({ id, nombre, activo })),
    }));
  }

  /** Reemplaza la lista completa de productos permitidos. */
  private async reemplazarProductos(
    manager: EntityManager,
    tunel: Tunel,
    productoIds: string[],
  ): Promise<void> {
    const ids = [...new Set(productoIds.map((id) => id.toLowerCase()))];
    // FOR SHARE: que nadie elimine el producto entre validarlo y guardarlo.
    const existentes = await manager.query<Array<{ id: string }>>(
      `SELECT id FROM productos
        WHERE id = ANY($1::uuid[]) AND tenant_id = $2 AND deleted_at IS NULL
        ORDER BY id FOR SHARE`,
      [ids, tunel.tenant_id],
    );
    const encontrados = new Set(existentes.map((p) => p.id));
    const faltantes = ids.filter((id) => !encontrados.has(id));
    if (faltantes.length) {
      throw new AppError({
        code: ErrorCodes.PRODUCTO_NOT_FOUND,
        message: 'Alguno de los productos indicados no existe',
        status: 404,
        details: { ids: faltantes },
      });
    }

    await manager.delete(TunelProducto, { tunel_id: tunel.id });
    if (ids.length) {
      await manager.insert(
        TunelProducto,
        ids.map((producto_id) => ({
          tunel_id: tunel.id,
          producto_id,
          tenant_id: tunel.tenant_id,
        })),
      );
    }
  }

  async createTunel(dto: CreateTunelDto): Promise<TunelConProductos> {
    await this.estService.mustFindById(dto.establecimiento_id, {
      strictTenant: true,
    });

    const tenantId = this.getTenantId({ strictTenant: true }) as string;

    const conflict = await this.tunelRepo.findOne({
      where: {
        tenant_id: tenantId,
        establecimiento_id: dto.establecimiento_id,
        nombre: dto.nombre,
      },
    });
    if (conflict) {
      throw new AppError({
        code: ErrorCodes.TUNEL_NOMBRE_DUPLICADO,
        message: `Ya existe un tunel con nombre '${dto.nombre}' en este establecimiento`,
        status: 409,
      });
    }

    const { producto_ids, ...datos } = dto;
    return this.tunelRepo.manager.transaction(async (m) => {
      const tunel = await m.save(
        m.create(Tunel, { ...datos, tenant_id: tenantId }),
      );
      if (producto_ids?.length)
        await this.reemplazarProductos(m, tunel, producto_ids);
      return (await this.conProductos([tunel], m))[0];
    });
  }

  async updateTunel(
    id: string,
    dto: UpdateTunelDto,
  ): Promise<TunelConProductos> {
    const current = await this.mustFindById(id, { strictTenant: true });

    if (dto.nombre !== undefined && dto.nombre !== current.nombre) {
      const tenantId = this.getTenantId({ strictTenant: true }) as string;

      const conflict = await this.tunelRepo
        .createQueryBuilder('t')
        .where('t.tenant_id = :tenantId', { tenantId })
        .andWhere('t.establecimiento_id = :estId', {
          estId: current.establecimiento_id,
        })
        .andWhere('t.nombre = :nombre', { nombre: dto.nombre })
        .andWhere('t.id != :id', { id })
        .getOne();

      if (conflict) {
        throw new AppError({
          code: ErrorCodes.TUNEL_NOMBRE_DUPLICADO,
          message: `Ya existe un tunel con nombre '${dto.nombre}' en este establecimiento`,
          status: 409,
        });
      }
    }

    const { producto_ids, ...campos } = dto;
    // El DTO trae como undefined lo que no vino en el body: pisaria esos
    // campos en la entidad y desaparecerian de la respuesta.
    const datos = Object.fromEntries(
      Object.entries(campos).filter(([, v]) => v !== undefined),
    ) as typeof campos;
    if (producto_ids === undefined) {
      const tunel = await this.update(id, datos, { strictTenant: true });
      return (await this.conProductos([tunel]))[0];
    }

    return this.tunelRepo.manager.transaction(async (m) => {
      // Bloqueo: dos ediciones simultaneas no deben mezclar sus listas.
      const tunel = await m.findOneOrFail(Tunel, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      const guardado = await m.save(Object.assign(tunel, datos));
      await this.reemplazarProductos(m, guardado, producto_ids);
      return (await this.conProductos([guardado], m))[0];
    });
  }

  async deleteTunel(id: string): Promise<void> {
    await this.mustFindById(id, { strictTenant: true });
    await this.softDelete(id, { strictTenant: true });
  }
}
