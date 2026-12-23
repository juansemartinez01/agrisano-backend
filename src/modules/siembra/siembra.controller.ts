import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/modules/auth/guards/roles.guard';
import { Roles } from 'src/modules/auth/decorators/roles.decorator';
import { AuditService } from 'src/modules/audit/audit.service';
import { auditLogPayload } from 'src/common/audit/audit.util';
import { ok, page } from 'src/common/http/api-response';
import { clampPagination } from 'src/common/query/query-utils';
import type { JwtPayload } from 'src/modules/auth/types/jwt-payload.type';
import { SiembraService, AUDIT, type AuditActor } from './siembra.service';
import { CreateSiembraDto } from './dto/create-siembra.dto';
import { UpdateSiembraDto } from './dto/update-siembra.dto';
import { QuerySiembrasDto } from './dto/query-siembras.dto';
import { IngresarNurseryDto } from './dto/ingresar-nursery.dto';

type AuthRequest = Request & {
  user: JwtPayload;
  id: string;
  tenantId?: string | null;
  method: string;
  url: string;
  body: Record<string, unknown>;
};

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('siembras')
export class SiembraController {
  constructor(
    private readonly svc: SiembraService,
    private readonly audit: AuditService,
    private readonly logger: PinoLogger,
  ) {}

  @Get()
  async list(@Query() q: QuerySiembrasDto, @Req() req: AuthRequest) {
    const { page: p, limit } = clampPagination(q.page, q.limit, 200);
    const r = await this.svc.listSiembras(q);
    return page(r.items, p, limit, r.total);
  }

  @Roles('operario', 'supervisor', 'admin_global')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateSiembraDto, @Req() req: AuthRequest) {
    const result = await this.svc.createSiembra(dto, req.user.sub);

    const payload = auditLogPayload({
      requestId: req.id,
      actorUserId: req.user?.sub,
      actorEmail: req.user?.email,
      action: AUDIT.CREATED,
      entity: 'siembra',
      extra: { siembraId: result.id, totalBandejas: result.bandejas.length },
    });
    this.logger.info(payload, 'admin_audit');
    await this.audit.write('admin', {
      request_id: req.id,
      method: req.method,
      path: req.url,
      status_code: 201,
      actor_user_id: req.user?.sub ?? null,
      actor_email: req.user?.email ?? null,
      action: AUDIT.CREATED,
      entity: 'siembra',
      tenant_id: req.tenantId ?? null,
      payload,
    });

    return ok(result);
  }

  @Get(':id')
  async getOne(@Param('id') id: string) {
    const siembra = await this.svc.getSiembraWithBandejas(id);
    return ok(siembra);
  }

  @Roles('operario', 'supervisor', 'admin_global')
  @Post(':id/ingresar-nursery')
  async ingresarNursery(
    @Param('id') id: string,
    @Body() dto: IngresarNurseryDto,
    @Req() req: AuthRequest,
  ) {
    const result = await this.svc.ingresarNursery(id, dto);

    const payload = auditLogPayload({
      requestId: req.id,
      actorUserId: req.user?.sub,
      actorEmail: req.user?.email,
      action: AUDIT.INGRESO_NURSERY,
      entity: 'siembra',
      extra: { siembraId: id, fechaEntrada: dto.fecha_entrada ?? null },
    });
    this.logger.info(payload, 'admin_audit');
    await this.audit.write('admin', {
      request_id: req.id,
      method: req.method,
      path: req.url,
      status_code: 200,
      actor_user_id: req.user?.sub ?? null,
      actor_email: req.user?.email ?? null,
      action: AUDIT.INGRESO_NURSERY,
      entity: 'siembra',
      tenant_id: req.tenantId ?? null,
      payload,
    });

    return ok(result);
  }

  @Roles('supervisor', 'admin_global')
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateSiembraDto,
    @Req() req: AuthRequest,
  ) {
    const updated = await this.svc.updateSiembra(id, dto, this.actor(req));
    this.logAdmin(req, AUDIT.UPDATED, id);
    return ok(updated);
  }

  @Roles('admin_global')
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: AuthRequest) {
    const result = await this.svc.deleteSiembra(id, this.actor(req));
    this.logAdmin(req, AUDIT.DELETED, id);
    return ok(result);
  }

  // Editar y eliminar escriben su fila de audit_logs dentro de la transacción
  // del servicio; acá sólo queda el log estructurado.
  private actor(req: AuthRequest): AuditActor {
    return {
      requestId: req.id,
      method: req.method,
      path: req.url,
      userId: req.user?.sub ?? null,
      email: req.user?.email ?? null,
    };
  }

  private logAdmin(req: AuthRequest, action: string, siembraId: string): void {
    this.logger.info(
      auditLogPayload({
        requestId: req.id,
        actorUserId: req.user?.sub,
        actorEmail: req.user?.email,
        action,
        entity: 'siembra',
        extra: { siembraId },
      }),
      'admin_audit',
    );
  }
}
