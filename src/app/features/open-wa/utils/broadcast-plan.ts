/**
 * Segundos que tardará un envío: cada API manda un mensaje cada `base + aleatorio(0..jitter)` s (media
 * `base + jitter / 2`) y todas trabajan en paralelo, así que se reparten los mensajes entre ellas.
 * No cuenta las horas fuera de la franja de envío.
 */
export function estimateSeconds(messages: number, apis: number, baseSeconds: number, jitterSeconds: number): number {
  if (messages <= 0 || apis <= 0) {
    return 0;
  }
  const average = baseSeconds + jitterSeconds / 2;
  // La primera de cada API sale sin espera.
  return Math.max(0, Math.ceil(messages / apis) - 1) * average;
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
