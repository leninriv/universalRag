import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, finalize, map, tap } from 'rxjs';

import { API_CONFIG } from '../../../core/config/api.config';
import { httpErrorMessage } from '../../../core/utils/http-error';
import { KeepAliveResult, WhatsappApi, WhatsappSettings } from '../models/whatsapp-api.model';

/** Edge function `whatsapp-apis`: sesiones del servidor OpenWA (listar, crear, conectar, eliminar) y ajustes. */
export const WHATSAPP_APIS_URL = `${API_CONFIG.baseUrl}/functions/whatsapp-apis`;
/** Edge function `session-keepalive`: las sesiones se escriben entre sí para que OpenWA no las caduque. */
export const KEEPALIVE_URL = `${API_CONFIG.baseUrl}/functions/session-keepalive`;
/** RPC `get_whatsapp_settings`: ritmo y franja de envío por defecto. */
export const GET_WHATSAPP_SETTINGS_URL = `${API_CONFIG.baseUrl}/api/database/rpc/get_whatsapp_settings`;

/** Estado de una sesión que se está vinculando: `qr` (data URL) solo mientras espera el escaneo. */
export interface SessionConnection {
  api: WhatsappApi;
  qr: string | null;
}

/** APIs de WhatsApp (las sesiones del servidor OpenWA), su estado y los ajustes de envío. */
@Injectable({ providedIn: 'root' })
export class WhatsappApiService {
  private readonly http = inject(HttpClient);

  private readonly apisState = signal<WhatsappApi[]>([]);
  private readonly settingsState = signal<WhatsappSettings | null>(null);

  readonly apis = this.apisState.asReadonly();
  readonly settings = this.settingsState.asReadonly();
  /** Solo es `true` mientras llega la primera lista (los refrescos no vacían la tabla). */
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly loadError = signal<string | null>(null);
  /** `true` mientras corre un keep-alive lanzado a mano. */
  readonly keepAliveRunning = signal(false);

  /** Trae de OpenWA todas las sesiones del servidor (conectadas o no). Es la única fuente de la lista. */
  refresh(): void {
    if (this.refreshing()) {
      return;
    }
    this.refreshing.set(true);
    this.loading.set(this.apisState().length === 0);
    this.http.post<{ apis: WhatsappApi[] }>(WHATSAPP_APIS_URL, { action: 'refresh' }).subscribe({
      next: ({ apis }) => {
        this.apisState.set(apis);
        this.loadError.set(null);
        this.refreshing.set(false);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loadError.set(httpErrorMessage(error, 'No se pudieron cargar las sesiones de OpenWA.'));
        this.refreshing.set(false);
        this.loading.set(false);
      },
    });
  }

  loadSettings(): void {
    this.http.post<WhatsappSettings[]>(GET_WHATSAPP_SETTINGS_URL, {}).subscribe({
      next: (rows) => this.settingsState.set(rows[0] ?? null),
      error: () => this.settingsState.set(null),
    });
  }

  /** Crea una sesión en OpenWA. Queda detenida hasta que `connect()` la arranca. */
  create(name: string): Observable<WhatsappApi> {
    return this.http.post<{ api: WhatsappApi }>(WHATSAPP_APIS_URL, { action: 'create', name }).pipe(
      map(({ api }) => api),
      tap((api) => this.put(api)),
    );
  }

  /** Arranca la sesión si está detenida y devuelve su estado, con el QR mientras espera el escaneo. */
  connect(id: string): Observable<SessionConnection> {
    return this.http
      .post<SessionConnection>(WHATSAPP_APIS_URL, { action: 'connect', id })
      .pipe(tap(({ api }) => this.put(api)));
  }

  /** Activa o desactiva una sesión para los envíos. */
  update(id: string, changes: { enabled: boolean }): Observable<WhatsappApi> {
    return this.http.post<{ api: WhatsappApi }>(WHATSAPP_APIS_URL, { action: 'update', id, ...changes }).pipe(
      map(({ api }) => api),
      tap((api) => this.put(api)),
    );
  }

  /** Elimina la sesión también de OpenWA. El servidor lo rechaza si está conectada. */
  remove(id: string): Observable<void> {
    return this.http.post<unknown>(WHATSAPP_APIS_URL, { action: 'delete', id }).pipe(
      tap(() => this.apisState.update((apis) => apis.filter((api) => api.id !== id))),
      map(() => undefined),
    );
  }

  /**
   * Lanza el keep-alive a mano: las sesiones conectadas se escriben entre sí para que OpenWA no las caduque
   * ni WhatsApp las bloquee por inactividad. Al terminar recarga la lista y los ajustes (enfriamiento de 30 min).
   */
  keepAlive(): Observable<KeepAliveResult> {
    this.keepAliveRunning.set(true);
    return this.http.post<KeepAliveResult>(KEEPALIVE_URL, { manual: true }).pipe(
      finalize(() => {
        this.keepAliveRunning.set(false);
        this.loadSettings();
        this.refresh();
      }),
    );
  }

  updateSettings(changes: Partial<WhatsappSettings>): Observable<WhatsappSettings> {
    return this.http.post<{ settings: WhatsappSettings }>(WHATSAPP_APIS_URL, { action: 'update-settings', ...changes }).pipe(
      map(({ settings }) => settings),
      tap((settings) => this.settingsState.set(settings)),
    );
  }

  /** Reemplaza la sesión en el listado o la agrega al final si es nueva. */
  private put(api: WhatsappApi): void {
    this.apisState.update((apis) =>
      apis.some((item) => item.id === api.id) ? apis.map((item) => (item.id === api.id ? api : item)) : [...apis, api],
    );
  }
}
