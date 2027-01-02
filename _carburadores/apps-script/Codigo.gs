/**
 * CATÁLOGO DE CARBURADORES — Axia
 * Arquivo: Código.gs (entrada do Web App)
 *
 * Público: consulta do catálogo (catListar, catFotos) e sinal de uso (axiaPing).
 * Com login do portal: vendas, importação, configurações e edição de produtos, sempre por axiaRestrito(sid, ...).
 * Toda função que não pode ser chamada pelo navegador termina com "_".
 *
 * A tela fica em index.html e carrega o visual de https://www.axiasuporte.com.br/assets/carburadores/
 */
var CATALOGO_SISTEMA_ID = 'catalogo-mecar';

function doGet(e) {
  var pagina = String((e && e.parameter && e.parameter.page) || '').toLowerCase();
  var acesso = AxiaAuth.exigirAcesso(e, CATALOGO_SISTEMA_ID);
  if (!acesso.ok) return acesso.pagina;

  var saida = HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Catálogo de Carburadores | Axia')
    .setFaviconUrl('https://www.axiasuporte.com.br/assets/carburadores/favicon.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);

  // Endereços antigos (?page=ml-dashboard, ml-upload, ml-config) abrem a aba certa.
  var aba = /config/.test(pagina) ? 'config' : /dashboard|upload/.test(pagina) ? 'vendas' : 'catalogo';
  saida.append('<script>window.ABA_INICIAL="' + aba + '";</script>');
  return AxiaAuth.anexarSessao(saida, acesso.sessao);
}

/**
 * Única porta para o que exige login. Confere a sessão do portal antes de qualquer coisa.
 * Devolve texto JSON (o google.script.run não transporta datas).
 */
function axiaRestrito(sid, acao, dados) {
  var sessao = AxiaAuth.sessao(sid);
  dados = dados || {};
  var r;
  switch (String(acao)) {
    case 'vendas': r = mlObterDashboard_(dados); break;
    case 'importar': r = mlProcessarUploadCsv_(dados); break;
    case 'config': r = mlListarConfiguracoes_(); break;
    case 'salvarSku': r = mlSalvarSkuCarburador_(dados); break;
    case 'salvarPalavra': r = mlSalvarPalavraCarburador_(dados); break;
    case 'salvarProduto': r = catSalvar_(dados, sessao); break;
    default: throw new Error('Ação desconhecida.');
  }
  return JSON.stringify(r);
}
