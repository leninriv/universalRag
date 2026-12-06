/** Estados de una sesión de OpenWA (`ready` = conectada) más los dos que agrega la app. */
export type WhatsappApiStatus =
  | 'created'
  | 'initializing'
  | 'qr_ready'
  | 'authenticating'
  | 'ready'
  | 'disconnected'
  | 'failed'
  /** El servidor OpenWA no respondió en la última comprobación. */
  | 'unreachable'
  /** Aún no se ha comprobado. */
  | 'unknown';

/** API de WhatsApp registrada (una sesión de OpenWA). La API key nunca llega al navegador. */
export interface WhatsappApi {
  id: string;
  name: string;
  base_url: string;
  session_id: string;
  enabled: boolean;
  status: WhatsappApiStatus;
  phone: string | null;
  status_checked_at: string | null;
  last_error: string | null;
  created_at: string;
}

/** Datos del formulario de alta/edición. En edición, `api_key` vacía = no cambiar. */
export interface WhatsappApiInput {
  name: string;
  base_url: string;
  session_id: string;
  api_key: string;
}

/** Ritmo y franja de envío por defecto (hora local de `timezone`). */
export interface WhatsappSettings {
  base_delay_ms: number;
  jitter_ms: number;
  window_start: string;
  window_end: string;
  timezone: string;
}
