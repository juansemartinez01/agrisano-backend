import { MigrationInterface, QueryRunner } from 'typeorm';

// Productos permitidos por túnel. Sin filas = el túnel acepta cualquier
// producto, así que los túneles existentes siguen igual sin backfill.
export class TunelProductos1775300000000 implements MigrationInterface {
  name = 'TunelProductos1775300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tunel_productos" (
         "tunel_id" uuid NOT NULL,
         "producto_id" uuid NOT NULL,
         "tenant_id" uuid,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_tunel_productos" PRIMARY KEY ("tunel_id", "producto_id"),
         CONSTRAINT "FK_tunel_productos_tunel" FOREIGN KEY ("tunel_id") REFERENCES "tuneles"("id") ON DELETE CASCADE,
         CONSTRAINT "FK_tunel_productos_producto" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE RESTRICT
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_tunel_productos_producto" ON "tunel_productos" ("producto_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "tunel_productos"`);
  }
}
