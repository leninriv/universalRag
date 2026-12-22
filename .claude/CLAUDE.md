# Universal RAG — Guía del proyecto

Aplicación Angular 22 (standalone) con **Angular Material 22** (Material 3) como única librería de componentes UI.

## Comandos

- `npm start` — servidor de desarrollo en http://localhost:4200
- `npm run build` — build de producción (debe compilar sin errores antes de dar una tarea por terminada)
- `npm test` — tests unitarios (Karma + Jasmine)

## Regla principal: siempre Angular Material y reutilizar componentes

1. **Toda la UI se construye con componentes de Angular Material v22.** Documentación: https://material.angular.dev
   - Antes de escribir HTML/CSS propio para un control (botón, input, lista, menú, diálogo, sidenav, tabla, chip, tooltip, snackbar, etc.), busca el equivalente en Angular Material (o en el CDK) y úsalo.
   - No agregues otras librerías de UI (PrimeNG, Bootstrap, Tailwind, ng-zorro…).
   - Botones con la API nueva: `matButton` / `matButton="outlined|filled|tonal|elevated"`, `matIconButton`, `matFab`. Carga en un botón: `[showProgress]` + `<mat-progress-spinner progressIndicator>`.
   - Íconos: solo **Material Symbols** con `<mat-icon>nombre</mat-icon>` (fuente en `index.html`, `MAT_ICON_DEFAULT_OPTIONS` en `app.config.ts`). Los inputs de íconos de los componentes propios reciben el nombre del símbolo (`icon="folder"`).
   - Layout, espaciado y tipografía: utilidades de **PrimeFlex** (`flex`, `gap-2`, `p-3`, `text-color-secondary`, `surface-border`…), que se mantiene solo como librería CSS de utilidades. Para colores usa los tokens del tema (`var(--mat-sys-primary)`, `var(--mat-sys-surface-container)`, `var(--mat-sys-outline-variant)`…) o las clases de PrimeFlex mapeadas a ellos; nunca colores hardcodeados.
   - El SCSS de componente debe ser mínimo (solo lo que PrimeFlex no cubre). Personalizaciones globales de componentes Material van en `src/styles.scss` como variantes con clase propia (ej. `.app-nav-list`); para cambiar tokens de un componente usa los mixins `mat.<componente>-overrides(...)`.
   - Lo que Material no trae (avatar, skeleton, aviso en línea) está resuelto en el catálogo: úsalo en vez de crear otra versión.
   - **Todo debe verse bien en tema claro y oscuro.** El tema es M3 (`mat.theme` en `src/styles.scss`, primario violet y terciario azure). Los tokens `--mat-sys-*` usan `light-dark()`: el modo lo decide `color-scheme`, que `ThemeService` pone en `<html>` junto con la clase `app-dark`. `src/styles.scss` mapea las variables de PrimeFlex (`--surface-*`, `--text-color`, `--primary-color`, `--highlight-bg`…) a esos tokens, así que usa clases que dependen del tema (`surface-ground`, `surface-section`, `surface-card`, `surface-border`, `text-color`, `text-color-secondary`, `bg-primary`, `text-primary`) y nunca tonos fijos de paleta (`bg-white`, `surface-100`, `bg-gray-100`, `bg-primary-100`, `text-gray-700`…), que no cambian con el tema.

2. **Reutiliza antes de crear.** Antes de crear un componente nuevo:
   - Revisa el catálogo de abajo y `src/app/shared/components/`.
   - Si algo ya existe, úsalo o extiéndelo con `input()`s en lugar de duplicarlo.
   - Si un patrón de UI se repite en 2 o más lugares, extráelo a un componente reutilizable (`shared/` si lo usan varios módulos, `features/<modulo>/components/` si es propio de un módulo) y actualiza el catálogo de este archivo.

## Catálogo de componentes y estilos reutilizables

| Componente / clase | Ubicación | Uso |
| --- | --- | --- |
| `<app-coming-soon>` | `shared/components/coming-soon` | Placeholder de módulo no implementado (`moduleName`, `icon`, `description`). |
| `<app-brand>` | `layout/brand` | Logo + nombre de la app (`compact` = solo logo). |
| `<app-side-nav>` | `layout/side-nav` | Menú de módulos (items en `layout/navigation.ts`); `collapsed` = solo íconos con tooltip. |
| `<app-topbar>` | `layout/topbar` | Barra superior global: botón del menú lateral, contenido de la página, tema y avatar. |
| `<ng-template appTopbarContent>` | `layout/topbar/topbar-content.directive.ts` | Proyecta el título/acciones de una página en la barra superior. Úsalo en vez de crear otra barra de encabezado por página. |
| `<app-theme-toggle>` | `layout/theme-toggle` | Botón para alternar tema claro/oscuro. |
| `<app-user-menu>` | `layout/user-menu` | Avatar del usuario en sesión con menú desplegable (incluye "Cerrar sesión"). |
| `AuthService` | `core/services/auth.service.ts` | Login real contra InsForge (`POST /api/auth/sessions`). Sesión (`user()`, `isAuthenticated()`, `getToken()`, `login()`, `logout()`); se recuerda en `localStorage` hasta que expira el token. |
| `authGuard` / `guestGuard` | `core/guards/auth.guard.ts` | `authGuard` protege rutas privadas (redirige a `/login?returnUrl=…`); `guestGuard` saca de `/login` a quien ya tiene sesión. |
| `authTokenInterceptor` | `core/interceptors/auth-token.interceptor.ts` | Envía `Authorization: Bearer <token>` en las peticiones a `API_CONFIG.baseUrl` (menos el login). |
| `sessionInterceptor` | `core/interceptors/session.interceptor.ts` | Recibe el accessToken de la respuesta del login y lo guarda (vence según el `exp` del JWT); ante un 401 cierra sesión y lleva al login. |
| `ThemeService` | `core/services/theme.service.ts` | Tema actual (`mode`, `isDark`, `toggle()`); se recuerda en `localStorage`. |
| `LOCALE_ID` `es` / `SpanishPaginatorIntl` | `app.config.ts` / `core/i18n/paginator-intl.ts` | Fechas y números (`date`, `formatNumber`) en español y textos de `mat-paginator` en español, para toda la app. |
| `LayoutService` | `layout/layout.service.ts` | Menú lateral colapsado (desktop), drawer abierto (mobile) y contenido de la barra superior. |
| `<app-avatar>` | `shared/components/avatar` | Círculo con ícono o iniciales (`icon`, `label`, `size` = `small`/`normal`/`xlarge`, `variant` = `primary`/`accent`). |
| `<app-drawer-header>` | `shared/components/drawer-header` | Cabecera de un `mat-sidenav` usado como drawer: contenido proyectado + botón cerrar (`closed`). |
| `<app-file-drop-zone>` | `shared/components/file-drop-zone` | Zona drag & drop + botón "Seleccionar archivos" (`accept`, `hint`, `multiple`; emite `filesSelected`). La usan FileManager y OpenWa. |
| `ConfirmDialogComponent` | `shared/components/confirm-dialog` | Diálogo de confirmación: `MatDialog.open(ConfirmDialogComponent, { data: { title, message, confirmLabel, destructive } }).afterClosed()` → `true` si se confirma. |
| `.app-nav-list` | `src/styles.scss` | Variante de `mat-nav-list` para navegación lateral (subheaders, item activo con `[activated]` + `routerLinkActive`); `.app-nav-list-collapsed` = solo íconos. |
| `.app-drawer` | `src/styles.scss` | Variante de `mat-sidenav` (`mode="over"`) usada como drawer de navegación. |
| `.app-dense` | `src/styles.scss` | `mat-form-field` compacto (densidad -4), p. ej. buscadores. |
| `.app-button-multiline` | `src/styles.scss` | Botón de Material con contenido de varias líneas alineado a la izquierda (tarjetas de sugerencias). |
| `.app-icon-button-filled` | `src/styles.scss` | `matIconButton` relleno con el color primario (p. ej. "Enviar"). |
| `.app-button-danger` | `src/styles.scss` | `matButton="filled"` con el color de error, para confirmar acciones destructivas. |
| `.app-chip-error` | `src/styles.scss` | `mat-chip` con borde, texto e ícono en color de error (p. ej. estado "Error"). |
| `.app-chip-success` / `--app-success` | `src/styles.scss` | `mat-chip` en verde (p. ej. sesión "Conectada"). `--app-success` es el verde del tema (claro/oscuro); úsalo en vez de un verde fijo. |
| `.app-callout` / `.app-callout-error` | `src/styles.scss` | Aviso en línea informativo / de error. |
| `.app-skeleton` | `src/styles.scss` | Línea de carga tipo skeleton (ancho con `style="width: …"`). |
| `.app-content-column` | `src/styles.scss` | Columna central de lectura (max 48rem). |
| `<app-chat-message>` | `features/agent/components/chat-message` | Burbuja de mensaje (usuario / agente). |
| `<app-chat-composer>` | `features/agent/components/chat-composer` | Caja para escribir y enviar mensajes. |
| `<app-chat-typing-indicator>` | `features/agent/components/chat-typing-indicator` | Placeholder mientras responde el agente. |
| `<app-chat-history>` | `features/agent/components/chat-history` | Nuevo chat + buscador + historial agrupado por fecha. |
| `<app-html-preview>` / `HtmlPreviewService` / `parseMessageContent()` | `features/agent/components/html-preview` / `services` / `utils/message-content.ts` | Visualizador lateral (`mat-sidenav` al final en `agent-page`) del HTML que devuelve el agente en un bloque ```` ```html ````: vista previa en `iframe` con `sandbox="allow-scripts"` (sin `allow-same-origin`) o código, copiar y descargar. `<app-chat-message>` muestra cada bloque como un botón que lo abre; una respuesta nueva con HTML lo abre sola. |
| `DocumentService` | `features/file-manager/services/document.service.ts` | Documentos (`documents`, `loading`, `loadError`, `load()` → RPC `list_documents`) y cola de subidas con progreso (`uploads`, `upload()` → edge function `ingest`, `cancelUpload()`), `remove()` → edge function `delete-document`. |
| `<app-upload-queue>` | `features/file-manager/components/upload-queue` | Subidas en curso con `mat-progress-bar` y las que fallaron (`cancelled`, `dismissed`). |
| `<app-document-table>` | `features/file-manager/components/document-table` | `mat-table` de documentos con buscador, orden, paginación y botón eliminar (`remove`). En mobile solo nombre + fecha. |
| `fileSize` (pipe) / `file-rules.ts` | `features/file-manager/pipes` / `features/file-manager/utils` | Tamaño legible (`1,2 MB`); tipos y tamaño permitidos (`UPLOAD_RULES`: txt/md/csv, 200 KB; `validateFile()`, `fileTypeOf()`). |
| `<app-recipient-table>` | `features/open-wa/components/recipient-table` | Destinatarios con checkbox (`[(selected)]` = Set de ids), "seleccionar todos" sobre lo filtrado, buscador en todas las columnas y paginación. |
| `<app-message-editor>` | `features/open-wa/components/message-editor` | Mensaje con variables `{{Columna}}`: botones para insertarlas, contador, vista previa con un destinatario y aviso de variables desconocidas. |
| `spreadsheet.ts` / `recipients.ts` / `limits.ts` | `features/open-wa/utils` | Lectura local de XLSX/XLS/CSV con SheetJS (`readWorkbook()`, `readSheet()`, `guessPhoneColumn()`); destinatarios sin vacíos ni duplicados (`buildRecipients()`), `renderMessage()`, `unknownVariables()`; límites (10 MB, 20.000 filas, 4.096 caracteres). `limits.ts` no importa `xlsx`. |
| `WhatsappApiService` | `features/open-wa/services/whatsapp-api.service.ts` | APIs de WhatsApp = todas las sesiones del servidor OpenWA: `apis`, `settings`, `refresh()` (única fuente de la lista: la pide a OpenWA cada vez que se abre el módulo), `create(name)`, `connect(id)` (arranca la sesión y devuelve el QR), `update(id, { enabled })`, `remove(id)` (también la borra de OpenWA; solo si no está conectada), `updateSettings()`, `keepAlive()` (lanza a mano el keep-alive; `keepAliveRunning`). La URL y la API key de OpenWA son secrets del servidor. `api-status.ts` también trae `daysToExpiry()` y `keepAliveCooldownMs()`. |
| `<app-api-status-chip>` / `api-status.ts` | `features/open-wa/components/api-status-chip` / `utils` | Chip del estado de una sesión: verde si está conectada (`ready`), rojo en cualquier otro estado. `apiStatusView()`, `canSend()`. |
| `<app-open-wa-tabs>` | `features/open-wa/components/open-wa-tabs` | Pestañas del módulo (Nuevo envío / APIs); el contenido de la página va dentro. |
| `<app-send-settings-form>` | `features/open-wa/components/send-settings-form` | Espera base + aleatorio (segundos) y franja horaria diaria por defecto. |
| `SessionDialogComponent` | `features/open-wa/components/session-dialog` | Botón "+ Sesión": pide solo el nombre, crea la sesión en OpenWA y muestra el QR hasta que el teléfono se vincula. Nunca se piden URL ni API key. |
| `svgIcon="whatsapp"` / `whatsapp-icon.ts` | `features/open-wa/utils` | Logo de WhatsApp (Material Symbols no trae marcas): `<mat-icon svgIcon="whatsapp" />`, registrado en `apis-page` con `MatIconRegistry`. |
| `BroadcastService` | `features/open-wa/services/broadcast.service.ts` | Envíos masivos en el servidor: `create()` (RPC `create_broadcast`, mensajes ya personalizados), `list()`, `get()`, `messages()` (historial paginado con filtros), `allMessages()` (exportar), `act()` (pause/resume/cancel/retry_failed), `remove()` (solo simulaciones). |
| `<app-send-plan>` | `features/open-wa/components/send-plan` | Paso "APIs y ritmo" del wizard: APIs conectadas elegibles, espera base + aleatorio y estimación de duración. |
| `<app-status-chip>` | `features/open-wa/components/status-chip` | Chip del estado de un envío (`kind="job"`), de un mensaje (`kind="message"`) marca de envío de prueba (`kind="simulation"`) o resultado de un intento (`kind="result"`). `broadcast-status.ts`, `broadcast-plan.ts` (`estimateSeconds()`, `formatDuration()`, `throughput()`) y `csv.ts` (`toCsv()`, `downloadText()`) están en `features/open-wa/utils`. |
| `<app-simulation-form>` / `simulation.ts` | `features/open-wa/components/simulation-form` / `utils` | Opciones de un envío de prueba (sesiones virtuales, demora de respuesta, % de resultados); `buildTestSheet()` genera destinatarios inventados. |
| `<app-session-board>` / `session-board.ts` | `features/open-wa/components/session-board` / `utils` | Detalle de un envío: una tarjeta por teléfono (`live` = `BroadcastService.live()`, RPC `get_broadcast_live`, cada 1,5 s) con borde por estado, destinatario actual, últimos 5, contadores y ritmo. Un envío ocurrido entre dos consultas se anima con su resultado real (`arrivals()`). |
| `<app-speed-toggle>` / `<app-simulation-speed>` | `features/open-wa/components` | Velocidad de una simulación (x1, x2, x5, x10, máximo) y panel del detalle para cambiarla en vivo (`BroadcastService.updateSimulation()`) con la estimación de producción (`estimateSeconds()` + `windowDays()`, que consideran el tiempo del worker por minuto). |
| `.app-button-selected` | `src/styles.scss` | `matButton="outlined"` en estado seleccionado (contadores usados como filtro). |
| `httpErrorMessage()` | `core/utils/http-error.ts` | Mensaje `{ error }` de las edge functions o uno de respaldo. |

## Arquitectura

```
src/app/
  core/services/     Servicios globales de la app (tema, etc.)
  layout/            Shell: menú lateral colapsable (desktop) / drawer (mobile) + barra superior
  shared/components/ Componentes reutilizables entre módulos
  features/
    auth/            Login (ruta /login, pública)
    agent/           Chat estilo ChatGPT (rutas /agent y /agent/:chatId)
    file-manager/    Carga de documentos + listado de la base de conocimiento (ruta /file-manager)
    open-wa/         Wizard de envío masivo por WhatsApp desde un Excel/CSV (ruta /open-wa) y registro de APIs/sesiones de OpenWA (ruta /open-wa/apis)
```

- Cada módulo es independiente y se carga con lazy loading desde `app.routes.ts` (`features/<modulo>/<modulo>.routes.ts`). Un módulo no importa nada de otro módulo; lo compartido va a `shared/`.
- Todas las rutas salvo `/login` están protegidas por `authGuard` (en la ruta del shell, `app.routes.ts`).
- Para agregar un módulo: crear `features/<modulo>/` con su archivo de rutas, registrarlo en `app.routes.ts` y agregar su item en `layout/navigation.ts`.
- Componentes standalone con `ChangeDetectionStrategy.OnPush`.
- Estado con signals (`signal`, `computed`, `input()`, `output()`, `viewChild()`); control flow nativo (`@if`, `@for`).
- Los parámetros de ruta llegan como `input()` gracias a `withComponentInputBinding()`.
- Los módulos de Angular Material se importan en el array `imports` de cada componente (`MatButtonModule`, `MatIconModule`, …).
- Textos de la UI en español.

## Backend (InsForge propio)

El backend es una instancia **InsForge OSS autoalojada** en nuestro servidor: `https://insforge.admin.ocatgon.dpdns.org` (ya no se usa la nube de InsForge). La URL está en `API_CONFIG.baseUrl` (`core/config/api.config.ts`).

- Para tareas de backend usa la CLI (`npx insforge …`, instalada como devDependency) y las skills de InsForge (`insforge-cli`, `insforge`, `insforge-debug`, `insforge-integrations`) en lugar de adivinar la API.
- Vincular este directorio al servidor: `npx insforge link --api-base-url https://insforge.admin.ocatgon.dpdns.org --api-key <API key de administrador>`. La CLI guarda los datos en `.insforge/project.json` (ignorado por git); los scripts de `insforge/scripts/` leen de ahí `oss_host`.
- Credenciales: nunca copies keys al código ni las subas al repositorio (`.insforge/` y `.mcp.json` están en `.gitignore`).
- El frontend solo está conectado al backend en el **login** (HTTP directo). No agregues `@insforge/sdk`, `.env.local` ni otras llamadas al backend en `src/` hasta que se pida explícitamente.

### RAG

| Pieza | Ubicación | Notas |
| --- | --- | --- |
| Tabla `public.documents` + `match_documents()` | `migrations/` | `embedding vector(1536)` (text-embedding-3-small), índice HNSW coseno. `score` = similitud coseno. RLS activo y sin privilegios para `anon`/`authenticated`: solo se accede vía edge functions. |
| Edge function `ingest` | `insforge/functions/ingest.js` | Solo usuarios con sesión iniciada (el anon key y la API key se rechazan). Chunks de ≤500 tokens con 100 de overlap respetando oraciones (los tokens se **estiman** a 3 caracteres/token: el runtime no permite cargar el tokenizador `cl100k_base`); re-ingestar un `source` reemplaza sus chunks. |
| Edge function `ingest-file` | `insforge/functions/ingest-file.js` | JSON `{ filename, content_base64, source? }` (.pdf/.doc/.docx, ≤10 MB; no multipart porque el runtime no lo entrega). Lo envía a `MARKITDOWN_URL/convert` (header `X-API-Key: MARKITDOWN_API_KEY`, responde Markdown) y lo ingesta llamando a `ingest` con el token del usuario. |
| Edge function `ask` | `insforge/functions/ask.js` | Solo usuarios con sesión iniciada (el anon key y la API key se rechazan). Top 5 chunks → LLM (`OPENROUTER_CHAT_MODEL`, hoy `deepseek/deepseek-v4.1-flash`); si no está en el contexto responde "No tengo esa información en mis documentos". Siempre guarda pregunta y respuesta en el chat del usuario (`chat_id` opcional; sin él crea uno). |
| RPC `list_documents()` | `migrations/20261005000748_create-list-documents.sql` | Cualquier usuario autenticado. Un elemento por `source`: `[{ source, uploaded_at }]`, más recientes primero. `SECURITY DEFINER` para no abrir `documents` (texto y embeddings) a los clientes. Paginación con `?limit=&offset=`. |
| Prueba end-to-end | `insforge/scripts/test-rag.sh` | Ingesta `insforge/samples/nebula-logistica.txt` y hace una pregunta presente y otra ausente. Requiere `INSFORGE_USER_TOKEN` o `INSFORGE_TEST_EMAIL`/`INSFORGE_TEST_PASSWORD`. |

### Envío masivo por WhatsApp (OpenWA, varias sesiones)

El envío lo hace el servidor (cola + worker); el navegador solo crea el envío y consulta el progreso, así que se puede cerrar la página. Las APIs son **todas las sesiones de un único servidor OpenWA**, cuya URL y API key viven solo en los secrets `OPENWA_URL` (sin `/api` al final) y `OPENWA_API_KEY` (rol operator o admin): nunca se piden en la app. API de OpenWA usada (header `X-API-Key`): `GET /api/sessions` (lista), `POST /api/sessions` `{ name }`, `POST /api/sessions/{id}/start`, `GET /api/sessions/{id}/qr`, `GET` y `DELETE /api/sessions/{id}`; `ready` = conectada.

| Pieza | Ubicación | Notas |
| --- | --- | --- |
| Tablas `whatsapp_apis`, `whatsapp_settings` | `migrations/20261206000000_create-whatsapp-apis.sql` + `20261206000200_whatsapp-apis-from-openwa-server.sql` | `whatsapp_apis` **no es la fuente de la lista** (esa sale de OpenWA en cada carga): es el estado del motor de envíos por sesión, que OpenWA no guarda: reloj `next_send_at`, candado del worker (`FOR UPDATE`), interruptor `enabled` y el `id` que referencian `broadcast_messages.api_id` y `broadcast_jobs.api_ids`. `name`/`status`/`phone` son una copia que refrescan el worker y la acción `refresh`. Ya no tiene `base_url` ni `api_key` y ningún cliente la lee (se eliminó la RPC `list_whatsapp_apis()`). Ajustes: espera base + aleatorio (def. 8 s + 0–7 s) y franja diaria (def. 08:00–20:00, America/Guayaquil). RPC `get_whatsapp_settings()`. |
| Tablas `broadcast_jobs`, `broadcast_messages` + RPC | `migrations/20261206000100_create-whatsapp-broadcasts.sql` + `20261206000300_broadcasts-visible-to-all-users.sql` | RPC de clientes (cualquier usuario con sesión ve y gestiona **todos** los envíos: todos los usuarios son administradores; `user_id` solo registra quién lo creó): `create_broadcast`, `list_broadcast_jobs`, `get_broadcast_job`, `list_broadcast_messages`, `set_broadcast_status`. RPC del worker (solo `project_admin`): `wa_claim_message`, `wa_finish_message`, `wa_pending`, `wa_sweep`. Estados de mensaje: `queued → sending → sent / unconfirmed (OpenWA 5xx o sin respuesta en 20 s: no se reenvía) / rejected / failed / cancelled`. |
| Envíos simulados | `migrations/20261207000000_broadcast-simulation.sql` | Para probar el worker sin enviar nada: `broadcast_jobs.simulation` + sesiones virtuales propias (`whatsapp_apis.virtual_job_id`, ocultas en la pantalla de APIs). Una API real nunca toma mensajes simulados ni al revés; ignoran la franja; RPC `delete_broadcast` (solo simulados). La misma migración añade `whatsapp_settings.worker_budget_seconds` (5–30 s de trabajo por minuto, def. 20) y sube el máximo a 20.000 mensajes por envío. |
| Velocidad de simulaciones | `migrations/20261209000000_simulation-speed.sql` | `base_delay_ms`, `jitter_ms` y `simulation.response_ms` son los valores de producción; `simulation.speed` (1/2/5/10, 0 = máximo) los divide solo al ejecutar. RPC `update_simulation` cambia una simulación en curso. Solo en simulaciones: esperas desde 0 s, hasta 50 sesiones y 55 s de trabajo por minuto. |
| Edge function `whatsapp-apis` | `insforge/functions/whatsapp-apis.js` | Acciones `refresh` (sincroniza el espejo con `GET /api/sessions`: agrega, actualiza y quita), `create` `{ name }`, `connect` `{ id }` (arranca y devuelve el QR), `update` `{ id, enabled }`, `delete` `{ id }` (pregunta el estado a OpenWA y **rechaza las conectadas**; borra en OpenWA y en el espejo) y `update-settings`. Cualquier usuario autenticado puede gestionar sesiones (no hay rol admin). Prueba offline: `node insforge/scripts/test-whatsapp-apis.mjs`. |
| Edge function `broadcast-worker` | `insforge/functions/broadcast-worker.js` | La invoca un schedule cada minuto con el header `x-worker-secret` (secret `WORKER_SECRET`). Cada API conectada toma el siguiente mensaje (no hay preasignación → si una cae, las demás absorben la cola), lo envía y espera base + aleatorio (reloj en `whatsapp_apis.next_send_at`). Solo envía dentro de la franja. Usa los mismos secrets `OPENWA_URL` y `OPENWA_API_KEY`. |

| Keep-alive de sesiones | `migrations/20261210000000_session-keepalive.sql` + `insforge/functions/session-keepalive.js` | OpenWA caduca las sesiones tras ~15 días sin comunicación. `whatsapp_apis.last_activity_at` = último mensaje masivo `sent` (trigger), keep-alive exitoso o vinculación (trigger al pasar a `ready` desde un estado de arranque). La función `session-keepalive` arma un anillo A→B→C→A con las sesiones reales conectadas y cada sesión vencida (≥ `keepalive_after_days` días, def. 13, 3–14) envía un saludo aleatorio a la siguiente. Dos modos: **cron cada hora** (header `x-worker-secret`; solo si `keepalive_enabled`, dentro de la franja y sin envíos masivos en cola) y **manual** (token de usuario + `{ manual: true }`, botón «Mantener activas» en `/open-wa/apis`; todas las conectadas participan, ignora umbral y franja, máx. 1 cada 30 min → 429). Lo que no alcance en una invocación queda marcado (`keepalive_requested_at > keepalive_last_at`) y lo termina el cron. RPC solo `project_admin`: `wa_keepalive_due`, `wa_keepalive_request`, `wa_keepalive_done`. Ajustes en `whatsapp_settings` (`keepalive_enabled`, `keepalive_after_days`, `keepalive_manual_at`) vía `whatsapp-apis` `update-settings`. Prueba offline: `node insforge/scripts/test-session-keepalive.mjs`. |

Despliegue de esta parte: crear los secrets `OPENWA_URL`, `OPENWA_API_KEY` y `WORKER_SECRET`, aplicar las migraciones de WhatsApp (`202612*`), desplegar `whatsapp-apis`, `broadcast-worker` y `session-keepalive` y crear los schedules (ver cabecera de `broadcast-worker.js` y de `session-keepalive.js`).

### Historial de chats

| Pieza | Ubicación | Notas |
| --- | --- | --- |
| Tablas `chats` y `chat_messages` | `migrations/20261004233510_create-chats.sql` | Cada usuario ve, renombra (`title`) y borra solo sus chats (RLS). Los mensajes (`role` user/assistant, `content`, `sources`, `model`) solo los escribe el servidor. Borrar un chat borra sus mensajes. |
| RPC `list_chats(page_size, before_cursor)` | misma migración | Historial del usuario por última actividad. Devuelve `{ chats, has_more, next_cursor }`. |
| RPC `get_chat_messages(chat_id, before_id, page_size)` | misma migración | Primera página = mensajes más recientes; para cargar anteriores se pasa `next_cursor` como `before_id`. Cada página viene en orden cronológico: `{ chat, messages, has_more, next_cursor }`. |
| RPC `save_chat_exchange(...)` | misma migración | Interna (solo `project_admin`): la usa `ask` para guardar pregunta + respuesta en una transacción. |
| Prueba end-to-end | `insforge/scripts/test-chats.mjs` | Requiere credenciales de 1 o 2 usuarios (ver cabecera del script). |

Endpoints (todos con `Authorization: Bearer <token del usuario>`):
- Enviar mensaje: `POST /functions/ask` `{ question, chat_id? }`
- Historial: `POST /api/database/rpc/list_chats`
- Mensajes paginados: `POST /api/database/rpc/get_chat_messages`
- Renombrar: `PATCH /api/database/records/chats?id=eq.<id>` `{ title }`
- Borrar: `DELETE /api/database/records/chats?id=eq.<id>`
- Documentos ingestados: `POST /api/database/rpc/list_documents` (opcional `?limit=20&offset=0`)

- Desplegar una función: `npx insforge functions deploy <slug> --file insforge/functions/<slug>.js`. Cada función es un solo archivo **JavaScript plano** (no pueden importarse entre sí).
- **Runtime de funciones (InsForge OSS):** el servidor ejecuta el código con `new Function` en un worker sin permisos de `import`. Por eso las funciones usan `module.exports = handler`, **sin `import`, sin TypeScript y sin `export default`**; el servidor inyecta `createClient`, `Deno.env.get` (solo los secrets del proyecto), `encodeBase64` y `decodeBase64`. No existe `createAdminClient`: cada función define `adminClient()` = `createClient({ baseUrl, accessToken: API_KEY, isServerMode: true })`. Cada ejecución se corta a los 60 s. Antes de desplegar, probar el archivo en local cargándolo con `new Function('exports', 'module', 'createClient', 'Deno', …)`.
- Endpoints: `https://insforge.admin.ocatgon.dpdns.org/functions/<slug>`.
- Las funciones leen sus secrets del servidor (`npx insforge secrets add <KEY> <valor>`): `API_KEY` (key de administrador del servidor), `INSFORGE_BASE_URL` (URL a la que llega el runtime de las funciones; hoy la pública), `OPENROUTER_API_KEY`, `OPENROUTER_CHAT_MODEL`, `MARKITDOWN_URL` y `MARKITDOWN_API_KEY` (`ingest-file`) , `WORKER_SECRET` (`broadcast-worker`) y `OPENWA_URL` + `OPENWA_API_KEY` (`whatsapp-apis` y `broadcast-worker`). `OPENROUTER_API_KEY` es una key propia de OpenRouter (no se usa el Model Gateway de InsForge).
- Puesta en marcha en un servidor nuevo: vincular (arriba), aplicar las migraciones en orden (`npx insforge db migrations up --all`; la de RAG necesita la extensión `vector` de Postgres), crear los secrets, desplegar todas las funciones de `insforge/functions/` y crear el schedule del worker.

@../AGENTS.md

## Estado actual

- Agent: `ChatService` guarda los chats en memoria pero historial y respuestas son reales: `POST /functions/ask` `{ question, chat_id? }`. El primer mensaje de un chat va sin `chat_id` y el servidor devuelve `chat.id` (se guarda en `Chat.remoteId`); los siguientes lo envían. El historial es real: `ChatService.ensureChatsLoaded()` (guard y página) lista con `POST /functions/list-chats` (`insforge/functions/list-chats.js`, paginado con `page_size`/`before_cursor`, botón "Ver más") y `loadMessages()` trae los mensajes del chat al abrirlo con la RPC `get_chat_messages` (solo la última página de 100). Ya no hay chats de ejemplo; renombrar/borrar chats sigue sin conectarse.
- Login **real** con InsForge vía HTTP (`AuthService` → `POST /api/auth/sessions`, sin `@insforge/sdk`); `API_CONFIG.baseUrl` es la URL del proyecto. No hay refresh token: al vencer el access token (`exp` del JWT) se vuelve al login. El servidor propio no exige verificar el correo (`requireEmailVerification: false`). El resto del frontend (chats, ask) sigue sin conectarse.
- FileManager **real**: `DocumentService` lista con `POST /api/database/rpc/list_documents` (solo `source` + `uploaded_at`) y sube con `POST /functions/ingest` `{ text, source }` (lee el archivo como texto en el navegador; re-subir el mismo nombre lo reemplaza). txt/md/csv (≤200 KB) se leen como texto y van a `ingest`; pdf/doc/docx (≤10 MB) se suben en base64 (JSON) a `POST /functions/ingest-file`, que los convierte a Markdown con MarkItDown. Eliminar pide confirmación y llama a `POST /functions/delete-document` `{ source }` (`insforge/functions/delete-document.js`, borra todos los chunks del `source`). No existen endpoints de descargar ni reprocesar. XLSX sigue sin soportarse.
- OpenWa **real**: el Excel/CSV se lee en el navegador con SheetJS (`xlsx`, instalado desde `cdn.sheetjs.com` porque el paquete de npm está desactualizado). Pasos: archivo (con selector de hoja), columna de teléfono (radio, preseleccionada si el nombre lo sugiere), destinatarios, mensaje y **APIs y ritmo** (APIs conectadas + espera base/aleatorio). Al enviar, el front personaliza cada mensaje y llama a la RPC `create_broadcast`; el servidor los envía (ver "Envío masivo por WhatsApp") y la app abre `/open-wa/envios/:id` con el progreso real (se actualiza cada 5 s mientras el envío sigue activo). Pantallas: `/open-wa` (nuevo envío), `/open-wa/envios` (todos los envíos, de cualquier usuario), `/open-wa/envios/:id` (avance, tablero en vivo por teléfono, historial con filtros, pausar/reanudar/cancelar/reintentar fallidos, exportar CSV) y `/open-wa/apis` (todas las sesiones del servidor OpenWA con su estado en verde/rojo, botón "+ Sesión" con QR, papelera con confirmación solo en las no conectadas, y ajustes). Los teléfonos van tal cual vienen en la celda; los duplicados se detectan ignorando espacios, guiones, puntos y paréntesis.
- Las opciones "Perfil" y "Configuración" del menú de usuario aún no tienen acción.
