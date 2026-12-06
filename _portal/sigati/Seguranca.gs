/**
 * SIGATI - SEGURANCA (Fase 0)
 * ---------------------------------------------------------
 * Autenticacao por conta Google + autorizacao por perfil.
 *
 * Perfis (do menor para o maior):
 *   LEITURA  -> visualiza modulos
 *   TECNICO  -> cadastra, edita, importa, exporta, revela senhas (auditado)
 *   ADMIN    -> tudo, inclusive diagnosticos, releases, usuarios e migracoes
 *
 * Regras:
 *   - O dono do script (conta que publicou o Web App) e sempre ADMIN.
 *   - Etapa A2: quem entra pelo portal Axia usa o e-mail do portal; admin da Axia e ADMIN.
 *   - Demais usuarios precisam estar na aba DB_Usuarios com ATIVO = "Sim".
 *   - Toda funcao publica chama sigatiExigirAcesso_("nomeDaFuncao") na
 *     primeira linha. A permissao exigida vem de SIGATI_PERMISSOES_.
 *     Funcao publica nao mapeada exige ADMIN (padrao seguro).
 *   - Somente a funcao de ENTRADA (a chamada pelo navegador) e validada;
 *     chamadas internas na mesma execucao reaproveitam a autorizacao.
 */

var SIGATI_USUARIOS_ABA = "DB_Usuarios";
var SIGATI_USUARIOS_CACHE_KEY = "SIGATI_USUARIOS_MAPA_V50";
var SIGATI_USUARIOS_CACHE_TTL = 300;

var SIGATI_PERFIS_NIVEL_ = {
  LEITURA: 1,
  TECNICO: 2,
  ADMIN: 3
};

/** Contexto da execucao atual (zerado a cada chamada do navegador). */
var SIGATI_CTX_ACESSO_ = null;

/**
 * Mapa de permissoes por funcao publica.
 * Para mudar quem pode fazer o que, altere apenas esta tabela.
 */
var SIGATI_PERMISSOES_ = {
  // ---------- LEITURA ----------
  include: "LEITURA",
  carregarModulo: "LEITURA",
  listarModulosSigaTIV392: "LEITURA",
  validarModuloSigaTIV392: "LEITURA",
  inicializarModuloEquipamentos: "LEITURA",
  inicializarModuloAnalytics: "LEITURA",
  sigatiAtivosInicializarV326: "LEITURA",
  inicializarDashboardCftvV43: "LEITURA",
  sigatiCftvAtualizarV95: "LEITURA",
  sigatiCftvMonitorarTodosV95: "TECNICO",
  inicializarModuloServicosV392: "LEITURA",
  inicializarModuloCadastrosV382: "LEITURA",
  listarCadastro: "LEITURA",
  sigatiUsuarioAtualV50: "LEITURA",
  inicializarModuloAgentesV60: "LEITURA",
  sigatiAgentesDetalheV60: "LEITURA",
  inicializarModuloAlertasV70: "LEITURA",
  sigatiCentralDadosV80: "LEITURA",
  inicializarModuloMonitoramentoV90: "LEITURA",
  sigatiMonitorPainelV90: "LEITURA",
  sigatiMonitorCentralV90: "LEITURA",
  sigatiMonitorDetalheV90: "LEITURA",
  inicializarModuloManutencaoV70: "LEITURA",
  sigatiOsDetalheV70: "LEITURA",
  inicializarModuloTermosV70: "LEITURA",
  sigatiTermosAtivosDoResponsavelV70: "LEITURA",

  // ---------- TECNICO ----------
  salvarNovoAtivo: "TECNICO",
  excluirAtivo: "TECNICO",
  cadastrarDominioAtivo: "TECNICO",
  sigatiAtivosSalvarV326: "TECNICO",
  sigatiAtivosExcluirV326: "TECNICO",
  sigatiAtivosCadastrarDominioV326: "TECNICO",
  sigatiAtivosObterCredenciaisV50: "TECNICO",
  salvarCadastro: "TECNICO",
  sigatiAtivosExcelGerarModeloV392: "TECNICO",
  sigatiAtivosExcelExportarInventarioV392: "TECNICO",
  sigatiAtivosExcelValidarPlanilhaGoogleV392: "TECNICO",
  sigatiAtivosExcelImportarPlanilhaGoogleV392: "TECNICO",
  sigatiAtivosExcelImportarArquivoBase64V392: "TECNICO",
  renderizarModalServicoHtmlV392: "TECNICO",
  obterSenhaServicoV392: "TECNICO",
  salvarRegistroServicoComArquivosV392: "TECNICO",
  salvarRegistroServicoV392: "TECNICO",
  inativarRegistroServicoV392: "TECNICO",
  salvarRegraDepreciacaoV382: "TECNICO",
  inativarRegraDepreciacaoV382: "TECNICO",
  processarUploadArquivoDrive: "TECNICO",
  sigatiAgentesVincularV60: "TECNICO",
  sigatiAgentesDesvincularV60: "TECNICO",
  sigatiAgentesCriarAtivoV60: "TECNICO",
  sigatiAlertasSilenciarV70: "TECNICO",
  sigatiAlertasReativarV70: "TECNICO",
  sigatiOsSalvarV70: "TECNICO",
  sigatiOsComentarV70: "TECNICO",
  sigatiTermosEmitirV70: "TECNICO",
  sigatiTermosAnexarAssinadoV70: "TECNICO",
  sigatiTermosCancelarV70: "TECNICO",
  sigatiMonitorSalvarAlvoV90: "TECNICO",
  sigatiMonitorExcluirAlvoV90: "TECNICO",
  sigatiMonitorImportarV90: "TECNICO"

  // ---------- ADMIN ----------
  // Todo o resto (diagnosticos, releases, caches, usuarios, migracoes)
  // cai no padrao ADMIN automaticamente.
};

/** Perfil exigido por modulo do Router (carregarModulo). */
var SIGATI_PERMISSOES_MODULOS_ = {
  dashboard_tecnico: "ADMIN",
  config: "ADMIN"
};


/* =========================================================
   GUARDA DE ACESSO
========================================================= */

function sigatiExigirAcesso_(nomeFuncao) {
  if (SIGATI_CTX_ACESSO_ && SIGATI_CTX_ACESSO_.usuario) {
    return SIGATI_CTX_ACESSO_.usuario;
  }

  var exigido = SIGATI_PERMISSOES_[nomeFuncao] || "ADMIN";
  var usuario = sigatiUsuarioAtual_();

  if (!usuario.autorizado) {
    sigatiRegistrarNegacaoSeguro_(nomeFuncao, usuario, "Usuário não autorizado");
    throw new Error(
      "Acesso negado: " + (usuario.email || "usuário sem e-mail identificado") +
      " não está autorizado no SigaTI."
    );
  }

  if (!sigatiPerfilAtende_(usuario.perfil, exigido)) {
    sigatiRegistrarNegacaoSeguro_(nomeFuncao, usuario, "Perfil " + usuario.perfil + " < " + exigido);
    throw new Error(
      "Acesso negado: esta ação exige perfil " + exigido +
      " (seu perfil: " + usuario.perfil + ")."
    );
  }

  try {
    sigatiValidarEscopoFuncao_(nomeFuncao, usuario);
  } catch (erroEscopo) {
    sigatiRegistrarNegacaoSeguro_(nomeFuncao, usuario, "Escopo de unidades");
    throw erroEscopo;
  }

  SIGATI_CTX_ACESSO_ = {
    usuario: usuario,
    entrada: nomeFuncao,
    inicio: new Date()
  };

  return usuario;
}


function sigatiExigirPerfilModulo_(modulo) {
  var usuario = SIGATI_CTX_ACESSO_ && SIGATI_CTX_ACESSO_.usuario
    ? SIGATI_CTX_ACESSO_.usuario
    : sigatiUsuarioAtual_();

  var exigido = SIGATI_PERMISSOES_MODULOS_[modulo] || "LEITURA";

  if (!usuario.autorizado || !sigatiPerfilAtende_(usuario.perfil, exigido)) {
    sigatiRegistrarNegacaoSeguro_("modulo:" + modulo, usuario, "Exige " + exigido);
    return {
      permitido: false,
      erro: "Acesso negado: o módulo exige perfil " + exigido + "."
    };
  }

  if (!sigatiValidarEscopoModulo_(modulo, usuario)) {
    sigatiRegistrarNegacaoSeguro_("modulo:" + modulo, usuario, "Exige todas as unidades");
    return {
      permitido: false,
      erro: "Acesso negado: este módulo exige acesso a todas as unidades."
    };
  }

  return {
    permitido: true
  };
}


function sigatiPerfilAtende_(perfil, exigido) {
  var nivelUsuario = SIGATI_PERFIS_NIVEL_[String(perfil || "").toUpperCase()] || 0;
  var nivelExigido = SIGATI_PERFIS_NIVEL_[String(exigido || "ADMIN").toUpperCase()] || 3;

  return nivelUsuario >= nivelExigido;
}


function sigatiDefinirContextoAcesso_(usuario, entrada) {
  SIGATI_CTX_ACESSO_ = {
    usuario: usuario,
    entrada: entrada || "doGet",
    inicio: new Date()
  };
}


function sigatiUsuarioContexto_() {
  return SIGATI_CTX_ACESSO_ && SIGATI_CTX_ACESSO_.usuario
    ? SIGATI_CTX_ACESSO_.usuario
    : null;
}


/* =========================================================
   IDENTIFICACAO DO USUARIO
========================================================= */

function sigatiUsuarioAtual_() {
  var email = "";
  var dono = "";

  // Etapa A2: quem veio pelo portal Axia é identificado pela sessão do portal (AxiaPortal.gs)
  var emailPortal = sigatiEmailPortal_();

  try {
    email = emailPortal || String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
  } catch (erroEmail) {
    email = "";
  }

  try {
    dono = String(Session.getEffectiveUser().getEmail() || "").trim().toLowerCase();
  } catch (erroDono) {
    dono = "";
  }

  if (!email) {
    return {
      autorizado: false,
      motivo: "SEM_EMAIL",
      email: "",
      nome: "",
      perfil: ""
    };
  }

  var mapa = sigatiUsuariosMapa_();
  var registro = mapa[email] || null;

  if (email === dono || (emailPortal && sigatiPortalAdmin_())) {
    return {
      autorizado: true,
      email: email,
      nome: registro && registro.nome ? registro.nome : "Administrador",
      perfil: "ADMIN",
      unidades: ["*"],
      dono: true
    };
  }

  if (!registro) {
    return {
      autorizado: false,
      motivo: "NAO_CADASTRADO",
      email: email,
      nome: "",
      perfil: ""
    };
  }

  if (!registro.ativo) {
    return {
      autorizado: false,
      motivo: "INATIVO",
      email: email,
      nome: registro.nome,
      perfil: registro.perfil
    };
  }

  return {
    autorizado: true,
    email: email,
    nome: registro.nome || email,
    perfil: registro.perfil,
    unidades: registro.perfil === "ADMIN" ? ["*"] : sigatiParseUnidades_(registro.unidades),
    dono: false
  };
}


function sigatiUsuariosMapa_() {
  var cache = CacheService.getScriptCache();

  try {
    var emCache = cache.get(SIGATI_USUARIOS_CACHE_KEY);

    if (emCache) {
      return JSON.parse(emCache);
    }
  } catch (erroCache) {
    Logger.log("Cache de usuários indisponível: " + erroCache.toString());
  }

  var mapa = {};
  var aba = sigatiUsuariosGarantirAba_();
  var ultimaLinha = aba.getLastRow();

  if (ultimaLinha >= 2) {
    var dados = aba.getRange(2, 1, ultimaLinha - 1, 9).getValues();

    dados.forEach(function(linha) {
      var email = String(linha[0] || "").trim().toLowerCase();

      if (!email) return;

      var perfil = String(linha[2] || "LEITURA").trim().toUpperCase();

      if (!SIGATI_PERFIS_NIVEL_[perfil]) {
        perfil = "LEITURA";
      }

      mapa[email] = {
        email: email,
        nome: String(linha[1] || "").trim(),
        perfil: perfil,
        ativo: sigatiValorSim_(linha[3]),
        unidades: String(linha[8] || "")
      };
    });
  }

  try {
    cache.put(SIGATI_USUARIOS_CACHE_KEY, JSON.stringify(mapa), SIGATI_USUARIOS_CACHE_TTL);
  } catch (erroPut) {
    Logger.log("Falha ao gravar cache de usuários: " + erroPut.toString());
  }

  return mapa;
}


function sigatiUsuariosInvalidarCache_() {
  try {
    CacheService.getScriptCache().remove(SIGATI_USUARIOS_CACHE_KEY);
  } catch (erro) {
    Logger.log("Falha ao invalidar cache de usuários: " + erro.toString());
  }
}


function sigatiUsuariosCabecalho_() {
  return [
    "EMAIL",
    "NOME",
    "PERFIL",
    "ATIVO",
    "CRIADO_EM",
    "ATUALIZADO_EM",
    "ULTIMO_ACESSO",
    "ATUALIZADO_POR",
    "UNIDADES"
  ];
}


function sigatiUsuariosGarantirAba_() {
  var ss = sigatiPlanilha_();
  var aba = ss.getSheetByName(SIGATI_USUARIOS_ABA);
  var cabecalho = sigatiUsuariosCabecalho_();

  if (!aba) {
    aba = ss.insertSheet(SIGATI_USUARIOS_ABA);
  }

  if (aba.getLastRow() === 0) {
    aba.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]);

    var cab = aba.getRange(1, 1, 1, cabecalho.length);
    cab.setFontWeight("bold");
    cab.setBackground("#111827");
    cab.setFontColor("#FFFFFF");
    aba.setFrozenRows(1);

    aba
      .getRange(2, 3, 999, 1)
      .setDataValidation(
        SpreadsheetApp.newDataValidation()
          .requireValueInList(["ADMIN", "TECNICO", "LEITURA"], true)
          .build()
      );

    aba
      .getRange(2, 4, 999, 1)
      .setDataValidation(
        SpreadsheetApp.newDataValidation()
          .requireValueInList(["Sim", "Não"], true)
          .build()
      );
  } else {
    // Fase 1: acrescenta colunas novas (ex.: UNIDADES) em abas existentes.
    var atual = aba
      .getRange(1, 1, 1, Math.max(aba.getLastColumn(), 1))
      .getValues()[0]
      .map(function(v) { return String(v || "").trim(); });

    cabecalho.forEach(function(coluna, indice) {
      if (!atual[indice]) {
        aba.getRange(1, indice + 1).setValue(coluna);
      }
    });
  }

  return aba;
}


function sigatiValorSim_(valor) {
  var texto = String(valor === undefined || valor === null ? "" : valor)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

  return texto === "sim" || texto === "s" || texto === "true" || texto === "1" || texto === "ativo";
}


function sigatiRegistrarUltimoAcesso_(email) {
  try {
    var aba = sigatiUsuariosGarantirAba_();
    var ultimaLinha = aba.getLastRow();

    if (ultimaLinha < 2) return;

    var emails = aba.getRange(2, 1, ultimaLinha - 1, 1).getValues();

    for (var i = 0; i < emails.length; i++) {
      if (String(emails[i][0] || "").trim().toLowerCase() === email) {
        aba.getRange(i + 2, 7).setValue(new Date());
        return;
      }
    }
  } catch (erro) {
    Logger.log("Falha ao registrar último acesso: " + erro.toString());
  }
}


function sigatiRegistrarNegacaoSeguro_(nomeFuncao, usuario, motivo) {
  try {
    if (typeof sigatiRegistrarAuditoriaV392_ === "function") {
      sigatiRegistrarAuditoriaV392_(
        "SEGURANCA",
        "ACESSO_NEGADO",
        nomeFuncao,
        "NEGADO",
        motivo + " | " + ((usuario && usuario.email) || "sem e-mail")
      );
    }
  } catch (erro) {
    Logger.log("Falha ao auditar negação: " + erro.toString());
  }
}


/* =========================================================
   TELA DE ACESSO NEGADO
========================================================= */

function sigatiPaginaAcessoNegado_(usuario) {
  var email = usuario && usuario.email ? usuario.email : "";
  var motivo = usuario && usuario.motivo ? usuario.motivo : "";

  var texto = "Seu usuário não está autorizado a acessar o SigaTI.";

  if (motivo === "SEM_EMAIL") {
    texto = "Não foi possível identificar sua conta Google. Entre com a conta corporativa e tente novamente.";
  }

  if (motivo === "PORTAL") {
    texto = "Seu acesso pelo portal expirou ou este sistema não está liberado para você. Abra de novo pelo portal da Axia.";
  }

  if (motivo === "NAO_CADASTRADO" && sigatiEmailPortal_()) {
    texto = "Seu login do portal está ok, mas este e-mail ainda não foi cadastrado no SigaTI. Peça ao administrador para incluí-lo em Usuários.";
  }

  if (motivo === "INATIVO") {
    texto = "Seu acesso ao SigaTI está inativo. Fale com o administrador.";
  }

  var html =
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>' +
    'body{margin:0;font-family:Arial,Helvetica,sans-serif;background:#0f172a;color:#e5e7eb;display:flex;align-items:center;justify-content:center;min-height:100vh}' +
    '.box{background:#111827;border:1px solid #1f2937;border-radius:16px;padding:32px;max-width:440px;text-align:center}' +
    'h1{font-size:20px;margin:0 0 12px}p{color:#9ca3af;line-height:1.5}' +
    '.email{margin-top:16px;font-size:13px;color:#6b7280}' +
    '</style></head><body><div class="box">' +
    '<h1>Acesso restrito</h1>' +
    '<p>' + sigatiEscHtmlSeg_(texto) + '</p>' +
    (email ? '<div class="email">Conta: ' + sigatiEscHtmlSeg_(email) + '</div>' : '') +
    '</div></body></html>';

  return HtmlService
    .createHtmlOutput(html)
    .setTitle("SigaTI - Acesso restrito");
}


function sigatiEscHtmlSeg_(valor) {
  return String(valor === null || valor === undefined ? "" : valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


function sigatiIniciaisUsuario_(nome) {
  var partes = String(nome || "").trim().split(/\s+/).filter(function(p) {
    return p;
  });

  if (!partes.length) return "?";

  var primeira = partes[0].charAt(0);
  var ultima = partes.length > 1 ? partes[partes.length - 1].charAt(0) : "";

  return (primeira + ultima).toUpperCase();
}
