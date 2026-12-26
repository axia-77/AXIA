/**
 * Axia Avaliações: leitor do Perfil da Empresa no Google (projeto Apps Script separado, conta contato@).
 * Lê as avaliações sem resposta, entrega ao robô Axia Monitor e publica só o que ele devolver:
 * agradecimentos de elogio (onde a gestão ligou) e respostas de reclamação já aprovadas por um gestor no APIS.
 *
 * Antes: o projeto do Google Cloud ligado a este script precisa ter o acesso à API aprovado pelo Google.
 * Instalar: rode instalar() uma vez. Ela mostra o código do leitor para gravar na propriedade AVAL_LEITOR do robô.
 */
var ROBO = 'https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec';
var API = 'https://mybusiness.googleapis.com/v4/';

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t); });
  var corpo = ScriptApp.getIdentityToken().split('.')[1];
  var t = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(corpo)).getDataAsString());
  Logger.log('AVAL_LEITOR = ' + t.aud);
  Logger.log(Object.keys(perfis_()).length + ' perfis encontrados.');
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(15).create();
}

function google_(metodo, url, corpo) {
  var o = { method: metodo, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (corpo) { o.contentType = 'application/json'; o.payload = JSON.stringify(corpo); }
  var r = UrlFetchApp.fetch(url, o), cod = r.getResponseCode(), j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { }
  if (cod !== 200) throw new Error((j.error && j.error.message) || 'Google respondeu ' + cod);
  return j;
}

/** { 'accounts/1/locations/2': 'Nome (cidade)' }. Muda pouco: 6 h em cache. */
function perfis_() {
  var cache = CacheService.getScriptCache(), g = cache.get('perfis');
  if (g) return JSON.parse(g);
  var out = {}, vistos = {};
  (google_('get', 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts').accounts || []).forEach(function (c) {
    var tk = '';
    do {
      var j = google_('get', 'https://mybusinessbusinessinformation.googleapis.com/v1/' + c.name + '/locations?pageSize=100&readMask=name,title,storefrontAddress' + (tk ? '&pageToken=' + encodeURIComponent(tk) : ''));
      (j.locations || []).forEach(function (l) {
        if (vistos[l.name]) return;
        vistos[l.name] = true;
        var cid = l.storefrontAddress && l.storefrontAddress.locality;
        out[c.name + '/' + l.name] = l.title + (cid ? ' (' + cid + ')' : '');
      });
      tk = j.nextPageToken || '';
    } while (tk);
  });
  cache.put('perfis', JSON.stringify(out), 21600);
  return out;
}

function robo_(dados) {
  dados.acao = 'avaliacoes'; dados.op = 'receber'; dados.identidade = ScriptApp.getIdentityToken();
  var r = UrlFetchApp.fetch(ROBO, { method: 'post', contentType: 'text/plain', payload: JSON.stringify(dados), muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  if (!j.ok) throw new Error('Robô: ' + j.erro);
  return j;
}

function sincronizar() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var perfis = perfis_(), lista = [], notas = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
    Object.keys(perfis).forEach(function (p) {
      try {
        // As 50 mais recentes bastam: o robô só trata o que chegou depois de ligar.
        (google_('get', API + p + '/reviews?pageSize=50&orderBy=' + encodeURIComponent('updateTime desc')).reviews || []).forEach(function (v) {
          if (v.reviewReply) return;
          lista.push({ perfil: p, id: v.name, autor: (v.reviewer && !v.reviewer.isAnonymous && v.reviewer.displayName) || '', nota: notas[v.starRating] || 0, texto: original_(v.comment), criadaEm: v.createTime });
        });
      } catch (e) { Logger.log(perfis[p] + ': ' + e.message); }
    });
    var r = robo_({ perfis: perfis, avaliacoes: lista }), feitos = [];
    (r.publicar || []).forEach(function (x) {
      if (!/^accounts\/[^\/]+\/locations\/[^\/]+\/reviews\/[^\/]+$/.test(x.id)) return;
      var res = { e: x.e, c: x.c, ok: true };
      try { google_('put', API + x.id + '/reply', { comment: x.texto }); }
      catch (e) { res.ok = false; res.erro = e.message; Logger.log(x.id + ': ' + e.message); }
      if (x.c) feitos.push(res);
    });
    if (feitos.length) robo_({ resultados: feitos });
  } finally { lock.releaseLock(); }
}

/** O Google às vezes junta a tradução ao texto; fica só o original. */
function original_(t) {
  t = String(t || '');
  var i = t.indexOf('(Original)');
  if (i !== -1) return t.slice(i + 10).trim();
  i = t.indexOf('(Translated by Google)');
  return (i > 0 ? t.slice(0, i) : t).trim();
}
