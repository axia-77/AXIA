/* BARRACUDA · faixas de referência por espécie ou grupo: pH, KH (dKH) e temperatura (°C).
   São faixas usuais de aquarismo para animais de cativeiro. O usuário pode somar as dele na tela. */
(function (raiz) {
  var D = [
    // Perfis prontos (tabela de referência do projeto)
    ['p-amaz', 'Perfil: doce ácido (amazônico, discos)', 'Perfis', 6.0, 6.8, 1, 4, 24, 29],
    ['p-plant', 'Perfil: plantado', 'Perfis', 6.0, 6.8, 2, 5, 22, 27],
    ['p-neutro', 'Perfil: doce neutro (comunitário)', 'Perfis', 6.8, 7.2, 3, 5, 23, 27],
    ['p-alc', 'Perfil: doce alcalino (africanos, poecilídeos)', 'Perfis', 7.5, 8.6, 6, 12, 23, 28],
    ['neon', 'Neon (Paracheirodon innesi)', 'Tetras', 5.5, 7.0, 1, 4, 21, 26],
    ['cardinal', 'Cardinal (Paracheirodon axelrodi)', 'Tetras', 5.0, 6.8, 1, 4, 24, 29],
    ['rodostomo', 'Rodóstomo', 'Tetras', 5.5, 7.0, 1, 4, 23, 27],
    ['tpreto', 'Tetra-preto', 'Tetras', 6.0, 7.5, 2, 8, 22, 27],
    ['matogrosso', 'Mato-grosso', 'Tetras', 6.0, 7.5, 2, 8, 22, 27],
    ['disco', 'Acará-disco', 'Ciclídeos americanos', 6.0, 7.0, 1, 4, 27, 30],
    ['bandeira', 'Acará-bandeira', 'Ciclídeos americanos', 6.0, 7.5, 1, 8, 24, 30],
    ['ramirezi', 'Ramirezi', 'Ciclídeos americanos', 5.5, 7.0, 1, 4, 26, 30],
    ['apisto', 'Apistogramma', 'Ciclídeos americanos', 6.0, 7.2, 1, 6, 24, 29],
    ['oscar', 'Oscar (apaiari)', 'Ciclídeos americanos', 6.0, 7.5, 3, 10, 23, 28],
    ['malawi', 'Ciclídeos do Malawi (mbuna, aulonocara)', 'Ciclídeos africanos', 7.6, 8.6, 6, 14, 24, 28],
    ['tanganica', 'Ciclídeos do Tanganica', 'Ciclídeos africanos', 8.0, 9.0, 10, 18, 24, 27],
    ['coridora', 'Coridora', 'Fundo e algueiros', 6.0, 7.6, 2, 10, 21, 26],
    ['ancistrus', 'Cascudo ancistrus', 'Fundo e algueiros', 6.0, 7.5, 2, 10, 22, 27],
    ['oto', 'Otocinclus (limpa-vidro)', 'Fundo e algueiros', 6.0, 7.5, 2, 8, 21, 26],
    ['betta', 'Betta', 'Labirintídeos', 6.0, 7.5, 2, 8, 24, 29],
    ['colisa', 'Colisa e tricogaster', 'Labirintídeos', 6.0, 7.5, 2, 8, 23, 28],
    ['sumatra', 'Barbo sumatra', 'Ciprinídeos', 6.0, 7.5, 2, 8, 22, 27],
    ['rasbora', 'Rasbora arlequim', 'Ciprinídeos', 5.5, 7.0, 1, 5, 22, 27],
    ['paulistinha', 'Paulistinha (Danio rerio)', 'Ciprinídeos', 6.5, 7.6, 3, 10, 18, 25],
    ['kinguio', 'Kinguio', 'Ciprinídeos', 7.0, 8.0, 4, 12, 16, 23],
    ['carpa', 'Carpa koi', 'Ciprinídeos', 7.0, 8.5, 5, 12, 15, 25],
    ['guppy', 'Guppy (lebiste)', 'Poecilídeos', 7.0, 8.4, 5, 12, 22, 28],
    ['molly', 'Molinésia', 'Poecilídeos', 7.5, 8.5, 8, 15, 24, 28],
    ['platy', 'Platy', 'Poecilídeos', 7.0, 8.2, 5, 12, 20, 26],
    ['espada', 'Espada', 'Poecilídeos', 7.0, 8.3, 5, 12, 21, 27],
    ['neocaridina', 'Camarão Neocaridina (red cherry)', 'Invertebrados', 6.5, 7.8, 2, 8, 20, 26],
    ['caridina', 'Camarão Caridina (crystal, bee)', 'Invertebrados', 5.5, 6.8, 0, 2, 20, 24],
    ['amano', 'Camarão Amano', 'Invertebrados', 6.5, 7.8, 2, 10, 20, 27],
    ['neritina', 'Caramujo neritina', 'Invertebrados', 7.0, 8.4, 5, 12, 22, 27],
    ['ampularia', 'Ampulária', 'Invertebrados', 7.0, 8.0, 4, 12, 22, 28]
  ], S = [
    ['p-fish', 'Perfil: só peixes (fish-only)', 'Perfis', 8.0, 8.4, 7, 11, 24, 27],
    ['p-reef', 'Perfil: recife misto', 'Perfis', 8.1, 8.4, 7, 11, 24, 27],
    ['palhaco', 'Peixe-palhaço', 'Peixes', 8.0, 8.4, 7, 11, 24, 28],
    ['patela', 'Cirurgião-patela', 'Peixes', 8.1, 8.4, 7, 11, 24, 27],
    ['ytang', 'Yellow tang', 'Peixes', 8.1, 8.4, 7, 11, 24, 27],
    ['donzela', 'Donzelas', 'Peixes', 8.0, 8.4, 7, 11, 23, 28],
    ['gramma', 'Gramma loreto', 'Peixes', 8.1, 8.4, 7, 11, 23, 27],
    ['mandarim', 'Mandarim', 'Peixes', 8.1, 8.4, 7, 11, 24, 27],
    ['banggai', 'Cardinal de Banggai', 'Peixes', 8.0, 8.4, 7, 11, 24, 27],
    ['anjo', 'Peixes-anjo', 'Peixes', 8.1, 8.4, 7, 11, 23, 27],
    ['cavalo', 'Cavalo-marinho', 'Peixes', 8.0, 8.4, 7, 11, 22, 25],
    ['moles', 'Corais moles e zoanthus', 'Corais', 8.0, 8.4, 7, 11, 24, 27],
    ['lps', 'Corais LPS', 'Corais', 8.1, 8.4, 8, 11, 24, 27],
    ['sps', 'Corais SPS (acropora, montipora)', 'Corais', 8.1, 8.4, 7, 9, 24, 26],
    ['anemona', 'Anêmona bubble-tip', 'Invertebrados', 8.1, 8.4, 8, 11, 24, 27],
    ['tridacna', 'Tridacna', 'Invertebrados', 8.1, 8.4, 8, 11, 24, 27],
    ['limpador', 'Camarão-limpador', 'Invertebrados', 8.1, 8.4, 7, 11, 23, 27],
    ['ermitao', 'Ermitões e caramujos', 'Invertebrados', 8.0, 8.4, 7, 11, 23, 27],
    ['ourico', 'Ouriços e estrelas', 'Invertebrados', 8.1, 8.4, 7, 11, 23, 27]
  ];
  function m(tipo) { return function (x) { return { id: x[0], nome: x[1], grupo: x[2], tipo: tipo, ph: [x[3], x[4]], kh: [x[5], x[6]], t: [x[7], x[8]] }; }; }
  var L = D.map(m('doce')).concat(S.map(m('salgado')));
  if (typeof module === 'object' && module.exports) module.exports = L; else raiz.ESPECIES = L;
})(typeof self !== 'undefined' ? self : this);
