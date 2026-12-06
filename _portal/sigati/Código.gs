/**
 * SIGATI - ENTRADA DO WEB APP
 * Fase 0: exige conta Google autorizada (DB_Usuarios ou dono do script).
 */
function doGet(e) {
  // Etapa A2: entrada pelo portal Axia (?axia_token=...). Sem token, segue como antes (conta Google).
  if (e && e.parameter && e.parameter.axia_token) {
    var portal = AxiaAuth.verificar(e, SIGATI_SISTEMA_ID);
    if (!portal.ok) {
      return sigatiPaginaAcessoNegado_({ motivo: "PORTAL", email: portal.email || "" });
    }
    SIGATI_PORTAL_SESSAO_ = portal;
  }

  var usuario = sigatiUsuarioAtual_();

  if (!usuario.autorizado) {
    sigatiRegistrarNegacaoSeguro_("doGet", usuario, usuario.motivo || "Não autorizado");
    return sigatiPaginaAcessoNegado_(usuario);
  }

  sigatiDefinirContextoAcesso_(usuario, "doGet");
  sigatiRegistrarUltimoAcesso_(usuario.email);

  var template = HtmlService.createTemplateFromFile("Index");

  template.abrirAtivo = e && e.parameter && e.parameter.ativo
    ? String(e.parameter.ativo).substring(0, 60)
    : "";

  try {
    template.urlApp = ScriptApp.getService().getUrl() || "";
  } catch (erroUrl) {
    template.urlApp = "";
  }

  template.axiaSessao = sigatiSessaoPortalJson_();

  template.usuario = {
    email: usuario.email,
    nome: usuario.nome,
    perfil: usuario.perfil,
    iniciais: sigatiIniciaisUsuario_(usuario.nome || usuario.email),
    todasUnidades: sigatiUsuarioTodasUnidades_(usuario)
  };

  return template
    .evaluate()
    .setTitle("SigaTI")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}


/* ===== AxiaTelemetria: sinal de vida para o painel de monitoramento da Axia (não altera o sistema) ===== */
var AXIA_TELEMETRIA = { SISTEMA_ID: 'sigati', URL: 'https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec', CHAVE: 'c0b44987f8594aee8a3cdd9be91ec25a' };
function axiaPing(sessao, novo) {
  try {
    var email = '';
    try { email = sigatiEmailPortal_() || Session.getActiveUser().getEmail() || ''; } catch (e) {}
    UrlFetchApp.fetch(AXIA_TELEMETRIA.URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ k: AXIA_TELEMETRIA.CHAVE, s: AXIA_TELEMETRIA.SISTEMA_ID, sid: String(sessao || '').slice(0, 80), u: email || 'anônimo', n: novo ? 1 : 0 }) });
  } catch (e) {}
  return true;
}
