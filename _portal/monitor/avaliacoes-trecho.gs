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
