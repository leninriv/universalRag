import { SheetData, SimulationConfig } from '../models/broadcast.model';
import { MAX_RECIPIENTS } from './limits';

/** Envíos de prueba: nada sale por WhatsApp; el worker imita las respuestas con estas opciones. */
export const DEFAULT_SIMULATION: SimulationConfig = {
  sessions: 3,
  response_ms: 1000,
  unconfirmed_pct: 2,
  rejected_pct: 3,
  failed_pct: 5,
};

export const MAX_VIRTUAL_SESSIONS = 20;
export const MAX_RESPONSE_MS = 10_000;

/** Mismos rangos que valida `create_broadcast`. */
export function isSimulationValid(config: SimulationConfig): boolean {
  const percents = [config.unconfirmed_pct, config.rejected_pct, config.failed_pct];
  return (
    isIntegerBetween(config.sessions, 1, MAX_VIRTUAL_SESSIONS) &&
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
