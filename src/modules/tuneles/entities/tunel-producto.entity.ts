import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/**
 * Producto permitido en un túnel. Sin filas para un túnel = acepta cualquiera.
 * Es solo configuración: la usa el front para filtrar bandejas, el trasplante
 * no la valida.
 */
@Entity('tunel_productos')
export class TunelProducto {
  @PrimaryColumn({ type: 'uuid' })
  tunel_id!: string;

  @Index('IDX_tunel_productos_producto')
  @PrimaryColumn({ type: 'uuid' })
  producto_id!: string;

  @Column({ type: 'uuid', nullable: true })
  tenant_id!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
