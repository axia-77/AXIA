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
  // Economia de leituras (07/12, cota gratuita de 50 mil/dia): o catálogo de sistemas fica 30 min em cache.
  var cache = CacheService.getScriptCache();
  var sistemas = null;
  try { sistemas = JSON.parse(cache.get('mon:sistemas') || 'null'); } catch (e) { sistemas = null; }
  if (!sistemas) {
    sistemas = fsList_('sistemas').filter(function (s) { return s.monitorar !== false && s.url; });
    try { cache.put('mon:sistemas', JSON.stringify(sistemas), 1800); } catch (e) { }
  }
  var agora = new Date();
  var dia = Utilities.formatDate(agora, MON.fuso, 'yyyyMMdd');
  var hora = Utilities.formatDate(agora, MON.fuso, 'HH');

  // Online agora, por sistema: lê só as presenças dos últimos minutos (antes lia todas as das últimas 12 h a cada 5 min).
  var limiteOnline = agora.getTime() - MON.onlineMinutos * 60000;
  var limiteLimpeza = agora.getTime() - MON.limparPresencaHoras * 3600000;
  var presencas = fsQuery_('', {
    from: [{ collectionId: 'presenca' }],
    where: { fieldFilter: { field: { fieldPath: 'ultimo' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: new Date(limiteOnline).toISOString() } } }
  });
  // Limpeza das presenças antigas: uma vez por hora, lendo só as que vão ser apagadas.
  if (!cache.get('mon:limpeza')) {
    cache.put('mon:limpeza', '1', 3600);
    fsQuery_('', {
      from: [{ collectionId: 'presenca' }],
      where: { fieldFilter: { field: { fieldPath: 'ultimo' }, op: 'LESS_THAN', value: { timestampValue: new Date(limiteLimpeza).toISOString() } } },
      limit: 500
    }).forEach(function (p) { fsDelete_('presenca/' + p._id); });
  }
  var online = {};
  presencas.forEach(function (p) {
    var t = p.ultimo ? new Date(p.ultimo).getTime() : 0;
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
  // LYNX (07/12): no mesmo gatilho de 5 minutos, sincroniza alvos, estado e eventos das sondas.
  try { lynxSincronizar(); } catch (e) { Logger.log('LYNX: ' + e); }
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
    if (b.acao === 'segredo') return json_(segredoAcao_(b));
    if (b.acao === 'contato') return json_(contatoAcao_(b));
    if (b.acao === 'suporte') return json_(suporteAcao_(b));
    if (b.acao === 'lynx') return json_(lynxAcao_(b));
    if (b.acao === 'site') return json_(siteAcao_(b));
    if (b.acao === 'visitas') return json_(visitasAcao_(b));
    if (b.acao === 'visita') return json_(visitaAcao_(b));
    if (b.acao === 'avaliacoes') return json_(avaliacoesAcao_(b));
    if (Number(b.schema) === 1 && (b.tipo === 'sonda_config' || b.tipo === 'sonda_resultados' || b.tipo === 'sonda_velocidade')) return json_(tatuReceber_(b));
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
  if (b.alvo === 'suporte') {
    // Portal / Suporte Axia: anexos dos chamados dos clientes para a Axia (raiz suporte/{id}).
    var supId = String(b.suporteId || '').replace(/[^a-z0-9_-]/gi, '');
    var sup = supId && fsGet_('suporte/' + supId);
    if (!sup) return { erro: 'Chamado não encontrado.' };
    if (sup.empresaId !== empresaId || (u.papel !== 'admin' && u.empresaId !== empresaId)) return { erro: 'Sem acesso a este chamado.' };
    return {
      podeEnviar: true,
      descricao: 'axia:suporte/' + supId,
      pasta: function () { return subpasta_(subpasta_(pastaRaizAnexos_(), 'Suporte Axia'), supId); }
    };
  }
  if (b.alvo === 'servico') {
    // APIS / Serviços de TI: nota fiscal, arquivos de configuração e arquivo do certificado A1.
    var servicoId = String(b.servicoId || '').replace(/[^a-z0-9._-]/gi, '');
    if (!servicoId) return { erro: 'Serviço inválido.' };
    if (!gestor && u.empresaId !== empresaId) return { erro: 'Este serviço não é da sua empresa.' };
    if (u.tiUnidades) return { erro: 'Serviços de TI não estão liberados para o seu acesso.' };
    var servico = fsGet_('empresas/' + empresaId + '/servicos/' + servicoId);
    if (!servico) return { erro: 'Serviço não encontrado. Salve o cadastro antes de anexar.' };
    // Arquivo de certificado digital só sai para quem pode ver senhas.
    if (servico.tipo === 'certificados_a1' && b.op === 'baixar' && !gestor && modulosDoUsuario_(u).indexOf('senhas') === -1) {
      return { erro: 'Você não tem permissão para baixar certificados.' };
    }
    return {
      podeEnviar: true,
      descricao: 'axia:' + empresaId + '/servico/' + servicoId,
      pasta: function () { return subpasta_(subpasta_(subpasta_(pastaRaizAnexos_(), empresaId), 'servicos'), servicoId); }
    };
  }
  if (b.alvo === 'termo') {
    // APIS / Termos: arquivo do termo assinado. Quem é da empresa (ou admin) vê e envia.
    var termoId = String(b.termoId || '').replace(/[^a-z0-9._-]/gi, '');
    if (!termoId) return { erro: 'Termo inválido.' };
    if (!gestor && u.empresaId !== empresaId) return { erro: 'Este termo não é da sua empresa.' };
    var termo = fsGet_('empresas/' + empresaId + '/termos/' + termoId);
    if (!termo) return { erro: 'Termo não encontrado.' };
    if (tiForaDaUnidade_(u, termo)) return { erro: 'Este termo é de outra unidade.' };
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
    if (tiForaDaUnidade_(u, ativo)) return { erro: 'Este ativo é de outra unidade.' };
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
  return { email: email, nome: perfil.nome || email, papel: perfil.papel || 'usuario', empresaId: perfil.empresaId || '',
    modulos: Array.isArray(perfil.modulos) ? perfil.modulos : [], perfilId: perfil.perfilId || '',
    tiUnidades: perfil.tiSoUnidades === true && ['admin', 'master'].indexOf(perfil.papel) === -1 ? (Array.isArray(perfil.unidades) ? perfil.unidades : []) : null };
}
/** Restrição por unidade na Gestão de TI (mesma regra do Firestore): true = o registro é de outra unidade. */
function tiForaDaUnidade_(u, dados) {
  return !!u.tiUnidades && u.tiUnidades.indexOf(String((dados && dados.unidadeId) || '')) === -1;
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
  apis: 'https://www.axiasuporte.com.br/apis/',      // Etapa A3: chamados e comunicados da rede moram no APIS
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
  if (evento === 'tarefa') return avisarTarefa_(u, b);
  if (['novo', 'transferido', 'status', 'mensagem', 'apoio'].indexOf(evento) === -1) return { ok: false, erro: 'Evento inválido.' };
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
  // Etapa P1: chamado com responsável (designado ou trocado) avisa só a pessoa; sem responsável, quem recebe na fila.
  if (evento === 'novo' || evento === 'transferido') para = resp ? [resp] : integrantesDep_(empresaId, c.departamentoId);
  else if (evento === 'apoio') para = c.apoioEmails || [];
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
    apoio: 'Pedido de apoio no chamado de ' + (c.departamentoNome || 'outro departamento'),
    status: CH_STATUS[c.status] || 'Chamado atualizado',
    mensagem: 'Nova mensagem de ' + u.nome
  };
  var linha = {
    novo: 'Um chamado novo chegou na fila de ' + (c.departamentoNome || 'seu departamento') + '.',
    transferido: resp ? 'Este chamado foi passado para você (' + (c.departamentoNome || '') + ').' : 'Este chamado foi transferido e agora está na fila de ' + (c.departamentoNome || 'seu departamento') + '.',
    apoio: u.nome + ' pediu o apoio do seu departamento neste chamado.',
    status: ultima ? ultima.texto : 'A situação do chamado mudou.',
    mensagem: u.nome + ' escreveu no chamado.'
  };
  var trecho = (evento === 'mensagem' || evento === 'novo') && ultima ? ultima.texto : '';
  var n = enviarAviso_(para, empresaId, chamadoId, c, emp.nome || empresaId, titulos[evento], linha[evento], trecho);
  return { ok: true, enviados: n };
}

/** Gatilho de 15 em 15 minutos: avisa prazos perto de vencer e vencidos (uma vez por prazo). */
function verificarPrazos() {
  try { liberarRetidos_(); } catch (e) { Logger.log('Retidos: ' + e); }
  try { publicarAgendados_(); } catch (e) { Logger.log('Agendados: ' + e); }
  try { avisarAgendaChecklist_(); } catch (e) { Logger.log('Agenda checklist: ' + e); }
  var hora = Number(Utilities.formatDate(new Date(), MON.fuso, 'H'));
  if (hora < MAIL.janelaInicio || hora >= MAIL.janelaFim) return;
  var agora = Date.now();
  empresasEmCache_().forEach(function (emp) {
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
  var link = MAIL.apis + '#chamados?id=' + encodeURIComponent(chamadoId) + '&e=' + encodeURIComponent(empresaId);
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
  var linkPush = '/apis/#chamados?id=' + encodeURIComponent(chamadoId) + '&e=' + encodeURIComponent(empresaId);
  para.forEach(function (email) {
    var perfil = fsGet_('usuarios/' + email);
    if (!perfil || perfil.ativo !== true) return;
    // Jornada (07/12): fora do horário ou na pausa, espera; chamado de prioridade crítica avisa na hora.
    var r = entregar_(empresaId, email, perfil, {
      tipo: 'chamado', urgente: c.prioridade === 'critica',
      push: { titulo: '#' + c.numero + ' ' + titulo, corpo: String(c.titulo || '').slice(0, 120), link: linkPush, tag: 'ch-' + chamadoId },
      mail: { assunto: assunto, html: html }
    });
    if (r === 'email') enviados++;
  });
  return enviados;
}

/**
 * Comunicado publicado (Etapa 5): e-mail para quem deve ler. Só o master da empresa ou a Axia dispara,
 * e cada comunicado só é avisado uma vez (o portal marca avisadoEm depois).
 */
/** Etapa P4: tarefa nova ou passada para alguém avisa o responsável (e-mail e celular). */
function avisarTarefa_(u, b) {
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var tarefaId = String(b.tarefaId || '').replace(/[^a-z0-9_-]/gi, '');
  if (!empresaId || !tarefaId) return { ok: false, erro: 'Tarefa inválida.' };
  var t = fsGet_('empresas/' + empresaId + '/tarefas/' + tarefaId);
  if (!t) return { ok: false, erro: 'Tarefa não encontrada.' };
  var pode = u.papel === 'admin' || (u.empresaId === empresaId && (u.papel === 'master' || (t.participantes || []).indexOf(u.email) !== -1));
  if (!pode) return { ok: false, erro: 'Você não participa desta tarefa.' };
  var para = t.responsavelEmail;
  if (!para || para === u.email) return { ok: true, enviados: 0 };
  var cache = CacheService.getScriptCache();
  var k = 'tarefa:' + tarefaId + ':' + para;
  if (cache.get(k)) return { ok: true, enviados: 0 };
  cache.put(k, '1', 3600);
  var perfil = fsGet_('usuarios/' + para);
  if (!perfil || perfil.ativo !== true) return { ok: true, enviados: 0 };
  var titulo = 'Nova tarefa para você: ' + String(t.titulo || '').slice(0, 80);
  var corpo = (t.projetoNome ? t.projetoNome + ' · ' : '') + (t.prazo ? 'prazo ' + String(t.prazo).split('-').reverse().join('/') : 'sem prazo') + ' · de ' + u.nome;
  var emp = fsGet_('empresas/' + empresaId) || {};
  var link = MAIL.apis + '#tarefas?id=' + encodeURIComponent(tarefaId) + '&e=' + encodeURIComponent(empresaId);
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(emp.nome || empresaId) + ' · Tarefa</p>'
    + '<h2 style="font-size:18px;margin:4px 0 12px">' + esc_(t.titulo) + '</h2>'
    + '<p style="margin:0 0 12px">' + esc_(corpo) + '</p>'
    + (t.descricao ? '<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #2BC4C4;background:#F2F7F9;white-space:pre-wrap">' + esc_(String(t.descricao).slice(0, 600)) + '</blockquote>' : '')
    + '<p style="margin:0 0 20px"><a href="' + link + '" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir a tarefa</a></p></div>';
  var r = entregar_(empresaId, para, perfil, {
    tipo: 'tarefa',
    push: { titulo: titulo, corpo: corpo, link: '/apis/#tarefas?id=' + encodeURIComponent(tarefaId), tag: 'tf-' + tarefaId },
    mail: { assunto: '[Tarefa] ' + String(t.titulo || '').slice(0, 100), html: html }
  });
  return { ok: true, enviados: r === 'email' ? 1 : 0, retido: r === 'retido' };
}

/**
 * Etapa P3: avisa o responsável quando um checklist programado vence (uma vez por vencimento), das 7h às 20h.
 * Vence em (ultimaEm ou inicio) + período da frequência.
 */
var CK_FREQ = { diaria: 1, semanal: 7, quinzenal: 14, mensal: 30 };
function avisarAgendaChecklist_() {
  var hora = Number(Utilities.formatDate(new Date(), MON.fuso, 'H'));
  if (hora < MAIL.janelaInicio || hora >= MAIL.janelaFim) return;
  var hoje = Utilities.formatDate(new Date(), MON.fuso, 'yyyy-MM-dd');
  empresasEmCache_().forEach(function (emp) {
    var ags = fsQuery_('empresas/' + emp._id, {
      from: [{ collectionId: 'checklistAgenda' }],
      where: { fieldFilter: { field: { fieldPath: 'ativo' }, op: 'EQUAL', value: { booleanValue: true } } }
    });
    ags.forEach(function (g) {
      var dias = CK_FREQ[g.frequencia] || 7;
      var base = g.ultimaEm ? new Date(new Date(g.ultimaEm).getTime() + dias * 86400000) : new Date((g.inicio || hoje) + 'T12:00:00-03:00');
      var vence = Utilities.formatDate(base, MON.fuso, 'yyyy-MM-dd');
      if (vence > hoje || g.alertaCiclo === vence || !g.responsavel || !g.responsavel.email) return;
      fsSet_('empresas/' + emp._id + '/checklistAgenda/' + g._id, { alertaCiclo: vence }, true);
      var perfil = fsGet_('usuarios/' + g.responsavel.email);
      if (!perfil || perfil.ativo !== true) return;
      var titulo = (vence < hoje ? 'Checklist atrasado: ' : 'Checklist vence hoje: ') + (g.modeloNome || 'checklist');
      var corpo = (g.unidadeNome ? g.unidadeNome + ' · ' : '') + 'vence ' + vence.split('-').reverse().join('/');
      var link = MAIL.apis + '#checklist';
      var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
        + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(emp.nome || emp._id) + ' · Checklist</p>'
        + '<h2 style="font-size:18px;margin:4px 0 12px">' + esc_(titulo) + '</h2>'
        + '<p style="margin:0 0 16px">' + esc_(corpo) + '. Abra a aba Aplicar no APIS para fazer agora.</p>'
        + '<p style="margin:0 0 20px"><a href="' + link + '" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir o checklist</a></p></div>';
      entregar_(emp._id, g.responsavel.email, perfil, {
        tipo: 'checklist',
        push: { titulo: titulo, corpo: corpo, link: '/apis/#checklist', tag: 'ck-' + g._id },
        mail: { assunto: '[Checklist] ' + titulo, html: html }
      });
    });
  });
}

/**
 * Etapa P2: publica os comunicados agendados cuja hora chegou e, se pedido, avisa por e-mail e no celular.
 * Roda no gatilho de 15 em 15 minutos (verificarPrazos), em qualquer horário.
 */
function publicarAgendados_() {
  var agora = Date.now();
  empresasEmCache_().forEach(function (emp) {
    var lista = fsQuery_('empresas/' + emp._id, {
      from: [{ collectionId: 'comunicados' }],
      where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'agendado' } } }
    });
    lista.forEach(function (c) {
      if (!c.publicarEm || new Date(c.publicarEm).getTime() > agora) return;
      fsSet_('empresas/' + emp._id + '/comunicados/' + c._id, { status: 'publicado', publicadoEm: new Date(c.publicarEm), atualizadoEm: new Date() }, true);
      if (c.avisar !== false) {
        var autor = (c.autor && c.autor.email) || '';
        avisarComunicado_({ email: autor, nome: (c.autor && c.autor.nome) || autor, papel: 'admin', empresaId: emp._id }, { empresaId: emp._id, comunicadoId: c._id });
      }
    });
  });
}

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
  var quem = usuarios.filter(function (p) {
    return p.ativo === true && p._id !== u.email && (!alvo || alvo.indexOf(p._id) !== -1);
  });
  if (!quem.length) return { ok: true, enviados: 0 };

  var emp = fsGet_('empresas/' + empresaId) || {};
  var link = MAIL.apis + '#comunicados?id=' + encodeURIComponent(comId) + '&e=' + encodeURIComponent(empresaId);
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
  var enviados = 0, retidos = 0;
  var linkPush = '/apis/#comunicados?id=' + encodeURIComponent(comId) + '&e=' + encodeURIComponent(empresaId);
  quem.slice(0, 400).forEach(function (p) {
    var r = entregar_(empresaId, p._id, p, {
      tipo: 'comunicado',
      push: { titulo: 'Comunicado: ' + String(com.titulo || '').slice(0, 80), corpo: String(com.texto || '').slice(0, 140), link: linkPush, tag: 'com-' + comId },
      mail: { assunto: assunto, html: html }
    });
    if (r === 'email') enviados++;
    if (r === 'retido') retidos++;
  });
  return { ok: true, enviados: enviados, retidos: retidos };
}

/* ===================================================================
 * Jornada (ajustes 07/12/2026): avisos esperam a pessoa estar disponível
 * empresas/{e}/colaboradores (campo email + jornada { "0".."6": { e, s, ai, af, ci, cf } }, 0 = domingo).
 * Sem cadastro, sem jornada ou inativo = recebe sempre. Mesma regra de portal/colaboradores.js.
 * =================================================================== */
var JORNADA_CACHE_ = {};
function jornadaDe_(empresaId, email) {
  var k = empresaId + '|' + email;
  if (JORNADA_CACHE_.hasOwnProperty(k)) return JORNADA_CACHE_[k];
  var r = fsQuery_('empresas/' + empresaId, {
    from: [{ collectionId: 'colaboradores' }],
    where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: String(email).toLowerCase() } } },
    limit: 1
  });
  JORNADA_CACHE_[k] = r.length ? r[0] : null;
  return JORNADA_CACHE_[k];
}
function dentroHora_(h, ini, fim) {
  if (!ini || !fim) return false;
  return ini <= fim ? (h >= ini && h < fim) : (h >= ini || h < fim);
}
/** Disponível agora? Devolve { ok, motivo }. */
function disponivel_(empresaId, email, quando) {
  var c = jornadaDe_(empresaId, email);
  var j = c && c.jornada;
  var tem = j && Object.keys(j).some(function (k) { return j[k] && j[k].e && j[k].s; });
  if (!c || c.status === 'Inativo' || !tem) return { ok: true, motivo: 'livre' };
  var agora = quando || new Date();
  var dia = String(Number(Utilities.formatDate(agora, MON.fuso, 'u')) % 7); // u: 1 = segunda ... 7 = domingo
  var hora = Utilities.formatDate(agora, MON.fuso, 'HH:mm');
  var d = j[dia];
  if (!d || !d.e || !d.s) return { ok: false, motivo: 'folga' };
  if (!dentroHora_(hora, d.e, d.s)) return { ok: false, motivo: 'fora' };
  if (dentroHora_(hora, d.ai, d.af)) return { ok: false, motivo: 'almoco' };
  if (dentroHora_(hora, d.ci, d.cf)) return { ok: false, motivo: 'cafe' };
  return { ok: true, motivo: 'turno' };
}
/**
 * Entrega (ou guarda) um aviso: a = { tipo, urgente, push: { titulo, corpo, link, tag }, mail: { assunto, html } }.
 * Devolve 'email' (saiu e-mail), 'push' (só celular), 'retido' ou ''.
 */
function entregar_(empresaId, email, perfil, a) {
  if (!a.urgente && !disponivel_(empresaId, email).ok) {
    reter_(empresaId, email, a);
    return 'retido';
  }
  return enviarAgora_(email, perfil, a);
}
function enviarAgora_(email, perfil, a) {
  var p = a.push || {};
  enviarPush_(email, perfil, p.titulo, p.corpo, p.link, p.tag);
  if (!a.mail || perfil.avisosEmail === false) return 'push';
  try {
    MailApp.sendEmail({ to: email, subject: a.mail.assunto, htmlBody: a.mail.html, name: MAIL.remetente, noReply: true });
    return 'email';
  } catch (e) { Logger.log('Falha ao enviar para ' + email + ': ' + e.message); return 'push'; }
}
/** Um aviso guardado por pessoa e assunto (tag): o mais novo substitui o anterior. */
function reter_(empresaId, email, a) {
  var id = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, email + '|' + ((a.push && a.push.tag) || a.tipo || ''))).replace(/=+$/, '');
  fsSet_('empresas/' + empresaId + '/avisosRetidos/' + id, {
    email: email, tipo: a.tipo || '', push: a.push || {}, mail: a.mail || null, criadoEm: new Date().toISOString()
  }, false);
}
/** Gatilho de 15 min: entrega o que estava guardado para quem ficou disponível. */
function liberarRetidos_() {
  empresasEmCache_().forEach(function (emp) {
    fsList_('empresas/' + emp._id + '/avisosRetidos').forEach(function (r) {
      if (!r.email) { fsDelete_('empresas/' + emp._id + '/avisosRetidos/' + r._id); return; }
      if (!disponivel_(emp._id, r.email).ok) return;
      fsDelete_('empresas/' + emp._id + '/avisosRetidos/' + r._id);
      var perfil = fsGet_('usuarios/' + r.email);
      if (!perfil || perfil.ativo !== true) return;
      enviarAgora_(r.email, perfil, { push: r.push, mail: r.mail && r.mail.assunto ? r.mail : null });
    });
  });
}
/** Teste no editor: mostra a situação de um e-mail agora (troque os valores). */
function testarJornada() {
  Logger.log(JSON.stringify(disponivel_('valpemec', 'contato@axiasuporte.com.br')));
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

/** Quem recebe chamados no departamento (Etapa P1: opção "recebe chamados"; departamento antigo = todos os integrantes). */
function integrantesDep_(empresaId, depId) {
  if (!depId) return [];
  var d = fsGet_('empresas/' + empresaId + '/departamentos/' + String(depId).replace(/[^a-z0-9_-]/gi, ''));
  if (!d) return [];
  var integ = d.integrantes || [];
  if (!Array.isArray(d.membros) || !d.membros.length) return integ;
  return integ.filter(function (e) {
    var m = d.membros.filter(function (x) { return x.email === e; })[0];
    return !m || m.recebe !== false;
  });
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


/* ============================================================
 * 9) Senhas do APIS (Fase 4 da migração do SigaTI)
 *    As senhas dos serviços e as credenciais dos ativos ficam no Firestore só cifradas (AES-256-CTR + HMAC-SHA256,
 *    formato APIS1::corpo::tag). A chave mestra fica só aqui, na propriedade APIS_CHAVE_MESTRA_V1 (criada no
 *    primeiro uso). O navegador nunca recebe a chave: pede ao robô para gravar ou revelar, e cada revelação vai
 *    para empresas/{e}/auditoria.
 *    - gravar: quem tem o módulo "inventario"; revelar: quem tem o módulo "senhas" (master e Axia sempre).
 *    - migrar (gestão): converte valores AES1:: / CRIPTO:: vindos do SigaTI. Para isso, copie a propriedade
 *      SIGATI_MASTER_KEY_V1 do projeto do SigaTI para as propriedades deste robô (e, se existir,
 *      SIGATI_SERVICOS_CRYPTO_KEY). Depois da migração, ela pode ser apagada daqui.
 * ============================================================ */
var SEG = { prefixo: 'APIS1::', prop: 'APIS_CHAVE_MESTRA_V1', colecoes: ['servicos', 'ativos'], padrao: ['painel', 'sistemas', 'chamados', 'comunicados', 'checklist'] };
var SEG_CACHE_ = {};

function segredoAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo.' };
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var colecao = String(b.colecao || '');
  var docId = String(b.docId || '').replace(/[^a-z0-9._-]/gi, '');
  var campo = String(b.campo || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60);
  if (!empresaId || SEG.colecoes.indexOf(colecao) === -1) return { ok: false, erro: 'Pedido inválido.' };
  var admin = u.papel === 'admin';
  if (!admin && u.empresaId !== empresaId) return { ok: false, erro: 'Sem acesso a esta empresa.' };
  var mods = admin ? null : modulosDoUsuario_(u);
  var tem = function (m) { return admin || mods.indexOf(m) !== -1; };
  var gestor = admin || u.papel === 'master';

  if (b.op === 'migrar') {
    if (!gestor) return { ok: false, erro: 'Só a gestão migra as senhas do SigaTI.' };
    var ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 60);
    var ok = 0, falhas = [];
    ids.forEach(function (id) {
      id = String(id).replace(/[^a-z0-9._-]/gi, '');
      var d = fsGet_('empresas/' + empresaId + '/' + colecao + '/' + id);
      var velhos = d && d.segredosSigati;
      if (!velhos) return;
      var novos = {}, apagar = [];
      Object.keys(velhos).forEach(function (k) {
        try { var claro = sigatiDecifrar_(String(velhos[k] || '')); if (claro) novos[k] = segCifrar_(claro); apagar.push(k); ok++; }
        catch (e) { falhas.push(id + '.' + k + ': ' + String(e.message || e).slice(0, 80)); }
      });
      if (apagar.length) segGravar_(empresaId, colecao, id, novos, apagar, u.email);
    });
    return { ok: true, migrados: ok, falhas: falhas };
  }

  if (!docId || !campo) return { ok: false, erro: 'Pedido inválido.' };
  var caminho = 'empresas/' + empresaId + '/' + colecao + '/' + docId;
  var doc = fsGet_(caminho);
  if (!doc) return { ok: false, erro: 'Registro não encontrado. Salve o cadastro antes da senha.' };
  if (u.tiUnidades && (colecao === 'servicos' || tiForaDaUnidade_(u, doc))) return { ok: false, erro: 'Este registro não está liberado para o seu acesso.' };

  if (b.op === 'gravar') {
    if (!tem(colecao === 'servicos' ? 'servicos' : 'inventario')) return { ok: false, erro: 'Sem permissão para alterar senhas.' };
    var valor = String(b.valor || '');
    if (valor.length > 2000) return { ok: false, erro: 'Senha longa demais.' };
    var m = {}; if (valor) m[campo] = segCifrar_(valor);
    segGravar_(empresaId, colecao, docId, m, [campo], u.email);
    segAuditar_(empresaId, u, valor ? 'gravar' : 'apagar', colecao, docId, campo);
    return { ok: true, tem: !!valor };
  }
  if (b.op === 'revelar') {
    if (!tem('senhas')) return { ok: false, erro: 'Você não tem permissão para ver senhas. Peça ao master da empresa.' };
    var cifra = doc.segredos && doc.segredos[campo];
    if (!cifra) return { ok: false, erro: doc.segredosSigati && doc.segredosSigati[campo] ? 'Senha ainda não migrada do SigaTI. Peça à gestão para migrar.' : 'Sem senha cadastrada.' };
    var claro = segDecifrar_(String(cifra));
    segAuditar_(empresaId, u, 'revelar', colecao, docId, campo);
    return { ok: true, valor: claro };
  }
  return { ok: false, erro: 'Operação desconhecida.' };
}

/** Módulos liberados, na mesma ordem das regras: lista do usuário > master vê tudo > perfil > padrão. */
var TI_EXTRA = ['ordens', 'termos', 'almoxarifado', 'servicos'];
/**
 * Módulos do usuário, com as mesmas regras das telas e do Firestore (Etapa P0):
 * lista individual > master vê tudo > perfil de acesso > padrão; lista antiga com "inventario" libera os módulos
 * de TI que nasceram dele; e só vale o que a empresa contratou (sem lista gravada = tudo).
 */
function modulosDoUsuario_(u) {
  var lista;
  if (u.modulos && u.modulos.length) lista = u.modulos;
  else if (u.papel === 'master') lista = SEG.padrao.concat(['inventario', 'senhas', 'configuracoes']).concat(TI_EXTRA)
    .concat(['tarefas', 'projetos', 'implantacao', 'analytics', 'pesquisas', 'disco', 'universidade', 'social', 'expansao', 'compras', 'marketing', 'lgpd', 'links', 'lynx', 'colaboradores', 'carcara']);
  else {
    var p = u.perfilId ? fsGet_('empresas/' + u.empresaId + '/perfis/' + u.perfilId) : null;
    lista = p && Array.isArray(p.modulos) ? p.modulos : SEG.padrao;
  }
  if (lista.indexOf('inventario') !== -1 && !TI_EXTRA.some(function (m) { return lista.indexOf(m) !== -1; })) lista = lista.concat(TI_EXTRA);
  var emp = fsGet_('empresas/' + u.empresaId);
  if (emp && Array.isArray(emp.modulos)) lista = lista.filter(function (m) { return emp.modulos.indexOf(m) !== -1; });
  return lista;
}

/** Grava segredos.{campo} (cifrados) e apaga os campos de segredosSigati já tratados, num commit só. */
function segGravar_(empresaId, colecao, docId, novos, apagar, email) {
  var nome = 'projects/' + MON.projectId + '/databases/(default)/documents/empresas/' + empresaId + '/' + colecao + '/' + docId;
  var mask = ['atualizadoEm', 'atualizadoPor'];
  var fields = { atualizadoEm: para_(null, new Date()), atualizadoPor: para_(null, email) };
  if (Object.keys(novos).length) fields.segredos = para_(null, novos);
  apagar.forEach(function (k) { mask.push('segredos.`' + k + '`'); mask.push('segredosSigati.`' + k + '`'); });
  Object.keys(novos).forEach(function (k) { if (apagar.indexOf(k) === -1) mask.push('segredos.`' + k + '`'); });
  UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + MON.projectId + '/databases/(default)/documents:commit', {
    method: 'post', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ writes: [{ update: { name: nome, fields: fields }, updateMask: { fieldPaths: mask }, currentDocument: { exists: true } }] })
  });
}

function segAuditar_(empresaId, u, acao, colecao, docId, campo) {
  try {
    fsSet_('empresas/' + empresaId + '/auditoria/' + Utilities.getUuid(), {
      modulo: 'senhas', acao: acao, colecao: colecao, docId: docId, campo: campo, email: u.email, nome: u.nome, quando: new Date()
    }, false);
  } catch (e) {}
}

/* ---------- cifra (mesmo esquema do SigaTI, chave e rótulos próprios do APIS) ---------- */
function segChaves_(prop, rotulo, criar) {
  if (SEG_CACHE_[prop]) return SEG_CACHE_[prop];
  var props = PropertiesService.getScriptProperties();
  var b64 = props.getProperty(prop);
  if (!b64) {
    if (!criar) throw new Error('Propriedade ' + prop + ' não configurada no robô.');
    var lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      b64 = props.getProperty(prop);
      if (!b64) { b64 = Utilities.base64Encode(segAssinado_(segAleatorio_(32))); props.setProperty(prop, b64); }
    } finally { lock.releaseLock(); }
  }
  var mestra = segSemSinal_(Utilities.base64Decode(b64));
  if (mestra.length !== 32) throw new Error(prop + ' inválida (esperado 32 bytes).');
  SEG_CACHE_[prop] = { cifra: segHmac_(mestra, segBytes_(rotulo + '-cifra-v1')), mac: segHmac_(mestra, segBytes_(rotulo + '-mac-v1')) };
  return SEG_CACHE_[prop];
}
function segCifrar_(texto) {
  var ch = segChaves_(SEG.prop, 'apis', true);
  var iv = segAleatorio_(16);
  var aes = new aesjs.ModeOfOperation.ctr(ch.cifra, new aesjs.Counter(iv));
  var corpo = iv.concat(Array.prototype.slice.call(aes.encrypt(segBytes_(texto))));
  return SEG.prefixo + Utilities.base64Encode(segAssinado_(corpo)) + '::' + Utilities.base64Encode(segAssinado_(segHmac_(ch.mac, corpo)));
}
function segDecifrar_(valor) { return segAbrir_(valor, SEG.prefixo, segChaves_(SEG.prop, 'apis', false)); }
/** Valores vindos do SigaTI: AES1:: (chave SIGATI_MASTER_KEY_V1), CRIPTO:: (XOR legado) ou texto puro. */
function sigatiDecifrar_(valor) {
  if (valor.indexOf('AES1::') === 0) return segAbrir_(valor, 'AES1::', segChaves_('SIGATI_MASTER_KEY_V1', 'sigati', false));
  if (valor.indexOf('CRIPTO::') === 0) {
    var chave = PropertiesService.getScriptProperties().getProperty('SIGATI_SERVICOS_CRYPTO_KEY');
    if (!chave) throw new Error('Valor CRIPTO:: legado: copie SIGATI_SERVICOS_CRYPTO_KEY do SigaTI para o robô.');
    var bytes = Utilities.base64Decode(valor.substring(8)), t = '';
    for (var i = 0; i < bytes.length; i++) { var c = bytes[i] < 0 ? bytes[i] + 256 : bytes[i]; t += String.fromCharCode(c ^ chave.charCodeAt(i % chave.length)); }
    return t;
  }
  return valor;
}
function segAbrir_(valor, prefixo, ch) {
  var partes = valor.substring(prefixo.length).split('::');
  if (partes.length !== 2) throw new Error('Formato inválido.');
  var corpo = segSemSinal_(Utilities.base64Decode(partes[0])), tag = segSemSinal_(Utilities.base64Decode(partes[1]));
  if (corpo.length < 17) throw new Error('Valor truncado.');
  var esperada = segHmac_(ch.mac, corpo), dif = tag.length === esperada.length ? 0 : 1;
  for (var i = 0; i < esperada.length && i < tag.length; i++) dif |= tag[i] ^ esperada[i];
  if (dif) throw new Error('Falha de integridade (valor alterado ou chave diferente).');
  var aes = new aesjs.ModeOfOperation.ctr(ch.cifra, new aesjs.Counter(corpo.slice(0, 16)));
  return Utilities.newBlob(segAssinado_(Array.prototype.slice.call(aes.decrypt(corpo.slice(16))))).getDataAsString('UTF-8');
}
function segAleatorio_(n) {
  var s = [];
  while (s.length < n) s = s.concat(segSemSinal_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + Date.now() + '|' + Math.random(), Utilities.Charset.UTF_8)));
  return s.slice(0, n);
}
function segHmac_(k, d) { return segSemSinal_(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, segAssinado_(d), segAssinado_(k))); }
function segSemSinal_(b) { var o = []; for (var i = 0; i < b.length; i++) o.push(b[i] < 0 ? b[i] + 256 : b[i]); return o; }
function segAssinado_(b) { var o = []; for (var i = 0; i < b.length; i++) { var x = b[i] & 255; o.push(x > 127 ? x - 256 : x); } return o; }
function segBytes_(t) { return segSemSinal_(Utilities.newBlob('').setDataFromString(String(t), 'UTF-8').getBytes()); }

/** Rode no editor depois de publicar: cria a chave do APIS e confere cifra/decifra (não mostra a chave). */
function testarSenhasApis() {
  var c = segCifrar_('teste-ç-🔒'), ok = segDecifrar_(c) === 'teste-ç-🔒';
  var sigati = !!PropertiesService.getScriptProperties().getProperty('SIGATI_MASTER_KEY_V1');
  Logger.log('Cifra do APIS: ' + (ok ? 'OK' : 'FALHOU') + ' | chave do SigaTI copiada para migrar: ' + (sigati ? 'sim' : 'não'));
}

/* ============================================================
 * 10) Formulário de contato do site (sem login)
 *     Guarda o contato em leads/{id} (só a Axia lê), manda e-mail para contato@ com "responder para" o visitante
 *     e alerta no celular dos administradores. Anti-robô: campo escondido, tempo mínimo e limites por hora.
 * ============================================================ */
var CONTATO = { maxHora: 30, maxEmailHora: 3, minSegundos: 3, interesses: ['Suporte de TI mensal', 'Redes e cabeamento', 'CFTV', 'Telefonia VoIP', 'Fibra óptica', 'Software sob medida', 'Outro'] };

function contatoAcao_(b) {
  var limpa = function (v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n); };
  if (limpa(b.site, 200)) return { ok: true };                       // campo escondido preenchido: robô
  if (Number(b.t || 0) < CONTATO.minSegundos * 1000) return { ok: false, erro: 'Envio rápido demais. Tente de novo.' };
  var d = {
    nome: limpa(b.nome, 120), empresa: limpa(b.empresa, 120), email: limpa(b.email, 160).toLowerCase(), telefone: limpa(b.telefone, 40),
    cidade: limpa(b.cidade, 80), interesse: limpa(b.interesse, 60), mensagem: limpa(b.mensagem, 4000), pagina: limpa(b.pagina, 200), origem: limpa(b.origem, 120)
  };
  if (!d.nome || !d.mensagem) return { ok: false, erro: 'Preencha nome e mensagem.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return { ok: false, erro: 'E-mail inválido.' };
  if (b.lgpd !== true) return { ok: false, erro: 'Marque a autorização de contato.' };
  if (CONTATO.interesses.indexOf(d.interesse) === -1) d.interesse = 'Outro';
  var cache = CacheService.getScriptCache();
  var hora = Utilities.formatDate(new Date(), MON.fuso, 'yyyyMMddHH');
  var kG = 'ct:' + hora, kE = 'cte:' + hora + ':' + d.email;
  var g = Number(cache.get(kG) || 0), e = Number(cache.get(kE) || 0);
  if (g >= CONTATO.maxHora || e >= CONTATO.maxEmailHora) return { ok: false, erro: 'Muitos envios agora. Fale pelo WhatsApp, por favor.' };
  cache.put(kG, String(g + 1), 3700); cache.put(kE, String(e + 1), 3700);

  var agora = new Date();
  fsSet_('leads/' + Utilities.getUuid(), {
    nome: d.nome, empresa: d.empresa, email: d.email, telefone: d.telefone, cidade: d.cidade, interesse: d.interesse,
    mensagem: d.mensagem, pagina: d.pagina, origem: d.origem, status: 'novo', recebidoEm: agora
  }, false);
  var linha = function (t, v) { return v ? '<tr><td style="padding:3px 12px 3px 0;color:#5B6B7B">' + esc_(t) + '</td><td style="padding:3px 0">' + esc_(v) + '</td></tr>' : ''; };
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">Site da Axia · Formulário de contato</p>'
    + '<h2 style="font-size:18px;margin:4px 0 12px">' + esc_(d.nome) + (d.empresa ? ' · ' + esc_(d.empresa) : '') + '</h2>'
    + '<table style="border-collapse:collapse;font-size:13px;margin:0 0 12px">' + linha('E-mail', d.email) + linha('Telefone', d.telefone) + linha('Cidade', d.cidade)
    + linha('Interesse', d.interesse) + linha('Página', d.pagina) + linha('Origem', d.origem) + '</table>'
    + '<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #2BC4C4;background:#F2F7F9;white-space:pre-wrap">' + esc_(d.mensagem) + '</blockquote>'
    + '<p style="margin:0;color:#8A97A5;font-size:11px">Responda este e-mail para falar direto com o visitante.</p></div>';
  try {
    MailApp.sendEmail({ to: MAIL.conta, replyTo: d.email, subject: '[Site] ' + d.interesse + ' · ' + d.nome + (d.empresa ? ' (' + d.empresa + ')' : ''), htmlBody: html, name: 'Site Axia' });
  } catch (err) { Logger.log('Contato: e-mail falhou: ' + err.message); }
  avisarAdmins_('Novo contato pelo site', d.nome + (d.empresa ? ' · ' + d.empresa : '') + ' · ' + d.interesse, '/portal/', 'lead');
  return { ok: true };
}

/** Alerta no celular de todos os administradores Axia (que ativaram alertas). */
function avisarAdmins_(titulo, corpo, link, tag) {
  try {
    fsQuery_('', { from: [{ collectionId: 'usuarios' }], where: { fieldFilter: { field: { fieldPath: 'papel' }, op: 'EQUAL', value: { stringValue: 'admin' } } } })
      .forEach(function (p) { if (p.ativo === true) enviarPush_(p._id, p, titulo, corpo, link, tag); });
  } catch (e) { Logger.log('avisarAdmins_: ' + e.message); }
}

/* ============================================================
 * 11) Suporte Axia (Etapa A3): chamados dos clientes para a equipe Axia e avisos da Axia
 *     suporte/{id}: o portal grava; aqui só saem os avisos (quem recebe é decidido aqui, lendo o chamado).
 *     - novo / mensagem do cliente: e-mail para contato@ e alerta para os administradores
 *     - mensagem / status da Axia: e-mail e alerta para quem abriu
 *     avisosAxia/{id}: aviso publicado pela Axia para todos os clientes ou empresas escolhidas (alerta no celular).
 * ============================================================ */
var SUP_STATUS = { novo: 'Novo', andamento: 'Em andamento', aguard_cliente: 'Aguardando você', resolvido: 'Resolvido', concluido: 'Concluído' };

function suporteAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo no portal.' };
  var cache = CacheService.getScriptCache();
  var kU = 'supu:' + u.email, usados = Number(cache.get(kU) || 0);
  if (usados >= MAIL.porUsuarioHora) return { ok: true, limitado: true };
  cache.put(kU, String(usados + 1), 3600);

  if (b.evento === 'aviso') {
    if (u.papel !== 'admin') return { ok: false, erro: 'Só a Axia publica avisos.' };
    var avId = String(b.avisoId || '').replace(/[^a-z0-9_-]/gi, '');
    var av = avId && fsGet_('avisosAxia/' + avId);
    if (!av) return { ok: false, erro: 'Aviso não encontrado.' };
    if (av.alertadoEm) return { ok: true, jaAvisado: true };
    fsSet_('avisosAxia/' + avId, { alertadoEm: new Date() }, true);
    var alvo = av.alvo === 'empresas' ? (av.empresas || []) : null, n = 0;
    fsQuery_('', { from: [{ collectionId: 'usuarios' }] }).forEach(function (p) {
      if (p.ativo !== true || p._id === u.email || p.papel === 'admin') return;
      if (alvo && alvo.indexOf(p.empresaId) === -1) return;
      n += enviarPush_(p._id, p, 'Aviso da Axia: ' + String(av.titulo || '').slice(0, 80), String(av.texto || '').slice(0, 140), '/portal/#avisos?id=' + avId, 'av-' + avId);
    });
    return { ok: true, alertas: n };
  }

  var id = String(b.suporteId || '').replace(/[^a-z0-9_-]/gi, '');
  var c = id && fsGet_('suporte/' + id);
  if (!c) return { ok: false, erro: 'Chamado não encontrado.' };
  var admin = u.papel === 'admin';
  if (!admin && u.empresaId !== c.empresaId) return { ok: false, erro: 'Sem acesso a este chamado.' };
  var evento = String(b.evento || '');
  if (['novo', 'mensagem', 'status'].indexOf(evento) === -1) return { ok: false, erro: 'Evento inválido.' };
  var titulo = evento === 'novo' ? 'Novo chamado de suporte' : evento === 'status' ? 'Situação: ' + (SUP_STATUS[c.status] || c.status) : 'Nova mensagem';
  var linkPortal = MAIL.portal + '#suporte?id=' + encodeURIComponent(id);
  var corpo = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(c.empresaNome || c.empresaId) + ' · Suporte Axia #' + esc_(c.numero) + ' · ' + esc_(c.sistemaNome || 'Geral') + '</p>'
    + '<h2 style="font-size:18px;margin:4px 0 4px">' + esc_(c.titulo) + '</h2><p style="margin:0 0 12px;font-weight:bold">' + esc_(titulo) + '</p>'
    + (b.trecho ? '<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #2BC4C4;background:#F2F7F9;white-space:pre-wrap">' + esc_(String(b.trecho).slice(0, 600)) + '</blockquote>' : '')
    + '<p style="margin:0 0 20px"><a href="' + linkPortal + '" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir o chamado</a></p></div>';
  var assunto = '[Suporte Axia #' + c.numero + '] ' + titulo + ': ' + String(c.titulo || '').slice(0, 80);
  if (admin && evento !== 'novo') {
    var solic = c.solicitante && c.solicitante.email;
    var perfil = solic && fsGet_('usuarios/' + solic);
    if (!perfil || perfil.ativo !== true) return { ok: true, enviados: 0 };
    enviarPush_(solic, perfil, 'Suporte Axia #' + c.numero + ': ' + titulo, String(c.titulo || '').slice(0, 120), '/portal/#suporte?id=' + id, 'sup-' + id);
    if (perfil.avisosEmail !== false) { try { MailApp.sendEmail({ to: solic, subject: assunto, htmlBody: corpo, name: 'Axia Suporte PME', noReply: true }); } catch (e) {} }
    return { ok: true, enviados: 1 };
  }
  if (evento === 'mensagem') { var k = 'supm:' + id; if (cache.get(k)) return { ok: true, enviados: 0 }; cache.put(k, '1', MAIL.mensagemMinutos * 60); }
  try { MailApp.sendEmail({ to: MAIL.conta, replyTo: u.email, subject: assunto, htmlBody: corpo, name: 'Portal Axia' }); } catch (e) {}
  avisarAdmins_('Suporte #' + c.numero + ': ' + titulo, (c.empresaNome || '') + ' · ' + String(c.titulo || '').slice(0, 100), '/portal/#suporte?id=' + id, 'sup-' + id);
  return { ok: true, enviados: 1 };
}

/* ===== aes-js 3.1.2 (Richard Moore, licença MIT) — usada pelas senhas do APIS. Não editar. ===== */
/*! MIT License. Copyright 2015-2018 Richard Moore <me@ricmoo.com>. See LICENSE.txt. */
(function(root) {
    "use strict";

    function checkInt(value) {
        return (parseInt(value) === value);
    }

    function checkInts(arrayish) {
        if (!checkInt(arrayish.length)) { return false; }

        for (var i = 0; i < arrayish.length; i++) {
            if (!checkInt(arrayish[i]) || arrayish[i] < 0 || arrayish[i] > 255) {
                return false;
            }
        }

        return true;
    }

    function coerceArray(arg, copy) {

        // ArrayBuffer view
        if (arg.buffer && arg.name === 'Uint8Array') {

            if (copy) {
                if (arg.slice) {
                    arg = arg.slice();
                } else {
                    arg = Array.prototype.slice.call(arg);
                }
            }

            return arg;
        }

        // It's an array; check it is a valid representation of a byte
        if (Array.isArray(arg)) {
            if (!checkInts(arg)) {
                throw new Error('Array contains invalid value: ' + arg);
            }

            return new Uint8Array(arg);
        }

        // Something else, but behaves like an array (maybe a Buffer? Arguments?)
        if (checkInt(arg.length) && checkInts(arg)) {
            return new Uint8Array(arg);
        }

        throw new Error('unsupported array-like object');
    }

    function createArray(length) {
        return new Uint8Array(length);
    }

    function copyArray(sourceArray, targetArray, targetStart, sourceStart, sourceEnd) {
        if (sourceStart != null || sourceEnd != null) {
            if (sourceArray.slice) {
                sourceArray = sourceArray.slice(sourceStart, sourceEnd);
            } else {
                sourceArray = Array.prototype.slice.call(sourceArray, sourceStart, sourceEnd);
            }
        }
        targetArray.set(sourceArray, targetStart);
    }



    var convertUtf8 = (function() {
        function toBytes(text) {
            var result = [], i = 0;
            text = encodeURI(text);
            while (i < text.length) {
                var c = text.charCodeAt(i++);

                // if it is a % sign, encode the following 2 bytes as a hex value
                if (c === 37) {
                    result.push(parseInt(text.substr(i, 2), 16))
                    i += 2;

                // otherwise, just the actual byte
                } else {
                    result.push(c)
                }
            }

            return coerceArray(result);
        }

        function fromBytes(bytes) {
            var result = [], i = 0;

            while (i < bytes.length) {
                var c = bytes[i];

                if (c < 128) {
                    result.push(String.fromCharCode(c));
                    i++;
                } else if (c > 191 && c < 224) {
                    result.push(String.fromCharCode(((c & 0x1f) << 6) | (bytes[i + 1] & 0x3f)));
                    i += 2;
                } else {
                    result.push(String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)));
                    i += 3;
                }
            }

            return result.join('');
        }

        return {
            toBytes: toBytes,
            fromBytes: fromBytes,
        }
    })();

    var convertHex = (function() {
        function toBytes(text) {
            var result = [];
            for (var i = 0; i < text.length; i += 2) {
                result.push(parseInt(text.substr(i, 2), 16));
            }

            return result;
        }

        // http://ixti.net/development/javascript/2011/11/11/base64-encodedecode-of-utf8-in-browser-with-js.html
        var Hex = '0123456789abcdef';

        function fromBytes(bytes) {
                var result = [];
                for (var i = 0; i < bytes.length; i++) {
                    var v = bytes[i];
                    result.push(Hex[(v & 0xf0) >> 4] + Hex[v & 0x0f]);
                }
                return result.join('');
        }

        return {
            toBytes: toBytes,
            fromBytes: fromBytes,
        }
    })();


    // Number of rounds by keysize
    var numberOfRounds = {16: 10, 24: 12, 32: 14}

    // Round constant words
    var rcon = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36, 0x6c, 0xd8, 0xab, 0x4d, 0x9a, 0x2f, 0x5e, 0xbc, 0x63, 0xc6, 0x97, 0x35, 0x6a, 0xd4, 0xb3, 0x7d, 0xfa, 0xef, 0xc5, 0x91];

    // S-box and Inverse S-box (S is for Substitution)
    var S = [0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76, 0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0, 0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15, 0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75, 0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84, 0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf, 0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8, 0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2, 0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73, 0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb, 0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79, 0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08, 0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a, 0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e, 0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf, 0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16];
    var Si =[0x52, 0x09, 0x6a, 0xd5, 0x30, 0x36, 0xa5, 0x38, 0xbf, 0x40, 0xa3, 0x9e, 0x81, 0xf3, 0xd7, 0xfb, 0x7c, 0xe3, 0x39, 0x82, 0x9b, 0x2f, 0xff, 0x87, 0x34, 0x8e, 0x43, 0x44, 0xc4, 0xde, 0xe9, 0xcb, 0x54, 0x7b, 0x94, 0x32, 0xa6, 0xc2, 0x23, 0x3d, 0xee, 0x4c, 0x95, 0x0b, 0x42, 0xfa, 0xc3, 0x4e, 0x08, 0x2e, 0xa1, 0x66, 0x28, 0xd9, 0x24, 0xb2, 0x76, 0x5b, 0xa2, 0x49, 0x6d, 0x8b, 0xd1, 0x25, 0x72, 0xf8, 0xf6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xd4, 0xa4, 0x5c, 0xcc, 0x5d, 0x65, 0xb6, 0x92, 0x6c, 0x70, 0x48, 0x50, 0xfd, 0xed, 0xb9, 0xda, 0x5e, 0x15, 0x46, 0x57, 0xa7, 0x8d, 0x9d, 0x84, 0x90, 0xd8, 0xab, 0x00, 0x8c, 0xbc, 0xd3, 0x0a, 0xf7, 0xe4, 0x58, 0x05, 0xb8, 0xb3, 0x45, 0x06, 0xd0, 0x2c, 0x1e, 0x8f, 0xca, 0x3f, 0x0f, 0x02, 0xc1, 0xaf, 0xbd, 0x03, 0x01, 0x13, 0x8a, 0x6b, 0x3a, 0x91, 0x11, 0x41, 0x4f, 0x67, 0xdc, 0xea, 0x97, 0xf2, 0xcf, 0xce, 0xf0, 0xb4, 0xe6, 0x73, 0x96, 0xac, 0x74, 0x22, 0xe7, 0xad, 0x35, 0x85, 0xe2, 0xf9, 0x37, 0xe8, 0x1c, 0x75, 0xdf, 0x6e, 0x47, 0xf1, 0x1a, 0x71, 0x1d, 0x29, 0xc5, 0x89, 0x6f, 0xb7, 0x62, 0x0e, 0xaa, 0x18, 0xbe, 0x1b, 0xfc, 0x56, 0x3e, 0x4b, 0xc6, 0xd2, 0x79, 0x20, 0x9a, 0xdb, 0xc0, 0xfe, 0x78, 0xcd, 0x5a, 0xf4, 0x1f, 0xdd, 0xa8, 0x33, 0x88, 0x07, 0xc7, 0x31, 0xb1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xec, 0x5f, 0x60, 0x51, 0x7f, 0xa9, 0x19, 0xb5, 0x4a, 0x0d, 0x2d, 0xe5, 0x7a, 0x9f, 0x93, 0xc9, 0x9c, 0xef, 0xa0, 0xe0, 0x3b, 0x4d, 0xae, 0x2a, 0xf5, 0xb0, 0xc8, 0xeb, 0xbb, 0x3c, 0x83, 0x53, 0x99, 0x61, 0x17, 0x2b, 0x04, 0x7e, 0xba, 0x77, 0xd6, 0x26, 0xe1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0c, 0x7d];

    // Transformations for encryption
    var T1 = [0xc66363a5, 0xf87c7c84, 0xee777799, 0xf67b7b8d, 0xfff2f20d, 0xd66b6bbd, 0xde6f6fb1, 0x91c5c554, 0x60303050, 0x02010103, 0xce6767a9, 0x562b2b7d, 0xe7fefe19, 0xb5d7d762, 0x4dababe6, 0xec76769a, 0x8fcaca45, 0x1f82829d, 0x89c9c940, 0xfa7d7d87, 0xeffafa15, 0xb25959eb, 0x8e4747c9, 0xfbf0f00b, 0x41adadec, 0xb3d4d467, 0x5fa2a2fd, 0x45afafea, 0x239c9cbf, 0x53a4a4f7, 0xe4727296, 0x9bc0c05b, 0x75b7b7c2, 0xe1fdfd1c, 0x3d9393ae, 0x4c26266a, 0x6c36365a, 0x7e3f3f41, 0xf5f7f702, 0x83cccc4f, 0x6834345c, 0x51a5a5f4, 0xd1e5e534, 0xf9f1f108, 0xe2717193, 0xabd8d873, 0x62313153, 0x2a15153f, 0x0804040c, 0x95c7c752, 0x46232365, 0x9dc3c35e, 0x30181828, 0x379696a1, 0x0a05050f, 0x2f9a9ab5, 0x0e070709, 0x24121236, 0x1b80809b, 0xdfe2e23d, 0xcdebeb26, 0x4e272769, 0x7fb2b2cd, 0xea75759f, 0x1209091b, 0x1d83839e, 0x582c2c74, 0x341a1a2e, 0x361b1b2d, 0xdc6e6eb2, 0xb45a5aee, 0x5ba0a0fb, 0xa45252f6, 0x763b3b4d, 0xb7d6d661, 0x7db3b3ce, 0x5229297b, 0xdde3e33e, 0x5e2f2f71, 0x13848497, 0xa65353f5, 0xb9d1d168, 0x00000000, 0xc1eded2c, 0x40202060, 0xe3fcfc1f, 0x79b1b1c8, 0xb65b5bed, 0xd46a6abe, 0x8dcbcb46, 0x67bebed9, 0x7239394b, 0x944a4ade, 0x984c4cd4, 0xb05858e8, 0x85cfcf4a, 0xbbd0d06b, 0xc5efef2a, 0x4faaaae5, 0xedfbfb16, 0x864343c5, 0x9a4d4dd7, 0x66333355, 0x11858594, 0x8a4545cf, 0xe9f9f910, 0x04020206, 0xfe7f7f81, 0xa05050f0, 0x783c3c44, 0x259f9fba, 0x4ba8a8e3, 0xa25151f3, 0x5da3a3fe, 0x804040c0, 0x058f8f8a, 0x3f9292ad, 0x219d9dbc, 0x70383848, 0xf1f5f504, 0x63bcbcdf, 0x77b6b6c1, 0xafdada75, 0x42212163, 0x20101030, 0xe5ffff1a, 0xfdf3f30e, 0xbfd2d26d, 0x81cdcd4c, 0x180c0c14, 0x26131335, 0xc3ecec2f, 0xbe5f5fe1, 0x359797a2, 0x884444cc, 0x2e171739, 0x93c4c457, 0x55a7a7f2, 0xfc7e7e82, 0x7a3d3d47, 0xc86464ac, 0xba5d5de7, 0x3219192b, 0xe6737395, 0xc06060a0, 0x19818198, 0x9e4f4fd1, 0xa3dcdc7f, 0x44222266, 0x542a2a7e, 0x3b9090ab, 0x0b888883, 0x8c4646ca, 0xc7eeee29, 0x6bb8b8d3, 0x2814143c, 0xa7dede79, 0xbc5e5ee2, 0x160b0b1d, 0xaddbdb76, 0xdbe0e03b, 0x64323256, 0x743a3a4e, 0x140a0a1e, 0x924949db, 0x0c06060a, 0x4824246c, 0xb85c5ce4, 0x9fc2c25d, 0xbdd3d36e, 0x43acacef, 0xc46262a6, 0x399191a8, 0x319595a4, 0xd3e4e437, 0xf279798b, 0xd5e7e732, 0x8bc8c843, 0x6e373759, 0xda6d6db7, 0x018d8d8c, 0xb1d5d564, 0x9c4e4ed2, 0x49a9a9e0, 0xd86c6cb4, 0xac5656fa, 0xf3f4f407, 0xcfeaea25, 0xca6565af, 0xf47a7a8e, 0x47aeaee9, 0x10080818, 0x6fbabad5, 0xf0787888, 0x4a25256f, 0x5c2e2e72, 0x381c1c24, 0x57a6a6f1, 0x73b4b4c7, 0x97c6c651, 0xcbe8e823, 0xa1dddd7c, 0xe874749c, 0x3e1f1f21, 0x964b4bdd, 0x61bdbddc, 0x0d8b8b86, 0x0f8a8a85, 0xe0707090, 0x7c3e3e42, 0x71b5b5c4, 0xcc6666aa, 0x904848d8, 0x06030305, 0xf7f6f601, 0x1c0e0e12, 0xc26161a3, 0x6a35355f, 0xae5757f9, 0x69b9b9d0, 0x17868691, 0x99c1c158, 0x3a1d1d27, 0x279e9eb9, 0xd9e1e138, 0xebf8f813, 0x2b9898b3, 0x22111133, 0xd26969bb, 0xa9d9d970, 0x078e8e89, 0x339494a7, 0x2d9b9bb6, 0x3c1e1e22, 0x15878792, 0xc9e9e920, 0x87cece49, 0xaa5555ff, 0x50282878, 0xa5dfdf7a, 0x038c8c8f, 0x59a1a1f8, 0x09898980, 0x1a0d0d17, 0x65bfbfda, 0xd7e6e631, 0x844242c6, 0xd06868b8, 0x824141c3, 0x299999b0, 0x5a2d2d77, 0x1e0f0f11, 0x7bb0b0cb, 0xa85454fc, 0x6dbbbbd6, 0x2c16163a];
    var T2 = [0xa5c66363, 0x84f87c7c, 0x99ee7777, 0x8df67b7b, 0x0dfff2f2, 0xbdd66b6b, 0xb1de6f6f, 0x5491c5c5, 0x50603030, 0x03020101, 0xa9ce6767, 0x7d562b2b, 0x19e7fefe, 0x62b5d7d7, 0xe64dabab, 0x9aec7676, 0x458fcaca, 0x9d1f8282, 0x4089c9c9, 0x87fa7d7d, 0x15effafa, 0xebb25959, 0xc98e4747, 0x0bfbf0f0, 0xec41adad, 0x67b3d4d4, 0xfd5fa2a2, 0xea45afaf, 0xbf239c9c, 0xf753a4a4, 0x96e47272, 0x5b9bc0c0, 0xc275b7b7, 0x1ce1fdfd, 0xae3d9393, 0x6a4c2626, 0x5a6c3636, 0x417e3f3f, 0x02f5f7f7, 0x4f83cccc, 0x5c683434, 0xf451a5a5, 0x34d1e5e5, 0x08f9f1f1, 0x93e27171, 0x73abd8d8, 0x53623131, 0x3f2a1515, 0x0c080404, 0x5295c7c7, 0x65462323, 0x5e9dc3c3, 0x28301818, 0xa1379696, 0x0f0a0505, 0xb52f9a9a, 0x090e0707, 0x36241212, 0x9b1b8080, 0x3ddfe2e2, 0x26cdebeb, 0x694e2727, 0xcd7fb2b2, 0x9fea7575, 0x1b120909, 0x9e1d8383, 0x74582c2c, 0x2e341a1a, 0x2d361b1b, 0xb2dc6e6e, 0xeeb45a5a, 0xfb5ba0a0, 0xf6a45252, 0x4d763b3b, 0x61b7d6d6, 0xce7db3b3, 0x7b522929, 0x3edde3e3, 0x715e2f2f, 0x97138484, 0xf5a65353, 0x68b9d1d1, 0x00000000, 0x2cc1eded, 0x60402020, 0x1fe3fcfc, 0xc879b1b1, 0xedb65b5b, 0xbed46a6a, 0x468dcbcb, 0xd967bebe, 0x4b723939, 0xde944a4a, 0xd4984c4c, 0xe8b05858, 0x4a85cfcf, 0x6bbbd0d0, 0x2ac5efef, 0xe54faaaa, 0x16edfbfb, 0xc5864343, 0xd79a4d4d, 0x55663333, 0x94118585, 0xcf8a4545, 0x10e9f9f9, 0x06040202, 0x81fe7f7f, 0xf0a05050, 0x44783c3c, 0xba259f9f, 0xe34ba8a8, 0xf3a25151, 0xfe5da3a3, 0xc0804040, 0x8a058f8f, 0xad3f9292, 0xbc219d9d, 0x48703838, 0x04f1f5f5, 0xdf63bcbc, 0xc177b6b6, 0x75afdada, 0x63422121, 0x30201010, 0x1ae5ffff, 0x0efdf3f3, 0x6dbfd2d2, 0x4c81cdcd, 0x14180c0c, 0x35261313, 0x2fc3ecec, 0xe1be5f5f, 0xa2359797, 0xcc884444, 0x392e1717, 0x5793c4c4, 0xf255a7a7, 0x82fc7e7e, 0x477a3d3d, 0xacc86464, 0xe7ba5d5d, 0x2b321919, 0x95e67373, 0xa0c06060, 0x98198181, 0xd19e4f4f, 0x7fa3dcdc, 0x66442222, 0x7e542a2a, 0xab3b9090, 0x830b8888, 0xca8c4646, 0x29c7eeee, 0xd36bb8b8, 0x3c281414, 0x79a7dede, 0xe2bc5e5e, 0x1d160b0b, 0x76addbdb, 0x3bdbe0e0, 0x56643232, 0x4e743a3a, 0x1e140a0a, 0xdb924949, 0x0a0c0606, 0x6c482424, 0xe4b85c5c, 0x5d9fc2c2, 0x6ebdd3d3, 0xef43acac, 0xa6c46262, 0xa8399191, 0xa4319595, 0x37d3e4e4, 0x8bf27979, 0x32d5e7e7, 0x438bc8c8, 0x596e3737, 0xb7da6d6d, 0x8c018d8d, 0x64b1d5d5, 0xd29c4e4e, 0xe049a9a9, 0xb4d86c6c, 0xfaac5656, 0x07f3f4f4, 0x25cfeaea, 0xafca6565, 0x8ef47a7a, 0xe947aeae, 0x18100808, 0xd56fbaba, 0x88f07878, 0x6f4a2525, 0x725c2e2e, 0x24381c1c, 0xf157a6a6, 0xc773b4b4, 0x5197c6c6, 0x23cbe8e8, 0x7ca1dddd, 0x9ce87474, 0x213e1f1f, 0xdd964b4b, 0xdc61bdbd, 0x860d8b8b, 0x850f8a8a, 0x90e07070, 0x427c3e3e, 0xc471b5b5, 0xaacc6666, 0xd8904848, 0x05060303, 0x01f7f6f6, 0x121c0e0e, 0xa3c26161, 0x5f6a3535, 0xf9ae5757, 0xd069b9b9, 0x91178686, 0x5899c1c1, 0x273a1d1d, 0xb9279e9e, 0x38d9e1e1, 0x13ebf8f8, 0xb32b9898, 0x33221111, 0xbbd26969, 0x70a9d9d9, 0x89078e8e, 0xa7339494, 0xb62d9b9b, 0x223c1e1e, 0x92158787, 0x20c9e9e9, 0x4987cece, 0xffaa5555, 0x78502828, 0x7aa5dfdf, 0x8f038c8c, 0xf859a1a1, 0x80098989, 0x171a0d0d, 0xda65bfbf, 0x31d7e6e6, 0xc6844242, 0xb8d06868, 0xc3824141, 0xb0299999, 0x775a2d2d, 0x111e0f0f, 0xcb7bb0b0, 0xfca85454, 0xd66dbbbb, 0x3a2c1616];
    var T3 = [0x63a5c663, 0x7c84f87c, 0x7799ee77, 0x7b8df67b, 0xf20dfff2, 0x6bbdd66b, 0x6fb1de6f, 0xc55491c5, 0x30506030, 0x01030201, 0x67a9ce67, 0x2b7d562b, 0xfe19e7fe, 0xd762b5d7, 0xabe64dab, 0x769aec76, 0xca458fca, 0x829d1f82, 0xc94089c9, 0x7d87fa7d, 0xfa15effa, 0x59ebb259, 0x47c98e47, 0xf00bfbf0, 0xadec41ad, 0xd467b3d4, 0xa2fd5fa2, 0xafea45af, 0x9cbf239c, 0xa4f753a4, 0x7296e472, 0xc05b9bc0, 0xb7c275b7, 0xfd1ce1fd, 0x93ae3d93, 0x266a4c26, 0x365a6c36, 0x3f417e3f, 0xf702f5f7, 0xcc4f83cc, 0x345c6834, 0xa5f451a5, 0xe534d1e5, 0xf108f9f1, 0x7193e271, 0xd873abd8, 0x31536231, 0x153f2a15, 0x040c0804, 0xc75295c7, 0x23654623, 0xc35e9dc3, 0x18283018, 0x96a13796, 0x050f0a05, 0x9ab52f9a, 0x07090e07, 0x12362412, 0x809b1b80, 0xe23ddfe2, 0xeb26cdeb, 0x27694e27, 0xb2cd7fb2, 0x759fea75, 0x091b1209, 0x839e1d83, 0x2c74582c, 0x1a2e341a, 0x1b2d361b, 0x6eb2dc6e, 0x5aeeb45a, 0xa0fb5ba0, 0x52f6a452, 0x3b4d763b, 0xd661b7d6, 0xb3ce7db3, 0x297b5229, 0xe33edde3, 0x2f715e2f, 0x84971384, 0x53f5a653, 0xd168b9d1, 0x00000000, 0xed2cc1ed, 0x20604020, 0xfc1fe3fc, 0xb1c879b1, 0x5bedb65b, 0x6abed46a, 0xcb468dcb, 0xbed967be, 0x394b7239, 0x4ade944a, 0x4cd4984c, 0x58e8b058, 0xcf4a85cf, 0xd06bbbd0, 0xef2ac5ef, 0xaae54faa, 0xfb16edfb, 0x43c58643, 0x4dd79a4d, 0x33556633, 0x85941185, 0x45cf8a45, 0xf910e9f9, 0x02060402, 0x7f81fe7f, 0x50f0a050, 0x3c44783c, 0x9fba259f, 0xa8e34ba8, 0x51f3a251, 0xa3fe5da3, 0x40c08040, 0x8f8a058f, 0x92ad3f92, 0x9dbc219d, 0x38487038, 0xf504f1f5, 0xbcdf63bc, 0xb6c177b6, 0xda75afda, 0x21634221, 0x10302010, 0xff1ae5ff, 0xf30efdf3, 0xd26dbfd2, 0xcd4c81cd, 0x0c14180c, 0x13352613, 0xec2fc3ec, 0x5fe1be5f, 0x97a23597, 0x44cc8844, 0x17392e17, 0xc45793c4, 0xa7f255a7, 0x7e82fc7e, 0x3d477a3d, 0x64acc864, 0x5de7ba5d, 0x192b3219, 0x7395e673, 0x60a0c060, 0x81981981, 0x4fd19e4f, 0xdc7fa3dc, 0x22664422, 0x2a7e542a, 0x90ab3b90, 0x88830b88, 0x46ca8c46, 0xee29c7ee, 0xb8d36bb8, 0x143c2814, 0xde79a7de, 0x5ee2bc5e, 0x0b1d160b, 0xdb76addb, 0xe03bdbe0, 0x32566432, 0x3a4e743a, 0x0a1e140a, 0x49db9249, 0x060a0c06, 0x246c4824, 0x5ce4b85c, 0xc25d9fc2, 0xd36ebdd3, 0xacef43ac, 0x62a6c462, 0x91a83991, 0x95a43195, 0xe437d3e4, 0x798bf279, 0xe732d5e7, 0xc8438bc8, 0x37596e37, 0x6db7da6d, 0x8d8c018d, 0xd564b1d5, 0x4ed29c4e, 0xa9e049a9, 0x6cb4d86c, 0x56faac56, 0xf407f3f4, 0xea25cfea, 0x65afca65, 0x7a8ef47a, 0xaee947ae, 0x08181008, 0xbad56fba, 0x7888f078, 0x256f4a25, 0x2e725c2e, 0x1c24381c, 0xa6f157a6, 0xb4c773b4, 0xc65197c6, 0xe823cbe8, 0xdd7ca1dd, 0x749ce874, 0x1f213e1f, 0x4bdd964b, 0xbddc61bd, 0x8b860d8b, 0x8a850f8a, 0x7090e070, 0x3e427c3e, 0xb5c471b5, 0x66aacc66, 0x48d89048, 0x03050603, 0xf601f7f6, 0x0e121c0e, 0x61a3c261, 0x355f6a35, 0x57f9ae57, 0xb9d069b9, 0x86911786, 0xc15899c1, 0x1d273a1d, 0x9eb9279e, 0xe138d9e1, 0xf813ebf8, 0x98b32b98, 0x11332211, 0x69bbd269, 0xd970a9d9, 0x8e89078e, 0x94a73394, 0x9bb62d9b, 0x1e223c1e, 0x87921587, 0xe920c9e9, 0xce4987ce, 0x55ffaa55, 0x28785028, 0xdf7aa5df, 0x8c8f038c, 0xa1f859a1, 0x89800989, 0x0d171a0d, 0xbfda65bf, 0xe631d7e6, 0x42c68442, 0x68b8d068, 0x41c38241, 0x99b02999, 0x2d775a2d, 0x0f111e0f, 0xb0cb7bb0, 0x54fca854, 0xbbd66dbb, 0x163a2c16];
    var T4 = [0x6363a5c6, 0x7c7c84f8, 0x777799ee, 0x7b7b8df6, 0xf2f20dff, 0x6b6bbdd6, 0x6f6fb1de, 0xc5c55491, 0x30305060, 0x01010302, 0x6767a9ce, 0x2b2b7d56, 0xfefe19e7, 0xd7d762b5, 0xababe64d, 0x76769aec, 0xcaca458f, 0x82829d1f, 0xc9c94089, 0x7d7d87fa, 0xfafa15ef, 0x5959ebb2, 0x4747c98e, 0xf0f00bfb, 0xadadec41, 0xd4d467b3, 0xa2a2fd5f, 0xafafea45, 0x9c9cbf23, 0xa4a4f753, 0x727296e4, 0xc0c05b9b, 0xb7b7c275, 0xfdfd1ce1, 0x9393ae3d, 0x26266a4c, 0x36365a6c, 0x3f3f417e, 0xf7f702f5, 0xcccc4f83, 0x34345c68, 0xa5a5f451, 0xe5e534d1, 0xf1f108f9, 0x717193e2, 0xd8d873ab, 0x31315362, 0x15153f2a, 0x04040c08, 0xc7c75295, 0x23236546, 0xc3c35e9d, 0x18182830, 0x9696a137, 0x05050f0a, 0x9a9ab52f, 0x0707090e, 0x12123624, 0x80809b1b, 0xe2e23ddf, 0xebeb26cd, 0x2727694e, 0xb2b2cd7f, 0x75759fea, 0x09091b12, 0x83839e1d, 0x2c2c7458, 0x1a1a2e34, 0x1b1b2d36, 0x6e6eb2dc, 0x5a5aeeb4, 0xa0a0fb5b, 0x5252f6a4, 0x3b3b4d76, 0xd6d661b7, 0xb3b3ce7d, 0x29297b52, 0xe3e33edd, 0x2f2f715e, 0x84849713, 0x5353f5a6, 0xd1d168b9, 0x00000000, 0xeded2cc1, 0x20206040, 0xfcfc1fe3, 0xb1b1c879, 0x5b5bedb6, 0x6a6abed4, 0xcbcb468d, 0xbebed967, 0x39394b72, 0x4a4ade94, 0x4c4cd498, 0x5858e8b0, 0xcfcf4a85, 0xd0d06bbb, 0xefef2ac5, 0xaaaae54f, 0xfbfb16ed, 0x4343c586, 0x4d4dd79a, 0x33335566, 0x85859411, 0x4545cf8a, 0xf9f910e9, 0x02020604, 0x7f7f81fe, 0x5050f0a0, 0x3c3c4478, 0x9f9fba25, 0xa8a8e34b, 0x5151f3a2, 0xa3a3fe5d, 0x4040c080, 0x8f8f8a05, 0x9292ad3f, 0x9d9dbc21, 0x38384870, 0xf5f504f1, 0xbcbcdf63, 0xb6b6c177, 0xdada75af, 0x21216342, 0x10103020, 0xffff1ae5, 0xf3f30efd, 0xd2d26dbf, 0xcdcd4c81, 0x0c0c1418, 0x13133526, 0xecec2fc3, 0x5f5fe1be, 0x9797a235, 0x4444cc88, 0x1717392e, 0xc4c45793, 0xa7a7f255, 0x7e7e82fc, 0x3d3d477a, 0x6464acc8, 0x5d5de7ba, 0x19192b32, 0x737395e6, 0x6060a0c0, 0x81819819, 0x4f4fd19e, 0xdcdc7fa3, 0x22226644, 0x2a2a7e54, 0x9090ab3b, 0x8888830b, 0x4646ca8c, 0xeeee29c7, 0xb8b8d36b, 0x14143c28, 0xdede79a7, 0x5e5ee2bc, 0x0b0b1d16, 0xdbdb76ad, 0xe0e03bdb, 0x32325664, 0x3a3a4e74, 0x0a0a1e14, 0x4949db92, 0x06060a0c, 0x24246c48, 0x5c5ce4b8, 0xc2c25d9f, 0xd3d36ebd, 0xacacef43, 0x6262a6c4, 0x9191a839, 0x9595a431, 0xe4e437d3, 0x79798bf2, 0xe7e732d5, 0xc8c8438b, 0x3737596e, 0x6d6db7da, 0x8d8d8c01, 0xd5d564b1, 0x4e4ed29c, 0xa9a9e049, 0x6c6cb4d8, 0x5656faac, 0xf4f407f3, 0xeaea25cf, 0x6565afca, 0x7a7a8ef4, 0xaeaee947, 0x08081810, 0xbabad56f, 0x787888f0, 0x25256f4a, 0x2e2e725c, 0x1c1c2438, 0xa6a6f157, 0xb4b4c773, 0xc6c65197, 0xe8e823cb, 0xdddd7ca1, 0x74749ce8, 0x1f1f213e, 0x4b4bdd96, 0xbdbddc61, 0x8b8b860d, 0x8a8a850f, 0x707090e0, 0x3e3e427c, 0xb5b5c471, 0x6666aacc, 0x4848d890, 0x03030506, 0xf6f601f7, 0x0e0e121c, 0x6161a3c2, 0x35355f6a, 0x5757f9ae, 0xb9b9d069, 0x86869117, 0xc1c15899, 0x1d1d273a, 0x9e9eb927, 0xe1e138d9, 0xf8f813eb, 0x9898b32b, 0x11113322, 0x6969bbd2, 0xd9d970a9, 0x8e8e8907, 0x9494a733, 0x9b9bb62d, 0x1e1e223c, 0x87879215, 0xe9e920c9, 0xcece4987, 0x5555ffaa, 0x28287850, 0xdfdf7aa5, 0x8c8c8f03, 0xa1a1f859, 0x89898009, 0x0d0d171a, 0xbfbfda65, 0xe6e631d7, 0x4242c684, 0x6868b8d0, 0x4141c382, 0x9999b029, 0x2d2d775a, 0x0f0f111e, 0xb0b0cb7b, 0x5454fca8, 0xbbbbd66d, 0x16163a2c];

    // Transformations for decryption
    var T5 = [0x51f4a750, 0x7e416553, 0x1a17a4c3, 0x3a275e96, 0x3bab6bcb, 0x1f9d45f1, 0xacfa58ab, 0x4be30393, 0x2030fa55, 0xad766df6, 0x88cc7691, 0xf5024c25, 0x4fe5d7fc, 0xc52acbd7, 0x26354480, 0xb562a38f, 0xdeb15a49, 0x25ba1b67, 0x45ea0e98, 0x5dfec0e1, 0xc32f7502, 0x814cf012, 0x8d4697a3, 0x6bd3f9c6, 0x038f5fe7, 0x15929c95, 0xbf6d7aeb, 0x955259da, 0xd4be832d, 0x587421d3, 0x49e06929, 0x8ec9c844, 0x75c2896a, 0xf48e7978, 0x99583e6b, 0x27b971dd, 0xbee14fb6, 0xf088ad17, 0xc920ac66, 0x7dce3ab4, 0x63df4a18, 0xe51a3182, 0x97513360, 0x62537f45, 0xb16477e0, 0xbb6bae84, 0xfe81a01c, 0xf9082b94, 0x70486858, 0x8f45fd19, 0x94de6c87, 0x527bf8b7, 0xab73d323, 0x724b02e2, 0xe31f8f57, 0x6655ab2a, 0xb2eb2807, 0x2fb5c203, 0x86c57b9a, 0xd33708a5, 0x302887f2, 0x23bfa5b2, 0x02036aba, 0xed16825c, 0x8acf1c2b, 0xa779b492, 0xf307f2f0, 0x4e69e2a1, 0x65daf4cd, 0x0605bed5, 0xd134621f, 0xc4a6fe8a, 0x342e539d, 0xa2f355a0, 0x058ae132, 0xa4f6eb75, 0x0b83ec39, 0x4060efaa, 0x5e719f06, 0xbd6e1051, 0x3e218af9, 0x96dd063d, 0xdd3e05ae, 0x4de6bd46, 0x91548db5, 0x71c45d05, 0x0406d46f, 0x605015ff, 0x1998fb24, 0xd6bde997, 0x894043cc, 0x67d99e77, 0xb0e842bd, 0x07898b88, 0xe7195b38, 0x79c8eedb, 0xa17c0a47, 0x7c420fe9, 0xf8841ec9, 0x00000000, 0x09808683, 0x322bed48, 0x1e1170ac, 0x6c5a724e, 0xfd0efffb, 0x0f853856, 0x3daed51e, 0x362d3927, 0x0a0fd964, 0x685ca621, 0x9b5b54d1, 0x24362e3a, 0x0c0a67b1, 0x9357e70f, 0xb4ee96d2, 0x1b9b919e, 0x80c0c54f, 0x61dc20a2, 0x5a774b69, 0x1c121a16, 0xe293ba0a, 0xc0a02ae5, 0x3c22e043, 0x121b171d, 0x0e090d0b, 0xf28bc7ad, 0x2db6a8b9, 0x141ea9c8, 0x57f11985, 0xaf75074c, 0xee99ddbb, 0xa37f60fd, 0xf701269f, 0x5c72f5bc, 0x44663bc5, 0x5bfb7e34, 0x8b432976, 0xcb23c6dc, 0xb6edfc68, 0xb8e4f163, 0xd731dcca, 0x42638510, 0x13972240, 0x84c61120, 0x854a247d, 0xd2bb3df8, 0xaef93211, 0xc729a16d, 0x1d9e2f4b, 0xdcb230f3, 0x0d8652ec, 0x77c1e3d0, 0x2bb3166c, 0xa970b999, 0x119448fa, 0x47e96422, 0xa8fc8cc4, 0xa0f03f1a, 0x567d2cd8, 0x223390ef, 0x87494ec7, 0xd938d1c1, 0x8ccaa2fe, 0x98d40b36, 0xa6f581cf, 0xa57ade28, 0xdab78e26, 0x3fadbfa4, 0x2c3a9de4, 0x5078920d, 0x6a5fcc9b, 0x547e4662, 0xf68d13c2, 0x90d8b8e8, 0x2e39f75e, 0x82c3aff5, 0x9f5d80be, 0x69d0937c, 0x6fd52da9, 0xcf2512b3, 0xc8ac993b, 0x10187da7, 0xe89c636e, 0xdb3bbb7b, 0xcd267809, 0x6e5918f4, 0xec9ab701, 0x834f9aa8, 0xe6956e65, 0xaaffe67e, 0x21bccf08, 0xef15e8e6, 0xbae79bd9, 0x4a6f36ce, 0xea9f09d4, 0x29b07cd6, 0x31a4b2af, 0x2a3f2331, 0xc6a59430, 0x35a266c0, 0x744ebc37, 0xfc82caa6, 0xe090d0b0, 0x33a7d815, 0xf104984a, 0x41ecdaf7, 0x7fcd500e, 0x1791f62f, 0x764dd68d, 0x43efb04d, 0xccaa4d54, 0xe49604df, 0x9ed1b5e3, 0x4c6a881b, 0xc12c1fb8, 0x4665517f, 0x9d5eea04, 0x018c355d, 0xfa877473, 0xfb0b412e, 0xb3671d5a, 0x92dbd252, 0xe9105633, 0x6dd64713, 0x9ad7618c, 0x37a10c7a, 0x59f8148e, 0xeb133c89, 0xcea927ee, 0xb761c935, 0xe11ce5ed, 0x7a47b13c, 0x9cd2df59, 0x55f2733f, 0x1814ce79, 0x73c737bf, 0x53f7cdea, 0x5ffdaa5b, 0xdf3d6f14, 0x7844db86, 0xcaaff381, 0xb968c43e, 0x3824342c, 0xc2a3405f, 0x161dc372, 0xbce2250c, 0x283c498b, 0xff0d9541, 0x39a80171, 0x080cb3de, 0xd8b4e49c, 0x6456c190, 0x7bcb8461, 0xd532b670, 0x486c5c74, 0xd0b85742];
    var T6 = [0x5051f4a7, 0x537e4165, 0xc31a17a4, 0x963a275e, 0xcb3bab6b, 0xf11f9d45, 0xabacfa58, 0x934be303, 0x552030fa, 0xf6ad766d, 0x9188cc76, 0x25f5024c, 0xfc4fe5d7, 0xd7c52acb, 0x80263544, 0x8fb562a3, 0x49deb15a, 0x6725ba1b, 0x9845ea0e, 0xe15dfec0, 0x02c32f75, 0x12814cf0, 0xa38d4697, 0xc66bd3f9, 0xe7038f5f, 0x9515929c, 0xebbf6d7a, 0xda955259, 0x2dd4be83, 0xd3587421, 0x2949e069, 0x448ec9c8, 0x6a75c289, 0x78f48e79, 0x6b99583e, 0xdd27b971, 0xb6bee14f, 0x17f088ad, 0x66c920ac, 0xb47dce3a, 0x1863df4a, 0x82e51a31, 0x60975133, 0x4562537f, 0xe0b16477, 0x84bb6bae, 0x1cfe81a0, 0x94f9082b, 0x58704868, 0x198f45fd, 0x8794de6c, 0xb7527bf8, 0x23ab73d3, 0xe2724b02, 0x57e31f8f, 0x2a6655ab, 0x07b2eb28, 0x032fb5c2, 0x9a86c57b, 0xa5d33708, 0xf2302887, 0xb223bfa5, 0xba02036a, 0x5ced1682, 0x2b8acf1c, 0x92a779b4, 0xf0f307f2, 0xa14e69e2, 0xcd65daf4, 0xd50605be, 0x1fd13462, 0x8ac4a6fe, 0x9d342e53, 0xa0a2f355, 0x32058ae1, 0x75a4f6eb, 0x390b83ec, 0xaa4060ef, 0x065e719f, 0x51bd6e10, 0xf93e218a, 0x3d96dd06, 0xaedd3e05, 0x464de6bd, 0xb591548d, 0x0571c45d, 0x6f0406d4, 0xff605015, 0x241998fb, 0x97d6bde9, 0xcc894043, 0x7767d99e, 0xbdb0e842, 0x8807898b, 0x38e7195b, 0xdb79c8ee, 0x47a17c0a, 0xe97c420f, 0xc9f8841e, 0x00000000, 0x83098086, 0x48322bed, 0xac1e1170, 0x4e6c5a72, 0xfbfd0eff, 0x560f8538, 0x1e3daed5, 0x27362d39, 0x640a0fd9, 0x21685ca6, 0xd19b5b54, 0x3a24362e, 0xb10c0a67, 0x0f9357e7, 0xd2b4ee96, 0x9e1b9b91, 0x4f80c0c5, 0xa261dc20, 0x695a774b, 0x161c121a, 0x0ae293ba, 0xe5c0a02a, 0x433c22e0, 0x1d121b17, 0x0b0e090d, 0xadf28bc7, 0xb92db6a8, 0xc8141ea9, 0x8557f119, 0x4caf7507, 0xbbee99dd, 0xfda37f60, 0x9ff70126, 0xbc5c72f5, 0xc544663b, 0x345bfb7e, 0x768b4329, 0xdccb23c6, 0x68b6edfc, 0x63b8e4f1, 0xcad731dc, 0x10426385, 0x40139722, 0x2084c611, 0x7d854a24, 0xf8d2bb3d, 0x11aef932, 0x6dc729a1, 0x4b1d9e2f, 0xf3dcb230, 0xec0d8652, 0xd077c1e3, 0x6c2bb316, 0x99a970b9, 0xfa119448, 0x2247e964, 0xc4a8fc8c, 0x1aa0f03f, 0xd8567d2c, 0xef223390, 0xc787494e, 0xc1d938d1, 0xfe8ccaa2, 0x3698d40b, 0xcfa6f581, 0x28a57ade, 0x26dab78e, 0xa43fadbf, 0xe42c3a9d, 0x0d507892, 0x9b6a5fcc, 0x62547e46, 0xc2f68d13, 0xe890d8b8, 0x5e2e39f7, 0xf582c3af, 0xbe9f5d80, 0x7c69d093, 0xa96fd52d, 0xb3cf2512, 0x3bc8ac99, 0xa710187d, 0x6ee89c63, 0x7bdb3bbb, 0x09cd2678, 0xf46e5918, 0x01ec9ab7, 0xa8834f9a, 0x65e6956e, 0x7eaaffe6, 0x0821bccf, 0xe6ef15e8, 0xd9bae79b, 0xce4a6f36, 0xd4ea9f09, 0xd629b07c, 0xaf31a4b2, 0x312a3f23, 0x30c6a594, 0xc035a266, 0x37744ebc, 0xa6fc82ca, 0xb0e090d0, 0x1533a7d8, 0x4af10498, 0xf741ecda, 0x0e7fcd50, 0x2f1791f6, 0x8d764dd6, 0x4d43efb0, 0x54ccaa4d, 0xdfe49604, 0xe39ed1b5, 0x1b4c6a88, 0xb8c12c1f, 0x7f466551, 0x049d5eea, 0x5d018c35, 0x73fa8774, 0x2efb0b41, 0x5ab3671d, 0x5292dbd2, 0x33e91056, 0x136dd647, 0x8c9ad761, 0x7a37a10c, 0x8e59f814, 0x89eb133c, 0xeecea927, 0x35b761c9, 0xede11ce5, 0x3c7a47b1, 0x599cd2df, 0x3f55f273, 0x791814ce, 0xbf73c737, 0xea53f7cd, 0x5b5ffdaa, 0x14df3d6f, 0x867844db, 0x81caaff3, 0x3eb968c4, 0x2c382434, 0x5fc2a340, 0x72161dc3, 0x0cbce225, 0x8b283c49, 0x41ff0d95, 0x7139a801, 0xde080cb3, 0x9cd8b4e4, 0x906456c1, 0x617bcb84, 0x70d532b6, 0x74486c5c, 0x42d0b857];
    var T7 = [0xa75051f4, 0x65537e41, 0xa4c31a17, 0x5e963a27, 0x6bcb3bab, 0x45f11f9d, 0x58abacfa, 0x03934be3, 0xfa552030, 0x6df6ad76, 0x769188cc, 0x4c25f502, 0xd7fc4fe5, 0xcbd7c52a, 0x44802635, 0xa38fb562, 0x5a49deb1, 0x1b6725ba, 0x0e9845ea, 0xc0e15dfe, 0x7502c32f, 0xf012814c, 0x97a38d46, 0xf9c66bd3, 0x5fe7038f, 0x9c951592, 0x7aebbf6d, 0x59da9552, 0x832dd4be, 0x21d35874, 0x692949e0, 0xc8448ec9, 0x896a75c2, 0x7978f48e, 0x3e6b9958, 0x71dd27b9, 0x4fb6bee1, 0xad17f088, 0xac66c920, 0x3ab47dce, 0x4a1863df, 0x3182e51a, 0x33609751, 0x7f456253, 0x77e0b164, 0xae84bb6b, 0xa01cfe81, 0x2b94f908, 0x68587048, 0xfd198f45, 0x6c8794de, 0xf8b7527b, 0xd323ab73, 0x02e2724b, 0x8f57e31f, 0xab2a6655, 0x2807b2eb, 0xc2032fb5, 0x7b9a86c5, 0x08a5d337, 0x87f23028, 0xa5b223bf, 0x6aba0203, 0x825ced16, 0x1c2b8acf, 0xb492a779, 0xf2f0f307, 0xe2a14e69, 0xf4cd65da, 0xbed50605, 0x621fd134, 0xfe8ac4a6, 0x539d342e, 0x55a0a2f3, 0xe132058a, 0xeb75a4f6, 0xec390b83, 0xefaa4060, 0x9f065e71, 0x1051bd6e, 0x8af93e21, 0x063d96dd, 0x05aedd3e, 0xbd464de6, 0x8db59154, 0x5d0571c4, 0xd46f0406, 0x15ff6050, 0xfb241998, 0xe997d6bd, 0x43cc8940, 0x9e7767d9, 0x42bdb0e8, 0x8b880789, 0x5b38e719, 0xeedb79c8, 0x0a47a17c, 0x0fe97c42, 0x1ec9f884, 0x00000000, 0x86830980, 0xed48322b, 0x70ac1e11, 0x724e6c5a, 0xfffbfd0e, 0x38560f85, 0xd51e3dae, 0x3927362d, 0xd9640a0f, 0xa621685c, 0x54d19b5b, 0x2e3a2436, 0x67b10c0a, 0xe70f9357, 0x96d2b4ee, 0x919e1b9b, 0xc54f80c0, 0x20a261dc, 0x4b695a77, 0x1a161c12, 0xba0ae293, 0x2ae5c0a0, 0xe0433c22, 0x171d121b, 0x0d0b0e09, 0xc7adf28b, 0xa8b92db6, 0xa9c8141e, 0x198557f1, 0x074caf75, 0xddbbee99, 0x60fda37f, 0x269ff701, 0xf5bc5c72, 0x3bc54466, 0x7e345bfb, 0x29768b43, 0xc6dccb23, 0xfc68b6ed, 0xf163b8e4, 0xdccad731, 0x85104263, 0x22401397, 0x112084c6, 0x247d854a, 0x3df8d2bb, 0x3211aef9, 0xa16dc729, 0x2f4b1d9e, 0x30f3dcb2, 0x52ec0d86, 0xe3d077c1, 0x166c2bb3, 0xb999a970, 0x48fa1194, 0x642247e9, 0x8cc4a8fc, 0x3f1aa0f0, 0x2cd8567d, 0x90ef2233, 0x4ec78749, 0xd1c1d938, 0xa2fe8cca, 0x0b3698d4, 0x81cfa6f5, 0xde28a57a, 0x8e26dab7, 0xbfa43fad, 0x9de42c3a, 0x920d5078, 0xcc9b6a5f, 0x4662547e, 0x13c2f68d, 0xb8e890d8, 0xf75e2e39, 0xaff582c3, 0x80be9f5d, 0x937c69d0, 0x2da96fd5, 0x12b3cf25, 0x993bc8ac, 0x7da71018, 0x636ee89c, 0xbb7bdb3b, 0x7809cd26, 0x18f46e59, 0xb701ec9a, 0x9aa8834f, 0x6e65e695, 0xe67eaaff, 0xcf0821bc, 0xe8e6ef15, 0x9bd9bae7, 0x36ce4a6f, 0x09d4ea9f, 0x7cd629b0, 0xb2af31a4, 0x23312a3f, 0x9430c6a5, 0x66c035a2, 0xbc37744e, 0xcaa6fc82, 0xd0b0e090, 0xd81533a7, 0x984af104, 0xdaf741ec, 0x500e7fcd, 0xf62f1791, 0xd68d764d, 0xb04d43ef, 0x4d54ccaa, 0x04dfe496, 0xb5e39ed1, 0x881b4c6a, 0x1fb8c12c, 0x517f4665, 0xea049d5e, 0x355d018c, 0x7473fa87, 0x412efb0b, 0x1d5ab367, 0xd25292db, 0x5633e910, 0x47136dd6, 0x618c9ad7, 0x0c7a37a1, 0x148e59f8, 0x3c89eb13, 0x27eecea9, 0xc935b761, 0xe5ede11c, 0xb13c7a47, 0xdf599cd2, 0x733f55f2, 0xce791814, 0x37bf73c7, 0xcdea53f7, 0xaa5b5ffd, 0x6f14df3d, 0xdb867844, 0xf381caaf, 0xc43eb968, 0x342c3824, 0x405fc2a3, 0xc372161d, 0x250cbce2, 0x498b283c, 0x9541ff0d, 0x017139a8, 0xb3de080c, 0xe49cd8b4, 0xc1906456, 0x84617bcb, 0xb670d532, 0x5c74486c, 0x5742d0b8];
    var T8 = [0xf4a75051, 0x4165537e, 0x17a4c31a, 0x275e963a, 0xab6bcb3b, 0x9d45f11f, 0xfa58abac, 0xe303934b, 0x30fa5520, 0x766df6ad, 0xcc769188, 0x024c25f5, 0xe5d7fc4f, 0x2acbd7c5, 0x35448026, 0x62a38fb5, 0xb15a49de, 0xba1b6725, 0xea0e9845, 0xfec0e15d, 0x2f7502c3, 0x4cf01281, 0x4697a38d, 0xd3f9c66b, 0x8f5fe703, 0x929c9515, 0x6d7aebbf, 0x5259da95, 0xbe832dd4, 0x7421d358, 0xe0692949, 0xc9c8448e, 0xc2896a75, 0x8e7978f4, 0x583e6b99, 0xb971dd27, 0xe14fb6be, 0x88ad17f0, 0x20ac66c9, 0xce3ab47d, 0xdf4a1863, 0x1a3182e5, 0x51336097, 0x537f4562, 0x6477e0b1, 0x6bae84bb, 0x81a01cfe, 0x082b94f9, 0x48685870, 0x45fd198f, 0xde6c8794, 0x7bf8b752, 0x73d323ab, 0x4b02e272, 0x1f8f57e3, 0x55ab2a66, 0xeb2807b2, 0xb5c2032f, 0xc57b9a86, 0x3708a5d3, 0x2887f230, 0xbfa5b223, 0x036aba02, 0x16825ced, 0xcf1c2b8a, 0x79b492a7, 0x07f2f0f3, 0x69e2a14e, 0xdaf4cd65, 0x05bed506, 0x34621fd1, 0xa6fe8ac4, 0x2e539d34, 0xf355a0a2, 0x8ae13205, 0xf6eb75a4, 0x83ec390b, 0x60efaa40, 0x719f065e, 0x6e1051bd, 0x218af93e, 0xdd063d96, 0x3e05aedd, 0xe6bd464d, 0x548db591, 0xc45d0571, 0x06d46f04, 0x5015ff60, 0x98fb2419, 0xbde997d6, 0x4043cc89, 0xd99e7767, 0xe842bdb0, 0x898b8807, 0x195b38e7, 0xc8eedb79, 0x7c0a47a1, 0x420fe97c, 0x841ec9f8, 0x00000000, 0x80868309, 0x2bed4832, 0x1170ac1e, 0x5a724e6c, 0x0efffbfd, 0x8538560f, 0xaed51e3d, 0x2d392736, 0x0fd9640a, 0x5ca62168, 0x5b54d19b, 0x362e3a24, 0x0a67b10c, 0x57e70f93, 0xee96d2b4, 0x9b919e1b, 0xc0c54f80, 0xdc20a261, 0x774b695a, 0x121a161c, 0x93ba0ae2, 0xa02ae5c0, 0x22e0433c, 0x1b171d12, 0x090d0b0e, 0x8bc7adf2, 0xb6a8b92d, 0x1ea9c814, 0xf1198557, 0x75074caf, 0x99ddbbee, 0x7f60fda3, 0x01269ff7, 0x72f5bc5c, 0x663bc544, 0xfb7e345b, 0x4329768b, 0x23c6dccb, 0xedfc68b6, 0xe4f163b8, 0x31dccad7, 0x63851042, 0x97224013, 0xc6112084, 0x4a247d85, 0xbb3df8d2, 0xf93211ae, 0x29a16dc7, 0x9e2f4b1d, 0xb230f3dc, 0x8652ec0d, 0xc1e3d077, 0xb3166c2b, 0x70b999a9, 0x9448fa11, 0xe9642247, 0xfc8cc4a8, 0xf03f1aa0, 0x7d2cd856, 0x3390ef22, 0x494ec787, 0x38d1c1d9, 0xcaa2fe8c, 0xd40b3698, 0xf581cfa6, 0x7ade28a5, 0xb78e26da, 0xadbfa43f, 0x3a9de42c, 0x78920d50, 0x5fcc9b6a, 0x7e466254, 0x8d13c2f6, 0xd8b8e890, 0x39f75e2e, 0xc3aff582, 0x5d80be9f, 0xd0937c69, 0xd52da96f, 0x2512b3cf, 0xac993bc8, 0x187da710, 0x9c636ee8, 0x3bbb7bdb, 0x267809cd, 0x5918f46e, 0x9ab701ec, 0x4f9aa883, 0x956e65e6, 0xffe67eaa, 0xbccf0821, 0x15e8e6ef, 0xe79bd9ba, 0x6f36ce4a, 0x9f09d4ea, 0xb07cd629, 0xa4b2af31, 0x3f23312a, 0xa59430c6, 0xa266c035, 0x4ebc3774, 0x82caa6fc, 0x90d0b0e0, 0xa7d81533, 0x04984af1, 0xecdaf741, 0xcd500e7f, 0x91f62f17, 0x4dd68d76, 0xefb04d43, 0xaa4d54cc, 0x9604dfe4, 0xd1b5e39e, 0x6a881b4c, 0x2c1fb8c1, 0x65517f46, 0x5eea049d, 0x8c355d01, 0x877473fa, 0x0b412efb, 0x671d5ab3, 0xdbd25292, 0x105633e9, 0xd647136d, 0xd7618c9a, 0xa10c7a37, 0xf8148e59, 0x133c89eb, 0xa927eece, 0x61c935b7, 0x1ce5ede1, 0x47b13c7a, 0xd2df599c, 0xf2733f55, 0x14ce7918, 0xc737bf73, 0xf7cdea53, 0xfdaa5b5f, 0x3d6f14df, 0x44db8678, 0xaff381ca, 0x68c43eb9, 0x24342c38, 0xa3405fc2, 0x1dc37216, 0xe2250cbc, 0x3c498b28, 0x0d9541ff, 0xa8017139, 0x0cb3de08, 0xb4e49cd8, 0x56c19064, 0xcb84617b, 0x32b670d5, 0x6c5c7448, 0xb85742d0];

    // Transformations for decryption key expansion
    var U1 = [0x00000000, 0x0e090d0b, 0x1c121a16, 0x121b171d, 0x3824342c, 0x362d3927, 0x24362e3a, 0x2a3f2331, 0x70486858, 0x7e416553, 0x6c5a724e, 0x62537f45, 0x486c5c74, 0x4665517f, 0x547e4662, 0x5a774b69, 0xe090d0b0, 0xee99ddbb, 0xfc82caa6, 0xf28bc7ad, 0xd8b4e49c, 0xd6bde997, 0xc4a6fe8a, 0xcaaff381, 0x90d8b8e8, 0x9ed1b5e3, 0x8ccaa2fe, 0x82c3aff5, 0xa8fc8cc4, 0xa6f581cf, 0xb4ee96d2, 0xbae79bd9, 0xdb3bbb7b, 0xd532b670, 0xc729a16d, 0xc920ac66, 0xe31f8f57, 0xed16825c, 0xff0d9541, 0xf104984a, 0xab73d323, 0xa57ade28, 0xb761c935, 0xb968c43e, 0x9357e70f, 0x9d5eea04, 0x8f45fd19, 0x814cf012, 0x3bab6bcb, 0x35a266c0, 0x27b971dd, 0x29b07cd6, 0x038f5fe7, 0x0d8652ec, 0x1f9d45f1, 0x119448fa, 0x4be30393, 0x45ea0e98, 0x57f11985, 0x59f8148e, 0x73c737bf, 0x7dce3ab4, 0x6fd52da9, 0x61dc20a2, 0xad766df6, 0xa37f60fd, 0xb16477e0, 0xbf6d7aeb, 0x955259da, 0x9b5b54d1, 0x894043cc, 0x87494ec7, 0xdd3e05ae, 0xd33708a5, 0xc12c1fb8, 0xcf2512b3, 0xe51a3182, 0xeb133c89, 0xf9082b94, 0xf701269f, 0x4de6bd46, 0x43efb04d, 0x51f4a750, 0x5ffdaa5b, 0x75c2896a, 0x7bcb8461, 0x69d0937c, 0x67d99e77, 0x3daed51e, 0x33a7d815, 0x21bccf08, 0x2fb5c203, 0x058ae132, 0x0b83ec39, 0x1998fb24, 0x1791f62f, 0x764dd68d, 0x7844db86, 0x6a5fcc9b, 0x6456c190, 0x4e69e2a1, 0x4060efaa, 0x527bf8b7, 0x5c72f5bc, 0x0605bed5, 0x080cb3de, 0x1a17a4c3, 0x141ea9c8, 0x3e218af9, 0x302887f2, 0x223390ef, 0x2c3a9de4, 0x96dd063d, 0x98d40b36, 0x8acf1c2b, 0x84c61120, 0xaef93211, 0xa0f03f1a, 0xb2eb2807, 0xbce2250c, 0xe6956e65, 0xe89c636e, 0xfa877473, 0xf48e7978, 0xdeb15a49, 0xd0b85742, 0xc2a3405f, 0xccaa4d54, 0x41ecdaf7, 0x4fe5d7fc, 0x5dfec0e1, 0x53f7cdea, 0x79c8eedb, 0x77c1e3d0, 0x65daf4cd, 0x6bd3f9c6, 0x31a4b2af, 0x3fadbfa4, 0x2db6a8b9, 0x23bfa5b2, 0x09808683, 0x07898b88, 0x15929c95, 0x1b9b919e, 0xa17c0a47, 0xaf75074c, 0xbd6e1051, 0xb3671d5a, 0x99583e6b, 0x97513360, 0x854a247d, 0x8b432976, 0xd134621f, 0xdf3d6f14, 0xcd267809, 0xc32f7502, 0xe9105633, 0xe7195b38, 0xf5024c25, 0xfb0b412e, 0x9ad7618c, 0x94de6c87, 0x86c57b9a, 0x88cc7691, 0xa2f355a0, 0xacfa58ab, 0xbee14fb6, 0xb0e842bd, 0xea9f09d4, 0xe49604df, 0xf68d13c2, 0xf8841ec9, 0xd2bb3df8, 0xdcb230f3, 0xcea927ee, 0xc0a02ae5, 0x7a47b13c, 0x744ebc37, 0x6655ab2a, 0x685ca621, 0x42638510, 0x4c6a881b, 0x5e719f06, 0x5078920d, 0x0a0fd964, 0x0406d46f, 0x161dc372, 0x1814ce79, 0x322bed48, 0x3c22e043, 0x2e39f75e, 0x2030fa55, 0xec9ab701, 0xe293ba0a, 0xf088ad17, 0xfe81a01c, 0xd4be832d, 0xdab78e26, 0xc8ac993b, 0xc6a59430, 0x9cd2df59, 0x92dbd252, 0x80c0c54f, 0x8ec9c844, 0xa4f6eb75, 0xaaffe67e, 0xb8e4f163, 0xb6edfc68, 0x0c0a67b1, 0x02036aba, 0x10187da7, 0x1e1170ac, 0x342e539d, 0x3a275e96, 0x283c498b, 0x26354480, 0x7c420fe9, 0x724b02e2, 0x605015ff, 0x6e5918f4, 0x44663bc5, 0x4a6f36ce, 0x587421d3, 0x567d2cd8, 0x37a10c7a, 0x39a80171, 0x2bb3166c, 0x25ba1b67, 0x0f853856, 0x018c355d, 0x13972240, 0x1d9e2f4b, 0x47e96422, 0x49e06929, 0x5bfb7e34, 0x55f2733f, 0x7fcd500e, 0x71c45d05, 0x63df4a18, 0x6dd64713, 0xd731dcca, 0xd938d1c1, 0xcb23c6dc, 0xc52acbd7, 0xef15e8e6, 0xe11ce5ed, 0xf307f2f0, 0xfd0efffb, 0xa779b492, 0xa970b999, 0xbb6bae84, 0xb562a38f, 0x9f5d80be, 0x91548db5, 0x834f9aa8, 0x8d4697a3];
    var U2 = [0x00000000, 0x0b0e090d, 0x161c121a, 0x1d121b17, 0x2c382434, 0x27362d39, 0x3a24362e, 0x312a3f23, 0x58704868, 0x537e4165, 0x4e6c5a72, 0x4562537f, 0x74486c5c, 0x7f466551, 0x62547e46, 0x695a774b, 0xb0e090d0, 0xbbee99dd, 0xa6fc82ca, 0xadf28bc7, 0x9cd8b4e4, 0x97d6bde9, 0x8ac4a6fe, 0x81caaff3, 0xe890d8b8, 0xe39ed1b5, 0xfe8ccaa2, 0xf582c3af, 0xc4a8fc8c, 0xcfa6f581, 0xd2b4ee96, 0xd9bae79b, 0x7bdb3bbb, 0x70d532b6, 0x6dc729a1, 0x66c920ac, 0x57e31f8f, 0x5ced1682, 0x41ff0d95, 0x4af10498, 0x23ab73d3, 0x28a57ade, 0x35b761c9, 0x3eb968c4, 0x0f9357e7, 0x049d5eea, 0x198f45fd, 0x12814cf0, 0xcb3bab6b, 0xc035a266, 0xdd27b971, 0xd629b07c, 0xe7038f5f, 0xec0d8652, 0xf11f9d45, 0xfa119448, 0x934be303, 0x9845ea0e, 0x8557f119, 0x8e59f814, 0xbf73c737, 0xb47dce3a, 0xa96fd52d, 0xa261dc20, 0xf6ad766d, 0xfda37f60, 0xe0b16477, 0xebbf6d7a, 0xda955259, 0xd19b5b54, 0xcc894043, 0xc787494e, 0xaedd3e05, 0xa5d33708, 0xb8c12c1f, 0xb3cf2512, 0x82e51a31, 0x89eb133c, 0x94f9082b, 0x9ff70126, 0x464de6bd, 0x4d43efb0, 0x5051f4a7, 0x5b5ffdaa, 0x6a75c289, 0x617bcb84, 0x7c69d093, 0x7767d99e, 0x1e3daed5, 0x1533a7d8, 0x0821bccf, 0x032fb5c2, 0x32058ae1, 0x390b83ec, 0x241998fb, 0x2f1791f6, 0x8d764dd6, 0x867844db, 0x9b6a5fcc, 0x906456c1, 0xa14e69e2, 0xaa4060ef, 0xb7527bf8, 0xbc5c72f5, 0xd50605be, 0xde080cb3, 0xc31a17a4, 0xc8141ea9, 0xf93e218a, 0xf2302887, 0xef223390, 0xe42c3a9d, 0x3d96dd06, 0x3698d40b, 0x2b8acf1c, 0x2084c611, 0x11aef932, 0x1aa0f03f, 0x07b2eb28, 0x0cbce225, 0x65e6956e, 0x6ee89c63, 0x73fa8774, 0x78f48e79, 0x49deb15a, 0x42d0b857, 0x5fc2a340, 0x54ccaa4d, 0xf741ecda, 0xfc4fe5d7, 0xe15dfec0, 0xea53f7cd, 0xdb79c8ee, 0xd077c1e3, 0xcd65daf4, 0xc66bd3f9, 0xaf31a4b2, 0xa43fadbf, 0xb92db6a8, 0xb223bfa5, 0x83098086, 0x8807898b, 0x9515929c, 0x9e1b9b91, 0x47a17c0a, 0x4caf7507, 0x51bd6e10, 0x5ab3671d, 0x6b99583e, 0x60975133, 0x7d854a24, 0x768b4329, 0x1fd13462, 0x14df3d6f, 0x09cd2678, 0x02c32f75, 0x33e91056, 0x38e7195b, 0x25f5024c, 0x2efb0b41, 0x8c9ad761, 0x8794de6c, 0x9a86c57b, 0x9188cc76, 0xa0a2f355, 0xabacfa58, 0xb6bee14f, 0xbdb0e842, 0xd4ea9f09, 0xdfe49604, 0xc2f68d13, 0xc9f8841e, 0xf8d2bb3d, 0xf3dcb230, 0xeecea927, 0xe5c0a02a, 0x3c7a47b1, 0x37744ebc, 0x2a6655ab, 0x21685ca6, 0x10426385, 0x1b4c6a88, 0x065e719f, 0x0d507892, 0x640a0fd9, 0x6f0406d4, 0x72161dc3, 0x791814ce, 0x48322bed, 0x433c22e0, 0x5e2e39f7, 0x552030fa, 0x01ec9ab7, 0x0ae293ba, 0x17f088ad, 0x1cfe81a0, 0x2dd4be83, 0x26dab78e, 0x3bc8ac99, 0x30c6a594, 0x599cd2df, 0x5292dbd2, 0x4f80c0c5, 0x448ec9c8, 0x75a4f6eb, 0x7eaaffe6, 0x63b8e4f1, 0x68b6edfc, 0xb10c0a67, 0xba02036a, 0xa710187d, 0xac1e1170, 0x9d342e53, 0x963a275e, 0x8b283c49, 0x80263544, 0xe97c420f, 0xe2724b02, 0xff605015, 0xf46e5918, 0xc544663b, 0xce4a6f36, 0xd3587421, 0xd8567d2c, 0x7a37a10c, 0x7139a801, 0x6c2bb316, 0x6725ba1b, 0x560f8538, 0x5d018c35, 0x40139722, 0x4b1d9e2f, 0x2247e964, 0x2949e069, 0x345bfb7e, 0x3f55f273, 0x0e7fcd50, 0x0571c45d, 0x1863df4a, 0x136dd647, 0xcad731dc, 0xc1d938d1, 0xdccb23c6, 0xd7c52acb, 0xe6ef15e8, 0xede11ce5, 0xf0f307f2, 0xfbfd0eff, 0x92a779b4, 0x99a970b9, 0x84bb6bae, 0x8fb562a3, 0xbe9f5d80, 0xb591548d, 0xa8834f9a, 0xa38d4697];
    var U3 = [0x00000000, 0x0d0b0e09, 0x1a161c12, 0x171d121b, 0x342c3824, 0x3927362d, 0x2e3a2436, 0x23312a3f, 0x68587048, 0x65537e41, 0x724e6c5a, 0x7f456253, 0x5c74486c, 0x517f4665, 0x4662547e, 0x4b695a77, 0xd0b0e090, 0xddbbee99, 0xcaa6fc82, 0xc7adf28b, 0xe49cd8b4, 0xe997d6bd, 0xfe8ac4a6, 0xf381caaf, 0xb8e890d8, 0xb5e39ed1, 0xa2fe8cca, 0xaff582c3, 0x8cc4a8fc, 0x81cfa6f5, 0x96d2b4ee, 0x9bd9bae7, 0xbb7bdb3b, 0xb670d532, 0xa16dc729, 0xac66c920, 0x8f57e31f, 0x825ced16, 0x9541ff0d, 0x984af104, 0xd323ab73, 0xde28a57a, 0xc935b761, 0xc43eb968, 0xe70f9357, 0xea049d5e, 0xfd198f45, 0xf012814c, 0x6bcb3bab, 0x66c035a2, 0x71dd27b9, 0x7cd629b0, 0x5fe7038f, 0x52ec0d86, 0x45f11f9d, 0x48fa1194, 0x03934be3, 0x0e9845ea, 0x198557f1, 0x148e59f8, 0x37bf73c7, 0x3ab47dce, 0x2da96fd5, 0x20a261dc, 0x6df6ad76, 0x60fda37f, 0x77e0b164, 0x7aebbf6d, 0x59da9552, 0x54d19b5b, 0x43cc8940, 0x4ec78749, 0x05aedd3e, 0x08a5d337, 0x1fb8c12c, 0x12b3cf25, 0x3182e51a, 0x3c89eb13, 0x2b94f908, 0x269ff701, 0xbd464de6, 0xb04d43ef, 0xa75051f4, 0xaa5b5ffd, 0x896a75c2, 0x84617bcb, 0x937c69d0, 0x9e7767d9, 0xd51e3dae, 0xd81533a7, 0xcf0821bc, 0xc2032fb5, 0xe132058a, 0xec390b83, 0xfb241998, 0xf62f1791, 0xd68d764d, 0xdb867844, 0xcc9b6a5f, 0xc1906456, 0xe2a14e69, 0xefaa4060, 0xf8b7527b, 0xf5bc5c72, 0xbed50605, 0xb3de080c, 0xa4c31a17, 0xa9c8141e, 0x8af93e21, 0x87f23028, 0x90ef2233, 0x9de42c3a, 0x063d96dd, 0x0b3698d4, 0x1c2b8acf, 0x112084c6, 0x3211aef9, 0x3f1aa0f0, 0x2807b2eb, 0x250cbce2, 0x6e65e695, 0x636ee89c, 0x7473fa87, 0x7978f48e, 0x5a49deb1, 0x5742d0b8, 0x405fc2a3, 0x4d54ccaa, 0xdaf741ec, 0xd7fc4fe5, 0xc0e15dfe, 0xcdea53f7, 0xeedb79c8, 0xe3d077c1, 0xf4cd65da, 0xf9c66bd3, 0xb2af31a4, 0xbfa43fad, 0xa8b92db6, 0xa5b223bf, 0x86830980, 0x8b880789, 0x9c951592, 0x919e1b9b, 0x0a47a17c, 0x074caf75, 0x1051bd6e, 0x1d5ab367, 0x3e6b9958, 0x33609751, 0x247d854a, 0x29768b43, 0x621fd134, 0x6f14df3d, 0x7809cd26, 0x7502c32f, 0x5633e910, 0x5b38e719, 0x4c25f502, 0x412efb0b, 0x618c9ad7, 0x6c8794de, 0x7b9a86c5, 0x769188cc, 0x55a0a2f3, 0x58abacfa, 0x4fb6bee1, 0x42bdb0e8, 0x09d4ea9f, 0x04dfe496, 0x13c2f68d, 0x1ec9f884, 0x3df8d2bb, 0x30f3dcb2, 0x27eecea9, 0x2ae5c0a0, 0xb13c7a47, 0xbc37744e, 0xab2a6655, 0xa621685c, 0x85104263, 0x881b4c6a, 0x9f065e71, 0x920d5078, 0xd9640a0f, 0xd46f0406, 0xc372161d, 0xce791814, 0xed48322b, 0xe0433c22, 0xf75e2e39, 0xfa552030, 0xb701ec9a, 0xba0ae293, 0xad17f088, 0xa01cfe81, 0x832dd4be, 0x8e26dab7, 0x993bc8ac, 0x9430c6a5, 0xdf599cd2, 0xd25292db, 0xc54f80c0, 0xc8448ec9, 0xeb75a4f6, 0xe67eaaff, 0xf163b8e4, 0xfc68b6ed, 0x67b10c0a, 0x6aba0203, 0x7da71018, 0x70ac1e11, 0x539d342e, 0x5e963a27, 0x498b283c, 0x44802635, 0x0fe97c42, 0x02e2724b, 0x15ff6050, 0x18f46e59, 0x3bc54466, 0x36ce4a6f, 0x21d35874, 0x2cd8567d, 0x0c7a37a1, 0x017139a8, 0x166c2bb3, 0x1b6725ba, 0x38560f85, 0x355d018c, 0x22401397, 0x2f4b1d9e, 0x642247e9, 0x692949e0, 0x7e345bfb, 0x733f55f2, 0x500e7fcd, 0x5d0571c4, 0x4a1863df, 0x47136dd6, 0xdccad731, 0xd1c1d938, 0xc6dccb23, 0xcbd7c52a, 0xe8e6ef15, 0xe5ede11c, 0xf2f0f307, 0xfffbfd0e, 0xb492a779, 0xb999a970, 0xae84bb6b, 0xa38fb562, 0x80be9f5d, 0x8db59154, 0x9aa8834f, 0x97a38d46];
    var U4 = [0x00000000, 0x090d0b0e, 0x121a161c, 0x1b171d12, 0x24342c38, 0x2d392736, 0x362e3a24, 0x3f23312a, 0x48685870, 0x4165537e, 0x5a724e6c, 0x537f4562, 0x6c5c7448, 0x65517f46, 0x7e466254, 0x774b695a, 0x90d0b0e0, 0x99ddbbee, 0x82caa6fc, 0x8bc7adf2, 0xb4e49cd8, 0xbde997d6, 0xa6fe8ac4, 0xaff381ca, 0xd8b8e890, 0xd1b5e39e, 0xcaa2fe8c, 0xc3aff582, 0xfc8cc4a8, 0xf581cfa6, 0xee96d2b4, 0xe79bd9ba, 0x3bbb7bdb, 0x32b670d5, 0x29a16dc7, 0x20ac66c9, 0x1f8f57e3, 0x16825ced, 0x0d9541ff, 0x04984af1, 0x73d323ab, 0x7ade28a5, 0x61c935b7, 0x68c43eb9, 0x57e70f93, 0x5eea049d, 0x45fd198f, 0x4cf01281, 0xab6bcb3b, 0xa266c035, 0xb971dd27, 0xb07cd629, 0x8f5fe703, 0x8652ec0d, 0x9d45f11f, 0x9448fa11, 0xe303934b, 0xea0e9845, 0xf1198557, 0xf8148e59, 0xc737bf73, 0xce3ab47d, 0xd52da96f, 0xdc20a261, 0x766df6ad, 0x7f60fda3, 0x6477e0b1, 0x6d7aebbf, 0x5259da95, 0x5b54d19b, 0x4043cc89, 0x494ec787, 0x3e05aedd, 0x3708a5d3, 0x2c1fb8c1, 0x2512b3cf, 0x1a3182e5, 0x133c89eb, 0x082b94f9, 0x01269ff7, 0xe6bd464d, 0xefb04d43, 0xf4a75051, 0xfdaa5b5f, 0xc2896a75, 0xcb84617b, 0xd0937c69, 0xd99e7767, 0xaed51e3d, 0xa7d81533, 0xbccf0821, 0xb5c2032f, 0x8ae13205, 0x83ec390b, 0x98fb2419, 0x91f62f17, 0x4dd68d76, 0x44db8678, 0x5fcc9b6a, 0x56c19064, 0x69e2a14e, 0x60efaa40, 0x7bf8b752, 0x72f5bc5c, 0x05bed506, 0x0cb3de08, 0x17a4c31a, 0x1ea9c814, 0x218af93e, 0x2887f230, 0x3390ef22, 0x3a9de42c, 0xdd063d96, 0xd40b3698, 0xcf1c2b8a, 0xc6112084, 0xf93211ae, 0xf03f1aa0, 0xeb2807b2, 0xe2250cbc, 0x956e65e6, 0x9c636ee8, 0x877473fa, 0x8e7978f4, 0xb15a49de, 0xb85742d0, 0xa3405fc2, 0xaa4d54cc, 0xecdaf741, 0xe5d7fc4f, 0xfec0e15d, 0xf7cdea53, 0xc8eedb79, 0xc1e3d077, 0xdaf4cd65, 0xd3f9c66b, 0xa4b2af31, 0xadbfa43f, 0xb6a8b92d, 0xbfa5b223, 0x80868309, 0x898b8807, 0x929c9515, 0x9b919e1b, 0x7c0a47a1, 0x75074caf, 0x6e1051bd, 0x671d5ab3, 0x583e6b99, 0x51336097, 0x4a247d85, 0x4329768b, 0x34621fd1, 0x3d6f14df, 0x267809cd, 0x2f7502c3, 0x105633e9, 0x195b38e7, 0x024c25f5, 0x0b412efb, 0xd7618c9a, 0xde6c8794, 0xc57b9a86, 0xcc769188, 0xf355a0a2, 0xfa58abac, 0xe14fb6be, 0xe842bdb0, 0x9f09d4ea, 0x9604dfe4, 0x8d13c2f6, 0x841ec9f8, 0xbb3df8d2, 0xb230f3dc, 0xa927eece, 0xa02ae5c0, 0x47b13c7a, 0x4ebc3774, 0x55ab2a66, 0x5ca62168, 0x63851042, 0x6a881b4c, 0x719f065e, 0x78920d50, 0x0fd9640a, 0x06d46f04, 0x1dc37216, 0x14ce7918, 0x2bed4832, 0x22e0433c, 0x39f75e2e, 0x30fa5520, 0x9ab701ec, 0x93ba0ae2, 0x88ad17f0, 0x81a01cfe, 0xbe832dd4, 0xb78e26da, 0xac993bc8, 0xa59430c6, 0xd2df599c, 0xdbd25292, 0xc0c54f80, 0xc9c8448e, 0xf6eb75a4, 0xffe67eaa, 0xe4f163b8, 0xedfc68b6, 0x0a67b10c, 0x036aba02, 0x187da710, 0x1170ac1e, 0x2e539d34, 0x275e963a, 0x3c498b28, 0x35448026, 0x420fe97c, 0x4b02e272, 0x5015ff60, 0x5918f46e, 0x663bc544, 0x6f36ce4a, 0x7421d358, 0x7d2cd856, 0xa10c7a37, 0xa8017139, 0xb3166c2b, 0xba1b6725, 0x8538560f, 0x8c355d01, 0x97224013, 0x9e2f4b1d, 0xe9642247, 0xe0692949, 0xfb7e345b, 0xf2733f55, 0xcd500e7f, 0xc45d0571, 0xdf4a1863, 0xd647136d, 0x31dccad7, 0x38d1c1d9, 0x23c6dccb, 0x2acbd7c5, 0x15e8e6ef, 0x1ce5ede1, 0x07f2f0f3, 0x0efffbfd, 0x79b492a7, 0x70b999a9, 0x6bae84bb, 0x62a38fb5, 0x5d80be9f, 0x548db591, 0x4f9aa883, 0x4697a38d];

    function convertToInt32(bytes) {
        var result = [];
        for (var i = 0; i < bytes.length; i += 4) {
            result.push(
                (bytes[i    ] << 24) |
                (bytes[i + 1] << 16) |
                (bytes[i + 2] <<  8) |
                 bytes[i + 3]
            );
        }
        return result;
    }

    var AES = function(key) {
        if (!(this instanceof AES)) {
            throw Error('AES must be instanitated with `new`');
        }

        Object.defineProperty(this, 'key', {
            value: coerceArray(key, true)
        });

        this._prepare();
    }


    AES.prototype._prepare = function() {

        var rounds = numberOfRounds[this.key.length];
        if (rounds == null) {
            throw new Error('invalid key size (must be 16, 24 or 32 bytes)');
        }

        // encryption round keys
        this._Ke = [];

        // decryption round keys
        this._Kd = [];

        for (var i = 0; i <= rounds; i++) {
            this._Ke.push([0, 0, 0, 0]);
            this._Kd.push([0, 0, 0, 0]);
        }

        var roundKeyCount = (rounds + 1) * 4;
        var KC = this.key.length / 4;

        // convert the key into ints
        var tk = convertToInt32(this.key);

        // copy values into round key arrays
        var index;
        for (var i = 0; i < KC; i++) {
            index = i >> 2;
            this._Ke[index][i % 4] = tk[i];
            this._Kd[rounds - index][i % 4] = tk[i];
        }

        // key expansion (fips-197 section 5.2)
        var rconpointer = 0;
        var t = KC, tt;
        while (t < roundKeyCount) {
            tt = tk[KC - 1];
            tk[0] ^= ((S[(tt >> 16) & 0xFF] << 24) ^
                      (S[(tt >>  8) & 0xFF] << 16) ^
                      (S[ tt        & 0xFF] <<  8) ^
                       S[(tt >> 24) & 0xFF]        ^
                      (rcon[rconpointer] << 24));
            rconpointer += 1;

            // key expansion (for non-256 bit)
            if (KC != 8) {
                for (var i = 1; i < KC; i++) {
                    tk[i] ^= tk[i - 1];
                }

            // key expansion for 256-bit keys is "slightly different" (fips-197)
            } else {
                for (var i = 1; i < (KC / 2); i++) {
                    tk[i] ^= tk[i - 1];
                }
                tt = tk[(KC / 2) - 1];

                tk[KC / 2] ^= (S[ tt        & 0xFF]        ^
                              (S[(tt >>  8) & 0xFF] <<  8) ^
                              (S[(tt >> 16) & 0xFF] << 16) ^
                              (S[(tt >> 24) & 0xFF] << 24));

                for (var i = (KC / 2) + 1; i < KC; i++) {
                    tk[i] ^= tk[i - 1];
                }
            }

            // copy values into round key arrays
            var i = 0, r, c;
            while (i < KC && t < roundKeyCount) {
                r = t >> 2;
                c = t % 4;
                this._Ke[r][c] = tk[i];
                this._Kd[rounds - r][c] = tk[i++];
                t++;
            }
        }

        // inverse-cipher-ify the decryption round key (fips-197 section 5.3)
        for (var r = 1; r < rounds; r++) {
            for (var c = 0; c < 4; c++) {
                tt = this._Kd[r][c];
                this._Kd[r][c] = (U1[(tt >> 24) & 0xFF] ^
                                  U2[(tt >> 16) & 0xFF] ^
                                  U3[(tt >>  8) & 0xFF] ^
                                  U4[ tt        & 0xFF]);
            }
        }
    }

    AES.prototype.encrypt = function(plaintext) {
        if (plaintext.length != 16) {
            throw new Error('invalid plaintext size (must be 16 bytes)');
        }

        var rounds = this._Ke.length - 1;
        var a = [0, 0, 0, 0];

        // convert plaintext to (ints ^ key)
        var t = convertToInt32(plaintext);
        for (var i = 0; i < 4; i++) {
            t[i] ^= this._Ke[0][i];
        }

        // apply round transforms
        for (var r = 1; r < rounds; r++) {
            for (var i = 0; i < 4; i++) {
                a[i] = (T1[(t[ i         ] >> 24) & 0xff] ^
                        T2[(t[(i + 1) % 4] >> 16) & 0xff] ^
                        T3[(t[(i + 2) % 4] >>  8) & 0xff] ^
                        T4[ t[(i + 3) % 4]        & 0xff] ^
                        this._Ke[r][i]);
            }
            t = a.slice();
        }

        // the last round is special
        var result = createArray(16), tt;
        for (var i = 0; i < 4; i++) {
            tt = this._Ke[rounds][i];
            result[4 * i    ] = (S[(t[ i         ] >> 24) & 0xff] ^ (tt >> 24)) & 0xff;
            result[4 * i + 1] = (S[(t[(i + 1) % 4] >> 16) & 0xff] ^ (tt >> 16)) & 0xff;
            result[4 * i + 2] = (S[(t[(i + 2) % 4] >>  8) & 0xff] ^ (tt >>  8)) & 0xff;
            result[4 * i + 3] = (S[ t[(i + 3) % 4]        & 0xff] ^  tt       ) & 0xff;
        }

        return result;
    }

    AES.prototype.decrypt = function(ciphertext) {
        if (ciphertext.length != 16) {
            throw new Error('invalid ciphertext size (must be 16 bytes)');
        }

        var rounds = this._Kd.length - 1;
        var a = [0, 0, 0, 0];

        // convert plaintext to (ints ^ key)
        var t = convertToInt32(ciphertext);
        for (var i = 0; i < 4; i++) {
            t[i] ^= this._Kd[0][i];
        }

        // apply round transforms
        for (var r = 1; r < rounds; r++) {
            for (var i = 0; i < 4; i++) {
                a[i] = (T5[(t[ i          ] >> 24) & 0xff] ^
                        T6[(t[(i + 3) % 4] >> 16) & 0xff] ^
                        T7[(t[(i + 2) % 4] >>  8) & 0xff] ^
                        T8[ t[(i + 1) % 4]        & 0xff] ^
                        this._Kd[r][i]);
            }
            t = a.slice();
        }

        // the last round is special
        var result = createArray(16), tt;
        for (var i = 0; i < 4; i++) {
            tt = this._Kd[rounds][i];
            result[4 * i    ] = (Si[(t[ i         ] >> 24) & 0xff] ^ (tt >> 24)) & 0xff;
            result[4 * i + 1] = (Si[(t[(i + 3) % 4] >> 16) & 0xff] ^ (tt >> 16)) & 0xff;
            result[4 * i + 2] = (Si[(t[(i + 2) % 4] >>  8) & 0xff] ^ (tt >>  8)) & 0xff;
            result[4 * i + 3] = (Si[ t[(i + 1) % 4]        & 0xff] ^  tt       ) & 0xff;
        }

        return result;
    }


    /**
     *  Mode Of Operation - Electonic Codebook (ECB)
     */
    var ModeOfOperationECB = function(key) {
        if (!(this instanceof ModeOfOperationECB)) {
            throw Error('AES must be instanitated with `new`');
        }

        this.description = "Electronic Code Block";
        this.name = "ecb";

        this._aes = new AES(key);
    }

    ModeOfOperationECB.prototype.encrypt = function(plaintext) {
        plaintext = coerceArray(plaintext);

        if ((plaintext.length % 16) !== 0) {
            throw new Error('invalid plaintext size (must be multiple of 16 bytes)');
        }

        var ciphertext = createArray(plaintext.length);
        var block = createArray(16);

        for (var i = 0; i < plaintext.length; i += 16) {
            copyArray(plaintext, block, 0, i, i + 16);
            block = this._aes.encrypt(block);
            copyArray(block, ciphertext, i);
        }

        return ciphertext;
    }

    ModeOfOperationECB.prototype.decrypt = function(ciphertext) {
        ciphertext = coerceArray(ciphertext);

        if ((ciphertext.length % 16) !== 0) {
            throw new Error('invalid ciphertext size (must be multiple of 16 bytes)');
        }

        var plaintext = createArray(ciphertext.length);
        var block = createArray(16);

        for (var i = 0; i < ciphertext.length; i += 16) {
            copyArray(ciphertext, block, 0, i, i + 16);
            block = this._aes.decrypt(block);
            copyArray(block, plaintext, i);
        }

        return plaintext;
    }


    /**
     *  Mode Of Operation - Cipher Block Chaining (CBC)
     */
    var ModeOfOperationCBC = function(key, iv) {
        if (!(this instanceof ModeOfOperationCBC)) {
            throw Error('AES must be instanitated with `new`');
        }

        this.description = "Cipher Block Chaining";
        this.name = "cbc";

        if (!iv) {
            iv = createArray(16);

        } else if (iv.length != 16) {
            throw new Error('invalid initialation vector size (must be 16 bytes)');
        }

        this._lastCipherblock = coerceArray(iv, true);

        this._aes = new AES(key);
    }

    ModeOfOperationCBC.prototype.encrypt = function(plaintext) {
        plaintext = coerceArray(plaintext);

        if ((plaintext.length % 16) !== 0) {
            throw new Error('invalid plaintext size (must be multiple of 16 bytes)');
        }

        var ciphertext = createArray(plaintext.length);
        var block = createArray(16);

        for (var i = 0; i < plaintext.length; i += 16) {
            copyArray(plaintext, block, 0, i, i + 16);

            for (var j = 0; j < 16; j++) {
                block[j] ^= this._lastCipherblock[j];
            }

            this._lastCipherblock = this._aes.encrypt(block);
            copyArray(this._lastCipherblock, ciphertext, i);
        }

        return ciphertext;
    }

    ModeOfOperationCBC.prototype.decrypt = function(ciphertext) {
        ciphertext = coerceArray(ciphertext);

        if ((ciphertext.length % 16) !== 0) {
            throw new Error('invalid ciphertext size (must be multiple of 16 bytes)');
        }

        var plaintext = createArray(ciphertext.length);
        var block = createArray(16);

        for (var i = 0; i < ciphertext.length; i += 16) {
            copyArray(ciphertext, block, 0, i, i + 16);
            block = this._aes.decrypt(block);

            for (var j = 0; j < 16; j++) {
                plaintext[i + j] = block[j] ^ this._lastCipherblock[j];
            }

            copyArray(ciphertext, this._lastCipherblock, 0, i, i + 16);
        }

        return plaintext;
    }


    /**
     *  Mode Of Operation - Cipher Feedback (CFB)
     */
    var ModeOfOperationCFB = function(key, iv, segmentSize) {
        if (!(this instanceof ModeOfOperationCFB)) {
            throw Error('AES must be instanitated with `new`');
        }

        this.description = "Cipher Feedback";
        this.name = "cfb";

        if (!iv) {
            iv = createArray(16);

        } else if (iv.length != 16) {
            throw new Error('invalid initialation vector size (must be 16 size)');
        }

        if (!segmentSize) { segmentSize = 1; }

        this.segmentSize = segmentSize;

        this._shiftRegister = coerceArray(iv, true);

        this._aes = new AES(key);
    }

    ModeOfOperationCFB.prototype.encrypt = function(plaintext) {
        if ((plaintext.length % this.segmentSize) != 0) {
            throw new Error('invalid plaintext size (must be segmentSize bytes)');
        }

        var encrypted = coerceArray(plaintext, true);

        var xorSegment;
        for (var i = 0; i < encrypted.length; i += this.segmentSize) {
            xorSegment = this._aes.encrypt(this._shiftRegister);
            for (var j = 0; j < this.segmentSize; j++) {
                encrypted[i + j] ^= xorSegment[j];
            }

            // Shift the register
            copyArray(this._shiftRegister, this._shiftRegister, 0, this.segmentSize);
            copyArray(encrypted, this._shiftRegister, 16 - this.segmentSize, i, i + this.segmentSize);
        }

        return encrypted;
    }

    ModeOfOperationCFB.prototype.decrypt = function(ciphertext) {
        if ((ciphertext.length % this.segmentSize) != 0) {
            throw new Error('invalid ciphertext size (must be segmentSize bytes)');
        }

        var plaintext = coerceArray(ciphertext, true);

        var xorSegment;
        for (var i = 0; i < plaintext.length; i += this.segmentSize) {
            xorSegment = this._aes.encrypt(this._shiftRegister);

            for (var j = 0; j < this.segmentSize; j++) {
                plaintext[i + j] ^= xorSegment[j];
            }

            // Shift the register
            copyArray(this._shiftRegister, this._shiftRegister, 0, this.segmentSize);
            copyArray(ciphertext, this._shiftRegister, 16 - this.segmentSize, i, i + this.segmentSize);
        }

        return plaintext;
    }

    /**
     *  Mode Of Operation - Output Feedback (OFB)
     */
    var ModeOfOperationOFB = function(key, iv) {
        if (!(this instanceof ModeOfOperationOFB)) {
            throw Error('AES must be instanitated with `new`');
        }

        this.description = "Output Feedback";
        this.name = "ofb";

        if (!iv) {
            iv = createArray(16);

        } else if (iv.length != 16) {
            throw new Error('invalid initialation vector size (must be 16 bytes)');
        }

        this._lastPrecipher = coerceArray(iv, true);
        this._lastPrecipherIndex = 16;

        this._aes = new AES(key);
    }

    ModeOfOperationOFB.prototype.encrypt = function(plaintext) {
        var encrypted = coerceArray(plaintext, true);

        for (var i = 0; i < encrypted.length; i++) {
            if (this._lastPrecipherIndex === 16) {
                this._lastPrecipher = this._aes.encrypt(this._lastPrecipher);
                this._lastPrecipherIndex = 0;
            }
            encrypted[i] ^= this._lastPrecipher[this._lastPrecipherIndex++];
        }

        return encrypted;
    }

    // Decryption is symetric
    ModeOfOperationOFB.prototype.decrypt = ModeOfOperationOFB.prototype.encrypt;


    /**
     *  Counter object for CTR common mode of operation
     */
    var Counter = function(initialValue) {
        if (!(this instanceof Counter)) {
            throw Error('Counter must be instanitated with `new`');
        }

        // We allow 0, but anything false-ish uses the default 1
        if (initialValue !== 0 && !initialValue) { initialValue = 1; }

        if (typeof(initialValue) === 'number') {
            this._counter = createArray(16);
            this.setValue(initialValue);

        } else {
            this.setBytes(initialValue);
        }
    }

    Counter.prototype.setValue = function(value) {
        if (typeof(value) !== 'number' || parseInt(value) != value) {
            throw new Error('invalid counter value (must be an integer)');
        }

        // We cannot safely handle numbers beyond the safe range for integers
        if (value > Number.MAX_SAFE_INTEGER) {
            throw new Error('integer value out of safe range');
        }

        for (var index = 15; index >= 0; --index) {
            this._counter[index] = value % 256;
            value = parseInt(value / 256);
        }
    }

    Counter.prototype.setBytes = function(bytes) {
        bytes = coerceArray(bytes, true);

        if (bytes.length != 16) {
            throw new Error('invalid counter bytes size (must be 16 bytes)');
        }

        this._counter = bytes;
    };

    Counter.prototype.increment = function() {
        for (var i = 15; i >= 0; i--) {
            if (this._counter[i] === 255) {
                this._counter[i] = 0;
            } else {
                this._counter[i]++;
                break;
            }
        }
    }


    /**
     *  Mode Of Operation - Counter (CTR)
     */
    var ModeOfOperationCTR = function(key, counter) {
        if (!(this instanceof ModeOfOperationCTR)) {
            throw Error('AES must be instanitated with `new`');
        }

        this.description = "Counter";
        this.name = "ctr";

        if (!(counter instanceof Counter)) {
            counter = new Counter(counter)
        }

        this._counter = counter;

        this._remainingCounter = null;
        this._remainingCounterIndex = 16;

        this._aes = new AES(key);
    }

    ModeOfOperationCTR.prototype.encrypt = function(plaintext) {
        var encrypted = coerceArray(plaintext, true);

        for (var i = 0; i < encrypted.length; i++) {
            if (this._remainingCounterIndex === 16) {
                this._remainingCounter = this._aes.encrypt(this._counter._counter);
                this._remainingCounterIndex = 0;
                this._counter.increment();
            }
            encrypted[i] ^= this._remainingCounter[this._remainingCounterIndex++];
        }

        return encrypted;
    }

    // Decryption is symetric
    ModeOfOperationCTR.prototype.decrypt = ModeOfOperationCTR.prototype.encrypt;


    ///////////////////////
    // Padding

    // See:https://tools.ietf.org/html/rfc2315
    function pkcs7pad(data) {
        data = coerceArray(data, true);
        var padder = 16 - (data.length % 16);
        var result = createArray(data.length + padder);
        copyArray(data, result);
        for (var i = data.length; i < result.length; i++) {
            result[i] = padder;
        }
        return result;
    }

    function pkcs7strip(data) {
        data = coerceArray(data, true);
        if (data.length < 16) { throw new Error('PKCS#7 invalid length'); }

        var padder = data[data.length - 1];
        if (padder > 16) { throw new Error('PKCS#7 padding byte out of range'); }

        var length = data.length - padder;
        for (var i = 0; i < padder; i++) {
            if (data[length + i] !== padder) {
                throw new Error('PKCS#7 invalid padding byte');
            }
        }

        var result = createArray(length);
        copyArray(data, result, 0, 0, length);
        return result;
    }

    ///////////////////////
    // Exporting


    // The block cipher
    var aesjs = {
        AES: AES,
        Counter: Counter,

        ModeOfOperation: {
            ecb: ModeOfOperationECB,
            cbc: ModeOfOperationCBC,
            cfb: ModeOfOperationCFB,
            ofb: ModeOfOperationOFB,
            ctr: ModeOfOperationCTR
        },

        utils: {
            hex: convertHex,
            utf8: convertUtf8
        },

        padding: {
            pkcs7: {
                pad: pkcs7pad,
                strip: pkcs7strip
            }
        },

        _arrayTest: {
            coerceArray: coerceArray,
            createArray: createArray,
            copyArray: copyArray,
        }
    };


    // node.js
    if (typeof exports !== 'undefined') {
        module.exports = aesjs

    // RequireJS/AMD
    // http://www.requirejs.org/docs/api.html
    // https://github.com/amdjs/amdjs-api/wiki/AMD
    } else if (typeof(define) === 'function' && define.amd) {
        define([], function() { return aesjs; });

    // Web Browsers
    } else {

        // If there was an existing library at "aesjs" make sure it's still available
        if (root.aesjs) {
            aesjs._aesjs = root.aesjs;
        }

        root.aesjs = aesjs;
    }


})(this);

/* ===================================================================
 * LYNX — monitoramento (ajustes 07/12/2026), etapa L1
 * As sondas das lojas continuam falando com o SigaTI_Coletor, que grava na planilha do SigaTI
 * (abas DB_Monitor_*). O robô faz a ponte com o APIS:
 *   - alvos cadastrados no APIS (empresas/{e}/lynxAlvos) -> aba DB_Monitor_Alvos (que as sondas leem);
 *   - aba DB_Monitor_Status + DB_Monitor_Sondas -> empresas/{e}/lynx/estado (um documento, só quando muda
 *     ou a cada 15 min);
 *   - novas linhas de DB_Monitor_Eventos -> empresas/{e}/lynxEventos.
 * Configuração: empresas/{e}/lynx/config { planilhaId (só a Axia), alvosVersao (muda a cada edição no APIS),
 *   alvosSincVersao, ultimaLinhaEvento, sincEm, erro }.
 * =================================================================== */
var LYNX = {
  abaAlvos: 'DB_Monitor_Alvos', abaStatus: 'DB_Monitor_Status', abaEventos: 'DB_Monitor_Eventos', abaSondas: 'DB_Monitor_Sondas',
  sondaOfflineMin: 7, batidaMin: 15, eventosPorVez: 200,
  cabAlvos: ['ID_ALVO', 'NOME', 'CATEGORIA', 'LOJA', 'SONDA_LOJA', 'HOST', 'METODO', 'PORTA', 'CRITICIDADE', 'HORARIO',
    'LIMITE_LATENCIA_MS', 'ATIVO', 'ORIGEM', 'REFERENCIA', 'OBSERVACOES', 'CRIADO_EM', 'ATUALIZADO_EM', 'ATUALIZADO_POR']
};

/** Rode uma vez no editor depois de publicar a versão com o LYNX: autoriza o robô a abrir a planilha do SigaTI. */
function autorizarLynx() {
  var empresas = fsList_('empresas');
  var feitos = 0;
  empresas.forEach(function (emp) {
    var cfg = fsGet_('empresas/' + emp._id + '/lynx/config');
    if (!cfg || !cfg.planilhaId) return;
    var ss = SpreadsheetApp.openById(cfg.planilhaId);
    Logger.log(emp._id + ': planilha "' + ss.getName() + '" ok');
    feitos++;
  });
  if (!feitos) Logger.log('Nenhuma empresa com planilha configurada ainda (Axia: LYNX > Configuração no APIS). A autorização já vale.');
}

/** Lista de empresas (só _id e nome), 30 min em cache: economiza leituras nos gatilhos. */
function empresasEmCache_() {
  var cache = CacheService.getScriptCache();
  var l = null;
  try { l = JSON.parse(cache.get('mon:empresas') || 'null'); } catch (e) { l = null; }
  if (!l) {
    l = fsList_('empresas').map(function (e) { return { _id: e._id, nome: e.nome || e._id }; });
    try { cache.put('mon:empresas', JSON.stringify(l), 1800); } catch (e) { }
  }
  return l;
}

function lynxSincronizar() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    empresasEmCache_().forEach(function (emp) {
      var caminho = 'empresas/' + emp._id + '/lynx/config';
      var cfg = fsGet_(caminho);
      if (!cfg || !cfg.planilhaId) return;
      try {
        lynxSincEmpresa_(emp._id, cfg);
      } catch (e) {
        Logger.log('LYNX ' + emp._id + ': ' + e);
        fsSet_(caminho, { erro: String(e.message || e).slice(0, 300), erroEm: new Date() }, true);
      }
    });
  } finally { lock.releaseLock(); }
}

function lynxLerAba_(ss, nome) {
  var aba = ss.getSheetByName(nome);
  if (!aba || aba.getLastRow() < 2) return { aba: aba, cab: aba ? lynxCab_(aba) : [], linhas: [] };
  var v = aba.getDataRange().getValues();
  var cab = v[0].map(function (c) { return String(c || '').trim(); });
  return { aba: aba, cab: cab, linhas: v.slice(1).map(function (l) { var o = {}; cab.forEach(function (c, i) { o[c] = l[i]; }); return o; }) };
}
function lynxCab_(aba) {
  return aba.getLastColumn() ? aba.getRange(1, 1, 1, aba.getLastColumn()).getValues()[0].map(function (c) { return String(c || '').trim(); }) : [];
}
function lynxData_(v) {
  var d = v instanceof Date ? v : (v ? new Date(v) : null);
  return d && !isNaN(d.getTime()) ? d : null;
}

function lynxSincEmpresa_(empresaId, cfg) {
  var base = 'empresas/' + empresaId;
  var ss = SpreadsheetApp.openById(cfg.planilhaId);
  var agora = new Date();
  var mudou = {};

  // 1) Alvos do APIS -> planilha (só quando alguém editou no APIS)
  if (cfg.alvosVersao && cfg.alvosVersao !== cfg.alvosSincVersao) {
    lynxEscreverAlvos_(ss, fsList_(base + '/lynxAlvos'));
    mudou.alvosSincVersao = cfg.alvosVersao;
    mudou.alvosSincEm = agora;
  }

  // 2) Estado atual
  // Alvos ativos lidos da própria planilha (espelho do APIS): não gasta leituras do Firestore a cada 5 min.
  var nomes = {};
  lynxLerAba_(ss, LYNX.abaAlvos).linhas.forEach(function (a) {
    var id = String(a.ID_ALVO || '').trim();
    if (id) nomes[id] = { ativo: String(a.ATIVO || 'Sim').toLowerCase().indexOf('n') !== 0 };
  });
  var st = lynxLerAba_(ss, LYNX.abaStatus).linhas;
  var alvos = {};
  st.forEach(function (r) {
    var id = String(r.ID_ALVO || '').trim();
    if (!id || !nomes[id] || nomes[id].ativo === false) return;
    var hist = {};
    try { hist = JSON.parse(r.HIST_DIAS_JSON || '{}'); } catch (e) { hist = {}; }
    var dias = Object.keys(hist).sort().reverse();
    var soma = function (n) {
      var ok = Number(r.DIA_OK) || 0, tot = Number(r.DIA_TOTAL) || 0;
      dias.slice(0, n - 1).forEach(function (d) { ok += Number(hist[d][0]) || 0; tot += Number(hist[d][1]) || 0; });
      return tot ? Math.round(ok / tot * 1000) / 10 : null;
    };
    var desde = lynxData_(r.DESDE), ult = lynxData_(r.ULTIMA_VERIFICACAO);
    var lh = [];
    try { lh = JSON.parse(r.LAT_JSON || '[]').slice(-30).map(function (x) { return Math.round(Number(x)); }); } catch (e) { lh = []; }
    // Últimos 30 dias (mais antigo -> hoje): % no ar de cada dia; null = sem leitura.
    var h30 = [];
    for (var di = 29; di >= 0; di--) {
      var dd = Utilities.formatDate(new Date(agora.getTime() - di * 86400000), MON.fuso, 'yyyyMMdd');
      var par = di === 0 ? [Number(r.DIA_OK) || 0, Number(r.DIA_TOTAL) || 0] : hist[dd];
      h30.push(par && Number(par[1]) ? Math.round(Number(par[0]) / Number(par[1]) * 1000) / 10 : null);
    }
    alvos[id] = {
      lh: lh, h30: h30,
      e: String(r.ESTADO || 'SEM_DADOS'), desde: desde ? desde.toISOString() : '', ult: ult ? ult.toISOString() : '',
      lat: r.LATENCIA_MS === '' ? null : Number(r.LATENCIA_MS), perda: Number(r.PERDA_PCT) || 0, det: String(r.DETALHE || '').slice(0, 120),
      up1: Number(r.DIA_TOTAL) ? Math.round((Number(r.DIA_OK) || 0) / Number(r.DIA_TOTAL) * 1000) / 10 : null, up7: soma(7), up30: soma(30)
    };
    // Sem leitura recente = sem dados (sonda parada)
    if (ult && (agora - ult) > LYNX.sondaOfflineMin * 60000 * 2 && alvos[id].e !== 'FORA_HORARIO') alvos[id].e = 'SEM_DADOS';
  });
  var sondas = lynxLerAba_(ss, LYNX.abaSondas).linhas.filter(function (s) { return s.SONDA_ID; }).map(function (s) {
    var ult = lynxData_(s.ULTIMO_CONTATO);
    var min = ult ? Math.round((agora - ult) / 60000) : null;
    return { id: String(s.SONDA_ID), loja: String(s.LOJA || ''), host: String(s.HOSTNAME || ''), ip: String(s.IP_LOCAL || ''),
      versao: String(s.VERSAO || ''), ult: ult ? ult.toISOString() : '', alvos: Number(s.ALVOS) || 0, fora: Number(s.FORA) || 0,
      ciclo: Number(s.DURACAO_SEG) || null,
      online: min !== null && min <= LYNX.sondaOfflineMin, rec: lynxRecursos_(empresaId, String(s.SONDA_ID)) };
  });
  // Grava só se mudou algo que importa (estado, sondas on/off) ou a cada 15 min.
  var assinatura = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify({
    a: Object.keys(alvos).sort().map(function (k) { return k + alvos[k].e; }),
    s: sondas.map(function (s) { return s.id + s.online + s.fora + s.versao; }),
    // Recursos mudam aos poucos: grava quando um disco ou a RAM muda de faixa (5%) ou na batida de 15 min.
    r: sondas.map(function (s) {
      var x = s.rec || {};
      return (x.discos || []).map(function (d) { return d.u + Math.floor((d.livreGB / (d.totalGB || 1)) * 20); }).join(',') +
        '|' + (x.ramTotalMB ? Math.floor((1 - x.ramLivreMB / x.ramTotalMB) * 20) : '');
    })
  })));
  var ultimaGrav = lynxData_(cfg.estadoEm);
  if (assinatura !== cfg.estadoAssinatura || !ultimaGrav || (agora - ultimaGrav) > LYNX.batidaMin * 60000) {
    fsSet_(base + '/lynx/estado', { atualizadoEm: agora, alvos: alvos, sondas: sondas }, false);
    mudou.estadoAssinatura = assinatura;
    mudou.estadoEm = agora;
  }

  // 3) Eventos novos
  var novosEventos = [];
  var abaEv = ss.getSheetByName(LYNX.abaEventos);
  if (abaEv) {
    var ultimaLinha = abaEv.getLastRow();
    var desdeLinha = Number(cfg.ultimaLinhaEvento);
    if (!desdeLinha || desdeLinha > ultimaLinha) desdeLinha = Math.max(1, ultimaLinha - 50); // primeira vez: traz os 50 últimos
    if (ultimaLinha > desdeLinha) {
      var ate = Math.min(ultimaLinha, desdeLinha + LYNX.eventosPorVez);
      var cab = lynxCab_(abaEv);
      abaEv.getRange(desdeLinha + 1, 1, ate - desdeLinha, cab.length).getValues().forEach(function (l, i) {
        var o = {}; cab.forEach(function (c, j) { o[c] = l[j]; });
        var q = lynxData_(o.DATA_HORA);
        if (!q || !o.ID_ALVO) return;
        novosEventos.push({ quando: q, alvoId: String(o.ID_ALVO), nome: String(o.NOME || ''), categoria: String(o.CATEGORIA || ''), loja: String(o.LOJA || ''),
          criticidade: String(o.CRITICIDADE || 'MEDIA').toUpperCase(), de: String(o.DE || ''), para: String(o.PARA || ''), detalhe: String(o.DETALHE || ''),
          duracaoMin: o.DURACAO_MIN === '' ? null : Number(o.DURACAO_MIN) });
        fsSet_(base + '/lynxEventos/ev' + (desdeLinha + 1 + i), {
          quando: q, alvoId: String(o.ID_ALVO), nome: String(o.NOME || ''), categoria: String(o.CATEGORIA || ''), loja: String(o.LOJA || ''),
          criticidade: String(o.CRITICIDADE || 'MEDIA'), de: String(o.DE || ''), para: String(o.PARA || ''), detalhe: String(o.DETALHE || '').slice(0, 200),
          duracaoMin: o.DURACAO_MIN === '' ? null : Number(o.DURACAO_MIN)
        }, false);
      });
      mudou.ultimaLinhaEvento = ate;
    }
  }
  // 3b) Alertas (L3): chamado no APIS e avisos por e-mail/celular conforme a criticidade
  if (novosEventos.length && cfg.alertas && cfg.alertas.ativo) {
    try { lynxAlertas_(empresaId, cfg, novosEventos, ss, mudou); }
    catch (eA) { Logger.log('LYNX alertas ' + empresaId + ': ' + eA); mudou.alertasErro = String(eA.message || eA).slice(0, 200); }
  }

  // 4) UniFi pela nuvem da Ubiquiti (se a gestão ligou a chave da Site Manager API)
  try { lynxUnifi_(empresaId, cfg, mudou, agora); }
  catch (eU) { mudou.unifiErro = String(eU.message || eU).slice(0, 200); }

  // 5) Teste de velocidade automático (Ajustes S2)
  try { lynxVelAuto_(empresaId, cfg, sondas, agora, mudou); }
  catch (eV) { Logger.log('LYNX velocidade automática ' + empresaId + ': ' + eV); }
  mudou.sincEm = agora;
  mudou.erro = '';
  fsSet_(base + '/lynx/config', mudou, true);
}

/* ---------- UniFi Site Manager API (api.ui.com) ----------
 * A chave fica só nas propriedades do robô (nunca no Firestore). Somente leitura.
 * Grava empresas/{e}/lynx/unifi = { em, consoles, sites: [{ nome, host, contagens }], aparelhos: [{ n, ip, mac, mod, linha, st, v, upd, host }] }
 * quando algo muda (status/firmware) ou na batida de 15 min. */
var UNIFI = { base: 'https://api.ui.com/v1/' };
function lynxUnifiChave_(empresaId) {
  return PropertiesService.getScriptProperties().getProperty('lxunifi:' + empresaId) || '';
}
function lynxUnifiGet_(chave, caminho) {
  var r = UrlFetchApp.fetch(UNIFI.base + caminho, { headers: { 'X-API-Key': chave, Accept: 'application/json' }, muteHttpExceptions: true });
  var cod = r.getResponseCode();
  if (cod === 401 || cod === 403) throw new Error('Chave da UniFi recusada (' + cod + '). Gere outra em unifi.ui.com > API.');
  if (cod === 429) throw new Error('UniFi pediu para esperar (limite de consultas). Tenta de novo no próximo ciclo.');
  if (cod !== 200) throw new Error('UniFi respondeu ' + cod + '.');
  return JSON.parse(r.getContentText());
}
function lynxUnifiTodos_(chave, caminho) {
  var lista = [], token = '', voltas = 0;
  do {
    var j = lynxUnifiGet_(chave, caminho + (caminho.indexOf('?') === -1 ? '?' : '&') + 'pageSize=200' + (token ? '&nextToken=' + encodeURIComponent(token) : ''));
    lista = lista.concat(Array.isArray(j.data) ? j.data : []);
    token = j.nextToken || '';
  } while (token && ++voltas < 10);
  return lista;
}
function lynxUnifi_(empresaId, cfg, mudou, agora) {
  var chave = lynxUnifiChave_(empresaId);
  if (!chave) return;
  var hosts = {};
  var aparelhos = [];
  lynxUnifiTodos_(chave, 'devices').forEach(function (h) {
    hosts[h.hostId] = String(h.hostName || '');
    (h.devices || []).forEach(function (d) {
      aparelhos.push({ n: String(d.name || d.mac || '').slice(0, 80), ip: String(d.ip || '').slice(0, 45), mac: String(d.mac || '').slice(0, 20),
        mod: String(d.shortname || d.model || '').slice(0, 40), linha: String(d.productLine || '').slice(0, 20), st: String(d.status || '').toLowerCase().slice(0, 20),
        v: String(d.version || '').slice(0, 30), upd: !!d.updateAvailable || String(d.firmwareStatus || '') === 'updateAvailable', console: !!d.isConsole,
        host: String(h.hostName || '').slice(0, 60), desde: String(d.startupTime || '').slice(0, 30) });
    });
  });
  var sites = [];
  try {
    lynxUnifiTodos_(chave, 'sites').forEach(function (s) {
      var c = (s.statistics && s.statistics.counts) || {}, cont = {};
      Object.keys(c).forEach(function (k) { if (typeof c[k] === 'number') cont[k] = c[k]; });
      var meta = s.meta || {};
      sites.push({ id: String(s.siteId || ''), nome: String(meta.desc || meta.name || s.siteId || '').slice(0, 60), host: hosts[s.hostId] || '', contagens: cont });
    });
  } catch (eS) { Logger.log('UniFi sites: ' + eS); }
  aparelhos.sort(function (a, b) { return a.n.localeCompare(b.n); });
  var assinatura = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify({
    a: aparelhos.map(function (d) { return d.mac + d.st + d.v + d.upd; }),
    s: sites.map(function (x) { return x.id + (x.contagens.offlineDevice || 0); })
  })));
  var ultima = lynxData_(cfg.unifiEstadoEm);
  if (assinatura !== cfg.unifiAssinatura || !ultima || (agora - ultima) > LYNX.batidaMin * 60000) {
    fsSet_('empresas/' + empresaId + '/lynx/unifi', { em: agora, aparelhos: aparelhos, sites: sites }, false);
    mudou.unifiAssinatura = assinatura;
    mudou.unifiEstadoEm = agora;
  }
  mudou.unifiErro = '';
}

/** Reescreve a aba de alvos com o cadastro do APIS (a sonda lê dali). */
function lynxEscreverAlvos_(ss, lista) {
  var aba = ss.getSheetByName(LYNX.abaAlvos) || ss.insertSheet(LYNX.abaAlvos);
  var agora = new Date();
  var linhas = lista.filter(function (a) { return a.host; }).map(function (a) {
    return [a._id, a.nome || '', a.categoria || 'OUTRO', a.lojaDona || a.loja || '', a.loja || '', a.host, a.metodo || 'PING',
      a.metodo === 'TCP' ? (Number(a.porta) || '') : '', a.criticidade || 'MEDIA', a.horario || '24x7', Number(a.limiteMs) || '',
      a.ativo === false ? 'Não' : 'Sim', 'APIS', a.referencia || '', a.obs || '', a.criadoEm || '', agora, a.atualizadoPor || ''];
  });
  aba.clearContents();
  aba.getRange(1, 1, 1, LYNX.cabAlvos.length).setValues([LYNX.cabAlvos]);
  if (linhas.length) aba.getRange(2, 1, linhas.length, LYNX.cabAlvos.length).setValues(linhas);
  SpreadsheetApp.flush();
}

/* ===================================================================
 * LYNX L3 — alertas (08/12/2026)
 * lynx/config.alertas = { ativo, departamentoId, departamentoNome, acoes: { ALTA: 'chamado', MEDIA: 'aviso', BAIXA: 'nada' } }
 * (gravado pelo robô, op 'alertas'). Alvo caiu (-> DOWN):
 *   'chamado': abre chamado crítico no departamento (avisa na hora, e-mail + celular); se já houver um aberto, só anota.
 *   'aviso'  : e-mail + celular para quem recebe chamados no departamento, respeitando a jornada.
 * Voltou (DOWN -> OK/DEGRADADO): anota no chamado e marca como Resolvido; no 'aviso', avisa que voltou.
 * Muitas quedas da mesma loja no mesmo ciclo (VPN/link caiu) viram UM chamado da loja.
 * Chamados abertos pelo LYNX ficam em lynx/config.alertasAbertos { alvoId: { id, numero } }.
 * =================================================================== */
var LYNX_AL = { remetente: { email: 'lynx@axiasuporte.com.br', nome: 'LYNX (monitoramento)' }, agrupar: 5, maxPorCiclo: 10, idadeMaxMin: 30 };

/** Incrementa um contador no Firestore e devolve o valor novo (atômico). */
function fsIncrementar_(caminho, campo) {
  var nome = 'projects/' + MON.projectId + '/databases/(default)/documents/' + caminho;
  var r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/projects/' + MON.projectId + '/databases/(default)/documents:commit', {
    method: 'post', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ writes: [{ transform: { document: nome, fieldTransforms: [{ fieldPath: campo, increment: { integerValue: '1' } }] } }] })
  });
  if (r.getResponseCode() !== 200) throw new Error('Contador ' + caminho + ': ' + r.getResponseCode());
  var j = JSON.parse(r.getContentText());
  var t = j.writeResults && j.writeResults[0] && j.writeResults[0].transformResults && j.writeResults[0].transformResults[0];
  return Number(t && (t.integerValue || t.doubleValue));
}
/** Cria um documento com id automático e devolve o id. */
function fsCriar_(colecao, obj) {
  var r = UrlFetchApp.fetch(fsBase_() + '/' + colecao, {
    method: 'post', contentType: 'application/json', headers: fsHeaders_(), muteHttpExceptions: true,
    payload: JSON.stringify({ fields: para_({}, obj).mapValue.fields })
  });
  if (r.getResponseCode() !== 200) throw new Error('Criar em ' + colecao + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 150));
  return JSON.parse(r.getContentText()).name.split('/').pop();
}
function lynxHora_(d) { return Utilities.formatDate(d, MON.fuso, 'dd/MM HH:mm'); }

function lynxAlertas_(empresaId, cfg, eventos, ss, mudou) {
  var al = cfg.alertas || {};
  var acoes = al.acoes || { ALTA: 'chamado', MEDIA: 'aviso', BAIXA: 'nada' };
  var depId = String(al.departamentoId || '');
  var dep = depId ? fsGet_('empresas/' + empresaId + '/departamentos/' + depId) : null;
  if (!dep) throw new Error('Departamento dos alertas não encontrado. Escolha em LYNX > Configuração > Alertas.');
  dep._id = depId;
  var abertos = JSON.parse(JSON.stringify(cfg.alertasAbertos || {}));
  var antes = JSON.stringify(abertos);
  var agora = new Date();
  var detalhes = {};
  lynxLerAba_(ss, LYNX.abaAlvos).linhas.forEach(function (a) { if (a.ID_ALVO) detalhes[String(a.ID_ALVO)] = a; });
  var emp = fsGet_('empresas/' + empresaId) || {};
  var recentes = eventos.filter(function (ev) { return (agora - ev.quando) <= LYNX_AL.idadeMaxMin * 60000; });
  var acaoDe = function (ev) { return acoes[ev.criticidade] || 'nada'; };

  // Quedas: agrupa por loja quando muitas caem juntas
  var quedas = recentes.filter(function (ev) { return ev.para === 'DOWN' && acaoDe(ev) !== 'nada'; });
  var porLoja = {};
  quedas.forEach(function (ev) { (porLoja[ev.loja] = porLoja[ev.loja] || []).push(ev); });
  var criados = 0;
  Object.keys(porLoja).forEach(function (loja) {
    var lista = porLoja[loja];
    if (lista.length >= LYNX_AL.agrupar) {
      var chaveL = 'LOJA:' + loja;
      if (abertos[chaveL] && lynxChamadoAberto_(empresaId, abertos[chaveL].id)) return;
      var r = lynxAbrirChamado_(empresaId, emp, dep, {
        titulo: '[LYNX] ' + loja + ': ' + lista.length + ' equipamentos fora do ar',
        texto: 'O LYNX detectou ' + lista.length + ' equipamentos de ' + loja + ' fora do ar ao mesmo tempo (' + lynxHora_(lista[0].quando) + '). '
          + 'Pode ser queda do link, da VPN ou de energia na loja.\n\n' + lista.map(function (ev) {
            var d = detalhes[ev.alvoId] || {};
            return '- ' + ev.nome + ' (' + (d.HOST || '') + ', ' + ev.categoria + ')';
          }).join('\n'),
        loja: loja
      });
      abertos[chaveL] = r; criados++;
      lista.forEach(function (ev) { abertos[ev.alvoId] = r; });
      return;
    }
    lista.forEach(function (ev) {
      var d = detalhes[ev.alvoId] || {};
      var texto = ev.nome + ' (' + ev.categoria + ', criticidade ' + ev.criticidade.toLowerCase() + ') está fora do ar desde ' + lynxHora_(ev.quando) + '.\n'
        + 'Loja: ' + ev.loja + '\nEndereço testado: ' + (d.METODO || 'PING') + ' ' + (d.HOST || '') + (d.PORTA ? ':' + d.PORTA : '')
        + '\nTestado pela sonda de: ' + (d.SONDA_LOJA || ev.loja) + (ev.detalhe ? '\nDetalhe: ' + ev.detalhe : '');
      if (acaoDe(ev) === 'chamado') {
        var atual = abertos[ev.alvoId];
        if (atual && lynxChamadoAberto_(empresaId, atual.id)) {
          lynxNota_(empresaId, atual.id, 'Caiu de novo em ' + lynxHora_(ev.quando) + '. ' + (ev.detalhe || ''), 'novo');
          return;
        }
        if (criados >= LYNX_AL.maxPorCiclo) return;
        abertos[ev.alvoId] = lynxAbrirChamado_(empresaId, emp, dep, { titulo: '[LYNX] ' + ev.nome + ' fora do ar', texto: texto, loja: ev.loja });
        criados++;
      } else {
        lynxAvisar_(empresaId, emp, dep, ev.nome + ' fora do ar', texto, 'lx-' + ev.alvoId, false);
      }
    });
  });

  // Voltas
  recentes.filter(function (ev) { return ev.de === 'DOWN' && (ev.para === 'OK' || ev.para === 'DEGRADADO'); }).forEach(function (ev) {
    var atual = abertos[ev.alvoId];
    var txt = ev.nome + ' voltou ao ar em ' + lynxHora_(ev.quando) + (ev.duracaoMin !== null ? ' (ficou fora ' + ev.duracaoMin + ' min)' : '') + '.';
    if (atual) {
      delete abertos[ev.alvoId];
      var aindaUsado = Object.keys(abertos).some(function (k) { return abertos[k] && abertos[k].id === atual.id; });
      if (!aindaUsado) Object.keys(abertos).forEach(function (k) { if (k.indexOf('LOJA:') === 0 && abertos[k].id === atual.id) delete abertos[k]; });
      if (lynxChamadoAberto_(empresaId, atual.id)) lynxNota_(empresaId, atual.id, txt + (aindaUsado ? '' : ' Tudo voltou: chamado marcado como resolvido.'), aindaUsado ? null : 'resolvido');
    } else if (acaoDe(ev) === 'aviso') {
      lynxAvisar_(empresaId, emp, dep, ev.nome + ' voltou ao ar', txt, 'lx-' + ev.alvoId, false);
    }
  });
  if (JSON.stringify(abertos) !== antes) mudou.alertasAbertos = abertos;
  mudou.alertasErro = '';
}
function lynxChamadoAberto_(empresaId, chamadoId) {
  var c = chamadoId ? fsGet_('empresas/' + empresaId + '/chamados/' + chamadoId) : null;
  return !!(c && (CH_ABERTOS.indexOf(c.status) !== -1));
}
function lynxAbrirChamado_(empresaId, emp, dep, x) {
  var numero = fsIncrementar_('empresas/' + empresaId + '/contadores/chamados', 'valor');
  var agora = new Date();
  var participantes = unicos_([LYNX_AL.remetente.email].concat(dep.integrantes || []));
  var c = {
    numero: numero, titulo: x.titulo.slice(0, 140), descricao: x.texto, status: 'novo', prioridade: 'critica', prazoEm: new Date(agora.getTime() + 4 * 3600000),
    departamentoId: dep._id || '', departamentoNome: dep.nome || '', categoria: 'LYNX', assunto: 'Equipamento fora do ar',
    unidadeId: '', unidadeNome: x.loja || '', solicitante: LYNX_AL.remetente, responsavel: null, participantes: participantes,
    campos: [], etiquetas: [], apoios: [], apoioEmails: [], seguidores: [], tempoStatus: {}, statusDesde: agora,
    criadoEm: agora, atualizadoEm: agora, ultimaMensagemEm: agora, ultimaMensagemPor: LYNX_AL.remetente.email, qtdMensagens: 1, qtdAnexos: 0, origem: 'lynx'
  };
  var id = fsCriar_('empresas/' + empresaId + '/chamados', c);
  fsCriar_('empresas/' + empresaId + '/chamados/' + id + '/mensagens', { autor: LYNX_AL.remetente, tipo: 'mensagem', texto: x.texto, anexos: [], quando: agora });
  try { enviarAviso_(integrantesDep_(empresaId, dep._id), empresaId, id, c, emp.nome || empresaId, 'Alerta', x.titulo.replace(/^\[LYNX\] /, ''), x.texto); }
  catch (e) { Logger.log('LYNX aviso do chamado: ' + e); }
  return { id: id, numero: numero };
}
function lynxNota_(empresaId, chamadoId, texto, novoStatus) {
  var agora = new Date();
  var caminho = 'empresas/' + empresaId + '/chamados/' + chamadoId;
  fsCriar_(caminho + '/mensagens', { autor: LYNX_AL.remetente, tipo: 'evento', texto: texto, anexos: [], quando: agora });
  var upd = { atualizadoEm: agora, ultimaMensagemEm: agora, ultimaMensagemPor: LYNX_AL.remetente.email };
  if (novoStatus) { upd.status = novoStatus; upd.statusDesde = agora; }
  fsSet_(caminho, upd, true);
}
function lynxAvisar_(empresaId, emp, dep, titulo, texto, tag, urgente) {
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0A1C2E;font-size:14px;line-height:1.5">'
    + '<p style="margin:0;color:#5B6B7B;font-size:12px">' + esc_(emp.nome || empresaId) + ' · LYNX</p>'
    + '<h2 style="font-size:18px;margin:4px 0 12px">' + esc_(titulo) + '</h2>'
    + '<div style="margin:0 0 16px;white-space:pre-wrap">' + esc_(texto) + '</div>'
    + '<p style="margin:0 0 20px"><a href="' + MAIL.apis + '#lynx" style="display:inline-block;background:#2BC4C4;color:#0A1C2E;padding:10px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Abrir o LYNX</a></p></div>';
  integrantesDep_(empresaId, dep._id).forEach(function (email) {
    var perfil = fsGet_('usuarios/' + email);
    if (!perfil || perfil.ativo !== true) return;
    entregar_(empresaId, email, perfil, { tipo: 'lynx', urgente: !!urgente,
      push: { titulo: 'LYNX: ' + titulo, corpo: texto.split('\n')[0].slice(0, 140), link: '/apis/#lynx', tag: tag },
      mail: { assunto: '[LYNX] ' + titulo, html: html } });
  });
}

/** APIS -> robô: { acao: 'lynx', op: 'importar' | 'sincronizar', empresaId, idToken }. Só a gestão. */
function lynxAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo. (' + lynxPorqueLogin_(String(b.idToken || '')) + ')' };
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  var gestor = u.papel === 'admin' || (u.papel === 'master' && u.empresaId === empresaId && modulosDoUsuario_(u).indexOf('lynx') !== -1);
  if (!gestor) return { ok: false, erro: 'Só a gestão do LYNX faz isso.' };
  var caminho = 'empresas/' + empresaId + '/lynx/config';
  var cfg = fsGet_(caminho);
  // Cliente novo (sem SigaTI): cria a planilha de monitoramento da empresa no Drive da Axia.
  if (b.op === 'preparar') {
    if (cfg && cfg.planilhaId) return { ok: true, jaExistia: true };
    tatuCriarPlanilha_(empresaId);
    return { ok: true, criada: true };
  }
  if (!cfg || !cfg.planilhaId) return { ok: false, erro: 'O LYNX desta empresa ainda não foi ativado.' };
  if (b.op === 'sincronizar') {
    lynxSincEmpresa_(empresaId, cfg);
    return { ok: true };
  }
  if (b.op === 'velocidade') {
    var atual = lynxVelPedido_(empresaId);
    if (atual && (atual.status === 'aguardando' || atual.status === 'testando') && Date.now() - new Date(atual.em).getTime() < TATU.velExpiraMin * 60000) {
      return { ok: true, jaPedido: true, pedido: atual };
    }
    var ped = { id: 'v' + Date.now().toString(36), por: u.email, em: new Date().toISOString(), status: 'aguardando', loja: String(b.loja || '').slice(0, 80) };
    lynxVelGravarPedido_(empresaId, ped);
    return { ok: true, pedido: ped };
  }
  if (b.op === 'alertas') {
    var a = b.alertas || {};
    var depA = String(a.departamentoId || '').replace(/[^A-Za-z0-9_-]/g, '');
    var d = depA ? fsGet_('empresas/' + empresaId + '/departamentos/' + depA) : null;
    if (a.ativo && !d) return { ok: false, erro: 'Escolha o departamento que recebe os alertas.' };
    var ok = ['chamado', 'aviso', 'nada'];
    var acoesA = {};
    ['ALTA', 'MEDIA', 'BAIXA'].forEach(function (k) { acoesA[k] = ok.indexOf((a.acoes || {})[k]) !== -1 ? a.acoes[k] : (k === 'ALTA' ? 'chamado' : k === 'MEDIA' ? 'aviso' : 'nada'); });
    fsSet_(caminho, { alertas: { ativo: !!a.ativo, departamentoId: depA, departamentoNome: d ? String(d.nome || '') : '', acoes: acoesA, por: u.email, em: new Date().toISOString() }, alertasErro: '' }, true);
    return { ok: true };
  }
  if (b.op === 'unifiChave') {
    var chave = String(b.chave || '').trim();
    if (!/^[A-Za-z0-9_\-]{16,200}$/.test(chave)) return { ok: false, erro: 'Chave inválida. Copie a chave inteira gerada em unifi.ui.com > API.' };
    var teste;
    try { teste = lynxUnifiTodos_(chave, 'devices'); } catch (eK) { return { ok: false, erro: String(eK.message || eK) }; }
    var n = 0; teste.forEach(function (h) { n += (h.devices || []).length; });
    PropertiesService.getScriptProperties().setProperty('lxunifi:' + empresaId, chave);
    fsSet_(caminho, { unifiLigado: true, unifiPor: u.email, unifiLigadoEm: new Date(), unifiErro: '', unifiAssinatura: '' }, true);
    lynxSincEmpresa_(empresaId, fsGet_(caminho));
    return { ok: true, aparelhos: n };
  }
  if (b.op === 'unifiRemover') {
    PropertiesService.getScriptProperties().deleteProperty('lxunifi:' + empresaId);
    fsSet_(caminho, { unifiLigado: false, unifiPor: u.email, unifiLigadoEm: new Date(), unifiErro: '' }, true);
    fsDelete_('empresas/' + empresaId + '/lynx/unifi');
    return { ok: true };
  }
  if (b.op === 'velocidadeAuto') {
    var va = b.velAuto || {};
    var hs = (Array.isArray(va.horarios) ? va.horarios : []).map(function (h) { return String(h || '').trim(); })
      .filter(function (h) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(h); });
    hs = hs.filter(function (h, i) { return hs.indexOf(h) === i; }).sort();
    if (va.ativo && hs.length < 4) return { ok: false, erro: 'Informe pelo menos 4 horários (formato 07:00).' };
    if (hs.length > 12) return { ok: false, erro: 'No máximo 12 horários por dia.' };
    fsSet_(caminho, { velAuto: { ativo: !!va.ativo, horarios: hs.length ? hs : TATU.velAutoPadrao.slice(), por: u.email, em: new Date().toISOString() } }, true);
    return { ok: true };
  }
  if (b.op === 'velocidadeCancelar') {
    var pc = lynxVelPedido_(empresaId);
    if (pc && (pc.status === 'aguardando' || pc.status === 'testando')) { pc.status = 'cancelado'; pc.fimEm = new Date().toISOString(); lynxVelGravarPedido_(empresaId, pc); }
    return { ok: true };
  }
  if (b.op === 'importar') {
    var ss = SpreadsheetApp.openById(cfg.planilhaId);
    var linhas = lynxLerAba_(ss, LYNX.abaAlvos).linhas;
    var n = 0;
    linhas.forEach(function (a) {
      var id = String(a.ID_ALVO || '').trim().replace(/[^A-Za-z0-9_-]/g, '-');
      if (!id || !String(a.HOST || '').trim()) return;
      var metodo = String(a.METODO || 'PING').toUpperCase();
      fsSet_('empresas/' + empresaId + '/lynxAlvos/' + id, {
        nome: String(a.NOME || id).slice(0, 80), categoria: String(a.CATEGORIA || 'OUTRO').toUpperCase(),
        loja: String(a.SONDA_LOJA || a.LOJA || ''), lojaDona: String(a.LOJA || a.SONDA_LOJA || ''), host: String(a.HOST).trim(), metodo: ['PING', 'TCP', 'HTTP'].indexOf(metodo) === -1 ? 'PING' : metodo,
        porta: Number(a.PORTA) || null, criticidade: String(a.CRITICIDADE || 'MEDIA').toUpperCase(), horario: String(a.HORARIO || '24x7').toUpperCase() === 'COMERCIAL' ? 'COMERCIAL' : '24x7',
        limiteMs: Number(a.LIMITE_LATENCIA_MS) || null, ativo: String(a.ATIVO || 'Sim').toLowerCase().indexOf('n') !== 0,
        referencia: String(a.REFERENCIA || ''), obs: String(a.OBSERVACOES || ''), origem: 'sigati',
        atualizadoEm: new Date(), atualizadoPor: u.email
      }, true);
      n++;
    });
    // A planilha já tem esses alvos: marca como sincronizado para não reescrever à toa.
    var v = 'imp-' + Date.now();
    fsSet_(caminho, { alvosVersao: v, alvosSincVersao: v, importadoEm: new Date(), importadoPor: u.email }, true);
    lynxSincEmpresa_(empresaId, fsGet_(caminho));
    return { ok: true, importados: n };
  }
  return { ok: false, erro: 'Operação inválida.' };
}

/** Diagnóstico curto de por que o login não foi aceito (sem expor dados). */
function lynxPorqueLogin_(idToken) {
  if (!idToken) return 'sem token';
  try {
    var r = UrlFetchApp.fetch(ADM.idtk + 'accounts:lookup?key=' + ADM.apiKey, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ idToken: idToken })
    });
    if (r.getResponseCode() !== 200) return 'lookup ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 120).replace(/\s+/g, ' ');
    var u = (JSON.parse(r.getContentText()).users || [])[0];
    if (!u) return 'sem usuário';
    if (!u.emailVerified) return 'e-mail não verificado';
    if (u.disabled) return 'conta desativada';
    var rr = UrlFetchApp.fetch(fsBase_() + '/usuarios/' + String(u.email).toLowerCase(), { headers: fsHeaders_(), muteHttpExceptions: true });
    if (rr.getResponseCode() !== 200) return 'perfil ' + rr.getResponseCode() + ' ' + rr.getContentText().slice(0, 160).replace(/\s+/g, ' ');
    var perfil = fsGet_('usuarios/' + String(u.email).toLowerCase());
    if (!perfil) return 'perfil não lido';
    if (perfil.ativo !== true) return 'perfil inativo';
    return 'ok?';
  } catch (e) { return 'erro ' + String(e.message || e).slice(0, 120); }
}

/* ===================================================================
 * LYNX — coletor da Axia para as sondas Tatu de qualquer cliente (07/12/2026)
 * A sonda manda (sem login Google) { schema: 1, tipo: 'sonda_config' | 'sonda_resultados', token: 'lnx_...', sondaId, ... }.
 * Token: gerado no APIS (LYNX > Configuração); no Firestore só fica o hash: lynxTokens/{sha256} { empresaId, loja, ativo }.
 * Os dados vão para a planilha de monitoramento da empresa (empresas/{e}/lynx/config.planilhaId), no mesmo formato
 * do SigaTI_Coletor (abas DB_Monitor_*), e o lynxSincronizar leva para o APIS. Sem a planilha, o robô cria uma.
 * Mesmas regras do coletor do SigaTI: DOWN depois de 2 falhas seguidas; DEGRADADO acima do limite de latência
 * ou com perda >= 34%; horário COMERCIAL fora do horário = FORA_HORARIO (não conta no uptime).
 * =================================================================== */
var TATU = {
  falhasParaDown: 2, latenciaPadrao: 300, histDias: 35, histLat: 30, intervaloSeg: 120, freqMinSeg: 50,
  comercial: { 1: [7, 19], 2: [7, 19], 3: [7, 19], 4: [7, 19], 5: [7, 19], 6: [7, 13] },
  cabStatus: ['ID_ALVO', 'ESTADO', 'DESDE', 'ULTIMA_VERIFICACAO', 'LATENCIA_MS', 'PERDA_PCT', 'FALHAS_SEGUIDAS', 'DETALHE', 'SONDA_ID', 'DIA', 'DIA_OK', 'DIA_TOTAL', 'HIST_DIAS_JSON', 'LAT_JSON'],
  cabEventos: ['DATA_HORA', 'ID_ALVO', 'NOME', 'CATEGORIA', 'LOJA', 'CRITICIDADE', 'DE', 'PARA', 'DETALHE', 'DURACAO_MIN'],
  cabSondas: ['SONDA_ID', 'LOJA', 'HOSTNAME', 'IP_LOCAL', 'VERSAO', 'ULTIMO_CONTATO', 'ALVOS', 'FORA', 'DURACAO_SEG', 'TOKEN_ID', 'PRIMEIRO_CONTATO'],
  // Versão atual do Tatu publicada no site (/tatu/Tatu.ps1). A sonda 1.1+ se atualiza sozinha conferindo este SHA-256.
  atual: { versao: 'Tatu 1.1.2', url: 'https://www.axiasuporte.com.br/tatu/Tatu.ps1', sha256: '6a4cdeb5e50a1eccd6e04f6597edb240b66865d5fcd93648ecd4ac688590a713' },
  // Ajustes S2 (14/12): teste de velocidade automático. Padrão: 4 vezes ao dia, em todas as lojas com Tatu 1.1+ online.
  velAutoPadrao: ['07:00', '11:00', '15:00', '19:00'], velAutoJanelaMin: 60,
  velHist: 30, velExpiraMin: 12, cabVelocidade: ['DATA_HORA', 'PEDIDO', 'PEDIDO_POR', 'SONDA_ID', 'LOJA', 'HOSTNAME', 'IP_PUBLICO', 'OPERADORA', 'LINK', 'DOWNLOAD_MBPS', 'UPLOAD_MBPS', 'PING_MS', 'JITTER_MS', 'PERDA_PCT', 'DURACAO_SEG', 'ERRO']
};

function tatuHash_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function tatuNorm_(t) {
  return String(t || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
}
function tatuSanear_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date || typeof v === 'number') return v;
  var t = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, 300);
  return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;
}

/** Valida o token (30 min em cache): devolve { empresaId, loja, id } ou null. */
function tatuToken_(token) {
  if (!/^lnx_[A-Za-z0-9_\-]{30,100}$/.test(token)) return null;
  var h = tatuHash_(token);
  var cache = CacheService.getScriptCache();
  var c = cache.get('tok:' + h);
  if (c) return c === '-' ? null : JSON.parse(c);
  var d = fsGet_('lynxTokens/' + h);
  var info = d && d.ativo !== false && d.empresaId && d.loja ? { empresaId: String(d.empresaId), loja: String(d.loja), id: h.slice(0, 12) } : null;
  cache.put('tok:' + h, info ? JSON.stringify(info) : '-', 1800);
  return info;
}

/** Planilha de monitoramento da empresa (cria se não houver). */
function tatuPlanilha_(empresaId) {
  var caminho = 'empresas/' + empresaId + '/lynx/config';
  var cache = CacheService.getScriptCache();
  var id = cache.get('lxss:' + empresaId);
  if (!id) {
    var cfg = fsGet_(caminho) || {};
    id = cfg.planilhaId || '';
    if (!id) id = tatuCriarPlanilha_(empresaId);
    cache.put('lxss:' + empresaId, id, 21600);
  }
  return SpreadsheetApp.openById(id);
}
function tatuCriarPlanilha_(empresaId) {
  var emp = fsGet_('empresas/' + empresaId) || {};
  var ss = SpreadsheetApp.create('LYNX - ' + (emp.nome || empresaId) + ' (monitoramento)');
  var pasta = subpasta_(pastaRaizAnexos_(), 'LYNX');
  DriveApp.getFileById(ss.getId()).moveTo(pasta);
  tatuAba_(ss, LYNX.abaAlvos, LYNX.cabAlvos);
  tatuAba_(ss, LYNX.abaStatus, TATU.cabStatus);
  tatuAba_(ss, LYNX.abaEventos, TATU.cabEventos);
  tatuAba_(ss, LYNX.abaSondas, TATU.cabSondas);
  var primeira = ss.getSheets()[0];
  if (ss.getSheets().length > 4 && primeira.getLastRow() === 0) ss.deleteSheet(primeira);
  var v = 'novo-' + Date.now();
  fsSet_('empresas/' + empresaId + '/lynx/config', { planilhaId: ss.getId(), importadoEm: new Date(), importadoPor: 'robô (planilha criada)', alvosVersao: v, alvosSincVersao: '' }, true);
  return ss.getId();
}
function tatuAba_(ss, nome, cab) {
  var aba = ss.getSheetByName(nome) || ss.insertSheet(nome);
  if (aba.getLastRow() === 0) aba.getRange(1, 1, 1, cab.length).setValues([cab]);
  return aba;
}

function tatuAlvosDaLoja_(ss, loja) {
  var cache = CacheService.getScriptCache();
  var k = 'lxcfg:' + ss.getId().slice(0, 20) + ':' + tatuHash_(tatuNorm_(loja)).slice(0, 16);
  var c = cache.get(k);
  if (c) return JSON.parse(c);
  var alvo = tatuNorm_(loja);
  var lista = lynxLerAba_(ss, LYNX.abaAlvos).linhas.filter(function (a) {
    var metodo = String(a.METODO || 'PING').toUpperCase();
    if (!String(a.ID_ALVO || '').trim() || !String(a.HOST || '').trim()) return false;
    if (String(a.ATIVO || 'Sim').toLowerCase().indexOf('n') === 0) return false;
    if (['PING', 'TCP', 'HTTP'].indexOf(metodo) === -1) return false;
    if (metodo === 'TCP' && !(Number(a.PORTA) > 0)) return false;
    if (metodo === 'HTTP' && !/^https?:\/\//i.test(String(a.HOST))) return false;
    return tatuNorm_(a.SONDA_LOJA || a.LOJA) === alvo;
  });
  var cfg = { versao: tatuHash_(JSON.stringify(lista.map(function (a) { return [a.ID_ALVO, a.HOST, a.METODO, a.PORTA, a.LIMITE_LATENCIA_MS, a.HORARIO]; }))).slice(0, 12), alvos: lista };
  try { cache.put(k, JSON.stringify(cfg), 120); } catch (e) { }
  return cfg;
}

function tatuDentroComercial_(d) {
  var dia = Number(Utilities.formatDate(d, MON.fuso, 'u')) % 7;
  var f = TATU.comercial[dia];
  if (!f) return false;
  var h = Number(Utilities.formatDate(d, MON.fuso, 'H')) + Number(Utilities.formatDate(d, MON.fuso, 'm')) / 60;
  return h >= f[0] && h < f[1];
}

function tatuReceber_(b) {
  var info = tatuToken_(String(b.token || ''));
  if (!info) return { sucesso: false, erro: 'Token inválido ou revogado.' };
  var sondaId = String(b.sondaId || '').toUpperCase();
  if (!/^SD-[A-Z0-9\-]{8,64}$/.test(sondaId)) return { sucesso: false, erro: 'Sonda ID inválido.' };
  var ss = tatuPlanilha_(info.empresaId);
  var cfg = tatuAlvosDaLoja_(ss, info.loja);
  if (b.tipo === 'sonda_config') {
    return { sucesso: true, loja: info.loja, intervaloSeg: TATU.intervaloSeg, versao: cfg.versao,
      alvos: cfg.alvos.map(function (a) {
        var x = { id: String(a.ID_ALVO), n: String(a.NOME || '').slice(0, 60), h: String(a.HOST).trim(), m: String(a.METODO || 'PING').toUpperCase() };
        if (x.m === 'TCP') x.p = Number(a.PORTA) || 0;
        return x;
      }) };
  }
  if (b.tipo === 'sonda_velocidade') return tatuVelocidade_(ss, sondaId, b, info);
  var cache = CacheService.getScriptCache();
  if (cache.get('sfreq:' + sondaId)) return { sucesso: true, ignorado: true, motivo: 'Envio muito frequente.', versaoAlvos: cfg.versao };
  cache.put('sfreq:' + sondaId, '1', TATU.freqMinSeg);
  var r = tatuProcessar_(ss, sondaId, b, Array.isArray(b.resultados) ? b.resultados.slice(0, 3000) : [], cfg.alvos, info);
  r.versaoAlvos = cfg.versao;
  // Recursos do servidor da sonda (Tatu 1.1+): guardados nas propriedades do robô, sem mexer nas abas da planilha.
  if (b.recursos && typeof b.recursos === 'object') tatuGuardarRecursos_(info.empresaId, sondaId, b.recursos);
  // Teste de velocidade pedido no APIS para a loja desta sonda.
  var cmd = tatuComandoPendente_(info, sondaId);
  if (cmd) r.comando = cmd;
  // Atualização automática (só o Tatu 1.1+ entende este campo).
  r.tatu = TATU.atual;
  return r;
}

/* ---------- Recursos do servidor da sonda (disco, memória, CPU) ---------- */
function tatuNum_(v, max) {
  var n = Number(v);
  return isFinite(n) && n >= 0 && n <= max ? Math.round(n * 10) / 10 : null;
}
function tatuGuardarRecursos_(empresaId, sondaId, rec) {
  var discos = (Array.isArray(rec.discos) ? rec.discos : []).slice(0, 12).map(function (d) {
    return { u: String(d && d.u || '').replace(/[^A-Za-z:]/g, '').slice(0, 3), rot: String(d && d.rot || '').slice(0, 40),
      totalGB: tatuNum_(d && d.totalGB, 1e6), livreGB: tatuNum_(d && d.livreGB, 1e6) };
  }).filter(function (d) { return d.u && d.totalGB; });
  var x = { em: new Date().toISOString(), ramTotalMB: tatuNum_(rec.ramTotalMB, 1e7), ramLivreMB: tatuNum_(rec.ramLivreMB, 1e7),
    cpu: tatuNum_(rec.cpu, 100), ligadoH: tatuNum_(rec.ligadoH, 1e6), so: String(rec.so || '').slice(0, 80), discos: discos };
  try { PropertiesService.getScriptProperties().setProperty('lxrec:' + empresaId + ':' + sondaId, JSON.stringify(x)); } catch (e) { }
}
function lynxRecursos_(empresaId, sondaId) {
  try { var t = PropertiesService.getScriptProperties().getProperty('lxrec:' + empresaId + ':' + sondaId); return t ? JSON.parse(t) : null; } catch (e) { return null; }
}

/* ---------- Teste de velocidade (botão no APIS > LYNX > Velocidade) ---------- */
function lynxVelChave_(empresaId) { return 'lxvel:' + empresaId; }
function lynxVelPedido_(empresaId) {
  try { var t = PropertiesService.getScriptProperties().getProperty(lynxVelChave_(empresaId)); return t ? JSON.parse(t) : null; } catch (e) { return null; }
}
function lynxVelGravarPedido_(empresaId, p) {
  PropertiesService.getScriptProperties().setProperty(lynxVelChave_(empresaId), JSON.stringify(p));
  fsSet_('empresas/' + empresaId + '/lynx/velocidade', { pedido: p, atualizadoEm: new Date() }, true);
}
function tatuComandoPendente_(info, sondaId) {
  var p = lynxVelPedido_(info.empresaId);
  if (!p || p.status !== 'aguardando') return null;
  if (p.loja && tatuNorm_(p.loja) !== tatuNorm_(info.loja)) return null;
  if (Date.now() - new Date(p.em).getTime() > TATU.velExpiraMin * 60000) {
    p.status = 'expirou'; p.fimEm = new Date().toISOString(); lynxVelGravarPedido_(info.empresaId, p);
    lynxVelProximoDaFila_(info.empresaId, p);
    return null;
  }
  p.status = 'testando'; p.sondaId = sondaId; p.inicioEm = new Date().toISOString();
  lynxVelGravarPedido_(info.empresaId, p);
  return { tipo: 'velocidade', id: p.id };
}
function tatuVelocidade_(ss, sondaId, b, info) {
  var v = b.velocidade || {};
  var p = lynxVelPedido_(info.empresaId);
  if (!p || String(v.pedidoId || '') !== p.id || p.sondaId !== sondaId) return { sucesso: false, erro: 'Pedido de teste não encontrado.' };
  var res = {
    id: p.id, em: new Date().toISOString(), por: p.por || '', sondaId: sondaId, loja: info.loja, host: String(b.hostname || '').slice(0, 60),
    ip: String(v.ip || '').replace(/[^0-9a-fA-F.:]/g, '').slice(0, 45), operadora: String(v.operadora || '').slice(0, 80),
    cidade: String(v.cidade || '').slice(0, 60), ponto: String(v.ponto || '').replace(/^@\{iata=/, '').replace(/[^A-Za-z]/g, '').slice(0, 6), link: String(v.link || '').slice(0, 80),
    down: tatuNum_(v.down, 100000), up: tatuNum_(v.up, 100000), ping: tatuNum_(v.ping, 100000), jitter: tatuNum_(v.jitter, 100000),
    perda: tatuNum_(v.perda, 100), duracaoSeg: tatuNum_(v.duracaoSeg, 3600), erro: String(v.erro || '').slice(0, 200)
  };
  var props = PropertiesService.getScriptProperties();
  var hist = [];
  try { hist = JSON.parse(props.getProperty('lxvelh:' + info.empresaId) || '[]'); } catch (e) { hist = []; }
  hist.unshift(res);
  hist = hist.slice(0, TATU.velHist);
  props.setProperty('lxvelh:' + info.empresaId, JSON.stringify(hist));
  p.status = res.erro && !res.down && !res.up ? 'erro' : 'concluido'; p.fimEm = res.em;
  props.setProperty(lynxVelChave_(info.empresaId), JSON.stringify(p));
  fsSet_('empresas/' + info.empresaId + '/lynx/velocidade', { pedido: p, ultimo: res, historico: hist, atualizadoEm: new Date() }, true);
  lynxVelProximoDaFila_(info.empresaId, p); // teste automático: passa para a próxima loja da fila
  try {
    var aba = tatuAba_(ss, 'DB_Monitor_Velocidade', TATU.cabVelocidade);
    aba.appendRow([new Date(), p.id, tatuSanear_(p.por || ''), sondaId, tatuSanear_(info.loja), tatuSanear_(res.host), res.ip, tatuSanear_(res.operadora), tatuSanear_(res.link),
      res.down === null ? '' : res.down, res.up === null ? '' : res.up, res.ping === null ? '' : res.ping, res.jitter === null ? '' : res.jitter,
      res.perda === null ? '' : res.perda, res.duracaoSeg === null ? '' : res.duracaoSeg, tatuSanear_(res.erro)]);
  } catch (e) { Logger.log('Velocidade (planilha): ' + e); }
  return { sucesso: true };
}

/* ---------- Teste de velocidade automático (Ajustes S2, 14/12) ----------
 * lynx/config.velAuto = { ativo, horarios: ['HH:mm', ...], por, em }. Sem o campo: ligado, TATU.velAutoPadrao.
 * A cada sincronização (5 min), se passou um horário de hoje que ainda não rodou (até TATU.velAutoJanelaMin depois),
 * pede o teste para cada loja com Tatu 1.1+ online, uma de cada vez (fila no próprio pedido). Pedido parado há mais
 * de TATU.velExpiraMin expira e a fila segue. Pedido manual em andamento: espera e tenta na próxima rodada. */
function tatuNovo_(v) {
  var m = String(v || '').match(/(\d+)\.(\d+)/);
  return !!m && (Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 1));
}
function lynxVelAutoCfg_(cfg) {
  var va = cfg && cfg.velAuto;
  var hs = va && Array.isArray(va.horarios) && va.horarios.length ? va.horarios : TATU.velAutoPadrao;
  return { ativo: !va || va.ativo !== false, horarios: hs.slice().sort() };
}
function lynxVelProximoDaFila_(empresaId, p) {
  var fila = p && Array.isArray(p.fila) ? p.fila.slice() : [];
  if (!fila.length) return false;
  lynxVelGravarPedido_(empresaId, { id: 'v' + Date.now().toString(36), por: p.por || 'automático', auto: !!p.auto, em: new Date().toISOString(),
    status: 'aguardando', loja: String(fila[0]).slice(0, 80), fila: fila.slice(1, 20) });
  return true;
}
function lynxVelAuto_(empresaId, cfg, sondas, agora, mudou) {
  var p = lynxVelPedido_(empresaId);
  var andando = p && (p.status === 'aguardando' || p.status === 'testando');
  if (andando && Date.now() - new Date(p.em).getTime() > TATU.velExpiraMin * 60000) {
    p.status = 'expirou'; p.fimEm = new Date().toISOString(); lynxVelGravarPedido_(empresaId, p);
    andando = lynxVelProximoDaFila_(empresaId, p);
  }
  if (andando) return;
  var va = lynxVelAutoCfg_(cfg);
  if (!va.ativo) return;
  var hhmm = Utilities.formatDate(agora, MON.fuso, 'HH:mm');
  var devidos = va.horarios.filter(function (h) { return h <= hhmm; });
  if (!devidos.length) return;
  var h = devidos[devidos.length - 1];
  var slot = Utilities.formatDate(agora, MON.fuso, 'yyyy-MM-dd') + ' ' + h;
  var props = PropertiesService.getScriptProperties();
  var chave = 'lxvelauto:' + empresaId;
  if (props.getProperty(chave) === slot) return;
  props.setProperty(chave, slot);
  var min = function (x) { return Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)); };
  if (min(hhmm) - min(h) > TATU.velAutoJanelaMin) return; // robô ficou parado: não roda teste velho
  var lojas = [];
  (sondas || []).forEach(function (s) { if (s.online && tatuNovo_(s.versao) && s.loja && lojas.indexOf(s.loja) === -1) lojas.push(s.loja); });
  if (!lojas.length) { mudou.velAutoUltimo = { horario: slot, lojas: 0, erro: 'Nenhuma sonda Tatu 1.1 ou mais nova online.' }; return; }
  lynxVelGravarPedido_(empresaId, { id: 'v' + Date.now().toString(36), por: 'automático', auto: true, em: new Date().toISOString(),
    status: 'aguardando', loja: lojas[0].slice(0, 80), fila: lojas.slice(1, 20) });
  mudou.velAutoUltimo = { horario: slot, lojas: lojas.length, erro: '' };
}

function tatuProcessar_(ss, sondaId, dados, resultados, alvosLista, info) {
  var agora = new Date();
  var alvos = {};
  alvosLista.forEach(function (a) { alvos[String(a.ID_ALVO)] = a; });
  var comercialAgora = tatuDentroComercial_(agora);
  var diaHoje = Utilities.formatDate(agora, MON.fuso, 'yyyyMMdd');
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var abaStatus = tatuAba_(ss, LYNX.abaStatus, TATU.cabStatus);
    var cab = lynxCab_(abaStatus);
    var col = {};
    cab.forEach(function (c, i) { col[c] = i; });
    var ultima = abaStatus.getLastRow();
    var linhas = ultima >= 2 ? abaStatus.getRange(2, 1, ultima - 1, cab.length).getValues() : [];
    var indice = {};
    linhas.forEach(function (l, i) { if (l[0]) indice[String(l[0])] = i; });
    var eventos = [], fora = 0, aceitos = 0;
    resultados.forEach(function (r) {
      var id = String(r && r.id || '');
      var alvo = alvos[id];
      if (!alvo) return;
      aceitos++;
      var i = indice[id], linha;
      if (i === undefined) {
        linha = cab.map(function () { return ''; });
        linha[col.ID_ALVO] = id; linha[col.ESTADO] = 'SEM_DADOS'; linha[col.FALHAS_SEGUIDAS] = 0;
        linhas.push(linha); indice[id] = linhas.length - 1;
      } else linha = linhas[i];
      var anterior = String(linha[col.ESTADO] || 'SEM_DADOS');
      var falhas = Number(linha[col.FALHAS_SEGUIDAS]) || 0;
      var ok = r.ok === true;
      var lat = r.lat === null || r.lat === undefined || isNaN(Number(r.lat)) ? null : Math.round(Number(r.lat));
      var perda = Math.max(0, Math.min(100, Number(r.perda) || 0));
      var limite = Number(alvo.LIMITE_LATENCIA_MS) || TATU.latenciaPadrao;
      var comercial = String(alvo.HORARIO || '24x7').toUpperCase() === 'COMERCIAL';
      var estado;
      if (comercial && !comercialAgora) { estado = 'FORA_HORARIO'; falhas = 0; }
      else if (ok) { falhas = 0; estado = (lat !== null && lat > limite) || perda >= 34 ? 'DEGRADADO' : 'OK'; }
      else {
        falhas++;
        estado = falhas >= TATU.falhasParaDown ? 'DOWN' : (anterior === 'OK' || anterior === 'DEGRADADO' ? anterior : 'VERIFICANDO');
      }
      if (!ok && estado !== 'FORA_HORARIO') fora++;
      if (String(linha[col.DIA]) !== diaHoje) {
        var hist = {};
        try { hist = JSON.parse(linha[col.HIST_DIAS_JSON] || '{}'); } catch (e1) { hist = {}; }
        if (linha[col.DIA] && Number(linha[col.DIA_TOTAL]) > 0) hist[String(linha[col.DIA])] = [Number(linha[col.DIA_OK]) || 0, Number(linha[col.DIA_TOTAL]) || 0];
        var dias = Object.keys(hist).sort();
        while (dias.length > TATU.histDias) delete hist[dias.shift()];
        linha[col.HIST_DIAS_JSON] = JSON.stringify(hist);
        linha[col.DIA] = diaHoje; linha[col.DIA_OK] = 0; linha[col.DIA_TOTAL] = 0;
      }
      if (estado !== 'FORA_HORARIO') {
        linha[col.DIA_TOTAL] = (Number(linha[col.DIA_TOTAL]) || 0) + 1;
        if (ok) linha[col.DIA_OK] = (Number(linha[col.DIA_OK]) || 0) + 1;
      }
      var latHist = [];
      try { latHist = JSON.parse(linha[col.LAT_JSON] || '[]'); } catch (e2) { latHist = []; }
      latHist.push(ok ? (lat === null ? 0 : lat) : -1);
      if (latHist.length > TATU.histLat) latHist = latHist.slice(-TATU.histLat);
      var relevante = function (e) { return e === 'OK' || e === 'DEGRADADO' || e === 'DOWN'; };
      if (estado !== anterior && estado !== 'VERIFICANDO') {
        var desde = linha[col.DESDE] instanceof Date ? linha[col.DESDE] : (linha[col.DESDE] ? new Date(linha[col.DESDE]) : null);
        if (relevante(estado) && (relevante(anterior) || estado === 'DOWN')) {
          eventos.push([agora, id, tatuSanear_(alvo.NOME), alvo.CATEGORIA || '', tatuSanear_(alvo.LOJA || info.loja), alvo.CRITICIDADE || 'MEDIA', anterior, estado,
            tatuSanear_(ok ? (lat !== null ? lat + ' ms' : '') : (r.det || 'Sem resposta')),
            anterior === 'DOWN' && desde && !isNaN(desde.getTime()) ? Math.round((agora - desde) / 60000) : '']);
        }
        linha[col.DESDE] = agora;
      }
      if (!linha[col.DESDE]) linha[col.DESDE] = agora;
      linha[col.ESTADO] = estado; linha[col.ULTIMA_VERIFICACAO] = agora; linha[col.LATENCIA_MS] = lat === null ? '' : lat;
      linha[col.PERDA_PCT] = perda; linha[col.FALHAS_SEGUIDAS] = falhas; linha[col.DETALHE] = tatuSanear_(ok ? '' : (r.det || 'Sem resposta'));
      linha[col.SONDA_ID] = sondaId; linha[col.LAT_JSON] = JSON.stringify(latHist);
    });
    if (linhas.length) abaStatus.getRange(2, 1, linhas.length, cab.length).setValues(linhas);
    if (eventos.length) {
      var abaEv = tatuAba_(ss, LYNX.abaEventos, TATU.cabEventos);
      abaEv.getRange(abaEv.getLastRow() + 1, 1, eventos.length, eventos[0].length).setValues(eventos);
    }
    // Sonda
    var abaS = tatuAba_(ss, LYNX.abaSondas, TATU.cabSondas);
    var cabS = lynxCab_(abaS);
    var ids = abaS.getLastRow() >= 2 ? abaS.getRange(2, 1, abaS.getLastRow() - 1, 1).getValues().map(function (x) { return String(x[0]); }) : [];
    var pos = ids.indexOf(sondaId);
    var antes = {};
    if (pos >= 0) { var la = abaS.getRange(pos + 2, 1, 1, cabS.length).getValues()[0]; cabS.forEach(function (c, i) { antes[c] = la[i]; }); }
    var v = { SONDA_ID: sondaId, LOJA: info.loja, HOSTNAME: tatuSanear_(dados.hostname || antes.HOSTNAME || ''), IP_LOCAL: tatuSanear_(dados.ipLocal || antes.IP_LOCAL || ''),
      VERSAO: tatuSanear_(dados.versao || antes.VERSAO || ''), ULTIMO_CONTATO: agora, ALVOS: aceitos, FORA: fora, DURACAO_SEG: Number(dados.duracaoSeg) || '',
      TOKEN_ID: info.id, PRIMEIRO_CONTATO: antes.PRIMEIRO_CONTATO || agora };
    var reg = cabS.map(function (c) { return v.hasOwnProperty(c) ? v[c] : ''; });
    if (pos >= 0) abaS.getRange(pos + 2, 1, 1, reg.length).setValues([reg]); else abaS.appendRow(reg);
    return { sucesso: true, recebidos: aceitos, fora: fora, eventos: eventos.length };
  } finally { lock.releaseLock(); }
}


/* ============================================================
 * Gestão do site (robô v30)
 *    Portal Axia > Gestão do site. Só administrador da Axia.
 *    O portal guarda o rascunho em site/rascunho e as imagens em siteImagens/{id}. Aqui o robô confere tudo,
 *    grava num único commit do GitHub (pasta _gerador/conteudo + assets/site) e o GitHub gera o site.
 *    A chave do GitHub (só do repositório do site) fica na propriedade SITE_GITHUB e nunca volta ao navegador.
 * ============================================================ */

var SITEG = { repo: 'axia-77/AXIA', ramo: 'gh-pages', api: 'https://api.github.com/repos/' };

function siteAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo.' };
  if (u.papel !== 'admin') return { ok: false, erro: 'Só a equipe Axia mexe no site.' };
  var props = PropertiesService.getScriptProperties();
  if (b.op === 'situacao') return { ok: true, conectado: !!props.getProperty('SITE_GITHUB') };
  if (b.op === 'conectar') {
    var chave = String(b.chave || '').trim();
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,300}$/.test(chave)) return { ok: false, erro: 'Chave inválida. Copie a chave inteira, que começa com github_pat_.' };
    var r = siteGit_('get', '', null, chave);
    if (!r.permissions || !r.permissions.push) return { ok: false, erro: 'A chave não tem permissão de escrita (Contents: Read and write) no repositório do site.' };
    props.setProperty('SITE_GITHUB', chave);
    return { ok: true, conectado: true };
  }
  if (b.op === 'desconectar') { props.deleteProperty('SITE_GITHUB'); return { ok: true, conectado: false }; }
  if (b.op === 'traduzir') return siteTraduzir_(b);
  if (b.op === 'publicar') return sitePublicar_(u, props.getProperty('SITE_GITHUB'));
  return { ok: false, erro: 'Operação desconhecida.' };
}

/** Tradução automática (Google) de português para inglês e espanhol; a pessoa revisa antes de publicar. */
function siteTraduzir_(b) {
  var textos = (Array.isArray(b.textos) ? b.textos : []).slice(0, 10).map(function (t) { return String(t || '').slice(0, 2000); });
  var out = { en: [], es: [] };
  ['en', 'es'].forEach(function (l) {
    textos.forEach(function (t) { out[l].push(t.trim() ? LanguageApp.translate(t, 'pt', l) : ''); });
  });
  return { ok: true, en: out.en, es: out.es };
}

function siteGit_(metodo, caminho, corpo, chave) {
  var op = { method: metodo, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + chave, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
  if (corpo) { op.contentType = 'application/json'; op.payload = JSON.stringify(corpo); }
  var r = UrlFetchApp.fetch(SITEG.api + SITEG.repo + caminho, op), cod = r.getResponseCode();
  if (cod === 401) throw new Error('O GitHub recusou a chave (vencida ou apagada). Conecte de novo em Publicação.');
  if (cod >= 300) throw new Error('GitHub respondeu ' + cod + ': ' + r.getContentText().slice(0, 160));
  return JSON.parse(r.getContentText());
}

function siteTexto_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
function siteTri_(v, max) { v = v || {}; return { pt: siteTexto_(v.pt, max), en: siteTexto_(v.en, max), es: siteTexto_(v.es, max) }; }
function siteUrl_(v) {
  v = String(v || '').trim().slice(0, 600);
  if (v && !/^(https?:\/\/|mailto:|tel:|\/(?!\/))[^\s<>"]*$/.test(v)) throw new Error('Endereço inválido: ' + v.slice(0, 80));
  return v;
}
function siteImagem_(v) {
  v = String(v || '');
  if (v && !/^\/assets\/(jornal|site)\/[a-z0-9-]+\.(webp|jpg|png|svg)$/.test(v)) throw new Error('Imagem inválida: ' + v.slice(0, 80));
  return v;
}
function siteData_(v) { v = String(v || ''); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
function siteId_(v) { var i = String(v || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80); if (!i) throw new Error('Item sem código.'); return i; }

/** Deixa passar só os campos conhecidos, no tamanho certo. */
function siteValidar_(c) {
  var out = {};
  out.recados = (c.recados || []).slice(0, 30).map(function (r) {
    var o = { id: siteId_(r.id), tipo: siteTri_(r.tipo, 30), cor: ['dourado', 'azul', 'claro'].indexOf(r.cor) >= 0 ? r.cor : 'azul',
      titulo: siteTri_(r.titulo, 90), texto: siteTri_(r.texto, 220), botao: siteTri_(r.botao, 40), link: siteUrl_(r.link),
      imagem: siteImagem_(r.imagem), inicio: siteData_(r.inicio), fim: siteData_(r.fim), oculto: r.oculto === true };
    if (!o.titulo.pt || !o.link) throw new Error('Há um recado sem título ou sem link.');
    return o;
  });
  out.jornal = (c.jornal || []).slice(0, 400).map(function (n) {
    var links = {};
    ['instagram', 'facebook', 'linkedin'].forEach(function (k) { var x = siteUrl_((n.links || {})[k]); if (x) links[k] = x; });
    var o = { id: siteId_(n.id), data: siteData_(n.data), editoria: siteTri_(n.editoria, 40), titulo: siteTri_(n.titulo, 140), resumo: siteTri_(n.resumo, 500),
      imagem: siteImagem_(n.imagem), video: n.video === true, links: links, oculto: n.oculto === true,
      fontes: (n.fontes || []).slice(0, 8).map(function (f) { return { nome: siteTexto_(f.nome, 80), url: siteUrl_(f.url) }; }).filter(function (f) { return f.nome && f.url; }) };
    if (!o.titulo.pt || !o.data || !o.editoria.pt) throw new Error('Há uma publicação sem título, data ou editoria.');
    return o;
  });
  out.textos = (c.textos || []).slice(0, 1500).map(function (t) {
    return { k: String(t.k || '').slice(0, 1500), pt: siteTexto_(t.pt, 1500), en: siteTexto_(t.en, 1500), es: siteTexto_(t.es, 1500) };
  }).filter(function (t) { return t.k && (t.pt || t.en || t.es); });
  out.inicio = siteInicio_(c.inicio);
  var k = c.contato || {};
  out.contato = { telefone: siteTexto_(k.telefone, 20), instagram: siteUrl_(k.instagram), facebook: siteUrl_(k.facebook), linkedin: siteUrl_(k.linkedin) };
  return out;
}

/** Página inicial: ordem dos blocos, ocultos e destino dos dois botões do topo. Sem o campo (versão antiga), fica o original. */
var SITE_BLOCOS = ['recados', 'software', 'cases', 'jornal', 'sobre', 'regioes', 'faq'];
function siteInicio_(v) {
  v = v || {};
  var so = function (l) { return (Array.isArray(l) ? l : []).filter(function (x, i, a) { return SITE_BLOCOS.indexOf(x) >= 0 && a.indexOf(x) === i; }); };
  var ordem = so(v.ordem);
  if (!ordem.length) ordem = SITE_BLOCOS.slice();
  var bot = function (b) {
    b = b || {};
    var o = { tipo: ['link', 'whatsapp'].indexOf(b.tipo) >= 0 ? b.tipo : 'padrao', link: siteUrl_(b.link), msg: siteTri_(b.msg, 300), oculto: b.oculto === true };
    if (o.tipo === 'link' && !o.link) throw new Error('Há um botão do topo sem endereço.');
    if (o.tipo === 'whatsapp' && !o.msg.pt) throw new Error('Há um botão do WhatsApp sem mensagem.');
    return o;
  };
  var bs = v.botoes || {}, p = bot(bs.principal);
  p.oculto = false;
  return { ordem: ordem, ocultos: so(v.ocultos), botoes: { principal: p, segundo: bot(bs.segundo) } };
}

function sitePublicar_(u, chave) {
  if (!chave) return { ok: false, erro: 'Falta conectar o GitHub em Publicação.' };
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(20000)) return { ok: false, erro: 'Já há uma publicação em andamento. Tente de novo em um minuto.' };
  try {
    var ras = fsGet_('site/rascunho');
    if (!ras || !ras.conteudo) return { ok: false, erro: 'Não há alterações para publicar.' };
    var c = siteValidar_(JSON.parse(ras.conteudo));
    var agora = new Date();
    var versao = { id: 'v' + Utilities.formatDate(agora, MON.fuso, 'yyyyMMdd-HHmmss'), em: agora.toISOString(), por: u.nome };
    var arv = [];
    var texto = function (caminho, obj) { arv.push({ path: caminho, mode: '100644', type: 'blob', content: JSON.stringify(obj, null, 2) + '\n' }); };
    ['inicio', 'recados', 'jornal', 'textos', 'contato'].forEach(function (n) { texto('_gerador/conteudo/' + n + '.json', c[n]); });
    texto('_gerador/conteudo/versao.json', versao);
    // Imagens novas: vêm do Firestore e viram arquivos do site.
    var novas = {};
    c.recados.concat(c.jornal).forEach(function (x) { var m = /^\/assets\/site\/([a-z0-9-]+)\.(webp|jpg)$/.exec(x.imagem); if (m) novas[m[1]] = x.imagem.slice(1); });
    Object.keys(novas).forEach(function (id) {
      var img = fsGet_('siteImagens/' + id);
      if (!img || !img.dados || img.publicada) return;
      var blob = siteGit_('post', '/git/blobs', { content: img.dados, encoding: 'base64' }, chave);
      arv.push({ path: novas[id], mode: '100644', type: 'blob', sha: blob.sha });
    });
    var ref = siteGit_('get', '/git/ref/heads/' + SITEG.ramo, null, chave);
    var pai = siteGit_('get', '/git/commits/' + ref.object.sha, null, chave);
    var arvore = siteGit_('post', '/git/trees', { base_tree: pai.tree.sha, tree: arv }, chave);
    var commit = siteGit_('post', '/git/commits', { message: 'Gestão do site: publicação ' + versao.id, tree: arvore.sha, parents: [ref.object.sha] }, chave);
    siteGit_('patch', '/git/refs/heads/' + SITEG.ramo, { sha: commit.sha }, chave);
    var txt = JSON.stringify(c);
    fsSet_('siteVersoes/' + versao.id, { em: agora, por: u.nome, resumo: String(ras.resumo || '').slice(0, 300), conteudo: txt });
    fsSet_('site/publicado', { id: versao.id, em: agora, por: u.nome, conteudo: txt });
    fsSet_('site/rascunho', { conteudo: '', resumo: '', em: agora, por: u.nome });
    Object.keys(novas).forEach(function (id) { fsSet_('siteImagens/' + id, { publicada: true }, true); });
    return { ok: true, versao: versao.id };
  } finally { trava.releaseLock(); }
}


/* ============================================================
 * Visitantes do site (Google Analytics)
 *    Painel de monitoramento do portal, só administrador da Axia. Leitura pela conta dona do robô.
 *    Precisa: serviço avançado AnalyticsData e o escopo analytics.readonly (appsscript.json), autorizados com
 *    autorizarVisitas ANTES de publicar a versão. Propriedade em SITE_GA4 (só o número).
 *    O Analytics só conta quem aceitou os cookies no site.
 * ============================================================ */

/** Rode uma vez no editor: pede a permissão do Google Analytics se faltar, testa a leitura e guarda a propriedade. */
function autorizarVisitas() {
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, ['https://www.googleapis.com/auth/analytics.readonly']);
  var props = PropertiesService.getScriptProperties(), p = props.getProperty('SITE_GA4') || '567346372';
  var n = visNum_(visAgoraGa_({ metrics: [{ name: 'activeUsers' }] }, p));
  props.setProperty('SITE_GA4', p);
  Logger.log('Analytics conectado. Visitantes nos últimos 30 minutos: ' + n);
}

function visitasAcao_(b) {
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo.' };
  if (u.papel !== 'admin') return { ok: false, erro: 'Só a equipe Axia vê os visitantes do site.' };
  var props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  if (b.op === 'configurar') {
    var n = String(b.propriedade || '').trim();
    if (!/^\d{6,15}$/.test(n)) return { ok: false, erro: 'Informe só o número da propriedade, como 123456789.' };
    try { visAgoraGa_({ metrics: [{ name: 'activeUsers' }] }, n); } catch (e) { return { ok: false, erro: visErro_(e) }; }
    props.setProperty('SITE_GA4', n);
    return { ok: true };
  }
  if (b.fonte === 'site') {
    if (b.op === 'agora') return contaAgora_();
    var de0 = siteData_(b.de), ate0 = siteData_(b.ate), hoje0 = Utilities.formatDate(new Date(), MON.fuso, 'yyyy-MM-dd');
    if (!de0 || !ate0 || de0 > ate0) return { ok: false, erro: 'Confira as datas.' };
    if (ate0 > hoje0) ate0 = hoje0;
    if (de0 > ate0) de0 = ate0;
    if (visDias_(de0, ate0) > 1100) return { ok: false, erro: 'Escolha no máximo 3 anos.' };
    var kc = 'cv:p:' + de0 + ':' + ate0, tem = cache.get(kc);
    if (tem) return JSON.parse(tem);
    var r0 = contaPeriodo_(de0, ate0, hoje0);
    try { cache.put(kc, JSON.stringify(r0), ate0 === hoje0 ? 60 : 3600); } catch (e) { }
    return r0;
  }
  var prop = props.getProperty('SITE_GA4');
  if (!prop) return { ok: true, configurado: false };
  try {
    var chave, pronto;
    if (b.op === 'agora') {
      chave = 'vis:agora:' + prop; pronto = cache.get(chave);
      if (pronto) return JSON.parse(pronto);
      var agora = visAgora_(prop);
      cache.put(chave, JSON.stringify(agora), 25);
      return agora;
    }
    if (b.op === 'periodo') {
      var de = siteData_(b.de), ate = siteData_(b.ate), hoje = Utilities.formatDate(new Date(), MON.fuso, 'yyyy-MM-dd');
      if (!de || !ate || de > ate) return { ok: false, erro: 'Confira as datas.' };
      if (ate > hoje) ate = hoje;
      if (de > ate) de = ate;
      if (visDias_(de, ate) > 1100) return { ok: false, erro: 'Escolha no máximo 3 anos.' };
      chave = 'vis:' + prop + ':' + de + ':' + ate; pronto = cache.get(chave);
      if (pronto) return JSON.parse(pronto);
      var per = visPeriodo_(prop, de, ate, hoje), txt = JSON.stringify(per);
      if (txt.length < 95000) cache.put(chave, txt, ate === hoje ? 300 : 3600);
      return per;
    }
  } catch (e) { return { ok: false, erro: visErro_(e) }; }
  return { ok: false, erro: 'Operação desconhecida.' };
}

function visErro_(e) {
  var m = String((e && e.message) || e);
  if (/permission|403|PERMISSION_DENIED/i.test(m)) return 'O robô ainda não tem permissão para ler esta propriedade do Analytics.';
  if (/quota|429|RESOURCE_EXHAUSTED/i.test(m)) return 'O limite de consultas do Analytics foi atingido. Tente de novo em uma hora.';
  return 'O Analytics não respondeu: ' + m.slice(0, 160);
}
function visAgoraGa_(req, prop) { return AnalyticsData.Properties.runRealtimeReport(req, 'properties/' + prop); }
function visNum_(r, i) { var l = r && r.rows && r.rows[0]; return l ? Number(l.metricValues[i || 0].value) || 0 : 0; }
function visLinhas_(r) {
  return ((r && r.rows) || []).map(function (l) {
    return { d: (l.dimensionValues || []).map(function (x) { return x.value; }), m: l.metricValues.map(function (x) { return Number(x.value) || 0; }) };
  });
}
/** Datas são tratadas ao meio-dia UTC para não mudar de dia com o fuso. */
function visSoma_(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function visDias_(de, ate) { return Math.round((new Date(ate + 'T12:00:00Z') - new Date(de + 'T12:00:00Z')) / 864e5) + 1; }

function visAgora_(prop) {
  var us = [{ name: 'activeUsers' }];
  return { ok: true, configurado: true, em: new Date().toISOString(),
    cinco: visNum_(visAgoraGa_({ metrics: us, minuteRanges: [{ startMinutesAgo: 4, endMinutesAgo: 0 }] }, prop)),
    trinta: visNum_(visAgoraGa_({ metrics: us }, prop)),
    paginas: visLinhas_(visAgoraGa_({ metrics: us, dimensions: [{ name: 'unifiedScreenName' }], limit: 5, orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }, prop))
      .map(function (l) { return { nome: l.d[0], n: l.m[0] }; }) };
}

function visPeriodo_(prop, de, ate, hoje) {
  var dias = visDias_(de, ate), antesAte = visSoma_(de, -1), antesDe = visSoma_(de, -dias);
  var grao = dias === 1 ? 'dateHour' : dias > 120 ? 'yearMonth' : 'date';
  var faixa = [{ startDate: de, endDate: ate }], us = { name: 'activeUsers' };
  var tot = [us, { name: 'sessions' }, { name: 'screenPageViews' }];
  var maior = [{ metric: { metricName: 'activeUsers' }, desc: true }];
  var lote = function (reqs) { return AnalyticsData.Properties.batchRunReports({ requests: reqs }, 'properties/' + prop).reports || []; };
  var a = lote([
    { dateRanges: faixa, metrics: tot },
    { dateRanges: [{ startDate: antesDe, endDate: antesAte }], metrics: tot },
    { dateRanges: faixa, metrics: [us], dimensions: [{ name: grao }], limit: 400 },
    { dateRanges: faixa, metrics: [{ name: 'screenPageViews' }], dimensions: [{ name: 'pagePath' }], limit: 8, orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }] },
    { dateRanges: faixa, metrics: [{ name: 'sessions' }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], limit: 8, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }
  ]);
  var c = lote([
    { dateRanges: faixa, metrics: [us], dimensions: [{ name: 'city' }], limit: 8, orderBys: maior },
    { dateRanges: faixa, metrics: [us], dimensions: [{ name: 'deviceCategory' }], limit: 5, orderBys: maior },
    { dateRanges: faixa, metrics: [{ name: 'eventCount' }], dimensions: [{ name: 'eventName' }],
      dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ['generate_lead', 'clique_whatsapp', 'clique_telefone', 'clique_email'] } } } }
  ]);
  var totais = function (r) { return { visitantes: visNum_(r, 0), visitas: visNum_(r, 1), paginas: visNum_(r, 2) }; };
  var lista = function (r) { return visLinhas_(r).map(function (l) { return { nome: l.d[0], n: l.m[0] }; }); };
  // Série completa: dia (hora ou mês) sem visita não vem do Analytics e entra como zero.
  var mapa = {}; visLinhas_(a[2]).forEach(function (l) { mapa[l.d[0]] = l.m[0]; });
  var serie = [], i, k;
  if (grao === 'dateHour') {
    var ult = de === hoje ? Number(Utilities.formatDate(new Date(), MON.fuso, 'HH')) : 23;
    for (i = 0; i <= ult; i++) { k = ('0' + i).slice(-2); serie.push([de + 'T' + k, mapa[de.replace(/-/g, '') + k] || 0]); }
  } else if (grao === 'date') {
    for (i = 0; i < dias; i++) { k = visSoma_(de, i); serie.push([k, mapa[k.replace(/-/g, '')] || 0]); }
  } else {
    for (k = de.slice(0, 7); k <= ate.slice(0, 7); k = visSoma_(k + '-28', 5).slice(0, 7)) serie.push([k, mapa[k.replace('-', '')] || 0]);
  }
  var ev = {}; lista(c[2]).forEach(function (x) { ev[x.nome] = x.n; });
  return { ok: true, configurado: true, de: de, ate: ate, parcial: ate === hoje, grao: grao, serie: serie, total: totais(a[0]), antes: totais(a[1]), antesDe: antesDe, antesAte: antesAte,
    paginas: lista(a[3]), origens: lista(a[4]), cidades: lista(c[0]), aparelhos: lista(c[1]),
    contatos: { formulario: ev.generate_lead || 0, whatsapp: ev.clique_whatsapp || 0, telefone: ev.clique_telefone || 0, email: ev.clique_email || 0 } };
}

/* ============================================================
 * Contador próprio de visitas do site (sem cookies)
 *    O site manda um aviso por página aberta e por clique de contato (acao "visita"). Aqui só se somam totais:
 *    nada de IP, código de visitante ou navegador. Um documento por mês, siteContagem/{AAAAMM}, com um mapa por dia:
 *    v visitas · p páginas · h{HH} visitas por hora · pg{página} · or{origem} · ap{aparelho} · ct{contato}
 *    Só o robô lê e grava (as regras do Firestore bloqueiam o resto). Custo: 1 gravação por aviso; ler um ano são 13 leituras.
 * ============================================================ */
var CONTA = {
  maxMinuto: 120, maxDia: 6000,   // proteção da cota gratuita do Firestore (20 mil gravações por dia, somando tudo)
  paginas: ['/', '/software/', '/suporte-de-ti/', '/redes-e-cabeamento/', '/fibra-optica/', '/telefonia-voip/', '/cftv/', '/sao-jose-dos-campos/', '/vale-do-paraiba/',
    '/litoral-norte/', '/sao-paulo/', '/cases/', '/status-sefaz/', '/jornal/', '/privacidade.html'],
  origens: ['busca', 'perfil', 'direto', 'redes', 'whatsapp', 'email', 'ia', 'outro'],
  aparelhos: ['celular', 'computador', 'tablet'],
  contatos: ['whatsapp', 'telefone', 'email', 'formulario']
};

/** "/en/cases/" -> "en_11": idioma + posição na lista. Página fora da lista não é contada. */
function contaPagina_(p) {
  p = String(p || '').replace(/index\.html$/, '');
  var m = /^\/(en|es)(\/.*)$/.exec(p), i = CONTA.paginas.indexOf(m ? m[2] : p);
  return i < 0 ? '' : (m ? m[1] : 'pt') + '_' + i;
}
function contaCaminho_(k) { var m = /^(pt|en|es)_(\d+)$/.exec(k); return m && CONTA.paginas[m[2]] ? (m[1] === 'pt' ? '' : '/' + m[1]) + CONTA.paginas[m[2]] : k; }

function visitaAcao_(b) {
  var pg = contaPagina_(b.p), ev = String(b.e || '');
  if (!pg || (ev !== 'pagina' && CONTA.contatos.indexOf(ev) < 0)) return { ok: false, erro: 'dados' };
  var cache = CacheService.getScriptCache(), agora = new Date();
  var mes = Utilities.formatDate(agora, MON.fuso, 'yyyyMM'), dia = 'd' + Utilities.formatDate(agora, MON.fuso, 'dd'), hora = 'h' + Utilities.formatDate(agora, MON.fuso, 'HH');
  var kM = 'cv:m:' + Math.floor(agora.getTime() / 60000), kD = 'cv:d:' + mes + dia, nM = Number(cache.get(kM) || 0), nD = Number(cache.get(kD) || 0);
  if (nM >= CONTA.maxMinuto || nD >= CONTA.maxDia) return { ok: false, erro: 'limite' };
  cache.put(kM, String(nM + 1), 120); cache.put(kD, String(nD + 1), 21600);

  var base = 'dias.' + dia + '.', soma = [], mais = function (c) { soma.push({ fieldPath: base + c, increment: { integerValue: '1' } }); };
  if (ev === 'pagina') {
    mais('p'); mais('pg.' + pg);
    if (b.n) {
      mais('v'); mais('h.' + hora);
      mais('or.' + (CONTA.origens.indexOf(b.o) >= 0 ? b.o : 'outro'));
      mais('ap.' + (CONTA.aparelhos.indexOf(b.a) >= 0 ? b.a : 'computador'));
    }
  } else mais('ct.' + ev);
  fsCommit_('siteContagem/' + mes, { mes: mes }, soma);

  // "Agora": últimas aberturas, em memória. Se duas chegarem juntas, uma pode ficar fora desta lista; os totais acima não perdem.
  if (ev === 'pagina') {
    var l = contaRecentes_(cache, agora.getTime()); l.push([agora.getTime(), pg, b.n ? 1 : 0]);
    cache.put('cv:agora', JSON.stringify(l.slice(-300)), 1900);
  }
  return { ok: true };
}
function contaRecentes_(cache, t) {
  var l = []; try { l = JSON.parse(cache.get('cv:agora') || '[]'); } catch (e) { l = []; }
  return l.filter(function (x) { return t - x[0] < 30 * 60000; });
}
function contaAgora_() {
  var t = Date.now(), l = contaRecentes_(CacheService.getScriptCache(), t), c = {};
  l.forEach(function (x) { var p = contaCaminho_(x[1]); c[p] = (c[p] || 0) + 1; });
  return { ok: true, configurado: true, fonte: 'site', em: new Date().toISOString(), cinco: l.filter(function (x) { return t - x[0] < 5 * 60000; }).length, trinta: l.length,
    paginas: Object.keys(c).map(function (k) { return { nome: k, n: c[k] }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5) };
}
/** Dias pedidos -> { 'AAAA-MM-DD': {v,p,h,pg,or,ap,ct} }, lendo só os meses envolvidos. */
function contaDias_(de, ate) {
  var o = {}, k;
  for (k = de.slice(0, 7); k <= ate.slice(0, 7); k = visSoma_(k + '-28', 5).slice(0, 7)) {
    var d = (fsGet_('siteContagem/' + k.replace('-', '')) || {}).dias || {};
    Object.keys(d).forEach(function (x) { o[k + '-' + x.slice(1)] = d[x]; });
  }
  return o;
}
function contaPeriodo_(de, ate, hoje) {
  var n = visDias_(de, ate), antesAte = visSoma_(de, -1), antesDe = visSoma_(de, -n), D = contaDias_(antesDe, ate), i, k;
  var grao = n === 1 ? 'dateHour' : n > 120 ? 'yearMonth' : 'date', serie = [], meses = {}, mapas = { pg: {}, or: {}, ap: {}, ct: {} };
  var total = { visitas: 0, paginas: 0 }, antes = { visitas: 0, paginas: 0 };
  for (i = 0; i < n; i++) {
    k = visSoma_(de, i); var d = D[k] || {}, a = D[visSoma_(antesDe, i)] || {};
    total.visitas += d.v || 0; total.paginas += d.p || 0; antes.visitas += a.v || 0; antes.paginas += a.p || 0;
    Object.keys(mapas).forEach(function (m) { Object.keys(d[m] || {}).forEach(function (x) { mapas[m][x] = (mapas[m][x] || 0) + d[m][x]; }); });
    if (grao === 'date') serie.push([k, d.v || 0]);
    if (grao === 'yearMonth') meses[k.slice(0, 7)] = (meses[k.slice(0, 7)] || 0) + (d.v || 0);
  }
  if (grao === 'yearMonth') serie = Object.keys(meses).sort().map(function (m) { return [m, meses[m]]; });
  if (grao === 'dateHour') {
    var h = (D[de] || {}).h || {}, ult = de === hoje ? Number(Utilities.formatDate(new Date(), MON.fuso, 'HH')) : 23;
    for (i = 0; i <= ult; i++) { k = ('0' + i).slice(-2); serie.push([de + 'T' + k, h['h' + k] || 0]); }
  }
  var lista = function (m, nome) { return Object.keys(m).map(function (x) { return { nome: nome ? nome(x) : x, n: m[x] }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 8); };
  return { ok: true, configurado: true, fonte: 'site', de: de, ate: ate, parcial: ate === hoje, grao: grao, serie: serie, total: total, antes: antes, antesDe: antesDe, antesAte: antesAte,
    paginas: lista(mapas.pg, contaCaminho_), origens: lista(mapas.or), aparelhos: lista(mapas.ap),
    contatos: { formulario: mapas.ct.formulario || 0, whatsapp: mapas.ct.whatsapp || 0, telefone: mapas.ct.telefone || 0, email: mapas.ct.email || 0 } };
}

/* ============================================================
 * 16) Avaliações do Google (Perfil da Empresa)
 *    - Nota até 3, ou texto com reclamação em qualquer nota: abre chamado no APIS com a resposta sugerida.
 *      A resposta só vai para o Google depois que um gestor (Axia ou master) clica em Publicar.
 *    - Elogio (4 e 5): agradecimento variado; sai sozinho só onde a gestão ligou.
 *    - Quem fala com o Google é o projeto separado "Axia Avaliações" (_portal/avaliacoes/Leitor.gs). Assim o robô
 *      não ganha permissão nova. O leitor se identifica com o token de identidade da conta contato@ (sem senha
 *      nem chave), e o código dele fica na propriedade AVAL_LEITOR.
 *    - Configuração: empresas/{e}/chamadosConfig/avaliacoes = { ativo, autorizado, departamentoId, departamentoNome,
 *      desde, locais: [{ id, nome, canal, unidadeNome, autoElogios }] }.
 *    - Qual perfil do Google é de qual empresa: propriedade AVAL_VINCULOS, gravada só pela Axia.
 *    - No chamado: google { ... } e googlePub ('' | 'fila' | 'publicada' | 'erro').
 * ============================================================ */
var AVAL = { autor: { email: 'avaliacoes@axiasuporte.com.br', nome: 'Avaliações do Google' }, maxPorCiclo: 10, maxElogios: 20, maxTexto: 1500,
  sensiveis: /\b(processo|processar|procon|advogad\w*|justica|policia|golpe|roub\w*|furt\w*|racis\w*|assedi\w*|agress\w*|amea[cs]\w*|acident\w*|ferid\w*|machuc\w*)\b/ };

function avalNorm_(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }
function avalTexto_(v, max) { return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max); }
function avalHash_(t) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function avalJson_(prop) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(prop) || '{}'); } catch (e) { return {}; } }

/** Primeiro nome, quando parece nome de pessoa. "OFICINA SAO BENTO 24HRS" vira tratamento sem nome. */
function avalNome_(autor) {
  var a = avalTexto_(autor, 80), n = avalNorm_(a);
  if (!n || /\d|\b(oficina|mecanica|auto|autos|autopecas|pecas|loja|ltda|imoveis|transportes?|comercio|servicos|centro|grupo|usuario|google|cliente|anonimo)\b/.test(n)) return '';
  var p = a.split(/\s+/)[0].replace(/[^A-Za-zÀ-ÿ'-]/g, '');
  return p.length < 3 ? '' : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Do que a pessoa reclama, em ordem de importância. */
var AVAL_TEMAS = [
  ['peca', 'Produto errado', /\b(pecas?|produto|item|mangueira|filtro|pastilha|correia|bateria|oleo)\b.{0,40}\b(errad\w*|incompativ\w*|nao serv\w+|ano anterior|outro (modelo|ano|carro))|\bv(eio|eiu|ieram|ei) (a peca )?errad\w*|\bnao serviu\b|\bvenderam? errad\w*/],
  ['falta', 'Produto em falta', /\b(cheg\w+|fui|loja)\b.{0,60}\bnao (tinha|tem|havia)\b|\b(falta|sem) (de )?estoque\b|\bdisse(ram)? que tinha\b/],
  ['demora', 'Demora', /(?<!\b(?:nao|sem|nunca|pouca|zero) )\bdemor(a|ou|am|ado|ada|aram|ando)\b|\blent(o|a|idao)\b|\b(longa|muita|horas de) (espera|fila)\b|\besper(ei|ando|amos) (muito|demais|mais|horas?|\d+)/],
  ['atendimento', 'Atendimento', /\bgross?ei?r\w*|\bgrosso\b|\bmal[ -]?educad\w*|\bmal atend\w*|\batendimento\b.{0,20}\b(pessimo|ruim|horrivel|fraco|lamentavel|deixa a desejar)\b|\b(pessimo|horrivel|mau|mal) atendimento\b|\b(descaso|desrespeit\w*|arrogan\w*|ignorad\w*|ma vontade|sem educacao)\b|\bfalta de (respeito|educacao)\b/],
  ['cobranca', 'Preço ou cobrança', /\b(muito|mais|bem) car[oa]s?\b|\bcobra\w*\b.{0,25}\b(a mais|errad\w*|indevid\w*|diferente)|\bpag\w+ a? ?mais\b|\bpreco\w* (alto|abusiv\w*|diferente|errad\w*)/],
  ['entrega', 'Entrega', /\b(nao|nunca)\b.{0,15}\b(entreg\w+|chegou)\b|\bentrega\b.{0,20}\b(atras\w*|errad\w*|demor\w*|ruim|pessim\w*)|\batras(o|ou|ada|ado)\b/],
  ['garantia', 'Garantia ou troca', /\bgarantia\b|\bdefeit\w*|\bquebr(ou|ada|ado)\b|\b(nao|recus\w+|negar\w*)\b.{0,20}\b(troc\w+|devol\w+|reembols\w+)/],
  ['contato', 'Contato', /\b(nao|nunca|ninguem) (atende\w*|respond\w*|retorn\w*)\b/]
];
var AVAL_FRASE = {
  peca: 'que a peça não tenha sido a correta', falta: 'que você não tenha encontrado o que procurava', demora: 'a demora',
  atendimento: 'a forma como você se sentiu no atendimento', cobranca: 'o transtorno com o valor', entrega: 'o problema com a entrega',
  garantia: 'o problema com o produto', contato: 'a dificuldade para falar com a gente'
};
var AVAL_PEDIDO = {
  peca: 'Conte qual é o veículo e a peça', falta: 'Conte qual produto você procurava', demora: 'Conte o dia e o horário da visita',
  atendimento: 'Conte o que aconteceu e o dia da visita', cobranca: 'Informe o número do pedido ou da nota', entrega: 'Informe o número do pedido',
  garantia: 'Informe o número do pedido ou da nota e o que aconteceu', contato: 'Conte por qual canal você tentou e quando'
};

function avalTemas_(texto) {
  var n = avalNorm_(texto);
  return AVAL_TEMAS.filter(function (t) { return t[2].test(n); }).map(function (t) { return t[0]; });
}
function avalRuim_(a) {
  if (a.nota <= 3) return true;
  var n = avalNorm_(a.texto);
  return avalTemas_(a.texto).length > 0 || AVAL.sensiveis.test(n) || /\bnao recomendo\b|\bnunca mais\b|\bpessim[oa]\b|\bdecepcion\w*/.test(n);
}

/** Resposta sugerida. Não cita nome de funcionário, não admite culpa e leva a conversa para o canal oficial. */
function avalSugerir_(a, local) {
  var nome = avalNome_(a.autor), ola = 'Olá' + (nome ? ', ' + nome : '') + '. ';
  var canal = avalTexto_(local.canal, 160).replace(/[.\s]+$/, ''), fim = ' ' + local.nome;
  var i = parseInt(avalHash_(a.id + a.autor).slice(0, 6), 16);
  var um = function (l) { return l[i % l.length]; };
  if (!avalRuim_(a)) {
    var n = avalNorm_(a.texto), motivo = '';
    if (/\b(atend\w+|equipe|vendedor\w*|simpatic\w*|educad\w*|atencios\w*)\b/.test(n)) motivo = um(['Ficamos felizes em saber que você gostou do atendimento.', 'Vamos passar o seu elogio para a equipe.', 'É muito bom saber que você foi bem atendido.']);
    else if (/\b(variedade|encontr\w+|tem de tudo|completa)\b/.test(n)) motivo = um(['Que bom que você encontrou o que precisava.', 'Ficamos felizes que a variedade ajudou.']);
    else if (/\b(preco\w*|barato|em conta)\b/.test(n)) motivo = um(['Que bom que o preço ajudou.', 'Ficamos felizes que você fez um bom negócio.']);
    else if (/\b(rapid\w+|agil\w*|pratic\w*)\b/.test(n)) motivo = um(['Que bom que tudo foi rápido.', 'Ficamos felizes que deu tudo certo sem demora.']);
    var obg = a.nota === 5 ? um(['Obrigado pelas 5 estrelas!', 'Muito obrigado pela avaliação!', 'Agradecemos a nota e a confiança!']) : um(['Obrigado pela avaliação!', 'Agradecemos a sua avaliação!']);
    return ola + obg + (motivo ? ' ' + motivo : '') + ' ' + um(['Conte com a gente quando precisar.', 'Até a próxima!', 'Será um prazer atender você de novo.']) + fim;
  }
  var falar = canal ? ' pelo ' + canal.replace(/^pelo /i, '') : ' pelos nossos canais oficiais';
  if (AVAL.sensiveis.test(avalNorm_(a.texto))) return ola + 'Levamos o seu relato a sério e queremos entender o que aconteceu. Por favor, fale diretamente com a gente' + falar + '.' + fim;
  var t = avalTemas_(a.texto).slice(0, 2);
  var abre = a.nota < 3 ? '' : a.texto ? 'Obrigado por contar como foi. ' : 'Obrigado pela avaliação. ';
  if (!t.length) return ola + abre + (a.texto ? 'Lamentamos que a sua experiência não tenha sido boa.' : a.nota >= 3 ? 'Queremos saber o que podemos melhorar.' : 'Lamentamos que a sua experiência não tenha sido boa e queremos entender o motivo.')
    + ' Conte os detalhes' + falar + '.' + fim;
  return ola + abre + 'Lamentamos ' + t.map(function (k) { return AVAL_FRASE[k]; }).join(' e ') + '. Queremos entender o que houve e ajudar. ' + AVAL_PEDIDO[t[0]] + falar + '.' + fim;
}

function avalConfig_(empresaId) {
  var cache = CacheService.getScriptCache(), k = 'avcfg:' + empresaId, c = null;
  try { c = JSON.parse(cache.get(k) || 'null'); } catch (e) { c = null; }
  if (!c) { c = fsGet_('empresas/' + empresaId + '/chamadosConfig/avaliacoes') || {}; cache.put(k, JSON.stringify(c), 600); }
  return c;
}
function avalLocal_(cfg, localId) { return (cfg.locais || []).filter(function (l) { return l.id === localId; })[0] || null; }

function avalPrazo_(horas) {
  var d = new Date(Date.now() + horas * 3600000), dia = Number(Utilities.formatDate(d, MON.fuso, 'u'));
  if (dia > 5) d = new Date(d.getTime() + (8 - dia) * 86400000);
  return d;
}

/** Abre o chamado da avaliação (uma vez só por avaliação). Se a pessoa mudou o texto depois, anota e atualiza a sugestão. */
function avalAbrir_(empresaId, cfg, local, a, vinculado) {
  var idDoc = 'gav-' + avalHash_(empresaId + '|' + a.id).slice(0, 24), caminho = 'empresas/' + empresaId + '/chamados/' + idDoc;
  var cache = CacheService.getScriptCache(), marca = avalHash_(a.nota + '|' + a.texto).slice(0, 12);
  if (cache.get('av:' + idDoc) === marca) return { id: idDoc, jaExistia: true };
  var agora = new Date(), atual = fsGet_(caminho), sug = avalSugerir_(a, local);
  if (atual) {
    var g = atual.google || {};
    if (g.nota !== a.nota || g.texto !== a.texto) {
      g.nota = a.nota; g.texto = a.texto; g.sugestao = sug; g.resposta = ''; g.erro = '';
      fsCriar_(caminho + '/mensagens', { autor: AVAL.autor, tipo: 'evento', texto: 'O cliente mudou a avaliação: ' + a.nota + ' de 5. ' + (a.texto || '(sem comentário)'), anexos: [], quando: agora });
      fsSet_(caminho, { google: g, googlePub: '', status: CH_ABERTOS.indexOf(atual.status) === -1 ? 'novo' : atual.status, statusDesde: agora, atualizadoEm: agora }, true);
    }
    cache.put('av:' + idDoc, marca, 21600);
    return { id: idDoc, numero: atual.numero, jaExistia: true };
  }
  var dep = cfg.departamentoId ? fsGet_('empresas/' + empresaId + '/departamentos/' + cfg.departamentoId) : null;
  if (!dep) throw new Error('Escolha o departamento em Configurações > Chamados > Avaliações do Google.');
  var numero = fsIncrementar_('empresas/' + empresaId + '/contadores/chamados', 'valor');
  var temas = avalTemas_(a.texto).map(function (k) { return AVAL_TEMAS.filter(function (t) { return t[0] === k; })[0][1]; });
  var texto = 'Avaliação no Google de ' + (a.autor || 'cliente') + ': ' + a.nota + ' de 5 (' + local.nome + (a.criadaEm ? ', ' + Utilities.formatDate(new Date(a.criadaEm), MON.fuso, 'dd/MM/yyyy') : '') + ').\n\n' + (a.texto || '(só deu a nota, sem comentário)');
  var c = {
    numero: numero, titulo: ('Google, nota ' + a.nota + ': ' + (a.texto ? a.texto.replace(/\s+/g, ' ') : a.autor || 'sem comentário')).slice(0, 110), descricao: texto,
    status: 'novo', prioridade: a.nota <= 2 ? 'alta' : 'media', prazoEm: avalPrazo_(a.nota <= 2 ? 24 : 48),
    departamentoId: cfg.departamentoId, departamentoNome: dep.nome || '', categoria: 'Avaliações do Google', assunto: temas[0] || 'Outros',
    unidadeId: '', unidadeNome: local.unidadeNome || local.nome, solicitante: AVAL.autor, responsavel: null, participantes: unicos_([AVAL.autor.email].concat(dep.integrantes || [])),
    campos: [], etiquetas: [], apoios: [], apoioEmails: [], seguidores: [], tempoStatus: {}, statusDesde: agora,
    criadoEm: agora, atualizadoEm: agora, ultimaMensagemEm: agora, ultimaMensagemPor: AVAL.autor.email, qtdMensagens: 1, qtdAnexos: 0, origem: 'google',
    google: { avaliacaoId: a.id, localId: local.id, loja: local.nome, autor: a.autor, nota: a.nota, texto: a.texto, criadaEm: a.criadaEm || '', temas: temas, sugestao: sug, resposta: '', vinculado: !!vinculado, por: '', publicadaEm: null, erro: '' },
    googlePub: ''
  };
  fsSet_(caminho, c, false);
  if (!fsGet_(caminho)) throw new Error('Não consegui gravar o chamado da avaliação.');
  fsCriar_(caminho + '/mensagens', { autor: AVAL.autor, tipo: 'mensagem', texto: texto, anexos: [], quando: agora });
  cache.put('av:' + idDoc, marca, 21600);
  try {
    var emp = fsGet_('empresas/' + empresaId) || {};
    enviarAviso_(integrantesDep_(empresaId, cfg.departamentoId), empresaId, idDoc, c, emp.nome || empresaId, 'Avaliação de ' + a.nota + ' de 5 no Google', 'Já há uma resposta sugerida no chamado.', texto);
  } catch (e) { Logger.log('Aviso da avaliação: ' + e); }
  return { id: idDoc, numero: numero };
}

function avalLimpar_(x) {
  var nota = Math.round(Number(x.nota));
  if (!(nota >= 1 && nota <= 5)) return null;
  var d = new Date(x.criadaEm || Date.now());
  return { id: avalTexto_(x.id, 400), autor: avalTexto_(x.autor, 80), nota: nota, texto: avalTexto_(x.texto, 4000), criadaEm: isNaN(d) ? '' : d.toISOString() };
}

function avaliacoesAcao_(b) {
  if (b.op === 'receber') return avalReceber_(b);
  var u = verificarUsuario_(String(b.idToken || ''));
  if (!u) return { ok: false, erro: 'Faça login de novo.' };
  var empresaId = String(b.empresaId || '').replace(/[^a-z0-9_-]/gi, '');
  if (!empresaId) return { ok: false, erro: 'Escolha a empresa.' };
  var gestor = u.papel === 'admin' || (u.papel === 'master' && u.empresaId === empresaId && modulosDoUsuario_(u).indexOf('chamados') !== -1);
  var props = PropertiesService.getScriptProperties();

  if (b.op === 'perfis' || b.op === 'vincular') {
    if (u.papel !== 'admin') return { ok: false, erro: 'Só a Axia liga um perfil do Google a uma empresa.' };
    var vinc = avalJson_('AVAL_VINCULOS'), perfis = avalJson_('AVAL_PERFIS');
    if (b.op === 'vincular') {
      var localId = String(b.localId || '').replace(/[^a-z0-9]/gi, ''), g = String(b.google || '');
      if (!localId || (g && !perfis[g])) return { ok: false, erro: 'Perfil do Google não encontrado.' };
      if (g && vinc[g] && (vinc[g].e !== empresaId || vinc[g].l !== localId)) return { ok: false, erro: 'Este perfil já está ligado a outra loja.' };
      Object.keys(vinc).forEach(function (k) { if (vinc[k].e === empresaId && vinc[k].l === localId) delete vinc[k]; });
      if (g) vinc[g] = { e: empresaId, l: localId };
      props.setProperty('AVAL_VINCULOS', JSON.stringify(vinc));
    }
    var meus = {};
    Object.keys(vinc).forEach(function (k) { if (vinc[k].e === empresaId) meus[vinc[k].l] = k; });
    return { ok: true, perfis: Object.keys(perfis).map(function (k) { return { id: k, nome: perfis[k] }; }), vinculos: meus, ultimaLeitura: props.getProperty('AVAL_ULTIMA') || '' };
  }
  if (b.op === 'cfgMudou') {
    if (!gestor) return { ok: false, erro: 'Só a gestão muda isto.' };
    CacheService.getScriptCache().remove('avcfg:' + empresaId);
    return { ok: true };
  }
  if (b.op === 'registrar') {
    if (!gestor) return { ok: false, erro: 'Só a gestão registra avaliações.' };
    var cfg = avalConfig_(empresaId), local = avalLocal_(cfg, String(b.localId || ''));
    if (!cfg.ativo || !local) return { ok: false, erro: 'Ligue as avaliações em Configurações > Chamados e cadastre a loja.' };
    var a = avalLimpar_({ id: 'manual', autor: b.autor, nota: b.nota, texto: b.texto, criadaEm: b.data ? String(b.data).slice(0, 10) + 'T12:00:00-03:00' : '' });
    if (!a || !a.autor) return { ok: false, erro: 'Informe o nome de quem avaliou e a nota.' };
    a.id = 'manual|' + local.id + '|' + avalNorm_(a.autor) + '|' + String(b.data || '').slice(0, 10);
    if (!avalRuim_(a)) return { ok: true, elogio: true, sugestao: avalSugerir_(a, local) };
    var lk = LockService.getScriptLock(); lk.waitLock(20000);
    try { var r = avalAbrir_(empresaId, cfg, local, a, false); } finally { lk.releaseLock(); }
    return { ok: true, chamadoId: r.id, numero: r.numero || null, jaExistia: !!r.jaExistia };
  }

  // Ações no chamado: salvar texto (quem atende), publicar e marcar como respondida (só gestão).
  var id = String(b.chamadoId || '').replace(/[^a-z0-9_-]/gi, ''), caminho = 'empresas/' + empresaId + '/chamados/' + id;
  var c = id ? fsGet_(caminho) : null;
  if (!c || !c.google) return { ok: false, erro: 'Chamado não encontrado.' };
  var atende = gestor || (u.empresaId === empresaId && modulosDoUsuario_(u).indexOf('chamados') !== -1 && integrantesDep_(empresaId, c.departamentoId).concat((c.responsavel && c.responsavel.email) || []).indexOf(u.email) !== -1);
  if (!atende) return { ok: false, erro: 'Você não atende este chamado.' };
  if (c.googlePub === 'fila') return { ok: false, erro: 'A resposta já está sendo enviada ao Google.' };
  var txt = avalTexto_(b.texto, AVAL.maxTexto);
  if (txt.length < 10) return { ok: false, erro: 'Escreva a resposta.' };
  var gg = c.google, agora = new Date(), upd = { atualizadoEm: agora }, nota = '';
  gg.resposta = txt; gg.erro = '';
  if (b.op === 'salvar') nota = u.nome + ' ajustou a resposta para o Google.';
  else if (b.op === 'publicar' || b.op === 'respondida') {
    if (!gestor) return { ok: false, erro: 'Só a gestão aprova a resposta.' };
    gg.por = u.nome;
    if (b.op === 'publicar') {
      if (!gg.vinculado) return { ok: false, erro: 'Esta avaliação foi registrada à mão. Copie a resposta, publique no Google e clique em "Já respondi no Google".' };
      upd.googlePub = 'fila'; nota = u.nome + ' aprovou a resposta. Ela vai para o Google em até 15 minutos.';
    } else { gg.publicadaEm = agora; upd.googlePub = 'publicada'; nota = u.nome + ' respondeu no Google: ' + txt; }
    if (c.status === 'novo') { upd.status = 'andamento'; upd.statusDesde = agora; }
  } else return { ok: false, erro: 'Operação inválida.' };
  upd.google = gg;
  fsSet_(caminho, upd, true);
  fsCriar_(caminho + '/mensagens', { autor: { email: u.email, nome: u.nome }, tipo: 'evento', texto: nota, anexos: [], quando: agora });
  return { ok: true };
}

/** O leitor prova quem é com o token de identidade do Google: conta contato@ e o código do projeto dele. */
function avalLeitorOk_(token) {
  var aud = PropertiesService.getScriptProperties().getProperty('AVAL_LEITOR');
  if (!aud || !token) return false;
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return false;
  var t = JSON.parse(r.getContentText());
  return t.aud === aud && String(t.email).toLowerCase() === MAIL.conta && String(t.email_verified) === 'true' && Number(t.exp) * 1000 > Date.now();
}

function avalReceber_(b) {
  if (!avalLeitorOk_(String(b.identidade || ''))) return { ok: false, erro: 'leitor' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, erro: 'ocupado' };
  try {
    var props = PropertiesService.getScriptProperties(), agora = new Date();
    if (b.perfis) props.setProperty('AVAL_PERFIS', JSON.stringify(b.perfis));
    props.setProperty('AVAL_ULTIMA', agora.toISOString());
    var vinc = avalJson_('AVAL_VINCULOS'), publicar = [], abertos = 0, elogios = 0, erros = [], empresas = {};
    Object.keys(vinc).forEach(function (k) { empresas[vinc[k].e] = true; });

    // 1) O que o leitor acabou de publicar
    (b.resultados || []).slice(0, 50).forEach(function (r) {
      var e = String(r.e || ''), id = String(r.c || '').replace(/[^a-z0-9_-]/gi, '');
      if (!empresas[e] || !id) return;
      var cam = 'empresas/' + e + '/chamados/' + id, c = fsGet_(cam);
      if (!c || !c.google || c.googlePub !== 'fila') return;
      var g = c.google;
      if (r.ok) { g.publicadaEm = agora; g.erro = ''; } else g.erro = avalTexto_(r.erro, 200) || 'O Google não aceitou a resposta.';
      fsSet_(cam, { google: g, googlePub: r.ok ? 'publicada' : 'erro', atualizadoEm: agora }, true);
      fsCriar_(cam + '/mensagens', { autor: AVAL.autor, tipo: 'evento', texto: r.ok ? 'Resposta publicada no Google: ' + g.resposta : 'A resposta não foi publicada: ' + g.erro, anexos: [], quando: agora });
    });

    // 2) Avaliações sem resposta
    (b.avaliacoes || []).slice(0, 500).forEach(function (x) {
      var v = vinc[String(x.perfil || '')], a = v && avalLimpar_(x);
      if (!a || !a.id) return;
      var cfg = avalConfig_(v.e), local = avalLocal_(cfg, v.l);
      if (!cfg.ativo || !cfg.autorizado || !local || !cfg.desde || !a.criadaEm || a.criadaEm < cfg.desde) return;
      try {
        if (avalRuim_(a)) {
          if (abertos >= AVAL.maxPorCiclo) return;
          if (!avalAbrir_(v.e, cfg, local, a, true).jaExistia) abertos++;
        } else if (local.autoElogios && elogios < AVAL.maxElogios) {
          elogios++;
          publicar.push({ id: a.id, texto: avalSugerir_(a, local) });
        }
      } catch (err) { erros.push(v.e + ': ' + String(err.message || err).slice(0, 150)); }
    });

    // 3) Respostas aprovadas na fila
    Object.keys(empresas).forEach(function (e) {
      fsQuery_('empresas/' + e, { from: [{ collectionId: 'chamados' }], where: { fieldFilter: { field: { fieldPath: 'googlePub' }, op: 'EQUAL', value: { stringValue: 'fila' } } }, limit: 20 })
        .forEach(function (c) { if (c.google && c.google.vinculado && c.google.resposta) publicar.push({ id: c.google.avaliacaoId, texto: c.google.resposta, e: e, c: c._id }); });
    });
    if (erros.length) Logger.log('Avaliações: ' + erros.join(' | '));
    return { ok: true, publicar: publicar, abertos: abertos, erros: erros };
  } finally { lock.releaseLock(); }
}
