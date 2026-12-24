import { ValidateBy, ValidationOptions, buildMessage } from 'class-validator';
import { diaInvernadero } from 'src/modules/mesas/utils/dias-desde-trasplante.util';

/** 'YYYY-MM-DD' real y no posterior a hoy en el invernadero. */
export function esFechaNoFutura(value: unknown, ahora = new Date()): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const d = new Date(`${value}T00:00:00Z`);
  // El ida y vuelta descarta días inexistentes (2026-02-30).
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value)
    return false;
  return value >= '1900-01-01' && value <= diaInvernadero(ahora);
}

export function IsFechaNoFutura(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isFechaNoFutura',
      validator: {
        validate: (value: unknown): boolean => esFechaNoFutura(value),
        defaultMessage: buildMessage(
          (eachPrefix) =>
            `${eachPrefix}$property must be a valid YYYY-MM-DD date and not in the future`,
          validationOptions,
        ),
      },
    },
    validationOptions,
  );
}
