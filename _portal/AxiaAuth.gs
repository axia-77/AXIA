/**
 * AxiaAuth — biblioteca de acesso único da Área do cliente Axia para sistemas em Google Apps Script.
 *
 * Como usar em um sistema (Web App):
 *   1. Adicione esta biblioteca ao projeto (Bibliotecas > ID do script da AxiaAuth) com o identificador "AxiaAuth",
 *      ou copie este arquivo para dentro do projeto.
 *   2. Publique o Web App como: Executar como "Eu" e Quem pode acessar "Qualquer pessoa".
 *      Quem controla o acesso passa a ser esta biblioteca, não o Google.
 *   3. No doGet(e), chame AxiaAuth.exigirAcesso(e, 'ID-DO-SISTEMA') (veja Exemplo_Codigo.gs).
 *   4. No Firestore, em empresas/{empresaId}.sistemas, cadastre o sistema com o mesmo id, a URL /exec e auth: true.
 *
 * Fluxo: o portal abre o sistema com ?axia_token=<token do Firebase>. A biblioteca confirma o token no
 * Firebase Authentication, lê o cadastro do usuário e da empresa no Firestore com o próprio token
 * (as regras do Firestore valem) e confere se o sistema está liberado para a empresa.
 * Depois cria uma sessão curta (sid) para as chamadas google.script.run do sistema.
 */

var AXIA_CONFIG = {
  apiKey: 'AIzaSyCsrERYytM4fnt98Cgzf0sHrnQJrdnNygk', // Web API Key do projeto Firebase axia-portal (Configurações do projeto)
  projectId: 'axia-portal',
  portalUrl: 'https://www.axiasuporte.com.br/portal/',
  sessaoHoras: 6
};

/** Valida o acesso. Retorna { ok, email, nome, empresaId, empresa, papel, sid } ou { ok:false, motivo }. */
function verificar(e, sistemaId) {
  var token = e && e.parameter && e.parameter.axia_token;
  if (!token) return { ok: false, motivo: 'sem_token' };
  if (!AXIA_CONFIG.apiKey) return { ok: false, motivo: 'config_incompleta' };

  // 1) Confirma o token no Firebase Authentication
  var resp = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(AXIA_CONFIG.apiKey),
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true }
  );
  if (resp.getResponseCode() !== 200) return { ok: false, motivo: 'token_invalido' };
  var conta = (JSON.parse(resp.getContentText()).users || [])[0];
  if (!conta || !conta.email || conta.emailVerified !== true) return { ok: false, motivo: 'email_nao_verificado' };
  var email = String(conta.email).toLowerCase();

  // 2) Lê o cadastro do usuário e da empresa no Firestore, com o token do próprio usuário
  var usuario = lerDocumento_('usuarios/' + encodeURIComponent(email), token);
  if (!usuario || usuario.ativo === false || !usuario.empresaId) return { ok: false, motivo: 'sem_cadastro', email: email };
  var empresa = lerDocumento_('empresas/' + encodeURIComponent(usuario.empresaId), token);
  if (!empresa) return { ok: false, motivo: 'empresa_nao_encontrada', email: email };

  // 3) Confere se o sistema está liberado para a empresa (admin da Axia acessa tudo)
  var liberado = usuario.papel === 'admin' || (empresa.sistemas || []).some(function (s) { return s && s.id === sistemaId; });
  if (!liberado) return { ok: false, motivo: 'sistema_nao_liberado', email: email };

  // 4) Sessão curta para as chamadas do sistema
  var sid = Utilities.getUuid();
  var sessao = { email: email, nome: usuario.nome || email, empresaId: usuario.empresaId, empresa: empresa.nome || '', papel: usuario.papel || 'cliente', sistemaId: sistemaId };
  CacheService.getScriptCache().put('axia_sid_' + sid, JSON.stringify(sessao), Math.min(21600, AXIA_CONFIG.sessaoHoras * 3600));
  sessao.ok = true;
  sessao.sid = sid;
  return sessao;
}

/** Para usar no doGet: devolve a sessão ou uma página de acesso negado pronta para retornar. */
function exigirAcesso(e, sistemaId) {
  var r = verificar(e, sistemaId);
  if (r.ok) return { ok: true, sessao: r };
  return { ok: false, pagina: paginaNegada_(r.motivo, r.email) };
}

/** Para usar nas funções chamadas por google.script.run: valida o sid e devolve a sessão (ou lança erro). */
function sessao(sid) {
  var raw = sid && CacheService.getScriptCache().get('axia_sid_' + sid);
  if (!raw) throw new Error('Sessão expirada. Abra o sistema de novo pela Área do cliente.');
  return JSON.parse(raw);
}

/* ---------------- internos ---------------- */

function lerDocumento_(caminho, token) {
  var url = 'https://firestore.googleapis.com/v1/projects/' + AXIA_CONFIG.projectId + '/databases/(default)/documents/' + caminho;
  var r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return null;
  return converter_({ mapValue: { fields: JSON.parse(r.getContentText()).fields || {} } });
}

function converter_(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(converter_);
  if ('mapValue' in v) {
    var o = {}, f = v.mapValue.fields || {};
    Object.keys(f).forEach(function (k) { o[k] = converter_(f[k]); });
    return o;
  }
  return null;
}

function paginaNegada_(motivo, email) {
  var textos = {
    sem_token: 'Abra este sistema pela Área do cliente da Axia.',
    config_incompleta: 'O acesso deste sistema ainda está sendo configurado.',
    token_invalido: 'Seu acesso expirou. Abra o sistema de novo pela Área do cliente.',
    email_nao_verificado: 'Seu e-mail ainda não foi verificado.',
    sem_cadastro: 'Seu e-mail ainda não tem acesso liberado.',
    empresa_nao_encontrada: 'Não encontramos o cadastro da sua empresa.',
    sistema_nao_liberado: 'Este sistema não está liberado para a sua empresa.'
  };
  var msg = textos[motivo] || 'Acesso não autorizado.';
  var html =
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Acesso | Axia</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0A1C2E;font-family:Inter,Arial,sans-serif;color:#E6EDF3;padding:24px}' +
    '.c{max-width:440px;background:#12324A;border:1px solid #23425E;border-radius:20px;padding:32px}h1{font-size:22px;margin:0 0 10px;color:#fff}p{line-height:1.6;color:#C5D3E0}' +
    'a{display:inline-block;margin-top:12px;background:#2BC4C4;color:#0A1C2E;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:999px}</style></head><body><div class="c">' +
    '<h1>Acesso pela Área do cliente</h1><p>' + msg + (email ? '<br><small>Conta: ' + String(email).replace(/[<>&"]/g, '') + '</small>' : '') + '</p>' +
    '<a href="' + AXIA_CONFIG.portalUrl + '" target="_top">Ir para a Área do cliente</a></div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle('Acesso | Axia');
}
