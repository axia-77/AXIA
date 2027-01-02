/**
 * CATÁLOGO DE CARBURADORES — Axia
 * Arquivo: api.gs (produtos e fotos)
 * Fonte: planilha MECAR_CADPRO_COMPLETO, primeira aba, na mesma pasta do projeto.
 */
var CATALOGO_PLANILHA_ID = '1zCwZysefnafk6pDIgbY9ahwaD9LpsNO4QTkYz2xaIIA';
var CATALOGO_CACHE = 'catalogo:produtos:v1';

// Campos que a edição pode alterar (cabeçalhos da planilha).
var CATALOGO_EDITAVEIS = ['CODIGO_FABRICA', 'CODIGO_ORIGINAL', 'VEICULOS', 'COMBUSTIVEL', 'ANO', 'MODELO', 'OBSERVACOES', 'IMAGENS',
  'GIGLE_1', 'GIGLE_2', 'FLAUTA_1', 'FLAUTA_2', 'RESPIRO_1', 'RESPIRO_2', 'ML_1', 'ML_2', 'RESPIRO_ML_1', 'RESPIRO_ML_2',
  'INJETOR_1', 'INJETOR_2', 'VALVULA_BOIA', 'DIFUSOR_1', 'DIFUSOR_2', 'ALVO_JATO'];

function catAba_() {
  return SpreadsheetApp.openById(CATALOGO_PLANILHA_ID).getSheets()[0];
}

/** Público: todos os produtos, em texto JSON. Cada um leva a linha da planilha em "_l". */
function catListar() {
  var cache = CacheService.getScriptCache();
  var pronto = cache.get(CATALOGO_CACHE);
  if (pronto) return pronto;
  var v = catAba_().getDataRange().getDisplayValues();
  var cab = v[0].map(function (h) { return String(h).trim(); });
  var lista = [];
  for (var i = 1; i < v.length; i++) {
    var o = { _l: i + 1 }, tem = false;
    cab.forEach(function (h, j) {
      var x = String(v[i][j] || '').trim();
      if (!h || !x || x === '-') return;
      if (h === 'IMAGENS') { o.fotos = true; return; } // o endereço da pasta não vai para o navegador de visitantes
      o[h] = h === 'VEICULOS' ? x.replace(/\bOpara\b/g, 'Opala') : x;
      tem = true;
    });
    if (tem && o.CODIGO_FABRICA) lista.push(o);
  }
  var txt = JSON.stringify(lista);
  try { cache.put(CATALOGO_CACHE, txt, 300); } catch (e) {}
  return txt;
}

/** Público: ids das fotos do produto daquela linha. Só abre pastas que estão na planilha. */
function catFotos(linha) {
  linha = parseInt(linha, 10);
  if (!(linha >= 2 && linha <= 5000)) return [];
  var cache = CacheService.getScriptCache(), chave = 'catalogo:fotos:' + linha, pronto = cache.get(chave);
  if (pronto) return JSON.parse(pronto);
  var aba = catAba_();
  if (linha > aba.getLastRow()) return [];
  var cab = aba.getRange(1, 1, 1, aba.getLastColumn()).getDisplayValues()[0];
  var col = cab.indexOf('IMAGENS') + 1;
  if (!col) return [];
  var m = String(aba.getRange(linha, col).getDisplayValue()).match(/[-\w]{25,}/);
  if (!m) return [];
  var fotos = [];
  try {
    var it = DriveApp.getFolderById(m[0]).getFiles();
    while (it.hasNext() && fotos.length < 40) {
      var f = it.next();
      if (/^image\//.test(f.getMimeType())) fotos.push({ n: f.getName(), id: f.getId() });
    }
  } catch (e) { return []; }
  fotos.sort(function (a, b) { return (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0) || a.n.localeCompare(b.n); });
  var ids = fotos.map(function (f) { return f.id; });
  cache.put(chave, JSON.stringify(ids), 1800);
  return ids;
}

/** Com login: grava só os campos alterados, depois de conferir que a linha ainda é do mesmo produto. */
function catSalvar_(d, sessao) {
  var linha = parseInt(d.linha, 10), campos = d.campos || {};
  var trava = LockService.getScriptLock();
  trava.waitLock(15000);
  try {
    var aba = catAba_();
    if (!(linha >= 2 && linha <= aba.getLastRow())) return { sucesso: false, mensagem: 'Produto não encontrado.' };
    var cab = aba.getRange(1, 1, 1, aba.getLastColumn()).getDisplayValues()[0];
    var atual = String(aba.getRange(linha, cab.indexOf('CODIGO_FABRICA') + 1).getDisplayValue()).trim();
    if (atual !== String(d.codigo || '').trim()) {
      return { sucesso: false, mensagem: 'A planilha mudou desde que você abriu a tela. Atualize a página e tente de novo.' };
    }
    if ('CODIGO_FABRICA' in campos && !String(campos.CODIGO_FABRICA).trim()) return { sucesso: false, mensagem: 'O código do fabricante não pode ficar vazio.' };
    var n = 0;
    Object.keys(campos).forEach(function (k) {
      var col = cab.indexOf(k) + 1;
      if (CATALOGO_EDITAVEIS.indexOf(k) === -1 || !col) return;
      var x = String(campos[k] == null ? '' : campos[k]).trim().slice(0, 2000);
      aba.getRange(linha, col).setNumberFormat('@').setValue(x || '-');
      n++;
    });
    SpreadsheetApp.flush();
    CacheService.getScriptCache().removeAll([CATALOGO_CACHE, 'catalogo:fotos:' + linha]);
    console.log('Catálogo: linha ' + linha + ', ' + n + ' campo(s) alterado(s) por ' + sessao.email);
    return { sucesso: true, mensagem: n ? 'Alterações salvas.' : 'Nada para salvar.' };
  } finally {
    trava.releaseLock();
  }
}
