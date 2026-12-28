// Keeps a copy of the app's files so it opens with no connection.
// Change VERSION whenever any file changes, or phones keep the old copy.
const VERSION = '7';
const PREFIX = 'card-tracker-v';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'logic.js', 'db.js', 'scan.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
FILES.push('sample.js'); // sample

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
