import { ZONA_HORARIA_INVERNADERO } from 'src/modules/mesas/utils/dias-desde-trasplante.util';

const DIAS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];
const MS_POR_DIA = 24 * 60 * 60 * 1000;

export interface NurseryReportConfig {
  enabled: boolean;
  day: string;
  time: string;
  to: string[];
  from: string | null;
  apiKey: string | null;
  tenantId: string | null;
}

/** Variables que faltan o están mal para poder mandar el mail. */
export function problemasDeEnvio(cfg: NurseryReportConfig): string[] {
  const mal: string[] = [];
  if (!cfg.apiKey) mal.push('RESEND_API_KEY');
  if (!cfg.from) mal.push('NURSERY_REPORT_FROM');
  if (
    !cfg.to.length ||
    cfg.to.length > 50 ||
    cfg.to.some((m) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(m))
  )
    mal.push('NURSERY_REPORT_TO');
  if (!cfg.tenantId) mal.push('NURSERY_REPORT_TENANT_ID');
  return mal;
}

/** Ídem, para la programación semanal. */
export function problemasDeProgramacion(cfg: NurseryReportConfig): string[] {
  const mal = problemasDeEnvio(cfg);
  if (!DIAS.includes(cfg.day)) mal.push('NURSERY_REPORT_DAY');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cfg.time))
    mal.push('NURSERY_REPORT_TIME');
  return mal;
}

const formatoLocal = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA_INVERNADERO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Día ('YYYY-MM-DD') del envío semanal que corresponde a `ahora`, o null.
 *
 * Vale desde la hora configurada hasta 24 horas después: esa ventana es la que
 * permite recuperar un envío si el servidor estaba caído o el proveedor falló.
 * Compara hora de pared del invernadero, así que no se corre con el cambio de
 * horario.
 */
export function periodoVigente(
  ahora: Date,
  day: string,
  time: string,
): string | null {
  const p = Object.fromEntries(
    formatoLocal.formatToParts(ahora).map((x) => [x.type, x.value]),
  );
  const yaEsHora = `${p.hour}:${p.minute}` >= time;
  const hoy = Date.parse(`${p.year}-${p.month}-${p.day}T00:00:00Z`);
  const candidato = new Date(yaEsHora ? hoy : hoy - MS_POR_DIA);
  return DIAS[candidato.getUTCDay()] === day
    ? candidato.toISOString().slice(0, 10)
    : null;
}
