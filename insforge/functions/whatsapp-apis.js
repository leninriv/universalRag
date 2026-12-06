/**
 * Edge function `whatsapp-apis` (runtime de funciones de InsForge OSS: JavaScript plano, `module.exports`, sin `import`).
 *
 * POST /functions/whatsapp-apis
 * Authorization: Bearer <token de un usuario con sesión iniciada>
 * Body: { "action": "create" | "update" | "delete" | "test" | "refresh" | "update-settings", ... }
 *
 * Gestiona las APIs de WhatsApp (sesiones de un servidor OpenWA). La API key solo vive en
 * `public.whatsapp_apis`: esta función la lee y la escribe, pero nunca la devuelve. El listado lo
 * leen los clientes con la RPC `list_whatsapp_apis()`.
 *
 *  - create          { name, base_url, session_id, api_key }   Valida contra OpenWA y guarda.
 *  - update          { id, name?, base_url?, session_id?, api_key?, enabled? }
 *                    Si cambia la conexión (URL, sesión o key) se vuelve a validar.
 *  - delete          { id }
 *  - test            { base_url, session_id, api_key } | { id [, api_key] }   Solo prueba, no guarda.
 *  - refresh         {}                                          Actualiza el estado de todas las APIs.
 *  - update-settings { base_delay_ms?, jitter_ms?, window_start?, window_end?, timezone? }
 *
 * Responde { api } (create/update/test) con la API sin key, { apis } (refresh), { settings } o { ok }.
 * Estado de OpenWA (`GET /api/sessions/{id}`): ready = conectada.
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
const OPENWA_TIMEOUT_MS = 10_000;
/** Columnas que se devuelven al cliente: nunca `api_key`. */
const PUBLIC_COLUMNS = 'id, name, base_url, session_id, enabled, status, phone, status_checked_at, last_error, created_at';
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
      case 'create':
        return json(await create(db, body, await userId(req, baseUrl)), 201);
      case 'update':
        return json(await update(db, body));
      case 'delete':
        return json(await remove(db, body));
      case 'test':
        return json(await test(db, body));
      case 'refresh':
        return json(await refresh(db));
      case 'update-settings':
        return json(await updateSettings(db, body));
      default:
        return json({ error: '`action` debe ser create, update, delete, test, refresh o update-settings.' }, 400);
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
async function create(db, body, createdBy) {
  const name = requiredText(body.name, 'name', 100);
  const connection = parseConnection(body);
  const state = await checkSession(connection);
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .insert([{ name, ...connection, created_by: createdBy, ...stateColumns(state) }])
    .select(PUBLIC_COLUMNS);
  if (error) {
    throw dbError(error, 'No se pudo guardar la API.');
  }
  return { api: publicApi(data?.[0]) };
}
async function update(db, body) {
  const id = parseId(body.id);
  const current = await findApi(db, id);
  const patch = {};
  if (body.name !== undefined) {
    patch.name = requiredText(body.name, 'name', 100);
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') {
      throw new ApiError('`enabled` debe ser true o false.', 400);
    }
    patch.enabled = body.enabled;
  }
  // Un campo de conexión vacío significa "sin cambios" (p. ej. la key, que el formulario no conoce).
  const changes = definedOnly(body);
  const connectionChanged = ['base_url', 'session_id', 'api_key'].some((field) => changes[field] !== undefined);
  if (connectionChanged) {
    const connection = parseConnection({ ...current, ...changes });
    Object.assign(patch, connection, stateColumns(await checkSession(connection)));
  }
  if (Object.keys(patch).length === 0) {
    throw new ApiError('No hay nada que actualizar.', 400);
  }
  const { data, error } = await db.database.from('whatsapp_apis').update(patch).eq('id', id).select(PUBLIC_COLUMNS);
  if (error) {
    throw dbError(error, 'No se pudo actualizar la API.');
  }
  return { api: publicApi(data?.[0]) };
}
async function remove(db, body) {
  const id = parseId(body.id);
  const { data, error } = await db.database.from('whatsapp_apis').delete().eq('id', id).select('id');
  if (error) {
    throw dbError(error, 'No se pudo eliminar la API.');
  }
  if (!data?.length) {
    throw new ApiError('API no encontrada.', 404);
  }
  return { ok: true };
}
/** Prueba una conexión sin guardarla. Con `id` usa la key guardada si no se envía una nueva. */
async function test(db, body) {
  const stored = body.id !== undefined ? await findApi(db, parseId(body.id)) : {};
  const connection = parseConnection({ ...stored, ...definedOnly(body) });
  const state = await checkSession(connection);
  return { api: { status: state.status, phone: state.phone } };
}
/** Vuelve a consultar el estado de cada API (las que no responden quedan `unreachable`). */
async function refresh(db) {
  const { data: rows, error } = await db.database.from('whatsapp_apis').select('id, base_url, session_id, api_key');
  if (error) {
    throw dbError(error, 'No se pudo leer las APIs.');
  }
  await Promise.all((rows ?? []).map(async (row) => {
    let columns;
    try {
      columns = stateColumns(await checkSession(row));
    }
    catch (e) {
      columns = {
        status: e instanceof ApiError && e.httpStatus === 404 ? 'failed' : 'unreachable',
        last_error: e instanceof Error ? e.message : 'Error desconocido.',
        status_checked_at: new Date().toISOString(),
      };
    }
    await db.database.from('whatsapp_apis').update(columns).eq('id', row.id);
  }));
  const { data: apis, error: listError } = await db.database.from('whatsapp_apis').select(PUBLIC_COLUMNS).order('created_at');
  if (listError) {
    throw dbError(listError, 'No se pudo leer las APIs.');
  }
  return { apis: (apis ?? []).map(publicApi) };
}
async function updateSettings(db, body) {
  const patch = { updated_at: new Date().toISOString() };
  for (const [field, min, max] of [
    ['base_delay_ms', 1000, 600000],
    ['jitter_ms', 0, 600000],
  ]) {
    if (body[field] !== undefined) {
      const value = body[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new ApiError(`\`${field}\` debe ser un entero entre ${min} y ${max} (milisegundos).`, 400);
      }
      patch[field] = value;
    }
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
/** Consulta `GET /api/sessions/{id}`. Lanza un `ApiError` legible si la API no sirve. */
async function checkSession(connection) {
  let response;
  try {
    response = await fetch(`${connection.base_url}/api/sessions/${encodeURIComponent(connection.session_id)}`, {
      headers: { 'X-API-Key': connection.api_key, Accept: 'application/json' },
      signal: AbortSignal.timeout(OPENWA_TIMEOUT_MS),
    });
  }
  catch {
    throw new ApiError('No se pudo contactar el servidor OpenWA. Revisa la URL.', 502);
  }
  if (response.status === 401 || response.status === 403) {
    throw new ApiError('OpenWA rechazó la API key.', 422);
  }
  if (response.status === 404) {
    throw new ApiError('La sesión no existe en ese servidor OpenWA.', 404);
  }
  if (!response.ok) {
    throw new ApiError(`OpenWA respondió ${response.status}.`, 502);
  }
  const session = await response.json().catch(() => null);
  if (!session || typeof session.status !== 'string') {
    throw new ApiError('La respuesta de OpenWA no es válida. Revisa la URL.', 502);
  }
  return { status: session.status, phone: typeof session.phone === 'string' ? session.phone : null };
}
/** La API key nunca sale del servidor: aunque la consulta ya no la pide, se descarta por si acaso. */
function publicApi(row) {
  if (!row) {
    return row;
  }
  const { api_key: _apiKey, ...rest } = row;
  return rest;
}

function stateColumns(state) {
  return { status: state.status, phone: state.phone, last_error: null, status_checked_at: new Date().toISOString() };
}
function parseConnection(source) {
  const baseUrl = requiredText(source.base_url, 'base_url', 300).replace(/\/+$/, '');
  let url;
  try {
    url = new URL(baseUrl);
  }
  catch {
    throw new ApiError('`base_url` no es una URL válida (ej. https://openwa.midominio.com).', 400);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new ApiError('`base_url` debe empezar con http:// o https://.', 400);
  }
  if (isInternalHost(url.hostname)) {
    throw new ApiError('`base_url` no puede apuntar a una dirección interna.', 400);
  }
  return {
    base_url: baseUrl,
    session_id: requiredText(source.session_id, 'session_id', 200),
    api_key: requiredText(source.api_key, 'api_key', 500),
  };
}
/** Evita que la función se use para llamar a servicios internos (localhost, redes privadas). */
function isInternalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    /^(127|10|0)\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/.test(host));
}
function requiredText(value, field, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) {
    throw new ApiError(`\`${field}\` es obligatorio (máx. ${max} caracteres).`, 400);
  }
  return text;
}
function parseId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new ApiError('`id` debe ser un UUID.', 400);
  }
  return value;
}
function definedOnly(body) {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== ''));
}
async function findApi(db, id) {
  const { data, error } = await db.database.from('whatsapp_apis').select('id, base_url, session_id, api_key').eq('id', id);
  if (error) {
    throw dbError(error, 'No se pudo leer la API.');
  }
  if (!data?.length) {
    throw new ApiError('API no encontrada.', 404);
  }
  return data[0];
}
function dbError(error, fallback) {
  console.error('whatsapp-apis db error', error);
  if (error.code === '23505' || /duplicate|unique/i.test(error.message ?? '')) {
    return new ApiError('Ya existe una API con esa URL y sesión.', 409);
  }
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
