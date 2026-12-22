/**
 * Edge function `session-keepalive` (runtime de funciones de InsForge OSS: JavaScript plano, `module.exports`, sin `import`).
 *
 * OpenWA caduca las sesiones de WhatsApp tras ~15 días sin comunicación. Esta función hace que las sesiones
 * conectadas se escriban entre sí (anillo A→B→C→A): cada sesión "vencida" envía un saludo corto a la siguiente
 * sesión conectada, lo que reinicia su contador. Una sesión está vencida si lleva `keepalive_after_days` días
 * (def. 13) sin actividad (`whatsapp_apis.last_activity_at`: mensaje masivo enviado, keep-alive o vinculación) o si
 * un usuario pidió el keep-alive a mano y aún no se le envió.
 *
 * POST /functions/session-keepalive
 *
 *  a) Cron (cada hora): header `x-worker-secret: <secret WORKER_SECRET>`.
 *       npx insforge schedules create --name session-keepalive --cron "0 * * * *" \
 *         --url https://insforge.admin.ocatgon.dpdns.org/functions/session-keepalive --method POST \
 *         --headers '{"x-worker-secret":"<WORKER_SECRET>"}'
 *     Solo actúa si `keepalive_enabled`, dentro de la franja horaria diaria y si no hay envíos masivos en cola
 *     (esos ya generan actividad).
 *  b) Manual: `Authorization: Bearer <token de un usuario>` y body `{ "manual": true }`. Todas las sesiones
 *     conectadas envían (ignora el umbral de días y la franja). Máximo un lanzamiento cada 30 minutos (429).
 *
 * Entre un envío y otro espera base + aleatorio (ajustes del ritmo de envío). La invocación trabaja hasta
 * `WORK_BUDGET_MS`; lo que no alcance queda marcado como pendiente y lo termina el cron.
 *
 * Responde { ok, sent, failed, pending } o { ok, skipped: <motivo> }.
 * Secrets: API_KEY, INSFORGE_BASE_URL, WORKER_SECRET, OPENWA_URL y OPENWA_API_KEY.
 */

/** Cliente con la API key de administrador (equivale a createAdminClient del SDK, que este runtime no inyecta). */
function adminClient({ baseUrl, apiKey }) {
  return createClient({ baseUrl, accessToken: apiKey, isServerMode: true });
}
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-worker-secret',
};
const OPENWA_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 15_000;
// El runtime corta a los 60 s: refresco de estados (10 s) + trabajo + un envío (15 s) < 60 s.
const WORK_BUDGET_MS = 30_000;
const MESSAGES = [
  'Hola',
  'Hola, ¿cómo estás?',
  'Buen día',
  'Todo bien por aquí',
  'Saludos',
  'Hola, ¿qué tal?',
  'Buenas',
  'Un saludo',
  'Hola, ¿todo bien?',
  '¡Hola! ¿Cómo va todo?',
];
async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Método no permitido. Usa POST.' }, 405);
  }
  const apiKey = Deno.env.get('API_KEY');
  const baseUrl = Deno.env.get('INSFORGE_BASE_URL');
  const secret = Deno.env.get('WORKER_SECRET');
  const server = {
    base_url: (Deno.env.get('OPENWA_URL') ?? '').trim().replace(/\/+$/, ''),
    api_key: Deno.env.get('OPENWA_API_KEY'),
  };
  if (!apiKey || !baseUrl || !secret || !server.base_url || !server.api_key) {
    return json({ error: 'Faltan los secrets API_KEY, INSFORGE_BASE_URL, WORKER_SECRET, OPENWA_URL u OPENWA_API_KEY.' }, 500);
  }
  // Cron (secret del worker) o un usuario con sesión (lanzamiento manual).
  const workerSecret = req.headers.get('x-worker-secret');
  let manual = false;
  if (workerSecret !== null) {
    if (!safeEqual(workerSecret, secret)) {
      return json({ error: 'No autorizado.' }, 401);
    }
  }
  else {
    if (!(await isLoggedIn(req, baseUrl))) {
      return json({ error: 'No autorizado: inicia sesión y envía tu token de acceso.' }, 401);
    }
    manual = true;
  }
  const db = adminClient({ baseUrl, apiKey });
  const startedAt = Date.now();
  try {
    if (manual) {
      const request = await rpc(db, 'wa_keepalive_request');
      if (request?.status === 'cooldown') {
        const minutes = Math.ceil((request.retry_after_seconds ?? 60) / 60);
        return json({
          error: `Ya se lanzó hace poco. Vuelve a intentarlo en ${minutes} min.`,
          retry_after_seconds: request.retry_after_seconds,
        }, 429);
      }
    }
    await refreshStatuses(db, server);
    const state = await rpc(db, 'wa_keepalive_due');
    if (!state?.enabled && !manual) {
      return json({ ok: true, skipped: 'disabled' });
    }
    if (!manual && !state?.in_window) {
      return json({ ok: true, skipped: 'outside_window' });
    }
    if (!manual && state?.broadcast_active) {
      return json({ ok: true, skipped: 'broadcast_active' });
    }
    const apis = state?.apis ?? [];
    const due = apis.filter((api) => api.due);
    if (!due.length) {
      return json({ ok: true, sent: 0, failed: 0, pending: 0 });
    }
    if (apis.length < 2) {
      return json({ ok: true, skipped: 'not_enough_sessions', pending: due.length });
    }
    const stats = { sent: 0, failed: 0, pending: 0 };
    const deadline = startedAt + OPENWA_TIMEOUT_MS + WORK_BUDGET_MS;
    for (let i = 0; i < due.length; i++) {
      const api = due[i];
      if (Date.now() >= deadline) {
        stats.pending += due.length - i;
        break;
      }
      const target = nextInRing(apis, api);
      const result = await sendText({ ...server, session_id: api.session_id, name: api.name }, target.phone, randomMessage());
      await rpc(db, 'wa_keepalive_done', { p_api_id: api.id, p_ok: result.ok, p_error: result.error ?? null });
      stats[result.ok ? 'sent' : 'failed']++;
      if (i < due.length - 1) {
        const delay = (state.base_delay_ms ?? 8000) + Math.floor(Math.random() * ((state.jitter_ms ?? 7000) + 1));
        if (Date.now() + delay >= deadline) {
          stats.pending += due.length - i - 1;
          break;
        }
        await sleep(delay);
      }
    }
    return json({ ok: true, ...stats });
  }
  catch (error) {
    console.error('session-keepalive failed', error);
    return json({ error: 'El keep-alive falló. Revisa los logs.' }, 500);
  }
}
/** La siguiente sesión del anillo (ordenado por alta) después de `api`; nunca ella misma. */
function nextInRing(apis, api) {
  const index = apis.findIndex((item) => item.id === api.id);
  return apis[(index + 1) % apis.length];
}
function randomMessage() {
  return MESSAGES[Math.floor(Math.random() * MESSAGES.length)];
}
/** Envía un texto por OpenWA desde la sesión `api` al teléfono `phone`. */
async function sendText(api, phone, text) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) {
    return { ok: false, error: 'La sesión de destino no tiene teléfono.' };
  }
  try {
    const response = await fetch(`${api.base_url}/api/sessions/${encodeURIComponent(api.session_id)}/messages/send-text`, {
      method: 'POST',
      headers: { 'X-API-Key': api.api_key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: `${digits}@c.us`, text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (response.ok) {
      return { ok: true };
    }
    const detail = await errorDetail(response);
    console.error(`session-keepalive: OpenWA respondió ${response.status} (${api.name})`, detail);
    return { ok: false, error: `OpenWA respondió ${response.status}${detail ? `: ${detail}` : ''}` };
  }
  catch (error) {
    console.error(`session-keepalive: no se pudo contactar OpenWA (${api.name})`, error);
    return {
      ok: false,
      error: error?.name === 'TimeoutError'
        ? `OpenWA no respondió en ${SEND_TIMEOUT_MS / 1000} s.`
        : 'No se pudo contactar el servidor OpenWA.',
    };
  }
}
// ---------------------------------------------------------------------------
// Estado de las sesiones (igual que en `broadcast-worker`)
// ---------------------------------------------------------------------------
/** Consulta `GET /api/sessions/{id}` de cada API real habilitada y guarda el estado. */
async function refreshStatuses(db, server) {
  const { data, error } = await db.database
    .from('whatsapp_apis')
    .select('id, name, session_id')
    .eq('enabled', true)
    .is('virtual_job_id', null);
  if (error) {
    throw new Error(error.message);
  }
  await Promise.all((data ?? []).map(async (api) => {
    const columns = await checkSession({ ...api, ...server });
    await db.database.from('whatsapp_apis').update(columns).eq('id', api.id);
  }));
}
async function checkSession(api) {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetch(`${api.base_url}/api/sessions/${encodeURIComponent(api.session_id)}`, {
      headers: { 'X-API-Key': api.api_key, Accept: 'application/json' },
      signal: AbortSignal.timeout(OPENWA_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      return { status: 'failed', last_error: 'OpenWA rechazó la API key.', status_checked_at: checkedAt };
    }
    if (response.status === 404) {
      return { status: 'failed', last_error: 'La sesión no existe en OpenWA.', status_checked_at: checkedAt };
    }
    if (!response.ok) {
      return { status: 'unreachable', last_error: `OpenWA respondió ${response.status}.`, status_checked_at: checkedAt };
    }
    const session = await response.json().catch(() => null);
    if (!session || typeof session.status !== 'string') {
      return { status: 'unreachable', last_error: 'Respuesta de OpenWA no válida.', status_checked_at: checkedAt };
    }
    return {
      status: session.status,
      phone: typeof session.phone === 'string' ? session.phone : null,
      last_error: null,
      status_checked_at: checkedAt,
    };
  }
  catch {
    return { status: 'unreachable', last_error: 'No se pudo contactar el servidor OpenWA.', status_checked_at: checkedAt };
  }
}
// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
async function rpc(db, name, args) {
  const { data, error } = await db.database.rpc(name, args);
  if (error) {
    throw new Error(`${name}: ${error.message}`);
  }
  return (Array.isArray(data) ? data[0] : data) ?? null;
}
/** Texto del error de OpenWA (`message` puede ser un texto o una lista), recortado. */
async function errorDetail(response) {
  const raw = await response.text().catch(() => '');
  let message = raw;
  try {
    const body = JSON.parse(raw);
    const value = body?.message ?? body?.error;
    message = Array.isArray(value) ? value.join('; ') : typeof value === 'string' ? value : raw;
  }
  catch {
    // No era JSON: se usa el texto tal cual.
  }
  return message.replace(/\s+/g, ' ').trim().slice(0, 200);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
/** Comparación sin cortocircuito para no filtrar el secret por tiempos de respuesta. */
function safeEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
function bearer(req) {
  const header = req.headers.get('Authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}
/** Solo un usuario con sesión: el anon key y la API key no tienen usuario y se rechazan. */
async function isLoggedIn(req, baseUrl) {
  const token = bearer(req);
  if (!token) {
    return false;
  }
  const { data } = await createClient({ baseUrl, accessToken: token }).auth.getCurrentUser();
  return (data?.user?.id ?? null) !== null;
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

module.exports = handler;
