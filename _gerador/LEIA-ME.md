# Gerador das páginas internas

As páginas de serviço, região, cases, privacidade e 404 são geradas a partir da home (`index.html`).
Para mudar textos, edite `build_site.py` (listas SERVICES, REGIONS e CASES) e rode:

    python3 _gerador/build_site.py .

Isso recria as páginas e o `sitemap.xml`. Pastas que começam com `_` não são publicadas pelo GitHub Pages (o site usa o processamento padrão do Pages, sem `.nojekyll`).
