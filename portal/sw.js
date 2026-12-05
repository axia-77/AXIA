// Área do cliente Axia: service worker do aplicativo (Etapa 4).
// Estratégia: sempre busca na rede primeiro (o portal muda com frequência e não pode ficar velho);
// a cópia guardada só é usada quando o celular está sem internet.
// Não mexe em nada de outros domínios (Firebase, Google, robô): esses pedidos seguem direto.
// Alertas: o robô manda pelo Firebase Cloud Messaging uma mensagem só de dados { titulo, corpo, link };
// aqui ela vira a notificação do aparelho, e o toque abre o portal no chamado.

const VERSAO = "axia-portal-20261205b";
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

self.addEventListener("push", (ev) => {
  let d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch (e) { d = { corpo: ev.data ? ev.data.text() : "" }; }
  const m = d.data || (d.notification ? { titulo: d.notification.title, corpo: d.notification.body } : d);
  const titulo = m.titulo || "Axia";
  ev.waitUntil(self.registration.showNotification(titulo, {
    body: m.corpo || "",
    icon: "/portal/icone-192.png",
    badge: "/portal/icone-192.png",
    tag: m.tag || undefined,
    renotify: !!m.tag,
    data: { link: m.link || "/portal/" }
  }));
});

self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  const link = (ev.notification.data && ev.notification.data.link) || "/portal/";
  const alvo = new URL(link, self.location.origin).href;
  ev.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) {
      if (new URL(c.url).pathname.startsWith("/portal/")) {
        await c.focus();
        if ("navigate" in c) return c.navigate(alvo);
        return;
      }
    }
    return self.clients.openWindow(alvo);
  })());
});
