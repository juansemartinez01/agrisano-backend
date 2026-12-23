import { MesaEstado } from '../entities/mesa.entity';
import {
  calcularDiasDesdeTrasplante,
  tieneTrasplanteVigente,
} from './dias-desde-trasplante.util';

const dias = (desde: string, hasta: string) =>
  calcularDiasDesdeTrasplante(new Date(desde), new Date(hasta));

describe('calcularDiasDesdeTrasplante', () => {
  it('el día del trasplante es 0', () => {
    expect(dias('2026-12-20T08:00:00+11:00', '2026-12-20T23:59:59+11:00')).toBe(
      0,
    );
  });

  it('cuenta días de calendario, no períodos de 24 horas', () => {
    expect(dias('2026-12-20T17:00:00+11:00', '2026-12-21T07:00:00+11:00')).toBe(
      1,
    );
  });

  it('cambia a la medianoche de Sydney, no a la de UTC', () => {
    // 10:30 -> 11:30 en Sydney cruza la medianoche UTC: sigue siendo el mismo día.
    expect(dias('2026-12-20T23:30:00Z', '2026-12-21T00:30:00Z')).toBe(0);
    // 23:30 -> 00:30 en Sydney cae en un mismo día UTC, pero ya es otro día.
    expect(dias('2026-12-20T12:30:00Z', '2026-12-20T13:30:00Z')).toBe(1);
  });

  it('el cambio de horario no corre la cuenta', () => {
    // Empieza el 2026-10-04 (día de 23 h) y termina el 2026-04-05 (25 h).
    expect(dias('2026-10-03T00:30:00+10:00', '2026-10-05T00:30:00+11:00')).toBe(
      2,
    );
    expect(dias('2026-04-04T23:30:00+11:00', '2026-04-06T00:10:00+10:00')).toBe(
      2,
    );
  });

  it('cruza fin de año', () => {
    expect(dias('2026-12-31T12:00:00+11:00', '2027-01-30T12:00:00+11:00')).toBe(
      30,
    );
  });

  it('nunca es negativo si el reloj de la base va adelantado', () => {
    expect(dias('2026-12-21T00:00:01+11:00', '2026-12-20T23:59:59+11:00')).toBe(
      0,
    );
  });
});

describe('tieneTrasplanteVigente', () => {
  const mesa = {
    estado: MesaEstado.ACTIVA,
    posicion_actual: 1,
    fecha_ultimo_trasplante: new Date(),
  };

  it('activa, con posición y fecha', () => {
    expect(tieneTrasplanteVigente(mesa)).toBe(true);
  });

  it.each([
    ['cosechada', { estado: MesaEstado.EN_COSECHA, posicion_actual: null }],
    ['de baja', { estado: MesaEstado.BAJA, posicion_actual: null }],
    ['reactivada sin posición', { posicion_actual: null }],
    ['nunca trasplantada', { fecha_ultimo_trasplante: null }],
  ])('no: %s', (_caso, cambios) => {
    expect(tieneTrasplanteVigente({ ...mesa, ...cambios })).toBe(false);
  });
});
