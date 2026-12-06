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
    if (b.acao === 'notificar') return json_(notificarAcao_(b));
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
  var alvo = alvoAnexo_(u, b, empresaId);
  if (alvo.erro) return { ok: false, erro: alvo.erro };

  if (b.op === 'enviar') {
    var nome = String(b.nome || 'arquivo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
    var tipo = String(b.tipo || 'application/octet-stream').slice(0, 100);
    var bytes = Utilities.base64Decode(String(b.dados || ''));
    if (!bytes.length) return { ok: false, erro: 'Arquivo vazio.' };
    if (bytes.length > ANX.maxBytes) return { ok: false, erro: 'Arquivo maior que 10 MB.' };
    if (!alvo.podeEnviar) return { ok: false, erro: 'Você não pode anexar arquivos aqui.' };
    var arq = alvo.pasta().createFile(Utilities.newBlob(bytes, tipo, nome));
    arq.setDescription(alvo.descricao);
    return { ok: true, anexo: { id: arq.getId(), nome: nome, tipo: tipo, tamanho: bytes.length } };
  }

  if (b.op === 'baixar') {
    var id = String(b.arquivoId || '');
    var f;
    try { f = DriveApp.getFileById(id); } catch (e) { return { ok: false, erro: 'Arquivo não encontrado.' }; }
    if (f.getDescription() !== alvo.descricao) return { ok: false, erro: 'Arquivo não pertence a este item.' };
    var blob = f.getBlob();
    return { ok: true, nome: f.getName(), tipo: blob.getContentType(), dados: Utilities.base64Encode(blob.getBytes()) };
  }

  return { ok: false, erro: 'Operação desconhecida.' };
}

/**
 * De onde é o anexo e quem pode mexer nele.
 *  - chamado: quem participa do chamado (ou o master da empresa, ou a Axia) envia e baixa.
 *  - comunicado (Etapa 5): só o master da empresa ou a Axia envia; baixa quem pode ler o comunicado.
 *  - aplicacao (Etapa 6): fotos do checklist; envia e baixa quem participa (aplicador e responsáveis) e a gestão.
 */
function alvoAnexo_(u, b, empresaId) {
  if (!empresaId) return { erro: 'Empresa inválida.' };
  var gestor = u.papel === 'admin' || (u.empresaId === empresaId && u.papel === 'master');
  if (b.alvo === 'comunicado') {
    var comId = String(b.comunicadoId || '').replace(/[^a-z0-9_-]/gi, '');
    if (!comId) return { erro: 'Comunicado inválido.' };
    var com = fsGet_('empresas/' + empresaId + '/comunicados/' + comId);
    if (!com) return { erro: 'Comunicado não encontrado.' };
    var leitor = gestor || (u.empresaId === empresaId && com.status === 'publicado'
      && (com.publico === 'todos' || (com.destinatarios || []).indexOf(u.email) !== -1));
    if (!leitor) return { erro: 'Este comunicado não é para você.' };
    return {
      podeEnviar: gestor,
      descricao: 'axia:' + empresaId + '/com/' + comId,
      pasta: function () { return subpasta_(subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), 'comunicados'), comId); }
    };
  }
  if (b.alvo === 'aplicacao') {
    var apId = String(b.aplicacaoId || '').replace(/[^a-z0-9_-]/gi, '');
    if (!apId) return { erro: 'Checklist inválido.' };
    var ap = fsGet_('empresas/' + empresaId + '/aplicacoes/' + apId);
    if (!ap) return { erro: 'Checklist não encontrado.' };
    var participa = u.empresaId === empresaId && (ap.participantes || []).indexOf(u.email) !== -1;
    if (!gestor && !participa) return { erro: 'Você não participa deste checklist.' };
    return {
      podeEnviar: true,
      descricao: 'axia:' + empresaId + '/chk/' + apId,
      pasta: function () { return subpasta_(subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), 'checklists'), apId); }
    };
  }
  if (b.alvo === 'termo') {
    // APIS / Termos: arquivo do termo assinado. Quem é da empresa (ou admin) vê e envia.
    var termoId = String(b.termoId || '').replace(/[^a-z0-9._-]/gi, '');
    if (!termoId) return { erro: 'Termo inválido.' };
    if (!gestor && u.empresaId !== empresaId) return { erro: 'Este termo não é da sua empresa.' };
    var termo = fsGet_('empresas/' + empresaId + '/termos/' + termoId);
    if (!termo) return { erro: 'Termo não encontrado.' };
    if (termo.status === 'Cancelado' && b.op === 'enviar') return { erro: 'Termo cancelado não recebe assinatura.' };
    return {
      podeEnviar: true,
      descricao: 'axia:' + empresaId + '/termo/' + termoId,
      pasta: function () { return subpasta_(subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), 'inventario'), 'termos'); }
    };
  }
  if (b.alvo === 'ativo') {
    // APIS / Inventário: fotos e nota fiscal do ativo. Quem é da empresa (ou admin) vê e envia.
    var ativoId = String(b.ativoId || '').replace(/[^a-z0-9._-]/gi, '');
    if (!ativoId) return { erro: 'Ativo inválido.' };
    if (!gestor && u.empresaId !== empresaId) return { erro: 'Este ativo não é da sua empresa.' };
    var ativo = fsGet_('empresas/' + empresaId + '/ativos/' + ativoId);
    if (!ativo) return { erro: 'Ativo não encontrado. Salve o cadastro antes de anexar.' };
    return {
      podeEnviar: true,
      descricao: 'axia:' + empresaId + '/ativo/' + ativoId,
      pasta: function () { return subpasta_(subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), 'inventario'), ativoId); }
    };
  }
  var chamadoId = String(b.chamadoId || '').replace(/[^a-z0-9_-]/gi, '');
  if (!chamadoId) return { erro: 'Chamado inválido.' };
  var chamado = fsGet_('empresas/' + empresaId + '/chamados/' + chamadoId);
  if (!chamado) return { erro: 'Chamado não encontrado.' };
  var pode = gestor || (u.empresaId === empresaId && (chamado.participantes || []).indexOf(u.email) !== -1);
  if (!pode) return { erro: 'Você não participa deste chamado.' };
  return {
    podeEnviar: true,
    descricao: 'axia:' + empresaId + '/' + chamadoId,
    pasta: function () { return pastaChamado_(empresaId, chamadoId); }
  };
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
  return { email: email, nome: perfil.nome || email, papel: perfil.papel || 'usuario', empresaId: perfil.empresaId || '' };
}

/** Rode uma vez no editor depois de atualizar o robô, para autorizar o acesso ao Google Drive (anexos). */
function autorizarDrive() {
  Logger.log('Drive autorizado. Pasta de anexos: ' + pastaRaizAnexos_().getUrl());
}

/* ============================================================
 * 5) E-mails dos chamados (Etapa 3)
 *    Saem da conta dona do robô (contato@axiasuporte.com.br).
 *    O portal só avisa "aconteceu tal evento no chamado X"; quem recebe é decidido aqui, lendo o chamado
 *    no Firestore. Assim ninguém consegue usar o robô para mandar e-mail a quem não participa do chamado.
 *    - novo / transferido: integrantes do departamento
 *    - status / mensagem: o outro lado (solicitante <-> responsável; sem responsável, o departamento)
 *    - prazo (gatilho de 15 min): faltando 2 h, avisa o responsável; vencido, avisa responsável e departamento
 *    Cada usuário pode desligar os avisos em Minha conta (usuarios/{email}.avisosEmail = false).
 * ============================================================ */

var MAIL = {
  remetente: 'Axia Suporte PME - Chamados',
  conta: 'contato@axiasuporte.com.br',
  portal: 'https://www.axiasuporte.com.br/portal/',
  porUsuarioHora: 60,        // limite de avisos disparados por uma pessoa em 1 hora
  mensagemMinutos: 10,       // no máximo 1 aviso de "nova mensagem" por chamado e destinatário nesse intervalo
  avisoAntesHoras: 2,
  janelaInicio: 7,           // alertas de prazo só entre 7h e 20h (Brasília)
  janelaFim: 20
};
var CH_ABERTOS = ['novo', 'andamento', 'aguard_solicitante', 'aguard_responsavel'];
var CH_STATUS = {
  novo: 'Novo', andamento: 'Em andamento', aguard_solicitante: 'Aguardando solicitante',
  aguard_responsavel: 'Aguardando responsável', resolvido: 'Resolvido', concluido: 'Concluído'
};

function notificarAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo no portal.' };
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var chamadoId = String(b.chamadoId || '').replace(/[^a-z0-9_-]/gi, '');
  var evento = String(b.evento || '');
  if (evento === 'comunicado') return avisarComunicado_(u, b);
  if (['novo', 'transferido', 'status', 'mensagem'].indexOf(evento) === -1) return { ok: false, erro: 'Evento inválido.' };
  if (!empresaId || !chamadoId) return { ok: false, erro: 'Chamado inválido.' };
  var caminho = 'empresas/' + empresaId + '/chamados/' + chamadoId;
  var c = fsGet_(caminho);
  if (!c) return { ok: false, erro: 'Chamado não encontrado.' };
  var pode = u.papel === 'admin'
    || (u.empresaId === empresaId && (u.papel === 'master' || (c.participantes || []).indexOf(u.email) !== -1));
  if (!pode) return { ok: false, erro: 'Você não participa deste chamado.' };

  var cache = CacheService.getScriptCache();
  var kU = 'mailu:' + u.email;
  var usados = Number(cache.get(kU) || 0);
  if (usados >= MAIL.porUsuarioHora) return { ok: true, enviados: 0, limitado: true };
  cache.put(kU, String(usados + 1), 3600);

  var solic = (c.solicitante && c.solicitante.email) || '';
  var resp = (c.responsavel && c.responsavel.email) || '';
  var para;
  if (evento === 'novo' || evento === 'transferido') para = integrantesDep_(empresaId, c.departamentoId);
  else if (u.email === solic) para = resp ? [resp] : integrantesDep_(empresaId, c.departamentoId);
  else para = [solic];
  para = unicos_(para).filter(function (e) { return e && e !== u.email; });

  if (evento === 'mensagem') {
    para = para.filter(function (e) {
      var k = 'mailc:' + chamadoId + ':' + e;
      if (cache.get(k)) return false;
      cache.put(k, '1', MAIL.mensagemMinutos * 60);
      return true;
    });
  }
  if (!para.length) return { ok: true, enviados: 0 };

  var ultima = ultimaMensagem_(caminho);
  var emp = fsGet_('empresas/' + empresaId) || {};
  var titulos = {
    novo: 'Novo chamado de ' + ((c.solicitante && c.solicitante.nome) || solic),
    transferido: 'Chamado transferido para ' + (c.departamentoNome || 'o seu departamento'),
    status: CH_STATUS[c.status] || 'Chamado atualizado',
    mensagem: 'Nova mensagem de ' + u.nome
  };
  var linha = {
    novo: 'Um chamado novo chegou na fila de ' + (c.departamentoNome || 'seu departamento') + '.',
    transferido: 'Este chamado foi transferido e agora está na fila de ' + (c.departamentoNome || 'seu departamento') + '.',
    status: ultima ? ultima.texto : 'A situação do chamado mudou.',
    mensagem: u.nome + ' escreveu no chamado.'
  };
  var trecho = (evento === 'mensagem' || evento === 'novo') && ultima ? ultima.texto : '';
  var n = enviarAviso_(para, empresaId, chamadoId, c, emp.nome || empresaId, titulos[evento], linha[evento], trecho);
  return { ok: true, enviados: n };
}

/** Gatilho de 15 em 15 minutos: avisa prazos perto de vencer e vencidos (uma vez por prazo). */
function verificarPrazos() {
  var hora = Number(Utilities.formatDate(new Date(), MON.fuso, 'H'));
  if (hora < MAIL.janelaInicio || hora >= MAIL.janelaFim) return;
  var agora = Date.now();
  fsList_('empresas').forEach(function (emp) {
    var lista = fsQuery_('empresas/' + emp._id, {
      from: [{ collectionId: 'chamados' }],
      where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'IN',
        value: { arrayValue: { values: CH_ABERTOS.map(function (s) { return { stringValue: s }; }) } } } }
    });
    lista.forEach(function (c) {
      if (!c.prazoEm) return;
      var p = new Date(c.prazoEm).getTime();
      var al = c.alertas || {};
      if (al.prazo !== c.prazoEm) al = { prazo: c.prazoEm };   // prazo mudou: alertas recomeçam
      var tipo = null;
      if (p < agora && !al.vencido) tipo = 'vencido';
      else if (p >= agora && p - agora <= MAIL.avisoAntesHoras * 3600000 && !al.vence) tipo = 'vence';
      if (!tipo) return;
      al.vence = true;
      if (tipo === 'vencido') al.vencido = true;
      fsSet_('empresas/' + emp._id + '/chamados/' + c._id, { alertas: al }, true);

      var resp = (c.responsavel && c.responsavel.email) || '';
      var dep = integrantesDep_(emp._id, c.departamentoId);
      var para = tipo === 'vence' ? (resp ? [resp] : dep) : [resp].concat(dep);
      para = unicos_(para).filter(Boolean);
      if (!para.length) return;
      var quando = Utilities.formatDate(new Date(p), MON.fuso, 'dd/MM HH:mm');
      enviarAviso_(para, emp._id, c._id, c, emp.nome || emp._id,
        tipo === 'vence' ? 'Prazo vence às ' + quando : 'Prazo vencido',
        tipo === 'vence'
          ? 'O prazo deste chamado vence em menos de ' + MAIL.avisoAntesHoras + ' horas (' + quando + ').'
          : 'O prazo deste chamado venceu em ' + quando + ' e ele ainda está em aberto.' + (resp ? '' : ' Ninguém assumiu ainda.'),
        '');
    });
  });
}

/** Envia o aviso a quem está ativo e não desligou os avisos. Devolve quantos e-mails saíram. */
function enviarAviso_(para, empresaId, chamadoId, c, empresaNome, titulo, linha, trecho) {
  var link = MAIL.portal + '#chamados?id=' + encodeURIComponent(chamadoId) + '&e=' + encodeURIComponent(empresaId);
  var prazo = c.prazoEm ? Utilities.formatDate(new Date(c.prazoEm), MON.fuso, 'dd/MM/yyyy HH:mm') : 'Sem prazo';
  var linhaTab = function (t, v) {
    return v ? '<tr><td style="padding:3px 12px 3px 0;color:#5B6B7B">' + esc_(t) + '</td><td style="padding:3px 0">' + esc_(v) + '</td></tr>' : '';
  };
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(empresaNome) + ' · Chamado #' + esc_(c.numero) + '</p>'
    + '<h2 style="font-size:18px;margin:4px 0 4px">' + esc_(c.titulo) + '</h2>'
    + '<p style="margin:0 0 12px;font-weight:bold">' + esc_(titulo) + '</p>'
    + '<p style="margin:0 0 12px">' + esc_(linha) + '</p>'
    + (trecho ? '<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #2BC4C4;background:#F2F7F9;white-space:pre-wrap">' + esc_(String(trecho).slice(0, 600)) + (String(trecho).length > 600 ? '…' : '') + '</blockquote>' : '')
    + '<table style="border-collapse:collapse;font-size:13px;margin:0 0 16px">'
    + linhaTab('Situação', CH_STATUS[c.status] || c.status)
    + linhaTab('Departamento', c.departamentoNome)
    + linhaTab('Assunto', [c.categoria, c.assunto].filter(Boolean).join(' › '))
    + linhaTab('Unidade', c.unidadeNome)
    + linhaTab('Solicitante', c.solicitante && c.solicitante.nome)
    + linhaTab('Responsável', c.responsavel ? c.responsavel.nome : 'Na fila do departamento')
    + linhaTab('Prazo', prazo)
    + '</table>'
    + '<p style="margin:0 0 20px"><a href="' + link + '" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir o chamado</a></p>'
    + '<p style="margin:0;color:#8A97A5;font-size:11px">Aviso automático da Área do cliente Axia. Para não receber mais, desmarque "Receber avisos de chamados por e-mail" em Minha conta.</p>'
    + '</div>';
  var assunto = '[Chamado #' + c.numero + '] ' + titulo + ': ' + String(c.titulo || '').slice(0, 80);
  var enviados = 0;
  var linkPush = '/portal/#chamados?id=' + encodeURIComponent(chamadoId) + '&e=' + encodeURIComponent(empresaId);
  para.forEach(function (email) {
    var perfil = fsGet_('usuarios/' + email);
    if (!perfil || perfil.ativo !== true) return;
    // Alerta no aparelho (quem ativou em Minha conta)
    enviarPush_(email, perfil, '#' + c.numero + ' ' + titulo, String(c.titulo || '').slice(0, 120), linkPush, 'ch-' + chamadoId);
    if (perfil.avisosEmail === false) return;
    try {
      MailApp.sendEmail({ to: email, subject: assunto, htmlBody: html, name: MAIL.remetente, noReply: true });
      enviados++;
    } catch (e) {
      Logger.log('Falha ao enviar para ' + email + ': ' + e.message);
    }
  });
  return enviados;
}

/**
 * Comunicado publicado (Etapa 5): e-mail para quem deve ler. Só o master da empresa ou a Axia dispara,
 * e cada comunicado só é avisado uma vez (o portal marca avisadoEm depois).
 */
function avisarComunicado_(u, b) {
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var comId = String(b.comunicadoId || '').replace(/[^a-z0-9_-]/gi, '');
  if (!empresaId || !comId) return { ok: false, erro: 'Comunicado inválido.' };
  var gestor = u.papel === 'admin' || (u.empresaId === empresaId && u.papel === 'master');
  if (!gestor) return { ok: false, erro: 'Só o master da empresa avisa sobre comunicados.' };
  var caminho = 'empresas/' + empresaId + '/comunicados/' + comId;
  var com = fsGet_(caminho);
  if (!com || com.status !== 'publicado') return { ok: false, erro: 'Comunicado não publicado.' };
  if (com.avisadoEm) return { ok: true, enviados: 0, jaAvisado: true };
  fsSet_(caminho, { avisadoEm: new Date().toISOString() }, true);

  var usuarios = fsQuery_('', {
    from: [{ collectionId: 'usuarios' }],
    where: { fieldFilter: { field: { fieldPath: 'empresaId' }, op: 'EQUAL', value: { stringValue: empresaId } } }
  });
  var alvo = com.publico === 'todos' ? null : (com.destinatarios || []);
  usuarios.forEach(function (p) {
    if (p.ativo === true && p._id !== u.email && (!alvo || alvo.indexOf(p._id) !== -1)) {
      enviarPush_(p._id, p, 'Comunicado: ' + String(com.titulo || '').slice(0, 80), String(com.texto || '').slice(0, 140),
        '/portal/#comunicados?id=' + encodeURIComponent(comId) + '&e=' + encodeURIComponent(empresaId), 'com-' + comId);
    }
  });
  var para = usuarios.filter(function (p) {
    return p.ativo === true && p.avisosEmail !== false && p._id !== u.email && (!alvo || alvo.indexOf(p._id) !== -1);
  }).map(function (p) { return p._id; });
  if (!para.length) return { ok: true, enviados: 0 };

  var emp = fsGet_('empresas/' + empresaId) || {};
  var link = MAIL.portal + '#comunicados?id=' + encodeURIComponent(comId) + '&e=' + encodeURIComponent(empresaId);
  var texto = String(com.texto || '');
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(emp.nome || empresaId) + ' · Comunicado' + (com.categoria ? ' · ' + esc_(com.categoria) : '') + '</p>'
    + '<h2 style="font-size:18px;margin:4px 0 12px">' + esc_(com.titulo) + '</h2>'
    + '<div style="margin:0 0 16px;white-space:pre-wrap">' + esc_(texto.slice(0, 1200)) + (texto.length > 1200 ? '…' : '') + '</div>'
    + (com.exigeLeitura ? '<p style="margin:0 0 12px;font-weight:bold">Este comunicado pede confirmação de leitura.</p>' : '')
    + '<p style="margin:0 0 20px"><a href="' + link + '" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir o comunicado</a></p>'
    + '<p style="margin:0;color:#8A97A5;font-size:11px">Aviso automático da Área do cliente Axia. Para não receber mais, desmarque "Receber avisos de chamados por e-mail" em Minha conta.</p>'
    + '</div>';
  var assunto = '[Comunicado] ' + String(com.titulo || '').slice(0, 100);
  var enviados = 0;
  para.slice(0, 400).forEach(function (email) {
    try { MailApp.sendEmail({ to: email, subject: assunto, htmlBody: html, name: MAIL.remetente, noReply: true }); enviados++; }
    catch (e) { Logger.log('Falha ao enviar comunicado para ' + email + ': ' + e.message); }
  });
  return { ok: true, enviados: enviados };
}

/**
 * Alerta no aparelho pelo Firebase Cloud Messaging (API v1), para cada aparelho que a pessoa ativou.
 * Mensagem só de dados: o service worker do portal monta a notificação. Aparelhos que não existem mais saem da lista.
 */
function enviarPush_(email, perfil, titulo, corpo, link, tag) {
  var tokens = (perfil && perfil.pushTokens || []).slice(0, 8);
  if (!tokens.length) return 0;
  var url = 'https://fcm.googleapis.com/v1/projects/' + MON.projectId + '/messages:send';
  var validos = [], n = 0;
  tokens.forEach(function (t) {
    var r;
    try {
      r = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        payload: JSON.stringify({ message: { token: t,
          data: { titulo: String(titulo || ''), corpo: String(corpo || ''), link: String(link || '/portal/'), tag: String(tag || '') },
          webpush: { headers: { Urgency: 'high', TTL: '86400' } } } })
      });
    } catch (e) { validos.push(t); return; }
    var cod = r.getResponseCode();
    if (cod === 200) { n++; validos.push(t); return; }
    var txt = r.getContentText();
    if (cod === 404 || /UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT/.test(txt)) return; // aparelho saiu
    Logger.log('Push ' + email + ' ' + cod + ': ' + txt.slice(0, 200));
    validos.push(t);
  });
  if (validos.length !== tokens.length) fsSet_('usuarios/' + email, { pushTokens: validos }, true);
  return n;
}

/** Rode uma vez no editor, ANTES de publicar a versão com alertas: autoriza o envio de notificações (Firebase Cloud Messaging). */
function autorizarAlertas() {
  var r = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + MON.projectId + '/messages:send', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ validate_only: true, message: { topic: 'teste', data: { teste: '1' } } })
  });
  Logger.log('Alertas autorizados. Teste do Firebase Cloud Messaging: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
}

function integrantesDep_(empresaId, depId) {
  if (!depId) return [];
  var d = fsGet_('empresas/' + empresaId + '/departamentos/' + String(depId).replace(/[^a-z0-9_-]/gi, ''));
  return (d && d.integrantes) || [];
}

function ultimaMensagem_(caminhoChamado) {
  var r = fsQuery_(caminhoChamado, {
    from: [{ collectionId: 'mensagens' }],
    orderBy: [{ field: { fieldPath: 'quando' }, direction: 'DESCENDING' }],
    limit: 1
  });
  return r[0] || null;
}

function unicos_(lista) {
  var visto = {};
  return (lista || []).filter(function (x) { if (!x || visto[x]) return false; visto[x] = true; return true; });
}

function esc_(t) {
  return String(t === undefined || t === null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Rode UMA vez no editor, ANTES de publicar a nova versão do robô:
 * autoriza o envio de e-mails, cria o gatilho de prazos (15 em 15 min) e manda um e-mail de teste para a conta.
 */
function instalarAlertasEmail() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'verificarPrazos') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('verificarPrazos').timeBased().everyMinutes(15).create();
  MailApp.sendEmail({
    to: MAIL.conta, name: MAIL.remetente, noReply: true,
    subject: 'Axia Portal: avisos de chamados por e-mail ativados',
    htmlBody: '<p>Os avisos de chamados da Área do cliente Axia estão ativos. Este é só um teste.</p>'
  });
  Logger.log('Pronto. Gatilho de prazos criado. E-mails restantes hoje: ' + MailApp.getRemainingDailyQuota());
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

/** Consulta (runQuery) numa coleção de "pai" (ex.: 'empresas/x'; '' = coleções da raiz). Devolve objetos com _id. */
function fsQuery_(pai, consulta) {
  var r = UrlFetchApp.fetch(fsBase_() + (pai ? '/' + pai : '') + ':runQuery', {
    method: 'post', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ structuredQuery: consulta })
  });
  if (r.getResponseCode() !== 200) { Logger.log('runQuery ' + pai + ': ' + r.getContentText().slice(0, 300)); return []; }
  return JSON.parse(r.getContentText()).filter(function (x) { return x.document; }).map(function (x) {
    var o = de_({ mapValue: { fields: x.document.fields || {} } });
    o._id = decodeURIComponent(x.document.name.split('/').pop());
    return o;
  });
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
