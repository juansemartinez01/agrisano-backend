# Handoff frontend — días desde el trasplante en mesas

**Estado**: implementado en la rama `028-dias-desde-trasplante`. Pendiente de desplegar.
**Tipo de cambio**: **aditivo**. Un campo nuevo en las respuestas de mesa; nada se quita ni cambia.
**Orden de despliegue**: backend primero. El front actual sigue funcionando sin cambios.

Referencia general del módulo: [mesas-frontend.md](mesas-frontend.md).

## Qué cambia

Toda respuesta que devuelve una mesa trae:

```ts
dias_desde_trasplante: number | null;
```

| Endpoint | |
|---|---|
| `GET /mesas` | en cada item |
| `GET /tuneles/:tunel_id/mesas` | en cada item |
| `GET /mesas/:id` y `GET /mesas/qr/:codigoQr` | |
| `POST /mesas`, `PATCH /mesas/:id` | |
| `POST /mesas/:id/dar-de-baja`, `POST /mesas/:id/reactivar` | siempre `null` |

## Cómo se cuenta

- Días de calendario, no períodos de 24 horas. El día del trasplante es `0`; al día siguiente es `1`, sin importar la hora.
- El día cambia a la medianoche de Sydney (`Australia/Sydney`, con horario de verano).
- No recalcularlo en el front a partir de `fecha_ultimo_trasplante`: daría distinto según la zona horaria del dispositivo.

## Cuándo es `null`

- Mesa cosechada, de baja, sin posición o nunca trasplantada. `fecha_ultimo_trasplante` puede seguir teniendo valor en esos casos.
- Mesa cuyo último trasplante es el de la carga inicial (INIT): esa fecha es la del día de la carga, no la real. Empieza a contar con su próximo trasplante.

Mostrar `null` como "—" o "Sin dato", nunca como `0`: `0` significa "trasplantada hoy".

## Límites

- Es de solo lectura: enviarlo en `POST` o `PATCH` responde `400`.
- No se puede ordenar ni filtrar por este campo.
- Una pantalla abierta de un día para el otro muestra el valor viejo hasta volver a pedir los datos.
