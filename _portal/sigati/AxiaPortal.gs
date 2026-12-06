/**
 * SIGATI - ACESSO PELO PORTAL AXIA (Etapa A2)
 * ---------------------------------------------------------
 * Permite que usuários de qualquer e-mail (não só da conta Google do domínio)
 * entrem no SigaTI pelo portal www.axiasuporte.com.br, com o mesmo login do APIS.
 *
 * Como funciona:
 *   1. O portal abre o SigaTI com ?axia_token=<token do Firebase>.
 *   2. doGet confirma o token (AxiaAuth, logo abaixo) e cria uma sessão curta (sid).
 *   3. No navegador, Index.html troca google.script.run por um "envelope" que manda
 *      toda chamada para axiaChamar(sid, nomeDaFuncao, argumentos).
 *   4. axiaChamar valida o sid, guarda o usuário em SIGATI_PORTAL_SESSAO_ e chama a função.
 *      sigatiUsuarioAtual_() usa esse e-mail; perfil e unidades continuam vindo da DB_Usuarios.
 *
 * Quem entra sem token (link antigo, conta Google do domínio) segue exatamente como antes.
 * Administrador da Axia no portal (papel "admin") entra como ADMIN.
 */

var SIGATI_SISTEMA_ID = 'sigati';      // id do sistema no catálogo do portal
var SIGATI_PORTAL_SESSAO_ = null;      // preenchida por execução (doGet ou axiaChamar)

/** Funções que o envelope nunca pode chamar. */
var SIGATI_PORTAL_BLOQUEADAS_ = { doGet: 1, doPost: 1, axiaChamar: 1 };

/**
 * Ponto único de entrada das chamadas do navegador quando o usuário veio pelo portal.
 * Mesmas regras do google.script.run: funções terminadas em "_" são privadas.
 */
function axiaChamar(sid, nome, args) {
  var s = AxiaAuth.sessaoOuNull(sid);
  if (!s || s.sistemaId !== SIGATI_SISTEMA_ID) {
    throw new Error('Sessão expirada. Abra o sistema de novo pelo portal da Axia.');
  }
  nome = String(nome || '');
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(nome) || SIGATI_PORTAL_BLOQUEADAS_[nome] === 1) {
    throw new Error('Função não permitida: ' + nome.slice(0, 60));
  }
  var alvo = globalThis[nome];
  if (typeof alvo !== 'function') {
    throw new Error('Função não encontrada: ' + nome.slice(0, 60));
  }
  SIGATI_PORTAL_SESSAO_ = s;
  return alvo.apply(null, Array.isArray(args) ? args : []);
}

/** E-mail do usuário que veio pelo portal nesta execução, ou ''. */
function sigatiEmailPortal_() {
  return SIGATI_PORTAL_SESSAO_ && SIGATI_PORTAL_SESSAO_.email ? String(SIGATI_PORTAL_SESSAO_.email).toLowerCase() : '';
}

/** true quando o usuário do portal é da equipe Axia (papel admin). */
function sigatiPortalAdmin_() {
  return !!(SIGATI_PORTAL_SESSAO_ && SIGATI_PORTAL_SESSAO_.papel === 'admin');
}

/** JSON seguro da sessão para o navegador (window.AXIA), ou "null". */
function sigatiSessaoPortalJson_() {
  var s = SIGATI_PORTAL_SESSAO_;
  var dados = s ? { sid: s.sid, nome: s.nome, email: s.email, empresa: s.empresa, papel: s.papel } : null;
  return JSON.stringify(dados).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/* =========================================================
   AxiaAuth v2 (cópia de _portal/AxiaAuth.gs no site da Axia)
========================================================= */
/** Rode uma vez no editor (Executar) para autorizar as chamadas externas que a AxiaAuth e a telemetria usam. */
function axiaAutorizar() {
  var r = UrlFetchApp.fetch('https://www.axiasuporte.com.br/robots.txt', { muteHttpExceptions: true });
  console.log('AxiaAuth autorizada. Teste de conexao: HTTP ' + r.getResponseCode());
}

var AXIA_AUTH_CONFIG = {
  apiKey: 'AIzaSyCsrERYytM4fnt98Cgzf0sHrnQJrdnNygk', // Web API Key do projeto Firebase axia-portal
  projectId: 'axia-portal',
  portalUrl: 'https://www.axiasuporte.com.br/portal/',
  sessaoHoras: 6,
  modo: 'opcional' // 'opcional' na transição; 'exigir' quando todos os usuários já entram pelo portal
};

var AxiaAuth = (function () {
  var CFG = AXIA_AUTH_CONFIG;
  var PREFIXO = 'axia_sid_';

  /** Valida o token da URL. Retorna { ok, email, nome, empresaId, empresa, papel, sistemaId, sid } ou { ok:false, motivo }. */
  function verificar(e, sistemaId) {
    var token = e && e.parameter && e.parameter.axia_token;
    if (!token) return { ok: false, motivo: 'sem_token' };
    if (!CFG.apiKey) return { ok: false, motivo: 'config_incompleta' };

    // 1) Confirma o token no Firebase Authentication
    var resp;
    try {
      resp = UrlFetchApp.fetch(
        'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(CFG.apiKey),
        { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true }
      );
    } catch (err) {
      return { ok: false, motivo: 'servico_indisponivel', erro: String(err && err.message || err).slice(0, 200) };
    }
    if (resp.getResponseCode() !== 200) return { ok: false, motivo: 'token_invalido' };
    var conta = (JSON.parse(resp.getContentText()).users || [])[0];
    if (!conta || !conta.email) return { ok: false, motivo: 'token_invalido' };
    if (conta.disabled) return { ok: false, motivo: 'conta_desativada', email: conta.email };
    if (conta.emailVerified !== true) return { ok: false, motivo: 'email_nao_verificado', email: conta.email };
    var email = String(conta.email).toLowerCase();

    // 2) Cadastro do usuário no Firestore, lido com o token do próprio usuário
    var usuario = lerDocumento_('usuarios/' + encodeURIComponent(email), token);
    if (!usuario || !usuario.empresaId) return { ok: false, motivo: 'sem_cadastro', email: email };
    if (usuario.ativo !== true) return { ok: false, motivo: 'conta_desativada', email: email };

    var empresa = lerDocumento_('empresas/' + encodeURIComponent(usuario.empresaId), token) || {};

    // 3) Sistema liberado? Admin acessa tudo; os demais pela lista do usuário (ou, em cadastros antigos, da empresa)
    var admin = usuario.papel === 'admin';
    var doUsuario = Array.isArray(usuario.sistemas) ? usuario.sistemas : [];
    var daEmpresa = (empresa.sistemas || []).map(function (s) { return s && (s.id || s); });
    var liberado = admin || doUsuario.indexOf(sistemaId) !== -1 || daEmpresa.indexOf(sistemaId) !== -1;
    if (!liberado) return { ok: false, motivo: 'sistema_nao_liberado', email: email };

    // 4) Sessão curta para as chamadas do sistema
    var sid = Utilities.getUuid();
    var s = {
      email: email,
      nome: usuario.nome || email,
      empresaId: usuario.empresaId,
      empresa: empresa.nome || '',
      papel: usuario.papel || 'usuario',
      sistemaId: sistemaId
    };
    CacheService.getScriptCache().put(PREFIXO + sid, JSON.stringify(s), Math.min(21600, CFG.sessaoHoras * 3600));
    registrarAcesso_(email, token);
    s.ok = true;
    s.sid = sid;
    return s;
  }

  /**
   * Para usar no doGet. Retorna:
   *   { ok:true, sessao:{...} }            usuário identificado pelo portal
   *   { ok:true, sessao:null, anonimo:true } modo 'opcional' sem login válido (segue como hoje)
   *   { ok:false, pagina:HtmlOutput }     modo 'exigir' sem acesso: retorne a página
   */
  function exigirAcesso(e, sistemaId) {
    var r = verificar(e, sistemaId);
    if (r.ok) return { ok: true, sessao: r };
    if (CFG.modo !== 'exigir') {
      if (r.motivo !== 'sem_token') console.warn('AxiaAuth: acesso anônimo (' + r.motivo + ') ' + (r.email || '') + (r.erro ? ' ' + r.erro : ''));
      return { ok: true, sessao: null, anonimo: true, motivo: r.motivo };
    }
    return { ok: false, motivo: r.motivo, pagina: paginaNegada_(r.motivo, r.email) };
  }

  /**
   * Entrega a sessão ao navegador em window.AXIA = { sid, nome, email, empresa, papel } (ou null se anônimo).
   * Funciona com HtmlOutput de createHtmlOutputFromFile ou de template.evaluate().
   */
  function anexarSessao(saida, s) {
    var dados = s ? { sid: s.sid, nome: s.nome, email: s.email, empresa: s.empresa, papel: s.papel } : null;
    var json = JSON.stringify(dados).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
    saida.append('<script>window.AXIA=' + json + ';</script>');
    return saida;
  }

  /** Para funções chamadas por google.script.run: valida o sid e devolve a sessão (ou lança erro). */
  function sessao(sid) {
    var s = sessaoOuNull(sid);
    if (!s) throw new Error('Sessão expirada. Abra o sistema de novo pela Área do cliente.');
    return s;
  }

  /** Como sessao(sid), mas devolve null em vez de lançar erro (útil no modo 'opcional'). */
  function sessaoOuNull(sid) {
    if (!sid) return null;
    var raw = CacheService.getScriptCache().get(PREFIXO + String(sid).slice(0, 64));
    return raw ? JSON.parse(raw) : null;
  }

  /** E-mail do usuário da sessão, ou '' (usado pela telemetria). */
  function emailDaSessao(sid) {
    var s = sessaoOuNull(sid);
    return s ? s.email : '';
  }

  /* ---------------- internos ---------------- */

  function lerDocumento_(caminho, token) {
    var url = 'https://firestore.googleapis.com/v1/projects/' + CFG.projectId + '/databases/(default)/documents/' + caminho;
    try {
      var r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
      if (r.getResponseCode() !== 200) return null;
      return converter_({ mapValue: { fields: JSON.parse(r.getContentText()).fields || {} } });
    } catch (err) {
      return null;
    }
  }

  /** Grava usuarios/{email}.ultimoAcesso (as regras permitem ao próprio usuário). Falha em silêncio. */
  function registrarAcesso_(email, token) {
    try {
      var url = 'https://firestore.googleapis.com/v1/projects/' + CFG.projectId + '/databases/(default)/documents/usuarios/' +
        encodeURIComponent(email) + '?updateMask.fieldPaths=ultimoAcesso&currentDocument.exists=true';
      UrlFetchApp.fetch(url, {
        method: 'patch',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify({ fields: { ultimoAcesso: { timestampValue: new Date().toISOString() } } }),
        muteHttpExceptions: true
      });
    } catch (err) {}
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
      servico_indisponivel: 'Não conseguimos confirmar o seu acesso agora. Tente de novo em instantes.',
      token_invalido: 'Seu acesso expirou. Abra o sistema de novo pela Área do cliente.',
      conta_desativada: 'Este acesso está desativado. Fale com a Axia.',
      email_nao_verificado: 'Seu e-mail ainda não foi verificado.',
      sem_cadastro: 'Seu e-mail ainda não tem acesso liberado.',
      sistema_nao_liberado: 'Este sistema não está liberado para o seu acesso.'
    };
    var msg = textos[motivo] || 'Acesso não autorizado.';
    var html =
      '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Acesso | Axia</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0A1C2E;font-family:Inter,Arial,sans-serif;color:#E6EDF3;padding:24px}' +
      '.c{max-width:440px;background:#12324A;border:1px solid #23425E;border-radius:20px;padding:32px}h1{font-size:22px;margin:0 0 10px;color:#fff}p{line-height:1.6;color:#C5D3E0}' +
      'a{display:inline-block;margin-top:12px;background:#2BC4C4;color:#0A1C2E;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:999px}</style></head><body><div class="c">' +
      '<h1>Acesso pela Área do cliente</h1><p>' + msg + (email ? '<br><small>Conta: ' + String(email).replace(/[<>&"]/g, '') + '</small>' : '') + '</p>' +
      '<a href="' + CFG.portalUrl + '" target="_top">Ir para a Área do cliente</a></div></body></html>';
    return HtmlService.createHtmlOutput(html).setTitle('Acesso | Axia').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  return {
    verificar: verificar,
    exigirAcesso: exigirAcesso,
    anexarSessao: anexarSessao,
    sessao: sessao,
    sessaoOuNull: sessaoOuNull,
    emailDaSessao: emailDaSessao
  };
})();
