import {
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ok } from 'src/common/http/api-response';
import { AuditService } from 'src/modules/audit/audit.service';
import { Roles } from 'src/modules/auth/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/modules/auth/guards/roles.guard';
import type { JwtPayload } from 'src/modules/auth/types/jwt-payload.type';
import type { ReporteEnvio } from './entities/reporte-envio.entity';
import { NurseryReportService } from './nursery-report.service';

type AuthRequest = Request & { user: JwtPayload; id: string };

const vista = (e: ReporteEnvio) => ({
  id: e.id,
  origen: e.origen,
  periodo: e.periodo,
  estado: e.estado,
  intentos: e.intentos,
  destinatarios: e.destinatarios,
  bandejas: e.bandejas,
  error: e.error,
  created_at: e.created_at,
  enviado_at: e.enviado_at,
});

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin_global')
@Controller('reportes/nursery')
export class ReportesController {
  constructor(
    private readonly svc: NurseryReportService,
    private readonly audit: AuditService,
  ) {}

  @Get('excel')
  async excel() {
    const { archivo, nombre } = await this.svc.descargar();
    return new StreamableFile(archivo, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${nombre}"`,
      length: archivo.length,
    });
  }

  @Get('envios')
  async envios() {
    return ok((await this.svc.listarEnvios()).map(vista));
  }

  @Post('enviar')
  @HttpCode(200)
  async enviar(@Req() req: AuthRequest) {
    const envio = await this.svc.enviarManual();
    await this.audit.write('admin', {
      request_id: req.id,
      method: req.method,
      path: req.url,
      status_code: 200,
      action: 'reporte_nursery_enviado',
      entity: 'reporte_envio',
      actor_user_id: req.user.sub,
      actor_email: req.user.email,
      payload: { envio_id: envio.id, bandejas: envio.bandejas },
    });
    return ok(vista(envio));
  }
}
