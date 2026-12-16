/* Grupo Pemec — protótipo C2 (Valpemec e Mogipemec). Monta topo, rodapé, carrinho e as páginas. */
(function () {
  'use strict';
  var R = document.body.getAttribute('data-root') || './';
  var PAG = document.body.getAttribute('data-page') || '';

  /* ---------- armazenamento (o painel grava em vp_demo) ---------- */
  var PFX = window.VP_PREFIXO || '';
  function ler(k, d) { try { var v = localStorage.getItem(PFX + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function gravar(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) {} }
  function dados() {
    var p = JSON.parse(JSON.stringify(window.VP_PADRAO));
    var o = ler('vp_demo', {});
    if (o.config) for (var k in o.config) p.config[k] = o.config[k];
    if (o.config && o.config.banners) (window.VP_PADRAO.config.banners || []).forEach(function (b) { if (!o.config.banners.some(function (x) { return x.id === b.id; })) p.config.banners.push(JSON.parse(JSON.stringify(b))); });
    if (o.lojas) p.lojas = o.lojas;
    if (o.produtos) p.produtos = o.produtos;
    return p;
  }
  var D = dados();
  var MARCA = D.config.marca || 'Valpemec Autopeças', NOME = D.config.nome || 'Valpemec', LOGO = D.config.logo || 'valpemec-logo.png';
  window.VP = { dados: dados, ler: ler, gravar: gravar };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  function preco(p) { return p.preco ? 'R$ ' + Number(p.preco).toFixed(2).replace('.', ',') : 'Consulte'; }
  function veiculo(id) { return D.veiculos.filter(function (v) { return v.id === id; })[0]; }
  function nomeVeic(v) { return v ? v.montadora + ' ' + v.modelo + ' ' + v.anos : ''; }
  function serve(p, vid) { return p.comp.indexOf('todos') > -1 || p.comp.indexOf(vid) > -1; }
  function prod(id) { return D.produtos.filter(function (p) { return p.id === id; })[0]; }
  function cat(id) { return D.categorias.filter(function (c) { return c.id === id; })[0] || { nome: '' }; }
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove('on'); }, 2400); }

  /* ---------- topo e rodapé ---------- */
  var links = [['pecas/', 'Peças', 'pecas'], ['quem-somos/', 'Quem somos', 'quem'], ['lojas/', D.config.rotuloLojas || 'Lojas', 'lojas'], ['oficinas/', 'Oficinas', 'oficinas'], ['journal/', 'Journal', 'journal'], ['contato/', 'Contato', 'contato']];
  var topo = '' +
    '<div class="demo-bar">Protótipo de apresentação · dados de demonstração · <a href="' + R + 'admin/">abrir o painel</a></div>' +
    '<div class="topbar"><div class="wrap"><span>' + esc(D.config.faixaTopo) + '</span></div></div>' +
    '<header class="header"><div class="wrap">' +
    '<a class="logo" href="' + R + '"><img src="' + R + 'assets/img/' + LOGO + '" alt="' + esc(MARCA) + ', página inicial"></a>' +
    '<nav class="menu" aria-label="Principal">' + links.map(function (l) { return '<a href="' + R + l[0] + '"' + (PAG === l[2] ? ' class="ativo" aria-current="page"' : '') + '>' + l[1] + '</a>'; }).join('') + '</nav>' +
    '<div class="acoes"><a class="btn btn-borda" href="' + R + 'pecas/">Minha garagem</a><button class="btn btn-amarelo" id="abrirCarrinho" type="button">Carrinho <span class="badge" id="qtd">0</span></button></div>' +
    '</div></header>';
  var lojasRod = D.lojas.map(function (l) { return esc(l.nome) + '<br>' + esc(l.telefone); }).join('<br>');
  var rodape = '' +
    '<footer class="rodape"><div class="wrap">' +
    '<div class="colunas">' +
    '<div class="marca-valp"><img src="' + R + 'assets/img/' + LOGO + '" alt="' + esc(MARCA) + '"></div>' +
    '<div><b>Institucional</b><br><a href="' + R + 'quem-somos/">Quem somos</a><br><a href="' + R + 'lojas/">' + (D.config.rotuloLojasRodape || 'Nossas lojas') + '</a><br><a href="' + R + 'journal/">Journal</a><br><a href="' + R + 'oficinas/">Para oficinas</a></div>' +
    '<div><b>Ajuda</b><br><a href="' + R + 'contato/">Contato</a><br><a href="' + R + 'privacidade/">Privacidade e cookies (LGPD)</a><br><a href="' + R + 'pecas/">Catálogo de peças</a></div>' +
    '<div><b>WhatsApp</b><br>' + lojasRod + '</div>' +
    '<div class="marca-pemec"><div class="pemec"><img src="' + R + 'assets/img/pemec-logo.png" alt="Grupo Pemec"></div></div>' +
    '</div>' +
    '<div class="base"><span>© 2026 ' + esc(MARCA) + ' · Desenvolvido por Axia Suporte PME · <a href="https://www.axiasuporte.com.br">axiasuporte.com.br</a></span><span>Protótipo de apresentação</span></div>' +
    '</div></footer>' +
    '<a class="zap" href="https://wa.me/' + D.config.whatsappSJC + '?text=' + encodeURIComponent('Olá! Vim pelo site da ' + NOME + '.') + '" target="_blank" rel="noopener" aria-label="Falar no WhatsApp"><svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4a.5.5 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.7-1.2 2.2 2.2 0 0 0 .2-1.2c-.1-.1-.3-.2-.5-.3z"/></svg></a>' +
    '<div class="cookies" id="cookies" role="dialog" aria-label="Aviso de cookies">Usamos cookies essenciais para o site funcionar e, com sua permissão, cookies de medição. Saiba mais na <a href="' + R + 'privacidade/">política de privacidade</a>.<div class="botoes"><button class="btn btn-amarelo" type="button" data-cookie="todos">Aceitar todos</button><button class="btn btn-borda" type="button" data-cookie="essenciais">Só essenciais</button></div></div>' +
    '<div class="carrinho" id="carrinho" aria-hidden="true"><div class="fundo" data-fechar></div><div class="painel" role="dialog" aria-label="Carrinho"><header><h2>Seu carrinho</h2><button class="fechar" type="button" data-fechar aria-label="Fechar carrinho">×</button></header><div class="itens" id="itens"></div><footer>' +
    '<label for="lojaRetirada" style="font-size:14px;font-weight:600">Retirar ou combinar a entrega com</label><select id="lojaRetirada" style="padding:12px;border:1px solid #D6D0BF;border-radius:4px;min-height:44px">' + D.lojas.map(function (l) { return '<option value="' + l.id + '">' + esc(l.nome) + '</option>'; }).join('') + '</select>' +
    '<button class="btn btn-preto btn-grande" id="finalizar" type="button">Finalizar pelo WhatsApp</button><small style="color:#4A4A4A">No protótipo o pedido segue pelo WhatsApp da loja escolhida. Na loja virtual (fase 3) entram Pix, cartão e boleto.</small></footer></div></div>' +
    '<div class="toast" id="toast" role="status"></div>';

  document.body.insertAdjacentHTML('afterbegin', topo);
  document.body.insertAdjacentHTML('beforeend', rodape);

  /* ---------- cookies ---------- */
  if (!ler('vp_cookies', null)) $('#cookies').classList.add('on');
  $$('[data-cookie]').forEach(function (b) { b.addEventListener('click', function () { gravar('vp_cookies', b.getAttribute('data-cookie')); $('#cookies').classList.remove('on'); }); });

  /* ---------- carrinho ---------- */
  function carrinho() { return ler('vp_carrinho', []); }
  function atualizaQtd() { $('#qtd').textContent = carrinho().reduce(function (s, i) { return s + i.q; }, 0); }
  function adicionar(id) {
    var c = carrinho(), it = c.filter(function (i) { return i.id === id; })[0];
    if (it) it.q++; else c.push({ id: id, q: 1 });
    gravar('vp_carrinho', c); atualizaQtd(); toast('Adicionado ao carrinho');
  }
  function desenhaCarrinho() {
    var c = carrinho(), box = $('#itens');
    if (!c.length) { box.innerHTML = '<p>Seu carrinho está vazio.</p><a class="btn btn-amarelo" href="' + R + 'pecas/">Ver peças</a>'; return; }
    box.innerHTML = c.map(function (i) {
      var p = prod(i.id); if (!p) return '';
      return '<div class="item"><div style="width:48px;height:48px;flex-shrink:0;background:#E8E3D4;border-radius:4px;padding:8px">' + (VP_ICONES[p.cat] || '') + '</div><div style="flex:1"><b style="font-size:14px">' + esc(p.nome) + '</b><br><small>' + esc(p.codigo) + ' · ' + preco(p) + '</small></div><div class="q"><button type="button" data-menos="' + p.id + '" aria-label="Diminuir">−</button><span>' + i.q + '</span><button type="button" data-mais="' + p.id + '" aria-label="Aumentar">+</button></div></div>';
    }).join('');
  }
  function abreCarrinho() { desenhaCarrinho(); $('#carrinho').classList.add('on'); $('#carrinho').setAttribute('aria-hidden', 'false'); }
  function fechaCarrinho() { $('#carrinho').classList.remove('on'); $('#carrinho').setAttribute('aria-hidden', 'true'); }
  $('#abrirCarrinho').addEventListener('click', abreCarrinho);
  $$('[data-fechar]').forEach(function (b) { b.addEventListener('click', fechaCarrinho); });
  $('#itens').addEventListener('click', function (e) {
    var m = e.target.getAttribute('data-mais'), n = e.target.getAttribute('data-menos');
    if (!m && !n) return;
    var c = carrinho(), it = c.filter(function (i) { return i.id === (m || n); })[0];
    if (!it) return;
    it.q += m ? 1 : -1;
    c = c.filter(function (i) { return i.q > 0; });
    gravar('vp_carrinho', c); atualizaQtd(); desenhaCarrinho();
  });
  $('#finalizar').addEventListener('click', function () {
    var c = carrinho(); if (!c.length) { toast('Carrinho vazio'); return; }
    var loja = $('#lojaRetirada').value, lj = D.lojas.filter(function (l) { return l.id === loja; })[0] || D.lojas[0], num = lj.whatsapp || D.config.whatsappSJC;
    var g = veiculo(ler('vp_garagem', ''));
    var msg = 'Olá! Pedido feito pelo site:\n' + c.map(function (i) { var p = prod(i.id); return '• ' + i.q + 'x ' + p.nome + ' (' + p.codigo + ')'; }).join('\n') + (g ? '\nVeículo: ' + nomeVeic(g) : '') + '\nRetirada: ' + lj.nome;
    window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  });
  atualizaQtd();
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-add]'); if (b) adicionar(b.getAttribute('data-add'));
  });

  /* ---------- placa e garagem ---------- */
  function placaValida(s) { return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(s); }
  function veiculoDaPlaca(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 9973; return D.veiculos[h % D.veiculos.length]; }
  function ligaPlaca(form) {
    if (!form) return;
    var inp = $('input[name=placa]', form), sel = $('.selects', form);
    var mont = $('select[name=montadora]', form), mod = $('select[name=modelo]', form);
    var marcas = D.veiculos.map(function (v) { return v.montadora; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    mont.innerHTML = '<option value="">Montadora</option>' + marcas.map(function (m) { return '<option>' + m + '</option>'; }).join('');
    function enchemod() { mod.innerHTML = '<option value="">Modelo e ano</option>' + D.veiculos.filter(function (v) { return !mont.value || v.montadora === mont.value; }).map(function (v) { return '<option value="' + v.id + '">' + v.modelo + ' · ' + v.anos + '</option>'; }).join(''); }
    enchemod(); mont.addEventListener('change', enchemod);
    $('[data-alterna]', form).addEventListener('click', function () { sel.classList.toggle('on'); });
    inp.addEventListener('input', function () { inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var vid = '';
      if (sel.classList.contains('on') && mod.value) vid = mod.value;
      else if (placaValida(inp.value)) vid = veiculoDaPlaca(inp.value).id;
      else { toast('Digite uma placa válida, como ABC1D23'); inp.focus(); return; }
      gravar('vp_garagem', vid);
      location.href = R + 'pecas/';
    });
  }

  /* ---------- cartão de produto ---------- */
  function card(p, vid) {
    var tag = vid ? (serve(p, vid) ? '<span class="tag tag-ok">Serve no seu carro</span>' : '<span class="tag tag-nao">Não serve no seu carro</span>') : '<span class="tag tag-neutra">Informe o carro para confirmar</span>';
    return '<article class="card"><a class="foto" href="' + R + 'produto/?id=' + p.id + '" aria-label="' + esc(p.nome) + '">' + (VP_ICONES[p.cat] || '') + '</a><div class="info"><span class="marca">' + esc(p.marca) + ' · ' + esc(p.codigo) + '</span><h3><a href="' + R + 'produto/?id=' + p.id + '">' + esc(p.nome) + '</a></h3>' + tag + '<span class="preco">' + preco(p) + (p.preco ? '<small>retire hoje na loja</small>' : '<small>preço no balcão ou WhatsApp</small>') + '</span><button class="btn btn-preto" type="button" data-add="' + p.id + '">Adicionar</button></div></article>';
  }
  function linhas(el) {
    el.innerHTML = D.categorias.map(function (c) { return '<a href="' + R + 'pecas/?cat=' + c.id + '"><span>' + c.nome + '</span><span aria-hidden="true">→</span></a>'; }).join('');
  }


  /* ---------- carrossel com transição em fumaça ---------- */
  function montaSlider() {
    var box = $('#slides'), nav = $('#sliderNav'), sec = $('#slider');
    (D.config.banners || []).filter(function (b) { return b.ativo; }).forEach(function (b, i) {
      var link = b.link || '', href, alvo = '';
      if (link.indexOf('whatsapp:') === 0) { href = 'https://wa.me/' + D.config.whatsappSJC + '?text=' + encodeURIComponent(link.slice(9)); alvo = ' target="_blank" rel="noopener"'; }
      else if (/^https?:/.test(link)) { href = link; alvo = ' target="_blank" rel="noopener"'; }
      else href = R + link;
      if (b.tipo === 'marketplace') {
        var ico = window.VP_ICONES || {};
        var vit = (b.vitrine || []).map(function (v) { return '<div class="mp-item"><span class="mp-ico">' + (ico[v.icone] || '') + '</span><b>' + esc(v.nome) + '</b></div>'; }).join('');
        box.insertAdjacentHTML('beforeend', '<div class="slide slide-mp' + (b.tema ? ' mp-' + esc(b.tema) : '') + '" role="group" aria-roledescription="slide" aria-label="' + (i + 2) + '"><div class="wrap mp-grade">' +
          '<div class="mp-txt"><span class="tag-banner">' + esc(b.tag) + '</span><h2>' + esc(b.titulo) + '<em>' + esc(b.destaque) + '</em></h2><p>' + esc(b.texto) + '</p>' +
          '<ul class="mp-selos">' + (b.selos || []).map(function (t) { return '<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>' + esc(t) + '</li>'; }).join('') + '</ul>' +
          '<a class="btn btn-amarelo btn-grande mp-btn" href="' + esc(href) + '"' + alvo + '>' + esc(b.botao) + ' <span aria-hidden="true">↗</span></a></div>' +
          '<a class="mp-card" href="' + esc(href) + '"' + alvo + ' aria-label="' + esc(b.botao) + '"><div class="mp-topo"><span class="mp-logo"><img src="' + R + 'assets/img/' + LOGO + '" alt=""></span><span><b>' + esc(NOME) + '</b><small><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m7 12 3.5 3.5L17 9" fill="none" stroke="#fff" stroke-width="2.6"/></svg>Loja oficial</small></span></div>' +
          '<div class="mp-vitrine">' + vit + '</div><div class="mp-rodape"><span>' + esc(b.plataforma || b.destaque) + '</span><b>Ver produtos →</b></div></a>' +
          '<span class="mp-flutua mp-f1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>' + esc(b.flutua1) + '</span>' +
          '<span class="mp-flutua mp-f2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>' + esc(b.flutua2) + '</span>' +
          '</div></div>');
        return;
      }
      if (b.tipo === 'aviso') {
        box.insertAdjacentHTML('beforeend', '<div class="slide slide-aviso" role="group" aria-roledescription="slide" aria-label="' + (i + 2) + '"><div class="wrap aviso-grade"><div class="aviso-txt"><span class="tag-banner">' + esc(b.tag) + '</span><h2><small>' + esc(b.chamada) + '</small>' + esc(b.titulo) + '</h2><p class="aviso-quando">' + esc(b.quando) + '</p></div>' +
          '<div class="aviso-quadro">' + (b.linhas || []).map(function (l) { return '<div class="aviso-linha' + (l.fechado ? ' fechado' : '') + '"><span>' + esc(l.dias) + '</span><b>' + esc(l.horas) + '</b></div>'; }).join('') +
          (b.botao ? '<a class="btn btn-amarelo btn-grande" href="' + esc(href) + '"' + alvo + '>' + esc(b.botao) + '</a>' : '') + '</div></div></div>');
        return;
      }
      var img = /^(https?:|data:|\/)/.test(b.img) ? b.img : R + b.img;
      box.insertAdjacentHTML('beforeend', '<div class="slide slide-foto" role="group" aria-roledescription="slide" aria-label="' + (i + 2) + '" style="background-image:url(\'' + esc(img) + '\');background-position:' + esc(b.pos || 'center') + '"><div class="wrap"><div class="hero-texto"><span class="tag-banner">' + esc(b.tag) + '</span><h2>' + esc(b.titulo) + '</h2><p>' + esc(b.texto) + '</p><a class="btn btn-amarelo btn-grande" href="' + esc(href) + '"' + alvo + '>' + esc(b.botao) + '</a></div></div></div>');
    });
    var slides = $$('.slide', box), atual = 0, ocupado = false, timer = null;
    if (slides.length < 2) return;
    nav.innerHTML = slides.map(function (_, i) { return '<button type="button" aria-label="Ver destaque ' + (i + 1) + '"' + (i === 0 ? ' aria-current="true"' : '') + '><span></span></button>'; }).join('');
    $$('button', nav).forEach(function (b, i) { b.addEventListener('click', function () { ir(i); reinicia(); }); });

    var calmo = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var cv = $('#fumaca'), cx = cv.getContext('2d'), desloc = document.getElementById('fumacaDesloc'), ruido = document.getElementById('fumacaRuido');
    function ajusta() { var r = sec.getBoundingClientRect(); cv.width = Math.round(r.width / 2); cv.height = Math.round(r.height / 2); }
    ajusta(); window.addEventListener('resize', ajusta);

    function limpa(el) { ['opacity', 'transform', 'filter', 'visibility', 'zIndex'].forEach(function (k) { el.style[k] = ''; }); }
    function ir(n) {
      if (ocupado || n === atual) return;
      var de = slides[atual], para = slides[n]; ocupado = true;
      $$('button', nav).forEach(function (b, i) { b.setAttribute('aria-current', i === n ? 'true' : 'false'); });
      sec.classList.toggle('foto-ativa', !para.classList.contains('slide-amarelo'));
      para.style.visibility = 'visible'; para.style.opacity = '0'; para.style.zIndex = '1'; de.style.zIndex = '2';
      if (calmo) { de.classList.remove('ativo'); limpa(de); limpa(para); para.classList.add('ativo'); atual = n; ocupado = false; return; }
      ruido.setAttribute('seed', String(Math.floor(Math.random() * 99)));
      de.style.filter = 'url(#fumacaFiltro)';
      var W = cv.width, H = cv.height, puffs = [];
      for (var k = 0; k < 46; k++) puffs.push({ x: Math.random() * W, y: H * (0.35 + Math.random() * 0.75), r: 30 + Math.random() * 90, vx: (Math.random() - 0.3) * 0.5, vy: -(0.3 + Math.random() * 0.9), g: 0.6 + Math.random() * 0.8, a: 0.14 + Math.random() * 0.22, tom: 105 + Math.floor(Math.random() * 80) });
      var ini = null, dur = 2200;
      function passo(t) {
        if (!ini) ini = t;
        var p = Math.min(1, (t - ini) / dur), e = p * p * (3 - 2 * p);
        var sai = Math.min(1, p / 0.7), entra = Math.max(0, (p - 0.35) / 0.65);
        desloc.setAttribute('scale', String(Math.round(160 * sai)));
        de.style.opacity = String(1 - sai);
        de.style.transform = 'scale(' + (1 + 0.05 * sai) + ') translateY(' + (-12 * sai) + 'px)';
        para.style.opacity = String(entra);
        para.style.transform = 'scale(' + (1.04 - 0.04 * entra) + ')';
        cx.clearRect(0, 0, W, H);
        var nevoa = Math.sin(Math.PI * Math.min(1, p * 1.05));
        puffs.forEach(function (f) {
          f.x += f.vx * 2; f.y += f.vy * 2; var r = f.r * (1 + f.g * e);
          var gr = cx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
          gr.addColorStop(0, 'rgba(' + f.tom + ',' + f.tom + ',' + f.tom + ',' + (f.a * nevoa) + ')');
          gr.addColorStop(1, 'rgba(' + f.tom + ',' + f.tom + ',' + f.tom + ',0)');
          cx.fillStyle = gr; cx.beginPath(); cx.arc(f.x, f.y, r, 0, Math.PI * 2); cx.fill();
        });
        if (p < 1) requestAnimationFrame(passo);
        else {
          cx.clearRect(0, 0, W, H); desloc.setAttribute('scale', '0');
          de.classList.remove('ativo'); limpa(de); limpa(para); para.classList.add('ativo');
          atual = n; ocupado = false;
        }
      }
      requestAnimationFrame(passo);
    }
    function proximo() { ir((atual + 1) % slides.length); }
    function reinicia() { clearInterval(timer); timer = setInterval(proximo, 7000); }
    sec.addEventListener('mouseenter', function () { clearInterval(timer); });
    sec.addEventListener('mouseleave', reinicia);
    sec.addEventListener('focusin', function () { clearInterval(timer); });
    reinicia();
    window.VP.irSlide = ir;
  }

  /* ---------- journal e fotos ---------- */
  function urlImg(u) { return /^(https?:|data:|\/)/.test(u) ? u : R + u; }
  function dataBR(d) { var p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : d; }
  function trocaLoja(t) { return String(t).replace(/\{loja\}/g, NOME); }
  function artigos() {
    var o = ler('vp_demo', {}), base = o.journal || window.VP_JOURNAL || [];
    return base.filter(function (a) { return a.ativo; }).map(function (a) {
      var c = JSON.parse(JSON.stringify(a)); c.titulo = trocaLoja(c.titulo); c.resumo = trocaLoja(c.resumo); c.corpo = (c.corpo || []).map(trocaLoja); return c;
    }).sort(function (x, y) { return String(y.data).localeCompare(String(x.data)); });
  }
  function cardArtigo(a) {
    return '<article class="jcard"><a class="jimg" href="' + R + 'journal/artigo/?id=' + encodeURIComponent(a.id) + '" tabindex="-1" aria-hidden="true"><img loading="lazy" src="' + esc(urlImg(a.img)) + '" alt=""></a><div class="jtxt"><span class="jcat">' + esc(a.categoria) + '</span><h3><a href="' + R + 'journal/artigo/?id=' + encodeURIComponent(a.id) + '">' + esc(a.titulo) + '</a></h3><p>' + esc(a.resumo) + '</p></div></article>';
  }
  function corpoHTML(linhas) {
    var h = '', lista = false;
    linhas.forEach(function (l) {
      var item = /^•\s*/.test(l);
      if (item && !lista) { h += '<ul>'; lista = true; }
      if (!item && lista) { h += '</ul>'; lista = false; }
      if (item) h += '<li>' + esc(l.replace(/^•\s*/, '')) + '</li>';
      else if (/^##\s*/.test(l)) h += '<h2>' + esc(l.replace(/^##\s*/, '')) + '</h2>';
      else h += '<p>' + esc(l) + '</p>';
    });
    return h + (lista ? '</ul>' : '');
  }
  function fotosLoja(el, fotos) {
    el.hidden = false;
    el.innerHTML = '<div class="fotos-palco">' + fotos.map(function (f, i) { return '<figure class="foto-slide' + (i === 0 ? ' on' : '') + '"><img src="' + esc(urlImg(f.img)) + '" alt="' + esc(f.legenda) + '"' + (i ? ' loading="lazy"' : '') + '><figcaption>' + esc(f.legenda) + '</figcaption></figure>'; }).join('') +
      '<button type="button" class="fotos-seta ant" aria-label="Foto anterior">‹</button><button type="button" class="fotos-seta prox" aria-label="Próxima foto">›</button></div>' +
      '<div class="fotos-pontos">' + fotos.map(function (_, i) { return '<button type="button" aria-label="Ver foto ' + (i + 1) + '"' + (i === 0 ? ' aria-current="true"' : '') + '><span></span></button>'; }).join('') + '</div>';
    var sl = $$('.foto-slide', el), pt = $$('.fotos-pontos button', el), n = 0, t;
    function vai(i) { n = (i + sl.length) % sl.length; sl.forEach(function (s, k) { s.classList.toggle('on', k === n); }); pt.forEach(function (b, k) { b.setAttribute('aria-current', k === n ? 'true' : 'false'); }); }
    function auto() { clearInterval(t); t = setInterval(function () { vai(n + 1); }, 5000); }
    $('.ant', el).addEventListener('click', function () { vai(n - 1); auto(); });
    $('.prox', el).addEventListener('click', function () { vai(n + 1); auto(); });
    pt.forEach(function (b, k) { b.addEventListener('click', function () { vai(k); auto(); }); });
    el.addEventListener('mouseenter', function () { clearInterval(t); }); el.addEventListener('mouseleave', auto);
    auto();
  }

  /* ---------- páginas ---------- */
  if (PAG === 'home') {
    $('#heroTitulo').textContent = D.config.heroTitulo;
    $('#heroTexto').textContent = D.config.heroTexto;
    if (D.config.heroImg) { var sa = $('.slide-amarelo'); sa.classList.add('com-img'); sa.style.backgroundImage = 'url("' + urlImg(D.config.heroImg) + '")'; }
    ligaPlaca($('#formPlaca'));
    linhas($('#linhas'));
    montaSlider();
    var jh = $('#journalHome'); if (jh) jh.innerHTML = artigos().slice(0, 3).map(cardArtigo).join('');
    var vid = ler('vp_garagem', '');
    $('#vitrine').innerHTML = D.config.destaques.map(prod).filter(function (p) { return p && p.ativo; }).map(function (p) { return card(p, vid); }).join('');
    lojasCards($('#lojasHome'), false);
  }

  if (PAG === 'pecas') {
    var q = new URLSearchParams(location.search);
    var fCat = $('#fCat'), fBusca = $('#fBusca'), fServe = $('#fServe');
    fCat.innerHTML = '<option value="">Todas as categorias</option>' + D.categorias.map(function (c) { return '<option value="' + c.id + '">' + c.nome + '</option>'; }).join('');
    if (q.get('cat')) fCat.value = q.get('cat');
    if (q.get('q')) fBusca.value = q.get('q');
    ligaPlaca($('#formPlaca'));
    function desenha() {
      var vid = ler('vp_garagem', ''), v = veiculo(vid);
      $('#garagem').innerHTML = v ? '<span>Minha garagem: <b>' + esc(nomeVeic(v)) + '</b></span><button class="btn btn-borda" type="button" id="trocar">Trocar de carro</button>' : '<span>Informe a placa ao lado para ver só as peças que servem.</span>';
      fServe.disabled = !v; if (!v) fServe.checked = false;
      var t = fBusca.value.trim().toLowerCase();
      var lista = D.produtos.filter(function (p) {
        return p.ativo && (!fCat.value || p.cat === fCat.value) && (!t || (p.nome + ' ' + p.codigo + ' ' + p.marca).toLowerCase().indexOf(t) > -1) && (!fServe.checked || serve(p, vid));
      });
      $('#contagem').textContent = lista.length + (lista.length === 1 ? ' peça' : ' peças');
      $('#lista').innerHTML = lista.length ? lista.map(function (p) { return card(p, vid); }).join('') : '<div class="vazio">Nenhuma peça encontrada com esses filtros. <a href="https://wa.me/' + D.config.whatsappSJC + '" target="_blank" rel="noopener">Pergunte no WhatsApp</a>.</div>';
      var tr = $('#trocar'); if (tr) tr.addEventListener('click', function () { gravar('vp_garagem', ''); desenha(); $('#formPlaca input[name=placa]').focus(); });
    }
    [fCat, fServe].forEach(function (el) { el.addEventListener('change', desenha); });
    fBusca.addEventListener('input', desenha);
    if (ler('vp_garagem', '')) fServe.checked = true;
    desenha();
  }

  if (PAG === 'produto') {
    var p = prod(new URLSearchParams(location.search).get('id')) || D.produtos[0];
    var vidP = ler('vp_garagem', ''), vP = veiculo(vidP);
    document.title = p.nome + ' · ' + MARCA;
    $('#trilhaCat').textContent = cat(p.cat).nome; $('#trilhaCat').href = R + 'pecas/?cat=' + p.cat;
    $('#trilhaNome').textContent = p.nome;
    $('#pFoto').innerHTML = VP_ICONES[p.cat] || '';
    $('#pMarca').textContent = p.marca + ' · Código ' + p.codigo;
    $('#pNome').textContent = p.nome;
    $('#pPreco').innerHTML = preco(p) + '<small>' + (p.preco ? 'à vista no Pix · retire hoje' : 'preço no balcão ou pelo WhatsApp') + '</small>';
    $('#pCompat').innerHTML = vP ? (serve(p, vidP) ? '<span class="tag tag-ok">Serve no seu ' + esc(nomeVeic(vP)) + '</span>' : '<span class="tag tag-nao">Não serve no seu ' + esc(nomeVeic(vP)) + '</span>') : '<span class="tag tag-neutra">Informe seu carro no catálogo para confirmar</span>';
    $('#pAdd').setAttribute('data-add', p.id);
    $('#pZap').href = 'https://wa.me/' + D.config.whatsappSJC + '?text=' + encodeURIComponent('Olá! Quero confirmar a peça ' + p.nome + ' (código ' + p.codigo + ')' + (vP ? ' para o meu ' + nomeVeic(vP) : '') + '.');
    var apl = p.comp.indexOf('todos') > -1 ? '<tr><td colspan="3">Uso universal</td></tr>' : p.comp.map(function (id) { var v = veiculo(id); return '<tr><td>' + v.montadora + '</td><td>' + v.modelo + '</td><td>' + v.anos + '</td></tr>'; }).join('');
    $('#pAplic').innerHTML = '<thead><tr><th>Montadora</th><th>Modelo</th><th>Anos</th></tr></thead><tbody>' + apl + '</tbody>';
    var rel = D.produtos.filter(function (x) { return x.ativo && x.cat === p.cat && x.id !== p.id; }).slice(0, 4);
    $('#relacionados').innerHTML = rel.map(function (x) { return card(x, vidP); }).join('');
  }

  function lojasCards(el, completo) {
    el.innerHTML = D.lojas.map(function (l) {
      var logo = LOGO;
      var num = l.whatsapp || D.config.whatsappSJC;
      var rota = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(l.mapa);
      return '<div class="loja"><div class="marca-loja"><img src="' + R + 'assets/img/' + logo + '" alt="' + esc(MARCA) + '"></div>' +
        (completo ? '<iframe title="Mapa da loja ' + esc(l.nome) + '" loading="lazy" src="https://maps.google.com/maps?q=' + encodeURIComponent(l.mapa) + '&output=embed"></iframe>' : '') +
        '<div class="txt"><h3>' + esc(l.nome) + '</h3><span>' + esc(l.endereco) + ' · ' + esc(l.cep) + '</span><span>' + esc(l.cidade) + '</span><span>' + esc(l.telefone) + ' · ' + esc(l.email) + '</span><span class="hor">' + esc(l.horario) + '</span>' +
        (l.destaque ? '<span class="destaque-loja"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 2v6M17 2v6M5 8h14v3a7 7 0 0 1-14 0zM12 18v4"/></svg>' + esc(l.destaque) + '</span>' : '') +
        '<div class="botoes"><a class="btn btn-preto" href="' + rota + '" target="_blank" rel="noopener">Como chegar</a><a class="btn btn-borda-preta" href="https://wa.me/' + num + '" target="_blank" rel="noopener">WhatsApp</a></div></div></div>';
    }).join('');
  }
  if (PAG === 'lojas') lojasCards($('#lojasLista'), true);

  if (PAG === 'quem') {
    $('#quemTexto').textContent = D.config.quemSomos;
    var fotos = D.config.fotosLoja || [];
    if (fotos.length) fotosLoja($('#fotosLoja'), fotos);
  }

  if (PAG === 'journal') {
    var lista = artigos(), cats = ['Todos'].concat(lista.map(function (a) { return a.categoria; }).filter(function (c, i, a) { return a.indexOf(c) === i; }));
    var filtro = 'Todos';
    function desenhaJ() {
      $('#jFiltros').innerHTML = cats.map(function (c) { return '<button type="button" class="chip' + (c === filtro ? ' on' : '') + '" data-cat="' + esc(c) + '" aria-pressed="' + (c === filtro) + '">' + esc(c) + '</button>'; }).join('');
      $('#jLista').innerHTML = lista.filter(function (a) { return filtro === 'Todos' || a.categoria === filtro; }).map(cardArtigo).join('');
    }
    $('#jFiltros').addEventListener('click', function (e) { var b = e.target.closest('[data-cat]'); if (b) { filtro = b.getAttribute('data-cat'); desenhaJ(); } });
    desenhaJ();
  }

  if (PAG === 'artigo') {
    var todos = artigos(), id = new URLSearchParams(location.search).get('id');
    var a = todos.filter(function (x) { return x.id === id; })[0] || todos[0];
    document.title = a.titulo + ' · Journal · ' + MARCA;
    $('#aCat').textContent = a.categoria; $('#aTitulo').textContent = a.titulo; $('#aResumo').textContent = a.resumo;
    $('#aData').textContent = dataBR(a.data) + ' · ' + NOME;
    $('#aCapa').src = urlImg(a.img); $('#aCapa').alt = a.titulo;
    $('#aCorpo').innerHTML = corpoHTML(a.corpo);
    $('#aZap').href = 'https://wa.me/' + D.config.whatsappSJC + '?text=' + encodeURIComponent('Olá! Li o artigo "' + a.titulo + '" no site e tenho uma dúvida.');
    $('#aMais').innerHTML = todos.filter(function (x) { return x.id !== a.id; }).slice(0, 3).map(cardArtigo).join('');
  }

  /* formulários de demonstração: oficinas e contato */
  $$('form[data-demo]').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var dadosForm = {}; new FormData(f).forEach(function (v, k) { dadosForm[k] = v; });
      var lista = ler('vp_contatos', []); lista.unshift({ tipo: f.getAttribute('data-demo'), quando: new Date().toLocaleString('pt-BR'), dados: dadosForm }); gravar('vp_contatos', lista.slice(0, 50));
      f.reset(); $('#ok').classList.add('on'); $('#ok').focus();
    });
  });
})();
