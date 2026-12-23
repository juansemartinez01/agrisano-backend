import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from 'src/modules/audit/audit.module';
import { TenancyModule } from 'src/modules/tenancy/tenancy.module';
import { ReporteEnvio } from './entities/reporte-envio.entity';
import { NurseryReportService } from './nursery-report.service';
import { ReportesController } from './reportes.controller';
import { ResendClient } from './resend.client';

// ScheduleModule.forRoot() ya lo registra AuditModule.
@Module({
  imports: [
    TypeOrmModule.forFeature([ReporteEnvio]),
    TenancyModule,
    AuditModule,
  ],
  providers: [NurseryReportService, ResendClient],
  controllers: [ReportesController],
})
export class ReportesModule {}
