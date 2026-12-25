"""Versões em inglês (/en/) e espanhol (/es/) e índice da busca.

As páginas em português são a fonte. Cada texto é trocado pelo que está em _gerador/i18n/en.json e es.json
(chave = texto em português). Texto sem tradução fica em português e aparece na lista de avisos no fim.
"""
import json
import os
import re
from html import unescape
from urllib.parse import quote, unquote

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'i18n')
LINGUAS = {'pt': ('pt-BR', 'BR/PT', 'pt_BR'), 'en': ('en', 'US/EN', 'en_US'), 'es': ('es', 'ES/ES', 'es_ES')}
ATTRS = ('aria-label', 'title', 'alt', 'placeholder')
RE_ATTR = re.compile(r'(\s(?:%s)=")([^"]*)(")' % '|'.join(ATTRS))
RE_META = re.compile(r'(<meta (?:name="description"|property="og:(?:title|description|image:alt)") content=")([^"]*)(")')
RE_WA = re.compile(r'(wa\.me/\d+\?text=)([^"&]+)')
RE_NODE = re.compile(r'(<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->|<[^>]+>)', re.S)
TEM_LETRA = re.compile(r'[A-Za-zÀ-ÿ]')


def limpar(t):
    return re.sub(r'<link rel="alternate" hreflang="[^"]*" href="[^"]*">\n', '', t)


def caminho(p):
    p = p.lstrip('/')
    return p + 'index.html' if p == '' or p.endswith('/') else p


def url(lang, p):
    return p if lang == 'pt' else '/' + lang + p


def cabecalho(t, lang, p, site, tem_versoes=True):
    """hreflang, idioma da página e menu de idiomas."""
    html_lang, rotulo, og = LINGUAS[lang]
    t = limpar(t)
    t = re.sub(r'<html lang="[^"]*"', '<html lang="%s"' % html_lang, t, count=1)
    t = re.sub(r'(<meta property="og:locale" content=")[^"]*', r'\g<1>' + og, t)
    if tem_versoes:
        alt = ''.join('<link rel="alternate" hreflang="%s" href="%s%s">\n' % (LINGUAS[l][0], site, url(l, p)) for l in LINGUAS)
        alt += '<link rel="alternate" hreflang="x-default" href="%s%s">\n' % (site, p)
        t = re.sub(r'(<link rel="canonical"[^>]*>\n)', lambda m: m.group(1) + alt, t, count=1)
    alvo = p if tem_versoes else '/'
    for l in LINGUAS:
        t = re.sub(r'<a href="[^"]*" data-lang="%s"( aria-current="true")?' % l,
                   '<a href="%s" data-lang="%s"%s' % (url(l, alvo), l, ' aria-current="true"' if l == lang else ''), t)
    return re.sub(r'(data-lang-atual>)[^<]*', r'\g<1>' + rotulo, t)


class Tradutor:
    def __init__(self, lang):
        f = os.path.join(DIR, lang + '.json')
        self.d = json.load(open(f, encoding='utf-8')) if os.path.exists(f) else {}
        self.falta = {}
        self.usadas = set()

    def tr(self, s):
        k = re.sub(r'\s+', ' ', s).strip()
        if not k or not TEM_LETRA.search(unescape(k)):
            return s
        if k not in self.d:
            self.falta[k] = 1
            return s
        self.usadas.add(k)
        ini = s[:len(s) - len(s.lstrip())]
        fim = s[len(s.rstrip()):]
        return ini + self.d[k] + fim

    def ld(self, v, chave=''):
        if isinstance(v, dict):
            return {k: self.ld(x, k) for k, x in v.items()}
        if isinstance(v, list):
            return [self.ld(x, chave) for x in v]
        if isinstance(v, str) and chave in ('name', 'text', 'description', 'knowsAbout'):
            k = v.replace('&', '&amp;')
            return unescape(self.d.get(v) or self.d.get(k) or v)
        return v


def traduzir(t, lang, p, site, paginas, tr):
    pre = '/' + lang
    canon = site + p

    def script(m):
        dados = tr.ld(json.loads(m.group(1)))
        txt = json.dumps(dados, ensure_ascii=False, indent=1).replace('"pt-BR"', '"%s"' % LINGUAS[lang][0])
        for q in sorted(paginas, key=len, reverse=True):
            if q != '/':
                txt = txt.replace('"%s%s"' % (site, q), '"%s%s%s"' % (site, pre, q))
        return '<script type="application/ld+json">\n' + txt + '\n</script>'
    t = re.sub(r'<script type="application/ld\+json">\n(.*?)\n</script>', script, t, flags=re.S)
    partes = RE_NODE.split(t)
    for i, x in enumerate(partes):
        if i % 2 == 0:
            if x.strip():
                partes[i] = tr.tr(x)
        elif x.startswith('<') and not x.startswith(('<!', '<script', '<style')):
            x = RE_META.sub(lambda m: m.group(1) + tr.tr(m.group(2)) + m.group(3), x)
            x = RE_ATTR.sub(lambda m: m.group(1) + tr.tr(m.group(2)) + m.group(3), x)
            partes[i] = RE_WA.sub(lambda m: m.group(1) + quote(tr.tr(unquote(m.group(2)))), x)
    t = ''.join(partes)
    # links internos passam para a versão do idioma (portal, apis e assets ficam como estão)

    def link(m):
        base, anc = (m.group(2).split('#') + [''])[:2] if '#' in m.group(2) else (m.group(2), None)
        if base in paginas:
            return m.group(1) + pre + base + ('#' + anc if anc is not None else '') + '"'
        return m.group(0)
    t = re.sub(r'(<a\b[^>]*?\shref=")(/[^"]*)"', link, t)
    t = t.replace('href="privacidade.html"', 'href="%s/privacidade.html"' % pre)
    t = t.replace('href="assets/', 'href="/assets/').replace('src="assets/', 'src="/assets/').replace('href="favicon.svg"', 'href="/favicon.svg"')
    t = t.replace('<link rel="canonical" href="%s">' % canon, '<link rel="canonical" href="%s%s%s">' % (site, pre, p))
    t = t.replace('<meta property="og:url" content="%s">' % canon, '<meta property="og:url" content="%s%s%s">' % (site, pre, p))
    return cabecalho(t, lang, p, site)


def texto(h):
    h = re.sub(r'<(script|style|svg)\b.*?</\1>', ' ', h, flags=re.S)
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', h))).strip()


def indice(paginas, lang):
    """Entradas da busca: páginas, cases, publicações do jornal e perguntas frequentes."""
    out, vistos = [], set()

    def por(tipo, tit, desc, u, extra=''):
        if (tipo, tit) not in vistos:
            vistos.add((tipo, tit))
            out.append({'k': tipo, 't': tit, 'd': desc[:170], 'u': u, 'x': extra})
    for p in paginas:
        u = url(lang, p)
        t = open(caminho(u), encoding='utf-8').read()
        main = re.search(r'<main id="conteudo">(.*?)</main>', t, re.S).group(1)
        h1 = texto(re.search(r'<h1.*?</h1>', main, re.S).group(0))
        desc = unescape(re.search(r'<meta name="description" content="([^"]*)"', t).group(1))
        por('pagina', h1, desc, u, ' '.join(texto(x) for x in re.findall(r'<h[23][^>]*>.*?</h[23]>', main, re.S)) + ' ' + p.strip('/').replace('-', ' '))
        for m in re.finditer(r'<article class="case-card" id="([^"]+)">(.*?)</article>', main, re.S):
            por('case', texto(re.search(r'<h2>.*?</h2>', m.group(2), re.S).group(0)), texto(re.findall(r'<p>.*?</p>', m.group(2), re.S)[-1]), u + '#' + m.group(1), texto(m.group(2)))
        if p == '/jornal/':
            for m in re.finditer(r'<article class="jn[^"]*" id="([^"]+)"[^>]*>(.*?)</article>', main, re.S):
                por('jornal', texto(re.search(r'<h2>.*?</h2>', m.group(2), re.S).group(0)), texto(re.search(r'<p class="jn-res">.*?</p>', m.group(2), re.S).group(0)), u + '#' + m.group(1), texto(m.group(2)))
        for m in re.finditer(r'<summary>(.*?)<span class="pm".*?</summary><p>(.*?)</p>', main, re.S):
            por('faq', texto(m.group(1)), texto(m.group(2)), u + ('#faq' if p == '/' else ''))
    return out


def gerar(paginas, site, hoje):
    paginas = list(paginas)
    fontes = {}
    for p in paginas:
        f = caminho(p)
        t = cabecalho(open(f, encoding='utf-8').read(), 'pt', p, site)
        open(f, 'w', encoding='utf-8').write(t)
        fontes[p] = t
    t = cabecalho(open('404.html', encoding='utf-8').read(), 'pt', '/404.html', site, tem_versoes=False)
    open('404.html', 'w', encoding='utf-8').write(t)
    for lang in ('en', 'es'):
        tr = Tradutor(lang)
        for p in paginas:
            f = caminho(url(lang, p))
            os.makedirs(os.path.dirname(f), exist_ok=True)
            open(f, 'w', encoding='utf-8').write(traduzir(fontes[p], lang, p, site, paginas, tr))
        if tr.falta:
            print('%s: %d textos sem tradução' % (lang, len(tr.falta)))
            for k in tr.falta:
                print('  - ' + k)
        sobra = [k for k in tr.d if k not in tr.usadas]
        if sobra:
            print('%s: %d traduções sem uso' % (lang, len(sobra)))
        json.dump(list(tr.falta), open('/tmp/falta_%s.json' % lang, 'w'), ensure_ascii=False, indent=0)
    os.makedirs('assets/busca', exist_ok=True)
    for lang in LINGUAS:
        json.dump(indice(paginas, lang), open('assets/busca/%s.json' % lang, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for lang in LINGUAS:
        for p in paginas:
            alts = ''.join('    <xhtml:link rel="alternate" hreflang="%s" href="%s%s"/>\n' % (LINGUAS[l][0], site, url(l, p)) for l in LINGUAS)
            xml.append('  <url>\n    <loc>%s%s</loc>\n    <lastmod>%s</lastmod>\n%s  </url>' % (site, url(lang, p), hoje, alts))
    xml.append('</urlset>')
    open('sitemap.xml', 'w', encoding='utf-8').write('\n'.join(xml) + '\n')
    print('%d páginas no sitemap' % (len(paginas) * 3))
