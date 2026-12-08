/** Hoja leída del archivo: cabeceras (primera fila) y filas como texto. */
export interface SheetData {
  headers: string[];
  /** Cada fila indexada por cabecera. */
  rows: Record<string, string>[];
}

/** Destinatario del envío: teléfono tal como viene en la celda + el resto de la fila (para variables y tabla). */
export interface Recipient {
  id: string;
  phone: string;
  data: Record<string, string>;
}

export interface RecipientList {
  recipients: Recipient[];
  /** Filas sin teléfono (omitidas). */
  emptyCount: number;
  /** Filas con un teléfono repetido (omitidas; gana la primera). */
  duplicateCount: number;
}

/** Mensaje ya personalizado para un destinatario. */
export interface OutgoingMessage {
  phone: string;
  text: string;
}

/** Estado de un envío (job) en el servidor. */
export type BroadcastStatus = 'running' | 'paused' | 'completed' | 'cancelled';

/** Estado de un mensaje dentro de un envío. */
export type MessageStatus = 'queued' | 'sending' | 'sent' | 'unconfirmed' | 'rejected' | 'failed' | 'cancelled';

/** Mensajes de un envío por estado. */
export type BroadcastCounts = Record<MessageStatus, number>;

/** Envío de prueba: el servidor no envía nada por WhatsApp e imita las respuestas. */
export interface SimulationConfig {
  /** Sesiones virtuales que reparten la cola. */
  sessions: number;
  /** Divide las esperas y la demora solo en la prueba: 1, 2, 5, 10 o 0 (máximo, sin esperas). */
  speed: number;
  /** Demora media de cada respuesta simulada (±30 %). */
  response_ms: number;
  /** Porcentajes por intento; el resto queda como enviado. */
  unconfirmed_pct: number;
  rejected_pct: number;
  failed_pct: number;
}

/** Cambios a una simulación en curso (RPC `update_simulation`). */
export type SimulationChanges = Partial<SimulationConfig> & { base_delay_ms?: number; jitter_ms?: number };

/** Un envío en el listado. */
export interface BroadcastJob {
  id: string;
  name: string;
  status: BroadcastStatus;
  total: number;
  base_delay_ms: number;
  jitter_ms: number;
  created_at: string;
  finished_at: string | null;
  /** `null` = envío real. */
  simulation: SimulationConfig | null;
  counts: BroadcastCounts;
}

/** Avance de una API dentro de un envío. */
export interface BroadcastApiProgress {
  id: string;
  name: string;
  /** Estado actual de la sesión en OpenWA (ver `WhatsappApiStatus`). */
  status: string;
  enabled: boolean;
  total: number;
  sent: number;
  rejected: number;
  failed: number;
}

/** Detalle de un envío: conteos, avance por API y franja horaria. */
export interface BroadcastJobDetail extends BroadcastJob {
  in_window: boolean;
  window_start: string;
  window_end: string;
  timezone: string;
  apis: BroadcastApiProgress[];
}

/** Intento terminado por un teléfono (`queued` = falló y se reintentará). */
export interface LiveResult {
  id: number;
  phone: string;
  status: MessageStatus;
  attempts: number;
  error: string | null;
}

/** Lo que hace un teléfono en un envío ahora mismo. */
export interface LiveSession {
  id: string;
  name: string;
  phone: string | null;
  status: string;
  enabled: boolean;
  participates: boolean;
  /** Mensaje de este envío que está enviando. */
  current: { id: number; phone: string } | null;
  /** Está enviando un mensaje de otro envío. */
  busy_other: boolean;
  /** Sus últimos intentos, el más reciente primero. */
  recent: LiveResult[];
  sent: number;
  errors: number;
}

/** Vista en vivo de un envío (RPC `get_broadcast_live`). */
export interface BroadcastLive {
  status: BroadcastStatus;
  created_at: string;
  finished_at: string | null;
  sessions: LiveSession[];
}

/** Fila del historial de mensajes de un envío. */
export interface BroadcastMessage {
  id: number;
  phone: string;
  text: string;
  status: MessageStatus;
  error: string | null;
  attempts: number;
  api_id: string | null;
  api_name: string | null;
  sent_at: string | null;
  updated_at: string;
}

export interface BroadcastMessagePage {
  total: number;
  messages: BroadcastMessage[];
}

/** Filtros del historial de mensajes. */
export interface BroadcastMessageFilter {
  status?: MessageStatus | null;
  apiId?: string | null;
  search?: string;
}

/** Acciones sobre un envío. */
export type BroadcastAction = 'pause' | 'resume' | 'cancel' | 'retry_failed';
