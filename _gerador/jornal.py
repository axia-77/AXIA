"""Recados (pequenos banners) e jornal Axia Tech News.

Para publicar: edite _gerador/conteudo/recados.json ou jornal.json e rode build_site.py.
Recado com "inicio" e "fim" (AAAA-MM-DD) aparece e some sozinho nas datas, sem gerar o site de novo.
"""
import json
import os
import re
from html import escape

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'conteudo')
DESC = 'Notícias, dicas de segurança e curiosidades de tecnologia que a Axia publica nas redes sociais, reunidas num só lugar, com fonte e crédito.'
REDES = {
    'instagram': ('Instagram', 'https://www.instagram.com/axiasuporte/', '<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="6.5" r="1.2"/>'),
    'facebook': ('Facebook', 'https://www.facebook.com/axiasuporte', '<path d="M13.5 21v-7.5h2.6l.4-3.1h-3V8.5c0-.9.3-1.5 1.6-1.5h1.6V4.2c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.3H7.9v3.1h2.6V21h3z"/>'),
    'linkedin': ('LinkedIn', 'https://www.linkedin.com/company/axia-suporte-pme/', '<path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.5h4V21H3zM9.5 9.5h3.8v1.6h.1c.5-1 1.8-2 3.8-2 4 0 4.8 2.6 4.8 6V21h-4v-5.2c0-1.2 0-2.9-1.8-2.9s-2 1.4-2 2.8V21h-4z"/>'),
}


def ler(nome):
    return json.load(open(os.path.join(DIR, nome + '.json'), encoding='utf-8'))


def e(t):
    return escape(t, quote=True)


def encaixar(src, nome, html):
    ini, fim = '<!-- %s:INI -->' % nome, '<!-- %s:FIM -->' % nome
    a, b = src.index(ini) + len(ini), src.index(fim)
    return src[:a] + ('\n' + html + '\n' if html else '') + src[b:]


def slug(t):
    import unicodedata
    t = unicodedata.normalize('NFD', t).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', t).strip('-')


def externo(url):
    return ' target="_blank" rel="noopener"' if url.startswith('http') else ''


def rede_ico(r):
    return '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">%s</svg>' % REDES[r][2]


def data_html(iso):
    a, m, d = iso.split('-')
    return '<time datetime="%s">%s/%s/%s</time>' % (iso, d, m, a)


def recados_html():
    itens = ler('recados')
    if not itens:
        return ''
    out = []
    for r in itens:
        link = r['link'][1:] if r['link'].startswith('/#') else r['link']  # na home, âncora local
        img = '<img src="%s" alt="" width="96" height="120" loading="lazy">' % r['imagem'] if r.get('imagem') else ''
        out.append('''    <a class="rec rec-%s" href="%s"%s data-inicio="%s" data-fim="%s" data-local="recado">
      <span class="rec-tx"><span class="rec-tipo">%s</span><strong>%s</strong><span>%s</span><em>%s</em></span>%s
    </a>''' % (r.get('cor', 'azul'), e(link), externo(link), r.get('inicio', ''), r.get('fim', ''), e(r['tipo']), e(r['titulo']), e(r['texto']), e(r['botao']), img))
    return '''<section class="recados" id="recados" aria-label="Recados da Axia">
  <div class="wrap rec-lista">
%s
  </div>
</section>''' % '\n'.join(out)


def botoes(n):
    return ''.join('<a class="jn-rede" href="%s" target="_blank" rel="noopener" data-local="jornal-%s">%s<span>Ver no %s</span></a>' % (e(u), r, rede_ico(r), REDES[r][0]) for r, u in n['links'].items())


def capa(n, lazy=True):
    play = '<span class="jn-play" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>' if n.get('video') else ''
    return '<a class="jn-capa" href="%s" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img src="%s" alt="" width="720" height="900"%s>%s</a>' % (e(next(iter(n['links'].values()))), n['imagem'], ' loading="lazy"' if lazy else '', play)


def materia(n, cls='', tag='h3', lazy=True):
    fontes = ', '.join('<a href="%s" target="_blank" rel="noopener">%s</a>' % (e(u), e(t)) for t, u in n.get('fontes', []))
    return '''<article class="jn %s" id="%s" data-ed="%s">
  %s
  <div class="jn-tx">
    <p class="jn-meta"><span>%s</span>%s</p>
    <%s>%s</%s>
    <p class="jn-res">%s</p>
    <p class="jn-fonte"><span>Fonte:</span> %s</p>
    <div class="jn-redes">%s</div>
  </div>
</article>''' % (cls, n['id'], slug(n['editoria']), capa(n, lazy), e(n['editoria']), data_html(n['data']), tag, e(n['titulo']), tag, e(n['resumo']), fontes, botoes(n))


def noticias():
    return sorted(ler('jornal'), key=lambda n: n['data'], reverse=True)


def curta(n):
    return '''<article class="jn-curta">
  %s
  <div><p class="jn-meta"><span>%s</span>%s</p><h3><a href="/jornal/#%s">%s</a></h3></div>
</article>''' % (capa(n), e(n['editoria']), data_html(n['data']), n['id'], e(n['titulo']))


def home_html():
    ns = noticias()
    if not ns:
        return ''
    return '''<section class="section" style="background:var(--alt)" id="jornal">
  <div class="wrap jn-home">
    <div class="row-head">
      <div class="sec-head">
        <span class="eyebrow">AXIA TECH NEWS</span>
        <h2 class="h2">O jornal de tecnologia da Axia</h2>
      </div>
      <a href="/jornal/" class="more">Ver todas as publicações →</a>
    </div>
    <div class="jn-grade">
%s
<div class="jn-lado">%s</div>
    </div>
  </div>
</section>''' % (materia(ns[0], 'jn-manchete'), '\n'.join(curta(n) for n in ns[1:4]))


def pagina_html(crumbs):
    ns = noticias()
    eds = []
    for n in ns:
        if n['editoria'] not in eds:
            eds.append(n['editoria'])
    filtros = '<button type="button" class="on" data-ed="" aria-pressed="true">Todas</button>' + ''.join('<button type="button" data-ed="%s" aria-pressed="false">%s</button>' % (slug(x), e(x)) for x in eds)
    redes = ''.join('<a class="jn-rede" href="%s" target="_blank" rel="noopener">%s<span>%s</span></a>' % (u, rede_ico(k), nome) for k, (nome, u, _) in REDES.items())
    return '''<section class="jn-pag">
  <div class="wrap">
    %s
    <header class="jn-topo">
      <h1>Axia Tech News</h1>
      <p>Notícias, dicas de segurança e curiosidades de tecnologia, sempre com fonte e crédito.</p>
      <div class="jn-redes">%s</div>
    </header>
    <div class="jn-filtros" id="jnFiltros" role="group" aria-label="Filtrar por editoria">%s</div>
    <div class="jn-todas" id="jnTodas">
%s
    </div>
  </div>
</section>''' % (crumbs, redes, filtros, '\n'.join(materia(n, 'jn-manchete' if i == 0 else '', 'h2', i > 0) for i, n in enumerate(ns)))
