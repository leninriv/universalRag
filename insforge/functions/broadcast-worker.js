/**
 * Edge function `broadcast-worker` (runtime de funciones de InsForge OSS: JavaScript plano, `module.exports`, sin `import`).
 *
 * POST /functions/broadcast-worker
 * Header: x-worker-secret: <secret WORKER_SECRET>      (no usa el token de un usuario)
 *
 * Envía los mensajes en cola de los envíos masivos. Lo invoca un schedule de InsForge cada minuto:
 *
 *   npx insforge schedules create --name broadcast-worker --cron "1 minute" \
 *     --url https://insforge.admin.ocatgon.dpdns.org/functions/broadcast-worker --method POST \
 *     --headers '{"x-worker-secret":"<WORKER_SECRET>"}'
 *
 * Envíos simulados (para probar cola, delays y volumen): usan sesiones virtuales propias, ignoran la franja y
 * NUNCA llaman a OpenWA; `simulateSend` espera la demora configurada y sortea el resultado.
 *
 * En cada invocación:
 *  1. `wa_sweep()`: cierra envíos terminados y marca `unconfirmed` lo que quedó a medias.
 *  2. Refresca el estado de las sesiones de OpenWA (ready = conectada).
 *  3. Si hay mensajes en cola (reales dentro de la franja horaria, o simulados), cada API conectada trabaja en
 *     paralelo durante `whatsapp_settings.worker_budget_seconds` (por defecto 20 s; las sesiones virtuales, 55 s): toma un mensaje (`wa_claim_message`), lo envía y registra el resultado
 *     (`wa_finish_message`), que fija cuándo le toca de nuevo (espera base + aleatorio). Ese reloj vive
 *     en la base de datos (`whatsapp_apis.next_send_at`), así que el ritmo continúa en la siguiente
 *     invocación sin perderse.
 *
 * Failover: si una sesión se cae, su mensaje vuelve a la cola sin gastar intento y la API queda
 * `disconnected`/`unreachable`/`failed`; las demás APIs siguen tomando mensajes. La excepción es un envío sin
 * respuesta a tiempo: pudo salir, así que queda `unconfirmed` y no se reenvía.
 *
 * Secrets: API_KEY, INSFORGE_BASE_URL, WORKER_SECRET, OPENWA_URL y OPENWA_API_KEY (el único servidor OpenWA,
 * el mismo de `whatsapp-apis`).
 */

/** Cliente con la API key de administrador (equivale a createAdminClient del SDK, que este runtime no inyecta). */
function adminClient({ baseUrl, apiKey }) {
  return createClient({ baseUrl, accessToken: apiKey, isServerMode: true });
}
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-worker-secret',
};
const OPENWA_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 20_000;
// El runtime corta cada función a los 60 s: refresco (10 s) + presupuesto (máx. 30 s en la BD) + un envío (20 s).
const DEFAULT_BUDGET_SECONDS = 20;
// Las sesiones virtuales no envían nada, así que pueden trabajar casi todo el minuto. A los 56 s se recorta la
// demora simulada para registrar el resultado antes de que el runtime corte la función.
const SIMULATION_BUDGET_MS = 55_000;
const SIMULATION_HARD_LIMIT_MS = 56_000;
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
  // Todas las sesiones son del mismo servidor OpenWA: su conexión sale de los secrets, no de la tabla.
  const server = {
    base_url: (Deno.env.get('OPENWA_URL') ?? '').trim().replace(/\/+$/, ''),
    api_key: Deno.env.get('OPENWA_API_KEY'),
  };
  if (!apiKey || !baseUrl || !secret || !server.base_url || !server.api_key) {
    return json({ error: 'Faltan los secrets API_KEY, INSFORGE_BASE_URL, WORKER_SECRET, OPENWA_URL u OPENWA_API_KEY.' }, 500);
  }
  if (!safeEqual(req.headers.get('x-worker-secret') ?? '', secret)) {
    return json({ error: 'No autorizado.' }, 401);
  }
  const db = adminClient({ baseUrl, apiKey });
  const startedAt = Date.now();
  try {
    const deadline = startedAt + (await budgetSeconds(db)) * 1000;
    await rpc(db, 'wa_sweep');
    await refreshStatuses(db, server);
    const pending = await rpc(db, 'wa_pending');
    const queued = pending?.queued ?? 0;
    const simulated = pending?.simulated_queued ?? 0;
    const inWindow = pending?.in_window ?? false;
    if (!simulated && !(queued && inWindow)) {
      return json({ ok: true, queued, simulated_queued: simulated, in_window: inWindow, processed: 0 });
    }
    const { data: apis, error } = await db.database
      .from('whatsapp_apis')
      .select('id, name, session_id, virtual_job_id')
      .eq('enabled', true)
      .eq('status', 'ready');
    if (error) {
      throw new Error(error.message);
    }
    const stats = { sent: 0, unconfirmed: 0, rejected: 0, failed: 0, requeued: 0 };
    await Promise.all((apis ?? []).map((api) => runApi(
      db,
      { ...api, ...server, hardLimit: startedAt + SIMULATION_HARD_LIMIT_MS },
      api.virtual_job_id ? startedAt + SIMULATION_BUDGET_MS : deadline,
      stats,
    )));
    await rpc(db, 'wa_sweep');
    return json({ ok: true, queued, simulated_queued: simulated, in_window: inWindow, apis: apis?.length ?? 0, ...stats });
  }
  catch (error) {
    console.error('broadcast-worker failed', error);
    return json({ error: 'El worker falló. Revisa los logs.' }, 500);
  }
}
// ---------------------------------------------------------------------------
// Una API: toma y envía mensajes respetando su reloj hasta agotar el tiempo de la invocación
// ---------------------------------------------------------------------------
async function runApi(db, api, deadline, stats) {
  while (Date.now() < deadline) {
    const claim = await rpc(db, 'wa_claim_message', { p_api_id: api.id });
    if (!claim || claim.status === 'blocked' || claim.status === 'idle') {
      return;
    }
    if (claim.status === 'wait') {
      const wait = claim.wait_ms ?? 0;
      if (Date.now() + wait >= deadline) {
        return; // le toca en la siguiente invocación
      }
      await sleep(wait + 50);
      continue;
    }
    if (claim.status !== 'claimed' || !claim.message_id || !claim.phone || !claim.text) {
      return;
    }
    // Una sesión virtual jamás llega a OpenWA, venga lo que venga en el mensaje.
    const result = claim.simulation || api.virtual_job_id
      ? await simulateSend(claim.simulation, api.hardLimit)
      : await sendText(api, claim.phone, claim.text);
    await rpc(db, 'wa_finish_message', {
      p_message_id: claim.message_id,
      p_outcome: result.outcome,
      p_error: result.error ?? null,
      p_api_status: result.apiStatus ?? null,
      p_api_error: result.apiError ?? null,
    });
    if (result.outcome === 'requeue') {
      stats.requeued++;
      return; // la API ya no está conectada: que sigan las demás
    }
    stats[result.outcome]++;
  }
}
/** Imita un envío: espera la demora de respuesta (±30 %) y sortea el resultado según los porcentajes. */
async function simulateSend(simulation, hardLimit) {
  const responseMs = simulation?.response_ms ?? 0;
  if (responseMs > 0) {
    await sleep(Math.max(0, Math.min(Math.round(responseMs * (0.7 + Math.random() * 0.6)), hardLimit - Date.now())));
  }
  let roll = Math.random() * 100;
  for (const [outcome, percent, error] of [
    ['unconfirmed', simulation?.unconfirmed_pct, 'Simulación: OpenWA respondió 500.'],
    ['rejected', simulation?.rejected_pct, 'Simulación: número rechazado.'],
    ['failed', simulation?.failed_pct, 'Simulación: OpenWA respondió 429.'],
  ]) {
    roll -= percent ?? 0;
    if (roll < 0) {
      return { outcome, error };
    }
  }
  return { outcome: 'sent' };
}
/** Envía un texto por OpenWA y clasifica la respuesta. */
async function sendText(api, phone, text) {
  let response;
  try {
    response = await fetch(`${api.base_url}/api/sessions/${encodeURIComponent(api.session_id)}/messages/send-text`, {
      method: 'POST',
      headers: { 'X-API-Key': api.api_key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: `${phone}@c.us`, text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  }
  catch (error) {
    console.error(`broadcast-worker: no se pudo contactar OpenWA (${api.name})`, error);
    if (error?.name === 'TimeoutError') {
      // La petición pudo llegar y el mensaje enviarse: reencolarlo lo duplicaría. La sesión se aparta
      // hasta que el refresco de la siguiente invocación la vea conectada.
      return {
        outcome: 'unconfirmed',
        error: `OpenWA no respondió en ${SEND_TIMEOUT_MS / 1000} s: no se pudo confirmar.`,
        apiStatus: 'unreachable',
        apiError: 'OpenWA tardó demasiado en responder.',
      };
    }
    return {
      outcome: 'requeue',
      apiStatus: 'unreachable',
      apiError: 'No se pudo contactar el servidor OpenWA.',
    };
  }
  if (response.ok) {
    return { outcome: 'sent' };
  }
  const detail = await errorDetail(response);
  console.error(`broadcast-worker: OpenWA respondió ${response.status} (${api.name})`, detail);
  if (response.status >= 500) {
    // OpenWA a veces responde 500 aunque el mensaje se envía.
    return { outcome: 'unconfirmed', error: `OpenWA respondió ${response.status}${detail ? `: ${detail}` : ''}` };
  }
  if (response.status === 401 || response.status === 403) {
    return { outcome: 'requeue', apiStatus: 'failed', apiError: 'OpenWA rechazó la API key.' };
  }
  if (response.status === 404) {
    return { outcome: 'requeue', apiStatus: 'failed', apiError: 'La sesión ya no existe en OpenWA.' };
  }
  if (response.status === 400 && /session|not (active|ready|connected|started)|disconnect/i.test(detail)) {
    return { outcome: 'requeue', apiStatus: 'disconnected', apiError: detail || 'La sesión no está activa.' };
  }
  if (response.status === 408 || response.status === 429) {
    return { outcome: 'failed', error: `OpenWA respondió ${response.status}${detail ? `: ${detail}` : ''}` };
  }
  return { outcome: 'rejected', error: detail || `OpenWA rechazó el mensaje (${response.status}).` };
}
// ---------------------------------------------------------------------------
// Estado de las sesiones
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
/** Segundos de trabajo por invocación (ajuste de la pantalla de APIs). */
async function budgetSeconds(db) {
  const { data, error } = await db.database.from('whatsapp_settings').select('worker_budget_seconds');
  if (error) {
    throw new Error(error.message);
  }
  return data?.[0]?.worker_budget_seconds ?? DEFAULT_BUDGET_SECONDS;
}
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
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

module.exports = handler;
