import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "Opcional" en estos campos es "puede no venir". @IsOptional() además dejaría
 * pasar null, que sólo tiene sentido en los que se pueden vaciar.
 */
const SiViene = (campo: keyof UpdateSiembraDto) =>
  ValidateIf((dto: UpdateSiembraDto) => dto[campo] !== undefined);

/** Edición parcial de un bache: lo que no viene no se toca. */
export class UpdateSiembraDto {
  @SiViene('fecha')
  @Matches(DIA, {
    message: 'fecha debe tener formato YYYY-MM-DD (solo día, sin hora)',
  })
  fecha?: string;

  @SiViene('fecha_entrada_nursery')
  @Matches(DIA, {
    message:
      'fecha_entrada_nursery debe tener formato YYYY-MM-DD (solo día, sin hora)',
  })
  fecha_entrada_nursery?: string;

  @SiViene('lote_semilla_id')
  @IsUUID()
  lote_semilla_id?: string;

  @SiViene('lote_sustrato_id')
  @IsUUID()
  lote_sustrato_id?: string;

  // null = el bache no llevó vermiculita
  @IsOptional()
  @IsUUID()
  lote_vermiculita_id?: string | null;

  // Bandejas que quedan sin trasplantar ni descartar, no el total sembrado.
  // Para llegar a 0 está DELETE. El máximo sólo ataja errores de tipeo.
  @SiViene('cantidad')
  @IsInt()
  @Min(1)
  @Max(5000)
  cantidad?: number;

  // null = vaciar
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observaciones?: string | null;
}
