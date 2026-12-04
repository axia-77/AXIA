/** Rode esta função uma vez para instalar o robô (gatilho de 5 min + chave da telemetria). */
function executarInstalacao() {
  return instalar();
}

/**
 * Axia Monitor — robô de disponibilidade e uso dos sistemas da Axia.
 * Projeto Apps Script na conta contato@axiasuporte.com.br (dona do Firebase axia-portal).
 *
 * O que faz:
 *  1) A cada 5 minutos (gatilho): lê o catálogo "sistemas" no Firestore, acessa a URL de cada sistema,
 *     mede tempo de resposta e grava o resultado em status/{id} e em metricas/{id}_{AAAAMMDD} (por hora).
 *     Também conta quem está online (presença recebida nos últimos 3 minutos) e limpa presenças antigas.
 *  2) Web App (doPost): recebe o "sinal de vida" (heartbeat) enviado pelos sistemas a cada minuto,
 *     com o id do sistema, a sessão e o e-mail do usuário, e grava em presenca/ e metricas/.
 *
 * Instalação: veja _portal/LEIA-ME.md, seção "Axia Monitor".
 * Gravação no Firestore com a conta dona do projeto (token OAuth do Apps Script), por isso as regras
 * do Firestore não bloqueiam o robô. O painel lê esses dados como administrador.
 */

var MON = {
  projectId: 'axia-portal',
  fuso: 'America/Sao_Paulo',
  onlineMinutos: 3,          // presença considerada "online" se o último sinal tem até 3 min
  limparPresencaHoras: 12,   // presenças mais antigas que isso são apagadas
  lentoMs: 4000              // acima disso o sistema é marcado como "lento"
};

/* ============================================================
 * 1) Verificação periódica
 * ============================================================ */

function verificarTudo() {
  var sistemas = fsList_('sistemas').filter(function (s) { return s.monitorar !== false && s.url; });
  var agora = new Date();
  var dia = Utilities.formatDate(agora, MON.fuso, 'yyyyMMdd');
  var hora = Utilities.formatDate(agora, MON.fuso, 'HH');

  // Online agora, por sistema
  var presencas = fsList_('presenca');
  var limiteOnline = agora.getTime() - MON.onlineMinutos * 60000;
  var limiteLimpeza = agora.getTime() - MON.limparPresencaHoras * 3600000;
  var online = {};
  presencas.forEach(function (p) {
    var t = p.ultimo ? new Date(p.ultimo).getTime() : 0;
    if (t < limiteLimpeza) { fsDelete_('presenca/' + p._id); return; }
    if (t >= limiteOnline) {
      online[p.sistemaId] = online[p.sistemaId] || {};
      online[p.sistemaId][p.usuario || p._id] = true;
    }
  });

  sistemas.forEach(function (s) {
    var r = checar_(s.url);
    var usuariosOnline = Object.keys(online[s._id] || {});
    var estado = !r.up ? 'fora' : (r.ms > MON.lentoMs ? 'lento' : 'ok');

    fsSet_('status/' + s._id, {
      sistemaId: s._id,
      nome: s.nome || s._id,
      estado: estado,
      up: r.up,
      http: r.http,
      ms: r.ms,
      detalhe: r.detalhe,
      online: usuariosOnline.length,
      usuariosOnline: usuariosOnline.slice(0, 30),
      verificadoEm: agora
    });

    var h = 'h' + hora;
    var transforms = [
      { fieldPath: 'checks.' + h, increment: { integerValue: '1' } },
      { fieldPath: 'msSoma.' + h, increment: { integerValue: String(r.ms || 0) } }
    ];
    if (r.up) transforms.push({ fieldPath: 'ups.' + h, increment: { integerValue: '1' } });
    transforms.push({ fieldPath: 'picoOnline.' + h, maximum: { integerValue: String(usuariosOnline.length) } });
    fsCommit_('metricas/' + s._id + '_' + dia, { sistemaId: s._id, dia: dia }, transforms);
  });
}

/** Acessa a URL e decide se o sistema está no ar. */
function checar_(url) {
  var t0 = Date.now();
  try {
    var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: true });
    var ms = Date.now() - t0;
    var code = resp.getResponseCode();
    var corpo = resp.getContentText().slice(0, 20000);
    var erros = [
      'Script function not found', 'Sorry, unable to open the file', 'unable to open the file at this time',
      'Não é possível abrir o arquivo', 'não foi possível abrir o arquivo', 'Função de script não encontrada',
      'TypeError:', 'ReferenceError:', 'Exception:'
    ];
    var corpoMin = corpo.toLowerCase();
    var achou = erros.filter(function (e) { return corpoMin.indexOf(e.toLowerCase()) !== -1; })[0];
    if (code >= 500) return { up: false, http: code, ms: ms, detalhe: 'Erro do servidor (' + code + ')' };
    if (code === 404) return { up: false, http: code, ms: ms, detalhe: 'Endereço não encontrado (404)' };
    if (achou) return { up: false, http: code, ms: ms, detalhe: 'Erro na página: ' + achou };
    var login = /accounts\.google\.com|ServiceLogin|Fazer login/.test(corpo);
    return { up: true, http: code, ms: ms, detalhe: login ? 'No ar (pede login Google)' : 'No ar' };
  } catch (e) {
    return { up: false, http: 0, ms: Date.now() - t0, detalhe: 'Sem resposta: ' + String(e.message || e).slice(0, 120) };
  }
}

/* ============================================================
 * 2) Sinal de vida dos sistemas (Web App)
 * ============================================================ */

function doPost(e) {
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var chave = PropertiesService.getScriptProperties().getProperty('CHAVE_TELEMETRIA');
    if (!chave || b.k !== chave) return json_({ ok: false, erro: 'chave' });
    var sistemaId = String(b.s || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
    var sessao = String(b.sid || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 80);
    var usuario = String(b.u || 'anônimo').toLowerCase().slice(0, 120);
    if (!sistemaId || !sessao) return json_({ ok: false, erro: 'dados' });

    var agora = new Date();
    var dia = Utilities.formatDate(agora, MON.fuso, 'yyyyMMdd');
    var hora = 'h' + Utilities.formatDate(agora, MON.fuso, 'HH');
    var docPresenca = 'presenca/' + sistemaId + '__' + sessao;

    var dados = { sistemaId: sistemaId, sessao: sessao, usuario: usuario, ultimo: agora };
    if (b.n) dados.inicio = agora;
    fsSet_(docPresenca, dados, true);

    var transforms = [];
    if (b.n) transforms.push({ fieldPath: 'acessos.' + hora, increment: { integerValue: '1' } });
    var campos = { sistemaId: sistemaId, dia: dia };
    var mapa = {}; mapa[usuario] = true;
    fsCommit_('metricas/' + sistemaId + '_' + dia, campos, transforms, { usuarios: mapa });
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, erro: String(err.message || err).slice(0, 200) });
  }
}

function doGet() {
  return json_({ ok: true, servico: 'Axia Monitor' });
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 * Instalação (rodar uma vez, pelo editor)
 * ============================================================ */

/** Cria a chave da telemetria (se não existir) e o gatilho de 5 em 5 minutos. Mostra a chave no log. */
function instalar() {
  var props = PropertiesService.getScriptProperties();
  var chave = props.getProperty('CHAVE_TELEMETRIA');
  if (!chave) {
    chave = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('CHAVE_TELEMETRIA', chave);
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'verificarTudo') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('verificarTudo').timeBased().everyMinutes(5).create();
  verificarTudo();
  Logger.log('Instalado. Chave da telemetria: ' + chave);
  return chave;
}

/* ============================================================
 * Firestore (REST) com o token da conta dona do projeto
 * ============================================================ */

function fsBase_() {
  return 'https://firestore.googleapis.com/v1/projects/' + MON.projectId + '/databases/(default)/documents';
}

function fsHeaders_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
}

function fsList_(colecao) {
  var out = [], token = '';
  do {
    var url = fsBase_() + '/' + colecao + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    var r = UrlFetchApp.fetch(url, { headers: fsHeaders_(), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) break;
    var j = JSON.parse(r.getContentText());
    (j.documents || []).forEach(function (d) {
      var o = de_({ mapValue: { fields: d.fields || {} } });
      o._id = decodeURIComponent(d.name.split('/').pop());
      out.push(o);
    });
    token = j.nextPageToken || '';
  } while (token);
  return out;
}

function fsSet_(caminho, obj, merge) {
  var url = fsBase_() + '/' + caminho;
  if (merge) url += '?' + Object.keys(obj).map(function (k) { return 'updateMask.fieldPaths=' + encodeURIComponent(k); }).join('&');
  UrlFetchApp.fetch(url, {
    method: 'patch', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ fields: para_({}, obj).mapValue.fields })
  });
}

function fsDelete_(caminho) {
  UrlFetchApp.fetch(fsBase_() + '/' + caminho, { method: 'delete', headers: fsHeaders_(), muteHttpExceptions: true });
}

/** Grava campos simples (merge) + incrementos/máximos num mesmo documento, de forma atômica. */
function fsCommit_(caminho, campos, transforms, mapas) {
  var nome = 'projects/' + MON.projectId + '/databases/(default)/documents/' + caminho;
  var fields = para_({}, campos).mapValue.fields;
  var mask = Object.keys(campos).map(function (k) { return k; });
  if (mapas) {
    Object.keys(mapas).forEach(function (m) {
      fields[m] = para_({}, mapas[m]);
      Object.keys(mapas[m]).forEach(function (chave) { mask.push(m + '.`' + chave.replace(/`/g, '') + '`'); });
    });
  }
  var write = { update: { name: nome, fields: fields }, updateMask: { fieldPaths: mask } };
  if (transforms && transforms.length) write.updateTransforms = transforms;
  UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + MON.projectId + '/databases/(default)/documents:commit', {
    method: 'post', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ writes: [write] })
  });
}

function para_(_, v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(function (x) { return para_(null, x); }) } };
  var f = {};
  Object.keys(v).forEach(function (k) { f[k] = para_(null, v[k]); });
  return { mapValue: { fields: f } };
}

function de_(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(de_);
  if ('mapValue' in v) {
    var o = {}, f = v.mapValue.fields || {};
    Object.keys(f).forEach(function (k) { o[k] = de_(f[k]); });
    return o;
  }
  return null;
}
