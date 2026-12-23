import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsUUID,
  IsString,
  IsIn,
  IsEnum,
} from 'class-validator';
import { PageQueryDto } from 'src/common/query/page-query.dto';
import { BandejaEstado } from '../entities/bandeja.entity';

export class QueryBandejasDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  establecimiento_id?: string;

  @IsOptional()
  @IsUUID()
  siembra_id?: string;

  @IsOptional()
  @IsUUID()
  lote_semilla_id?: string;

  @IsOptional()
  @IsUUID()
  lote_vermiculita_id?: string;

  // Es la via para llegar a una bandeja desde su ubicacion fisica: el operario
  // ve la mesa, no el id de la bandeja.
  @IsOptional()
  @IsUUID()
  mesa_id?: string;

  // Producto del lote de semilla. Separados por coma (`a,b`) o repetidos.
  // Vacio es 400 y no "sin filtro": un tunel sin productos no manda el param.
  @IsOptional()
  @Transform(({ obj }: { obj: { producto_ids?: unknown } }) =>
    typeof obj.producto_ids === 'string'
      ? obj.producto_ids.split(',').map((id) => id.trim())
      : obj.producto_ids,
  )
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  producto_ids?: string[];

  @IsOptional()
  @IsEnum(BandejaEstado)
  estado?: BandejaEstado;

  @IsOptional()
  @IsString()
  sortBy?: string;

  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC';
}
