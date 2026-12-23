import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  MaxLength,
  IsInt,
  Min,
  IsUUID,
  IsArray,
  ArrayMaxSize,
  ValidateIf,
} from 'class-validator';

export class UpdateTunelDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombre?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  capacidad_maxima?: number;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  // Productos permitidos: lista completa. [] = cualquier producto.
  // ValidateIf y no IsOptional: null no es un valor valido.
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  producto_ids?: string[];
}
