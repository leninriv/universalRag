/** Estados de una sesión de OpenWA (`ready` = conectada) más los dos que agrega la app. */
export type WhatsappApiStatus =
  | 'created'
  | 'initializing'
  | 'qr_ready'
  | 'authenticating'
  | 'ready'
  | 'disconnected'
  /** WhatsApp pide algo al usuario (p. ej. una restricción de la cuenta). */
  | 'action_required'
  | 'failed'
  /** El servidor OpenWA no respondió en la última comprobación. */
  | 'unreachable'
  /** Aún no se ha comprobado. */
  | 'unknown';

/** API de WhatsApp: una sesión del servidor OpenWA (su URL y su API key son secrets del servidor). */
export interface WhatsappApi {
  id: string;
  name: string;
  session_id: string;
  enabled: boolean;
  status: WhatsappApiStatus;
  phone: string | null;
  status_checked_at: string | null;
  last_error: string | null;
  created_at: string;
  /** Última comunicación de la sesión (mensaje enviado, keep-alive o vinculación): reinicia la caducidad de OpenWA. */
  last_activity_at: string;
  /** Motivo del último keep-alive fallido (null si el último salió bien). */
  keepalive_last_error: string | null;
}

/** Ritmo y franja de envío por defecto (hora local de `timezone`). */
export interface WhatsappSettings {
  base_delay_ms: number;
  jitter_ms: number;
  window_start: string;
  window_end: string;
  timezone: string;
  /** Segundos que el worker dedica a enviar en cada minuto (5 a 30). */
  worker_budget_seconds: number;
  /** Keep-alive automático: las sesiones sin actividad se escriben entre sí para que OpenWA no las caduque. */
  keepalive_enabled: boolean;
  /** Días sin actividad tras los que una sesión envía su keep-alive (3 a 14). */
  keepalive_after_days: number;
  /** Último keep-alive lanzado a mano (el siguiente se permite 30 min después). */
  keepalive_manual_at: string | null;
}

/** Resultado de lanzar el keep-alive a mano. */
export interface KeepAliveResult {
  ok: boolean;
  sent?: number;
  failed?: number;
  /** Sesiones que no alcanzaron a enviar en esta invocación (el cron las termina). */
  pending?: number;
  skipped?: 'disabled' | 'outside_window' | 'broadcast_active' | 'not_enough_sessions';
}
