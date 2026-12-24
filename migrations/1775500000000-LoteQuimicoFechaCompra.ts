import { MigrationInterface, QueryRunner } from 'typeorm';

// Nullable y sin backfill: la fecha de compra es un dato de QA, y deducirla de
// created_at en los lotes ya cargados la falsearía.
export class LoteQuimicoFechaCompra1775500000000 implements MigrationInterface {
  name = 'LoteQuimicoFechaCompra1775500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "lotes_quimicos" ADD "fecha_compra" date`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "lotes_quimicos" DROP COLUMN "fecha_compra"`,
    );
  }
}
