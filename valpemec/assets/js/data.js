/* Dados de demonstração do protótipo Valpemec.
   Em produção estes dados vêm do painel e da integração com o ERP das lojas. */
window.VP_PADRAO = {
  config: {
    whatsappSJC: '551238767474',
    whatsappJAC: '551220180201',
    heroTitulo: 'Peça que\nnós temos.',
    heroImg: 'assets/img/banner-pecas.jpg',
    heroTexto: 'Digite a placa e veja as peças que servem no seu carro. Compre online e retire na Valpemec São José dos Campos ou na Valpemec Jacareí.',
    faixaTopo: 'Valpemec São José dos Campos (12) 3876-7474 · Valpemec Jacareí (12) 2018-0201',
    quemSomos: 'A Valpemec Autopeças atende motoristas, oficinas e frotas do Vale do Paraíba com duas lojas: a Valpemec São José dos Campos e a Valpemec Jacareí. A Valpemec faz parte do Grupo Pemec.\n\n[HISTÓRIA DA EMPRESA: ano de fundação, fundadores, como a empresa cresceu.]\n\n[MISSÃO E DIFERENCIAIS: atendimento técnico no balcão, estoque, marcas parceiras, entrega rápida.]\n\nEste texto é editável pelo painel administrativo.',
    destaques: ['p01', 'p05', 'p09', 'p13'],
    banners: [
      { id: 'mercado-livre', tipo: 'marketplace', tema: 'ml', plataforma: 'Mercado Livre', ativo: true, tag: 'Loja oficial', titulo: 'Valpemec agora no ', destaque: 'Mercado Livre', texto: 'Compre nossas peças de onde estiver, com a segurança do Mercado Livre e a procedência de quem está no balcão desde sempre.', selos: ['Compra Garantida', 'Envio para todo o Brasil', 'Pagamento seguro'], botao: 'Visitar loja oficial', link: 'https://www.mercadolivre.com.br/loja/valpemec', flutua1: 'Envio para todo o Brasil', flutua2: 'Compra Garantida', vitrine: [ { icone: 'freios', nome: 'Freios' }, { icone: 'suspensao', nome: 'Suspensão' }, { icone: 'filtros', nome: 'Filtros' }, { icone: 'lubrificantes', nome: 'Lubrificantes' }, { icone: 'motor', nome: 'Motor' }, { icone: 'eletrica', nome: 'Elétrica' } ] },
      { id: 'shopee', tipo: 'marketplace', tema: 'shopee', plataforma: 'Shopee', ativo: true, tag: 'Loja oficial', titulo: 'Valpemec também na ', destaque: 'Shopee', texto: 'Nossas peças com a praticidade da Shopee: compre pelo app, acompanhe a entrega e receba em casa, com a procedência Valpemec.', selos: ['Garantia Shopee', 'Envio para todo o Brasil', 'Compre pelo app'], botao: 'Visitar loja na Shopee', link: 'https://shopee.com.br/valpemec', flutua1: 'Receba em casa', flutua2: 'Garantia Shopee', vitrine: [ { icone: 'eletrica', nome: 'Elétrica' }, { icone: 'filtros', nome: 'Filtros' }, { icone: 'lubrificantes', nome: 'Lubrificantes' }, { icone: 'freios', nome: 'Freios' }, { icone: 'motor', nome: 'Motor' }, { icone: 'suspensao', nome: 'Suspensão' } ] },
      { id: 'horario-jacarei', tipo: 'aviso', ativo: true, tag: 'Valpemec Jacareí', chamada: 'Atenção ao nosso', titulo: 'Novo horário!', quando: 'A partir de 21/12', linhas: [ { dias: 'Segunda a sexta', horas: '07:30 às 19:00' }, { dias: 'Sábado e domingo', horas: 'Fechado', fechado: true } ], botao: 'Como chegar', link: 'lojas/' },
      { id: 'lampadas', ativo: true, tag: 'Iluminação', titulo: 'Lâmpadas\nespeciais', texto: 'Mais luz e mais estilo para o seu carro: lâmpadas super brancas, LED e de reposição para farol, milha e lanterna. Confira a compatibilidade pela placa.', botao: 'Ver lâmpadas', link: 'pecas/?q=l%C3%A2mpada', img: 'assets/img/banner-lampadas.jpg', pos: '70% 50%' },
      { id: 'carburador', ativo: true, tag: 'Clássicos', titulo: 'Carburador\né com a gente', texto: 'Carburadores, kits de reparo, boias, agulhas e juntas para motores clássicos, do Opala 6 cilindros aos carros de coleção.', botao: 'Falar com o balcão', link: 'whatsapp:Olá! Procuro peças de carburador.', img: 'assets/img/banner-carburador.jpg', pos: '70% 50%' }
    ]
  },
  lojas: [
    { id: 'sjc', nome: 'Valpemec São José dos Campos', marca: 'valpemec', endereco: 'R. Paraibuna, 678 · Jardim São Dimas', cep: '12245-021', cidade: 'São José dos Campos - SP', telefone: '(12) 3876-7474', whatsapp: '551238767474', email: 'contato@valpemec.com.br', horario: '[HORÁRIO DE ATENDIMENTO]', mapa: 'R. Paraibuna, 678, São José dos Campos, SP' },
    { id: 'jac', nome: 'Valpemec Jacareí', marca: 'valpemec', endereco: 'Av. Siqueira Campos, 774 · Jardim Esper', cep: '12307-000', cidade: 'Jacareí - SP', telefone: '(12) 2018-0201', whatsapp: '551220180201', destaque: 'Única loja de autopeças de Jacareí com 2 eletropostos para carro elétrico', email: 'contato@pemecautopecas.com.br', horario: 'A partir de 21/12: segunda a sexta, 07:30 às 19:00 · Sábado e domingo: fechado', mapa: 'Av. Siqueira Campos, 774, Jacareí, SP' }
  ],
  categorias: [
    { id: 'freios', nome: 'Freios' },
    { id: 'suspensao', nome: 'Suspensão' },
    { id: 'motor', nome: 'Motor' },
    { id: 'eletrica', nome: 'Elétrica' },
    { id: 'filtros', nome: 'Filtros' },
    { id: 'lubrificantes', nome: 'Lubrificantes' }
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
    { id: 'p09', nome: 'Kit de embreagem', cat: 'motor', marca: 'Marca parceira', codigo: 'DEMO-0301', preco: null, ativo: true, comp: ['v1', 'v4'] },
    { id: 'p10', nome: 'Kit correia dentada com tensor', cat: 'motor', marca: 'Marca parceira', codigo: 'DEMO-0302', preco: null, ativo: true, comp: ['v2', 'v3', 'v6'] },
    { id: 'p11', nome: 'Bomba d\'água', cat: 'motor', marca: 'Marca parceira', codigo: 'DEMO-0303', preco: null, ativo: true, comp: ['v1', 'v5'] },
    { id: 'p12', nome: 'Jogo de velas de ignição', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0401', preco: null, ativo: true, comp: ['v1', 'v2', 'v3', 'v4'] },
    { id: 'p13', nome: 'Bateria 60 Ah', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0402', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p14', nome: 'Lâmpada H4 do farol', cat: 'eletrica', marca: 'Marca parceira', codigo: 'DEMO-0403', preco: null, ativo: true, comp: ['v1', 'v5', 'v6'] },
    { id: 'p15', nome: 'Filtro de óleo', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0501', preco: null, ativo: true, comp: ['v1', 'v2', 'v4'] },
    { id: 'p16', nome: 'Filtro de ar do motor', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0502', preco: null, ativo: true, comp: ['v3', 'v4', 'v6'] },
    { id: 'p17', nome: 'Filtro de cabine (ar-condicionado)', cat: 'filtros', marca: 'Marca parceira', codigo: 'DEMO-0503', preco: null, ativo: true, comp: ['v2', 'v3'] },
    { id: 'p18', nome: 'Óleo de motor 5W30 sintético, 1 litro', cat: 'lubrificantes', marca: 'Marca parceira', codigo: 'DEMO-0601', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p19', nome: 'Aditivo para radiador, 1 litro', cat: 'lubrificantes', marca: 'Marca parceira', codigo: 'DEMO-0602', preco: null, ativo: true, comp: ['todos'] },
    { id: 'p20', nome: 'Graxa multiuso, 500 g', cat: 'lubrificantes', marca: 'Marca parceira', codigo: 'DEMO-0603', preco: null, ativo: true, comp: ['todos'] }
  ]
};

window.VP_ICONES = {
  freios: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/></svg>',
  suspensao: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M8 3h8M8 21h8M9 3l6 3-6 3 6 3-6 3 6 3-6 3"/></svg>',
  motor: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><rect x="4" y="8" width="14" height="10" rx="2"/><path d="M18 11h3v4h-3M8 8V5h6v3M2 12h2"/></svg>',
  eletrica: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M13 2 5 14h6l-1 8 8-12h-6z"/></svg>',
  filtros: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M4 4h16l-6 8v7l-4 2v-9z"/></svg>',
  lubrificantes: '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="1.4" aria-hidden="true"><path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/></svg>'
};
