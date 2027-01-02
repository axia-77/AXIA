# Área do cliente Axia: configuração

Login único (Google ou link por e-mail) pelo Firebase Authentication. Cadastro de usuários e empresas no Firestore.
Sistemas em Apps Script validam o acesso com a biblioteca `AxiaAuth.gs`.

## Arquivos

| Arquivo | Para que serve |
| --- | --- |
| `/portal/index.html`, `/portal/portal.js`, `/assets/portal.css` | Página da Área do cliente (publicada em /portal/) |
| `/portal/firebase-config.js` | Dados do app da Web do Firebase (preencher) |
| `_portal/firestore.rules` | Regras de segurança do Firestore (colar no console) |
| `_portal/AxiaAuth.gs` | Biblioteca de acesso para os sistemas Apps Script |
| `_portal/Exemplo_Codigo.gs` | Exemplo de `doGet` protegido |

## Passo a passo no Firebase (projeto `axia-portal`, conta contato@axiasuporte.com.br)

1. Criar o projeto `axia-portal` (Google Analytics pode ficar desligado).
2. Authentication > Começar > ativar **Google** e **E-mail/senha** com **Link de e-mail (login sem senha)**.
3. Authentication > Configurações > Domínios autorizados > adicionar `www.axiasuporte.com.br` e `axiasuporte.com.br`.
4. Firestore Database > Criar banco > modo de produção > local `southamerica-east1` (São Paulo).
5. Firestore > Regras > colar `firestore.rules` > Publicar.
6. Configurações do projeto > Seus apps > Web (`</>`) > apelido "Portal" > copiar `apiKey`, `messagingSenderId` e `appId` para `portal/firebase-config.js`.
7. Copiar a mesma `apiKey` para `AXIA_AUTH_CONFIG.apiKey` em `AxiaAuth.gs`.

## Login do portal nos sistemas (AxiaAuth v2)

Quem libera os sistemas é a tela Configurações do portal: cada usuário tem a lista `sistemas` em `usuarios/{email}`.
Administrador da Axia acessa tudo. A AxiaAuth segue a mesma regra.

Para ligar o login do portal num sistema Apps Script:

1. Copiar `AxiaAuth.gs` para o projeto do sistema (arquivo inteiro).
2. No `doGet(e)`, envolver a saída que já existe (veja `Exemplo_Codigo.gs`):
   ```
   var acesso = AxiaAuth.exigirAcesso(e, 'id-do-sistema');
   if (!acesso.ok) return acesso.pagina;
   var saida = ...como antes...;
   return AxiaAuth.anexarSessao(saida, acesso.sessao);
   ```
3. Atualizar `AxiaTelemetria.gs` e o trecho de `AxiaTelemetria.html` para a versão nova (passa o login para o painel).
4. No editor, escolher a função `axiaAutorizar` e clicar em **Executar** uma vez, aprovando as permissões.
   Sem isso o Google bloqueia as chamadas externas e o sistema segue como anônimo (o log mostra "servico_indisponivel").
5. Publicar nova versão na mesma implantação (Executar como "Eu", acesso "Qualquer pessoa").
6. No portal, Configurações > Catálogo de sistemas > **Login do portal: ligado**.

Modos em `AXIA_AUTH_CONFIG.modo`:

| Modo | Quem abre pelo portal | Quem abre pelo link antigo |
| --- | --- | --- |
| `opcional` (padrão) | Entra identificado, com nome no painel | Entra como anônimo, como hoje |
| `exigir` | Entra se o sistema estiver liberado para ele | Vê a tela "Acesso pela Área do cliente" |

Comece em `opcional`. Passe para `exigir` quando todos os usuários do sistema já tiverem acesso no portal.

## Painel de monitoramento (/portal/painel/)

Só administradores. Mostra, por sistema: se está no ar, tempo de resposta, disponibilidade nas últimas 24 h
(barras por hora), quem está online agora, usuários e acessos do dia.

Dados no Firestore (gravados pelo robô, lidos só por admin):

| Coleção | Conteúdo |
| --- | --- |
| `sistemas/{id}` | Catálogo: nome, descrição, url, cor, ícone, plataforma, monitorar, ativo, auth |
| `status/{id}` | Última verificação: estado (ok, lento, fora), ms, detalhe, online, usuariosOnline |
| `metricas/{id}_{AAAAMMDD}` | Por hora: checks, ups, msSoma, picoOnline, acessos; mapa usuarios do dia |
| `presenca/{id}__{sessao}` | Sinal de vida de cada sessão aberta (limpo após 12 h) |

## Axia Monitor (robô em Apps Script, conta contato@)

Arquivos em `_portal/monitor/` (`Codigo.gs` e `appsscript.json`).

1. Novo projeto Apps Script "Axia Monitor" na conta contato@axiasuporte.com.br.
2. Configurações do projeto > marcar "Mostrar arquivo de manifesto appsscript.json" e colar o `appsscript.json`.
3. Colar `Codigo.gs`. Executar `instalar` uma vez e autorizar. Ele cria a chave da telemetria e o gatilho de 5 em 5 min.
4. Implantar > Nova implantação > App da Web (executar como eu, acesso: qualquer pessoa). Guardar a URL /exec.
5. Anexos dos chamados (Etapa 2): executar `autorizarDrive` uma vez.
6. Avisos de chamados por e-mail (Etapa 3): executar `instalarAlertasEmail` uma vez e autorizar o envio de e-mail.
   Ele cria o gatilho `verificarPrazos` (15 em 15 min, só das 7h às 20h) e manda um e-mail de teste para contato@.
7. Comunicados (Etapa 5): sem permissão nova. Os anexos ficam em "Axia Portal - Anexos de chamados/<empresa>/comunicados/<id>"
   e o e-mail sai pelo evento `comunicado` (uma vez por comunicado, campo `avisadoEm`).
9. Alertas no celular: executar `autorizarAlertas` uma vez (permissão do Firebase Cloud Messaging) ANTES de publicar a versão.
   A chave pública (VAPID) está em portal/portal.js; foi gerada no Console do Firebase > Configurações > Cloud Messaging.
8. Checklist (Etapa 6): sem permissão nova. As fotos ficam em "Axia Portal - Anexos de chamados/<empresa>/checklists/<id>".

Sempre que um escopo novo entrar no `appsscript.json`, rode a função de autorização no editor ANTES de publicar
a nova versão (Implantar > Gerenciar implantações > editar > Nova versão). Senão o app da web para de responder.

## Telemetria nos sistemas (online e acessos)

Arquivos em `_portal/telemetria/`. Para cada sistema:

1. Copiar `AxiaTelemetria.gs` para o projeto e preencher SISTEMA_ID (o mesmo id do catálogo), URL do Axia Monitor e CHAVE.
2. Colar o trecho de `AxiaTelemetria.html` antes de `</body>` no HTML principal.
3. Publicar nova versão do sistema. Sem isso, o painel mostra só a disponibilidade ("sem telemetria").


## APIS (/apis/): produto de gestão de redes

O APIS usa o mesmo código do portal. `portal/portal.js` percebe que está em `/apis/` e mostra só Chamados,
Comunicados, Checklist, Configurações e Minha conta, e só deixa entrar quem tem o sistema "apis" liberado
(ou administrador Axia). A página, o manifesto do app, o service worker e os ícones de `/apis/` são gerados:

    python3 _portal/gerar_apis.py

Rode sempre que mudar `portal/index.html`, `portal/sw.js` ou `portal/offline.html`. A marca (SVG da abelha e
das logos) fica em `_portal/apis-marca/`.

## Fase 1 do LYNX/APIS — Inventário de ativos (migração do SigaTI)

O que publicar (juntos, nesta ordem):
1. **Regras do Firestore** (`_portal/firestore.rules`): já incluem a Etapa A4 (trava de módulos) + `ativos`, `ativos/*/eventos` e `inventarioConfig`. Master sem lista individual passa a ter também o módulo `inventario`.
2. **Robô Axia Monitor** (`_portal/monitor/Codigo.gs`): novo alvo de anexo `ativo` (fotos e nota fiscal em Drive > Axia Portal - Anexos > empresa > inventario > ativo). Nova versão da implantação (v9). Não pede permissão nova.
3. **Site**: `portal/inventario.js`, `portal/vendor/qrcode.js` (gerador de QR, licença MIT), `portal/portal.js`, `portal/index.html`, `assets/portal.css` e `apis/` regerado com `python3 _portal/gerar_apis.py`.

Como migrar os ativos do SigaTI:
- No SigaTI, abra a planilha do sistema e baixe a aba **DB_Ativos** como Excel (Arquivo > Fazer download > .xlsx). Ela traz também os links das fotos e da nota fiscal. Serve também o botão "Exportar inventário" do SigaTI (sem as fotos).
- No APIS, Inventário > Importar planilha. O QR code é a chave: importar de novo atualiza, não duplica.
- Unidades com o mesmo nome das unidades do APIS são ligadas sozinhas; as demais ficam com o nome guardado.
- Senhas (CREDENCIAIS_ACESSO) **não** são importadas: o ativo só marca que tem credencial no SigaTI. Elas vêm na fase de Serviços.

Quem vê: módulo "Inventário de TI (APIS)" no perfil de acesso ou na liberação individual. Master e Axia veem tudo e são os únicos que excluem ativos e mudam as regras de depreciação.

## Fase 2 — Ordens de serviço no APIS

Publicar juntos: regras do Firestore (`ordens`, `ordens/*/eventos` e contador `os`) e o site (`portal/ordens.js`, ajustes em `inventario.js`, `chamados.js`, `portal.js`, `index.html`, `portal.css`, `apis/` regerado). O robô não muda.
- Menu "Ordens de serviço" no APIS, com a mesma permissão do Inventário.
- Chamado → OS: no chamado, botão "Abrir OS" (para quem atende e tem o inventário). Ficha do ativo → "+ Abrir OS".
- Ativo em manutenção: ao abrir com a opção marcada, o ativo vai para "Em manutenção" e volta ao status anterior quando a OS é concluída ou cancelada.
- Migração: baixar a aba DB_OS do SigaTI como Excel e usar "Importar do SigaTI" (só master/Axia). Importe os ativos antes. A numeração continua a do SigaTI.

## Fase 3 — Termos, colaboradores e almoxarifado no APIS

Publicar juntos: regras do Firestore (`colaboradores`, `termos`, `contadores/termos`, `almoxarifado`, `almoxMov`, `inventarioConfig/termos`), robô Axia Monitor v10 (alvo de anexo `termo`, para o termo assinado) e o site (`portal/termos.js`, `portal/almox.js`, `portal.js`, `index.html`, `portal.css`, `apis/` regerado).
- Menus "Termos e colaboradores" e "Almoxarifado", com a permissão do Inventário.
- Termo: escolhe o colaborador e os equipamentos (já vêm marcados os que estão com ele), emite com número próprio, imprime/salva em PDF pelo navegador, recebe o arquivo assinado (Drive, privado), registra devolução (tira o responsável dos ativos) ou cancela (só gestão). Os dados do termo ficam congelados na emissão.
- Cláusulas: aba Cláusulas (só gestão); começam com o texto do SigaTI.
- Almoxarifado: catálogo com mínimo, entradas, saídas (com destino, unidade e nº da OS) e ajuste de saldo (gestão), sempre em transação; contador no menu dos itens abaixo do mínimo.
- Migração: abas DB_Colaboradores e DB_Responsaveis (juntas pelo CPF ou nome), DB_Termos (mantém os links do PDF e do assinado) e DB_Almoxarifado.

## Fase 4 — Serviços de TI e senhas no APIS

Publicar juntos: regras do Firestore (`servicos`, `auditoria`, proteção de `segredos` em `ativos`, módulo `senhas`), robô Axia Monitor v11 (ação `segredo` com AES-256 + HMAC e a biblioteca aes-js embutida; alvo de anexo `servico`) e o site (`portal/servicos.js` e ajustes).

Depois de publicar o robô:
1. No editor do robô, rode `testarSenhasApis` uma vez: cria a chave do APIS (propriedade `APIS_CHAVE_MESTRA_V1`) e confere a cifra. **Guarde uma cópia dessa propriedade em lugar seguro** (sem ela as senhas não voltam).
2. Para migrar as senhas do SigaTI: no projeto do SigaTI, Configurações do projeto > Propriedades do script, copie o valor de `SIGATI_MASTER_KEY_V1` e crie a mesma propriedade no robô (e `SIGATI_SERVICOS_CRYPTO_KEY`, se existir). Quem faz essa cópia é você; a chave não passa pelo portal.
3. No APIS: Serviços de TI > Importar do SigaTI (planilha inteira em .xlsx) e, para as credenciais dos ativos, Inventário > Importar planilha com a aba DB_Ativos. Depois, "Migrar senhas do SigaTI".
4. Concluída a migração, a propriedade `SIGATI_MASTER_KEY_V1` pode ser apagada do robô.

Permissão "Ver senhas de serviços e ativos (APIS)": master e Axia sempre; para os demais, marque no perfil de acesso ou na liberação individual. Toda revelação ou alteração vai para empresas/{e}/auditoria.

## Etapa A3 — Portal enxuto (Suporte Axia), avisos da Axia e formulário de contato do site

Publicar juntos: regras (`suporte`, `suporte/*/mensagens`, `suporteContador`, `avisosAxia`, `leads`), robô v12 (ações `contato` e `suporte`, alvo de anexo `suporte`, links de chamados e comunicados apontando para /apis/) e o site (portal, `portal/suporte.js`, home com o formulário, `assets/site.css`, `assets/site.js`).
- Portal (/portal/) passa a ter: Painel, Meus sistemas, Suporte Axia, Avisos da Axia, Configurações e Minha conta. Chamados, comunicados e checklist da rede ficam só no APIS; links antigos do portal levam para o APIS (quem tem o APIS liberado).
- Suporte Axia: cliente abre chamado para a Axia escolhendo o sistema (tipo, impacto, prints); a Axia vê todos os clientes, assume, responde e muda a situação; o cliente confirma a solução. Avisos por e-mail e celular.
- Avisos da Axia: novidades e manutenções para todos os clientes ou escolhidos, com alerta no celular.
- Formulário de contato (home, seção #contato): guarda em `leads`, manda e-mail para contato@ (responder vai para o visitante) e alerta os administradores. Aba "Contatos do site" em Suporte Axia (só Axia). Anti-spam: campo escondido, tempo mínimo e limite por hora.

## Etapa P0 — módulos contratados e perfis com menus (validada em 07/12/2026)
- Configurações → Empresas e catálogo → "Módulos contratados" (só Axia): grava `empresas/{id}.modulos`. Sem a lista, a empresa tem todos os módulos prontos.
- Perfis de acesso: módulos por grupo e menus ocultos (`perfis/{id}.menusOcultos`, formato `modulo.menu`). Master e Axia veem todos os menus.
- Gestão de TI separada em `inventario`, `ordens`, `termos`, `almoxarifado`, `servicos` e `senhas`. Lista antiga com só `inventario` libera os quatro novos (telas, regras e robô).
- Publicado: regras (commit 3c0db95), robô v13, site.

## Etapa P1 — chamados departamentalizados (validada em 07/12/2026)
- Departamento: `tipo` (atendimento | apoio), `modo` (fila | designado), `membros` [{ email, nome, recebe, veTodos, interage }]. Sem `membros` = todos os integrantes com as três opções (como antes).
- Assunto: `descricao`, `responsaveis` (revezam pelo número do chamado no modo designado) e `campos` (formulário; `noTitulo` monta o título).
- Chamado: `campos`, `apoios`, `apoioEmails`, `seguidores`, `etiquetas`, `tempoStatus`, `statusDesde`. `participantes` = solicitante + responsável + apoio + quem acompanha + quem "vê todos" + (sem responsável) quem "recebe".
- `chamadosConfig/geral`: `etiquetas`, `feriados` (AAAA-MM-DD, fora do prazo), `solicitanteReabre`, `unidadeVeEtiquetas`.
- Robô v14: avisos só para quem recebe; chamado com responsável avisa só ele; evento `apoio` avisa `apoioEmails`.
- Publicado: regras (commit f1b1d58), robô v14, site.

## Etapa P2 — comunicados completos (validada em 07/12/2026)
- Status: `rascunho` | `agendado` | `publicado` | `arquivado`. Rascunho e agendado têm `publicadoEm: null`; agendado tem `publicarEm` e `avisar`.
- Público `selecao`: `unidades`, `departamentos` (integrantes), `perfis`, `pessoas` → `destinatarios` calculado ao salvar.
- `comunicadosModelos/{id}`: { nome, titulo, texto, categoria } (só gestão).
- Robô v15: `publicarAgendados_()` roda dentro de `verificarPrazos` (gatilho de 15 min), publica e avisa.
- Publicado: regras (commit f3eeb38), robô v15, site.

## Etapa P3 — checklist completo (validada em 07/12/2026)
- `checklistAgenda/{id}`: { modeloId, modeloNome, unidadeId, unidadeNome, responsavel, frequencia (diaria|semanal|quinzenal|mensal), inicio, ativo, ultimaEm, ultimaNota, ultimaAplicacaoId, alertaCiclo }.
- Vence em (ultimaEm ou inicio) + período. Concluir uma aplicação atualiza as agendas do mesmo checklist e unidade.
- Abas novas: Painel (ranking, evolução mensal, não conformidades frequentes, CSV de ações) e Agenda (gestão).
- Robô v16: `avisarAgendaChecklist_()` no gatilho de 15 min (7h–20h), uma vez por vencimento.
- Publicado: regras (commit 601f87d), robô v16, site.

## Etapa P4 — tarefas e projetos (validada em 07/12/2026)
- `projetos/{id}` (tipo projeto | implantacao), `tarefas/{id}` (projetoId vazio = avulsa), `projetoModelos/{id}`. Detalhes no topo de `portal/projetos.js`.
- Quem vê: gestão tudo; demais pelo `participantes` (time do projeto; na tarefa, criador + responsável + time).
- Fim projetado = maior prazo das tarefas; atrasado se passar do fim planejado, se o fim planejado vencer ou se houver tarefa atrasada.
- Master sem lista individual passa a ter todos os módulos do catálogo (telas, regras e robô).
- Robô v17: evento `tarefa` avisa o responsável (e-mail e celular).
- Publicado: regras (commit afc8ce8), robô v17, site.

## Etapa P5 — implantação de unidades (validada em 07/12/2026)
- Página `#implantacao` (módulo `implantacao`) usa a tela de projetos com `tipo: "implantacao"`; a unidade vai para "implantacao" ao criar e para "ativa" ao concluir (só gestão grava unidades).
- Checkpoints: tarefa com `checkpoint: true`; projeto com `faseAtual`; só avança de fase (e só conclui) sem checkpoint pendente. Vale também para projetos.
- Publicado só o site (commit 20ed50e).

## Etapa P6 — unidades, analytics e pesquisas (validada em 07/12/2026)
- Unidade: novos campos `endereco`, `cep`, `responsavel`, `horario`, `inauguracao`, `obs`.
- `#analytics` (módulo `analytics`): fichas por UF/cidade; aba Analytics (gestão) cruza chamados, aplicações de checklist, projetos e respostas de NPS/humor por unidade. Só leitura.
- `#pesquisas` (módulo `pesquisas`): `pesquisas/{id}` + `respondentes/{email}` + `respostas/{id}`; a resposta só grava junto com a marca do respondente (uma por pessoa); anônima não grava e-mail. Obrigatória abre sozinha (não para a gestão).
- Publicado: regras (commit 7523aa5) e site. Robô sem mudança.
- P7 (disco virtual) adiada a pedido do usuário em 07/12/2026.

## Ajustes S1 — nova lista de pedidos (validados em 07/12/2026)
- Monitor SEFAZ (Apps Script, projeto atual): telemetria estava dentro do texto de impressão da documentação (file_28 / include JS) e quebrava a página; movida para antes do </body> da página principal. Implantação v21 no mesmo link /exec.
- APIS: barra lateral com rolagem; grupos ATENDIMENTO / PROCESSOS / GESTÃO DE TI / CONTA recolhíveis (localStorage `axia-menu-fechados`).
- Ordem fixa dos sistemas: APIS, HARPIA, SEFAZ, STRIX (antigo "RH Valpemec"), depois A–Z (`ORDEM_FIXA`, `NOMES_NOVOS` em portal.js).
- APIS no celular (qualquer acesso): só Chamados, Checklist, Tarefas e Conta (`NO_CELULAR`).
- Logos do cliente (FILA, TUCUNARE, CARCARA, STRIX, LYNX) na branch `logos-sistemas` (assets/logos/), ainda não publicados; o LYNX do cliente substitui o SVG gerado.
- Próximos: página pública do SEFAZ no menu do site (sem Certificado A1), painel de PROCESSOS, base de colaboradores com jornada, acessos de terceiros em "Meus sistemas", LYNX.

## Página pública Status SEFAZ (validada em 07/12/2026)
- `/status-sefaz/` gerada por `_gerador/build_site.py` (bloco "Status SEFAZ"); item "Status SEFAZ" no menu do topo (index.html → todas as páginas).
- Embute `…/exec?status` do Monitor SEFAZ (página pública que já existia; liga/desliga em Configurações do Monitor, chave STATUS_PUBLICO). Sem Certificado A1 (versão paga).
- Altura do iframe em `assets/site.css` (.sefaz-frame). Backup: branch `backup-sefaz-publico`.

## Painel de processos (validado em 07/12/2026)
- Página `#processos` (sem módulo próprio: aparece se a pessoa tiver algum módulo de PROCESSOS). Um botão por módulo (`MOD_PROCESSOS`), contadores vindos do menu (sem leitura extra), módulos "em breve" só para a gestão. Fora do celular.

## Colaboradores e jornada (validado em 07/12/2026)
- Módulo `colaboradores` (grupo processos), tela `portal/colaboradores.js`, mesma coleção dos Termos: `empresas/{e}/colaboradores/{id}` + `jornada: { "0".."6": { e, s, ai, af, ci, cf } }` (0 = domingo; dia ausente = folga).
- Robô v18: `entregar_()` decide na hora; fora da jornada ou na pausa grava em `empresas/{e}/avisosRetidos/{md5(email|tag)}` (o mais novo substitui); `liberarRetidos_()` roda no gatilho de 15 min. Retém comunicados, tarefas, checklist e chamados (menos prioridade `critica`). Sem cadastro/jornada/inativo = recebe sempre. Liga pessoa ↔ cadastro pelo e-mail.
- Regras: leitura/gravação de colaboradores também com o módulo `colaboradores`; `avisosRetidos` só o robô. Publicado: regras (commit a783c99), robô v18, site. Backup: `backup-colaboradores`.

## Acessos de terceiros (validado em 07/12/2026)
- Portal, página "Meus sistemas": `portal/terceiros.js`. `empresas/{e}/terceiros/{id}` { nome, divisao, url, descricao, whatsapp, email } (sem senhas). Coleção própria: `acessos` já é o histórico de login.
- Liberação por usuário em `usuarios/{email}.terceiros` [ids] (diálogo do usuário em Configurações); master e Axia veem todos. Regras: get por id liberado, list só gestão, gravação master com Configurações ou Axia.
- Lista de TI da Valpemec (8 acessos) carregada em `valpemec-autopecas` em 07/12. CARCARA (celulares e dispositivos móveis) entrou no catálogo como "em breve".
- Publicado: regras (commit bef3393) e site. Backup: `backup-terceiros`.

## LYNX L1 + painel NOC + Tatu (publicados em 07/12/2026, aguardando validação)
- APIS > GESTÃO DE TI > LYNX (primeiro do grupo; o resto em ordem alfabética). Tela `portal/lynx.js`.
  - Painel no formato do Monitoramento do SigaTI: filtros, 01 disponibilidade (anel + totais), 02 lojas × categorias, cartões por loja, 03 problemas, 04 eventos, 05 alvos (latência dos últimos testes e barras dos 30 dias), 06 sondas; detalhe do alvo.
  - Alvos programáveis no APIS (PING/TCP/HTTP, categoria, loja dona, sonda que testa, criticidade, horário, limite de latência); "Importar alvos do SigaTI" e "Importar do inventário" (ativos com IP).
  - Firestore: `empresas/{e}/lynx/config` (planilhaId só a Axia), `lynx/estado` (um documento: alvos + sondas), `lynxAlvos/{id}`, `lynxEventos/{id}`.
- Robô (Axia Monitor): `lynxSincronizar()` no gatilho de 5 min. APIS -> aba DB_Monitor_Alvos (quando `alvosVersao` muda); planilha (DB_Monitor_Status/Sondas/Eventos) -> `lynx/estado` (só quando muda ou a cada 15 min) e `lynxEventos`. Precisa do escopo de planilhas (`autorizarLynx`, já autorizado).
  - v19 ponte; v20/v21 diagnóstico de login; v22 economia de leituras; v23 histórico (latência `lh`, 30 dias `h30`, ciclo da sonda, loja dona).
- Valpemec Autopeças ligada à planilha BD_SIGATI_MASTER (1CPbmw1u9SgmGQJaS1zPQdBQvyMDNpC6DBqDJ4PAw8WA). Importação dos alvos agendada para 08/12 05h40 (cota).
- TATU (`tatu/`): sonda nova em PowerShell (Windows Server 2012+, PS 3, .NET 4.5). Fala com o SigaTI_Coletor (protocolo sonda_config/sonda_resultados, token sgt_ com loja). Instalar-Tatu.ps1 (token cifrado DPAPI, tarefa "Axia Tatu" a cada 2 min como SYSTEM), Desinstalar-Tatu.ps1, LEIA-ME.txt. Instalado pelo cliente no servidor da Valpemec em 07/12 (loja "Valpemec São José"); a sonda antiga (TDV92) estava parada havia ~10 dias.
- Incidente de cota (07/12): ~100 mil leituras em 24 h (limite gratuito 50 mil). Causa principal: o robô listava todas as presenças a cada 5 min. v22: presenças só dos últimos 3 min, limpeza 1x/hora, sistemas e empresas 30 min em cache.

## Logos dos sistemas e Tatu para qualquer cliente (publicados em 07/12/2026)
- Logos em Meus sistemas e no Painel (`LOGOS` em portal.js; imagens em assets/logos/): APIS, Monitor SEFAZ, STRIX, Octopus, SigaTI. Os demais seguem com ícone.
- Tatu para qualquer cliente: token gerado no APIS (LYNX > Configuração > Sondas Tatu), só o hash SHA-256 fica em `lynxTokens/{hash}` { empresaId, loja, ativo }.
- Robô v24 = coletor da Axia: aceita `{ schema: 1, tipo: sonda_config | sonda_resultados, token: lnx_... }` (mesmo protocolo do SigaTI_Coletor), grava na planilha da empresa (cria "LYNX - <empresa>" no Drive, pasta LYNX, se não houver). Regras de estado iguais às do SigaTI (DOWN após 2 falhas, DEGRADADO por latência/perda, FORA_HORARIO).
- "Ativar o LYNX" (gestão, cliente novo) = robô op `preparar`. Download público do Tatu: /tatu/Tatu-sonda-Axia.zip. Instalador escolhe o endereço pelo tipo de token (lnx_ = robô da Axia; sgt_ = SigaTI_Coletor).
- Publicação do site em 07/12 ficou presa por falha do GitHub Actions ("startup failure"); reexecutada.

## LYNX + Tatu VALIDADOS em 08/12/2026
- 55 alvos importados do SigaTI na Valpemec Autopeças (08/12 ~07h). Tatu ADSERVER1 (192.168.0.248, Valpemec São José) online, 36 alvos, ciclo ~4 s.
- Pendências: cartão da loja mostra a sonda antiga (TDV92) em vez da online; 19 alvos sem sonda (Mogipemec, Jacareí, Rosa Boni/Tantto) — instalar Tatu nas lojas ou testar via VPN; leituras ainda ~1,4 mil/h em repouso (auditar listeners das telas).

## LYNX L2 publicado e VALIDADO em 08/12/2026
- Alvos: 94 dispositivos importados do Zabbix (ids ZBX-*, origem "zabbix"), 33 antenas/switches UniFi (ids UNIFI-*, origem "unifi"), 6 print servers do CITEL renomeados (categoria SERVIDOR, criticidade alta). Total ~183 alvos, todos testados pelo Tatu de São José via VPN (loja = "Valpemec São José"; lojaDona pela faixa de IP).
- Tatu 1.1.0 (tatu/Tatu.ps1, SHA-256 8675dbbe…991b): envia `recursos` (discos, RAM, CPU, ligado há) em sonda_resultados; executa `comando: {tipo:'velocidade'}` (Cloudflare speed.cloudflare.com: meta, 20 pings em 1.1.1.1, 10 s download e 10 s upload com 4 conexões) e manda `sonda_velocidade`; atualização automática quando o coletor informa `tatu: {versao, url, sha256}` (só aceita www.axiasuporte.com.br/tatu/ e hash igual). `-SoVelocidade` = teste manual.
- Só funciona com token lnx_ (coletor da Axia). A Valpemec ainda usa sgt_ (SigaTI_Coletor): gerar token lnx_ para "Valpemec São José" e reinstalar o Tatu 1.1 uma vez. As abas do SigaTI (Status/Sondas/Eventos) têm as mesmas colunas do coletor da Axia.
- Robô v25: recursos em ScriptProperties `lxrec:<empresa>:<sonda>` → `lynx/estado.sondas[].rec`; velocidade: op `velocidade`/`velocidadeCancelar` (gestão) → prop `lxvel:<empresa>` + doc `lynx/velocidade` {pedido, ultimo, historico(30)} + aba DB_Monitor_Velocidade; UniFi Site Manager API (api.ui.com/v1/devices e /sites): op `unifiChave`/`unifiRemover`, chave só em prop `lxunifi:<empresa>`, doc `lynx/unifi` (grava quando muda ou a cada 15 min). Para publicar uma versão nova do Tatu: trocar TATU.atual (versao + sha256) no robô depois de publicar o arquivo no site.
- Site: aba Velocidade; Painel com 05 Servidores das sondas, 06 Velocidade, 07 Wi-Fi e switches UniFi; alertas de disco (<20% atenção, <10% crítico), RAM (≥90%/95%), CPU (≥95%) e UniFi offline em Problemas ativos; Configuração > "UniFi pela nuvem". Modo TV: /apis/?tv=lynx (sem menu, só o painel, wake lock, botão tela cheia; não liga os outros módulos).
- 08/12 (tarde): Tatu 1.1.1/1.1.2 publicados pela atualização automática (robôs v26/v27): IP público via /meta ou /cdn-cgi/trace, erros de download/upload registrados, bloco menor se recusado. Teste real: 454/396 Mbps, 4 ms, Vivo X1. Site: só sondas Tatu ativas (mais recente por máquina), anéis com degradê, medidores circulares dos servidores, seção "Links de internet" por operadora (Vivo X1 azul, Claro X2 vermelho, Algar X3 verde, NIP = X2 da Tantto roxo; campo opcional `operadora` no alvo), layout redistribuído, logo nova do LYNX (assets/logos/lynx.png, gerada do JPEG do cliente com fundo removido) no título, menu e modo TV; modo TV com tema claro/escuro. UniFi ligada pela nuvem (chave colada pelo cliente).

## LYNX L3 (alertas) VALIDADO em 08/12/2026
- Robô v28: `lynxAlertas_` roda na sincronização (5 min) sobre os eventos novos (até 30 min de idade). `lynx/config.alertas` = { ativo, departamentoId, departamentoNome, acoes: { ALTA: chamado|aviso|nada, MEDIA, BAIXA } } gravado pela op `alertas` (gestão). Chamado: prioridade crítica, solicitante "LYNX (monitoramento)" lynx@axiasuporte.com.br, categoria LYNX, número por `fsIncrementar_` em contadores/chamados; aviso via `enviarAviso_` (crítico = imediato). Volta: nota + status resolvido. ≥5 quedas da mesma loja no ciclo = 1 chamado (chave LOJA:<loja>). Máx. 10 chamados por ciclo. Abertos em `lynx/config.alertasAbertos` { alvoId: { id, numero } }. Aviso (média): `lynxAvisar_` com jornada.
- Site: cartão Alertas em Configuração; "chamado #N" em Problemas ativos. Alvo pode ter campo `operadora` (VIVO, CLARO, ALGAR, NIP, AZURE, OUTRA); X4 de Mogi = ALGAR.

## LYNX L4 publicado e VALIDADO em 10/12/2026 (empresa no cadastro, alarme sonoro por prioridade, /tv, LYNX no APIS do celular)
- Publicado ~20:55 (commit 1e4b2d9), validado pelo usuário às 21:05. Cópia validada: ramo `backup-lynx-l4-validado`.
- Backup do site antes da publicação: ramo `backup-lynx-l4-pre` (91303aa). A SEO fase 1 (a955a5f) foi publicada logo depois, por cima.
- Causa do "de casa não mostra dados": nada a ver com VPN. O painel lê tudo do Firestore pela internet; o que muda é a empresa aberta. Para a Axia (papel admin), a empresa do LYNX ficava só no navegador (localStorage `axia-lx-empresa`). No PC da empresa ela já estava em Valpemec; em casa, na TV e no celular não havia nada salvo e o LYNX abria na empresa da própria Axia (sem LYNX). No modo TV o seletor de empresa fica escondido, então nem dava para trocar. Em TV/box com Android, o APIS ainda tratava como celular e escondia o LYNX.
- Correção: escolha da empresa = `?empresa=` no endereço > `usuarios/{email}.lynxEmpresa` (gravado ao trocar; já vem no login, sem leitura a mais) > localStorage > a própria. Cartão "LYNX ainda não ativado" mostra um seletor de empresa para a Axia (funciona na TV). Botão Modo TV passa `&empresa=`.
- Alarme sonoro (Web Audio, sem arquivo, sem leitura a mais): toca quando um alvo passa a DOWN com o painel aberto (o que já estava caído ao abrir não toca). Padrão: alta = sirene repetindo a cada 30 s até "Silenciar" ou o alvo voltar; média = dois bipes; baixa = sem som. Configuração por aparelho (localStorage `axia-lx-som`) no botão "Som ativo". Navegador exige um toque: botão "Ativar som". Atraso = sincronização do robô (até 5 min).
- Celular: `lynx` entrou em NO_CELULAR (portal.js). TV: `ehTV` (Tizen, webOS, Android TV, Fire TV etc.) não conta como celular; modo TV ignora a regra do celular. Endereço curto: /tv/ -> /apis/?tv=lynx (aceita ?empresa=).
- Versões: portal.js/portal.css 20261210a, lynx.js 20261210a.

## Ajustes S2 publicados em 14/12/2026 (aguardando validação)
- Backup do site antes dos ajustes: ramo `backup-portal-ajustes-pre` (d5b80dd). Trabalho no ramo `portal-ajustes-s2`.
- "Área do cliente" (topo e rodapé de todas as páginas) abre em nova guia: `target="_blank" rel="noopener"` no index.html; páginas internas geradas de novo com `_gerador/build_site.py`.
- Editar usuário: quadro "LYNX: onde pode abrir" com "Computador (PC, notebook e TV)" e "Celular e tablet (app do APIS)". Grava `usuarios/{email}.lynxAcesso = { pc, movel }` (padrão: os dois ligados; admin sempre os dois). Aparece quando o papel não é admin, a empresa tem LYNX e o usuário tem o módulo. `lynxNesteAparelho()` em portal.js esconde o LYNX no aparelho não liberado; TV conta como computador; modo TV mostra "O LYNX não está liberado neste tipo de aparelho".
- Velocidade da internet: teste automático por padrão às 07:00, 11:00, 15:00 e 19:00 (horário de Brasília), editável na aba Velocidade (mínimo 4, máximo 12 horários) e desligável. `lynx/config.velAuto = { ativo, horarios[], por, em }`; última rodada em `lynx/config.velAutoUltimo`.
- Robô (`_portal/monitor/Codigo.gs`; **ainda não publicado no Apps Script**, conferido em 25/12): op `velocidadeAuto` (gestão); `lynxVelAuto_` no passo 5 da sincronização (5 min): em cada horário (janela de 60 min, prop `lxvelauto:<empresa>`) pede o teste às sondas Tatu 1.1+ online, uma loja por vez (`pedido.fila`; a próxima entra quando chega o resultado ou o pedido expira). Para valer: colar o Codigo.gs no editor e publicar nova versão (Implantar > Gerenciar implantações > Nova versão).
- Quadro 07 do painel: botão "Testar agora" (só gestão; escolhe a sonda quando houver mais de uma; escondido no modo TV) e a linha com os horários automáticos.
- Versões: portal.js, lynx.js e portal.css 20261214a; /apis/ gerado de novo.
- Login único: APIS e LYNX já usam o login do portal. HARPIA já tinha a AxiaAuth. SigaTI, Octopus e Monitor SEFAZ ganharam arquivos prontos com a mesma ponte do HARPIA (`AXIA_SESSAO_ATUAL` + `axiaChamar` + `window.AXIA`); o Monitor SEFAZ abre a própria sessão para o e-mail do portal sem o código por e-mail. Os arquivos ficam na pasta privada do projeto (não neste repositório público). Cada sistema: colar os arquivos, rodar `axiaAutorizar`, publicar nova versão e ligar "Login do portal" no Catálogo. STRIX: espera decisão sobre os 2 fatores da administração.

## Gestão do site (publicada e VALIDADA em 25/12/2026)
Tela em `portal/gestao-site.js`, só para administradores da Axia. Regras do Firestore, robô e site publicados. Chave do GitHub colada pelo administrador (ao vencer, criar outra e colar de novo). Primeira publicação real: v20261225-195557, no ar em cerca de 1 minuto. Detalhes em `_gerador/LEIA-ME.md`.
- **Atenção, robô**: a versão 29 no ar (25/12, 15:25) é a 28 de 08/12 mais a Gestão do site. O teste de velocidade automático dos Ajustes S2 (14/12) NUNCA foi publicado no Apps Script e ficou de fora de propósito: ao entrar, ele começa sozinho 4 vezes ao dia nas lojas. O `Codigo.gs` deste repositório contém as duas partes. Colar o arquivo inteiro liga o teste automático (o gatilho usa o código salvo, mesmo sem nova implantação).
- Volta: implantação da versão 28 no Apps Script; site no ramo `backup-antes-gestao-site`.

## Visitantes do site no Painel de monitoramento (publicado em 25/12/2026, VALIDADO em 26/12/2026)
- Tela em `portal/visitas.js` (topo do painel, só administrador). Robô v30: `acao: visitas`, ops `agora` (cache 25 s), `periodo` (cache de 5 min com o dia de hoje, 1 h sem) e `configurar` (número da propriedade, em `SITE_GA4`; Axia Suporte PME = 567346372).
- Usa o serviço avançado AnalyticsData e o escopo `analytics.readonly` (autorização com `autorizarVisitas`, que pede a permissão que faltar, testa a leitura e guarda a propriedade; na tela do Google é preciso MARCAR a caixa do Analytics, porque dá para continuar sem ela). Mudança de escopo no `appsscript.json`: autorizar na mesma hora, ANTES da nova versão, senão os gatilhos param.
- **Medição**: até 25/12 o site usava G-38J7PQHQ5W, que não é de nenhum fluxo da propriedade da Axia, e ela não recebia visitas. Desde então usa G-4MR1YGS35N (`GA_ID` em `assets/site.js`); a contagem começa nesse dia.
- **Robô v31** (substituído pelo v32 em 26/12) = 28 + Gestão do site + blocos + visitantes + contador próprio, SEM o teste de velocidade automático do S2, que está no `Codigo.gs` deste repositório. Colar o arquivo inteiro liga o teste nas lojas.
- Volta: versão 29 do robô e ramo `backup-antes-visitantes`.

## Contador próprio de visitas (no ar desde 26/12/2026, robô v31, VALIDADO em 26/12/2026)

- Site: `assets/site.js` envia `acao: "visita"` ao robô (página, origem, aparelho e cliques de contato), sem cookies e sem código de visitante.
- Robô: `visitaAcao_` soma em `siteContagem/{AAAAMM}` e `visitasAcao_` com `fonte: "site"` devolve os totais. As regras do Firestore não mudam.
- Painel: `portal/visitas.js` alterna entre o contador e o Google Analytics. O aparelho de quem administra é marcado com `axia-nao-contar` e fica fora das duas contagens.
- O robô v31 é o v30 mais o trecho do contador. O teste automático de velocidade (S2) continua só no repositório: colar o `Codigo.gs` inteiro no editor ligaria o teste.
- Voltar atrás: ramo `backup-antes-contador` no site e versão 30 em Gerenciar implantações no robô.
- Rodapé: o link do portal mostra só "Login" (commit 474ec06).
- Cópia validada do site: ramo `backup-contador-validado`.

## Avaliações do Google (publicado em 26/12/2026, robô v32, aguardando validação)
- Regra: nota até 3, ou reclamação em qualquer nota, abre chamado (`origem: google`, 1 e 2 estrelas = prioridade alta, 24 h; 3 estrelas = média, 48 h) com resposta sugerida em `google.sugestao`. Só gestor (Axia ou master) publica. Elogio (4 e 5) recebe agradecimento variado; sai sozinho só onde "Agradecer elogios" estiver ligado.
- Telas: `portal/avaliacoes.js` (cartão no chamado, "Registrar avaliação do Google" e Configurações > Chamados > Avaliações do Google). Nasce desligado em todas as empresas.
- Robô: seção 16 do `Codigo.gs` (`acao: avaliacoes`). A sugestão é por regras (temas em `AVAL_TEMAS`), sem IA paga. Não cita funcionário nem admite culpa.
- Leitura e publicação no Google: projeto separado `_portal/avaliacoes/` (ainda NÃO instalado; depende da aprovação do acesso à API no projeto axia-portal). Para ligar: criar o projeto Apps Script na conta contato@, vincular ao projeto do Google Cloud aprovado, rodar `instalar()`, gravar o código mostrado na propriedade `AVAL_LEITOR` do robô e ligar cada loja ao perfil em Configurações.
- Só a Axia liga perfil do Google a empresa (`AVAL_VINCULOS`), para um cliente não ver o perfil de outro.
- **Robô v32 no ar** = v31 + avaliações, SEM o teste automático de velocidade (S2).
- Voltar atrás: ramo `backup-antes-avaliacoes` no site e versão 31 no robô.

## Login único e ícone de e-mail no topo do site (28/12/2026)
- "Login" (topo e rodapé) abre `/portal/?entrar=1`, sem menu de escolha. Depois de entrar: quem só tem o APIS liberado vai direto para `/apis/`; os demais (e sempre admin e master) ficam no Portal, em Meus sistemas. A regra só vale com `?entrar`, então "← Portal Axia" e os favoritos continuam iguais.
- Envelope (`#mailBtn`): visitante escreve para o e-mail de contato do site; aparelho da equipe (`axia-nao-contar`) abre o Gmail na conta padrão do navegador.
- Voltar atrás: ramo `backup-antes-login-unico`.

## Serviços de TI: editar, excluir e mover (publicado e VALIDADO em 28/12/2026)
- Editar e Excluir em cada linha; seleção com "Mover para outra empresa" (só a Axia) e "Excluir" (gestão). A importação pede a empresa de destino.
- Mover copia e apaga no mesmo lote. Ficam na origem: cadastros com senha já migrada ou arquivo no Drive, e os que já existem no destino.
- Volta: ramo `backup-antes-servicos-mover`.

## Restrição por unidade na Gestão de TI (publicada em 28/12/2026, aguardando validação)
- `usuarios/{email}.tiSoUnidades = true` limita ativos, OS, termos e colaboradores às `unidades` do usuário (até 30) e bloqueia Serviços de TI. Master e Axia nunca são restritos. Sem o campo, nada muda.
- Tela: Configurações > Editar acesso > Unidades > "Na Gestão de TI, ver só as unidades marcadas acima" (só papel Usuário). Código em `portal/unidade.js`.
- Registros sem `unidadeId` (só com o nome vindo do SigaTI) não aparecem para o usuário restrito.
- Fora do limite: LYNX, almoxarifado e as listas de sugestão do inventário.
- Publicado nesta ordem: regras do Firestore, robô v33 e site. Volta: versão 32 do robô, histórico de regras no console e ramo `backup-antes-restricao-unidade`.
- Robô: a versão no ar não tem o teste de velocidade automático (S2). Ela é o `Codigo.gs` deste repositório SEM o S2: não colar o arquivo inteiro daqui.

## Inventário: mover ativos entre empresas (publicado em 28/12/2026; validação a partir de 06/01/2027)
- Botão "Mover para outra empresa" no Inventário (só a Axia): move os marcados ou, sem marcação, todos os do filtro. Liga cada unidade antiga à do destino pelas palavras do nome (`acharUnidade`), com conferência na tela.
- Copia e apaga no mesmo lote, com o histórico (autor original em `porOriginal`), listas e regras de depreciação que faltarem no destino. Se cair no meio, é só repetir.
- Ficam na origem: QR já existente no destino, ativo com arquivo no Drive, senha já migrada, OS ou termo.

## OCTOPUS, etapa O1 (publicada em 28/12/2026, aguardando validação)
- Gestão da Axia no portal (/portal/#octopus), só para a conta dona (`DONO` em `portal/octopus.js` e `isDono()` nas regras). Outro administrador não lê.
- Clientes com contatos (no mesmo documento, para gastar menos leituras), aniversários (só dia e mês) e catálogo de serviços e materiais. Dados em `octopus/axia/{clientes|catalogo}/{id}`; a mesma regra já cobre orçamentos, contratos e financeiro.
- "Buscar dados" consulta o CNPJ na BrasilAPI (dado público) e guarda o código IBGE da cidade para a futura NFS-e. Aceita CNPJ com letras.
- Volta: ramo `backup-antes-octopus-o1` e histórico de regras no console. O painel de marketplaces segue como "Octopus" em Meus sistemas até ganhar outro nome.

### OCTOPUS O1, ajuste dos cadastros (pedido em 28/12/2026)
- Cadastro único em `octopus/axia/entidades` (cliente, fornecedor ou os dois); `servicos` e `produtos` (revenda ou ativo da Axia) separados. Substitui `clientes` e `catalogo`, que estavam vazios. Regras do Firestore não mudam.
- Aniversários sem aba: aviso no topo do Octopus e número no menu do portal. Conta a empresa (data de fundação, que vem do CNPJ) e os contatos; avisa 7 dias antes e cobra até 7 dias depois, até marcar "Já enviei" (`parabens.{chave}` = ano). "Não enviar mensagens" tira o cadastro ou o contato dos avisos.

## OCTOPUS, etapa O2: orçamentos e propostas (publicada em 28/12/2026, aguardando validação)
- `portal/octopus-orcamentos.js`. Dois modelos: orçamento (uma página) e proposta de projeto (capa, etapas, investimento, mensalidade, fora do escopo, aceite). PDF pela impressão do navegador; estilos `.oq-*` em `assets/portal.css`.
- Contas em centavos (`calcular`, `parcelar`): valor único separado do mensal; desconto só no único; imposto "incluso" (mostrado à parte) ou "somar" (por dentro). Alíquotas com data de início em `octopus/axia/config/empresa`; sem alíquota, a linha de impostos não sai.
- Pagamento de projetos: 50% na aprovação e saldo em até 3x quando o total passa de R$ 3.000; até esse valor, saldo na entrega (suposição, a confirmar). Demais: a combinar. Validade padrão de 15 dias (suposição).
- Numeração em transação (`contadores/orcamentos`), única para os dois modelos. Mudar depois de Enviado soma revisão; Aprovado trava o conteúdo.
- Regras do Firestore não mudam. Volta: ramo `backup-antes-octopus-o2`.

## OCTOPUS, etapas O3 (contratos) e O4 (financeiro) (publicadas em 28/12/2026, aguardando validação)
- `portal/octopus-financeiro.js`. Coleções em `octopus/axia/`: `contratos`, `recorrentes` (contas fixas), `lancamentos` (a pagar e a receber), `contadores/contratos`. As regras do Firestore não mudam.
- Geração mensal: ao abrir o Octopus, contratos ativos e contas fixas criam as contas do mês atual e do próximo, em transação que avança `geradoAte`. O id do lançamento leva o mês (`ctr-{id}-AAAA-MM`), então nunca duplica. Cadastro novo não cria conta com vencimento que já passou.
- Contrato: histórico de valores com data (`valores`), reajuste corrige as contas em aberto a partir da data, suspender ou encerrar cancela as futuras (`canceladoAuto`), renovar estende o término sem pular mês.
- Orçamento aprovado: "Gerar contas" cria a entrada na aprovação e o saldo a cada 30 dias (datas editáveis; suposição a confirmar); a parte mensal vira contrato. Com contas geradas, a situação do orçamento não volta.
- Baixa parcial mantém o restante em aberto. "Reserve para o DAS" = recebido no mês x alíquota efetiva (estimativa; quem define é o contador).
- Leituras: no login só `entidades`, `contratos` e lançamentos em aberto; os pagos são lidos por ano.
- "Cobrar" só abre o WhatsApp com a mensagem pronta. Boleto/Pix automático (O5) depende do banco; NFS-e (O6) depois.
- Volta: ramo `backup-antes-octopus-o3o4`.

## OCTOPUS, etapa O5a: régua de cobrança e Pix copia e cola (29/12/2026)
- `portal/octopus-cobranca.js`. Configuração em `octopus/axia/config/cobranca` (chave Pix, dias e textos), editada na aba Dados da Axia. As regras do Firestore não mudam.
- Régua padrão: 3 dias antes, no dia, e 1, 7 e 15 dias depois. A fila fica em Financeiro > Cobranças de hoje. Nada é enviado sozinho.
- O histórico fica em `lancamentos/{id}.cobrancas` com o vencimento da época; mudar a data da conta recomeça a régua.
- Pix estático com o valor da conta (CRC conferido com o exemplo do Banco Central). A baixa é manual.
- O5b (boleto, Pix com baixa automática) depende da API do banco.
- Volta: ramo `backup-antes-octopus-o5`.

## OCTOPUS, etapa O6a: notas de serviço a emitir (29/12/2026)
- `portal/octopus-notas.js`, em Financeiro > Notas fiscais. Não emite: lista as contas de serviço sem nota, junta os dados do cliente e os códigos para o Emissor Nacional e registra número, data, valor e link. Uma nota pode cobrir várias contas do mesmo cliente (`nfId`).
- Códigos: do serviço (`codigoServico`, `nbs`) ou o padrão em `octopus/axia/config/fiscal`. Orçamento com material sugere só a parte de serviço. Revenda não entra (é NF-e).
- As regras do Firestore não mudam. Volta: ramo `backup-antes-octopus-o6`.
- Previsto, desligado (O6b): emissão pela API nacional com certificado A1. A Axia não tem certificado hoje. Quando tiver: o arquivo e a senha NUNCA vão para o site, o Firestore ou este repositório; ficam em um servidor próprio ou em um provedor de emissão. Campos já reservados: `config/fiscal.emissao` e `lancamentos.nfComo` ("site" ou "api").

## Painel: logo do HARPIA e quadro do CURURU (02/01/2027)
- `assets/logos/harpia.png` (águia enviada pelo Leonardo) e `assets/logos/cururu.png` (ícone do app), ligadas em `LOGOS` no portal.js.
- CURURU no `CATALOGO` e criado uma vez em `sistemas/cururu` pela conta do administrador (`iniciarDados`). Sem telemetria: o quadro mostra resposta e disponibilidade, não usuários. O robô verifica a URL pública (catálogo em cache por até 30 min).
- Para tirar do painel: `ativo: false` no catálogo (apagar o documento faz ele voltar).

## Painel: logos dos demais sistemas (02/01/2027)
- Novas em `assets/logos/`: koa, nchaves, catalogo-carburadores, tantto-qr, drive-analyzer; octopus trocada. Todos os sistemas do catálogo têm logo (`LOGOS`; ao trocar um arquivo, subir o `?v=` em `iconeSistema`).
- "Catálogo MECAR" passa a "Catálogo de carburadores" (`NOMES_NOVOS`); o id `catalogo-mecar` continua o mesmo, com histórico e acessos.
- Futuros sistemas GUARÁ e URURAU (`sistemas/guara`, `sistemas/ururau`): sem `url`, aparecem como "Em breve", no fim, fora dos totais e sem robô. Ao publicar, preencher `url`, `plataforma` e `descricao` no Firestore: o quadro vira normal sozinho.
