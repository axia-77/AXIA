"""Blocos da página inicial: ordem, quais aparecem e para onde vão os botões do topo.

O conteúdo vem de _gerador/conteudo/inicio.json, gravado pela tela "Gestão do site" do portal.
O topo (herói) é sempre o primeiro e o contato é sempre o último. Com a ordem original e nada oculto, a página sai igual ao modelo.
"""
import json
import re
from urllib.parse import quote

import jornal

BLOCOS = [('recados', 'Recados'), ('software', 'Serviços'), ('cases', 'Cases'), ('jornal', 'Jornal'),
          ('sobre', 'Como trabalhamos'), ('regioes', 'Onde atendemos'), ('faq', 'Perguntas frequentes')]
IDS = [b for b, _ in BLOCOS]
# itens do menu que apontam para um bloco da página inicial: somem junto com ele
MENU = {'software': '<a href="/#infraestrutura">Infraestrutura</a>', 'sobre': '<a href="/#sobre">Sobre</a>'}
RE_SEC = re.compile(r'<section\b[^>]*\bid="([a-z]+)"[^>]*>.*?</section>', re.S)
RE_BOTAO = {
    'principal': re.compile(r'<a href="([^"]*)"( target="_blank" rel="noopener")? class="pill-btn btn-primary">'),
    'segundo': re.compile(r'\n *<a href="([^"]*)"( target="_blank" rel="noopener")? class="pill-btn btn-ghost">.*?</a>'),
}
COMPLETOS = {}  # html de cada bloco antes de ocultar (para a Gestão do site listar os textos e montar a prévia)


def config():
    c = jornal.ler('inicio')
    ordem = [b for b in c.get('ordem') or [] if b in IDS]
    ordem = list(dict.fromkeys(ordem))
    for i, b in enumerate(IDS):  # bloco novo entra depois do vizinho original
        if b not in ordem:
            ordem.insert(ordem.index(IDS[i - 1]) + 1 if i else 0, b)
    return ordem, {b for b in c.get('ocultos') or [] if b in IDS}, c.get('botoes') or {}


def destino(b):
    """Endereço escolhido para o botão, ou None para manter o original."""
    if b.get('tipo') == 'whatsapp':
        msg = jornal.tx(b.get('msg') or {})
        if not msg:
            return None
        for l, d in jornal.TRADUCOES.items():
            d[msg] = d[jornal.e(msg)]  # no link a mensagem aparece sem os códigos de html
        return 'https://wa.me/5511930885099?text=' + quote(msg)
    if b.get('tipo') == 'link':
        u = jornal.url_ok(b.get('link'))
        return None if u == '#' else u
    return None


def botoes(topo, conf):
    for nome, rx in RE_BOTAO.items():
        b = conf.get(nome) or {}
        m = rx.search(topo)
        assert m, 'botão do topo não encontrado no modelo: ' + nome
        if nome == 'segundo' and b.get('oculto'):
            topo = topo[:m.start()] + topo[m.end():]
            continue
        u = destino(b)
        if u:
            u = u[1:] if u.startswith('/#') else u
            novo = m.group(0).replace('href="%s"%s' % (m.group(1), m.group(2) or ''), 'href="%s"%s' % (jornal.e(u), jornal.externo(u)), 1)
            topo = topo[:m.start()] + novo + topo[m.end():]
    return topo


def montar(src):
    ordem, ocultos, conf = config()
    ini, fim = src.index('<section class="hero"'), src.index('<!-- CHAMADA FINAL -->')
    corpo = src[ini:fim]
    secs = {m.group(1): m.group(0) for m in RE_SEC.finditer(corpo)}
    COMPLETOS.clear()
    COMPLETOS.update({b: secs[b] for b in IDS if b in secs})
    topo = botoes(secs['inicio'], conf)
    if topo != secs['inicio']:
        corpo = corpo.replace(secs['inicio'], topo)
    if ordem != IDS or ocultos & set(secs):
        # fundos alternados na nova ordem, para dois blocos vizinhos não se misturarem
        partes, escuro = [topo], False
        for b in ordem:
            if b in ocultos or b not in secs:
                continue
            s = secs[b]
            if b != 'recados':
                escuro = not escuro
                s = re.sub(r'background:var\(--(?:alt|bg)\)', 'background:var(--%s)' % ('alt' if escuro else 'bg'), s, count=1)
            partes.append(s)
        corpo = '\n\n'.join(partes) + '\n\n'
    src = src[:ini] + corpo + src[fim:]
    for b, item in MENU.items():
        if b in ocultos:
            assert item in src, 'item do menu não encontrado: ' + item
            src = re.sub(r'\n *' + re.escape(item), '', src)
    if 'faq' in ocultos:  # o Google pede que a pergunta marcada esteja visível na página
        def sem_faq(m):
            d = json.loads(m.group(1))
            d['@graph'] = [x for x in d['@graph'] if x.get('@type') != 'FAQPage']
            return '<script type="application/ld+json">\n' + json.dumps(d, ensure_ascii=False, indent=1) + '\n</script>'
        src = re.sub(r'<script type="application/ld\+json">\n(.*?)\n</script>', sem_faq, src, count=1, flags=re.S)
    return src
