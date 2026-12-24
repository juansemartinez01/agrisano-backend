import { esFechaNoFutura } from './fecha-no-futura.validator';

describe('esFechaNoFutura', () => {
  // 24/12/2026 01:00 en Sydney; en UTC todavía es 23/12.
  const ahora = new Date('2026-12-23T14:00:00Z');

  it.each(['2026-12-24', '2026-12-01', '2024-02-29'])('acepta %s', (v) => {
    expect(esFechaNoFutura(v, ahora)).toBe(true);
  });

  it.each([
    '2026-12-25',
    '2026-02-30',
    '2026-13-01',
    '0026-12-01',
    '2026-12-01T10:00:00Z',
    '01/12/2026',
    '',
    null,
    20261201,
  ])('rechaza %p', (v) => {
    expect(esFechaNoFutura(v, ahora)).toBe(false);
  });
});
