/**
 * Exemplo de sistema Apps Script protegido pela Área do cliente Axia.
 * Troque 'sigati' pelo id do sistema cadastrado em empresas/{empresaId}.sistemas no Firestore.
 * Se a AxiaAuth foi adicionada como biblioteca, use o prefixo AxiaAuth.; se o arquivo foi copiado para o projeto, chame direto.
 */
var SISTEMA_ID = 'sigati';

function doGet(e) {
  var acesso = AxiaAuth.exigirAcesso(e, SISTEMA_ID);
  if (!acesso.ok) return acesso.pagina;

  var t = HtmlService.createTemplateFromFile('Index');
  t.sid = acesso.sessao.sid;               // vai para o HTML e volta em cada chamada google.script.run
  t.usuario = acesso.sessao.nome;
  t.empresa = acesso.sessao.empresa;
  return t.evaluate()
    .setTitle('SigaTI | Axia')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Exemplo de função chamada pelo HTML: google.script.run.listarChamados(SID) */
function listarChamados(sid) {
  var s = AxiaAuth.sessao(sid);            // lança erro se a sessão expirou
  // ... busque apenas os dados da empresa s.empresaId ...
  return { empresa: s.empresa, usuario: s.email, chamados: [] };
}

/*
Index.html (trecho):

<script>
  var SID = <?= sid ?>;
  google.script.run
    .withSuccessHandler(function (r) { console.log(r); })
    .withFailureHandler(function (err) { alert(err.message); })
    .listarChamados(SID);
</script>
*/
