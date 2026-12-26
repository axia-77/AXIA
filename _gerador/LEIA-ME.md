# Gerador das páginas internas

As páginas de serviço, região, cases, privacidade e 404 são geradas a partir de `_gerador/modelo.html` (desde a Gestão do site, a home `index.html` também é gerada: não editar à mão).
Para mudar textos, edite `build_site.py` (listas SERVICES, REGIONS e CASES) e rode:

    python3 _gerador/build_site.py .

Isso recria as páginas e o `sitemap.xml`. Pastas que começam com `_` não são publicadas pelo GitHub Pages (o site usa o processamento padrão do Pages, sem `.nojekyll`).

## Redes sociais no rodapé (14/12/2026)
- Ícones do Instagram (@axiasuporte) e do Facebook (facebook.com/axiasuporte) ficam no rodapé da home (`index.html`, bloco `.fsocial`) e o gerador copia para as páginas internas. Abrem em nova aba.
- Os mesmos endereços estão em `sameAs` no JSON-LD da home.
- LinkedIn: a linha já está pronta no `index.html`, entre comentários. Quando a página da empresa existir, trocar `ENDERECO-DA-PAGINA`, tirar os comentários, somar o endereço ao `sameAs` e rodar `python3 _gerador/build_site.py .`.

## Barra nova, idiomas, busca, jornal e recados (25/12/2026)
- **Barra superior** (`index.html`, bloco `header.hb`): lupa de busca, Login (portal e APIS), Fale conosco e idioma. O gerador copia para todas as páginas.
- **Recados** (pequenos banners da home): `_gerador/conteudo/recados.json`. Campos: tipo, cor (dourado, azul, claro), titulo, texto, botao, link, imagem (opcional), inicio e fim (AAAA-MM-DD, opcionais: o recado aparece e some sozinho).
- **Jornal** (seção da home e página /jornal/): `_gerador/conteudo/jornal.json`. Campos: id, data, editoria, titulo, resumo, imagem (720x900 em `assets/jornal/`), links (instagram, facebook, linkedin) e fontes. A mais recente vira a manchete.
- **Idiomas**: as páginas em português são a fonte; /en/ e /es/ são geradas com `_gerador/i18n/en.json` e `es.json` (chave = texto em português). Texto novo sem tradução é listado ao rodar o gerador. Não editar as pastas `en/` e `es/` à mão. O portal e o APIS continuam só em português.
- **Busca**: índice por idioma em `assets/busca/`, gerado junto.
- Ao mudar `site.css`, `site.js` ou a busca, trocar a data `?v=` no `index.html` (e no `site.js`, para a busca).

## Gestão do site (portal, menu Axia > Gestão do site; publicada em 25/12/2026)
- **Fonte**: a barra, o rodapé e a home agora são editados em `_gerador/modelo.html`. Tudo que está fora de `_gerador/` nas páginas públicas é resultado.
- **Conteúdo editável**: `_gerador/conteudo/` (`recados.json`, `jornal.json`, `textos.json`, `contato.json`, `versao.json`), gravado pela tela. Textos nos três idiomas (pt, en, es). `textos.json` guarda só as trocas: `k` é o texto original em português do modelo. Se o texto original mudar no modelo, a troca deixa de valer.
- **Caminho**: rascunho no Firestore (`site/rascunho`, `siteImagens`) > robô Axia Monitor (`acao: site`, op `publicar`) confere e grava um commit no `gh-pages` > `.github/workflows/site.yml` roda o gerador e pede a publicação do Pages > a tela acompanha `/assets/gestao/versao.json`.
- **Visitante não lê o Firestore**: as páginas continuam estáticas.
- **Chave do GitHub**: fine-grained, só o repositório AXIA, Contents (leitura e escrita). O administrador cola na tela; fica nas propriedades do robô (`SITE_GITHUB`), nunca no código nem no navegador.
- **Fora da tela**: e-mail de contato, textos internos do portal, do APIS e do painel SEFAZ.

## Endereços do site antigo
Páginas curtas que levam ao endereço novo, geradas no fim do `build_site.py` (lista `ANTIGOS`).

## Página inicial por blocos (publicada em 25/12/2026)
- `_gerador/conteudo/inicio.json` = { ordem, ocultos, botoes: { principal, segundo } }, gravado pela aba Página inicial da Gestão do site; `_gerador/blocos.py` monta a home. Com a ordem original e nada oculto, a página sai igual ao modelo.
- Topo é sempre o primeiro e Contato sempre o último. Bloco oculto: sai da home nos três idiomas, do menu (Infraestrutura e Sobre), da busca e, no caso das perguntas, dos dados que o Google lê. Os textos dele continuam editáveis.
- `assets/gestao/conteudo.json` ganhou `inicio`, `blocos` e `blocosOcultos`.
- Ordem de publicação: robô ANTES do site. O robô antigo descarta o campo `inicio`.
