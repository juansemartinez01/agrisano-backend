import { randomUUID } from 'crypto';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { PinoLogger } from 'nestjs-pino';
import { DataSource, Repository } from 'typeorm';
import { AppError } from 'src/common/errors/app-error';
import { ErrorCodes } from 'src/common/errors/error-codes';
import { captureException } from 'src/infra/observability/sentry/sentry';
import {
  calcularDiasDesdeTrasplante,
  diaInvernadero,
} from 'src/modules/mesas/utils/dias-desde-trasplante.util';
import { TenancyService } from 'src/modules/tenancy/tenancy.service';
import { ReporteEnvio } from './entities/reporte-envio.entity';
import {
  type NurseryReportConfig,
  periodoVigente,
  problemasDeEnvio,
  problemasDeProgramacion,
} from './nursery-report.config';
import {
  type BandejaReporte,
  generarExcelNursery,
} from './nursery-report.excel';
import { armarMail } from './nursery-report.mail';
import { MailError, ResendClient } from './resend.client';

type FilaBandeja = Omit<BandejaReporte, 'fecha_entrada' | 'dias_en_nursery'> & {
  entrada: Date | null;
};

export const nombreArchivo = (dia: string) => `nursery-report-${dia}.xlsx`;

@Injectable()
export class NurseryReportService implements OnApplicationBootstrap {
  constructor(
    private readonly ds: DataSource,
    @InjectRepository(ReporteEnvio)
    private readonly envios: Repository<ReporteEnvio>,
    private readonly cfg: ConfigService,
    private readonly tenancy: TenancyService,
    private readonly resend: ResendClient,
    private readonly logger: PinoLogger,
  ) {}

  private get config(): NurseryReportConfig {
    return this.cfg.get<NurseryReportConfig>('nurseryReport')!;
  }

  // Una variable mal cargada no debe tirar abajo la API: se avisa y no se envía.
  onApplicationBootstrap() {
    const c = this.config;
    if (!c.enabled) return;
    const mal = problemasDeProgramacion(c);
    if (mal.length)
      this.logger.error({ variables: mal }, 'nursery_report_misconfigured');
    else
      this.logger.info({ day: c.day, time: c.time }, 'nursery_report_enabled');
  }

  /** Bandejas que están en nursery ahora mismo. */
  async bandejas(tenantId: string, ahora: Date): Promise<BandejaReporte[]> {
    const filas = await this.ds.query<FilaBandeja[]>(
      `SELECT b.codigo, b.siembra_id, e.nombre AS establecimiento,
              p.nombre AS producto, v.nombre AS variedad,
              b.lote_semilla_id, ls.numero_lote AS lote_semilla, ls.batch,
              lu.numero_lote AS lote_sustrato,
              lv.numero_lote AS lote_vermiculita, lv.grado AS grado_vermiculita,
              s.fecha::text AS fecha_siembra,
              b.fecha_entrada_nursery AS entrada,
              b.carencia_hasta::text AS carencia_hasta,
              COALESCE(
                NULLIF(TRIM(CONCAT_WS(' ',
                  COALESCE(s.usuario_nombre_snapshot, u.nombre),
                  COALESCE(s.usuario_apellido_snapshot, u.apellido))), ''),
                s.usuario_email_snapshot, u.email) AS responsable,
              s.observaciones
         FROM bandejas b
         JOIN siembras s ON s.id = b.siembra_id
         LEFT JOIN establecimientos e ON e.id = b.establecimiento_id
         LEFT JOIN lotes ls ON ls.id = b.lote_semilla_id
         LEFT JOIN lotes lu ON lu.id = b.lote_sustrato_id
         LEFT JOIN lotes lv ON lv.id = b.lote_vermiculita_id
         LEFT JOIN productos p ON p.id = ls.producto_id
         LEFT JOIN variedades v ON v.id = ls.variedad_id
         LEFT JOIN users u ON u.id = s.usuario_id
        WHERE b.tenant_id = $1 AND b.estado = 'en_nursery' AND b.deleted_at IS NULL
        ORDER BY e.nombre, p.nombre, b.fecha_entrada_nursery, b.siembra_id,
                 ls.numero_lote, b.codigo`,
      [tenantId],
    );
    return filas.map(({ entrada, ...f }) => ({
      ...f,
      fecha_entrada: entrada && diaInvernadero(entrada),
      dias_en_nursery: entrada && calcularDiasDesdeTrasplante(entrada, ahora),
    }));
  }

  async descargar(): Promise<{ archivo: Buffer; nombre: string }> {
    const ahora = new Date();
    const filas = await this.bandejas(this.tenancy.requireTenantId(), ahora);
    return {
      archivo: await generarExcelNursery(filas),
      nombre: nombreArchivo(diaInvernadero(ahora)),
    };
  }

  listarEnvios(): Promise<ReporteEnvio[]> {
    return this.envios.find({
      where: { tenant_id: this.tenancy.requireTenantId() },
      order: { created_at: 'DESC' },
      take: 50,
    });
  }

  async enviarManual(): Promise<ReporteEnvio> {
    const c = this.config;
    const mal = problemasDeEnvio(c);
    if (mal.length)
      throw new AppError({
        code: ErrorCodes.REPORTE_MAIL_NO_CONFIGURADO,
        message: 'El envío de mails no está configurado',
        status: 409,
        details: { variables: mal },
      });
    // Los destinatarios son los reales: no mandarles datos de otro tenant.
    if (this.tenancy.requireTenantId() !== c.tenantId)
      throw new AppError({
        code: ErrorCodes.REPORTE_TENANT_NO_HABILITADO,
        message: 'Este tenant no tiene habilitado el envío del reporte',
        status: 409,
      });
    const ahora = new Date();
    const envio = await this.envios.save(
      this.envios.create({
        tenant_id: c.tenantId,
        origen: 'manual',
        periodo: diaInvernadero(ahora),
        estado: 'enviando',
        clave_envio: randomUUID(),
        destinatarios: c.to,
      }),
    );
    try {
      await this.enviar(envio, c, ahora);
    } catch (err: unknown) {
      throw new AppError({
        code: ErrorCodes.REPORTE_ENVIO_FALLIDO,
        message: 'No se pudo enviar el reporte',
        status: 502,
        details: { envio_id: envio.id, motivo: (err as Error).message },
      });
    }
    return this.envios.findOneByOrFail({ id: envio.id });
  }

  // Revisa seguido en vez de disparar una sola vez a la hora exacta: así un
  // reinicio o una falla del proveedor a esa hora no pierde el reporte.
  @Cron('*/10 * * * *')
  async tick(ahora = new Date()): Promise<void> {
    const c = this.config;
    if (!c.enabled || problemasDeProgramacion(c).length) return;
    const periodo = periodoVigente(ahora, c.day, c.time);
    if (!periodo) return;
    try {
      const envio = await this.reclamar(c, periodo);
      if (!envio) return;
      await this.enviar(envio, c, ahora);
      this.logger.info({ periodo, envio: envio.id }, 'nursery_report_sent');
    } catch (err: unknown) {
      this.logger.error({ err, periodo }, 'nursery_report_failed');
      captureException(err);
    }
  }

  /**
   * Toma el envío de la semana, o null si ya salió o lo tiene otra instancia.
   * Los fallidos se reintentan cada media hora; un 'enviando' de más de 15
   * minutos quedó colgado por un reinicio.
   */
  private async reclamar(
    c: NurseryReportConfig,
    periodo: string,
  ): Promise<ReporteEnvio | null> {
    const filas = await this.ds.query<Array<{ id: string }>>(
      `INSERT INTO reporte_envios AS r
         (tenant_id, origen, periodo, estado, clave_envio, destinatarios)
       VALUES ($1, 'programado', $2, 'enviando', $3, $4)
       ON CONFLICT (tenant_id, periodo) WHERE origen = 'programado'
       DO UPDATE SET estado = 'enviando', intentos = r.intentos + 1,
                     destinatarios = EXCLUDED.destinatarios, updated_at = now()
        WHERE (r.estado = 'fallido' AND r.updated_at < now() - interval '29 minutes')
           OR (r.estado = 'enviando' AND r.updated_at < now() - interval '15 minutes')
       RETURNING id`,
      [c.tenantId, periodo, randomUUID(), c.to],
    );
    return filas.length
      ? this.envios.findOneByOrFail({ id: filas[0].id })
      : null;
  }

  private async enviar(
    envio: ReporteEnvio,
    c: NurseryReportConfig,
    ahora: Date,
  ): Promise<void> {
    try {
      const filas = await this.bandejas(c.tenantId!, ahora);
      const dia = diaInvernadero(ahora);
      const archivo = await generarExcelNursery(filas);
      const proveedorId = await this.resend.enviar(
        c.apiKey!,
        envio.clave_envio,
        {
          from: c.from!,
          to: c.to,
          ...armarMail(dia, filas),
          attachments: [
            {
              filename: nombreArchivo(dia),
              content: archivo.toString('base64'),
            },
          ],
        },
      );
      await this.envios.update(envio.id, {
        estado: 'enviado',
        enviado_at: new Date(),
        bandejas: filas.length,
        proveedor_id: proveedorId,
        error: null,
      });
    } catch (err: unknown) {
      await this.envios.update(envio.id, {
        estado: 'fallido',
        error: (err as Error).message.slice(0, 1000),
        // Rechazo confirmado: el reintento es un pedido nuevo.
        ...(err instanceof MailError && err.rechazado
          ? { clave_envio: randomUUID() }
          : {}),
      });
      throw err;
    }
  }
}
