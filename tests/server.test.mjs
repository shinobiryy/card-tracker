import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { authorization, runDue } from '../server/worker.js';

const APP = 'https://app.example';
const PHONE = 'https://web.push.apple.com/abc';
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function setup() {
  const store = new Map();
  return {
    store, APP_ORIGIN: APP, CONTACT: APP, VAPID_PUBLIC: 'pub', VAPID_PRIVATE: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
    DEVICES: {
      get: async (k, type) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null),
      put: async (k, v) => { store.set(k, v); },
      delete: async (k) => { store.delete(k); },
      list: async () => ({ keys: [...store.keys()].map((name) => ({ name })) }),
    },
  };
}
const post = (env, path, body, origin = APP) => worker.fetch(new Request(`https://push.example${path}`, { method: 'POST', headers: { Origin: origin }, body: typeof body === 'string' ? body : JSON.stringify(body) }), env);
const saved = (env) => [...env.store.values()].map((v) => JSON.parse(v));
async function withPush(status, work) {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, init }); return new Response(null, { status }); };
  try { await work(); } finally { globalThis.fetch = real; }
  return sent;
}

test('signs requests the way push services check them', async () => {
  const env = await setup();
  const [, token] = (await authorization(PHONE, env, 1e12)).match(/^vapid t=(.+), k=pub$/);
  const [head, body, sign] = token.split('.');
  assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, raw(sign), new TextEncoder().encode(`${head}.${body}`)));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(raw(body))), { aud: 'https://web.push.apple.com', exp: 1e9 + 43200, sub: APP });
});

test('stores only an address and times, and refuses anything else', async () => {
  const env = await setup();
  assert.equal((await post(env, '/sync', { endpoint: PHONE, times: [3, 1, 1], name: 'BDO' })).status, 200);
  assert.deepEqual(saved(env), [{ endpoint: PHONE, times: [1, 3] }]);
  assert.equal((await post(env, '/sync', { endpoint: PHONE, times: [1] }, 'https://evil.example')).status, 403);
  assert.equal((await post(env, '/sync', { endpoint: 'https://evil.example/x', times: [1] })).status, 400);
  assert.equal((await post(env, '/sync', { endpoint: 'https://web.push.apple.com.evil.example/x', times: [1] })).status, 400);
  assert.equal((await post(env, '/sync', { endpoint: PHONE, times: ['x'] })).status, 400);
  assert.equal((await post(env, '/sync', 'nope')).status, 400);
  assert.equal((await post(env, '/sync', 'null')).status, 400);
  assert.equal((await post(env, '/remove', { endpoint: PHONE })).status, 200);
  assert.equal(env.store.size, 0);
});

test('wakes a phone once per due time', async () => {
  const env = await setup();
  const now = 1e12;
  await post(env, '/sync', { endpoint: PHONE, times: [now - 60000, now + 60000] });
  const sent = await withPush(201, async () => { await runDue(env, now); await runDue(env, now); });
  assert.deepEqual(sent.map((s) => s.url), [PHONE]);
  assert.deepEqual(saved(env)[0].times, [now + 60000]);
});

test('retries hiccups, drops old times and removed apps', async () => {
  const env = await setup();
  const now = 1e12;
  await post(env, '/sync', { endpoint: PHONE, times: [now - 1000] });
  assert.equal((await withPush(500, () => runDue(env, now))).length, 1);
  assert.deepEqual(saved(env)[0].times, [now - 1000]);
  assert.equal((await withPush(201, () => runDue(env, now + 13 * 3600e3))).length, 0);
  assert.deepEqual(saved(env)[0].times, []);
  await post(env, '/sync', { endpoint: PHONE, times: [now - 1000] });
  await withPush(410, () => runDue(env, now));
  assert.equal(env.store.size, 0);
});
