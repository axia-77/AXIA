"""Gera o site da Axia a partir do modelo (_gerador/modelo.html), em português, inglês e espanhol.

Uso: python3 build_site.py /caminho/do/repositorio
Cria: páginas de serviço, de região, /cases/, /jornal/, /privacidade.html, /404.html, sitemap.xml,
as versões /en/ e /es/ (textos em _gerador/i18n) e o índice da busca (assets/busca).
"""
import json
import os
import re
import sys
from datetime import date
from urllib.parse import quote

ROOT = sys.argv[1]
os.chdir(ROOT)
SITE = 'https://www.axiasuporte.com.br'
TODAY = date.today().isoformat()
WA = '5511930885099'

GER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, GER)
import blocos
import idiomas
import jornal
import servicos_extra

# Recados e jornal: o conteúdo vem de _gerador/conteudo/*.json (gravado pela tela "Gestão do site" do portal)
src = open(os.path.join(GER, 'modelo.html'), encoding='utf-8').read()
src = jornal.encaixar(src, 'RECADOS', jornal.recados_html())
src = jornal.encaixar(src, 'JORNAL', jornal.home_html())
src = blocos.montar(src)
open('index.html', 'w', encoding='utf-8').write(src)
head_end = src.index('<script type="application/ld+json">')
ld_end = src.index('</script>', head_end) + len('</script>\n')
BASE = src[:head_end] + '%%JSONLD%%' + src[ld_end:]
MAIN = re.search(r'<main id="conteudo">.*?</main>', BASE, re.S).group(0)


def esc(t):
    return t.replace('&', '&amp;').replace('"', '&quot;').replace('<', '&lt;').replace('>', '&gt;')


def wa(msg):
    return 'https://wa.me/%s?text=%s' % (WA, quote(msg))


def render(path, title, desc, body, jsonld=None, noindex=False, nav_on=None):
    canon = SITE + path
    t = BASE.replace(MAIN, '<main id="conteudo">\n' + body + '\n</main>')
    t = t.replace('%%JSONLD%%', ('<script type="application/ld+json">\n' + json.dumps(jsonld, ensure_ascii=False, indent=1) + '\n</script>\n') if jsonld else '')
    t = re.sub(r'<title>.*?</title>', '<title>' + esc(title) + '</title>', t)
    t = re.sub(r'<meta name="description" content=".*?">', '<meta name="description" content="' + esc(desc) + '">', t)
    t = re.sub(r'<meta property="og:title" content=".*?">', '<meta property="og:title" content="' + esc(title) + '">', t)
    t = re.sub(r'<meta property="og:description" content=".*?">', '<meta property="og:description" content="' + esc(desc) + '">', t)
    t = t.replace('<link rel="canonical" href="%s/">' % SITE, '<link rel="canonical" href="%s">' % canon)
    t = t.replace('<meta property="og:url" content="%s/">' % SITE, '<meta property="og:url" content="%s">' % canon)
    if noindex:
        t = t.replace('<meta name="robots" content="index,follow">', '<meta name="robots" content="noindex">')
    # links relativos da home passam a apontar para a raiz
    t = t.replace('href="#', 'href="/#').replace('href="/#conteudo"', 'href="#conteudo"')
    t = t.replace('href="privacidade.html"', 'href="/privacidade.html"')
    t = t.replace('href="assets/', 'href="/assets/').replace('src="assets/', 'src="/assets/')
    t = t.replace('href="favicon.svg"', 'href="/favicon.svg"')
    if nav_on:
        t = t.replace('<a href="%s">' % nav_on, '<a href="%s" class="on" aria-current="page">' % nav_on, 1)
    out = path.lstrip('/')
    if out.endswith('/') or out == '':
        os.makedirs(out or '.', exist_ok=True)
        out = out + 'index.html'
    with open(out, 'w', encoding='utf-8') as f:
        f.write(t)
    return path


def crumbs(items):
    parts = ['<a href="/">Início</a>']
    for name, href in items[:-1]:
        parts.append('<span aria-hidden="true">/</span><a href="%s">%s</a>' % (href, name))
    parts.append('<span aria-hidden="true">/</span><span aria-current="page">%s</span>' % items[-1][0])
    return '<nav class="crumbs" aria-label="Você está em">' + ''.join(parts) + '</nav>'


def breadcrumb_ld(items):
    lst = [{"@type": "ListItem", "position": 1, "name": "Início", "item": SITE + "/"}]
    for i, (name, href) in enumerate(items, start=2):
        lst.append({"@type": "ListItem", "position": i, "name": name, "item": SITE + href})
    return {"@type": "BreadcrumbList", "itemListElement": lst}


def faq_ld(faq):
    return {"@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]}


def faq_html(faq):
    return '\n'.join('<details><summary>%s<span class="pm" aria-hidden="true">+</span></summary><p>%s</p></details>' % (q, a) for q, a in faq)


def hero(eyebrow, h1, lead, cta_text, cta_msg, crumb_items, second=('Ver cases', '/cases/')):
    return '''<section class="p-hero">
  <div class="wrap">
    %s
    <span class="eyebrow">%s</span>
    <h1>%s</h1>
    <p class="sub">%s</p>
    <div class="hero-ctas">
      <a href="%s" target="_blank" rel="noopener" class="pill-btn btn-primary" data-local="hero">%s<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
      <a href="%s" class="pill-btn btn-ghost">%s</a>
    </div>
  </div>
</section>''' % (crumbs(crumb_items), eyebrow, h1, lead, wa(cta_msg), cta_text, second[1], second[0])


def cta_block(title, text, msg):
    return '''<section class="cta-sec" style="background:var(--bg);padding-top:0">
  <div class="wrap">
    <div class="cta">
      <svg viewBox="335 170 340 280" style="position:absolute;right:40px;top:-30px;width:300px;height:auto;opacity:.12" aria-hidden="true"><polygon fill="#2BC4C4" points="345,445 393,401 416,425 416,437"/><polygon fill="#2BC4C4" points="424,436 424,328 488,276 488,424"/><polygon fill="#D4AF37" points="505,421 505,243 575,181 575,409"/><polygon fill="#D4AF37" points="593,406 593,314 665,393"/></svg>
      <div style="flex:1 1 460px;display:flex;flex-direction:column;gap:14px;position:relative">
        <h2>%s</h2>
        <p>%s</p>
      </div>
      <div class="cta-btns">
        <a href="%s" target="_blank" rel="noopener" class="pill-btn cta-wa" data-local="cta-final">WhatsApp (11) 93088-5099</a>
        <a href="/#contato" class="pill-btn cta-mail">Outros contatos</a>
      </div>
    </div>
  </div>
</section>''' % (title, text, wa(msg))


SERVICES = [
    dict(slug='software', name='Desenvolvimento de software', ref='desenvolvimento de software', nav='/software/',
         title='Desenvolvimento de sistemas sob medida em São José dos Campos | Axia',
         desc='Sistemas web, apps, painéis e integrações com Mercado Livre, Shopee, ERPs e SEFAZ, feitos para o processo da sua empresa. Atendimento em São José dos Campos, Vale do Paraíba e SP.',
         eyebrow='DESENVOLVIMENTO DE SOFTWARE',
         h1='Sistemas sob medida para o processo da sua empresa',
         lead='Trocamos planilhas e controles manuais por sistemas web, apps e painéis feitos para o jeito que a sua equipe trabalha. Da conversa inicial ao sistema rodando, com treinamento e evolução contínua.',
         cta='Quero um sistema para minha empresa', msg='Olá, quero conversar sobre um sistema sob medida (vim pela página de Software).',
         feats=[('Sistemas web de gestão', 'Cadastros, fluxos de aprovação, estoque, pedidos e relatórios, acessíveis de qualquer navegador.'),
                ('Apps para celular e tablet', 'Aplicativos para a equipe em campo, no balcão ou no estoque, inclusive com leitura de QR code.'),
                ('Integrações e APIs', 'Mercado Livre, Shopee, ERPs, SEFAZ e planilhas conversando entre si, sem redigitação.'),
                ('Painéis para a diretoria', 'Faturamento, margem e indicadores num só lugar, atualizados automaticamente.'),
                ('Automação de rotinas', 'Relatórios, alertas e tarefas repetitivas rodando sozinhos, no horário certo.'),
                ('Google Workspace e Apps Script', 'Sistemas leves sobre Planilhas, Drive e Gmail que a empresa já usa.')],
         included=['Diagnóstico do processo e proposta com etapas, prazo e valor fechados', 'Protótipo das telas antes do desenvolvimento', 'Implantação, migração de dados e treinamento da equipe', 'Acesso pela Área do cliente, com chamados e melhorias contínuas', 'Os dados são sempre da sua empresa e podem ser exportados'],
         cases=['Octopus', 'Painel da Diretoria', 'Monitor SEFAZ', 'Devoluções e Estornos', 'KOA Validade', 'Tantto QR', 'NChaves'],
         faq=[('Quanto custa desenvolver um sistema sob medida?', 'Depende do escopo. Começamos com um diagnóstico e entregamos uma proposta com etapas, prazo e valor fechados antes de qualquer desenvolvimento.'),
              ('Quanto tempo leva para o sistema ficar pronto?', 'Sistemas menores ficam prontos em poucas semanas. Projetos maiores são entregues por etapas, para a equipe já usar as primeiras partes enquanto o restante é desenvolvido.'),
              ('Vocês integram com Mercado Livre, Shopee e ERP?', 'Sim. Fazemos integrações com marketplaces, ERPs, SEFAZ e outras APIs, para os dados circularem sem redigitação.')]),
    dict(slug='suporte-de-ti', name='Suporte de TI', ref='suporte de TI', nav='/suporte-de-ti/',
         title='Suporte de TI para empresas em São José dos Campos | Axia',
         desc='Suporte de TI mensal ou avulso para pequenas e médias empresas, remoto e presencial. São José dos Campos, Vale do Paraíba, Litoral Norte e São Paulo.',
         eyebrow='SUPORTE DE TI',
         h1='A TI da sua equipe funcionando, todo dia',
         lead='Planos mensais de suporte remoto e presencial para pequenas e médias empresas. Você abre chamados pela Área do cliente ou pelo WhatsApp e acompanha cada atendimento até a solução.',
         cta='Quero um plano de suporte', msg='Olá, quero conhecer os planos de suporte de TI (vim pela página de Suporte de TI).',
         feats=[('Atendimento remoto e presencial', 'Resolução a distância sempre que possível e visita ao local quando precisa.'),
                ('Portal de chamados', 'Cada pedido registrado, com prioridade, histórico e status, pelo SigaTI.'),
                ('Inventário automático', 'Computadores, licenças e equipamentos listados e atualizados sem planilha.'),
                ('Microsoft 365 e Google Workspace', 'Contas, e-mail, licenças, permissões e migrações.'),
                ('Backup e segurança', 'Rotinas de backup, antivírus, atualizações e boas práticas de acesso.'),
                ('Plano de melhorias', 'Recomendações periódicas para trocar o que está velho antes de virar problema.')],
         included=['Canal direto pelo WhatsApp e pela Área do cliente', 'Atendimento de segunda a sexta, das 9h às 17h', 'Visitas presenciais conforme o plano contratado', 'Relatório dos atendimentos e do parque de máquinas', 'Integração com redes, telefonia e CFTV quando necessário'],
         cases=['SigaTI'],
         faq=[('Como funciona o suporte mensal?', 'Você abre chamados pela Área do cliente ou pelo WhatsApp, acompanha cada atendimento e recebe suporte remoto ou presencial conforme o plano.'),
              ('Vocês atendem presencialmente?', 'Sim, em São José dos Campos e no Vale do Paraíba, no Litoral Norte e em São Paulo e Região Metropolitana. Para o resto do Brasil, o atendimento é remoto.'),
              ('Quanto custa o suporte de TI?', 'O plano mensal depende do número de computadores, das unidades e da frequência de visitas. O atendimento avulso é cobrado por hora técnica, a partir de R$ 250.'),
              ('Preciso de contrato longo?', 'Os planos são mensais. Na conversa inicial mostramos as opções e o que cada uma inclui.'),
              ('Posso chamar só quando precisar?', 'Sim. O atendimento avulso serve para problemas pontuais. Se os chamados ficarem frequentes, mostramos quando o plano mensal passa a valer a pena.'),
              ('E se o problema acontecer fora do horário?', 'O portal recebe chamados a qualquer hora. A equipe responde de segunda a sexta, das 9h às 17h.')]),
    dict(slug='redes-e-cabeamento', name='Redes e cabeamento estruturado', ref='redes e cabeamento estruturado', nav=None,
         title='Redes e cabeamento em São José dos Campos | Axia',
         desc='Projeto e instalação de redes, cabeamento certificado, racks e Wi-Fi corporativo para empresas de São José dos Campos, Vale do Paraíba, Litoral Norte e SP.',
         eyebrow='INFRAESTRUTURA · REDES',
         h1='Redes estruturadas e Wi-Fi corporativo',
         lead='Projetamos e instalamos a rede da sua empresa do zero ou reorganizamos a que já existe: cabeamento certificado, racks organizados e Wi-Fi que cobre o ambiente inteiro.',
         cta='Quero um orçamento de rede', msg='Olá, quero um orçamento de rede e cabeamento (vim pela página de Redes).',
         feats=[('Projeto da rede', 'Levantamento do ambiente, pontos necessários e dimensionamento dos equipamentos.'),
                ('Cabeamento certificado', 'Instalação dos pontos com identificação e certificação de cada cabo.'),
                ('Racks e organização', 'Montagem e reorganização de racks, patch panels e switches.'),
                ('Wi-Fi corporativo', 'Cobertura planejada, redes separadas para equipe e visitantes.'),
                ('Pontos para câmeras e telefones', 'Câmeras IP, telefones e antenas alimentados pelo próprio cabo de rede (PoE).'),
                ('Ligação entre prédios', 'Fibra óptica para unir andares, blocos e galpões à mesma rede.')],
         included=['Visita técnica para levantamento', 'Proposta com materiais e prazo', 'Identificação de pontos e documentação da rede', 'Manutenção e expansões posteriores'],
         cases=[],
         faq=[('Vocês reorganizam uma rede que já existe?', 'Sim. Fazemos o levantamento, identificamos os pontos, organizamos o rack e corrigimos o que estiver fora do padrão.'),
              ('Quanto custa instalar uma rede?', 'Depende do número de pontos, da distância e dos materiais. Fazemos a visita técnica e entregamos a proposta com materiais, prazo e valor. Ajustes pontuais são cobrados por hora, a partir de R$ 250.'),
              ('O que é cabeamento certificado?', 'É o cabeamento em que cada ponto passa por um teste com equipamento próprio, que confirma se ele atende à categoria instalada.'),
              ('É melhor usar cabo ou Wi-Fi?', 'Os dois. Computadores fixos, servidores, câmeras e caixas ficam mais estáveis no cabo. O Wi-Fi atende celulares, notebooks e visitantes.'),
              ('A empresa precisa parar durante a instalação?', 'Planejamos a instalação por etapas para reduzir a parada, e a troca final é combinada com você.'),
              ('Atendem condomínios e prédios comerciais?', 'Sim, além de empresas. Avaliamos cada caso na visita técnica.')]),
    dict(slug='fibra-optica', name='Fibra óptica', ref='fibra óptica', nav=None,
         title='Fibra óptica para empresas e condomínios em São José dos Campos | Axia',
         desc='Lançamento, fusão e certificação de fibra óptica para empresas e condomínios em São José dos Campos, Vale do Paraíba, Litoral Norte e São Paulo.',
         eyebrow='INFRAESTRUTURA · FIBRA ÓPTICA',
         h1='Fibra óptica para empresas e condomínios',
         lead='Lançamento, fusão e certificação de fibra óptica para interligar prédios, andares e galpões com velocidade e estabilidade.',
         cta='Quero um orçamento de fibra', msg='Olá, quero um orçamento de fibra óptica (vim pela página de Fibra).',
         feats=[('Lançamento de cabos', 'Instalação aérea ou subterrânea entre prédios, andares e galpões.'),
                ('Fusão e conectorização', 'Emendas e terminações com equipamento próprio para fibra.'),
                ('Certificação', 'Medição de cada enlace para garantir a qualidade da instalação.'),
                ('Manutenção', 'Localização e reparo de rompimentos e falhas.')],
         included=['Visita técnica e projeto do trajeto', 'Proposta com materiais e prazo', 'Relatório de certificação', 'Suporte após a instalação'],
         cases=[],
         faq=[('Qual a diferença entre fibra e cabo de rede comum?', 'A fibra alcança distâncias muito maiores e não sofre interferência elétrica. É a escolha para ligar prédios e ambientes distantes.'),
              ('Vocês fazem fusão de fibra?', 'Sim. Fazemos lançamento, fusão, conectorização e certificação.')]),
    dict(slug='telefonia-voip', name='Telefonia VoIP', ref='telefonia VoIP', nav=None,
         title='Telefonia VoIP e PABX IP para empresas em São José dos Campos | Axia',
         desc='PABX IP, ramais e telefonia em nuvem instalados e mantidos para empresas em São José dos Campos, Vale do Paraíba, Litoral Norte e São Paulo.',
         eyebrow='INFRAESTRUTURA · TELEFONIA',
         h1='Telefonia VoIP e PABX IP para empresas',
         lead='Ramais, URA e telefonia em nuvem instalados e mantidos, para a equipe atender de qualquer lugar sem depender de central antiga.',
         cta='Quero modernizar a telefonia', msg='Olá, quero falar sobre telefonia VoIP (vim pela página de Telefonia).',
         feats=[('PABX IP', 'Central telefônica moderna, instalada no local ou na nuvem.'),
                ('Ramais em qualquer lugar', 'Telefone IP, computador ou celular funcionando como ramal.'),
                ('Atendimento automático', 'Menu de opções, filas e transferência entre setores.'),
                ('Manutenção', 'Configuração de novos ramais e suporte no dia a dia.')],
         included=['Levantamento da telefonia atual', 'Proposta com equipamentos e plano', 'Instalação e configuração', 'Treinamento rápido da equipe'],
         cases=[],
         faq=[('Dá para manter o número atual?', 'Na maioria dos casos, sim, com a portabilidade junto à operadora. Avaliamos isso na conversa inicial.'),
              ('O ramal funciona no celular?', 'Sim. Com telefonia IP, o celular ou o computador podem funcionar como ramal da empresa.')]),
    dict(slug='cftv', name='CFTV', ref='CFTV', nav=None,
         title='CFTV e câmeras IP para empresas em São José dos Campos | Axia',
         desc='Projeto e instalação de CFTV com câmeras IP, gravação e acesso pelo celular para empresas em São José dos Campos, Vale do Paraíba, Litoral Norte e São Paulo.',
         eyebrow='INFRAESTRUTURA · CFTV',
         h1='CFTV com câmeras IP e acesso pelo celular',
         lead='Do projeto à instalação: câmeras IP posicionadas para cobrir o que importa, gravação confiável e acesso às imagens pelo celular.',
         cta='Quero um orçamento de CFTV', msg='Olá, quero um orçamento de CFTV (vim pela página de CFTV).',
         feats=[('Projeto de cobertura', 'Definição dos pontos de câmera de acordo com as áreas críticas.'),
                ('Câmeras IP', 'Imagem nítida, inclusive à noite, com instalação organizada.'),
                ('Gravação', 'Gravador dimensionado para o tempo de histórico que a empresa precisa.'),
                ('Acesso remoto', 'Imagens ao vivo e gravadas pelo celular, com acesso controlado.')],
         included=['Visita técnica para levantamento', 'Proposta com equipamentos e prazo', 'Instalação e configuração do acesso pelo celular', 'Manutenção preventiva e corretiva'],
         cases=[],
         faq=[('Consigo ver as câmeras pelo celular?', 'Sim. Configuramos o acesso pelo celular, com usuários e permissões separados.'),
              ('Vocês fazem manutenção de câmeras já instaladas?', 'Sim. Avaliamos o sistema atual e corrigimos ou ampliamos o que for preciso.')]),
]

REGIONS = [
    dict(slug='sao-jose-dos-campos', name='São José dos Campos', em='em São José dos Campos', de='de São José dos Campos',
         title='Software, suporte de TI e infraestrutura em São José dos Campos | Axia',
         desc='Desenvolvimento de sistemas, suporte de TI, redes, fibra, telefonia e CFTV com atendimento presencial em São José dos Campos.',
         h1='Tecnologia para empresas de São José dos Campos',
         lead='Atendimento presencial no local do cliente em São José dos Campos: sistemas sob medida, suporte de TI mensal e infraestrutura de redes, fibra, telefonia e CFTV.',
         cities=['São José dos Campos', 'Jacareí', 'Caçapava'],
         faq=[('Vocês atendem presencialmente em São José dos Campos?', 'Sim. Vamos até a sua empresa para diagnóstico, instalação e suporte. Não temos escritório fixo de atendimento ao público: o atendimento é no local do cliente.'),
              ('Qual o horário de atendimento?', 'De segunda a sexta, das 9h às 17h, pelo WhatsApp, pela Área do cliente ou presencialmente.')]),
    dict(slug='vale-do-paraiba', name='Vale do Paraíba', em='no Vale do Paraíba', de='do Vale do Paraíba',
         title='Suporte de TI e software no Vale do Paraíba | Axia',
         desc='Sistemas sob medida, suporte de TI e infraestrutura com atendimento presencial em Taubaté, Jacareí, Caçapava, Pindamonhangaba e demais cidades do Vale do Paraíba.',
         h1='Tecnologia para empresas do Vale do Paraíba',
         lead='Atendemos presencialmente empresas de Taubaté, Jacareí, Caçapava, Pindamonhangaba e região com desenvolvimento de software, suporte de TI e infraestrutura.',
         cities=['Taubaté', 'Jacareí', 'Caçapava', 'Pindamonhangaba'],
         faq=[('Quais cidades do Vale vocês atendem presencialmente?', 'Taubaté, Jacareí, Caçapava, Pindamonhangaba e região. Consulte pelo WhatsApp se a sua cidade não estiver na lista.'),
              ('E se a minha empresa estiver mais longe?', 'Desenvolvimento e suporte funcionam também a distância, para todo o Brasil.')]),
    dict(slug='litoral-norte', name='Litoral Norte', em='no Litoral Norte', de='do Litoral Norte',
         title='Software, suporte de TI e infraestrutura no Litoral Norte de SP | Axia',
         desc='Atendimento presencial em Caraguatatuba, São Sebastião, Ubatuba e Ilhabela: sistemas sob medida, suporte de TI, redes, fibra, telefonia e CFTV.',
         h1='Tecnologia para empresas do Litoral Norte',
         lead='Caraguatatuba, São Sebastião, Ubatuba e Ilhabela: atendimento presencial para sistemas, suporte de TI e infraestrutura, com o mesmo padrão do Vale.',
         cities=['Caraguatatuba', 'São Sebastião', 'Ubatuba', 'Ilhabela'],
         faq=[('Vocês atendem pousadas, hotéis e comércio do litoral?', 'Sim. Redes, Wi-Fi, CFTV, telefonia e sistemas para empresas de todos os portes do Litoral Norte.'),
              ('O atendimento é presencial?', 'Sim, no local do cliente, com agendamento. O suporte do dia a dia também pode ser remoto.')]),
    dict(slug='sao-paulo', name='São Paulo', em='em São Paulo', de='de São Paulo',
         title='Desenvolvimento de software e suporte de TI em São Paulo | Axia',
         desc='Sistemas sob medida, integrações e suporte de TI para empresas da capital e da Região Metropolitana de São Paulo.',
         h1='Software e suporte de TI em São Paulo',
         lead='Atendemos empresas da capital e da Região Metropolitana com desenvolvimento de sistemas, integrações, suporte de TI e infraestrutura, presencial e a distância.',
         cities=['São Paulo (capital)', 'Região Metropolitana'],
         faq=[('Vocês atendem a capital presencialmente?', 'Sim, a capital e a Região Metropolitana, com agendamento.'),
              ('Projetos de software podem ser 100% remotos?', 'Sim. Diagnóstico, protótipo, entregas e treinamento podem ser feitos a distância.')]),
]

CASES = [
    ('Octopus', 'VAREJO · MARKETPLACES', 'As vendas estavam espalhadas entre várias lojas no Mercado Livre e na Shopee, sem visão única.', 'Painel executivo que reúne faturamento, margem, anúncios e publicidade de todas as lojas num só lugar.', 'Integração Mercado Livre · Shopee · Painel executivo'),
    ('SigaTI', 'SUPORTE DE TI', 'Pedidos de suporte chegavam por vários canais, sem histórico nem controle do parque de máquinas.', 'Central de chamados com prioridade e status, inventário automático dos equipamentos e plano de melhorias.', 'Portal de chamados · Inventário · Relatórios'),
    ('Painel da Diretoria', 'DIRETORIA', 'A diretoria precisava juntar números de canais diferentes para acompanhar as vendas.', 'Indicadores do Mercado Livre e da Shopee atualizados num só lugar.', 'Painéis · Integrações'),
    ('Monitor SEFAZ', 'FISCAL', 'A equipe fiscal descobria instabilidades da SEFAZ só quando a emissão de notas travava.', 'Acompanhamento contínuo dos serviços da SEFAZ dos estados, com a situação de cada serviço à vista.', 'Monitoramento · Alertas'),
    ('Devoluções e Estornos', 'FINANCEIRO', 'Pedidos de devolução e estornos eram controlados em planilhas soltas.', 'Fluxo organizado do pedido de devolução até o estorno, com responsáveis e status de cada etapa.', 'Sistema web · Fluxo de aprovação'),
    ('KOA Validade', 'VAREJO · FOOD SERVICE', 'O controle de validade de produtos era manual e sujeito a perdas.', 'App para tablet e celular para registrar e acompanhar validades no dia a dia da operação.', 'App · Tablet e celular'),
    ('Tantto QR', 'INDÚSTRIA', 'A etiqueta dos produtos precisava levar o cliente a informações da marca em vários idiomas.', 'QR code na etiqueta que abre a página da marca no idioma certo.', 'QR code · Multilíngue'),
    ('NChaves', 'DOCUMENTOS', 'Clientes, processos e arquivos ficavam espalhados em pastas e planilhas.', 'Gestão de clientes e processos com busca de arquivos em um só sistema.', 'Google Workspace · Apps Script'),
]

PROVIDER = {"@id": SITE + "/#empresa"}
pages = ['/']

# ---------- Serviços ----------
for s in SERVICES:
    path = '/%s/' % s['slug']
    items = [(s['name'], path)]
    feats = '\n'.join('<div class="feat"><span class="dot"></span><h3>%s</h3><p>%s</p></div>' % f for f in s['feats'])
    incl = '\n'.join('<li>%s</li>' % i for i in s['included'])
    others = '\n'.join('<a href="/%s/">%s</a>' % (o['slug'], o['name']) for o in SERVICES if o['slug'] != s['slug'])
    regs = '\n'.join('<a href="/%s/">%s</a>' % (r['slug'], r['name']) for r in REGIONS)
    h2_extra, extra = servicos_extra.montar(s['slug'])
    # fundos alternados do restante da página (só muda nas páginas ampliadas)
    fundo = ('bg', 'alt', 'bg') if not extra else ('alt', 'alt', 'bg') if s['cases'] else ('alt', 'bg', 'alt')
    cases_html = ''
    if s['cases']:
        cases_html = '''<section class="section" style="background:var(--bg)">
  <div class="wrap" style="display:flex;flex-direction:column;gap:28px">
    <div class="row-head"><div class="sec-head"><span class="eyebrow">CASES</span><h2 class="h2">Sistemas desse tipo rodando hoje</h2></div><a href="/cases/" class="more">Ver todos os cases →</a></div>
    <div class="links">%s</div>
  </div>
</section>''' % '\n'.join('<a href="/cases/#%s">%s</a>' % (re.sub(r'[^a-z0-9]+', '-', c.lower()).strip('-'), c) for c in s['cases'])
    body = hero(s['eyebrow'], s['h1'], s['lead'], s['cta'], s['msg'], items) + '''
<section class="section" style="background:var(--alt)">
  <div class="wrap" style="display:flex;flex-direction:column;gap:40px">
    <div class="sec-head"><span class="eyebrow">O QUE FAZEMOS</span><h2 class="h2">%s</h2></div>
    <div class="cards3%s">%s</div>
  </div>
</section>
%s
<section class="section" style="background:var(--%s)">
  <div class="wrap two">
    <div style="display:flex;flex-direction:column;gap:16px"><span class="eyebrow">O QUE ESTÁ INCLUÍDO</span><h2 class="h2" style="font-size:38px">Como entregamos</h2><p class="lead">Começamos pelo seu processo e pelo seu ambiente. A solução vem encaixada no jeito que a sua empresa trabalha.</p></div>
    <ul class="checks">%s</ul>
  </div>
</section>
%s
<section class="section" style="background:var(--%s)">
  <div class="wrap split">
    <div class="faq-l"><span class="eyebrow">PERGUNTAS FREQUENTES</span><h2 class="h2">Dúvidas sobre %s</h2></div>
    <div class="faq-r">%s</div>
  </div>
</section>
<section class="section" style="background:var(--%s);padding-bottom:64px">
  <div class="wrap two">
    <div style="display:flex;flex-direction:column;gap:14px"><span class="eyebrow">OUTROS SERVIÇOS</span><div class="links">%s</div></div>
    <div style="display:flex;flex-direction:column;gap:14px"><span class="eyebrow">ONDE ATENDEMOS</span><div class="links">%s</div></div>
  </div>
</section>
''' % (h2_extra or s['name'], ' sv-tres' if extra else '', feats, extra, fundo[0], incl, cases_html, fundo[1], s['ref'], faq_html(s['faq']), fundo[2], others, regs) + cta_block(
        'Vamos conversar sobre %s?' % s['ref'], 'Conte o que a sua empresa precisa. Respondemos pelo WhatsApp em horário comercial.', s['msg'])
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "Service", "name": s['name'], "description": s['desc'], "provider": PROVIDER, "url": SITE + path,
         "areaServed": ["São José dos Campos", "Vale do Paraíba", "Litoral Norte", "São Paulo"]},
        breadcrumb_ld(items), faq_ld(s['faq'])]}
    pages.append(render(path, s['title'], s['desc'], body, ld, nav_on=s['nav']))

# ---------- Regiões ----------
for r in REGIONS:
    path = '/%s/' % r['slug']
    items = [(r['name'], path)]
    cities = ' · '.join(r['cities'])
    svc = '\n'.join('<a href="/%s/" class="icard"><h3>%s</h3><p>%s</p></a>' % (s['slug'], s['name'], s['feats'][0][1]) for s in SERVICES)
    others = '\n'.join('<a href="/%s/">%s</a>' % (o['slug'], o['name']) for o in REGIONS if o['slug'] != r['slug'])
    msg = 'Olá, sou %s e quero falar com a Axia.' % r['de']
    body = hero('ONDE ATENDEMOS · ' + r['name'].upper(), r['h1'], r['lead'], 'Falar com a Axia', msg, items) + '''
<section class="section" style="background:var(--alt)">
  <div class="wrap" style="display:flex;flex-direction:column;gap:40px">
    <div class="row-head"><div class="sec-head"><span class="eyebrow">SERVIÇOS EM %s</span><h2 class="h2">O que fazemos na sua região</h2></div><p class="lead" style="max-width:380px">Atendimento presencial: %s. Desenvolvimento e suporte também a distância.</p></div>
    <div class="infra">%s</div>
  </div>
</section>
<section class="section" style="background:var(--bg)">
  <div class="wrap split">
    <div class="faq-l"><span class="eyebrow">PERGUNTAS FREQUENTES</span><h2 class="h2">Atendimento %s</h2></div>
    <div class="faq-r">%s</div>
  </div>
</section>
<section class="section" style="background:var(--alt);padding-top:64px;padding-bottom:64px">
  <div class="wrap" style="display:flex;flex-direction:column;gap:14px"><span class="eyebrow">OUTRAS REGIÕES</span><div class="links">%s</div></div>
</section>
''' % (r['name'].upper(), cities, svc, r['em'], faq_html(r['faq']), others) + cta_block(
        'Sua empresa fica %s?' % r['em'], 'Fale com a gente pelo WhatsApp e agende uma conversa ou visita.', msg)
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "ProfessionalService", "@id": SITE + "/#empresa", "name": "Axia Suporte PME", "url": SITE + "/",
         "areaServed": [{"@type": "City", "name": c} for c in r['cities']]},
        breadcrumb_ld(items), faq_ld(r['faq'])]}
    pages.append(render(path, r['title'], r['desc'], body, ld))

# ---------- Cases ----------
items = [('Cases', '/cases/')]
cards = []
for name, tag, prob, sol, tech in CASES:
    anchor = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')
    cards.append('''<article class="case-card" id="%s">
  <span class="kicker">%s</span>
  <h2>%s</h2>
  <h3>DESAFIO</h3><p>%s</p>
  <h3>SOLUÇÃO</h3><p>%s</p>
  <div class="soft-chips" style="margin-top:6px">%s</div>
</article>''' % (anchor, tag, name, prob, sol, ''.join('<span>%s</span>' % t for t in tech.split(' · '))))
body = hero('CASES', 'Software rodando hoje em empresas reais',
            'Sistemas, painéis, apps e integrações que a Axia desenvolveu e mantém. Cada um começou com um processo que vivia em planilha ou em vários lugares ao mesmo tempo.',
            'Quero um sistema assim', 'Olá, vi os cases da Axia e quero conversar sobre um sistema.', items,
            second=('Desenvolvimento de software', '/software/')) + '''
<section class="section" style="background:var(--alt)">
  <div class="wrap"><div class="cards3" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">%s</div></div>
</section>
''' % '\n'.join(cards) + cta_block('Tem um processo que ainda vive em planilha?', 'Conte para a gente. Em uma conversa mostramos se vale virar sistema e como ele ficaria.', 'Olá, vi os cases da Axia e quero conversar sobre um sistema.')
ld = {"@context": "https://schema.org", "@graph": [
    {"@type": "CollectionPage", "name": "Cases da Axia", "url": SITE + "/cases/", "publisher": PROVIDER},
    breadcrumb_ld(items)]}
pages.append(render('/cases/', 'Cases: sistemas, painéis e apps desenvolvidos pela Axia',
                    'Octopus, SigaTI, Monitor SEFAZ, KOA Validade, Tantto QR, NChaves e outros sistemas sob medida desenvolvidos pela Axia para empresas.',
                    body, ld, nav_on='/cases/'))

# ---------- Status SEFAZ (página pública, mostra o painel aberto do Monitor SEFAZ) ----------
SEFAZ_STATUS = 'https://script.google.com/macros/s/AKfycbzmQySTS9UowJguoY6QfNIN63Hg7pSgsNOqcxkN09cDzcrFH8TNeQn1Cvy11MKpLBH2/exec?status'
items = [('Status SEFAZ', '/status-sefaz/')]
msg_sefaz = 'Olá, vi o Status SEFAZ no site da Axia e quero a versão completa do Monitor SEFAZ.'
faq_sefaz = [
    ('De onde vêm as informações?', 'Dos painéis de disponibilidade dos Portais Nacionais da NF-e e do CT-e, consultados a cada minuto pelo Monitor SEFAZ da Axia.'),
    ('O que significam as cores do mapa?', 'Verde: serviço operando. Amarelo: lentidão ou instabilidade. Vermelho: serviço indisponível. Cinza: sem informação no momento.'),
    ('A SEFAZ do meu estado está fora. O que faço?', 'Confira se o seu emissor tem contingência configurada (SVC-AN ou SVC-RS) e acompanhe esta página. Se a emissão continuar travada com a SEFAZ operando, o problema pode estar no seu sistema ou no certificado: fale com a gente.'),
    ('Preciso de login para ver?', 'Não. Esta página é aberta. A versão completa, com alertas, histórico e controle dos certificados A1, é contratada por empresa.'),
]
body = hero('MONITOR SEFAZ · AO VIVO', 'Status da SEFAZ agora: NF&#8209;e e CT&#8209;e por estado',
            'Veja se a autorização de NF-e e CT-e está funcionando em cada UF, com atualização automática a cada minuto. Antes de culpar o sistema, confira a SEFAZ.',
            'Quero a versão completa', msg_sefaz, items, second=('Ver o case', '/cases/#monitor-sefaz')) + '''
<section class="section" style="background:var(--alt);padding-top:40px">
  <div class="wrap" style="display:flex;flex-direction:column;gap:14px">
    <div class="sefaz-frame"><iframe src="%s" title="Situação da SEFAZ por estado (NF-e e CT-e)" loading="lazy"></iframe></div>
    <p class="lead" style="font-size:14px;text-align:center">Não carregou? <a href="%s" target="_blank" rel="noopener">Abrir o painel em tela cheia</a>.</p>
  </div>
</section>
<section class="section" style="background:var(--bg)">
  <div class="wrap two">
    <div style="display:flex;flex-direction:column;gap:16px"><span class="eyebrow">VERSÃO COMPLETA</span><h2 class="h2" style="font-size:38px">Para quem não pode parar de emitir</h2><p class="lead">A página aberta mostra a situação geral. Na versão contratada, a sua equipe é avisada antes de o problema chegar ao caixa.</p></div>
    <ul class="checks">
      <li>Alertas por e-mail e Telegram quando a SEFAZ da sua UF cair ou voltar</li>
      <li>Controle de validade dos certificados A1 das suas empresas, com aviso antes de vencer</li>
      <li>Histórico de incidentes e de disponibilidade por estado e por serviço</li>
      <li>Usuários da sua equipe com acesso próprio ao painel</li>
      <li>Acesso pelo portal da Axia, junto com os seus outros sistemas</li>
    </ul>
  </div>
</section>
<section class="section" style="background:var(--alt)">
  <div class="wrap split">
    <div class="faq-l"><span class="eyebrow">PERGUNTAS FREQUENTES</span><h2 class="h2">Dúvidas sobre o status da SEFAZ</h2></div>
    <div class="faq-r">%s</div>
  </div>
</section>
''' % (SEFAZ_STATUS, SEFAZ_STATUS, faq_html(faq_sefaz)) + cta_block(
    'Quer ser avisado quando a SEFAZ cair?', 'Conte quantas empresas e certificados você tem. Respondemos pelo WhatsApp em horário comercial.', msg_sefaz)
ld = {"@context": "https://schema.org", "@graph": [
    {"@type": "WebPage", "name": "Status SEFAZ: NF-e e CT-e por estado", "url": SITE + "/status-sefaz/", "publisher": PROVIDER},
    breadcrumb_ld(items), faq_ld(faq_sefaz)]}
pages.append(render('/status-sefaz/', 'Status SEFAZ agora: NF-e e CT-e por estado | Axia',
                    'Situação da SEFAZ em tempo real: autorização de NF-e e CT-e em cada estado, atualizada a cada minuto. Monitor SEFAZ da Axia.',
                    body, ld, nav_on='/status-sefaz/'))

# ---------- Jornal ----------
items = [('Jornal', '/jornal/')]
pages.append(render('/jornal/', 'Axia Tech News: o jornal de tecnologia da Axia', jornal.DESC,
                    jornal.pagina_html(crumbs(items)),
                    {"@context": "https://schema.org", "@graph": [
                        {"@type": "CollectionPage", "name": "Axia Tech News", "url": SITE + "/jornal/", "publisher": PROVIDER},
                        breadcrumb_ld(items)]}, nav_on='/jornal/'))

# ---------- Privacidade e 404 (conteúdo em arquivos separados) ----------
pol = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'conteudo_privacidade.html'), encoding='utf-8').read()
pages.append(render('/privacidade.html', 'Política de privacidade e LGPD | Axia',
                    'Como a Axia Suporte PME trata dados pessoais e cookies, conforme a LGPD.',
                    '<div class="doc-page">' + pol + '</div>'))
nf = '''<div class="doc-page"><div class="wrap">
  <span class="updated">ERRO 404</span>
  <h1>Página não encontrada</h1>
  <p>O endereço pode ter mudado. Volte para a página inicial ou fale com a gente direto.</p>
  <p style="display:flex;flex-wrap:wrap;gap:12px;margin-top:24px">
    <a href="/" class="pill-btn btn-primary" style="height:50px;padding:0 24px">Ir para o início</a>
    <a href="https://wa.me/%s" class="pill-btn btn-ghost" style="height:50px;padding:0 22px">WhatsApp (11) 93088-5099</a>
  </p>
</div></div>''' % WA
render('/404.html', 'Página não encontrada | Axia', 'Página não encontrada.', nf, noindex=True)

# ---------- Idiomas, busca e sitemap ----------
idiomas.gerar(pages, SITE, TODAY)

# ---------- Endereços do site antigo (Wix) ----------
# O GitHub Pages não faz redirecionamento 301; a troca imediata (refresh 0) com canônico é a forma que o Google aceita.
# Ficam fora do sitemap, da busca e dos idiomas.
ANTIGOS = {'paginainicial': '/', 'sobre': '/#sobre', 'servicos': '/#software', 'contato': '/#contato', 'portfolio': '/cases/',
           'my-portfolio': '/cases/', 'portfolio-collections/my-portfolio/project-title-1': '/cases/', 'projetos': '/cases/', 'clientes': '/cases/'}
for antigo, novo in ANTIGOS.items():
    pasta = os.path.join(ROOT, antigo)
    os.makedirs(pasta, exist_ok=True)
    with open(os.path.join(pasta, 'index.html'), 'w', encoding='utf-8') as f:
        f.write('<!DOCTYPE html>\n<html lang="pt-BR"><head><meta charset="utf-8"><title>Axia Suporte PME</title>\n'
                '<meta http-equiv="refresh" content="0; url=%s"><link rel="canonical" href="%s">\n'
                '<meta name="viewport" content="width=device-width, initial-scale=1"></head>\n'
                '<body><p>Esta página mudou. <a href="%s">Continuar no site da Axia</a></p></body></html>\n' % (novo, SITE + novo.split('#')[0], novo))
