/**
 * AxiaAuth v2 — acesso único da Área do cliente Axia para sistemas em Google Apps Script.
 *
 * Instalação (copie este arquivo inteiro para o projeto do sistema, com o nome AxiaAuth.gs):
 *   1. Publique o Web App como: Executar como "Eu" e Quem pode acessar "Qualquer pessoa".
 *   2. No doGet(e), três linhas (veja Exemplo_Codigo.gs):
 *        var acesso = AxiaAuth.exigirAcesso(e, 'ID-DO-SISTEMA');
 *        if (!acesso.ok) return acesso.pagina;
 *        ... monte a saída como sempre ...
 *        return AxiaAuth.anexarSessao(saida, acesso.sessao);
 *   3. No portal, em Configurações > Catálogo, ligue "Login do portal" no sistema.
 *
 * Modos (AXIA_AUTH_CONFIG.modo):
 *   'opcional' — transição: quem vem pelo portal é identificado; quem abre pelo link antigo entra como anônimo.
 *   'exigir'   — só entra quem vem pelo portal, com acesso liberado ao sistema.
 *
 * Regra de acesso (mesma do portal): usuário ativo em usuarios/{email}; administrador da Axia acessa tudo;
 * os demais precisam ter o id do sistema em usuarios/{email}.sistemas.
 * Cadastros antigos que listavam sistemas em empresas/{empresaId}.sistemas continuam aceitos.
 *
 * Fluxo: o portal abre o sistema com ?axia_token=<token do Firebase>. A biblioteca confirma o token no
 * Firebase Authentication e lê o cadastro no Firestore com o token do próprio usuário (as regras valem).
 * Depois cria uma sessão curta (sid) que o HTML recebe em window.AXIA.sid para as chamadas google.script.run.
 */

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
