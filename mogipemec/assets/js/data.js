/* Dados de demonstração do protótipo Mogipemec.
   Em produção estes dados vêm do painel e da integração com o ERP das lojas. */
window.VP_PREFIXO = 'mg_';
window.VP_PADRAO = {
  config: {
    nome: 'Mogipemec',
    marca: 'Mogipemec Autopeças',
    logo: 'mogipemec-logo.png',
    rotuloLojas: 'Loja',
    rotuloLojasRodape: 'Nossa loja',
    fotosLoja: [
      { img: 'https://static.wixstatic.com/media/02ceac_9e6bb85929da402a9093a52f0d01b459~mv2.jpg/v1/fill/w_1600,h_900,al_c,q_85/foto.jpg', legenda: 'Fachada da Mogipemec na Av. Francisco Ferreira Lopes' },
      { img: 'https://static.wixstatic.com/media/02ceac_ba2f409d676e4f5e93a7e9627efdc54f~mv2.jpg/v1/fill/w_1600,h_900,al_c,q_85/foto.jpg', legenda: 'Balcão de atendimento' },
      { img: 'https://static.wixstatic.com/media/02ceac_f43c891ba1484e249eb325c16d687956~mv2.jpg/v1/fill/w_1600,h_900,al_c,q_85/foto.jpg', legenda: 'Estacionamento exclusivo para clientes' }
    ],
    whatsappSJC: '551147956060',
    whatsappJAC: '551147956060',
    heroTitulo: 'Peça que\nnós temos.',
    heroImg: 'assets/img/banner-pecas.jpg',
    heroTexto: 'Digite a placa e veja as peças que servem no seu carro. Compre online e retire na Mogipemec, em Mogi das Cruzes, com estacionamento exclusivo.',
    faixaTopo: 'Mogipemec Mogi das Cruzes (11) 4795-6060 · Segunda a sexta, 8h às 18h · Sábado, 8h às 13h',
    quemSomos: 'A Mogipemec nasceu em Mogi das Cruzes em 1994 e cresceu com um compromisso simples: preço, qualidade e transparência.\n\nDepois de Mogi, o grupo levou o mesmo conceito para o Vale do Paraíba, com a Valpemec em São José dos Campos e em Jacareí. Hoje as lojas fazem parte do Grupo Pemec.\n\nSão mais de 20 mil itens em estoque, de marcas nacionais e internacionais aprovadas pelo mercado, e uma equipe preparada para orientar cada cliente sobre a peça certa. A loja tem estacionamento exclusivo e aceita Visa, Mastercard, Amex, Hipercard, Aura e Elo.\n\nMais do que autopeças, mais você!\n\nEste texto é editável pelo painel administrativo.',
    destaques: ['p01', 'p05', 'p09', 'p13'],
    banners: [
      { id: 'lampadas', ativo: true, tag: 'Iluminação', titulo: 'Lâmpadas\nespeciais', texto: 'Mais luz e mais estilo para o seu carro: lâmpadas super brancas, LED e de reposição para farol, milha e lanterna. Confira a compatibilidade pela placa.', botao: 'Ver lâmpadas', link: 'pecas/?q=l%C3%A2mpada', img: 'assets/img/banner-lampadas.jpg', pos: '70% 50%' },
      { id: 'carburador', ativo: true, tag: 'Clássicos', titulo: 'Carburador\né com a gente', texto: 'Carburadores, kits de reparo, boias, agulhas e juntas para motores clássicos, do Opala 6 cilindros aos carros de coleção.', botao: 'Falar com o balcão', link: 'whatsapp:Olá! Procuro peças de carburador.', img: 'assets/img/banner-carburador.jpg', pos: '70% 50%' }
    ]
  },
  lojas: [
    { id: 'mogi', nome: 'Mogipemec Mogi das Cruzes', marca: 'mogipemec', endereco: 'Av. Francisco Ferreira Lopes, 1459 · Vila Lavínia', cep: '08735-200', cidade: 'Mogi das Cruzes - SP', telefone: '(11) 4795-6060', whatsapp: '551147956060', email: 'contato@mogipemec.com.br', horario: 'Segunda a sexta, 8h às 18h · Sábado, 8h às 13h', mapa: 'Av. Francisco Ferreira Lopes, 1459, Mogi das Cruzes, SP' }
  ],
  categorias: [
    { id: 'motor', nome: 'Motor' },
    { id: 'lubrificantes', nome: 'Lubrificantes' },
    { id: 'direcao', nome: 'Direção' },
    { id: 'freios', nome: 'Freios' },
    { id: 'filtros', nome: 'Filtros' },
    { id: 'transmissao', nome: 'Transmissão' },
    { id: 'suspensao', nome: 'Suspensão' },
    { id: 'embreagem', nome: 'Kit de embreagem' },
    { id: 'arrefecimento', nome: 'Arrefecimento' },
    { id: 'eletrica', nome: 'Elétrica' }
  ],
  veiculos: [
    { id: 'v1', montadora: 'Volkswagen', modelo: 'Gol 1.0', anos: '2015–2022' },
    { id: 'v2', montadora: 'Fiat', modelo: 'Argo 1.3', anos: '2018–2024' },
    { id: 'v3', montadora: 'Chevrolet', modelo: 'Onix 1.0', anos: '2017–2024' },
    { id: 'v4', montadora: 'Hyundai', modelo: 'HB20 1.0', anos: '2016–2023' },
    { id: 'v5', montadora: 'Fiat', modelo: 'Strada 1.4', anos: '2015–2020' },
    { id: 'v6', montadora: 'Renault', modelo: 'Sandero 1.6', anos: '2016–2022' }
  ],
  produtos: [
    { id: 'p01', nome: 'Pastilha de freio dianteira', cat: 'freios', marca: 'Marca parceira', codigo: 'DEMO-0101', preco: null, ativo: true, comp: ['v1', 'v3'] },
    { id: 'p02', nome: 'Disco de freio dianteiro (par)', cat: 'freios', marca: 'Marca parceira', codigo: 'DEMO-0102', preco: null, ativo: true, comp: ['v1', 'v4'] },
    { id: 'p03', nome: 'Sapata de freio traseira', cat: 'freios', marca: 'Marca parceira', codigo: 'DEMO-0103', preco: null, ativo: true, comp: ['v2', 'v5'] },
    { id: 'p04', nome: 'Fluido de freio DOT 4, 500 ml', cat: 'freios', marca: 'Marca parceira', codigo: 'DEMO-0104', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p05', nome: 'Amortecedor dianteiro', cat: 'suspensao', marca: 'Marca parceira', codigo: 'DEMO-0201', preco: null, ativo: true, comp: ['v2', 'v3'] },
    { id: 'p06', nome: 'Kit batente e coifa do amortecedor', cat: 'suspensao', marca: 'Marca parceira', codigo: 'DEMO-0202', preco: null, ativo: true, comp: ['v1', 'v2', 'v4'] },
    { id: 'p07', nome: 'Bieleta da barra estabilizadora', cat: 'suspensao', marca: 'Marca parceira', codigo: 'DEMO-0203', preco: null, ativo: true, comp: ['v3', 'v6'] },
    { id: 'p08', nome: 'Bandeja dianteira', cat: 'suspensao', marca: 'Marca parceira', codigo: 'DEMO-0204', preco: null, ativo: true, comp: ['v5', 'v6'] },
    { id: 'p09', nome: 'Kit de embreagem', cat: 'embreagem', marca: 'Marca parceira', codigo: 'DEMO-0301', preco: null, ativo: true, comp: ['v1', 'v4'] },
    { id: 'p10', nome: 'Kit correia dentada com tensor', cat: 'motor', marca: 'Marca parceira', codigo: 'DEMO-0302', preco: null, ativo: true, comp: ['v2', 'v3', 'v6'] },
    { id: 'p11', nome: 'Bomba d\'água', cat: 'motor', marca: 'Marca parceira', codigo: 'DEMO-0303', preco: null, ativo: true, comp: ['v1', 'v5'] },
    { id: 'p12', nome: 'Jogo de velas de ignição', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0401', preco: null, ativo: true, comp: ['v1', 'v2', 'v3', 'v4'] },
    { id: 'p13', nome: 'Bateria 60 Ah', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0402', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p14', nome: 'Lâmpada H4 do farol', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0403', preco: null, ativo: true, comp: ['v1', 'v5', 'v6'] },
    { id: 'p15', nome: 'Filtro de óleo', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0501', preco: null, ativo: true, comp: ['v1', 'v2', 'v4'] },
    { id: 'p16', nome: 'Filtro de ar do motor', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0502', preco: null, ativo: true, comp: ['v3', 'v4', 'v6'] },
    { id: 'p17', nome: 'Filtro de cabine (ar-condicionado)', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0503', preco: null, ativo: true, comp: ['v2', 'v3'] },
    { id: 'p18', nome: 'Óleo de motor 5W30 sintético, 1 litro', cat: 'lubrificantes', marca: 'Marca parceira', codigo: 'DEMO-0601', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p19', nome: 'Aditivo para radiador, 1 litro', cat: 'arrefecimento', marca: 'Marca parceira', codigo: 'DEMO-0602', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p20', nome: 'Graxa multiuso, 500 g', cat: 'lubrificantes', marca: 'Marca parceira', codigo: 'DEMO-0603', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p21', nome: 'Terminal de direção', cat: 'direcao', marca: 'Marca parceira', codigo: 'DEMO-0701', preco: null, ativo: true, comp: ['v1', 'v3', 'v4'] },
    { id: 'p22', nome: 'Caixa de direção hidráulica', cat: 'direcao', marca: 'Marca parceira', codigo: 'DEMO-0702', preco: null, ativo: true, comp: ['v5', 'v6'] },
    { id: 'p23', nome: 'Coxim do câmbio', cat: 'transmissao', marca: 'Marca parceira', codigo: 'DEMO-0801', preco: null, ativo: true, comp: ['v1', 'v2'] },
    { id: 'p24', nome: 'Óleo de câmbio 75W80, 1 litro', cat: 'transmissao', marca: 'Marca parceira', codigo: 'DEMO-0802', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p25', nome: 'Cabo de embreagem', cat: 'embreagem', marca: 'Marca parceira', codigo: 'DEMO-0901', preco: null, ativo: true, comp: ['v1', 'v5'] },
    { id: 'p26', nome: 'Radiador', cat: 'arrefecimento', marca: 'Marca parceira', codigo: 'DEMO-1001', preco: null, ativo: true, comp: ['v2', 'v3'] },
    { id: 'p27', nome: 'Válvula termostática', cat: 'arrefecimento', marca: 'Marca parceira', codigo: 'DEMO-1002', preco: null, ativo: true, comp: ['v1', 'v4', 'v6'] }
  ]
};

window.VP_ICONES = {
  direcao: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M3.5 10h6M14.5 10h6M12 14.5V21"/></svg>',
  transmissao: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/><circle cx="12" cy="12" r="7"/></svg>',
  embreagem: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/></svg>',
  arrefecimento: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M10 14V4a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/><path d="M12 10v6M17 6h3M17 10h3"/></svg>',
  freios: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/></svg>',
  suspensao: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M8 3h8M8 21h8M9 3l6 3-6 3 6 3-6 3 6 3-6 3"/></svg>',
  motor: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><rect x="4" y="8" width="14" height="10" rx="2"/><path d="M18 11h3v4h-3M8 8V5h6v3M2 12h2"/></svg>',
  eletrica: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M13 2 5 14h6l-1 8 8-12h-6z"/></svg>',
  filtros: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M4 4h16l-6 8v7l-4 2v-9z"/></svg>',
  lubrificantes: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/></svg>'
};
