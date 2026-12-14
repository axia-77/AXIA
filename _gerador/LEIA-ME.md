# Gerador das páginas internas

As páginas de serviço, região, cases, privacidade e 404 são geradas a partir da home (`index.html`).
Para mudar textos, edite `build_site.py` (listas SERVICES, REGIONS e CASES) e rode:

    python3 _gerador/build_site.py .

Isso recria as páginas e o `sitemap.xml`. Pastas que começam com `_` não são publicadas pelo GitHub Pages (o site usa o processamento padrão do Pages, sem `.nojekyll`).

## Redes sociais no rodapé (14/12/2026)
- Ícones do Instagram (@axiasuporte) e do Facebook (facebook.com/axiasuporte) ficam no rodapé da home (`index.html`, bloco `.fsocial`) e o gerador copia para as páginas internas. Abrem em nova aba.
- Os mesmos endereços estão em `sameAs` no JSON-LD da home.
- LinkedIn: a linha já está pronta no `index.html`, entre comentários. Quando a página da empresa existir, trocar `ENDERECO-DA-PAGINA`, tirar os comentários, somar o endereço ao `sameAs` e rodar `python3 _gerador/build_site.py .`.
