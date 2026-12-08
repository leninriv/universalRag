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
}
