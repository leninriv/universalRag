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

/** Días sin comunicación tras los que OpenWA caduca una sesión. */
export const SESSION_EXPIRY_DAYS = 15;
/** Espera mínima entre dos keep-alive lanzados a mano (la misma que aplica el servidor). */
export const KEEPALIVE_COOLDOWN_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Días que le quedan a una sesión antes de que OpenWA la caduque (0 si ya pasó); `null` si no hay fecha válida. */
export function daysToExpiry(lastActivityAt: string | null | undefined, now: number = Date.now()): number | null {
  const last = lastActivityAt ? Date.parse(lastActivityAt) : NaN;
  if (Number.isNaN(last)) {
    return null;
  }
  return Math.max(0, SESSION_EXPIRY_DAYS - Math.floor((now - last) / DAY_MS));
}

/** Milisegundos que faltan para poder lanzar otro keep-alive a mano (0 = ya se puede). */
export function keepAliveCooldownMs(manualAt: string | null | undefined, now: number = Date.now()): number {
  const last = manualAt ? Date.parse(manualAt) : NaN;
  return Number.isNaN(last) ? 0 : Math.max(0, last + KEEPALIVE_COOLDOWN_MS - now);
}

/** Solo una API conectada puede enviar mensajes. */
export function canSend(status: string): boolean {
  return status === 'ready';
}
