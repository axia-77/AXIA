/* Textos dos scripts por idioma (português é o padrão) */
var AXIA_TX = {
  pt: { claro: 'Mudar para o tema claro', escuro: 'Mudar para o tema escuro', campos: 'Preencha nome e mensagem.', email: 'Confira o e-mail.', lgpd: 'Marque a autorização de contato.', enviando: 'Enviando...', falha: 'Falha no envio.', ok: 'Recebemos sua mensagem. A equipe Axia responde em breve no seu e-mail ou WhatsApp.', wa: 'Se preferir, chame no WhatsApp (11) 93088-5099.' },
  en: { claro: 'Switch to light theme', escuro: 'Switch to dark theme', campos: 'Please fill in your name and message.', email: 'Please check the email address.', lgpd: 'Please tick the contact authorization.', enviando: 'Sending...', falha: 'The message was not sent.', ok: 'We got your message. The Axia team will reply soon by email or WhatsApp.', wa: 'If you prefer, message us on WhatsApp: +55 11 93088-5099.' },
  es: { claro: 'Cambiar al tema claro', escuro: 'Cambiar al tema oscuro', campos: 'Completa el nombre y el mensaje.', email: 'Revisa el correo electrónico.', lgpd: 'Marca la autorización de contacto.', enviando: 'Enviando...', falha: 'No se pudo enviar.', ok: 'Recibimos tu mensaje. El equipo de Axia responderá pronto por correo o WhatsApp.', wa: 'Si prefieres, escríbenos por WhatsApp: +55 11 93088-5099.' }
}[(document.documentElement.lang || 'pt').slice(0, 2)];
(function () { /* o telefone do rodapé é o que vale (muda na Gestão do site) */
  var a = document.querySelector('footer a[href^="tel:"]');
  if (a) AXIA_TX.wa = AXIA_TX.wa.replace('(11) 93088-5099', a.textContent).replace('+55 11 93088-5099', '+55 ' + a.textContent.replace(/[()]/g, ''));
})();

/* Axia — scripts do site (tema, menu, consentimento LGPD e medição GA4) */
(function () {
  'use strict';

  /* ====== CONFIGURAÇÃO ======
     Cole aqui o ID de medição do GA4 (formato G-XXXXXXXXXX).
     Enquanto estiver vazio, nenhum script de medição é carregado. */
  var GA_ID = 'G-4MR1YGS35N';

  var root = document.documentElement;

  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (e) { return null; }
  }

  /* ---------- Tema claro/escuro ---------- */
  var themeBtn = document.getElementById('themeBtn');
  function syncTheme() {
    var dark = root.getAttribute('data-theme') === 'dark';
    if (themeBtn) themeBtn.setAttribute('aria-label', dark ? AXIA_TX.claro : AXIA_TX.escuro);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0A1C2E' : '#FFFFFF');
  }
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      store('axia-theme', next);
      syncTheme();
    });
  }
  syncTheme();

  /* ---------- Menu mobile ---------- */
  var menuBtn = document.getElementById('menuBtn');
  var nav = document.getElementById('mainnav');
  if (menuBtn && nav) {
    menuBtn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') {
        nav.classList.remove('open');
        menuBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  /* ---------- Ano no rodapé ---------- */
  var y = document.getElementById('ano');
  if (y) y.textContent = new Date().getFullYear();

  /* ---------- Contador próprio ----------
     Soma visitas, páginas e cliques de contato, sem cookies e sem identificar ninguém: não cria código do visitante nem
     guarda nada no navegador. Aparelhos da equipe Axia (marcados pelo Painel de monitoramento) não entram na conta. */
  var ROBO_CONTA = 'https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec';
  var daEquipe = store('axia-nao-contar') === '1';
  var robozinho = navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview|monitor/i.test(navigator.userAgent);
  var contar = !daEquipe && !robozinho && location.hostname === 'www.axiasuporte.com.br';

  function origemDaVisita() {
    var q = new URLSearchParams(location.search), utm = (q.get('utm_source') || '').toLowerCase(), h = '';
    if (q.get('utm_campaign') === 'perfil-da-empresa') return 'perfil';
    try { h = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ''; } catch (e) { h = ''; }
    if (h === location.hostname) return 'interna';
    var x = utm || h;
    if (!x) return 'direto';
    if (/chatgpt|openai|perplexity|gemini|claude|copilot/.test(x)) return 'ia';
    if (/instagram|facebook|fb\.|linkedin|lnkd|youtube|youtu\.be|tiktok|twitter|t\.co$|x\.com$|pinterest|threads/.test(x)) return 'redes';
    if (/whatsapp|wa\.me/.test(x)) return 'whatsapp';
    if (/mail|outlook/.test(x)) return 'email';
    if (/google|bing|yahoo|duckduckgo|ecosia|brave|yandex/.test(x)) return 'busca';
    return 'outro';
  }
  function conta(evento) {
    if (!contar) return;
    var nav = (window.performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
    var o = origemDaVisita();
    var corpo = JSON.stringify({ acao: 'visita', e: evento, p: location.pathname, o: o,
      n: evento === 'pagina' && o !== 'interna' && nav.type !== 'reload' && nav.type !== 'back_forward' ? 1 : 0,
      a: /ipad|tablet|android(?!.*mobile)/i.test(navigator.userAgent) ? 'tablet' : /mobi|iphone/i.test(navigator.userAgent) ? 'celular' : 'computador' });
    if (navigator.sendBeacon && navigator.sendBeacon(ROBO_CONTA, corpo)) return;
    try { fetch(ROBO_CONTA, { method: 'POST', mode: 'no-cors', keepalive: true, body: corpo }).catch(function () {}); } catch (e) { /* sem contagem */ }
  }
  window.axiaConta = conta;
  /* Conta depois de 1,5 s com a página visível: evita abas abertas em segundo plano e robôs apressados. */
  if (contar) (function espera() {
    if (document.visibilityState !== 'visible') return document.addEventListener('visibilitychange', espera, { once: true });
    setTimeout(function () { if (document.visibilityState === 'visible') conta('pagina'); else espera(); }, 1500);
  })();

  /* ---------- Medição (GA4) ---------- */
  var gaLoaded = false;
  function loadGA() {
    if (gaLoaded || !GA_ID || daEquipe) return;
    gaLoaded = true;
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, { anonymize_ip: true });
  }

  function track(name, params) {
    if (!gaLoaded || typeof window.gtag !== 'function') return;
    window.gtag('event', name, params || {});
  }

  /* Conversões: cliques em WhatsApp, e-mail e telefone */
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    var params = {
      pagina: location.pathname,
      local: a.getAttribute('data-local') || (a.textContent || '').trim().slice(0, 60)
    };
    var tipo = href.indexOf('wa.me/') !== -1 || href.indexOf('api.whatsapp.com') !== -1 ? 'whatsapp' : href.indexOf('mailto:') === 0 ? 'email' : href.indexOf('tel:') === 0 ? 'telefone' : '';
    if (tipo) { track('clique_' + tipo, params); conta(tipo); }
  });

  /* ---------- Consentimento de cookies (LGPD) ---------- */
  var KEY = 'axia-consent';
  var banner = document.getElementById('cookieBanner');

  function showBanner() { if (banner) banner.hidden = false; }
  function hideBanner() { if (banner) banner.hidden = true; }

  function setConsent(value) {
    store(KEY, value);
    hideBanner();
    if (value === 'aceito') loadGA();
    else if (gaLoaded) location.reload();
  }

  var consent = store(KEY);
  if (consent === 'aceito') loadGA();
  else if (consent !== 'recusado' && GA_ID && !daEquipe) showBanner(); /* só pergunta quando há medição configurada */

  var acceptBtn = document.getElementById('cookieAccept');
  var rejectBtn = document.getElementById('cookieReject');
  if (acceptBtn) acceptBtn.addEventListener('click', function () { setConsent('aceito'); });
  if (rejectBtn) rejectBtn.addEventListener('click', function () { setConsent('recusado'); });

  Array.prototype.forEach.call(document.querySelectorAll('[data-cookie-prefs]'), function (el) {
    el.addEventListener('click', function (e) {
      e.preventDefault();
      showBanner();
      if (acceptBtn) acceptBtn.focus();
    });
  });
})();

/* Formulário de contato da home: envia para o robô Axia Monitor, que guarda o contato e avisa a equipe. */
(function () {
  var form = document.getElementById('formContato');
  if (!form) return;
  var ROBO = 'https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec';
  var inicio = Date.now();
  var msg = document.getElementById('ctMsg');
  var btn = form.querySelector('.ct-enviar');
  var params = new URLSearchParams(location.search);
  var interesse = params.get('interesse');
  if (interesse) { var sel = form.elements.interesse; for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value.toLowerCase() === interesse.toLowerCase()) sel.selectedIndex = i; }
  var origem = [params.get('utm_source'), params.get('utm_campaign')].filter(Boolean).join(' / ') || (document.referrer && document.referrer.indexOf(location.host) === -1 ? document.referrer.slice(0, 120) : '');
  function aviso(t, erro) { msg.textContent = t; msg.className = 'ct-msg' + (erro ? ' err' : ''); }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = form.elements;
    if (!f.nome.value.trim() || !f.mensagem.value.trim()) return aviso(AXIA_TX.campos, true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim())) return aviso(AXIA_TX.email, true);
    if (!f.lgpd.checked) return aviso(AXIA_TX.lgpd, true);
    btn.disabled = true;
    aviso(AXIA_TX.enviando);
    var dados = { acao: 'contato', nome: f.nome.value, empresa: f.empresa.value, email: f.email.value, telefone: f.telefone.value, cidade: f.cidade.value,
      interesse: f.interesse.value, mensagem: f.mensagem.value, site: f.site.value, lgpd: true, t: Date.now() - inicio, pagina: location.pathname, origem: origem };
    fetch(ROBO, { method: 'POST', body: JSON.stringify(dados) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error((document.documentElement.lang === 'pt-BR' && j.erro) || AXIA_TX.falha);
        form.reset();
        aviso(AXIA_TX.ok);
        if (window.gtag) window.gtag('event', 'generate_lead', { method: 'formulario' });
        if (window.axiaConta) window.axiaConta('formulario');
      })
      .catch(function (err) { aviso((err && err.message ? err.message + ' ' : '') + AXIA_TX.wa, true); })
      .then(function () { btn.disabled = false; });
  });
})();

/* ---------- Cabeçalho: menus Login e idioma, busca, recados e jornal ---------- */
(function () {
  'use strict';
  var lang = (document.documentElement.lang || 'pt').slice(0, 2);
  var $ = function (id) { return document.getElementById(id); };

  /* Menus suspensos */
  var menus = [['langBtn', 'langMenu']].map(function (p) { return { b: $(p[0]), m: $(p[1]) }; }).filter(function (x) { return x.b && x.m; });
  function abrir(x, sim) { x.m.hidden = !sim; x.b.setAttribute('aria-expanded', sim ? 'true' : 'false'); }
  function fecharMenus() { menus.forEach(function (x) { abrir(x, false); }); }
  menus.forEach(function (x) {
    x.b.addEventListener('click', function () { var sim = x.m.hidden; fecharMenus(); fecharBusca(); abrir(x, sim); });
    x.m.addEventListener('click', function (e) { if (e.target.closest('a')) abrir(x, false); });
  });
  document.addEventListener('click', function (e) {
    menus.forEach(function (x) { if (!x.m.hidden && !x.b.parentNode.contains(e.target)) abrir(x, false); });
    if (painel && !painel.hidden && !e.target.closest('.hb')) fecharBusca();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    menus.forEach(function (x) { if (!x.m.hidden) { abrir(x, false); x.b.focus(); } });
    if (painel && !painel.hidden) { fecharBusca(); btnBusca.focus(); }
  });
  /* Envelope: visitante escreve para o e-mail de contato do site; aparelho da equipe (o mesmo que não conta visita) abre o Gmail */
  var carta = $('mailBtn'), contato = document.querySelector('footer a[href^="mailto:"], #contato a[href^="mailto:"]'), equipe = false;
  try { equipe = localStorage.getItem('axia-nao-contar') === '1'; } catch (e) {}
  if (carta && equipe) { carta.href = 'https://mail.google.com/mail/'; carta.target = '_blank'; carta.rel = 'noopener'; carta.setAttribute('aria-label', 'Abrir o Gmail'); }
  else if (carta && contato) carta.href = contato.href;
  if (carta) carta.title = carta.getAttribute('aria-label');
  /* Troca de idioma mantém a parte da página em que a pessoa está */
  Array.prototype.forEach.call(document.querySelectorAll('a[data-lang]'), function (a) {
    a.addEventListener('click', function () { if (location.hash) a.href = a.href.split('#')[0] + location.hash; });
  });

  /* Busca */
  var T = {
    pt: { pagina: 'Página', 'case': 'Case', jornal: 'Jornal', faq: 'Pergunta', nada: 'Nada encontrado para', dica: 'Tente outra palavra ou fale com a gente.', erro: 'A busca não carregou. Tente de novo em instantes.', sug: 'Mais procurados' },
    en: { pagina: 'Page', 'case': 'Case study', jornal: 'News', faq: 'Question', nada: 'No results for', dica: 'Try another word or contact us.', erro: 'Search did not load. Please try again shortly.', sug: 'Popular searches' },
    es: { pagina: 'Página', 'case': 'Caso', jornal: 'Noticias', faq: 'Pregunta', nada: 'Sin resultados para', dica: 'Prueba con otra palabra o contáctanos.', erro: 'La búsqueda no cargó. Inténtalo de nuevo en unos instantes.', sug: 'Más buscados' }
  }[lang];
  var SUG = ['/suporte-de-ti/', '/software/', '/redes-e-cabeamento/', '/status-sefaz/'];
  var btnBusca = $('buscaBtn'), painel = $('buscaPainel'), campo = $('buscaInput'), res = $('buscaRes'), dados = null;

  function norm(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function fecharBusca() { if (painel && !painel.hidden) { painel.hidden = true; btnBusca.setAttribute('aria-expanded', 'false'); } }
  function item(x) {
    var a = document.createElement('a'); a.href = x.u;
    var k = document.createElement('small'), b = document.createElement('b'), d = document.createElement('span');
    k.textContent = T[x.k]; b.textContent = x.t; d.textContent = x.d;
    a.appendChild(k); a.appendChild(b); a.appendChild(d);
    a.addEventListener('click', fecharBusca);
    return a;
  }
  function aviso(txt) { res.textContent = ''; var p = document.createElement('p'); p.textContent = txt; res.appendChild(p); }
  function mostrar() {
    if (!dados) return;
    var q = norm(campo.value.trim());
    if (!q) {
      aviso(T.sug);
      dados.filter(function (x) { return x.k === 'pagina' && SUG.some(function (s) { return x.u.slice(-s.length) === s; }); }).forEach(function (x) { res.appendChild(item(x)); });
      return;
    }
    var ps = q.split(/\s+/);
    var achados = dados.map(function (x) {
      var n = 0;
      for (var i = 0; i < ps.length; i++) {
        var p = ps[i], v = x.nt.split(/\W+/).some(function (w) { return w.indexOf(p) === 0; }) ? 10 : x.nt.indexOf(p) >= 0 ? 6 : x.nd.indexOf(p) >= 0 ? 3 : x.nx.indexOf(p) >= 0 ? 1 : 0;
        if (!v) return null;
        n += v;
      }
      return { x: x, n: n + (x.k === 'pagina' ? 2 : 0) };
    }).filter(Boolean).sort(function (a, b) { return b.n - a.n; }).slice(0, 8);
    if (!achados.length) return aviso(T.nada + ' "' + campo.value.trim() + '". ' + T.dica);
    res.textContent = '';
    achados.forEach(function (a) { res.appendChild(item(a.x)); });
  }
  function carregar() {
    if (dados) return mostrar();
    fetch('/assets/busca/' + lang + '.json?v=20261225').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
      j.forEach(function (x) { x.nt = norm(x.t); x.nd = norm(x.d); x.nx = norm(x.x || ''); });
      dados = j; mostrar();
    }).catch(function () { aviso(T.erro); });
  }
  if (btnBusca && painel) {
    btnBusca.addEventListener('click', function () {
      if (!painel.hidden) return fecharBusca();
      fecharMenus();
      painel.hidden = false; btnBusca.setAttribute('aria-expanded', 'true');
      campo.focus(); carregar();
    });
    $('buscaFechar').addEventListener('click', function () { fecharBusca(); btnBusca.focus(); });
    campo.addEventListener('input', mostrar);
    $('buscaForm').addEventListener('submit', function (e) { e.preventDefault(); var a = res.querySelector('a'); if (a && campo.value.trim()) a.click(); });
  }

  /* Recados: aparecem e somem sozinhos nas datas marcadas (dia no horário de Brasília) */
  var sec = $('recados');
  if (sec) {
    var hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), vivos = 0;
    Array.prototype.forEach.call(sec.querySelectorAll('.rec'), function (r) {
      var i = r.getAttribute('data-inicio'), f = r.getAttribute('data-fim');
      r.hidden = !!((i && hoje < i) || (f && hoje > f));
      if (!r.hidden) vivos++;
    });
    sec.hidden = !vivos;
  }

  /* Jornal: datas no formato do idioma e filtro por editoria */
  if (lang === 'en') Array.prototype.forEach.call(document.querySelectorAll('.jn-meta time'), function (t) {
    t.textContent = new Date(t.getAttribute('datetime') + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  });
  var filtros = $('jnFiltros');
  if (filtros) filtros.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    Array.prototype.forEach.call(filtros.children, function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    var ed = b.getAttribute('data-ed');
    Array.prototype.forEach.call(document.querySelectorAll('#jnTodas .jn'), function (a) { a.hidden = !!ed && a.getAttribute('data-ed') !== ed; });
  });
})();
