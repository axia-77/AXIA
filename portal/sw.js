// Área do cliente Axia: service worker do aplicativo (Etapa 4).
// Estratégia: sempre busca na rede primeiro (o portal muda com frequência e não pode ficar velho);
// a cópia guardada só é usada quando o celular está sem internet.
// Não mexe em nada de outros domínios (Firebase, Google, robô): esses pedidos seguem direto.

const VERSAO = "axia-portal-20261205a";
const BASE = ["/portal/", "/portal/offline.html", "/assets/site.css", "/favicon.svg", "/portal/icone-192.png"];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(VERSAO).then((c) => c.addAll(BASE)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith("axia-portal-") && n !== VERSAO).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    ev.respondWith(
      fetch(req)
        .then((r) => { guardar(new Request("/portal/"), r.clone(), url.pathname === "/portal/"); return r; })
        .catch(async () => (await caches.match("/portal/")) || caches.match("/portal/offline.html"))
    );
    return;
  }

  ev.respondWith(
    fetch(req)
      .then((r) => { guardar(req, r.clone(), true); return r; })
      .catch(async () => (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true })) || Response.error())
  );
});

function guardar(req, resp, pode) {
  if (!pode || !resp || !resp.ok || resp.type !== "basic") return;
  caches.open(VERSAO).then((c) => c.put(req, resp)).catch(() => {});
}
