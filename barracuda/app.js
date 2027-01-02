/* BARRACUDA · telas, histórico e gráficos. Os dados ficam no aparelho (localStorage), com cópia em arquivo. */
(function () {
  'use strict';
  var M = window.Motor, f = M.f, CHAVE = 'barracuda';
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var tela = $('#tela'), dlg = $('#dlg');

  /* ---------- Dados ---------- */
  var db = ler();
  function vazio() { return { v: 1, seq: 0, tanques: [], regs: [], especies: [], cfg: {} }; }
  function ler() {
    try { var d = JSON.parse(localStorage.getItem(CHAVE)); if (d && Array.isArray(d.tanques) && Array.isArray(d.regs)) return Object.assign(vazio(), d); } catch (e) {}
    return vazio();
  }
  function gravar() {
    try { localStorage.setItem(CHAVE, JSON.stringify(db)); return true; }
    catch (e) { avisar('Não foi possível gravar neste navegador. Saia da navegação anônima ou libere espaço.'); return false; }
  }
  window.addEventListener('storage', function (e) { if (e.key === CHAVE) { db = ler(); if (!dlg.open && rota().v !== 'corrigir') mostrar(); } });
  function id() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function tanque(i) { return db.tanques.find(function (t) { return t.id === i; }); }
  function regsDe(i) { return db.regs.filter(function (r) { return r.tanque === i; }).sort(function (a, b) { return a.dt < b.dt ? 1 : a.dt > b.dt ? -1 : 0; }); }
  function medicoes(i) { return regsDe(i).filter(function (r) { return r.tipo === 'medicao'; }); }
  function todasEspecies() { return window.ESPECIES.concat(db.especies); }

  /* ---------- Utilidades ---------- */
  function h(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function num(s) { s = String(s === null || s === undefined ? '' : s).trim().replace(/\s/g, ''); if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); return /^-?\d*\.?\d+$/.test(s) ? parseFloat(s) : null; }
  function ed(x, d) { return x === null || x === undefined || x === '' ? '' : String(Math.round(x * Math.pow(10, d === undefined ? 2 : d)) / Math.pow(10, d === undefined ? 2 : d)).replace('.', ','); }
  function dois(n) { return (n < 10 ? '0' : '') + n; }
  function agora(d) { d = d || new Date(); return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()) + 'T' + dois(d.getHours()) + ':' + dois(d.getMinutes()); }
  function data(s, curto) { var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(s || ''); return m ? m[3] + '/' + m[2] + (curto ? '' : '/' + m[1] + ' ' + m[4]) : '–'; }
  function dias(s) { return Math.floor((Date.now() - new Date(s).getTime()) / 864e5); }
  var tAviso;
  function avisar(t) { $('#aviso').textContent = t; clearTimeout(tAviso); tAviso = setTimeout(function () { $('#aviso').textContent = ''; }, 3600); }
  function baixar(nome, conteudo, tipo) {
    var a = document.createElement('a'), u = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
  }
  function campo(nome, rotulo, valor, o) {
    o = o || {};
    return '<label class="campo' + (o.t ? ' t' : '') + '"><span>' + rotulo + '</span><input name="' + nome + '" value="' + h(valor) + '" ' +
      (o.tipo ? 'type="' + o.tipo + '"' : 'inputmode="decimal" autocomplete="off"') + (o.g ? ' class="g"' : '') + (o.ph ? ' placeholder="' + h(o.ph) + '"' : '') + (o.req ? ' required' : '') + (o.max ? ' maxlength="' + o.max + '"' : '') + '>' + (o.d ? '<small>' + o.d + '</small>' : '') + '</label>';
  }
  function selo(n, t) { return '<span class="sel ' + n + '">' + (n === 'ok' ? '✓ ' : n === 'critico' ? '! ' : n === 'atencao' ? '△ ' : '') + h(t) + '</span>'; }
  function tipoNome(t) { return t === 'salgado' ? 'Água salgada' : 'Água doce'; }

  // Faixa do tanque: fauna escolhida ou perfil geral do tipo de água
  function faixa(t) {
    var L = todasEspecies().filter(function (s) { return (t.especies || []).indexOf(s.id) >= 0 && s.tipo === t.tipo; });
    var g = M.faixaComum(L), geral = t.tipo === 'salgado' ? { phMin: 8.1, phMax: 8.4, khMin: 7, khMax: 11, tMin: 24, tMax: 27 } : { phMin: 6.8, phMax: 7.2, khMin: 3, khMax: 5, tMin: 23, tMax: 27 };
    if (!g) { geral.conflitos = []; geral.geral = true; geral.nomes = []; return geral; }
    g.nomes = L.map(function (s) { return s.nome.replace('Perfil: ', ''); });
    // Em conflito, usa o meio do caminho só para a conta não quebrar; a tela avisa.
    if (g.phMin > g.phMax) { var p = (g.phMin + g.phMax) / 2; g.phMin = p; g.phMax = p; }
    if (g.khMin > g.khMax) { var k = (g.khMin + g.khMax) / 2; g.khMin = k; g.khMax = k; }
    return g;
  }
  function alvoSugerido(g) { return Math.round((g.phMin + g.phMax) / 2 * 10) / 10; }
  function situacao(t, m) {
    if (!m) return ['', 'Sem medições'];
    var g = faixa(t), a = Math.max(g.phMin - m.ph, m.ph - g.phMax, 0), b = Math.max(g.khMin - m.kh, m.kh - g.khMax, 0);
    if (a <= 0.001 && b <= 0.05) return ['ok', 'Na faixa'];
    if (a > 0.5 || (t.tipo === 'doce' && M.co2Doce(m.kh, m.ph) > 25) || (t.tipo === 'salgado' && (m.ph < 7.7 || m.ph > 8.5))) return ['critico', 'Agir hoje'];
    return ['atencao', 'Fora da faixa'];
  }

  /* ---------- Régua: medido, alvo e faixa dos habitantes ---------- */
  function regua(rot, min, max, casas, banda, medido, alvo) {
    var W = innerWidth < 700 ? 320 : 560, x = function (v) { return 10 + (Math.min(Math.max(v, min), max) - min) / (max - min) * (W - 20); }, s = '', passo = (max - min) <= 5 ? 0.5 : W < 400 ? 4 : 2;
    for (var v = min; v <= max + 0.001; v += passo) s += '<line x1="' + x(v) + '" x2="' + x(v) + '" y1="44" y2="50" stroke="var(--bd2)"/>' + (Math.abs(v - Math.round(v)) < 0.01 ? '<text x="' + x(v) + '" y="66" text-anchor="middle">' + f(v, 0) + '</text>' : '');
    var xm = x(medido), xa = x(alvo), perto = Math.abs(xm - xa) < 118, esq = xm <= xa;
    function anc(px, lado) { return perto ? (lado ? 'end' : 'start') : px < 60 ? 'start' : px > W - 60 ? 'end' : 'middle'; }
    var mesmo = Math.abs(medido - alvo) < 0.04;
    return '<div class="regua"><svg viewBox="0 0 ' + W + ' 72" role="img" aria-label="' + rot + ' medido ' + f(medido, casas) + ', alvo ' + f(alvo, casas) + ', faixa de ' + f(banda[0]) + ' a ' + f(banda[1]) + '">' +
      '<rect x="10" y="32" width="' + (W - 20) + '" height="12" rx="6" fill="var(--bd)"/><rect x="' + x(banda[0]) + '" y="32" width="' + Math.max(4, x(banda[1]) - x(banda[0])) + '" height="12" rx="4" fill="var(--faixa)" opacity=".75"/>' + s +
      (mesmo ? '' : '<line x1="' + xm + '" x2="' + xa + '" y1="38" y2="38" stroke="var(--hd)" stroke-width="2" stroke-dasharray="4 3"/><circle cx="' + xa + '" cy="38" r="8" fill="var(--card)" stroke="var(--hd)" stroke-width="2.5"/><text class="f" x="' + xa + '" y="18" text-anchor="' + anc(xa, !esq) + '" dx="' + (perto ? (esq ? 2 : -2) : 0) + '">alvo ' + f(alvo, casas) + '</text>') +
      '<circle cx="' + xm + '" cy="38" r="8" fill="var(--hd)" stroke="var(--card)" stroke-width="2"/><text class="f" x="' + xm + '" y="18" text-anchor="' + (mesmo ? (xm < 60 ? 'start' : xm > W - 60 ? 'end' : 'middle') : anc(xm, esq)) + '" dx="' + (perto && !mesmo ? (esq ? -2 : 2) : 0) + '">' + rot + ' ' + f(medido, casas) + '</text></svg></div>';
  }

  /* ---------- Rotas ---------- */
  function rota() { var p = location.hash.replace(/^#/, '').split('/'); return { v: p[0] || 'tanques', id: p[1] }; }
  function mostrar() {
    var r = rota(), V = { tanques: vTanques, tanque: vTanque, corrigir: vCorrigir, ferramentas: vFerramentas, dados: vDados };
    if (!V[r.v]) r.v = 'tanques';
    $$('.menu a').forEach(function (a) { var on = a.dataset.v === (r.v === 'tanque' ? 'tanques' : r.v); a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    V[r.v](r.id);
  }
  window.addEventListener('hashchange', function () { mostrar(); window.scrollTo(0, 0); });

  /* ---------- Tela: tanques ---------- */
  function vTanques() {
    var peixe = '<svg class="peixe" viewBox="0 0 1000 200" aria-hidden="true"><use href="#peixe"/></svg>';
    if (!db.tanques.length) {
      tela.innerHTML = '<div class="card vazio abre">' + peixe + '<h1>Cadastre o primeiro tanque</h1><p class="mu" style="max-width:520px">Informe o tamanho, o tipo de água e os habitantes. A partir daí, cada medição de pH e KH vira um plano de correção e entra no histórico.</p>' +
        '<div class="acoes"><button class="btn p" data-a="novo">Cadastrar tanque</button><a class="btn" href="#corrigir">Calcular sem cadastrar</a></div><button class="lnk" data-a="exemplo">Ver com um tanque de exemplo</button></div>';
      return;
    }
    var bk = db.regs.length >= 5 && (!db.cfg.backup || dias(db.cfg.backup) >= 30);
    tela.innerHTML = '<div class="cab"><h1>Tanques</h1><div class="acoes"><button class="btn p" data-a="novo">Novo tanque</button></div></div>' +
      (bk ? '<div class="al aviso"><b>Faça uma cópia dos dados</b><p>O histórico fica só neste aparelho. <a href="#dados">Baixar a cópia</a></p></div>' : '') +
      '<div class="grade">' + db.tanques.map(function (t) {
        var L = medicoes(t.id), m = L[0], s = situacao(t, m), g = faixa(t), d = m ? dias(m.dt) : null, atras = m && t.intervalo && d >= t.intervalo;
        var plano = t.plano ? t.plano.linhas.filter(function (l) { return !l.feito; }).length : 0;
        return '<article class="card"><div class="cab" style="align-items:flex-start;flex-wrap:nowrap"><div style="min-width:0"><small>' + h(t.cod) + ' · ' + tipoNome(t.tipo) + ' · ' + f(t.vol, 0) + ' L</small><h2 style="overflow-wrap:anywhere">' + h(t.nome) + '</h2></div>' + selo(s[0], s[1]) + '</div>' +
          (m ? '<div class="tiles" style="grid-template-columns:1fr 1fr"><div class="tile"><small>pH · faixa ' + f(g.phMin) + ' a ' + f(g.phMax) + '</small><b>' + f(m.ph, 2) + '</b></div><div class="tile"><small>KH · faixa ' + f(g.khMin, 0) + ' a ' + f(g.khMax, 0) + '</small><b>' + f(m.kh) + ' <i>dKH</i></b></div></div>' +
            '<p class="mu">Medido em ' + data(m.dt) + (atras ? '. <b style="color:var(--av)">Hora de medir de novo.</b>' : '') + '</p>' : '<p class="mu">Faça a primeira medição para ver a situação da água.</p>') +
          (plano ? '<p>' + selo('atencao', 'Plano em andamento: faltam ' + plano + (plano > 1 ? ' etapas' : ' etapa')) + '</p>' : '') +
          '<div class="acoes"><a class="btn p m" href="#corrigir/' + t.id + '">Medir e corrigir</a><a class="btn m" href="#tanque/' + t.id + '">Histórico e gráficos</a></div></article>';
      }).join('') + '</div>';
  }

  /* ---------- Cadastro do tanque ---------- */
  function listaEspecies(tipo, sel) {
    var g = {}, ordem = [];
    todasEspecies().filter(function (s) { return s.tipo === tipo; }).forEach(function (s) { if (!g[s.grupo]) { g[s.grupo] = []; ordem.push(s.grupo); } g[s.grupo].push(s); });
    return ordem.map(function (n) {
      return '<b>' + h(n) + '</b>' + g[n].map(function (s) { return '<label><input type="checkbox" name="esp" value="' + h(s.id) + '"' + (sel.indexOf(s.id) >= 0 ? ' checked' : '') + '><span>' + h(s.nome.replace('Perfil: ', '').replace(/^./, function (c) { return c.toUpperCase(); })) + '</span><small>pH ' + f(s.ph[0]) + '–' + f(s.ph[1]) + ' · KH ' + f(s.kh[0], 0) + '–' + f(s.kh[1], 0) + '</small></label>'; }).join('');
    }).join('');
  }
  function resumoFaixa(t) {
    var g = faixa(t);
    if (g.conflitos.length) return '<div class="al critico"><b>Habitantes incompatíveis em ' + g.conflitos.join(' e ') + '</b><p>Não existe uma faixa que sirva para todos. Reveja a combinação: qualquer correção vai prejudicar alguém.</p></div>';
    return '<p class="mu">' + (g.geral ? 'Sem habitantes marcados, uso a faixa geral: ' : 'Faixa que serve para todos: ') + '<b>pH ' + f(g.phMin) + ' a ' + f(g.phMax) + '</b>, <b>KH ' + f(g.khMin, 0) + ' a ' + f(g.khMax, 0) + '</b>, <b>' + f(g.tMin, 0) + ' a ' + f(g.tMax, 0) + ' °C</b>.</p>';
  }
  function dlgTanque(t) {
    var novo = !t; t = t || { tipo: 'doce', especies: [], khRep: null, temp: 25, sal: 35, intervalo: 7 };
    var esp = (t.especies || []).slice();
    dlg.innerHTML = '<form method="dialog" novalidate><h2>' + (novo ? 'Novo tanque' : 'Editar ' + h(t.nome)) + '</h2>' +
      '<fieldset><legend style="margin-bottom:6px">Tipo de água</legend><div class="seg"><label><input type="radio" name="tipo" value="doce"' + (t.tipo === 'doce' ? ' checked' : '') + '>Doce</label><label><input type="radio" name="tipo" value="salgado"' + (t.tipo === 'salgado' ? ' checked' : '') + '>Salgada</label></div></fieldset>' +
      '<div class="campos">' + campo('nome', 'Nome do tanque', t.nome || '', { tipo: 'text', ph: 'Ex.: Sala 200 L', max: 60 }) + campo('cod', 'Identificação', t.cod || 'T-' + ('0' + (db.seq + 1)).slice(-2), { tipo: 'text', max: 20, d: 'Etiqueta ou código do tanque.' }) +
      campo('vol', 'Volume real de água (L)', ed(t.vol, 1), { d: 'Água de verdade, sem areia e pedras. Com sump, some o sump.' }) +
      campo('khRep', 'KH da água de reposição', ed(t.khRep, 1), { ph: t.tipo === 'salgado' ? '8' : '0', d: '<span data-so="doce">Água das TPAs. Osmose reversa = 0.</span><span data-so="salgado">Água salgada pronta. Veja no rótulo do sal.</span>' }) + '</div>' +
      '<details><summary>Calcular o volume pelas medidas</summary><div class="campos">' + campo('c', 'Comprimento (cm)', '') + campo('l', 'Largura (cm)', '') + campo('a', 'Altura da água (cm)', '') + campo('dec', 'Areia e pedras (%)', '10') + '</div><p class="mu" data-vol style="padding-top:8px"></p></details>' +
      '<fieldset><legend style="margin-bottom:6px">Habitantes</legend><div class="esp" data-esp></div><div data-faixa style="padding-top:10px"></div></fieldset>' +
      '<div class="campos">' + campo('temp', 'Temperatura (°C)', ed(t.temp, 1)) + campo('intervalo', 'Medir a cada (dias)', ed(t.intervalo, 0)) +
      '<div class="campo" data-so="salgado"><label>Salinidade (ppt)<input name="sal" inputmode="decimal" value="' + ed(t.sal, 1) + '"></label></div>' +
      '<label class="chk campo t" data-so="doce" style="display:flex"><input type="checkbox" name="injecao"' + (t.injecao ? ' checked' : '') + '>Este aquário tem injeção de CO₂</label></div>' +
      '<p class="critico al" data-erro hidden></p><div class="pe"><button class="btn" value="cancelar" formnovalidate>Cancelar</button><button class="btn p" value="ok" type="submit">Salvar tanque</button></div></form>';
    var F = $('form', dlg);
    function atual() { return { tipo: F.tipo.value, especies: esp }; }
    function pinta() { $$('[data-so]', F).forEach(function (e) { e.style.display = e.dataset.so === F.tipo.value ? (e.classList.contains('chk') ? 'flex' : '') : 'none'; }); $('[data-esp]', F).innerHTML = listaEspecies(F.tipo.value, esp); $('[data-faixa]', F).innerHTML = resumoFaixa(atual()); F.khRep.placeholder = F.tipo.value === 'salgado' ? '8' : '0'; }
    F.addEventListener('change', function (e) {
      if (e.target.name === 'tipo') { esp = []; pinta(); }
      if (e.target.name === 'esp') { esp = $$('[name=esp]:checked', F).map(function (x) { return x.value; }); $('[data-faixa]', F).innerHTML = resumoFaixa(atual()); }
    });
    F.addEventListener('input', function (e) {
      if (['c', 'l', 'a', 'dec'].indexOf(e.target.name) < 0) return;
      var v = M.volumeAquario(num(F.c.value) || 0, num(F.l.value) || 0, num(F.a.value) || 0, 0, num(F.dec.value) || 0, 0);
      if (v > 0) { F.vol.value = ed(v, 0); $('[data-vol]', F).textContent = 'Volume real estimado: ' + f(v, 0) + ' L, já preenchido acima.'; }
    });
    F.addEventListener('submit', function (e) {
      if (e.submitter && e.submitter.value === 'cancelar') return;
      e.preventDefault();
      var vol = num(F.vol.value), rep = num(F.khRep.value), erro = '';
      if (!F.nome.value.trim()) erro = 'Dê um nome ao tanque.'; else if (!(vol > 0 && vol < 1e6)) erro = 'Informe o volume em litros.';
      else if (rep !== null && (rep < 0 || rep > 30)) erro = 'O KH da água de reposição deve ficar entre 0 e 30.';
      else if (db.tanques.some(function (x) { return x.id !== t.id && x.cod.toLowerCase() === F.cod.value.trim().toLowerCase(); })) erro = 'Já existe um tanque com essa identificação.';
      if (erro) { var p = $('[data-erro]', F); p.hidden = false; p.textContent = erro; return; }
      if (novo) { db.seq++; t.id = id(); t.criado = agora(); }
      Object.assign(t, { nome: F.nome.value.trim(), cod: F.cod.value.trim() || 'T-' + ('0' + db.seq).slice(-2), tipo: F.tipo.value, vol: vol, especies: esp, khRep: rep === null ? (F.tipo.value === 'salgado' ? 8 : 0) : rep,
        temp: num(F.temp.value) || 25, sal: num(F.sal.value) || 35, intervalo: Math.round(num(F.intervalo.value)) || 0, injecao: F.tipo.value === 'doce' && F.injecao.checked });
      if (novo) db.tanques.push(t);
      if (!gravar()) return;
      dlg.close(); avisar('Tanque salvo'); if (novo) location.hash = '#corrigir/' + t.id; else mostrar();
    });
    pinta(); dlg.showModal();
  }

  /* ---------- Tela: medir e corrigir ---------- */
  function textoEtapa(l, r, tipo) {
    if (l.gramas > 0) return M.massa(l.gramas) + ' de ' + (r.produto === 'carbonato' ? 'carbonato de sódio' : 'bicarbonato de sódio');
    if (l.litros > 0) return 'TPA de ' + M.litros(l.litros) + ' (' + f(l.pct, 0) + '%)' + (tipo === 'salgado' ? ' com água salgada pronta' : '');
    if (tipo === 'salgado') return 'Ventilação e troca gasosa, sem dosar';
    return r.co2Fim > r.co2 * 1.2 ? 'Ajuste do CO₂ ou acidificante natural' : r.phPrevisto > l.ph + 0.05 ? 'Acidificante natural, aos poucos' : 'Aeração, sem dosar';
  }
  function vCorrigir(i) {
    var t = tanque(i), av = !t, m = t && medicoes(t.id)[0];
    if (!t && db.tanques.length && i !== 'avulso') { t = null; }
    t = t || { tipo: 'doce', vol: null, especies: [], khRep: 0, temp: 25, sal: 35 };
    t = JSON.parse(JSON.stringify(t));
    var alvoMexido = false, r = null, e = null;

    tela.innerHTML = '<div class="cab"><div><h1>Medir e corrigir</h1><p>Preencha o que você mediu. O plano aparece na hora.</p></div></div><div class="duas"><form id="fc" novalidate><div class="card">' +
      '<label class="campo"><span>Tanque</span><select name="tanque"><option value="avulso">Cálculo avulso, sem salvar</option>' + db.tanques.map(function (x) { return '<option value="' + x.id + '"' + (x.id === i ? ' selected' : '') + '>' + h(x.cod + ' · ' + x.nome) + '</option>'; }).join('') + '</select></label>' +
      (av ? '<fieldset><legend style="margin-bottom:6px">Tipo de água</legend><div class="seg"><label><input type="radio" name="tipo" value="doce" checked>Doce</label><label><input type="radio" name="tipo" value="salgado">Salgada</label></div></fieldset>' : '<p class="mu">' + tipoNome(t.tipo) + ', ' + f(t.vol, 0) + ' L. <button type="button" class="lnk" style="padding:0" data-a="editar" data-id="' + t.id + '">Editar tanque</button></p>') +
      '<div class="campos">' + (av ? campo('vol', 'Volume de água (L)', '200', { t: 1 }) : '') + campo('ph', 'pH medido', '', { g: 1, ph: m ? f(m.ph, 2) : '7,0' }) + campo('kh', 'KH medido (dKH)', '', { g: 1, ph: m ? f(m.kh) : '4,0' }) + campo('alvo', 'pH alvo', '', { g: 1 }) + campo('khAlvo', 'KH alvo', '', { g: 1, ph: 'auto', d: 'Vazio: eu calculo.' }) + '</div>' +
      (av ? '<label class="campo"><span>Habitantes</span><select name="esp1"></select></label>' : '') + '<div data-faixa></div></div>' +
      '<div class="card"><details' + (av ? ' open' : '') + '><summary>Mais dados da medição</summary><div class="campos">' + campo('dt', 'Data e hora', agora(), { tipo: 'datetime-local', t: 1 }) + campo('temp', 'Temperatura (°C)', ed(t.temp, 1)) +
      campo('tan', 'Amônia total (mg/L)', '', { ph: '0', d: 'Opcional. Calcula a parte tóxica.' }) + campo('khRep', 'KH da água de reposição', ed(t.khRep, 1)) +
      '<div class="campo" data-so="salgado">' + campo('sal', 'Salinidade (ppt)', ed(t.sal, 1)) + '</div>' + campo('resp', 'Responsável', db.cfg.resp || '', { tipo: 'text', max: 40 }) + campo('limPh', 'Limite de pH por dia', '0,2', { d: 'De 0,1 a 0,3.' }) + campo('limKh', 'Limite de KH por dia', '1', { d: 'De 0,5 a 1,5.' }) + campo('obs', 'Observação', '', { tipo: 'text', t: 1, max: 200 }) +
      (av ? '<label class="chk campo t" data-so="doce" style="display:flex"><input type="checkbox" name="injecao">Com injeção de CO₂</label>' : '') + '</div></details></div></form><section data-res aria-live="polite"></section></div>';
    var F = $('#fc'), res = $('[data-res]', tela);

    function especies1() { if (av) F.esp1.innerHTML = '<option value="">Faixa geral</option>' + todasEspecies().filter(function (s) { return s.tipo === t.tipo; }).map(function (s) { return '<option value="' + h(s.id) + '">' + h(s.nome.replace('Perfil: ', '')) + '</option>'; }).join(''); }
    function pintaTipo() { $$('[data-so]', F).forEach(function (x) { x.style.display = x.dataset.so === t.tipo ? (x.classList.contains('chk') ? 'flex' : '') : 'none'; }); $('[data-faixa]', F).innerHTML = resumoFaixa(t); if (!alvoMexido) F.alvo.value = ed(alvoSugerido(faixa(t)), 1); }
    function calc() {
      if (av) { t.vol = num(F.vol.value); t.especies = F.esp1.value ? [F.esp1.value] : []; t.injecao = F.injecao.checked; }
      var g = faixa(t), ph = num(F.ph.value), kh = num(F.kh.value), alvo = num(F.alvo.value), ka = num(F.khAlvo.value), erros = [];
      function valida(n, v, a, b, msg, opc) { var mau = F[n].value.trim() !== '' ? !(v !== null && v >= a && v <= b) : false; F[n].setAttribute('aria-invalid', mau); var falta = v === null && !mau && !opc && n !== 'ph' && n !== 'kh'; if (mau || falta) erros.push(msg); return !mau && (v !== null || !!opc); }
      var tudo = [valida('ph', ph, 4, 10, 'pH medido: use um valor de 4 a 10.'), valida('kh', kh, 0, 30, 'KH medido: use um valor de 0 a 30.'), valida('alvo', alvo, 5, 9.5, 'pH alvo: use um valor de 5 a 9,5.'), valida('khAlvo', ka, 0.5, 20, 'KH alvo: use um valor de 0,5 a 20.', 1),
        valida('temp', num(F.temp.value), 5, 40, 'Temperatura: use um valor de 5 a 40 °C.'), valida('tan', num(F.tan.value), 0, 20, 'Amônia: use um valor de 0 a 20.', 1), valida('khRep', num(F.khRep.value), 0, 30, 'KH da reposição: use um valor de 0 a 30.', 1),
        valida('limPh', num(F.limPh.value), 0.1, 0.3, 'Limite de pH por dia: de 0,1 a 0,3.'), valida('limKh', num(F.limKh.value), 0.5, 1.5, 'Limite de KH por dia: de 0,5 a 1,5.'), t.tipo === 'doce' || valida('sal', num(F.sal.value), 15, 45, 'Salinidade: use um valor de 15 a 45 ppt.')];
      if (!(t.vol > 0)) erros.push('Informe o volume em litros.');
      if (erros.length || tudo.indexOf(false) >= 0) {
        r = null;
        res.innerHTML = '<div class="card vazio"><svg class="peixe" viewBox="0 0 1000 200" aria-hidden="true"><use href="#peixe"/></svg><h2>' + (erros.length ? 'Confira os dados' : 'Informe pH e KH medidos') + '</h2><p class="mu">' + (erros.length ? erros.map(h).join('<br>') : 'O KH vem primeiro: é ele que segura o pH e define o que dá para corrigir.') + '</p></div>';
        return;
      }
      e = { tipo: t.tipo, vol: t.vol, kh: kh, ph: ph, phAlvo: alvo, khAlvo: ka, phMin: g.phMin, phMax: g.phMax, khMin: g.khMin, khMax: g.khMax, khRep: num(F.khRep.value) || 0, injecao: !!t.injecao, temp: num(F.temp.value), sal: num(F.sal.value) || 35, tan: num(F.tan.value) || 0, limPh: num(F.limPh.value), limKh: num(F.limKh.value) };
      if (t.tipo === 'salgado' && F.khRep.value.trim() === '') e.khRep = 8;
      r = M.planejar(e);
      if (g.conflitos.length) r.alertas.unshift({ n: 'critico', t: 'Habitantes incompatíveis em ' + g.conflitos.join(' e '), d: 'Reveja a fauna antes de corrigir a água.' });
      res.innerHTML = resultado(r, e, g, av);
    }
    function salvarMedicao() {
      if (!r) return avisar('Preencha pH e KH medidos');
      var reg = { id: id(), tanque: t.id, tipo: 'medicao', dt: F.dt.value || agora(), ph: e.ph, kh: e.kh, temp: e.temp, tan: F.tan.value.trim() === '' ? null : e.tan, phAlvo: e.phAlvo, khAlvo: Math.round(r.khAlvo * 10) / 10, obs: F.obs.value.trim(), resp: F.resp.value.trim() };
      db.regs.push(reg); db.cfg.resp = reg.resp; return gravar();
    }
    F.addEventListener('input', function (ev) { if (ev.target.name === 'alvo') alvoMexido = F.alvo.value.trim() !== ''; if (ev.target.name !== 'tanque') calc(); });
    F.addEventListener('change', function (ev) {
      if (ev.target.name === 'tanque') { location.hash = '#corrigir/' + ev.target.value; return; }
      // Só recalcula aqui nestes dois: redesenhar ao sair de um campo de texto engoliria o clique nos botões.
      if (ev.target.name === 'tipo') { t.tipo = F.tipo.value; t.especies = []; especies1(); F.khRep.value = t.tipo === 'salgado' ? '8' : '0'; pintaTipo(); calc(); }
      if (ev.target.name === 'esp1') { t.especies = F.esp1.value ? [F.esp1.value] : []; pintaTipo(); calc(); }
    });
    F.addEventListener('submit', function (ev) { ev.preventDefault(); });
    res.addEventListener('click', function (ev) {
      var a = ev.target.closest('[data-r]'); if (!a) return;
      if (a.dataset.r === 'imprimir') { $$('details', res).forEach(function (d) { d.open = true; }); return window.print(); }
      if (a.dataset.r === 'medicao' && salvarMedicao()) { avisar('Medição salva em ' + t.nome); location.hash = '#tanque/' + t.id; }
      if (a.dataset.r === 'plano') {
        var orig = tanque(t.id), falta = orig.plano && orig.plano.linhas.some(function (l) { return !l.feito; });
        if (falta && !confirm('Este tanque já tem um plano em andamento. Trocar pelo novo?')) return;
        orig.plano = { criado: agora(), phAlvo: e.phAlvo, khAlvo: r.khAlvo, linhas: r.plano.map(function (l) { return { dia: l.dia, ph: l.ph, kh: l.kh, texto: textoEtapa(l, r, t.tipo), feito: null }; }) };
        if (salvarMedicao()) { avisar('Plano iniciado'); location.hash = '#tanque/' + t.id; }
      }
    });
    especies1(); pintaTipo(); calc();
  }

  function resultado(r, e, g, av) {
    var mar = e.tipo === 'salgado', L = r.plano;
    return '<div class="vered ' + r.nivel + '"><h2>' + h(r.titulo) + '</h2><p>' + h(r.resumo) + '</p></div>' +
      r.alertas.map(function (a) { return '<div class="al ' + a.n + '"><b>' + h(a.t) + '</b><p>' + h(a.d) + '</p></div>'; }).join('') +
      '<div class="card"><div class="tiles"><div class="tile"><small>pH previsto</small><b>' + f(r.phPrevisto, 2) + '</b></div><div class="tile"><small>KH alvo</small><b>' + f(r.khAlvo) + ' <i>dKH</i></b></div><div class="tile"><small>' + (mar ? 'CO₂ equivalente no ar' : 'CO₂ na água') + '</small><b>' + f(r.co2, mar ? 0 : 1) + ' <i>' + (mar ? 'ppm' : 'mg/L') + '</i></b></div>' + (r.nh3 !== undefined ? '<div class="tile"><small>Amônia tóxica</small><b>' + f(r.nh3, 3) + ' <i>mg/L</i></b></div>' : '') + '</div>' +
      (mar ? regua('pH', 7.5, 9, 2, [g.phMin, g.phMax], e.ph, e.phAlvo) : regua('pH', 5, 9, 2, [g.phMin, g.phMax], e.ph, e.phAlvo)) + regua('KH', 0, 20, 1, [g.khMin, g.khMax], e.kh, r.khAlvo) + '<small>Faixa colorida: ' + (g.geral ? 'faixa geral de ' + tipoNome(e.tipo).toLowerCase() : 'faixa dos habitantes') + '.</small></div>' +
      (r.passos.length ? '<div class="card"><h2>O que fazer</h2><ol class="passos">' + r.passos.map(function (p) { return '<li><div><b>' + h(p.t) + '</b><p>' + h(p.d) + '</p></div></li>'; }).join('') + '</ol></div>' : '') +
      (L.length ? '<div class="card"><h2>Plano dia a dia</h2><div class="tab"><table><thead><tr><th>Dia</th><th>Fazer</th><th class="d">KH esperado</th><th class="d">pH esperado</th></tr></thead><tbody>' + L.map(function (l) { return '<tr><td><span class="dia">' + l.dia + '</span></td><td>' + h(textoEtapa(l, r, e.tipo)) + '</td><td class="d">' + f(l.kh) + '</td><td class="d">' + f(l.ph, 2) + '</td></tr>'; }).join('') + '</tbody></table></div><p class="mu">Meça pH e KH antes de cada etapa, sempre no mesmo horário. Se o resultado fugir do esperado em mais de 0,2 de pH, pare e calcule de novo.</p></div>' : '') +
      (r.doses.length ? '<div class="card"><h2>Produtos possíveis</h2><p class="mu">Escolha um só. As quantidades são o total, para dividir nas etapas.</p><div class="tab"><table><thead><tr><th>Produto</th><th>Total</th><th>Quando usar</th></tr></thead><tbody>' + r.doses.map(function (d) { return '<tr><td>' + h(d.nome) + '</td><td>' + h(d.q) + '</td><td class="mu">' + h(d.obs) + '</td></tr>'; }).join('') + '</tbody></table></div></div>' : '') +
      '<div class="card"><details><summary>Ver os cálculos</summary><div>' + r.calculos.map(function (c) { return '<div class="conta"><b>' + h(c.n) + '</b><b>' + h(c.v) + '</b><span>' + h(c.f) + '</span><span>' + h(c.c) + '</span></div>'; }).join('') + '</div></details></div>' +
      '<div class="acoes">' + (av ? '' : '<button class="btn p" data-r="medicao">Salvar medição</button>' + (L.length ? '<button class="btn" data-r="plano">Salvar e iniciar o plano</button>' : '')) + '<button class="btn" data-r="imprimir">Imprimir ou PDF</button>' + (av ? '<button class="btn" data-a="novo">Cadastrar tanque para guardar o histórico</button>' : '') + '</div>';
  }

  /* ---------- Tela: um tanque ---------- */
  var periodo = 30;
  function vTanque(i) {
    var t = tanque(i); if (!t) { location.hash = '#tanques'; return; }
    var R = regsDe(i), L = medicoes(i), m = L[0], g = faixa(t), s = situacao(t, m), P = t.plano, prox = P && P.linhas.findIndex(function (l) { return !l.feito; });
    tela.innerHTML = '<div class="cab"><div><small>' + h(t.cod) + ' · ' + tipoNome(t.tipo) + ' · ' + f(t.vol, 0) + ' L</small><h1 style="overflow-wrap:anywhere">' + h(t.nome) + '</h1><p>' + selo(s[0], s[1]) + '</p></div><div class="acoes"><a class="btn p" href="#corrigir/' + t.id + '">Medir e corrigir</a><button class="btn" data-a="manejo" data-id="' + t.id + '">Registrar manejo</button><button class="btn" data-a="editar" data-id="' + t.id + '">Editar</button></div></div>' +
      (P ? '<div class="card"><div class="cab"><h2>Plano de correção até pH ' + f(P.phAlvo, 1) + ' e KH ' + f(P.khAlvo) + '</h2>' + (prox < 0 ? selo('ok', 'Concluído') : selo('atencao', 'Etapa ' + (prox + 1) + ' de ' + P.linhas.length)) + '</div><div class="tab"><table><thead><tr><th>Dia</th><th>Fazer</th><th class="d">KH</th><th class="d">pH</th><th>Aplicado em</th></tr></thead><tbody>' +
        P.linhas.map(function (l, n) { return '<tr class="' + (l.feito ? 'feito' : '') + '"><td><span class="dia">' + l.dia + '</span></td><td>' + h(l.texto) + '</td><td class="d">' + f(l.kh) + '</td><td class="d">' + f(l.ph, 2) + '</td><td>' + (l.feito ? '✓ ' + data(l.feito) : n === prox ? '<button class="btn p m" data-a="etapa" data-id="' + t.id + '" data-n="' + n + '">Marcar como feita</button>' : '') + '</td></tr>'; }).join('') +
        '</tbody></table></div><p class="mu">Meça antes de cada etapa e respeite 24 h entre elas.</p><div class="acoes"><button class="lnk" data-a="fimplano" data-id="' + t.id + '">' + (prox < 0 ? 'Arquivar plano' : 'Encerrar plano') + '</button></div></div>' : '') +
      '<div class="cab"><h2>Flutuação de pH e KH</h2><label style="display:flex;align-items:center;gap:8px">Período <select id="per" style="width:auto">' + [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [365, '1 ano'], [0, 'Tudo']].map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === periodo ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label></div><div data-gr style="display:grid;gap:16px"></div>' +
      '<div class="card"><div class="cab"><h2>Histórico</h2><div class="acoes"><button class="btn m" data-a="csv" data-id="' + t.id + '">Baixar planilha (CSV)</button>' + (t.intervalo ? '<button class="btn m" data-a="ics" data-id="' + t.id + '">Lembrete no calendário</button>' : '') + '</div></div>' +
      (R.length ? '<div class="tab"><table><thead><tr><th>Data e hora</th><th>Registro</th><th class="d">pH</th><th class="d">KH</th><th class="d">°C</th><th>Responsável</th><th></th></tr></thead><tbody>' + R.map(function (r) {
        return '<tr><td style="white-space:nowrap">' + data(r.dt) + '</td><td>' + (r.tipo === 'medicao' ? 'Medição' : '<b>' + h(r.acao) + '</b>') + (r.qtd ? ', ' + h(r.qtd) : '') + (r.tan ? '<br><small>Amônia total ' + f(r.tan, 2) + ' mg/L, tóxica ' + f(r.tan * M.fracaoNH3(r.ph, r.temp || 25), 3) + '</small>' : '') + (r.obs ? '<br><small>' + h(r.obs) + '</small>' : '') + '</td><td class="d">' + (r.ph !== undefined ? f(r.ph, 2) : '') + '</td><td class="d">' + (r.kh !== undefined ? f(r.kh) : '') + '</td><td class="d">' + (r.tipo === 'medicao' ? f(r.temp) : '') + '</td><td>' + h(r.resp) + '</td><td><button class="lnk" style="padding:4px" data-a="apagar" data-id="' + r.id + '" aria-label="Apagar registro de ' + data(r.dt) + '">Apagar</button></td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="mu">Nenhum registro ainda.</p>') + '</div>' +
      '<div class="card"><h2>Ficha</h2><p>' + (g.nomes.length ? 'Habitantes: ' + h(g.nomes.join(', ')) + '.' : 'Nenhum habitante marcado.') + '</p>' + resumoFaixa(t) + '<p class="mu">Água de reposição com KH ' + f(t.khRep) + (t.tipo === 'salgado' ? ', salinidade ' + f(t.sal, 0) + ' ppt' : t.injecao ? ', com injeção de CO₂' : '') + '. Cadastrado em ' + data(t.criado) + '.</p><div class="acoes"><button class="lnk" style="color:var(--cr)" data-a="excluir" data-id="' + t.id + '">Excluir tanque</button></div></div>';
    function gr() {
      var ini = periodo ? Date.now() - periodo * 864e5 : 0, D = L.filter(function (x) { return new Date(x.dt) >= ini; }).reverse(), A = R.filter(function (x) { return x.tipo !== 'medicao' && new Date(x.dt) >= ini; });
      var box = $('[data-gr]');
      if (D.length < 2) { box.innerHTML = '<div class="card"><p class="mu">' + (L.length < 2 ? 'O gráfico aparece a partir da segunda medição.' : 'Menos de duas medições neste período. Escolha um período maior.') + '</p></div>'; return; }
      var osc = 0; D.forEach(function (a, k) { for (var j = k + 1; j < D.length && new Date(D[j].dt) - new Date(a.dt) <= 864e5; j++) osc = Math.max(osc, Math.abs(D[j].ph - a.ph)); });
      var med = function (c) { return D.reduce(function (s2, x) { return s2 + x[c]; }, 0) / D.length; }, mn = function (c) { return Math.min.apply(0, D.map(function (x) { return x[c]; })); }, mx = function (c) { return Math.max.apply(0, D.map(function (x) { return x[c]; })); };
      var dentro = D.filter(function (x) { return x.ph >= g.phMin - .001 && x.ph <= g.phMax + .001 && x.kh >= g.khMin - .05 && x.kh <= g.khMax + .05; }).length;
      box.innerHTML = '<div class="card"><div class="tiles"><div class="tile"><small>pH médio</small><b>' + f(med('ph'), 2) + '</b><small>de ' + f(mn('ph'), 2) + ' a ' + f(mx('ph'), 2) + '</small></div><div class="tile"><small>KH médio</small><b>' + f(med('kh')) + ' <i>dKH</i></b><small>de ' + f(mn('kh')) + ' a ' + f(mx('kh')) + '</small></div><div class="tile"><small>Medições na faixa</small><b>' + Math.round(dentro / D.length * 100) + '%</b><small>' + dentro + ' de ' + D.length + '</small></div><div class="tile"><small>Maior variação de pH em 24 h</small><b>' + (osc ? f(osc, 2) : '–') + '</b><small>' + (osc > 0.3 ? 'acima do limite de 0,3' : 'limite recomendado: 0,3') + '</small></div></div></div>' +
        '<div class="card"><h3>pH</h3><div class="graf" data-c="ph"></div></div><div class="card"><h3>KH (dKH)</h3><div class="graf" data-c="kh"></div></div><small>Faixa clara: faixa dos habitantes. Traços verticais: correções e manejos.</small>';
      grafico($('[data-c=ph]', box), D, A, 'ph', [g.phMin, g.phMax], 2, 0.2); grafico($('[data-c=kh]', box), D, A, 'kh', [g.khMin, g.khMax], 1, 1);
    }
    $('#per').addEventListener('change', function () { periodo = +this.value; gr(); });
    gr(); redesenha = gr;
  }
  var redesenha = null, tR, largura = innerWidth;
  window.addEventListener('resize', function () { if (innerWidth === largura) return; largura = innerWidth; clearTimeout(tR); tR = setTimeout(function () { if (rota().v === 'tanque' && redesenha && $('[data-gr]')) redesenha(); }, 150); });

  function grafico(el, D, A, c, banda, casas, folga) {
    var W = Math.max(280, el.clientWidth), H = W < 500 ? 190 : 220, e = 40, d = 44, cima = 14, b = 26, T = function (x) { return new Date(x.dt).getTime(); };
    var t0 = T(D[0]), t1 = T(D[D.length - 1]); if (t1 === t0) { t0 -= 36e5; t1 += 36e5; }
    var vs = D.map(function (p) { return p[c]; }).concat(banda), y0 = Math.min.apply(0, vs) - folga, y1 = Math.max.apply(0, vs) + folga; if (c === 'kh') y0 = Math.max(0, y0);
    var bruto = (y1 - y0) / 4, pot = Math.pow(10, Math.floor(Math.log(bruto) / Math.LN10)), passo = [1, 2, 5, 10].map(function (k) { return k * pot; }).find(function (k) { return k >= bruto * 0.999; });
    y0 = Math.floor(y0 / passo + 1e-9) * passo; y1 = Math.ceil(y1 / passo - 1e-9) * passo;
    var x = function (v) { return e + (v - t0) / (t1 - t0) * (W - e - d); }, y = function (v) { return cima + (y1 - v) / (y1 - y0) * (H - cima - b); }, s = '', v;
    for (v = y0; v <= y1 + passo / 2; v += passo) s += '<line x1="' + e + '" x2="' + (W - d) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--bd)"/><text x="' + (e - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + f(v, passo < 1 ? 1 : 0) + '</text>';
    s += '<rect x="' + e + '" width="' + (W - e - d) + '" y="' + y(banda[1]) + '" height="' + Math.max(2, y(banda[0]) - y(banda[1])) + '" fill="var(--faixa)" opacity=".14"/>';
    var nx = W < 500 ? 3 : 6, curto = t1 - t0 < 2 * 864e5, ant = '';
    for (v = 0; v < nx; v++) { var tt = t0 + (t1 - t0) * v / (nx - 1), dd = agora(new Date(tt)), r = curto ? data(dd).slice(-5) : data(dd, 1); if (r !== ant) s += '<text x="' + x(tt) + '" y="' + (H - 6) + '" text-anchor="' + (v ? v === nx - 1 ? 'end' : 'middle' : 'start') + '">' + r + '</text>'; ant = r; }
    A.forEach(function (a) { var t = T(a); if (t >= t0 && t <= t1) s += '<line x1="' + x(t) + '" x2="' + x(t) + '" y1="' + cima + '" y2="' + (H - b) + '" stroke="var(--mu)" stroke-width="1.5" stroke-dasharray="2 4"/>'; });
    s += '<path d="M' + D.map(function (p) { return x(T(p)).toFixed(1) + ' ' + y(p[c]).toFixed(1); }).join('L') + '" fill="none" stroke="var(--' + c + ')" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    D.forEach(function (p, k) { if (D.length <= 40 || k === D.length - 1) s += '<circle cx="' + x(T(p)) + '" cy="' + y(p[c]) + '" r="4" fill="var(--' + c + ')" stroke="var(--card)" stroke-width="2"/>'; });
    var u = D[D.length - 1]; s += '<text x="' + (x(T(u)) + 9) + '" y="' + (y(u[c]) + 4) + '" style="fill:var(--hd);font-weight:600">' + f(u[c], casas) + '</text><g data-h></g>';
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Gráfico de ' + c.toUpperCase() + ' com ' + D.length + ' medições. Os valores estão no histórico abaixo.">' + s + '</svg><div class="dica" hidden></div>';
    var svg = $('svg', el), dica = $('.dica', el), hh = $('[data-h]', el);
    svg.addEventListener('pointermove', function (ev) {
      var px = (ev.clientX - svg.getBoundingClientRect().left) * W / svg.clientWidth, p = D.reduce(function (a, q) { return Math.abs(x(T(q)) - px) < Math.abs(x(T(a)) - px) ? q : a; }), X = x(T(p));
      var j = A.filter(function (a) { return Math.abs(T(a) - T(p)) < 864e5; }).slice(0, 2);
      hh.innerHTML = '<line x1="' + X + '" x2="' + X + '" y1="' + cima + '" y2="' + (H - b) + '" stroke="var(--hd)"/><circle cx="' + X + '" cy="' + y(p[c]) + '" r="6" fill="var(--' + c + ')" stroke="var(--card)" stroke-width="2"/>';
      dica.hidden = false; dica.innerHTML = '<b>' + data(p.dt) + '</b><br>pH ' + f(p.ph, 2) + ' · KH ' + f(p.kh) + (j.length ? '<br>' + j.map(function (a) { return h(a.acao) + (a.qtd ? ', ' + h(a.qtd) : ''); }).join('<br>') : '');
      dica.style.left = X > W / 2 ? '' : X + 12 + 'px'; dica.style.right = X > W / 2 ? W - X + 12 + 'px' : '';
    });
    svg.addEventListener('pointerleave', function () { dica.hidden = true; hh.innerHTML = ''; });
  }

  function dlgManejo(t) {
    dlg.innerHTML = '<form method="dialog" novalidate><h2>Registrar manejo em ' + h(t.nome) + '</h2><div class="campos"><label class="campo t"><span>O que foi feito</span><select name="acao">' + ['TPA (troca parcial)', 'Dose de bicarbonato de sódio', 'Dose de carbonato de sódio', 'Kalkwasser', 'Dose de outro produto', 'Ajuste de CO₂', 'Ajuste de aeração', 'Troncos, folhas ou turfa', 'Limpeza do filtro', 'Entrada ou saída de animais', 'Calibração do medidor', 'Outro'].map(function (a) { return '<option>' + a + '</option>'; }).join('') + '</select></label>' +
      campo('qtd', 'Quantidade', '', { t: 1, tipo: 'text', ph: 'Ex.: 30 L ou 3 g', max: 40 }) + campo('dt', 'Data e hora', agora(), { tipo: 'datetime-local', t: 1 }) + campo('resp', 'Responsável', db.cfg.resp || '', { tipo: 'text', max: 40, t: 1 }) + campo('obs', 'Observação', '', { tipo: 'text', t: 1, max: 200 }) + '</div><div class="pe"><button class="btn" value="cancelar">Cancelar</button><button class="btn p" value="ok">Salvar manejo</button></div></form>';
    var F = $('form', dlg);
    F.addEventListener('submit', function (e) {
      if (!e.submitter || e.submitter.value !== 'ok') return;
      db.cfg.resp = F.resp.value.trim();
      db.regs.push({ id: id(), tanque: t.id, tipo: 'manejo', dt: F.dt.value || agora(), acao: F.acao.value, qtd: F.qtd.value.trim(), resp: db.cfg.resp, obs: F.obs.value.trim() });
      if (gravar()) avisar('Manejo salvo'); setTimeout(mostrar);
    });
    dlg.showModal();
  }

  /* ---------- Tela: ferramentas ---------- */
  function vFerramentas() {
    var PH = [6, 6.2, 6.4, 6.6, 6.8, 7, 7.2, 7.4, 7.6, 7.8, 8];
    tela.innerHTML = '<div class="cab"><h1>Ferramentas</h1></div><form class="meio" id="ff">' +
      '<div class="card"><h2>Volume do aquário</h2><div class="campos">' + campo('c', 'Comprimento (cm)', '100') + campo('l', 'Largura (cm)', '40') + campo('a', 'Altura (cm)', '50') + campo('fo', 'Borda sem água (cm)', '5') + campo('de', 'Areia e pedras (%)', '10') + campo('su', 'Água no sump (L)', '0') + '</div><div data-o="vol"></div></div>' +
      '<div class="card"><h2>Mistura de água para TPA</h2><div class="campos">' + campo('kt', 'KH da sua água', '8') + campo('ko', 'KH desejado', '4') + campo('vt', 'Volume da troca (L)', '40') + '</div><div data-o="mix"></div></div>' +
      '<div class="card"><h2>Amônia tóxica</h2><div class="campos">' + campo('ta', 'Amônia total (mg/L)', '0,5') + campo('pa', 'pH', '7,8') + campo('te', 'Temperatura (°C)', '26') + '</div><div data-o="nh3"></div></div>' +
      '<div class="card"><h2>Conversão de KH</h2><div class="campos">' + campo('kc', 'KH (dKH)', '8') + '</div><div data-o="conv"></div></div></form>' +
      '<div class="card"><h2>CO₂ na água doce, por pH e KH</h2><p class="mu">Valores em mg/L. Verde, de 10 a 25: bom para plantas. Amarelo, acima de 25: perigoso para os peixes. Sem cor: baixo.</p><div class="campos" style="max-width:400px"><label class="campo"><span>Seu pH</span><input id="cp" inputmode="decimal" value="7,0"></label><label class="campo"><span>Seu KH</span><input id="ck" inputmode="decimal" value="4"></label></div><p id="cr"></p><div class="tab"><table class="co2" id="tc"></table></div><small>A tabela só vale quando o KH é o único tampão. Taninos, substrato ativo e fosfato fazem o CO₂ parecer maior do que é. Não vale para água salgada.</small></div>' +
      '<div class="card"><div class="cab"><h2>Faixas por espécie</h2><button class="btn m" data-a="especie">Adicionar espécie</button></div><div class="tab"><table><thead><tr><th>Espécie ou grupo</th><th>Água</th><th class="d">pH</th><th class="d">KH</th><th class="d">°C</th><th></th></tr></thead><tbody>' + todasEspecies().map(function (s) { return '<tr><td>' + h(s.nome) + '</td><td>' + (s.tipo === 'doce' ? 'Doce' : 'Salgada') + '</td><td class="d">' + f(s.ph[0]) + ' a ' + f(s.ph[1]) + '</td><td class="d">' + f(s.kh[0], 0) + ' a ' + f(s.kh[1], 0) + '</td><td class="d">' + f(s.t[0], 0) + ' a ' + f(s.t[1], 0) + '</td><td>' + (s.minha ? '<button class="lnk" style="padding:4px" data-a="apagaesp" data-id="' + h(s.id) + '">Apagar</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div><small>Faixas usuais de aquarismo para animais de cativeiro. Confirme com o criador ou fornecedor.</small></div>';
    var F = $('#ff'), o = function (n, t) { $('[data-o=' + n + ']').innerHTML = t; }, grande = function (r, v, u, x) { return '<div class="tile"><small>' + r + '</small><b>' + v + ' <i>' + u + '</i></b>' + (x ? '<small>' + x + '</small>' : '') + '</div>'; };
    function calc() {
      var n = function (k) { return num(F[k].value); };
      o('vol', grande('Volume real de água', f(M.volumeAquario(n('c') || 0, n('l') || 0, n('a') || 0, n('fo') || 0, n('de') || 0, n('su') || 0), 0), 'L'));
      var kt = n('kt'), ko = n('ko'), vt = n('vt');
      if (kt === null || ko === null || vt === null) o('mix', ''); else if (ko <= kt) o('mix', kt ? grande('Misture', f(vt * ko / kt, 1) + ' L', 'da sua água', 'com ' + f(vt - vt * ko / kt, 1) + ' L de osmose reversa. Só para água doce.') : '<p class="mu">A água já tem KH 0.</p>'); else o('mix', grande('Dissolva', M.massa(M.dose('bicarbonato', vt, ko - kt)), 'de bicarbonato de sódio', 'nos ' + f(vt, 0) + ' L, antes de colocar no aquário.'));
      var ta = n('ta'), pa = n('pa'), te = n('te');
      if (ta !== null && pa !== null && te !== null) { var x = ta * M.fracaoNH3(pa, te); o('nh3', grande('Parte tóxica (NH₃)', f(x, 3), 'mg/L', '') + '<p style="margin-top:8px">' + (x > 0.05 ? selo('critico', 'Perigo: faça TPA hoje') : x > 0.02 ? selo('atencao', 'Atenção: estressa os peixes') : selo('ok', 'Baixa')) + '</p>'); } else o('nh3', '');
      var kc = n('kc'); o('conv', kc === null ? '' : '<div class="tiles">' + grande('CaCO₃', f(kc * 17.848, 0), 'mg/L (ppm)') + grande('Alcalinidade', f(kc * M.MEQ, 2), 'meq/L') + '</div>');
    }
    function co2() {
      var p = num($('#cp').value), k = num($('#ck').value), ok = p !== null && k !== null && p >= 4 && p <= 10 && k >= 0;
      var mais = function (L, v) { return L.reduce(function (a, b) { return Math.abs(b - v) < Math.abs(a - v) ? b : a; }); }, cp = ok && p >= 5.9 && p <= 8.1 && k >= 0.5 && k <= 12.5 ? mais(PH, p) : null, ck = cp ? Math.min(12, Math.max(1, Math.round(k))) : null, s = '<thead><tr><th>KH \\ pH</th>' + PH.map(function (q) { return '<th>' + f(q) + '</th>'; }).join('') + '</tr></thead><tbody>';
      for (var i = 1; i <= 12; i++) s += '<tr><th>' + i + '</th>' + PH.map(function (q) { var v = M.co2Doce(i, q); return '<td class="' + (v > 25 ? 'alto' : v >= 10 ? 'bom' : '') + (q === cp && i === ck ? ' aqui' : '') + '">' + f(v, v < 10 ? 1 : 0) + '</td>'; }).join('') + '</tr>';
      $('#tc').innerHTML = s + '</tbody>'; $('#cr').innerHTML = ok ? 'Com pH ' + f(p, 2) + ' e KH ' + f(k) + ': <b>' + f(M.co2Doce(k, p)) + ' mg/L de CO₂</b>' : '';
    }
    F.addEventListener('input', calc); F.addEventListener('submit', function (e) { e.preventDefault(); }); $('#cp').addEventListener('input', co2); $('#ck').addEventListener('input', co2); calc(); co2();
  }
  function dlgEspecie() {
    dlg.innerHTML = '<form method="dialog" novalidate><h2>Adicionar espécie</h2><div class="campos">' + campo('nome', 'Nome', '', { tipo: 'text', t: 1, max: 60 }) + '<label class="campo t"><span>Água</span><select name="tipo"><option value="doce">Doce</option><option value="salgado">Salgada</option></select></label>' + campo('p0', 'pH mínimo', '') + campo('p1', 'pH máximo', '') + campo('k0', 'KH mínimo', '') + campo('k1', 'KH máximo', '') + campo('t0', 'Temperatura mínima', '') + campo('t1', 'Temperatura máxima', '') + '</div><p class="critico al" data-erro hidden></p><div class="pe"><button class="btn" value="cancelar">Cancelar</button><button class="btn p" value="ok">Salvar espécie</button></div></form>';
    var F = $('form', dlg);
    F.addEventListener('submit', function (e) {
      if (!e.submitter || e.submitter.value !== 'ok') return; e.preventDefault();
      var n = ['p0', 'p1', 'k0', 'k1', 't0', 't1'].map(function (k) { return num(F[k].value); });
      if (!F.nome.value.trim() || n.indexOf(null) >= 0 || n[0] > n[1] || n[2] > n[3] || n[4] > n[5] || n[0] < 4 || n[1] > 10 || n[2] < 0 || n[3] > 30) { var p = $('[data-erro]', F); p.hidden = false; p.textContent = 'Preencha o nome e as três faixas, com o mínimo menor que o máximo.'; return; }
      db.especies.push({ id: 'm-' + id(), nome: F.nome.value.trim(), grupo: 'Minhas espécies', tipo: F.tipo.value, ph: [n[0], n[1]], kh: [n[2], n[3]], t: [n[4], n[5]], minha: true });
      if (gravar()) { dlg.close(); avisar('Espécie salva'); mostrar(); }
    });
    dlg.showModal();
  }

  /* ---------- Tela: dados ---------- */
  function vDados() {
    tela.innerHTML = '<div class="cab"><h1>Dados</h1></div><div class="meio"><div class="card"><h2>Cópia de segurança</h2><p class="mu">Tudo fica gravado só neste aparelho e navegador. Limpar os dados do navegador apaga o histórico. Baixe uma cópia de vez em quando e use o mesmo arquivo para levar os tanques a outro aparelho.</p><p>' + db.tanques.length + (db.tanques.length === 1 ? ' tanque e ' : ' tanques e ') + db.regs.length + (db.regs.length === 1 ? ' registro' : ' registros') + '. Última cópia: ' + (db.cfg.backup ? data(db.cfg.backup) : 'nunca') + '.</p><div class="acoes"><button class="btn p" data-a="backup">Baixar cópia</button><label class="btn" for="arq">Abrir cópia</label><input id="arq" type="file" accept=".json,application/json" style="position:absolute;opacity:0;width:1px;height:1px;min-height:0;padding:0"></div></div>' +
      '<div class="card"><h2>Instalar no aparelho</h2><p class="mu">Instalado, o Barracuda abre como aplicativo e funciona sem internet.</p><p><b>Android e PC (Chrome ou Edge):</b> menu do navegador, Instalar aplicativo.</p><p><b>iPhone e iPad (Safari):</b> Compartilhar, Adicionar à Tela de Início.</p><div class="acoes"><button class="btn" data-a="instalar"' + (instalar ? '' : ' hidden') + '>Instalar agora</button></div></div></div>' +
      '<div class="card"><h2>Como o Barracuda calcula</h2><p><b>Água doce:</b> CO₂ = 3 × KH × 10^(7 − pH). Com o CO₂ definido pela aeração, o pH sobe ou desce com o KH. Por isso o plano sempre resolve o KH primeiro.</p><p><b>Água salgada:</b> essa fórmula não vale no mar. O app resolve o equilíbrio de carbonatos e boratos com temperatura e salinidade e compara com o CO₂ do ar.</p><p><b>Segurança:</b> por padrão, cada etapa muda no máximo 0,2 de pH e 1 dKH por dia, e troca no máximo 25% da água.</p><p><b>Limites:</b> taninos, substrato ativo, fosfatos e erro de teste mudam o resultado. O pH previsto é uma estimativa: a medição antes de cada etapa é que manda. Em caso de animais passando mal, procure um veterinário ou especialista.</p></div><p class="rod">Barracuda 1.1, um produto <a href="/">Axia Suporte PME</a>.</p>';
    $('#arq').addEventListener('change', function () {
      var a = this.files[0]; if (!a) return; var campoArq = this;
      a.text().then(function (s) {
        var d = null; try { d = JSON.parse(s); } catch (e) {}
        if (!valido(d)) { avisar('Este arquivo não é uma cópia do Barracuda'); return; }
        if (db.tanques.length && !confirm('Juntar com os dados deste aparelho? Registros iguais não são repetidos e, em caso de diferença, vale o arquivo.')) return;
        ['tanques', 'regs', 'especies'].forEach(function (k) { var novos = {}; (d[k] || []).forEach(function (x) { novos[x.id] = 1; }); db[k] = db[k].filter(function (x) { return !novos[x.id]; }).concat(d[k] || []); });
        db.seq = Math.max(db.seq, +d.seq || 0, db.tanques.length); if (gravar()) { avisar('Cópia aberta: ' + d.tanques.length + ' tanques'); mostrar(); }
      }).finally(function () { campoArq.value = ''; });
    });
  }
  function valido(d) {
    var nOk = function (x) { return typeof x === 'number' && isFinite(x); }, idOk = function (x) { return typeof x === 'string' && /^[\w-]{1,40}$/.test(x); }, par = function (p) { return Array.isArray(p) && p.length === 2 && p.every(nOk); };
    return !!d && Array.isArray(d.tanques) && Array.isArray(d.regs) && d.tanques.every(function (t) { return t && idOk(t.id) && typeof t.cod === 'string' && typeof t.nome === 'string' && (t.tipo === 'doce' || t.tipo === 'salgado') && nOk(t.vol) && (!t.plano || Array.isArray(t.plano.linhas)); }) &&
      d.regs.every(function (r) { return r && idOk(r.id) && typeof r.dt === 'string' && (r.tipo !== 'medicao' || (nOk(r.ph) && nOk(r.kh))); }) && (!d.especies || (Array.isArray(d.especies) && d.especies.every(function (s) { return s && idOk(s.id) && typeof s.nome === 'string' && typeof s.grupo === 'string' && par(s.ph) && par(s.kh) && par(s.t); })));
  }

  /* ---------- Exportações ---------- */
  function csv(t) {
    // Texto que começa com = + - @ ganha apóstrofo, para a planilha não executar como fórmula.
    var q = function (x) { x = String(x === null || x === undefined ? '' : x); if (/^[=+\-@\t]/.test(x)) x = "'" + x; return '"' + x.replace(/"/g, '""') + '"'; };
    var L = [['Tanque', 'Identificação', 'Data e hora', 'Registro', 'pH', 'KH (dKH)', 'Temperatura', 'Amônia total', 'pH alvo', 'KH alvo', 'Quantidade', 'Responsável', 'Observação']];
    regsDe(t.id).reverse().forEach(function (r) { L.push([t.nome, t.cod, data(r.dt), r.tipo === 'medicao' ? 'Medição' : r.acao, ed(r.ph), ed(r.kh), ed(r.temp), ed(r.tan), ed(r.phAlvo), ed(r.khAlvo), r.qtd, r.resp, r.obs]); });
    baixar('barracuda-' + arq(t.cod) + '.csv', '\ufeff' + L.map(function (l) { return l.map(q).join(';'); }).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function arq(s) { return s.normalize('NFD').replace(/[^\w-]+/g, '') || 'tanque'; }
  function ics(t) {
    var d = new Date(Date.now() + 864e5), z = function (x) { return agora(x).replace(/[-:]/g, '') + '00'; }; d.setHours(20, 0);
    var tx = ('Medir pH e KH: ' + t.nome).replace(/([\\,;])/g, '\\$1').replace(/[\r\n]/g, ' ');
    baixar('lembrete-' + arq(t.cod) + '.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Axia//Barracuda//PT', 'BEGIN:VEVENT', 'UID:' + t.id + '@barracuda.axia', 'DTSTAMP:' + z(new Date()), 'DTSTART:' + z(d), 'DURATION:PT15M', 'RRULE:FREQ=DAILY;INTERVAL=' + t.intervalo, 'SUMMARY:' + tx, 'URL:https://www.axiasuporte.com.br/barracuda/', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + tx, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), 'text/calendar');
  }
  function exemplo() {
    var t = { id: id(), cod: 'EX-01', nome: 'Exemplo: ciclídeos do Malawi', tipo: 'doce', vol: 240, especies: ['malawi'], khRep: 3, temp: 26, sal: 35, intervalo: 3, injecao: false, criado: agora() };
    [[28, 7.4, 4], [25, 7.4, 4.2], [22, 7.5, 5], [20, 7.6, 5.8], [18, 7.7, 6.4], [15, 7.8, 7.2], [11, 7.9, 7.4], [8, 7.9, 7.3], [4, 7.8, 7], [1, 7.9, 7.1]].forEach(function (x) { db.regs.push({ id: id(), tanque: t.id, tipo: 'medicao', dt: agora(new Date(Date.now() - x[0] * 864e5)), ph: x[1], kh: x[2], temp: 26, tan: null, phAlvo: 8.1, khAlvo: 7, obs: '', resp: 'Exemplo' }); });
    [[24, '6 g'], [21, '6 g'], [19, '5 g']].forEach(function (x) { db.regs.push({ id: id(), tanque: t.id, tipo: 'manejo', dt: agora(new Date(Date.now() - x[0] * 864e5)), acao: 'Dose de bicarbonato de sódio', qtd: x[1], obs: '', resp: 'Exemplo' }); });
    db.tanques.push(t); if (gravar()) location.hash = '#tanque/' + t.id;
  }

  /* ---------- Ações gerais ---------- */
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-a]'); if (!b) return; var a = b.dataset.a, i = b.dataset.id, t = tanque(i);
    if (a === 'novo') dlgTanque(); else if (a === 'editar' && t) dlgTanque(t); else if (a === 'manejo') dlgManejo(t); else if (a === 'especie') dlgEspecie(); else if (a === 'csv') csv(t); else if (a === 'ics') ics(t); else if (a === 'exemplo') exemplo();
    else if (a === 'etapa') {
      var l = t.plano.linhas[+b.dataset.n], ant = t.plano.linhas[+b.dataset.n - 1];
      if (ant && ant.feito && Date.now() - new Date(ant.feito) < 20 * 36e5 && !confirm('A etapa anterior foi aplicada há menos de 20 horas. Aplicar duas etapas juntas pode estressar os animais. Marcar mesmo assim?')) return;
      l.feito = agora(); db.regs.push({ id: id(), tanque: t.id, tipo: 'manejo', dt: l.feito, acao: 'Plano, etapa ' + l.dia, qtd: l.texto, obs: '', resp: db.cfg.resp || '' }); if (gravar()) avisar('Etapa registrada'); mostrar();
    } else if (a === 'fimplano') { if (t.plano.linhas.every(function (x) { return x.feito; }) || confirm('Encerrar o plano? As etapas já feitas continuam no histórico.')) { delete t.plano; gravar(); mostrar(); } }
    else if (a === 'apagar') { if (confirm('Apagar este registro?')) { db.regs = db.regs.filter(function (r) { return r.id !== i; }); gravar(); mostrar(); } }
    else if (a === 'apagaesp') { if (confirm('Apagar esta espécie? Ela sai também dos tanques.')) { db.especies = db.especies.filter(function (s) { return s.id !== i; }); db.tanques.forEach(function (x) { x.especies = (x.especies || []).filter(function (s) { return s !== i; }); }); gravar(); mostrar(); } }
    else if (a === 'excluir') { if (confirm('Excluir ' + t.nome + ' e todo o histórico dele? Não dá para desfazer.')) { db.tanques = db.tanques.filter(function (x) { return x.id !== i; }); db.regs = db.regs.filter(function (r) { return r.tanque !== i; }); gravar(); location.hash = '#tanques'; } }
    else if (a === 'backup') { db.cfg.backup = agora(); gravar(); baixar('barracuda-copia-' + agora().slice(0, 10) + '.json', JSON.stringify(db, null, 1), 'application/json'); mostrar(); }
    else if (a === 'instalar' && instalar) { instalar.prompt(); instalar = null; b.hidden = true; }
  });
  $('#tema').addEventListener('click', function () { var n = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; db.cfg.tema = n; gravar(); });
  var instalar = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); instalar = e; var b = $('[data-a=instalar]'); if (b) b.hidden = false; });
  if (navigator.storage && navigator.storage.persist && db.tanques.length) navigator.storage.persist().catch(function () {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  mostrar();
})();
