# Catálogo de Carburadores (antigo Catálogo MECAR)

Modelo 2, "Garagem de coleção", escolhido em 02/01/2027. Sem menção ao Heimdall na tela.

- **Sistema:** projeto Apps Script "Catálogo MECAR", mesmo link /exec de antes. Id no portal: `catalogo-mecar`.
- **Visual:** `assets/carburadores/` (app.css, app.js, imagens), carregado pelo `index.html` do projeto. Ao mudar, suba o `?v=` nos dois endereços do `index.html` e publique nova versão.
- **Servidor:** `_carburadores/apps-script/` (Codigo.gs, api.gs, index.html) + `_portal/AxiaAuth.gs` + módulo ML_* (fica só no Apps Script).
- **Produtos:** planilha MECAR_CADPRO_COMPLETO, 1ª aba. Mudança feita direto na planilha aparece em até 5 min.
- **Fotos:** coluna IMAGENS com o link da pasta no Drive, compartilhada como "qualquer pessoa com o link".
- **Acesso:** consulta pública; vendas, importação, configurações e edição só com o login do portal (`axiaRestrito` confere a sessão no servidor). A senha antiga no código da página foi retirada.
- **Regra:** função do servidor que não é pública termina com `_`.

- **Implantações:** só a oficial (versão 40) está ativa. Em 02/01/2027 foram arquivadas a versão 26 (16/06/2026), Mecar_v3, Mecar_v2 e Mecar_v1 (12/06/2026). Para consulta: Implantar > Gerenciar implantações > Arquivados, e o Histórico do projeto. Ao publicar, edite a implantação oficial (lápis > Nova versão); não crie outra, para o link não mudar.
