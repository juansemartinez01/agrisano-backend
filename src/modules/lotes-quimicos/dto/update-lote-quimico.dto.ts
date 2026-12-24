import {
  IsOptional,
  IsString,
  IsNotEmpty,
  MaxLength,
  IsUUID,
  IsDateString,
  ValidateIf,
} from 'class-validator';
import { IsFechaNoFutura } from 'src/common/validators/fecha-no-futura.validator';

export class UpdateLoteQuimicoDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  numero_lote?: string;

  @IsOptional()
  @IsUUID()
  proveedor_id?: string;

  @IsOptional()
  @IsDateString()
  dom?: string;

  @IsOptional()
  @IsDateString()
  fecha_vencimiento?: string;

  // No @IsOptional: dejaría pasar null y borraría la fecha.
  @ValidateIf((_, v) => v !== undefined)
  @IsFechaNoFutura()
  fecha_compra?: string;
}
