// Wakes phones at the times they asked for. It holds only an anonymous push
// address and a list of times. The phone writes the message itself, so no card
// names, amounts or dates of payment are ever sent here.
const PUSH_HOSTS = /^https:\/\/(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com)\//;
const MAX_DEVICES = 50;
const MAX_TIMES = 1000;
const LATE = 12 * 3600e3; // after this, a missed reminder is dropped

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (s) => new TextEncoder().encode(s);
const keyFor = async (endpoint) => b64(await crypto.subtle.digest('SHA-256', text(endpoint)));

export async function authorization(endpoint, env, now = Date.now()) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64(text(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.CONTACT })}`;
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(body));
  return `vapid t=${body}.${b64(sign)}, k=${env.VAPID_PUBLIC}`;
}

async function wake(endpoint, env) {
  const res = await fetch(endpoint, { method: 'POST', headers: { Authorization: await authorization(endpoint, env), TTL: '43200', Urgency: 'high', 'Content-Length': '0' } });
  return res.status;
}

async function handle(request, env) {
  if (request.method !== 'POST') return [404, 'Not found'];
  if (request.headers.get('Origin') !== env.APP_ORIGIN) return [403, 'Wrong site'];
  const raw = await request.text();
  if (raw.length > 40000) return [413, 'Too large'];
  let body;
  try { body = JSON.parse(raw); } catch { return [400, 'Bad request']; }
  const { endpoint, times } = body || {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !PUSH_HOSTS.test(endpoint)) return [400, 'Bad address'];
  const id = await keyFor(endpoint);

  switch (new URL(request.url).pathname) {
    case '/sync': {
      if (!Array.isArray(times) || times.length > MAX_TIMES || !times.every(Number.isSafeInteger)) return [400, 'Bad times'];
      if (!await env.DEVICES.get(id) && (await env.DEVICES.list()).keys.length >= MAX_DEVICES) return [429, 'Full'];
      await env.DEVICES.put(id, JSON.stringify({ endpoint, times: [...new Set(times)].sort((a, b) => a - b) }));
      return [200, 'Saved'];
    }
    case '/remove':
      await env.DEVICES.delete(id);
      return [200, 'Removed'];
    case '/test': {
      if (!await env.DEVICES.get(id)) return [404, 'Unknown device'];
      const status = await wake(endpoint, env);
      return status < 300 ? [200, 'Sent'] : [502, `Push service said ${status}`];
    }
    default: return [404, 'Not found'];
  }
}

export async function runDue(env, now = Date.now()) {
  for (const { name } of (await env.DEVICES.list()).keys) {
    const device = await env.DEVICES.get(name, 'json');
    if (!device || !(device.times[0] <= now)) continue;
    let status = 0;
    if (device.times.some((t) => t <= now && t > now - LATE)) {
      try { status = await wake(device.endpoint, env); } catch { status = 599; }
    }
    if (status === 404 || status === 410) await env.DEVICES.delete(name); // the app was removed
    else if (status < 300) await env.DEVICES.put(name, JSON.stringify({ ...device, times: device.times.filter((t) => t > now) }));
    // Any other answer is a hiccup: the time stays listed and is tried again.
    else console.log(`push failed with ${status}`);
  }
}

export default {
  async fetch(request, env) {
    const cors = { 'Access-Control-Allow-Origin': env.APP_ORIGIN, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const [status, message] = await handle(request, env);
    return new Response(message, { status, headers: cors });
  },
  async scheduled(event, env) { await runDue(env); },
};
