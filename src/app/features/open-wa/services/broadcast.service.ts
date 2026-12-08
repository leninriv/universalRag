import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, expand, map, reduce, takeWhile } from 'rxjs';

import { API_CONFIG } from '../../../core/config/api.config';
import {
  BroadcastAction,
  BroadcastJob,
  BroadcastJobDetail,
  BroadcastLive,
  BroadcastMessage,
  BroadcastMessageFilter,
  BroadcastMessagePage,
  BroadcastStatus,
  OutgoingMessage,
  SimulationChanges,
  SimulationConfig,
} from '../models/broadcast.model';

const RPC = `${API_CONFIG.baseUrl}/api/database/rpc`;
const EXPORT_PAGE_SIZE = 1000;

/** Opciones al crear un envío; sin ellas se usan los valores por defecto del servidor. */
export interface CreateBroadcastOptions {
  baseDelayMs?: number;
  jitterMs?: number;
  /** APIs que participan; vacío = todas las habilitadas. */
  apiIds?: string[];
  /** Envío de prueba: no sale nada por WhatsApp. */
  simulation?: SimulationConfig;
}

/**
 * Envíos masivos de WhatsApp. El envío lo hace el servidor (cola + worker): el navegador solo crea el
 * envío y consulta el progreso, así que se puede cerrar la página sin perderlo. RPC `create_broadcast`,
 * `list_broadcast_jobs`, `get_broadcast_job`, `list_broadcast_messages`, `set_broadcast_status` y
 * `delete_broadcast`, `get_broadcast_live` y `update_simulation`.
 */
@Injectable({ providedIn: 'root' })
export class BroadcastService {
  private readonly http = inject(HttpClient);

  /** Crea el envío con los mensajes ya personalizados y devuelve su id. */
  create(name: string, messages: OutgoingMessage[], options: CreateBroadcastOptions = {}): Observable<string> {
    return this.http.post<string>(`${RPC}/create_broadcast`, {
      p_name: name,
      p_messages: messages,
      p_base_delay_ms: options.baseDelayMs ?? null,
      p_jitter_ms: options.jitterMs ?? null,
      p_api_ids: options.apiIds ?? [],
      ...(options.simulation ? { p_simulation: options.simulation } : {}),
    });
  }

  list(limit = 50, offset = 0): Observable<BroadcastJob[]> {
    return this.http.post<BroadcastJob[]>(`${RPC}/list_broadcast_jobs`, { p_limit: limit, p_offset: offset });
  }

  get(jobId: string): Observable<BroadcastJobDetail> {
    return this.http.post<BroadcastJobDetail>(`${RPC}/get_broadcast_job`, { p_job_id: jobId });
  }

  /** Qué hace cada teléfono ahora y sus últimos resultados (consulta ligera para refrescar seguido). */
  live(jobId: string): Observable<BroadcastLive> {
    return this.http.post<BroadcastLive>(`${RPC}/get_broadcast_live`, { p_job_id: jobId });
  }

  messages(
    jobId: string,
    filter: BroadcastMessageFilter = {},
    limit = 25,
    offset = 0,
  ): Observable<BroadcastMessagePage> {
    return this.http.post<BroadcastMessagePage>(`${RPC}/list_broadcast_messages`, {
      p_job_id: jobId,
      p_status: filter.status || null,
      p_api_id: filter.apiId || null,
      p_search: filter.search?.trim() || null,
      p_limit: limit,
      p_offset: offset,
    });
  }

  /** Todos los mensajes que cumplen el filtro (para exportar), de a 1.000. */
  allMessages(jobId: string, filter: BroadcastMessageFilter = {}): Observable<BroadcastMessage[]> {
    return this.messages(jobId, filter, EXPORT_PAGE_SIZE, 0).pipe(
      expand((page, index) =>
        (index + 1) * EXPORT_PAGE_SIZE < page.total
          ? this.messages(jobId, filter, EXPORT_PAGE_SIZE, (index + 1) * EXPORT_PAGE_SIZE)
          : [],
      ),
      takeWhile((page) => page.messages.length > 0, true),
      map((page) => page.messages),
      reduce((all, page) => [...all, ...page], [] as BroadcastMessage[]),
    );
  }

  /** Elimina un envío de simulación con sus mensajes (el servidor no permite borrar envíos reales). */
  remove(jobId: string): Observable<void> {
    return this.http.post<void>(`${RPC}/delete_broadcast`, { p_job_id: jobId });
  }

  /** Cambia la velocidad o los valores de una simulación mientras corre. */
  updateSimulation(jobId: string, changes: SimulationChanges): Observable<void> {
    return this.http.post<void>(`${RPC}/update_simulation`, { p_job_id: jobId, p_changes: changes });
  }

  /** Pausa, reanuda, cancela o reintenta los fallidos. Devuelve el estado nuevo del envío. */
  act(jobId: string, action: BroadcastAction): Observable<BroadcastStatus> {
    return this.http.post<BroadcastStatus>(`${RPC}/set_broadcast_status`, { p_job_id: jobId, p_action: action });
  }
}
