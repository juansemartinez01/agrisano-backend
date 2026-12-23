import {
  IsUUID,
  IsString,
  IsNotEmpty,
  MaxLength,
  IsInt,
  Min,
  IsArray,
  ArrayMaxSize,
  ValidateIf,
} from 'class-validator';

export class CreateTunelDto {
  @IsUUID()
  establecimiento_id!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombre!: string;

  @IsInt()
  @Min(1)
  capacidad_maxima!: number;

  // Productos permitidos: lista completa. [] = cualquier producto.
  // ValidateIf y no IsOptional: null no es un valor valido.
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  producto_ids?: string[];
}
