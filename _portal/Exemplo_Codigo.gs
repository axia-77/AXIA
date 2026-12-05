/**
 * Exemplo de sistema Apps Script protegido pela Área do cliente Axia (AxiaAuth v2).
 * Copie AxiaAuth.gs para o projeto. Troque 'sigati' pelo id do sistema no catálogo do portal (coleção "sistemas").
 *
 * Mudança mínima num sistema que já existe: só o doGet. O resto do código continua igual.
 */
var SISTEMA_ID = 'sigati';

function doGet(e) {
  var acesso = AxiaAuth.exigirAcesso(e, SISTEMA_ID);
  if (!acesso.ok) return acesso.pagina;          // só acontece no modo 'exigir'

  // ---- a saída que o sistema já montava (template ou arquivo) ----
  var saida = HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('SigaTI | Axia')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');

  // Entrega window.AXIA = { sid, nome, email, empresa, papel } ao navegador (null se anônimo)
  return AxiaAuth.anexarSessao(saida, acesso.sessao);
}

/** Exemplo de função chamada pelo HTML: google.script.run.listarChamados(window.AXIA && AXIA.sid) */
function listarChamados(sid) {
  var s = AxiaAuth.sessao(sid);            // lança erro se a sessão expirou (use sessaoOuNull no modo 'opcional')
  // ... busque apenas os dados da empresa s.empresaId ...
  return { empresa: s.empresa, usuario: s.email, chamados: [] };
}

/*
Index.html (trecho):

<script>
  var SID = window.AXIA && window.AXIA.sid;
  if (window.AXIA) document.getElementById('usuario').textContent = AXIA.nome;
  google.script.run
    .withSuccessHandler(function (r) { console.log(r); })
    .withFailureHandler(function (err) { alert(err.message); })
    .listarChamados(SID);
</script>
*/
