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
    if (b.acao === 'admin') return json_(adminAcao_(b));
    if (b.acao === 'anexo') return json_(anexoAcao_(b));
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
 * 3) Administração de acessos do portal (Configurações)
 *    Chamado pelo portal com o token de login de um administrador da Axia.
 *    Cria contas com senha inicial, troca senha e ativa/desativa contas no Firebase Authentication.
 * ============================================================ */

var ADM = {
  apiKey: 'AIzaSyCsrERYytM4fnt98Cgzf0sHrnQJrdnNygk',
  idtk: 'https://identitytoolkit.googleapis.com/v1/'
};

function adminAcao_(b) {
  var gestor = verificarGestor_(String(b.idToken || ''));
  if (!gestor) return { ok: false, erro: 'Sem permissão para gerenciar acessos.' };
  var email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, erro: 'E-mail inválido.' };
  var op = String(b.op || '');

  // Master do cliente: só mexe em contas da própria empresa e nunca em administradores da Axia.
  if (gestor.papel === 'master') {
    var alvo = fsGet_('usuarios/' + email);
    if (op === 'criar') {
      if (String(b.empresaId || '') !== gestor.empresaId) return { ok: false, erro: 'Você só pode criar acessos da sua empresa.' };
      if (alvo && alvo.empresaId !== gestor.empresaId) return { ok: false, erro: 'Esse e-mail já tem acesso em outra empresa. Fale com a Axia.' };
      if (!alvo && buscarConta_(email)) return { ok: false, erro: 'Esse e-mail já tem uma conta. Fale com a Axia para liberar.' };
    } else {
      if (!alvo || alvo.empresaId !== gestor.empresaId) return { ok: false, erro: 'Esse acesso não é da sua empresa.' };
    }
    if (alvo && alvo.papel === 'admin') return { ok: false, erro: 'Sem permissão sobre administradores da Axia.' };
  }

  if (op === 'criar') {
    var senha = String(b.senha || '');
    if (senha.length < 8) return { ok: false, erro: 'A senha precisa ter pelo menos 8 caracteres.' };
    var existente = buscarConta_(email);
    if (existente) {
      idtk_('accounts:update', { localId: existente.localId, password: senha, emailVerified: true, disableUser: false });
      return { ok: true, criado: false, mensagem: 'A conta já existia: senha inicial redefinida.' };
    }
    var r = idtk_('accounts', { email: email, password: senha, displayName: String(b.nome || '').slice(0, 120), emailVerified: true });
    return { ok: true, criado: true, uid: r.localId };
  }

  var conta = buscarConta_(email);

  if (op === 'senha') {
    var nova = String(b.senha || '');
    if (nova.length < 8) return { ok: false, erro: 'A senha precisa ter pelo menos 8 caracteres.' };
    if (!conta) {
      var c = idtk_('accounts', { email: email, password: nova, emailVerified: true });
      return { ok: true, criado: true, uid: c.localId };
    }
    idtk_('accounts:update', { localId: conta.localId, password: nova });
    return { ok: true };
  }

  if (op === 'ativo') {
    if (!conta) return { ok: true, semConta: true };
    if (conta.email === gestor.email) return { ok: false, erro: 'Você não pode desativar a própria conta.' };
    idtk_('accounts:update', { localId: conta.localId, disableUser: !b.ativo });
    return { ok: true };
  }

  if (op === 'info') {
    if (!conta) return { ok: true, existe: false };
    return {
      ok: true, existe: true, desativada: !!conta.disabled,
      provedores: (conta.providerUserInfo || []).map(function (p) { return p.providerId; }),
      ultimoLogin: conta.lastLoginAt ? new Date(Number(conta.lastLoginAt)).toISOString() : null
    };
  }

  return { ok: false, erro: 'Operação desconhecida.' };
}

/**
 * Confere o token de login (Firebase) e se o e-mail é administrador da Axia ou master de um cliente, ativo
 * no Firestore. Devolve { email, papel, empresaId } ou null.
 */
function verificarGestor_(idToken) {
  if (!idToken) return null;
  var r = UrlFetchApp.fetch(ADM.idtk + 'accounts:lookup?key=' + ADM.apiKey, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ idToken: idToken })
  });
  if (r.getResponseCode() !== 200) return null;
  var u = (JSON.parse(r.getContentText()).users || [])[0];
  if (!u || !u.email || !u.emailVerified || u.disabled) return null;
  var email = u.email.toLowerCase();
  var perfil = fsGet_('usuarios/' + email);
  if (!perfil || perfil.ativo !== true) return null;
  if (perfil.papel !== 'admin' && perfil.papel !== 'master') return null;
  return { email: email, papel: perfil.papel, empresaId: perfil.empresaId || '' };
}

/* ============================================================
 * 4) Anexos dos chamados (Etapa 2)
 *    Os arquivos ficam PRIVADOS no Google Drive da conta dona do robô, numa pasta por empresa e por chamado.
 *    Só quem participa do chamado (ou o master da empresa, ou a Axia) envia e baixa.
 * ============================================================ */

var ANX = { pastaRaiz: 'Axia Portal - Anexos de chamados', maxBytes: 10 * 1024 * 1024 };

function anexoAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo no portal.' };
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var chamadoId = String(b.chamadoId || '').replace(/[^a-z0-9_-]/gi, '');
  if (!empresaId || !chamadoId) return { ok: false, erro: 'Chamado inválido.' };
  var chamado = fsGet_('empresas/' + empresaId + '/chamados/' + chamadoId);
  if (!chamado) return { ok: false, erro: 'Chamado não encontrado.' };
  var pode = u.papel === 'admin'
    || (u.empresaId === empresaId && (u.papel === 'master' || (chamado.participantes || []).indexOf(u.email) !== -1));
  if (!pode) return { ok: false, erro: 'Você não participa deste chamado.' };

  if (b.op === 'enviar') {
    var nome = String(b.nome || 'arquivo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
    var tipo = String(b.tipo || 'application/octet-stream').slice(0, 100);
    var bytes = Utilities.base64Decode(String(b.dados || ''));
    if (!bytes.length) return { ok: false, erro: 'Arquivo vazio.' };
    if (bytes.length > ANX.maxBytes) return { ok: false, erro: 'Arquivo maior que 10 MB.' };
    var pasta = pastaChamado_(empresaId, chamadoId);
    var arq = pasta.createFile(Utilities.newBlob(bytes, tipo, nome));
    arq.setDescription('axia:' + empresaId + '/' + chamadoId);
    return { ok: true, anexo: { id: arq.getId(), nome: nome, tipo: tipo, tamanho: bytes.length } };
  }

  if (b.op === 'baixar') {
    var id = String(b.arquivoId || '');
    var f;
    try { f = DriveApp.getFileById(id); } catch (e) { return { ok: false, erro: 'Arquivo não encontrado.' }; }
    if (f.getDescription() !== 'axia:' + empresaId + '/' + chamadoId) return { ok: false, erro: 'Arquivo não pertence a este chamado.' };
    var blob = f.getBlob();
    return { ok: true, nome: f.getName(), tipo: blob.getContentType(), dados: Utilities.base64Encode(blob.getBytes()) };
  }

  return { ok: false, erro: 'Operação desconhecida.' };
}

/** Pasta do chamado: raiz > empresa > chamado (criadas na primeira vez). */
function pastaChamado_(empresaId, chamadoId) {
  return subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), chamadoId);
}
function pastaRaizAnexos_() {
  var props = PropertiesService.getScriptProperties();
  var raizId = props.getProperty('PASTA_ANEXOS');
  if (raizId) { try { return DriveApp.getFolderById(raizId); } catch (e) {} }
  var raiz = DriveApp.createFolder(ANX.pastaRaiz);
  props.setProperty('PASTA_ANEXOS', raiz.getId());
  return raiz;
}
function subpasta_(pai, nome) {
  var it = pai.getFoldersByName(nome);
  return it.hasNext() ? it.next() : pai.createFolder(nome);
}

/** Confere o token de login e devolve { email, papel, empresaId } de qualquer usuário ativo do portal. */
function verificarUsuario_(idToken) {
  if (!idToken) return null;
  var r = UrlFetchApp.fetch(ADM.idtk + 'accounts:lookup?key=' + ADM.apiKey, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ idToken: idToken })
  });
  if (r.getResponseCode() !== 200) return null;
  var u = (JSON.parse(r.getContentText()).users || [])[0];
  if (!u || !u.email || !u.emailVerified || u.disabled) return null;
  var email = u.email.toLowerCase();
  var perfil = fsGet_('usuarios/' + email);
  if (!perfil || perfil.ativo !== true) return null;
  return { email: email, papel: perfil.papel || 'usuario', empresaId: perfil.empresaId || '' };
}

/** Rode uma vez no editor depois de atualizar o robô, para autorizar o acesso ao Google Drive (anexos). */
function autorizarDrive() {
  Logger.log('Drive autorizado. Pasta de anexos: ' + pastaRaizAnexos_().getUrl());
}

function buscarConta_(email) {
  var r = idtk_('accounts:lookup', { email: [email] });
  return (r.users || [])[0] || null;
}

/** Chamada à API de administração do Firebase Authentication com a conta dona do projeto. */
function idtk_(caminho, corpo) {
  var r = UrlFetchApp.fetch(ADM.idtk + 'projects/' + MON.projectId + '/' + caminho, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': MON.projectId },
    payload: JSON.stringify(corpo)
  });
  var j = JSON.parse(r.getContentText() || '{}');
  if (r.getResponseCode() !== 200) {
    var msg = (j.error && j.error.message) || ('HTTP ' + r.getResponseCode());
    throw new Error(traduzErro_(msg));
  }
  return j;
}

function traduzErro_(msg) {
  if (/EMAIL_EXISTS/.test(msg)) return 'Já existe uma conta com esse e-mail.';
  if (/WEAK_PASSWORD/.test(msg)) return 'Senha fraca: use pelo menos 8 caracteres.';
  if (/INVALID_EMAIL/.test(msg)) return 'E-mail inválido.';
  if (/OPERATION_NOT_ALLOWED/.test(msg)) return 'O login por e-mail e senha não está ativado no Firebase.';
  if (/PERMISSION_DENIED|insufficient/i.test(msg)) return 'O robô não tem permissão no Firebase Authentication (autorize de novo o Axia Monitor).';
  return msg;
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

function fsGet_(caminho) {
  var r = UrlFetchApp.fetch(fsBase_() + '/' + caminho, { headers: fsHeaders_(), muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return null;
  var d = JSON.parse(r.getContentText());
  return de_({ mapValue: { fields: d.fields || {} } });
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
