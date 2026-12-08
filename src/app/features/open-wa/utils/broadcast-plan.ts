/** Respuesta típica de OpenWA y trabajo por minuto del worker cuando no se indican. */
const ASSUMED_RESPONSE_SECONDS = 1;
export const DEFAULT_WORKER_SECONDS = 20;

/**
 * Segundos que tardará un envío. Cada API manda un mensaje cada `base + aleatorio(0..jitter) + respuesta` s, pero
 * el worker solo trabaja `workerSeconds` de cada minuto: en ese rato caben `ceil(workerSeconds / ciclo)` mensajes y
 * el resto del minuto no sale nada. Todas las APIs trabajan en paralelo. No cuenta las horas fuera de la franja.
 */
export function estimateSeconds(
  messages: number,
  apis: number,
  baseSeconds: number,
  jitterSeconds: number,
  responseSeconds = ASSUMED_RESPONSE_SECONDS,
  workerSeconds = DEFAULT_WORKER_SECONDS,
): number {
  const cycle = baseSeconds + jitterSeconds / 2 + responseSeconds;
  if (messages <= 0 || apis <= 0 || cycle <= 0) {
    return 0;
  }
  // La primera de cada API sale sin espera.
  const waits = Math.ceil(messages / apis) - 1;
  if (cycle >= 60) {
    return waits * Math.ceil(cycle / 60) * 60;
  }
  const perMinute = Math.ceil(workerSeconds / cycle);
  // Si esos mensajes ocupan todo el minuto, el envío es continuo.
  return perMinute * cycle >= 60 ? waits * cycle : Math.floor(waits / perMinute) * 60 + (waits % perMinute) * cycle;
}

/** Días que ocupa un envío de `seconds` si solo se envía en la franja diaria `HH:MM` (iguales = todo el día). */
export function windowDays(seconds: number, windowStart: string, windowEnd: string): number {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const open = (minutes(windowEnd) - minutes(windowStart) + 1440) % 1440 || 1440;
  return Math.max(1, Math.ceil(seconds / (open * 60)));
}

/**
 * Ritmo real de un envío: segundos desde que se creó (hasta que terminó, o hasta `now`) y mensajes ya
 * procesados por minuto. Incluye las pausas y las esperas entre invocaciones del worker.
 */
export function throughput(
  processed: number,
  createdAt: string,
  finishedAt: string | null,
  now = Date.now(),
): { seconds: number; perMinute: number } {
  const seconds = Math.max(0, ((finishedAt ? Date.parse(finishedAt) : now) - Date.parse(createdAt)) / 1000);
  return { seconds, perMinute: seconds > 0 ? (processed * 60) / seconds : 0 };
}

/** "45 s", "12 min", "1 h 05 min". */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.round(totalSeconds);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, '0')} min` : `${hours} h`;
}
