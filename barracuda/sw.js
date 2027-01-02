// O Barracuda virou Cururu (/cururu/). Este arquivo só desliga o app antigo e limpa a cópia dele.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(n => Promise.all(n.filter(k => k.startsWith('barracuda-')).map(k => caches.delete(k)))).then(() => self.registration.unregister())));
