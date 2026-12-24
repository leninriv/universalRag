/**
 * Edge function `whatsapp-apis` (runtime de funciones de InsForge OSS: JavaScript plano, `module.exports`, sin `import`).
 *
 * POST /functions/whatsapp-apis
 * Authorization: Bearer <token de un usuario con sesión iniciada>
 * Body: { "action": "refresh" | "create" | "connect" | "update" | "delete" | "update-settings", ... }
 *
 * Las "APIs de WhatsApp" son las sesiones del único servidor OpenWA, configurado en los secrets
 * `OPENWA_URL` (sin `/api` al final) y `OPENWA_API_KEY` (rol operator o admin). La key nunca llega al
 * navegador. La lista que ve el usuario sale siempre de OpenWA (acción `refresh`): los clientes no leen
 * `public.whatsapp_apis`. Esa tabla es el estado del motor de envíos por sesión (interruptor `enabled`,
 * reloj y candado del worker, id que referencian los mensajes) y `refresh` la deja igual a OpenWA.
 * Las filas con `virtual_job_id` son sesiones virtuales de envíos simulados: no existen en OpenWA y esta
 * función no las lista ni las toca.
 *
 *  - refresh         {}                Lee `GET /api/sessions` y sincroniza el espejo: agrega las sesiones
 *                                      nuevas, actualiza el estado y quita las que ya no existen en OpenWA.
 *  - create          { name }          Crea la sesión en OpenWA (3 a 50 letras, números o guiones).
 *  - connect         { id }            Arranca la sesión si está detenida y devuelve su estado; mientras
 *                                      espera el escaneo (`qr_ready`) incluye el QR como data URL.
 *  - update          { id, enabled }   Activa o desactiva la sesión para los envíos.
 *  - delete          { id }            Solo si NO está conectada: la elimina de OpenWA y del espejo.
 *  - update-settings { base_delay_ms?, jitter_ms?, window_start?, window_end?, timezone?, worker_budget_seconds?,
 *                      keepalive_enabled?, keepalive_after_days? }
 *
 * Responde { apis } (refresh), { api } (create/update), { api, qr } (connect), { settings } o { ok }.
 * Estado de una sesión de OpenWA: ready = conectada.
 */

/** Cliente con la API key de administrador (equivale a createAdminClient del SDK, que este runtime no inyecta). */
function adminClient({ baseUrl, apiKey }) {
  return createClient({ baseUrl, accessToken: apiKey, isServerMode: true });
}
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
/** La misma regla que aplica OpenWA al crear una sesión. */
const SESSION_NAME_PATTERN = /^[a-zA-Z0-9-]{3,50}$/;
const OPENWA_TIMEOUT_MS = 10_000;
// Arrancar una sesión levanta su motor de WhatsApp. Estado (10 s) + arranque + estado + QR < 60 s del runtime.
const START_TIMEOUT_MS = 25_000;
const PUBLIC_COLUMNS = 'id, name, session_id, enabled, status, phone, status_checked_at, last_error, created_at, last_activity_at, keepalive_last_error';
/** Error con un mensaje apto para mostrar al usuario. */
class ApiError extends Error {
  httpStatus;
  constructor(message, httpStatus) {
    super(message);
    this.httpStatus = httpStatus;
  }
}
async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Método no permitido. Usa POST.' }, 405);
  }
  const apiKey = Deno.env.get('API_KEY');
  const baseUrl = Deno.env.get('INSFORGE_BASE_URL');
  if (!apiKey || !baseUrl) {
    return json({ error: 'Faltan los secrets API_KEY o INSFORGE_BASE_URL.' }, 500);
  }
  if (!(await isLoggedIn(req, baseUrl))) {
    return json({ error: 'No autorizado: inicia sesión y envía tu token de acceso.' }, 401);
  }
  let body;
  try {
    body = await req.json();
  }
  catch {
    return json({ error: 'El cuerpo debe ser JSON.' }, 400);
  }
  const db = adminClient({ baseUrl, apiKey });
  try {
    switch (body.action) {
      case 'refresh':
        return json(await refresh(db, openwaServer()));
      case 'create':
        return json(await create(db, openwaServer(), body, await userId(req, baseUrl)), 201);
      case 'connect':
        return json(await connect(db, openwaServer(), body));
      case 'update':
        return json(await update(db, body));
      case 'delete':
        return json(await remove(db, openwaServer(), body));
      case 'update-settings':
        return json(await updateSettings(db, body));
      default:
        return json({ error: '`action` debe ser refresh, create, connect, update, delete o update-settings.' }, 400);
    }
  }
  catch (error) {
    if (error instanceof ApiError) {
      return json({ error: error.message }, error.httpStatus);
    }
    console.error('whatsapp-apis failed', error);
    return json({ error: 'Error inesperado.' }, 500);
  }
}
// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------
/** Deja el espejo igual a las sesiones que hay en OpenWA y devuelve el listado. */
async function refresh(db, server) {
  const response = await openwa(server, 'GET', '');
  const body = response.ok ? await response.json().catch(() => null) : null;
  if (!Array.isArray(body)) {
    throw new ApiError(`OpenWA no devolvió la lista de sesiones (respondió ${response.status}). Revisa el secret OPENWA_URL.`, 502);
  }
  const sessions = body.filter((session) => typeof session?.id === 'string' && typeof session.status === 'string');
  const { data: rows, error } = await db.database.from('whatsapp_apis').select('id, session_id').is('virtual_job_id', null);
  if (error) {
    throw dbError(error, 'No se pudo leer las sesiones.');
  }
  const known = new Map((rows ?? []).map((row) => [row.session_id, row.id]));
  const writes = sessions.map(async (session) => {
    const id = known.get(session.id);
    const result = id
      ? await db.database.from('whatsapp_apis').update(sessionColumns(session)).eq('id', id)
      : await db.database.from('whatsapp_apis').insert([sessionColumns(session)]);
    // Dos refrescos a la vez pueden insertar la misma sesión nueva: el segundo choca y no pasa nada.
    return result.error && !isDuplicate(result.error) ? result.error : null;
  });
  const current = new Set(sessions.map((session) => session.id));
  for (const row of rows ?? []) {
    if (!current.has(row.session_id)) {
      writes.push(db.database.from('whatsapp_apis').delete().eq('id', row.id).then((result) => result.error));
    }
  }
  const failed = (await Promise.all(writes)).find(Boolean);
  if (failed) {
    throw dbError(failed, 'No se pudo sincronizar las sesiones.');
  }
  const { data: apis, error: listError } = await db.database
    .from('whatsapp_apis')
    .select(PUBLIC_COLUMNS)
    .is('virtual_job_id', null)
    .order('created_at');
  if (listError) {
    throw dbError(listError, 'No se pudo leer las sesiones.');
  }
  return { apis: apis ?? [] };
}
/** Crea la sesión en OpenWA. Queda detenida (`created`): la arranca `connect`, que también entrega el QR. */
async function create(db, server, body, createdBy) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!SESSION_NAME_PATTERN.test(name)) {
    throw new ApiError('El nombre debe tener entre 3 y 50 caracteres: solo letras, números y guiones.', 400);
  }
  const response = await openwa(server, 'POST', '', { name });
  if (response.status === 409) {
    throw new ApiError('Ya existe una sesión con ese nombre.', 409);
  }
  const session = response.ok ? await response.json().catch(() => null) : null;
  if (typeof session?.id !== 'string' || typeof session.status !== 'string') {
    throw new ApiError(`OpenWA no pudo crear la sesión${await errorDetail(response)}.`, 502);
  }
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .insert([{ ...sessionColumns(session), created_by: createdBy }])
    .select(PUBLIC_COLUMNS);
  if (error) {
    throw dbError(error, 'La sesión se creó en OpenWA pero no se pudo guardar. Actualiza el listado.');
  }
  return { api: data?.[0] };
}
/** Estado actual de una sesión; la arranca si está detenida y entrega el QR mientras espera el escaneo. */
async function connect(db, server, body) {
  const row = await findApi(db, parseId(body.id));
  const path = `/${encodeURIComponent(row.session_id)}`;
  let session = await getSession(server, path);
  if (session?.status === 'created') {
    // Si el arranque tarda más que el timeout sigue su curso en OpenWA: la próxima consulta verá el avance.
    const started = await openwa(server, 'POST', `${path}/start`, undefined, START_TIMEOUT_MS).catch(() => null);
    if (started && !started.ok) {
      throw new ApiError(`OpenWA no pudo iniciar la sesión${await errorDetail(started)}.`, 502);
    }
    session = await getSession(server, path);
  }
  if (!session) {
    throw new ApiError('La sesión ya no existe en OpenWA.', 404);
  }
  let qr = null;
  if (session.status === 'qr_ready') {
    const response = await openwa(server, 'GET', `${path}/qr`);
    const code = response.ok ? (await response.json().catch(() => null))?.qrCode : null;
    // Va directo al `src` de una imagen: solo se acepta una imagen embebida.
    qr = typeof code === 'string' && code.startsWith('data:image/') ? code : null;
  }
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .update(sessionColumns(session))
    .eq('id', row.id)
    .select(PUBLIC_COLUMNS);
  if (error) {
    throw dbError(error, 'No se pudo actualizar la sesión.');
  }
  return { api: data?.[0], qr };
}
async function update(db, body) {
  const id = parseId(body.id);
  if (typeof body.enabled !== 'boolean') {
    throw new ApiError('`enabled` debe ser true o false.', 400);
  }
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .update({ enabled: body.enabled })
    .eq('id', id)
    .is('virtual_job_id', null)
    .select(PUBLIC_COLUMNS);
  if (error) {
    throw dbError(error, 'No se pudo actualizar la sesión.');
  }
  if (!data?.length) {
    throw new ApiError('Sesión no encontrada.', 404);
  }
  return { api: data[0] };
}
/** Elimina una sesión que no está conectada: primero en OpenWA y después en el espejo. */
async function remove(db, server, body) {
  const row = await findApi(db, parseId(body.id));
  const path = `/${encodeURIComponent(row.session_id)}`;
  // El estado guardado puede estar viejo: manda el que diga OpenWA ahora.
  const session = await getSession(server, path);
  if (session?.status === 'ready') {
    throw new ApiError('La sesión está conectada: solo se pueden eliminar las que no lo están.', 409);
  }
  if (session) {
    const response = await openwa(server, 'DELETE', path);
    if (!response.ok && response.status !== 404) {
      throw new ApiError(`OpenWA no pudo eliminar la sesión${await errorDetail(response)}.`, 502);
    }
  }
  const { error } = await db.database.from('whatsapp_apis').delete().eq('id', row.id);
  if (error) {
    throw dbError(error, 'La sesión se eliminó de OpenWA pero no del listado. Actualiza el listado.');
  }
  return { ok: true };
}
async function updateSettings(db, body) {
  const patch = { updated_at: new Date().toISOString() };
  for (const [field, min, max, unit] of [
    ['base_delay_ms', 1000, 600000, 'milisegundos'],
    ['jitter_ms', 0, 600000, 'milisegundos'],
    ['worker_budget_seconds', 5, 30, 'segundos'],
    ['keepalive_after_days', 3, 14, 'días'],
  ]) {
    if (body[field] !== undefined) {
      const value = body[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new ApiError(`\`${field}\` debe ser un entero entre ${min} y ${max} (${unit}).`, 400);
      }
      patch[field] = value;
    }
  }
  if (body.keepalive_enabled !== undefined) {
    if (typeof body.keepalive_enabled !== 'boolean') {
      throw new ApiError('`keepalive_enabled` debe ser true o false.', 400);
    }
    patch.keepalive_enabled = body.keepalive_enabled;
  }
  for (const field of ['window_start', 'window_end']) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'string' || !TIME_PATTERN.test(body[field])) {
        throw new ApiError(`\`${field}\` debe tener el formato HH:MM.`, 400);
      }
      patch[field] = body[field];
    }
  }
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== 'string' || !isTimeZone(body.timezone)) {
      throw new ApiError('`timezone` no es una zona horaria válida (ej. America/Guayaquil).', 400);
    }
    patch.timezone = body.timezone;
  }
  if (Object.keys(patch).length === 1) {
    throw new ApiError('No hay nada que actualizar.', 400);
  }
  const { error } = await db.database.from('whatsapp_settings').update(patch).eq('id', true);
  if (error) {
    throw dbError(error, 'No se pudo guardar la configuración.');
  }
  const { data, error: readError } = await db.database.rpc('get_whatsapp_settings');
  if (readError) {
    throw dbError(readError, 'No se pudo leer la configuración.');
  }
  return { settings: Array.isArray(data) ? data[0] : data };
}
// ---------------------------------------------------------------------------
// OpenWA
// ---------------------------------------------------------------------------
/** URL y API key del servidor OpenWA: solo existen como secrets. */
function openwaServer() {
  const url = (Deno.env.get('OPENWA_URL') ?? '').trim().replace(/\/+$/, '');
  const key = Deno.env.get('OPENWA_API_KEY');
  if (!url || !key) {
    throw new ApiError('Faltan los secrets OPENWA_URL u OPENWA_API_KEY.', 500);
  }
  return { url, key };
}
/** Llama a `/api/sessions{path}` de OpenWA y devuelve la respuesta. Lanza un `ApiError` legible si no hay conexión o rechaza la key. */
async function openwa(server, method, path, body, timeoutMs = OPENWA_TIMEOUT_MS) {
  let response;
  try {
    response = await fetch(`${server.url}/api/sessions${path}`, {
      method,
      headers: {
        'X-API-Key': server.key,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
  catch {
    throw new ApiError('No se pudo contactar el servidor OpenWA.', 502);
  }
  if (response.status === 401 || response.status === 403) {
    throw new ApiError('OpenWA rechazó la API key o no tiene permisos suficientes (secret OPENWA_API_KEY).', 502);
  }
  return response;
}
/** La sesión tal como la devuelve OpenWA, o `null` si ya no existe. */
async function getSession(server, path) {
  const response = await openwa(server, 'GET', path);
  if (response.status === 404) {
    return null;
  }
  const session = response.ok ? await response.json().catch(() => null) : null;
  if (typeof session?.status !== 'string') {
    throw new ApiError(`OpenWA respondió ${response.status} al consultar la sesión.`, 502);
  }
  return session;
}
/** Columnas del espejo que salen de una sesión de OpenWA. */
function sessionColumns(session) {
  const columns = {
    status: session.status,
    phone: typeof session.phone === 'string' ? session.phone : null,
    last_error: typeof session.lastError === 'string' ? session.lastError : null,
    status_checked_at: new Date().toISOString(),
  };
  // Con una respuesta sin `id` no se tocan `session_id` ni `name`.
  if (typeof session.id === 'string') {
    columns.session_id = session.id;
    columns.name = String(session.name || session.id).slice(0, 100);
  }
  return columns;
}
/** `: <mensaje de OpenWA>` (`message` puede ser un texto o una lista) o el código HTTP, para completar un error. */
async function errorDetail(response) {
  const raw = await response.text().catch(() => '');
  let message = '';
  try {
    const value = JSON.parse(raw)?.message;
    message = Array.isArray(value) ? value.join('; ') : typeof value === 'string' ? value : '';
  }
  catch {
    // No era JSON: basta con el código HTTP.
  }
  return `: ${message.replace(/\s+/g, ' ').trim().slice(0, 200) || `respondió ${response.status}`}`;
}
// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function parseId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new ApiError('`id` debe ser un UUID.', 400);
  }
  return value;
}
async function findApi(db, id) {
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .select('id, session_id')
    .eq('id', id)
    .is('virtual_job_id', null);
  if (error) {
    throw dbError(error, 'No se pudo leer la sesión.');
  }
  if (!data?.length) {
    throw new ApiError('Sesión no encontrada.', 404);
  }
  return data[0];
}
function isDuplicate(error) {
  return error.code === '23505' || /duplicate|unique/i.test(error.message ?? '');
}
function dbError(error, fallback) {
  console.error('whatsapp-apis db error', error);
  return new ApiError(fallback, 502);
}
function isTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  }
  catch {
    return false;
  }
}
function bearer(req) {
  const header = req.headers.get('Authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}
async function userId(req, baseUrl) {
  const { data } = await createClient({ baseUrl, accessToken: bearer(req) }).auth.getCurrentUser();
  return data?.user?.id ?? null;
}
async function isLoggedIn(req, baseUrl) {
  return bearer(req) !== '' && (await userId(req, baseUrl)) !== null;
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

module.exports = handler;
