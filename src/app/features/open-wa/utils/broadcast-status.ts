import { BroadcastStatus, MessageStatus } from '../models/broadcast.model';

export interface StatusView {
  label: string;
  /** Símbolo de Material Symbols. */
  icon: string;
  tone: 'ok' | 'warn' | 'error' | 'neutral';
}

/** Marca de los envíos de prueba. */
export const SIMULATION_VIEW: StatusView = { label: 'Simulación', icon: 'science', tone: 'neutral' };

const JOB_VIEWS: Record<BroadcastStatus, StatusView> = {
  running: { label: 'En curso', icon: 'sync', tone: 'warn' },
  paused: { label: 'En pausa', icon: 'pause_circle', tone: 'warn' },
  completed: { label: 'Completado', icon: 'check_circle', tone: 'ok' },
  cancelled: { label: 'Cancelado', icon: 'cancel', tone: 'neutral' },
};

const MESSAGE_VIEWS: Record<MessageStatus, StatusView> = {
  queued: { label: 'En cola', icon: 'schedule', tone: 'neutral' },
  sending: { label: 'Enviando', icon: 'sync', tone: 'warn' },
  sent: { label: 'Enviado', icon: 'check_circle', tone: 'ok' },
  unconfirmed: { label: 'Sin confirmar', icon: 'help', tone: 'warn' },
  rejected: { label: 'Rechazado', icon: 'block', tone: 'error' },
  failed: { label: 'Fallido', icon: 'error', tone: 'error' },
  cancelled: { label: 'Cancelado', icon: 'cancel', tone: 'neutral' },
};

/** Orden en que se listan los estados de mensaje (contadores y filtro). */
export const MESSAGE_STATUSES: MessageStatus[] = ['queued', 'sending', 'sent', 'unconfirmed', 'rejected', 'failed', 'cancelled'];

export function jobStatusView(status: string): StatusView {
  return JOB_VIEWS[status as BroadcastStatus] ?? JOB_VIEWS.running;
}

export function messageStatusView(status: string): StatusView {
  return MESSAGE_VIEWS[status as MessageStatus] ?? MESSAGE_VIEWS.queued;
}

/** Mensajes que ya no están pendientes (enviados, rechazados, fallidos o cancelados), de 0 a 100 sobre el total. */
export function progressPercent(counts: Partial<Record<MessageStatus, number>>, total: number): number {
  if (total <= 0) {
    return 0;
  }
  const pending = (counts.queued ?? 0) + (counts.sending ?? 0);
  return Math.round(((total - pending) / total) * 100);
}

/** Un envío en curso o en pausa sigue cambiando: conviene refrescarlo. */
export function isActiveStatus(status: string): boolean {
  return status === 'running' || status === 'paused';
}
