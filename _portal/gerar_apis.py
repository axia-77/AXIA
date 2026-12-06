#!/usr/bin/env python3
"""
Gera o aplicativo APIS (/apis/) a partir do portal (/portal/).

O APIS usa o mesmo código do portal (portal/portal.js e os módulos de chamados, comunicados e checklist);
o próprio portal.js percebe que está em /apis/ e mostra só as telas do APIS. Aqui mudam só a "embalagem":
título, logo, ícones, manifesto do app e service worker.

Rode sempre que mudar portal/index.html, portal/sw.js ou portal/offline.html:
    python3 _portal/gerar_apis.py
Não edite apis/index.html à mão: ele é refeito por este script.
"""
import json
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
PORTAL = RAIZ / "portal"
APIS = RAIZ / "apis"
MARCA = RAIZ / "_portal" / "apis-marca"


def abelha(id_grad: str, altura: int) -> str:
    """SVG da abelha (traçado da logo) com degradê próprio, para usar dentro da página."""
    svg = (MARCA / "apis-icone.svg").read_text()
    svg = svg.replace('id="apisG"', f'id="{id_grad}"').replace("url(#apisG)", f"url(#{id_grad})")
    return svg.replace("<svg ", f'<svg style="height:{altura}px;width:auto" aria-hidden="true" ', 1)


def palavra(cor: str, altura: int) -> str:
    """Palavra APIS no mesmo traço geométrico da palavra AXIA."""
    caminho = ("M0 677L95 515L190 677M42 612H148"
               "M245 677V485H350L395 527V571L350 613H245"
               "M460 485V677"
               "M685 500H570L535 535V552L570 581H650L685 610V640L650 662H520")
    return (f'<svg viewBox="-14 470 715 222" style="height:{altura}px;width:auto" aria-hidden="true">'
            f'<path d="{caminho}" fill="none" stroke="{cor}" stroke-width="28"/></svg>')


def trocar(texto: str, antes: str, depois: str, vezes: int = 1) -> str:
    n = texto.count(antes)
    if n != vezes:
        raise SystemExit(f"Esperava {vezes} ocorrência(s) e achei {n}: {antes[:80]!r}")
    return texto.replace(antes, depois)


def gerar_index() -> None:
    html = (PORTAL / "index.html").read_text()

    # Cabeçalho da página
    html = trocar(html, "<title>Área do cliente | Axia</title>", "<title>APIS | Gestão de redes</title>")
    html = re.sub(r'<meta name="description" content="[^"]*">',
                  '<meta name="description" content="APIS: chamados, comunicados e checklist para redes de lojas. Um produto Axia.">', html, count=1)
    html = re.sub(r'<link rel="canonical" href="[^"]*">', '<link rel="canonical" href="https://www.axiasuporte.com.br/apis/">', html, count=1)
    html = trocar(html, '<link rel="icon" href="/favicon.svg" type="image/svg+xml">', '<link rel="icon" href="/apis/icone.svg" type="image/svg+xml">')
    html = trocar(html, '<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">', '<link rel="apple-touch-icon" href="/apis/apple-touch-icon.png">')
    html = trocar(html, '<link rel="manifest" href="/portal/manifest.webmanifest">', '<link rel="manifest" href="/apis/manifest.webmanifest">')
    html = trocar(html, '<meta name="apple-mobile-web-app-title" content="Axia">', '<meta name="apple-mobile-web-app-title" content="APIS">')

    # Login: logo e textos do APIS
    ini = html.index('<a href="/" class="login-logo"')
    fim = html.index("</a>", ini) + len("</a>")
    html = html[:ini] + (
        '<a href="/apis/" class="login-logo apis-logo" aria-label="APIS">'
        + abelha("apisGLogin", 54)
        + '<span class="logo-words" style="gap:6px">' + palavra("var(--logo-word)", 30)
        + '<span class="logo-sub" style="font-size:9px;color:var(--logo-sub)">GESTÃO DE REDES · BY AXIA</span></span></a>'
    ) + html[fim:]
    html = trocar(html, '<span class="eyebrow">ÁREA DO CLIENTE</span>', '<span class="eyebrow">APIS · GESTÃO DE REDES</span>')
    html = trocar(html, "<h1>Entre para acessar os sistemas da sua empresa</h1>", "<h1>Entre para acessar a gestão da sua rede</h1>")
    html = trocar(html, 'data-wa="Olá, preciso de acesso à Área do cliente da Axia."', 'data-wa="Olá, preciso de acesso ao APIS."')

    # Menu lateral: logo do APIS e link de volta para o portal da Axia
    ini = html.index('<a href="/" class="p-side-logo"')
    fim = html.index("</a>", ini) + len("</a>")
    html = html[:ini] + (
        '<a href="/apis/" class="p-side-logo apis-logo" aria-label="APIS, início">'
        + abelha("apisGSide", 44)
        + '<span class="logo-words" style="gap:5px">' + palavra("#FFFFFF", 26)
        + '<span class="logo-sub" style="font-size:8px;color:#2BC4C4">BY AXIA</span></span></a>'
    ) + html[fim:]
    html = trocar(html, '<a href="/" class="p-side-back">← Voltar ao site</a>', '<a href="/portal/" class="p-side-back">← Portal Axia</a>')

    # Aviso de instalação do app
    html = trocar(html, '<img src="/portal/icone-192.png" alt="" width="40" height="40">', '<img src="/apis/icone-192.png" alt="" width="40" height="40">')
    html = trocar(html, "<b>Instale o app da Axia</b>", "<b>Instale o app do APIS</b>")

    # Sem acesso: caminho de volta para o portal
    html = trocar(html, '<button type="button" class="pill-btn btn-ghost" data-logout>Sair</button>\n    </div>\n  </div>\n</div>',
                  '<a href="/portal/" class="pill-btn btn-ghost">Ir para o portal Axia</a>\n      <button type="button" class="pill-btn btn-ghost" data-logout>Sair</button>\n    </div>\n  </div>\n</div>')

    aviso = "<!-- GERADO por _portal/gerar_apis.py a partir de portal/index.html. Não edite à mão. -->\n"
    (APIS / "index.html").write_text(aviso + html)


def gerar_manifesto() -> None:
    m = json.loads((PORTAL / "manifest.webmanifest").read_text())
    m.update({
        "id": "/apis/", "name": "APIS - Gestão de redes", "short_name": "APIS",
        "description": "Chamados, comunicados e checklist para redes de lojas. Um produto Axia.",
        "start_url": "/apis/?origem=app", "scope": "/apis/",
        "icons": [
            {"src": "/apis/icone-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": "/apis/icone-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
            {"src": "/apis/icone-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
        "shortcuts": [
            {"name": "Abrir chamado", "short_name": "Novo chamado", "url": "/apis/#chamados?novo=1", "icons": [{"src": "/apis/icone-192.png", "sizes": "192x192"}]},
            {"name": "Checklist", "url": "/apis/#checklist", "icons": [{"src": "/apis/icone-192.png", "sizes": "192x192"}]},
        ],
    })
    (APIS / "manifest.webmanifest").write_text(json.dumps(m, ensure_ascii=False, indent=2) + "\n")


def gerar_auxiliares() -> None:
    # Service worker: o mesmo arquivo do portal (ele descobre a pasta pelo escopo).
    (APIS / "sw.js").write_text((PORTAL / "sw.js").read_text())
    off = (PORTAL / "offline.html").read_text()
    off = off.replace("<title>Sem conexão | Axia</title>", "<title>Sem conexão | APIS</title>")
    off = off.replace('src="/portal/icone-192.png"', 'src="/apis/icone-192.png"')
    off = off.replace("A Área do cliente precisa de internet", "O APIS precisa de internet")
    (APIS / "offline.html").write_text(off)


if __name__ == "__main__":
    gerar_index()
    gerar_manifesto()
    gerar_auxiliares()
    print("APIS gerado em", APIS)
