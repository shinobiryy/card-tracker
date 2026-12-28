// Asks the notification service to wake this device. Only times are sent.
import { PUSH_URL, PUSH_KEY } from './config.js';

export const supported = () => Boolean(PUSH_URL) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function call(path, body) {
  const res = await fetch(PUSH_URL + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Notification service: ${await res.text()}`);
}
const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

// Must run straight from a tap, or iPhone refuses to ask.
export async function turnOn() {
  if (await Notification.requestPermission() !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PUSH_KEY });
  return true;
}
export async function turnOff() {
  const sub = await subscription();
  if (!sub) return;
  await call('/remove', { endpoint: sub.endpoint });
  await sub.unsubscribe();
}
export async function sync(times, sent) {
  const sub = await subscription();
  if (!sub) return null;
  const mark = JSON.stringify([sub.endpoint, times]);
  if (mark !== sent) await call('/sync', { endpoint: sub.endpoint, times });
  return mark;
}
export async function test() { await call('/test', { endpoint: (await subscription()).endpoint }); }
