// Cururu: funciona sem internet. Busca na rede primeiro; sem rede, usa a cópia guardada.
const CACHE = 'cururu-20270101d';
const BASE = ['./', 'cururu.css?v=4', 'fontes/poppins-600.woff2', 'fontes/poppins-700.woff2', 'fontes/barlow-400.woff2', 'fontes/barlow-500.woff2', 'fontes/barlow-600.woff2', 'fontes/barlow-700.woff2', 'motor.js?v=4', 'especies.js?v=4', 'app.js?v=4', 'favicon.png', 'sapo.webp', 'sapo-p.webp', 'icone-192.png', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(n => Promise.all(n.filter(k => k.startsWith('cururu-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && r.type === 'basic') { const copia = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copia))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await caches.match('./')) || Response.error()));
});
