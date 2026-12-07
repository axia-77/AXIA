# Estudo SULTS (pemec.sults.com.br) — 06/12/2026

## Chamados
Menu: Recebido, Enviado, Apoio, Todos, Fila, Em Massa, Relatórios, Exportar, Parâmetros. Visões: Conversa, Lista, Kanban, Tabela. Novo chamado / Registrar chamado / Enviar em massa.
Filtros: prazo (todos/atrasados/em dia), situação (Novo, Andamento, Ag. Solicitante, Ag. Responsável, Resolvido, Concluído), tipo (Adm→Adm, Unidade→Adm), solicitante, apoio, unidade, departamento, assunto, etiqueta, módulo de origem (Expansão, Implantação, Tarefa de implantação, Projeto, Tarefa de projeto, Helpdesk), criado entre.
Parâmetros: Departamentos (Recebimento) por tipo de solicitação (Adm→Adm 10 deptos, Unidade→Adm 6 deptos); Departamentos (Envio); Modelo (interações); Etiquetas; Quadros; Configuração.
Departamento: nome, tipo (Atendimento | Apoio), tipo de atendimento (Responsável designado | Fila de solicitações), ativo/inativo, assuntos, integrantes, Prazo SLA padrão.
Assuntos em árvore: Categoria > Assunto (nome, descrição, prioridade, ativo). Por assunto: Formulário (campos ordenados: nome, mostra no título, obrigatório, tipo: texto normal, texto grande, número inteiro, número decimal, sim/não, lista de opções, data e hora, data, hora, monetário, upload, download, botão de opção, informativo, unidade) e Prazos SLA (tempo para resolver, usa padrão ou horas/minutos; contado no horário de funcionamento).
Configuração: SLA prazo para resolver; usar assunto; responsáveis por assunto; fila de atendimento (+ notificações de fila); visto das interações (também na visão da unidade); tipos de solicitação habilitados (Adm↔Adm, Adm→Unidade, Unidade→Adm); ver satisfação (todos/só relatório); unidade reabrir resolvido (pode reabrir / só concluir); unidade adiar concluir (pode adiar / obrigado a concluir); unidade ver etiquetas (todos / só administradores); mensagens de áudio; separar Recebido e Apoio.
Modelos de interação (respostas prontas): atalho + conteúdo.
Etiquetas: nome livre (no Valpemec usam como criticidade: Crítica/Emergencial, Alta/Urgente, Média/Importante, Baixa/Normal, Planejada/Agendada). Unidade pode ou não ver etiquetas.
Quadros (kanban): quadros com listas (ex.: Acompanhamento 3 listas, Status 4 listas), ativos/inativos.
Departamentos (Envio) = adm→unidade, com integrantes; padrão "Departamento de Envio Padrão".
Integrantes do departamento (por pessoa, com cargo): Recebe chamados | Vê todos os chamados | Interage em todos os chamados; ativos/inativos.
Novo chamado = assistente: 1) Destino (Administrador | Unidade) 2) Assunto (árvore departamento > categoria > assunto) 3) formulário do assunto (+ título montado com os campos "mostra no título") e anexos.
Tela do chamado (#número + título): ações Adicionar apoio (pessoa de outro departamento ajuda), Estipular prazo (SLA ou manual), Mudar assunto, Trocar responsável (departamento + pessoa), situação rápida (Resolvido, Andamento, Ag. solicitante) com atalhos Alt+2/3/4; Etiquetas; Gerar PDF; Histórico de situação (tempo em cada situação + tempo total); Detalhes (aberto em, prioridade, assunto, contatos do solicitante e do responsável); interações com editor, áudio, arquivo e modelo de interação; eventos automáticos (assumiu, estipulou prazo); respostas do formulário; avaliação ao concluir (Péssimo, Ruim, Regular, Bom, Ótimo + observação obrigatória); confirmação com senha para operações sensíveis.

## Unidades (empresa)
Abas: Unidades, Colaboradores, Grupos, Exportar, Parâmetros. Lista com colunas: ID, nome fantasia, razão social, data de edição, CNPJ, satisfação, situação (Inaugurada, Em implantação, Desligada), e-mail, contato, cidade, UF, bairro, endereço, implantação, inauguração, grupos, capital social, data de cadastro, quem cadastrou, quem editou, tipo (ex.: Loja própria), modelo (ex.: Filial), classificação (Bronze, Prata, Ouro), região. Filtros: situação, grupos de unidade, período (cadastro, edição, inauguração), colaboradores, busca por nome/razão/CNPJ/ID, UF, cidade, endereço. Contadores por classificação e região. A empresa matriz (Valpemec) tem cadastro próprio.

## Tarefas
Minhas tarefas: Meu dia, Próximos 7 dias, Todas; Abertas/Concluídas; Parâmetros.

## Analytics
Painel com abas: Unidades, Colaboradores, Chamados, Universidade, Checklist, Disco Virtual, Implantação, Comunicado. Unidades: por região e por estado, situação (inauguradas, em implantação, prospectando), mapa (Google Maps).

## NES (Net Emotional Score) — satisfação/humor das unidades
Abas: Dashboard, Unidades, Parâmetros, Perfil. Score e satisfação geral; % de unidades em cada humor (Nervoso, Triste, Normal, Feliz, Encantado); principais unidades com a satisfação; progressão mensal das áreas (gráfico de linha por área).

## NPS (Net Promoter Score)
Abas: Dashboard, NPS (pesquisas), Etiqueta, Parâmetros, Perfil. Filtro por etiquetas. Dados do último NPS (período), score e zona, total de pessoas, respostas, detratores/neutros/promotores (%), quantidade por nota (0-10), histórico de NPS, 10 melhores e 10 piores unidades. Cálculo: % promotores − % detratores.

## Termos LGPD
Abas: Termo, Acessos de usuários, Acessos de unidades, Perfil. Cadastro de termos (nome, versões com publicação: quem publicou e quando), ativos/inativos. Colaboradores aceitam o termo ao entrar no sistema; relatórios de aceite por usuário e por unidade.

## Segurança
Abas: Usuários, Log de acessos, Permissões, Exportação, API, Brand da marca.
Usuários por categoria de empresa (Empresa principal: logins ativos e colaboradores; Unidades: idem).
Permissões = "Visões de acesso" por tipo (Administradores | Unidades). Cada visão (ex.: Gestão, Gestão Administrativa, Gestão Vendas, Manutenção, Marketing, Operacional, RH, Super Administrador, TI - Suporte, Fornecedor, Agência terceirizada) tem integrantes e, por módulo, Visível/Oculto; dentro do módulo, cada menu Visível/Oculto (ex. Chamados: Recebido, Enviado, Acompanhando, Quadro, Relatórios, Parâmetros, Em massa, Exportação) e telas.

## Expansão (CRM de franquia)
Funis (pipelines) com etapas; negócio: título, pessoa, valor, dias sem atualização, dias na etapa. Situação aberto/ganho/perdido (motivos de perda cadastráveis). Filtros: funil, UF, cidade, origem (ABF, Facebook, Google, Site...), campanha, temperatura (gelado→ardente), checkpoints (etapa exige concluir checkpoint para avançar), avaliações (perfil ideal, capital), etiquetas, datas. Visões Lista/Quadro/Kanban. Etapa inativa não recebe card.
## Integração Expansão: destino dos leads (integra formulários/origens no funil).
## Jornada: trilhas (ex. Trilha Principal) com etapas Kanban por empresa/unidade, responsável, checkpoint obrigatório p/ avançar, atividades, parâmetros.
## Disco Virtual: Disco Público / Disco da Empresa / Disco Unidades; pastas, arquivos, links, vídeos YouTube/Vimeo; abrir, informações, renomear, anotação, mover, compartilhar, excluir, baixar; ordenação; cards/lista.
## Universidade Corporativa: Assistir / Gerenciar (cursos, aulas) / Dashboards / Exportar.
## Rede Social: feed de publicações (posts, artigos) e shorts; categorias (Divulgação, Importante, Inauguração, Marketing); curtir, comentar; filtros minha atividade (publicados por mim, curti, comentei, não vistos); gerenciar.
## Comunicados: Recebidos/Enviados/Modelos/Relatórios/Exportar/Configuração; categorias; não lidos; calendário de recebidos; rascunhos; filtros por período e autor; confirmação de leitura.
## Checklist: Gerenciar (modelos), Aplicar (supervisor avalia unidade), Dashboards, Parametrizar, Exportar.
## Projetos e Implantação de Unidades: projetos com fases e tarefas, modelos, time, marcos, notificações, parâmetros; visões Grid/Lista/Kanban/Card/Marcos; situação aberto/andamento/concluído/atrasado/pausado/cancelado; datas planejado x projetado; etiquetas; auditoria; minhas tarefas/todas tarefas.
## Compras: loja interna de produtos por unidade (catálogo com categorias, fornecedores, estoque, preço), carrinho, meus pedidos, gerenciar pedidos.
## Marketing: explorar materiais/artes (por unidade), solicitações de arte, marca, biblioteca, parâmetros; destaques, mais populares, gerar arte a partir de modelo.
## Enquete: enquetes com modelo, etiqueta, perfil; obrigatória ou não; período; respostas e progresso.
## Powerups: links rápidos/categorias para conteúdo externo (link, incorporar, Power BI embed).
## Home /solucoes: atalhos de criação, comunicados, enquetes, eventos importantes, novidades, apps móveis.
