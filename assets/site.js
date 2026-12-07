/* Axia — scripts do site (tema, menu, consentimento LGPD e medição GA4) */
(function () {
  'use strict';

  /* ====== CONFIGURAÇÃO ======
     Cole aqui o ID de medição do GA4 (formato G-XXXXXXXXXX).
     Enquanto estiver vazio, nenhum script de medição é carregado. */
  var GA_ID = 'G-38J7PQHQ5W';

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
    if (themeBtn) themeBtn.setAttribute('aria-label', dark ? 'Mudar para o tema claro' : 'Mudar para o tema escuro');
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

  /* ---------- Medição (GA4) ---------- */
  var gaLoaded = false;
  function loadGA() {
    if (gaLoaded || !GA_ID) return;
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
    if (href.indexOf('wa.me/') !== -1 || href.indexOf('api.whatsapp.com') !== -1) track('clique_whatsapp', params);
    else if (href.indexOf('mailto:') === 0) track('clique_email', params);
    else if (href.indexOf('tel:') === 0) track('clique_telefone', params);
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
  else if (consent !== 'recusado' && GA_ID) showBanner(); /* só pergunta quando há medição configurada */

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
  if (interesse) { var sel = form.elements.interesse; for (var i = 0; i < sel.options.length; i++) if (sel.options[i].text.toLowerCase() === interesse.toLowerCase()) sel.selectedIndex = i; }
  var origem = [params.get('utm_source'), params.get('utm_campaign')].filter(Boolean).join(' / ') || (document.referrer && document.referrer.indexOf(location.host) === -1 ? document.referrer.slice(0, 120) : '');
  function aviso(t, erro) { msg.textContent = t; msg.className = 'ct-msg' + (erro ? ' err' : ''); }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var f = form.elements;
    if (!f.nome.value.trim() || !f.mensagem.value.trim()) return aviso('Preencha nome e mensagem.', true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim())) return aviso('Confira o e-mail.', true);
    if (!f.lgpd.checked) return aviso('Marque a autorização de contato.', true);
    btn.disabled = true;
    aviso('Enviando...');
    var dados = { acao: 'contato', nome: f.nome.value, empresa: f.empresa.value, email: f.email.value, telefone: f.telefone.value, cidade: f.cidade.value,
      interesse: f.interesse.value, mensagem: f.mensagem.value, site: f.site.value, lgpd: true, t: Date.now() - inicio, pagina: location.pathname, origem: origem };
    fetch(ROBO, { method: 'POST', body: JSON.stringify(dados) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.erro || 'Falha no envio.');
        form.reset();
        aviso('Recebemos sua mensagem. A equipe Axia responde em breve no seu e-mail ou WhatsApp.');
        if (window.gtag) window.gtag('event', 'generate_lead', { method: 'formulario' });
      })
      .catch(function (err) { aviso((err && err.message ? err.message + ' ' : '') + 'Se preferir, chame no WhatsApp (11) 93088-5099.', true); })
      .then(function () { btn.disabled = false; });
  });
})();
