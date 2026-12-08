import { LiveResult, LiveSession } from '../models/broadcast.model';
import { canSend } from './api-status';
import { StatusView, messageStatusView } from './broadcast-status';

export type SessionState = 'available' | 'sending' | 'busy' | 'disconnected' | 'inactive';

/** Cómo animar lo último que pasó en una tarjeta. */
export type Arrival =
  /** Se envió entre dos consultas: se muestra "Enviando" un instante y luego su resultado real. */
  | 'replay'
  /** Ya se veía "Enviando": solo aparece el resultado. */
  | 'result';

export function sessionState(session: LiveSession): SessionState {
  if (session.current) {
    return 'sending';
  }
  // Una sesión virtual sobrante queda desactivada aunque sea de este envío.
  if (!session.participates || !session.enabled) {
    return 'inactive';
  }
  if (!canSend(session.status)) {
    return 'disconnected';
  }
  return session.busy_other ? 'busy' : 'available';
}

export function sessionStateView(session: LiveSession): { icon: string; label: string } {
  switch (sessionState(session)) {
    case 'sending':
      return { icon: 'sync', label: 'Enviando' };
    case 'busy':
      return { icon: 'hourglass_top', label: 'Ocupado en otro envío' };
    case 'disconnected':
      return { icon: 'link_off', label: 'Desconectada' };
    case 'inactive':
      return { icon: 'do_not_disturb_on', label: session.enabled ? 'No participa' : 'Desactivada' };
    default:
      return { icon: 'check_circle', label: 'Disponible' };
  }
}

/** Resultado de un intento: un mensaje que volvió a la cola falló y se reintentará. */
export function resultView(status: string): StatusView {
  return status === 'queued' ? { label: 'Falló, se reintenta', icon: 'replay', tone: 'warn' } : messageStatusView(status);
}

/** Cambia cuando la sesión termina un intento nuevo (incluido un reintento del mismo mensaje). */
export function resultKey(result: LiveResult): string {
  return `${result.id}-${result.attempts}`;
}

/** Sesiones que terminaron un intento desde la consulta anterior. En la primera consulta no se anima nada. */
export function arrivals(previous: LiveSession[] | undefined, next: LiveSession[]): Map<string, Arrival> {
  const before = new Map((previous ?? []).map((session) => [session.id, session]));
  const result = new Map<string, Arrival>();
  for (const session of next) {
    const old = before.get(session.id);
    const latest = session.recent[0];
    if (!old || !latest || (old.recent[0] && resultKey(old.recent[0]) === resultKey(latest))) {
      continue;
    }
    result.set(session.id, old.current?.id === latest.id ? 'result' : 'replay');
  }
  return result;
}
