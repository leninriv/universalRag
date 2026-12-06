import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, map, tap } from 'rxjs';

import { API_CONFIG } from '../../../core/config/api.config';
import { httpErrorMessage } from '../../../core/utils/http-error';
import { WhatsappApi, WhatsappApiInput, WhatsappApiStatus, WhatsappSettings } from '../models/whatsapp-api.model';

/** Edge function `whatsapp-apis`: alta, edición, baja y prueba de APIs, refresco de estado y ajustes. */
export const WHATSAPP_APIS_URL = `${API_CONFIG.baseUrl}/functions/whatsapp-apis`;
/** RPC `list_whatsapp_apis`: las APIs registradas, sin la API key. */
export const LIST_WHATSAPP_APIS_URL = `${API_CONFIG.baseUrl}/api/database/rpc/list_whatsapp_apis`;
/** RPC `get_whatsapp_settings`: ritmo y franja de envío por defecto. */
export const GET_WHATSAPP_SETTINGS_URL = `${API_CONFIG.baseUrl}/api/database/rpc/get_whatsapp_settings`;

/** Resultado de probar una conexión sin guardarla. */
export interface ApiTestResult {
  status: WhatsappApiStatus;
  phone: string | null;
}

/** APIs de WhatsApp (sesiones de OpenWA) registradas, su estado y los ajustes de envío. */
@Injectable({ providedIn: 'root' })
export class WhatsappApiService {
  private readonly http = inject(HttpClient);

  private readonly apisState = signal<WhatsappApi[]>([]);
  private readonly settingsState = signal<WhatsappSettings | null>(null);

  readonly apis = this.apisState.asReadonly();
  readonly settings = this.settingsState.asReadonly();
  /** Solo es `true` en la primera carga (los refrescos no vacían la tabla). */
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly loadError = signal<string | null>(null);

  /** Carga el listado desde la base de datos (último estado conocido). */
  load(): void {
    this.loading.set(this.apisState().length === 0);
    this.loadError.set(null);
    this.http.post<WhatsappApi[]>(LIST_WHATSAPP_APIS_URL, {}).subscribe({
      next: (apis) => {
        this.apisState.set(apis);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loadError.set(httpErrorMessage(error, 'No se pudieron cargar las APIs.'));
        this.loading.set(false);
      },
    });
  }

  /** Consulta a OpenWA el estado real de cada sesión y actualiza el listado. */
  refresh(): void {
    if (this.refreshing()) {
      return;
    }
    this.refreshing.set(true);
    this.http.post<{ apis: WhatsappApi[] }>(WHATSAPP_APIS_URL, { action: 'refresh' }).subscribe({
      next: ({ apis }) => {
        this.apisState.set(apis);
        this.loadError.set(null);
        this.refreshing.set(false);
      },
      error: (error: unknown) => {
        this.loadError.set(httpErrorMessage(error, 'No se pudo actualizar el estado de las APIs.'));
        this.refreshing.set(false);
      },
    });
  }

  loadSettings(): void {
    this.http.post<WhatsappSettings[]>(GET_WHATSAPP_SETTINGS_URL, {}).subscribe({
      next: (rows) => this.settingsState.set(rows[0] ?? null),
      error: () => this.settingsState.set(null),
    });
  }

  /** Valida la conexión contra OpenWA y guarda la API. */
  create(input: WhatsappApiInput): Observable<WhatsappApi> {
    return this.http.post<{ api: WhatsappApi }>(WHATSAPP_APIS_URL, { action: 'create', ...input }).pipe(
      map(({ api }) => api),
      tap((api) => this.apisState.update((apis) => [...apis, api])),
    );
  }

  /** Edita una API. Una `api_key` vacía conserva la guardada. */
  update(id: string, changes: Partial<WhatsappApiInput> & { enabled?: boolean }): Observable<WhatsappApi> {
    return this.http.post<{ api: WhatsappApi }>(WHATSAPP_APIS_URL, { action: 'update', id, ...changes }).pipe(
      map(({ api }) => api),
      tap((api) => this.apisState.update((apis) => apis.map((item) => (item.id === api.id ? api : item)))),
    );
  }

  remove(id: string): Observable<void> {
    return this.http.post<unknown>(WHATSAPP_APIS_URL, { action: 'delete', id }).pipe(
      tap(() => this.apisState.update((apis) => apis.filter((api) => api.id !== id))),
      map(() => undefined),
    );
  }

  /** Prueba la conexión sin guardar nada. Con `id`, una `api_key` vacía usa la guardada. */
  test(input: Partial<WhatsappApiInput>, id?: string): Observable<ApiTestResult> {
    return this.http
      .post<{ api: ApiTestResult }>(WHATSAPP_APIS_URL, { action: 'test', id, ...input })
      .pipe(map(({ api }) => api));
  }

  updateSettings(changes: Partial<WhatsappSettings>): Observable<WhatsappSettings> {
    return this.http.post<{ settings: WhatsappSettings }>(WHATSAPP_APIS_URL, { action: 'update-settings', ...changes }).pipe(
      map(({ settings }) => settings),
      tap((settings) => this.settingsState.set(settings)),
    );
  }
}
