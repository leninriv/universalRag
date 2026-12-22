// Prueba offline de la edge function `whatsapp-apis`: la carga igual que el runtime (`new Function`)
// con un OpenWA y una base de datos falsos. No necesita credenciales ni red.
//
//   node insforge/scripts/test-whatsapp-apis.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../functions/whatsapp-apis.js', import.meta.url), 'utf8');

// --- OpenWA falso: sesiones en memoria -------------------------------------------------------
const sessions = new Map();
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
globalThis.fetch = async (url, init = {}) => {
  assert.equal(init.headers['X-API-Key'], 'owa-key');
  const { origin, pathname } = new URL(url);
  assert.equal(origin, 'http://openwa.test');
  const [id, action] = pathname.replace('/api/sessions', '').split('/').slice(1);
  const method = init.method ?? 'GET';
  if (!id) {
    if (method === 'GET') return reply(200, [...sessions.values()]);
    const { name } = JSON.parse(init.body);
    if ([...sessions.values()].some((session) => session.name === name)) return reply(409, { message: 'exists' });
    sessions.set(`s-${name}`, { id: `s-${name}`, name, status: 'created', phone: null });
    return reply(201, sessions.get(`s-${name}`));
  }
  const session = sessions.get(id);
  if (!session) return reply(404, { message: 'Session not found' });
  if (action === 'start') session.status = 'qr_ready';
  if (action === 'qr') return reply(200, { qrCode: 'data:image/png;base64,AAAA', status: 'qr_ready' });
  if (method === 'DELETE') return sessions.delete(id) && reply(204);
  return reply(200, session);
};

// --- Base de datos falsa: solo lo que la función usa de `database.from('whatsapp_apis')` -------
const rows = [];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let nextId = 1;
function from() {
  let op = 'select';
  let payload;
  let filter = () => true;
  const run = () => {
    if (op === 'insert') {
      if (payload.some((item) => rows.some((row) => row.session_id === item.session_id))) {
        return { data: null, error: { code: '23505', message: 'duplicate key' } };
      }
      const created = payload.map((item) => ({ id: uuid(nextId++), enabled: true, ...item }));
      rows.push(...created);
      return { data: created, error: null };
    }
    const data = rows.filter(filter);
    if (op === 'update') data.forEach((row) => Object.assign(row, payload));
    if (op === 'delete') data.forEach((row) => rows.splice(rows.indexOf(row), 1));
    return { data, error: null };
  };
  const builder = {
    select: () => builder,
    order: () => builder,
    insert: (list) => ((op = 'insert'), (payload = list), builder),
    update: (patch) => ((op = 'update'), (payload = patch), builder),
    delete: () => ((op = 'delete'), builder),
    eq: (column, value) => {
      const previous = filter;
      filter = (row) => previous(row) && row[column] === value;
      return builder;
    },
    // `.is(columna, null)`: las filas sin ese valor (p. ej. sesiones que no son virtuales).
    is: (column, value) => {
      const previous = filter;
      filter = (row) => previous(row) && (row[column] ?? null) === value;
      return builder;
    },
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  };
  return builder;
}
const createClient = () => ({
  database: { from },
  auth: { getCurrentUser: async () => ({ data: { user: { id: 'user-1' } } }) },
});

// --- Carga y llamada ---------------------------------------------------------------------------
const env = { API_KEY: 'admin', INSFORGE_BASE_URL: 'http://insforge.test', OPENWA_URL: 'http://openwa.test/', OPENWA_API_KEY: 'owa-key' };
const module = { exports: {} };
new Function('exports', 'module', 'createClient', 'Deno', code)(module.exports, module, createClient, { env: { get: (key) => env[key] } });
async function call(body) {
  const response = await module.exports(
    new Request('http://insforge.test/functions/whatsapp-apis', {
      method: 'POST',
      headers: { Authorization: 'Bearer user-token' },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, ...(await response.json()) };
}
const row = (name) => rows.find((item) => item.name === name);

// refresh: el listado queda igual a OpenWA (agrega, actualiza y quita), conectadas o no.
sessions.set('s-ventas', { id: 's-ventas', name: 'ventas', status: 'ready', phone: '593999000111' });
sessions.set('s-soporte', { id: 's-soporte', name: 'soporte', status: 'disconnected', phone: null, lastError: 'logout' });
rows.push({ id: uuid(nextId++), enabled: false, session_id: 's-ventas', name: 'viejo', status: 'unknown' });
rows.push({ id: uuid(nextId++), enabled: true, session_id: 's-borrada', name: 'borrada', status: 'ready' });
let result = await call({ action: 'refresh' });
assert.equal(result.status, 200);
assert.deepEqual(result.apis.map((api) => [api.name, api.status, api.phone, api.enabled]).sort(), [
  ['soporte', 'disconnected', null, true],
  ['ventas', 'ready', '593999000111', false], // conserva el interruptor que ya tenía
]);
assert.equal(row('soporte').last_error, 'logout');

// create: valida el nombre antes de llamar a OpenWA y no admite repetidos.
assert.equal((await call({ action: 'create', name: 'con espacios' })).status, 400);
assert.equal(sessions.size, 2);
result = await call({ action: 'create', name: 'cobranzas' });
assert.equal(result.status, 201);
assert.equal(result.api.status, 'created');
assert.equal(row('cobranzas').created_by, 'user-1');
assert.equal((await call({ action: 'create', name: 'cobranzas' })).status, 409);

// connect: arranca la sesión recién creada y entrega el QR.
result = await call({ action: 'connect', id: row('cobranzas').id });
assert.equal(result.status, 200);
assert.equal(result.api.status, 'qr_ready');
assert.equal(result.qr, 'data:image/png;base64,AAAA');
assert.equal((await call({ action: 'connect', id: row('ventas').id })).qr, null);

// update: solo el interruptor.
assert.equal((await call({ action: 'update', id: row('soporte').id, enabled: false })).api.enabled, false);
assert.equal((await call({ action: 'update', id: row('soporte').id, name: 'x' })).status, 400);

// delete: nunca una sesión conectada, aunque el estado guardado diga otra cosa.
row('ventas').status = 'disconnected';
result = await call({ action: 'delete', id: row('ventas').id });
assert.equal(result.status, 409);
assert.ok(sessions.has('s-ventas') && row('ventas'));
// delete: una que no está conectada se va de OpenWA y del listado.
result = await call({ action: 'delete', id: row('cobranzas').id });
assert.deepEqual(result, { status: 200, ok: true });
assert.ok(!sessions.has('s-cobranzas') && !row('cobranzas'));
// delete: si ya no existe en OpenWA, solo se quita del listado.
sessions.delete('s-soporte');
assert.equal((await call({ action: 'delete', id: row('soporte').id })).status, 200);
assert.ok(!row('soporte'));

// Sin los secrets de OpenWA responde un error claro.
delete env.OPENWA_API_KEY;
result = await call({ action: 'refresh' });
assert.equal(result.status, 500);
assert.match(result.error, /OPENWA_URL u OPENWA_API_KEY/);

console.log('whatsapp-apis: OK');
