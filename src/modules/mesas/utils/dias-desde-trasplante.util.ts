import { Mesa, MesaEstado } from '../entities/mesa.entity';

/**
 * Zona horaria del invernadero: define a qué hora "cambia el día" para el
 * contador. El resto del sistema trabaja en UTC, pero en UTC el número saltaría
 * a media mañana de Sydney.
 */
export const ZONA_HORARIA_INVERNADERO = 'Australia/Sydney';

/**
 * Comienzo de la observación que scripts/seed-init-trasplante.js deja en cada
 * trasplante de la carga inicial. La fecha de esos trasplantes es la del día en
 * que corrió el script, no la real.
 */
export const OBSERVACION_CARGA_INICIAL = 'INIT - carga de arranque';

const MS_POR_DIA = 24 * 60 * 60 * 1000;

// en-CA formatea como YYYY-MM-DD.
const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA_INVERNADERO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Día de calendario ('YYYY-MM-DD') de un instante, en hora del invernadero. */
export function diaInvernadero(instante: Date): string {
  return formatoDia.format(instante);
}

type MesaContable = Pick<
  Mesa,
  'estado' | 'posicion_actual' | 'fecha_ultimo_trasplante'
>;

/**
 * Sólo se cuenta mientras la mesa está en producción: la cosecha y la baja no
 * borran fecha_ultimo_trasplante, así que la fecha sola no alcanza.
 */
export function tieneTrasplanteVigente(mesa: MesaContable): boolean {
  return (
    mesa.estado === MesaEstado.ACTIVA &&
    mesa.posicion_actual != null &&
    mesa.fecha_ultimo_trasplante != null
  );
}

/**
 * Días de calendario (hora del invernadero) entre el trasplante y `ahora`.
 * El día del trasplante es 0.
 *
 * Se restan los días ya convertidos a fecha, no los instantes: así los días de
 * 23 o 25 horas del cambio de horario no corren la cuenta.
 */
export function calcularDiasDesdeTrasplante(
  fechaTrasplante: Date,
  ahora: Date,
): number {
  const dia = (d: Date) => Date.parse(diaInvernadero(d));
  return Math.max(0, (dia(ahora) - dia(fechaTrasplante)) / MS_POR_DIA);
}
