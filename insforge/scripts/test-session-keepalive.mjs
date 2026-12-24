// Prueba offline de la edge function `session-keepalive`: la carga igual que el runtime (`new Function`)
// con un OpenWA y una base de datos falsos. No necesita credenciales ni red.
//
//   node insforge/scripts/test-session-keepalive.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../functions/session-keepalive.js', import.meta.url), 'utf8');

// --- OpenWA falso: todas las sesiones están conectadas; registra los mensajes enviados -----------
const sent = [];
let sendStatus = 200;
globalThis.fetch = async (url, init = {}) => {
  const { pathname } = new URL(url);
  const [id, action] = pathname.replace('/api/sessions', '').split('/').slice(1);
  if (action === 'messages') {
    const body = JSON.parse(init.body);
    sent.push({ session: decodeURIComponent(id), chatId: body.chatId, text: body.text });
    return new Response(JSON.stringify({ ok: true }), { status: sendStatus });
  }
  return new Response(JSON.stringify({ id, status: 'ready', phone: state.phones[id] }), { status: 200 });
};

// --- Base de datos falsa ---------------------------------------------------------------------------
const state = { phones: {}, due: {}, enabled: true, inWindow: true, broadcastActive: false, cooldown: false };
const done = [];
const sessionIds = () => Object.keys(state.phones);
const createClient = ({ accessToken }) => ({
  auth: { getCurrentUser: async () => ({ data: { user: accessToken === 'user-token' ? { id: 'user-1' } : null } }) },
  database: {
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        update: () => builder,
        then: (resolve) => resolve({ data: sessionIds().map((s) => ({ id: s, name: s, session_id: s })), error: null }),
      };
      return builder;
    },
    rpc: async (name, args) => {
      if (name === 'wa_keepalive_request') {
        return { data: state.cooldown ? { status: 'cooldown', retry_after_seconds: 600 } : { status: 'ok' }, error: null };
      }
      if (name === 'wa_keepalive_due') {
        return {
          data: {
            enabled: state.enabled,
            in_window: state.inWindow,
            broadcast_active: state.broadcastActive,
            base_delay_ms: 0,
            jitter_ms: 0,
            apis: sessionIds().map((s) => ({ id: s, name: s, session_id: s, phone: state.phones[s], due: !!state.due[s] })),
          },
          error: null,
        };
      }
      if (name === 'wa_keepalive_done') {
        done.push(args);
        return { data: null, error: null };
      }
      throw new Error(`rpc inesperada: ${name}`);
    },
  },
});

// --- Carga y llamada ---------------------------------------------------------------------------
const env = {
  API_KEY: 'admin',
  INSFORGE_BASE_URL: 'http://insforge.test',
  WORKER_SECRET: 'secreto',
  OPENWA_URL: 'http://openwa.test/',
  OPENWA_API_KEY: 'owa-key',
};
const module = { exports: {} };
new Function('exports', 'module', 'createClient', 'Deno', code)(module.exports, module, createClient, { env: { get: (key) => env[key] } });
async function call(headers, body = {}) {
  const response = await module.exports(
    new Request('http://insforge.test/functions/session-keepalive', { method: 'POST', headers, body: JSON.stringify(body) }),
  );
  return { status: response.status, ...(await response.json()) };
}
const cron = { 'x-worker-secret': 'secreto' };
const user = { Authorization: 'Bearer user-token' };
function reset(phones, due) {
  sent.length = 0;
  done.length = 0;
  sendStatus = 200;
  Object.assign(state, { phones, due, enabled: true, inWindow: true, broadcastActive: false, cooldown: false });
}

// Autenticación: sin credenciales, secret equivocado o anon key → 401.
reset({ a: '593111', b: '593222' }, { a: true });
assert.equal((await call({})).status, 401);
assert.equal((await call({ 'x-worker-secret': 'otro' })).status, 401);
assert.equal((await call({ Authorization: 'Bearer anon-key' })).status, 401);

// Anillo de 3 sesiones: solo las vencidas envían, cada una a la siguiente (c → a cierra el anillo).
reset({ a: '+593 111', b: '593222', c: '593333' }, { a: true, c: true });
let result = await call(cron);
assert.deepEqual([result.status, result.sent, result.failed, result.pending], [200, 2, 0, 0]);
assert.deepEqual(sent.map((m) => [m.session, m.chatId]), [['a', '593222@c.us'], ['c', '593111@c.us']]);
assert.ok(sent.every((m) => m.text.length > 0));
assert.deepEqual(done.map((d) => [d.p_api_id, d.p_ok]), [['a', true], ['c', true]]);

// Con 2 sesiones se escriben entre sí; con 1 no hay pareja.
reset({ a: '593111', b: '593222' }, { a: true, b: true });
await call(cron);
assert.deepEqual(sent.map((m) => [m.session, m.chatId]), [['a', '593222@c.us'], ['b', '593111@c.us']]);
reset({ a: '593111' }, { a: true });
result = await call(cron);
assert.equal(result.skipped, 'not_enough_sessions');
assert.equal(sent.length, 0);

// Nada vencido → no envía.
reset({ a: '593111', b: '593222' }, {});
result = await call(cron);
assert.deepEqual([result.sent, result.pending], [0, 0]);
assert.equal(sent.length, 0);

// Cron: respeta deshabilitado, franja horaria y envíos masivos en curso. Manual: los ignora.
for (const [flag, skipped] of [['enabled', 'disabled'], ['inWindow', 'outside_window'], ['broadcastActive', 'broadcast_active']]) {
  reset({ a: '593111', b: '593222' }, { a: true });
  state[flag] = flag === 'broadcastActive';
  result = await call(cron);
  assert.equal(result.skipped, skipped, flag);
  assert.equal(sent.length, 0);
  result = await call(user, { manual: true });
  assert.equal(result.sent, 1, `manual ignora ${flag}`);
}

// Manual dentro del enfriamiento → 429 sin enviar nada.
reset({ a: '593111', b: '593222' }, { a: true });
state.cooldown = true;
result = await call(user, { manual: true });
assert.equal(result.status, 429);
assert.equal(result.retry_after_seconds, 600);
assert.equal(sent.length, 0);

// Un fallo de OpenWA se registra y la sesión sigue vencida (no se marca como hecha).
reset({ a: '593111', b: '593222' }, { a: true });
sendStatus = 500;
result = await call(cron);
assert.deepEqual([result.sent, result.failed], [0, 1]);
assert.equal(done[0].p_ok, false);
assert.match(done[0].p_error, /500/);

console.log('session-keepalive: OK');
