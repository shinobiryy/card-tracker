// Keeps a copy of the app's files so it opens with no connection.
// Change VERSION whenever any file changes, or phones keep the old copy.
const VERSION = '11';
const PREFIX = 'card-tracker-v';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'logic.js', 'db.js', 'designs.js', 'push.js', 'config.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
FILES.push('sample.js'); // sample
FILES.push(...['bpi-amore-cashback', 'bpi-amore-platinum-cashback', 'bpi-gold-rewards', 'bpi-rewards-card', 'eastwest-dolce-vita-titanium-mastercard', 'eastwest-gold-mastercard', 'eastwest-gold-visa', 'eastwest-jcb-gold', 'metrobank-rewards-plus-visa', 'metrobank-travel-signature-visa', 'rcbc-flex-visa', 'rcbc-gold-mastercard', 'unionbank-rewards-visa-platinum'].map((id) => `designs/${id}.webp`));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(PREFIX + VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== PREFIX + VERSION).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(PREFIX + VERSION).then(async (c) => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});

// A wake-up from the notification service carries no content. The app has already
// written the messages on this device, so the right one is looked up here.
const readMeta = (id) => new Promise((resolve) => {
  const open = indexedDB.open('card-tracker', 1);
  open.onerror = () => resolve(null);
  open.onsuccess = () => {
    const db = open.result;
    try {
      const get = db.transaction('meta').objectStore('meta').get(id);
      get.onsuccess = () => { db.close(); resolve(get.result ? get.result.value : null); };
      get.onerror = () => { db.close(); resolve(null); };
    } catch { db.close(); resolve(null); }
  };
});
async function notify() {
  const show = (title, body, tag) => self.registration.showNotification(title, { body, tag, icon: 'icons/icon-192.png' });
  const now = Date.now();
  const test = await readMeta('pushTest');
  if (test && now - test < 60000) return show('Notifications are working', 'You will hear from this app before a bill is due.', 'test');
  const ready = ((await readMeta('alerts')) || []).filter((a) => a.at <= now + 5 * 60000 && a.at > now - 12 * 3600000);
  const latest = Math.max(...ready.map((a) => a.at));
  const list = ready.filter((a) => a.at === latest);
  // iPhone requires every wake-up to show something.
  if (!list.length) return show('No reminder for today', 'Your bills look up to date.', 'none');
  return Promise.all(list.map((a) => show(a.title, a.body, a.tag)));
}
self.addEventListener('push', (e) => e.waitUntil(notify()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => (all.length ? all[0].focus() : self.clients.openWindow('./'))));
});
