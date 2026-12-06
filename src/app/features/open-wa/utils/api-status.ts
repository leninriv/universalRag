import { WhatsappApiStatus } from '../models/whatsapp-api.model';

export interface ApiStatusView {
  label: string;
  /** Símbolo de Material Symbols. */
  icon: string;
  /** `ok` = conectada (se muestra en verde); `warn` (en proceso) y `error` no pueden enviar (en rojo). */
  tone: 'ok' | 'warn' | 'error';
}

const STATUS_VIEWS: Record<WhatsappApiStatus, ApiStatusView> = {
  ready: { label: 'Conectada', icon: 'check_circle', tone: 'ok' },
  initializing: { label: 'Iniciando', icon: 'sync', tone: 'warn' },
  authenticating: { label: 'Autenticando', icon: 'sync', tone: 'warn' },
  qr_ready: { label: 'Escanear QR', icon: 'qr_code_2', tone: 'warn' },
  created: { label: 'Detenida', icon: 'pause_circle', tone: 'warn' },
  unknown: { label: 'Sin verificar', icon: 'help', tone: 'warn' },
  action_required: { label: 'Requiere acción', icon: 'warning', tone: 'warn' },
  disconnected: { label: 'Desconectada', icon: 'link_off', tone: 'error' },
  failed: { label: 'Con error', icon: 'error', tone: 'error' },
  unreachable: { label: 'Sin respuesta', icon: 'cloud_off', tone: 'error' },
};

/** Etiqueta, ícono y tono con que se muestra el estado de una API. */
export function apiStatusView(status: string): ApiStatusView {
  return STATUS_VIEWS[status as WhatsappApiStatus] ?? STATUS_VIEWS.unknown;
}

/** Solo una API conectada puede enviar mensajes. */
export function canSend(status: string): boolean {
  return status === 'ready';
}
