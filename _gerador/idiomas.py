"""Versões em inglês (/en/) e espanhol (/es/) e índice da busca.

As páginas em português são a fonte. Cada texto é trocado pelo que está em _gerador/i18n/en.json e es.json
(chave = texto em português). Texto sem tradução fica em português e aparece na lista de avisos no fim.
"""
import json
import os
import re
from html import escape, unescape
from urllib.parse import quote, unquote

import blocos
import jornal

GER = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(GER, 'i18n')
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


def conteudo(nome):
    return json.load(open(os.path.join(GER, 'conteudo', nome + '.json'), encoding='utf-8'))


class Tradutor:
    """Dicionário do idioma + traduções do jornal e dos recados + textos mudados na Gestão do site (estes vencem)."""

    def __init__(self, lang):
        self.lang = lang
        self.d = {}
        if lang != 'pt':
            self.d = json.load(open(os.path.join(DIR, lang + '.json'), encoding='utf-8'))
            self.fixas = set(self.d)
            self.d.update(jornal.TRADUCOES[lang])
        for x in conteudo('textos'):
            v = re.sub(r'\s+', ' ', str(x.get(lang) or '')).strip()
            if v:
                self.d[x['k']] = escape(v)
        self.falta = {}
        self.usadas = set()
        self.vistas = []  # (texto, tipo) na ordem da página, para o catálogo da Gestão do site

    def tr(self, s, tipo='texto'):
        k = re.sub(r'\s+', ' ', s).strip()
        if not k or not TEM_LETRA.search(unescape(k)):
            return s
        self.vistas.append((k, tipo))
        if k not in self.d:
            if self.lang != 'pt':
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
    pre = '' if lang == 'pt' else '/' + lang
    canon = site + p

    def script(m):
        dados = tr.ld(json.loads(m.group(1)))
        txt = json.dumps(dados, ensure_ascii=False, indent=1).replace('</', '<\\/').replace('"pt-BR"', '"%s"' % LINGUAS[lang][0])
        for q in sorted(paginas, key=len, reverse=True):
            if q != '/':
                txt = txt.replace('"%s%s"' % (site, q), '"%s%s%s"' % (site, pre, q))
        return '<script type="application/ld+json">\n' + txt + '\n</script>'
    if tr.d:
        t = re.sub(r'<script type="application/ld\+json">\n(.*?)\n</script>', script, t, flags=re.S)
    partes = RE_NODE.split(t)
    for i, x in enumerate(partes):
        if i % 2 == 0:
            if x.strip():
                partes[i] = tr.tr(x, 'aba' if i and partes[i - 1] == '<title>' else 'texto')
        elif x.startswith('<') and not x.startswith(('<!', '<script', '<style')):
            x = RE_META.sub(lambda m: m.group(1) + tr.tr(m.group(2), 'google' if 'name="description"' in m.group(1) else 'compartilhar') + m.group(3), x)
            x = RE_ATTR.sub(lambda m: m.group(1) + tr.tr(m.group(2), 'campo' if 'placeholder' in m.group(1) else 'leitor') + m.group(3), x)
            partes[i] = RE_WA.sub(lambda m: m.group(1) + quote(unescape(tr.tr(unquote(m.group(2)), 'whatsapp'))), x)
    t = ''.join(partes)
    if lang == 'pt':
        return t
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


CONTATO = {'telefone': '(11) 93088-5099', 'instagram': 'https://www.instagram.com/axiasuporte/',
           'facebook': 'https://www.facebook.com/axiasuporte', 'linkedin': 'https://www.linkedin.com/company/axia-suporte-pme/'}


def contato(t):
    """Troca telefone e redes quando mudados na Gestão do site."""
    novo = conteudo('contato')
    for c, antes in CONTATO.items():
        depois = str(novo.get(c) or '').strip()
        if not depois or depois == antes:
            continue
        if c == 'telefone':
            n = re.sub(r'\D', '', depois)
            if len(n) not in (10, 11):
                continue
            t = t.replace('5511930885099', '55' + n).replace('+55-11-93088-5099', '+55-%s-%s-%s' % (n[:2], n[2:-4], n[-4:]))
        elif jornal.url_ok(depois) == '#':
            continue
        t = t.replace('"' + antes + '"', '"' + escape(depois) + '"') if c != 'telefone' else t.replace(antes, escape(depois))
    return t


NOMES = {'/': 'Início', '/jornal/': 'Jornal', '/cases/': 'Cases', '/status-sefaz/': 'Status SEFAZ', '/privacidade.html': 'Privacidade'}


def catalogo(paginas, fontes, site):
    """Lista de textos editáveis por página, para a Gestão do site."""
    proprios = set(jornal.TRADUCOES['en']) | {'Português (Brasil)', 'English', 'Español', 'BR/PT', 'SUPORTE PME'}
    por, onde = {}, {}
    for p in paginas:
        tr = Tradutor('pt')
        traduzir(fontes[p], 'pt', p, site, paginas, tr)
        if p == '/':  # textos de blocos ocultos continuam editáveis
            for b, h in blocos.COMPLETOS.items():
                if 'id="%s"' % b not in fontes[p]:
                    traduzir(h, 'pt', p, site, paginas, tr)
        lista = {}
        for k, tp in tr.vistas:
            if k not in proprios and '@' not in k:
                lista.setdefault(k, tp)
        por[p] = list(lista.items())
        for k in lista:
            onde[k] = onde.get(k, 0) + 1
    grupos = [{'id': 'comum', 'nome': 'Topo, rodapé e avisos', 'url': '/', 'itens': [[k, t] for k, t in por['/'] if onde[k] == len(paginas)]}]
    ja = {k for k, _ in grupos[0]['itens']}
    for p in paginas:
        itens = [[k, t] for k, t in por[p] if k not in ja]
        ja |= {k for k, _ in itens}
        nome = NOMES.get(p) or texto(re.search(r'<span aria-current="page">.*?</span>', fontes[p]).group(0))
        grupos.append({'id': p.strip('/') or 'inicio', 'nome': nome, 'url': p, 'itens': itens})
    return grupos


def blocos_gestao(paginas, site):
    """Blocos da página inicial para a tela: nome e textos de cada um, e o html dos que estão ocultos (prévia)."""
    lista, ocultos = [], {}
    fim = blocos.config()[1]
    for b, nome in blocos.BLOCOS:
        h = blocos.COMPLETOS.get(b)
        tr = Tradutor('pt')
        if h:
            traduzir(h, 'pt', '/', site, paginas, tr)
            if b in fim:
                ocultos[b] = {l: contato(traduzir(h, l, '/', site, paginas, Tradutor(l))) for l in LINGUAS}
        lista.append({'id': b, 'nome': nome, 'textos': list(dict.fromkeys(k for k, _ in tr.vistas)) if b not in ('recados', 'jornal') else []})
    return lista, ocultos


def gerar(paginas, site, hoje):
    paginas = list(paginas)
    fontes = {p: cabecalho(open(caminho(p), encoding='utf-8').read(), 'pt', p, site) for p in paginas}
    grupos = catalogo(paginas, fontes, site)
    for lang in LINGUAS:
        tr = Tradutor(lang)
        for p in paginas:
            f = caminho(url(lang, p))
            os.makedirs(os.path.dirname(f) or '.', exist_ok=True)
            open(f, 'w', encoding='utf-8').write(contato(traduzir(fontes[p], lang, p, site, paginas, tr)))
        if tr.falta:
            print('%s: %d textos sem tradução' % (lang, len(tr.falta)))
            for k in tr.falta:
                print('  - ' + k)
        if lang != 'pt':
            sobra = [k for k in tr.fixas if k not in tr.usadas]
            if sobra:
                print('%s: %d traduções sem uso: %s' % (lang, len(sobra), sobra[:5]))
    t = cabecalho(open('404.html', encoding='utf-8').read(), 'pt', '/404.html', site, tem_versoes=False)
    open('404.html', 'w', encoding='utf-8').write(contato(traduzir(t, 'pt', '/404.html', site, paginas, Tradutor('pt'))))
    # O que a Gestão do site lê: conteúdo no ar, textos editáveis e traduções de fábrica
    os.makedirs('assets/gestao', exist_ok=True)
    chaves = {k for g in grupos for k, _ in g['itens']}
    base = {l: {k: v for k, v in json.load(open(os.path.join(DIR, l + '.json'), encoding='utf-8')).items() if k in chaves and v != k} for l in ('en', 'es')}
    versao = conteudo('versao')
    lista_blocos, ocultos = blocos_gestao(paginas, site)
    json.dump({'versao': versao, 'inicio': conteudo('inicio'), 'blocos': lista_blocos, 'blocosOcultos': ocultos, 'recados': conteudo('recados'), 'jornal': conteudo('jornal'), 'textos': conteudo('textos'), 'contato': conteudo('contato'),
               'catalogo': grupos, 'base': base}, open('assets/gestao/conteudo.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    json.dump(versao, open('assets/gestao/versao.json', 'w', encoding='utf-8'), ensure_ascii=False)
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
