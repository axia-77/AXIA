"""Conteúdo ampliado das páginas de serviço: seções que entram entre "O que fazemos" e "Como entregamos".

Cada página é uma lista de seções (tipo, dados). Os textos em português são a fonte; inglês e espanhol ficam em _gerador/i18n.
Preços: os mesmos do Perfil da Empresa no Google. Ao mudar aqui, mude lá também.
"""

PRECO_250 = 'a partir de R$ 250 por hora'
PRECO_350 = 'a partir de R$ 350 por hora'

EXTRA = {
    'suporte-de-ti': {
        'h2': 'O que o suporte de TI inclui',
        'secoes': [
            ('sinais', dict(
                olho='QUANDO FAZ SENTIDO', h2='Sinais de que a sua empresa precisa de suporte de TI',
                texto='Pequenas e médias empresas costumam crescer antes da TI. Se você reconhece dois ou três destes pontos, já vale uma conversa.',
                itens=['Ninguém sabe ao certo quantos computadores e licenças a empresa tem',
                       'Os mesmos problemas voltam toda semana, porque só o sintoma é resolvido',
                       'O backup existe, mas nunca foi testado',
                       'Quem entende de computador na equipe para o próprio trabalho para socorrer os colegas',
                       'Alguém saiu da empresa e as contas dele continuam ativas',
                       'Internet, e-mail, impressora e câmeras dependem de fornecedores que não se falam'])),
            ('passos', dict(
                olho='COMO COMEÇA', h2='Do primeiro contato ao suporte no dia a dia',
                itens=[('Conversa inicial', 'Você conta quantas pessoas e máquinas tem e o que mais atrapalha hoje.'),
                       ('Levantamento', 'Listamos computadores, licenças, contas, rede e backup, e apontamos os riscos.'),
                       ('Proposta', 'Você recebe o que está incluído, a frequência das visitas e o valor mensal.'),
                       ('Suporte rodando', 'A equipe abre chamados pelo portal ou pelo WhatsApp e acompanha até a solução.')])),
            ('opcoes', dict(
                olho='COMO CONTRATAR', h2='Plano mensal ou atendimento avulso',
                itens=[dict(nome='Plano mensal', para='Para quem quer a TI cuidada o tempo todo, e não só quando quebra.', destaque='Valor conforme a sua estrutura',
                            nota='Depende do número de computadores, das unidades e da frequência de visitas.',
                            lista=[('Suporte remoto e presencial', ''), ('Portal de chamados e inventário', ''), ('Backup, Microsoft 365 e segurança', ''), ('Plano de melhorias', '')]),
                       dict(nome='Atendimento avulso', para='Para um problema pontual ou para conhecer o nosso trabalho.', destaque='Por hora técnica',
                            nota='O valor final depende do serviço e é combinado antes de começar.',
                            lista=[('Rede, Wi-Fi e impressora', PRECO_250), ('Remoção de vírus e malware', PRECO_250),
                                   ('Reparo e manutenção de computadores', PRECO_350), ('Consultoria de TI', PRECO_350)])])),
        ],
    },
    'redes-e-cabeamento': {
        'h2': 'O que fazemos na sua rede',
        'secoes': [
            ('trilha', dict(
                olho='COMO A REDE SE ORGANIZA', h2='Da operadora até a mesa de trabalho',
                texto='Quando a internet está lenta, o problema pode estar em qualquer um destes pontos. Por isso olhamos o caminho inteiro.',
                itens=[('Internet', 'O link que chega da operadora.'),
                       ('Roteador e firewall', 'Distribuem o acesso e protegem a rede.'),
                       ('Rack e switch', 'O centro da rede, onde todos os cabos se encontram.'),
                       ('Cabeamento', 'Pontos identificados em cada mesa e ambiente.'),
                       ('Equipamentos', 'Computadores, Wi-Fi, telefones e câmeras.')])),
            ('sinais', dict(
                olho='QUANDO VALE REVER', h2='Sinais de que a rede precisa de atenção',
                texto='Nem sempre é preciso trocar tudo. Muitas vezes basta reorganizar o rack, corrigir alguns pontos e reposicionar o Wi-Fi.',
                itens=['O plano de internet é rápido, mas os computadores continuam lentos',
                       'O Wi-Fi some em algumas salas ou cai quando a empresa está cheia',
                       'Ninguém sabe qual cabo do rack vai para qual mesa',
                       'Visitantes usam a mesma rede do caixa e do servidor',
                       'Há switches domésticos ligados uns nos outros para criar mais pontos',
                       'A empresa vai mudar de endereço, ampliar ou abrir uma unidade'])),
            ('tabela', dict(
                olho='QUAL CABO USAR', h2='Cat5e, Cat6, Cat6A ou fibra',
                texto='A escolha depende da distância e da velocidade que a empresa precisa hoje e nos próximos anos.',
                cab=['Tipo', 'Velocidade usual', 'Distância', 'Onde usamos'],
                linhas=[('Cat5e', '1 Gb/s', 'até 100 m', 'Redes já instaladas que ainda atendem bem'),
                        ('Cat6', '1 Gb/s, ou 10 Gb/s em trechos curtos', 'até 100 m (10 Gb/s até cerca de 55 m)', 'A maioria dos escritórios e lojas'),
                        ('Cat6A', '10 Gb/s', 'até 100 m', 'Servidores e redes com muito tráfego'),
                        ('Fibra óptica', '10 Gb/s ou mais', 'de centenas de metros a quilômetros', 'Entre prédios, andares e galpões')])),
            ('passos', dict(
                olho='COMO COMEÇA', h2='Da visita técnica à rede documentada',
                itens=[('Visita técnica', 'Medimos o ambiente, contamos os pontos e vemos o que pode ser aproveitado.'),
                       ('Projeto e proposta', 'Você recebe a lista de materiais, o prazo e o valor antes de decidir.'),
                       ('Instalação', 'Passamos os cabos, montamos o rack e configuramos o Wi-Fi, por etapas.'),
                       ('Certificação', 'Cada ponto é testado e identificado, e a documentação fica com você.')])),
            ('opcoes', dict(
                olho='QUANTO CUSTA', h2='Projeto fechado ou ajuste pontual',
                itens=[dict(nome='Projeto de rede', para='Rede nova, reforma, mudança ou ampliação.', destaque='Proposta depois da visita técnica',
                            nota='Depende do número de pontos, da distância e dos materiais.',
                            lista=[('Projeto e lista de materiais', ''), ('Cabeamento, rack e Wi-Fi', ''), ('Certificação e identificação dos pontos', ''), ('Documentação da rede', '')]),
                       dict(nome='Ajuste pontual', para='Um ponto que parou, um Wi-Fi fraco ou uma impressora fora da rede.', destaque='Por hora técnica',
                            nota='O valor final depende do serviço e é combinado antes de começar.',
                            lista=[('Rede, Wi-Fi e impressora', PRECO_250), ('Consultoria de TI', PRECO_350)])])),
        ],
    },
}


def _cab(d, texto=True):
    t = '<p class="lead">%s</p>' % d['texto'] if texto and d.get('texto') else ''
    return '<div class="sec-head"><span class="eyebrow">%s</span><h2 class="h2">%s</h2>%s</div>' % (d['olho'], d['h2'], t)


def _sinais(d):
    return '<div class="wrap two"><div style="display:flex;flex-direction:column;gap:16px"><span class="eyebrow">%s</span><h2 class="h2" style="font-size:38px">%s</h2><p class="lead">%s</p></div>\n<ul class="checks">%s</ul></div>' % (
        d['olho'], d['h2'], d['texto'], '\n'.join('<li>%s</li>' % i for i in d['itens']))


def _passos(d):
    return '<div class="wrap sv-col">%s\n<div class="steps-wrap"><div class="steps-line"></div><div class="steps">%s</div></div></div>' % (
        _cab(d), '\n'.join('<div class="step"><span class="n">%02d</span><h3>%s</h3><p>%s</p></div>' % (i, a, b) for i, (a, b) in enumerate(d['itens'], 1)))


def _trilha(d):
    return '<div class="wrap sv-col">%s\n<ol class="sv-trilha">%s</ol></div>' % (_cab(d), '\n'.join('<li><h3>%s</h3><p>%s</p></li>' % i for i in d['itens']))


def _tabela(d):
    linhas = '\n'.join('<tr><th scope="row">%s</th>%s</tr>' % (l[0], ''.join('<td data-c="%d">%s</td>' % (i, c) for i, c in enumerate(l[1:], 1))) for l in d['linhas'])
    return '<div class="wrap sv-col">%s\n<div class="sv-tab" tabindex="0" role="region" aria-label="%s"><table><thead><tr>%s</tr></thead><tbody>%s</tbody></table></div></div>' % (
        _cab(d), d['h2'], ''.join('<th scope="col">%s</th>' % c for c in d['cab']), linhas)


def _opcoes(d):
    def um(o):
        li = '\n'.join('<li><span>%s</span>%s</li>' % (a, '<b>%s</b>' % b if b else '') for a, b in o['lista'])
        return '<div class="sv-op"><h3>%s</h3><p>%s</p><strong>%s</strong><ul>%s</ul><p class="sv-nota">%s</p></div>' % (o['nome'], o['para'], o['destaque'], li, o['nota'])
    return '<div class="wrap sv-col">%s\n<div class="sv-ops">%s</div></div>' % (_cab(d), '\n'.join(um(o) for o in d['itens']))


TIPOS = {'sinais': _sinais, 'passos': _passos, 'trilha': _trilha, 'tabela': _tabela, 'opcoes': _opcoes}


def montar(slug):
    """Devolve (h2 de "O que fazemos", html das seções). A primeira usa fundo claro (--bg) e o fundo alterna."""
    x = EXTRA.get(slug)
    if not x:
        return None, ''
    out = []
    for i, (tipo, d) in enumerate(x['secoes']):
        out.append('<section class="section" style="background:var(--%s)">\n%s\n</section>' % ('bg' if i % 2 == 0 else 'alt', TIPOS[tipo](d)))
    return x['h2'], '\n'.join(out)
