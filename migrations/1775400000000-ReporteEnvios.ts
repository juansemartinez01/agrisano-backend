import { MigrationInterface, QueryRunner } from 'typeorm';

// Registro de envíos del reporte de nursery. El índice único parcial es lo que
// garantiza un solo envío programado por semana aunque haya varias instancias.
export class ReporteEnvios1775400000000 implements MigrationInterface {
  name = 'ReporteEnvios1775400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "reporte_envios" (
         "id" uuid NOT NULL DEFAULT gen_random_uuid(),
         "tenant_id" uuid,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "deleted_at" TIMESTAMP WITH TIME ZONE,
         "origen" varchar(20) NOT NULL,
         "periodo" date NOT NULL,
         "estado" varchar(20) NOT NULL,
         "intentos" integer NOT NULL DEFAULT 1,
         "clave_envio" uuid NOT NULL,
         "destinatarios" text[] NOT NULL,
         "bandejas" integer,
         "proveedor_id" varchar(100),
         "error" text,
         "enviado_at" TIMESTAMP WITH TIME ZONE,
         CONSTRAINT "PK_reporte_envios" PRIMARY KEY ("id"),
         CONSTRAINT "CHK_reporte_envios_origen" CHECK ("origen" IN ('programado', 'manual')),
         CONSTRAINT "CHK_reporte_envios_estado" CHECK ("estado" IN ('enviando', 'enviado', 'fallido'))
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_reporte_envios_tenant" ON "reporte_envios" ("tenant_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_reporte_envios_programado" ON "reporte_envios" ("tenant_id", "periodo") WHERE "origen" = 'programado'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "reporte_envios"`);
  }
}
