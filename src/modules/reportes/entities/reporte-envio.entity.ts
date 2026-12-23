import { Column, Entity } from 'typeorm';
import { BaseEntity } from 'src/common/database/base.entity';

export type ReporteOrigen = 'programado' | 'manual';
export type ReporteEstado = 'enviando' | 'enviado' | 'fallido';

@Entity('reporte_envios')
export class ReporteEnvio extends BaseEntity {
  @Column({ type: 'varchar', length: 20 })
  origen!: ReporteOrigen;

  /** Día (hora del invernadero) al que corresponde el envío. */
  @Column({ type: 'date' })
  periodo!: string;

  @Column({ type: 'varchar', length: 20 })
  estado!: ReporteEstado;

  @Column({ type: 'int', default: 1 })
  intentos!: number;

  /** Clave de idempotencia que se manda al proveedor de mail. */
  @Column({ type: 'uuid' })
  clave_envio!: string;

  @Column({ type: 'text', array: true })
  destinatarios!: string[];

  @Column({ type: 'int', nullable: true })
  bandejas!: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  proveedor_id!: string | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  enviado_at!: Date | null;
}
