/**
 * AxiaTelemetria — sinal de vida para o painel de monitoramento da Axia.
 * Copie este arquivo para o projeto do sistema e inclua o trecho de AxiaTelemetria.html no HTML principal.
 * Não altera nada no funcionamento do sistema: se o Axia Monitor estiver fora, o envio falha em silêncio.
 *
 * Ajuste SISTEMA_ID para o mesmo id cadastrado na coleção "sistemas" do Firestore.
 */
var AXIA_TELEMETRIA = {
  SISTEMA_ID: 'id-do-sistema',
  URL: 'COLE_AQUI_A_URL_EXEC_DO_AXIA_MONITOR',
  CHAVE: 'COLE_AQUI_A_CHAVE_DA_TELEMETRIA'
};

/** Chamado pelo navegador a cada 60 s: google.script.run.axiaPing(sessao, novo) */
function axiaPing(sessao, novo) {
  try {
    var email = '';
    try { email = Session.getActiveUser().getEmail() || ''; } catch (e) {}
    if (!email && typeof axiaUsuarioAtual === 'function') {
      try { email = axiaUsuarioAtual() || ''; } catch (e) {}
    }
    UrlFetchApp.fetch(AXIA_TELEMETRIA.URL, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        k: AXIA_TELEMETRIA.CHAVE,
        s: AXIA_TELEMETRIA.SISTEMA_ID,
        sid: String(sessao || '').slice(0, 80),
        u: email || 'anônimo',
        n: novo ? 1 : 0
      })
    });
  } catch (e) {
    // telemetria nunca derruba o sistema
  }
  return true;
}
