import { SheetData, SimulationConfig } from '../models/broadcast.model';
import { MAX_RECIPIENTS } from './limits';

/** Envíos de prueba: nada sale por WhatsApp; el worker imita las respuestas con estas opciones. */
export const DEFAULT_SIMULATION: SimulationConfig = {
  sessions: 3,
  speed: 1,
  response_ms: 1000,
  unconfirmed_pct: 2,
  rejected_pct: 3,
  failed_pct: 5,
};

export const MAX_VIRTUAL_SESSIONS = 50;
export const MAX_RESPONSE_MS = 10_000;
/** Segundos por minuto que trabajan las sesiones virtuales (`broadcast-worker`). */
export const SIMULATION_WORKER_SECONDS = 55;

export const SPEEDS = [
  { value: 1, label: 'x1' },
  { value: 2, label: 'x2' },
  { value: 5, label: 'x5' },
  { value: 10, label: 'x10' },
  { value: 0, label: 'Máximo' },
];

/** Segundos que dura en la prueba algo que en producción dura `seconds` (velocidad 0 = nada). */
export function accelerate(seconds: number, speed: number): number {
  return speed === 0 ? 0 : seconds / speed;
}

/** Mismos rangos que valida `create_broadcast`. */
export function isSimulationValid(config: SimulationConfig): boolean {
  const percents = [config.unconfirmed_pct, config.rejected_pct, config.failed_pct];
  return (
    isIntegerBetween(config.sessions, 1, MAX_VIRTUAL_SESSIONS) &&
    SPEEDS.some((speed) => speed.value === config.speed) &&
    isIntegerBetween(config.response_ms, 0, MAX_RESPONSE_MS) &&
    percents.every((percent) => typeof percent === 'number' && percent >= 0) &&
    percents.reduce((sum, percent) => sum + percent, 0) <= 100
  );
}

export function isTestCountValid(count: number): boolean {
  return isIntegerBetween(count, 1, MAX_RECIPIENTS);
}

/** Destinatarios inventados (teléfonos únicos) con la misma forma que una hoja leída de un archivo. */
export function buildTestSheet(count: number): SheetData {
  return {
    headers: ['Nombre', 'Telefono'],
    rows: Array.from({ length: count }, (_, index) => ({
      Nombre: `Prueba ${index + 1}`,
      Telefono: `09${String(index).padStart(8, '0')}`,
    })),
  };
}

function isIntegerBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}
