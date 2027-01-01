/* BARRACUDA · motor de cálculo (sem tela, sem rede). Roda no navegador (window.Motor) e no Node (testes).
   Doce:    CO2 (mg/L) = 3 x KH x 10^(7 - pH), a mesma relação da tabela pH x KH x CO2.
   Salgado: sistema de carbonatos da água do mar (Lueker 2000, Dickson 1990, Weiss 1974, Millero 1995). */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.Motor = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MEQ = 0.35692;            // meq/L em 1 dKH (17,848 mg/L de CaCO3)
  var PRODUTOS = {              // mg/L para subir 1 dKH = massa por equivalente x MEQ
    bicarbonato: { nome: 'Bicarbonato de sódio (NaHCO₃)', mgL: 84.007 * MEQ },
    carbonato:   { nome: 'Carbonato de sódio, barrilha (Na₂CO₃)', mgL: 52.994 * MEQ },
    potassio:    { nome: 'Bicarbonato de potássio (KHCO₃)', mgL: 100.115 * MEQ },
    kalk:        { nome: 'Kalkwasser, hidróxido de cálcio (Ca(OH)₂)', mgL: 37.046 * MEQ }
  };
  var KALK_MEQ_L = 40;          // meq/L de uma kalkwasser saturada, aprox.
  var CO2_PERIGO = 25, CO2_MIN = 2, CO2_INJ = 20, AR_EXTERNO = 420, NBS = 0.13;
  var TPA_MAX = 0.25;           // troca máxima por etapa

  function lim(x, a, b) { return Math.min(Math.max(x, a), b); }
  function log10(x) { return Math.log(x) / Math.LN10; }
  function f(x, d) {            // número em português
    if (x === null || x === undefined || !isFinite(x)) return '–';
    return x.toLocaleString('pt-BR', { minimumFractionDigits: d === undefined ? 1 : d, maximumFractionDigits: d === undefined ? 1 : d });
  }
  function massa(g) { return g >= 1000 ? f(g / 1000, 2) + ' kg' : g >= 10 ? f(g, 1) + ' g' : f(g, 2) + ' g'; }
  function litros(l) { return f(l, l < 10 ? 1 : 0) + ' L'; }

  /* ---------- Água doce ---------- */
  function co2Doce(kh, ph) { return 3 * kh * Math.pow(10, 7 - ph); }
  function phDoce(kh, co2) { return 7 - log10(co2 / (3 * kh)); }
  function khDoce(ph, co2) { return co2 / 3 * Math.pow(10, ph - 7); }

  /* ---------- Água salgada ---------- */
  function constantes(tC, S) {
    var T = tC + 273.15, lt = Math.log(T), s5 = Math.sqrt(S);
    return {
      K0: Math.exp(93.4517 * 100 / T - 60.2409 + 23.3585 * Math.log(T / 100) + S * (0.023517 - 0.023656 * T / 100 + 0.0047036 * T * T / 1e4)),
      K1: Math.pow(10, -(3633.86 / T - 61.2172 + 9.6777 * lt - 0.011555 * S + 0.0001152 * S * S)),
      K2: Math.pow(10, -(471.78 / T + 25.929 - 3.16967 * lt - 0.01781 * S + 0.0001122 * S * S)),
      KB: Math.exp((-8966.9 - 2890.53 * s5 - 77.942 * S + 1.728 * S * s5 - 0.0996 * S * S) / T + 148.0248 + 137.1942 * s5 + 1.62142 * S
          - (24.4344 + 25.085 * s5 + 0.2474 * S) * lt + 0.053105 * s5 * T),
      KW: Math.exp(148.9652 - 13847.26 / T - 23.6521 * lt + (118.67 / T - 5.977 + 1.0495 * lt) * s5 - 0.01615 * S),
      BT: 0.000416 * S / 35
    };
  }
  function densidade(S) { return 1 + 0.00066 + S * 0.00066; }  // kg/L, aprox. (35 ppt = 1,024)
  // CO2 do ar (ppm) que explicaria o pH medido, dado o KH
  function pco2Mar(kh, ph, tC, S) {
    var k = constantes(tC, S), h = Math.pow(10, -(ph - NBS)), TA = kh * MEQ / 1000 / densidade(S);
    var CA = TA - k.BT * k.KB / (k.KB + h) - k.KW / h + h;
    if (CA <= 0) return 0;
    return CA / (k.K1 / h + 2 * k.K1 * k.K2 / (h * h)) / k.K0 * 1e6;
  }
  function phMar(kh, ppm, tC, S) {
    var a = 6, b = 10, m;
    for (var i = 0; i < 60; i++) { m = (a + b) / 2; if (pco2Mar(kh, m, tC, S) > ppm) a = m; else b = m; }
    return m;
  }

  /* ---------- Amônia tóxica (Emerson 1975; no mar fica um pouco acima do real, a favor da segurança) ---------- */
  function fracaoNH3(ph, tC) { return 1 / (1 + Math.pow(10, 0.09018 + 2729.92 / (tC + 273.15) - ph)); }

  function volumeAquario(c, l, a, folga, decor, sump) {
    return Math.max(0, c * l * (a - (folga || 0)) / 1000 * (1 - (decor || 0) / 100) + (sump || 0));
  }
  function dose(produto, vol, dKH) { return PRODUTOS[produto].mgL * vol * dKH / 1000; } // gramas
  function kalkLitros(vol, dKH) { return vol * dKH * MEQ / KALK_MEQ_L; }

  /* ---------- Divide a correção em etapas diárias seguras ---------- */
  function etapas(o) {
    var kh0 = Math.max(o.kh, 0), k1 = o.khAlvo, geo = kh0 >= 0.5 && k1 > 0, N, i, L, ok;
    function khEm(i, n) { return i === n ? k1 : geo ? kh0 * Math.pow(k1 / kh0, i / n) : kh0 + (k1 - kh0) * i / n; }
    for (N = 1; N <= 120; N++) {
      ok = Math.abs(o.phFim - o.ph) / N <= o.limPh + 1e-9 && (!geo || Math.abs(log10(k1 / kh0)) / N <= o.limPh + 1e-9);
      L = [];
      for (i = 1; i <= N && ok; i++) {
        var a = khEm(i - 1, N), b = khEm(i, N), l = { dia: i, kh: b, ph: o.ph + (o.phFim - o.ph) * i / N, gramas: 0, litros: 0, kalkL: 0 };
        if (Math.abs(b - a) > o.limKh + 1e-9) ok = false;
        if (b > a + 1e-9) { l.gramas = dose(o.produto, o.vol, b - a); l.kalkL = kalkLitros(o.vol, b - a); }
        if (b < a - 1e-9 && o.khRep !== null) {
          var fr = (a - b) / (a - o.khRep);
          if (fr > TPA_MAX + 1e-9) ok = false;
          l.litros = fr * o.vol; l.pct = fr * 100;
        }
        L.push(l);
      }
      if (ok) return L;
    }
    return L;
  }

  function base(e) {
    return { entrada: e, nivel: 'ok', titulo: '', resumo: '', alertas: [], passos: [], calculos: [], plano: [], doses: [] };
  }
  function aguaNova(r, khRep, khAlvo, produto) {
    if (khAlvo - khRep > (r.entrada.tipo === 'salgado' ? 1 : 0.5)) {
      r.passos.push({ t: 'Prepare a água das TPAs', d: 'A água de reposição tem KH ' + f(khRep) + '. Para entrar igual ao aquário, dissolva ' +
        massa(dose(produto, 100, khAlvo - khRep)) + ' de ' + PRODUTOS[produto].nome + ' a cada 100 L, antes de colocar no aquário.' });
    }
  }

  /* ---------- Plano para água doce ---------- */
  function planoDoce(e) {
    var r = base(e), kh = e.kh, ph = e.ph, pt = e.phAlvo, kMin = Math.max(e.khMin, 0.5), kMax = Math.max(e.khMax, kMin);
    if (!(e.ph > 0) || !(e.kh >= 0) || e.kh === null) throw new Error('pH e KH medidos são obrigatórios');
    var limPh = e.limPh || 0.2, limKh = e.limKh || 1;
    var co2 = co2Doce(kh, ph);
    var teto = e.injecao ? CO2_INJ : lim(co2, 5, CO2_INJ), piso = Math.min(CO2_MIN, Math.max(co2, 0.5));
    var kBaixo = khDoce(pt, piso), kAlto = khDoce(pt, teto), kt;

    if (e.khAlvo) kt = e.khAlvo;
    else {
      kt = lim(kh, kMin, kMax);
      if (kt < kBaixo) kt = Math.min(kBaixo, kMax);
      // Nunca sugere esvaziar a reserva alcalina só para baixar o pH: para em ~2 dKH e completa com taninos.
      var conforto = Math.min(2, (kMin + kMax) / 2), kPiso = kh >= conforto ? Math.max(conforto, kMin) : kMin;
      if (kt > kAlto) kt = Math.max(kAlto, kPiso);
      if (Math.abs(kt - kh) < 0.3) kt = kh;
      else kt = Math.round(kt * 10) / 10;
    }
    kt = Math.max(kt, 0.1);
    var co2Nec = co2Doce(kt, pt), co2Fim = lim(co2Nec, piso, teto), phPrev = phDoce(kt, co2Fim), falta = pt - phPrev;
    var sobeKh = kt > kh + 0.05, desceKh = kt < kh - 0.05;

    r.khAlvo = kt; r.co2 = co2; r.co2Fim = co2Fim; r.phPrevisto = phPrev;
    r.calculos.push({ n: 'CO₂ atual', f: 'CO₂ = 3 × KH × 10^(7 − pH)', c: '3 × ' + f(kh) + ' × 10^(7 − ' + f(ph, 2) + ')', v: f(co2) + ' mg/L' });
    if (kh > 0) r.calculos.push({ n: 'pH se só o KH mudasse', f: 'pH = pH medido + log₁₀(KH alvo ÷ KH medido)', c: f(ph, 2) + ' + log₁₀(' + f(kt) + ' ÷ ' + f(kh) + ')', v: f(ph + log10(kt / kh), 2) });
    r.calculos.push({ n: 'CO₂ necessário no alvo', f: 'CO₂ = 3 × KH alvo × 10^(7 − pH alvo)', c: '3 × ' + f(kt) + ' × 10^(7 − ' + f(pt, 2) + ')', v: f(co2Nec) + ' mg/L' });
    r.calculos.push({ n: 'pH previsto', f: 'pH = 7 − log₁₀(CO₂ ÷ (3 × KH))', c: '7 − log₁₀(' + f(co2Fim) + ' ÷ (3 × ' + f(kt) + '))', v: f(phPrev, 2) });

    // Segurança
    if (co2 > CO2_PERIGO) r.alertas.push({ n: 'critico', t: 'CO₂ calculado em ' + f(co2, 0) + ' mg/L, acima de 25 mg/L', d: 'Pode sufocar os peixes. Aumente a aeração agora e, se houver injeção de CO₂, reduza ou desligue. Se a água tem troncos, folhas, turfa, substrato ativo ou fosfato, o valor real pode ser bem menor: observe se os peixes estão ofegantes na superfície.' });
    if (kh < 1) r.alertas.push({ n: kh < kMin - 0.05 ? 'critico' : 'aviso', t: 'KH muito baixo (' + f(kh) + ' dKH)', d: 'Quase não há reserva alcalina. O pH pode despencar de um dia para o outro. Meça todos os dias e não use acidificantes.' });
    if (pt < e.phMin - 0.001 || pt > e.phMax + 0.001) r.alertas.push({ n: 'aviso', t: 'pH alvo fora da faixa dos habitantes', d: 'A faixa deste aquário é de ' + f(e.phMin) + ' a ' + f(e.phMax) + '. Reveja o alvo antes de corrigir.' });
    if (e.khAlvo && (e.khAlvo < e.khMin - 0.05 || e.khAlvo > e.khMax + 0.05)) r.alertas.push({ n: 'aviso', t: 'KH alvo fora da faixa dos habitantes', d: 'A faixa de KH deste aquário é de ' + f(e.khMin) + ' a ' + f(e.khMax) + ' dKH.' });

    // Passos
    if (co2 > CO2_PERIGO) r.passos.push({ t: 'Areje já', d: 'Pedra porosa ou saída do filtro agitando a superfície. Isso expulsa CO₂ e sobe o pH sem nenhum produto.' });
    var khUsado = null;
    if (sobeKh) {
      r.passos.push({ t: 'Suba o KH de ' + f(kh) + ' para ' + f(kt) + ' dKH', d: 'Total de ' + massa(dose('bicarbonato', e.vol, kt - kh)) + ' de bicarbonato de sódio puro (grau alimentício ou de aquário), dividido nas etapas abaixo. Dissolva cada dose em um balde com água do aquário e adicione aos poucos, longe dos peixes.' });
      r.calculos.push({ n: 'Dose para subir o KH', f: 'g = 0,030 × litros × (KH alvo − KH medido)', c: '0,030 × ' + f(e.vol, 0) + ' × (' + f(kt) + ' − ' + f(kh) + ')', v: massa(dose('bicarbonato', e.vol, kt - kh)) });
      r.doses = ['bicarbonato', 'potassio'].map(function (p) { return { nome: PRODUTOS[p].nome, q: massa(dose(p, e.vol, kt - kh)), obs: p === 'potassio' ? 'Opção para plantados: também fornece potássio.' : 'Opção padrão. Use produto puro.' }; });
      if (kMin >= 4) r.passos.push({ t: 'Mantenha o KH', d: 'Aragonita, dolomita ou conchas moídas no filtro se dissolvem devagar quando o pH tende a cair e ajudam a segurar o KH.' });
    } else if (desceKh) {
      khUsado = e.khRep < kt - 0.2 ? e.khRep : 0;
      if (khUsado !== e.khRep) r.alertas.push({ n: 'aviso', t: 'Sua água de reposição não baixa o KH', d: 'Ela tem KH ' + f(e.khRep) + ' e o alvo é ' + f(kt) + '. O plano foi calculado com água de osmose reversa (RO) ou deionizada, KH 0.' });
      r.passos.push({ t: 'Reduza o KH de ' + f(kh) + ' para ' + f(kt) + ' dKH primeiro', d: 'Com KH alto, baixar o pH direto causa efeito rebote. Faça as TPAs abaixo com água de KH ' + (khUsado === 0 ? '0 (RO ou deionizada). Ela também dilui GH e minerais: confira o GH e remineralize se preciso.' : f(khUsado) + '.') });
      r.calculos.push({ n: 'Diluição total equivalente', f: '% = (KH medido − KH alvo) ÷ (KH medido − KH da água nova)', c: '(' + f(kh) + ' − ' + f(kt) + ') ÷ (' + f(kh) + ' − ' + f(khUsado) + ')', v: f((kh - kt) / (kh - khUsado) * 100, 0) + '% em uma troca só (o plano divide)' });
      if (e.khRep > kt + 0.2) r.passos.push({ t: 'Depois de chegar ao alvo', d: 'Para manter o KH ' + f(kt) + ' nas TPAs, misture ' + f(kt / e.khRep * 100, 0) + '% da sua água com ' + f(100 - kt / e.khRep * 100, 0) + '% de RO.' });
    }
    var phBase = kh > 0 ? ph + log10(kt / kh) : null;
    if (co2 <= CO2_PERIGO && co2Fim < co2 * 0.8 && kh > 0) {
      r.passos.push({ t: 'Aumente a aeração', d: 'O CO₂ precisa cair de ' + f(co2) + ' para perto de ' + f(co2Fim) + ' mg/L. ' + (e.injecao ? 'Reduza a injeção e agite mais a superfície.' : 'Agite mais a superfície com a saída do filtro ou uma pedra porosa.') });
      r.passos.push({ t: 'Confirme com o teste do copo', d: 'Areje um copo de água do aquário por 24 h e meça o pH. Se subir, o excesso era CO₂ e a aeração resolve. Se não subir, há ácidos orgânicos na água: faça TPA e limpe o filtro.' });
    }
    if (e.injecao && co2Fim > co2 * 1.2) r.passos.push({ t: 'Ajuste a injeção de CO₂', d: 'Suba devagar até cerca de ' + f(co2Fim, 0) + ' mg/L durante o fotoperíodo, sem passar de 25 mg/L. Desligue à noite e mantenha aeração.' });
    if (falta < -0.05 && kh < 1) r.passos.push({ t: 'Não acidifique agora', d: 'Com o KH tão baixo, primeiro recupere a reserva alcalina. Depois meça de novo e só então ajuste o pH.' });
    else if (falta < -0.05) r.passos.push({ t: 'Complete com acidificantes naturais', d: 'O KH leva o pH até cerca de ' + f(phPrev, 2) + '. Para chegar a ' + f(pt, 2) + ', use troncos tratados, folhas de amendoeira, turfa no filtro ou substrato ativo (aquasoil). Essa parte não tem dose exata: comece com pouco e acompanhe pelas medições.' });
    if (falta > 0.05) r.alertas.push({ n: 'aviso', t: 'O alvo ' + f(pt, 2) + ' pede mais KH do que a faixa permite', d: 'Com KH ' + f(kt) + ' e boa aeração, o pH deve parar perto de ' + f(phPrev, 2) + '. Prefira esse valor estável a forçar o número.' });
    if (!desceKh) aguaNova(r, e.khRep, kt, 'bicarbonato');

    r.produto = 'bicarbonato';
    // Com falta < 0 o plano vai até o alvo, com ajuda dos acidificantes; com falta > 0 vai até o previsto.
    var fim = falta > 0.05 ? phPrev : pt;
    fechar(r, e, { ph: ph, kh: kh, phFim: fim, khAlvo: kt, vol: e.vol, produto: 'bicarbonato', khRep: khUsado, limPh: limPh, limKh: limKh });
    return r;
  }

  /* ---------- Plano para água salgada ---------- */
  function planoMar(e) {
    var r = base(e), kh = e.kh, ph = e.ph, pt = e.phAlvo, S = e.sal || 35, T = e.temp || 25, kMin = e.khMin, kMax = e.khMax;
    var limPh = e.limPh || 0.2, limKh = e.limKh || 1;
    var kt = e.khAlvo ? e.khAlvo : kh < kMin ? Math.min(kMin + 1, kMax) : kh > kMax ? kMax : kh;
    if (!e.khAlvo && Math.abs(kt - kh) < 0.3) kt = kh;
    var agora = pco2Mar(kh, ph, T, S), nec = pco2Mar(kt, pt, T, S), phAr = phMar(kt, AR_EXTERNO, T, S), soKh = phMar(kt, Math.max(agora, 50), T, S);
    var sobeKh = kt > kh + 0.05, desceKh = kt < kh - 0.05, phSubir = pt > ph + 0.05;
    var phPrev = phSubir ? Math.min(pt, Math.max(phAr, soKh)) : pt;
    var produto = ph >= 8.3 ? 'bicarbonato' : 'carbonato';

    r.khAlvo = kt; r.co2 = agora; r.co2Fim = nec; r.phPrevisto = phPrev; r.phAr = phAr; r.produto = produto;
    r.calculos.push({ n: 'CO₂ do ar que explica o pH medido', f: 'Equilíbrio de carbonatos e boratos da água do mar', c: 'pH ' + f(ph, 2) + ', KH ' + f(kh) + ', ' + f(T) + ' °C, ' + f(S, 0) + ' ppt', v: f(agora, 0) + ' ppm' });
    r.calculos.push({ n: 'pH se só o KH mudasse', f: 'Mesmo equilíbrio, com o KH alvo', c: 'KH ' + f(kt) + ', CO₂ ' + f(agora, 0) + ' ppm', v: f(soKh, 2) });
    r.calculos.push({ n: 'CO₂ necessário para o alvo', f: 'Mesmo equilíbrio, com pH e KH alvo', c: 'pH ' + f(pt, 2) + ', KH ' + f(kt), v: f(nec, 0) + ' ppm' });
    r.calculos.push({ n: 'pH com ar externo', f: 'Mesmo equilíbrio, com 420 ppm', c: 'KH ' + f(kt) + ', CO₂ 420 ppm', v: f(phAr, 2) });

    if (ph < 7.7) r.alertas.push({ n: 'critico', t: 'pH ' + f(ph, 2) + ' é perigoso para corais e invertebrados', d: 'Ventile o cômodo e aumente a agitação da superfície agora. Confira também a calibração do medidor.' });
    if (ph > 8.5) r.alertas.push({ n: 'critico', t: 'pH acima de 8,5', d: 'Suspenda kalkwasser e carbonato de sódio, confira a calibração do medidor e mantenha a aeração para o CO₂ do ar reequilibrar a água.' });
    if (kh > 12) r.alertas.push({ n: 'aviso', t: 'KH ' + f(kh) + ' é alto demais', d: 'Há risco de precipitar cálcio e queimar pontas de corais. Suspenda toda dosagem de alcalinidade.' });
    if (kh < 6) r.alertas.push({ n: 'aviso', t: 'KH ' + f(kh) + ' é baixo demais', d: 'Corais e algas coralinas param de crescer e o pH fica instável.' });
    if (pt < e.phMin - 0.001 || pt > e.phMax + 0.001) r.alertas.push({ n: 'aviso', t: 'pH alvo fora da faixa dos habitantes', d: 'A faixa deste aquário é de ' + f(e.phMin) + ' a ' + f(e.phMax) + '.' });
    if (e.khAlvo && (e.khAlvo < kMin - 0.05 || e.khAlvo > kMax + 0.05)) r.alertas.push({ n: 'aviso', t: 'KH alvo fora da faixa dos habitantes', d: 'A faixa de KH deste aquário é de ' + f(kMin) + ' a ' + f(kMax) + ' dKH.' });

    var khRep = null;
    if (sobeKh) {
      r.passos.push({ t: 'Suba o KH de ' + f(kh) + ' para ' + f(kt) + ' dKH', d: 'Total de ' + massa(dose(produto, e.vol, kt - kh)) + ' de ' + PRODUTOS[produto].nome + ', dividido nas etapas abaixo. Use produto de aquário ou grau alimentício, nunca de limpeza. Dissolva em água RO e adicione devagar, em área de boa circulação, repartindo a dose do dia em 3 ou 4 vezes.' });
      var mg = PRODUTOS[produto].mgL / 1000;
      r.calculos.push({ n: 'Dose para subir o KH', f: 'g = ' + f(mg, 3) + ' × litros × (KH alvo − KH medido)', c: f(mg, 3) + ' × ' + f(e.vol, 0) + ' × (' + f(kt) + ' − ' + f(kh) + ')', v: massa(dose(produto, e.vol, kt - kh)) });
      r.doses = [
        { nome: PRODUTOS.carbonato.nome, q: massa(dose('carbonato', e.vol, kt - kh)), obs: 'Sobe KH e também o pH. Indicado com pH abaixo de 8,3.' },
        { nome: PRODUTOS.bicarbonato.nome, q: massa(dose('bicarbonato', e.vol, kt - kh)), obs: 'Sobe KH quase sem mexer no pH. Indicado com pH alto.' },
        { nome: PRODUTOS.kalk.nome, q: massa(dose('kalk', e.vol, kt - kh)) + ' (≈ ' + litros(kalkLitros(e.vol, kt - kh)) + ' saturada)', obs: 'Repõe KH e cerca de ' + f((kt - kh) * 7.15, 0) + ' mg/L de cálcio. Só por gotejamento, no lugar da água evaporada. Cáustica: use luvas e óculos e não despeje direto no aquário.' }
      ];
      r.passos.push({ t: 'Confira cálcio e magnésio', d: 'Carbonato e bicarbonato repõem só o KH. Mantenha o cálcio perto de 400 a 450 mg/L e o magnésio perto de 1.250 a 1.350 mg/L.' });
    } else if (desceKh) {
      if (e.khRep < kt - 0.2) {
        khRep = e.khRep;
        r.passos.push({ t: 'Reduza o KH de ' + f(kh) + ' para ' + f(kt) + ' dKH', d: 'Suspenda a dosagem de alcalinidade e faça as TPAs abaixo com água salgada pronta, na mesma salinidade e temperatura, com KH ' + f(khRep) + '.' });
        r.calculos.push({ n: 'Diluição total equivalente', f: '% = (KH medido − KH alvo) ÷ (KH medido − KH da água nova)', c: '(' + f(kh) + ' − ' + f(kt) + ') ÷ (' + f(kh) + ' − ' + f(khRep) + ')', v: f((kh - kt) / (kh - khRep) * 100, 0) + '%' });
      } else r.passos.push({ t: 'Suspenda a dosagem e espere o KH cair', d: 'Sua água de reposição tem KH ' + f(e.khRep) + ', que não dilui até ' + f(kt) + '. O consumo dos corais e das algas coralinas baixa o KH sozinho. Um sal com KH 7 a 8 acelera.' });
      r.passos.push({ t: 'Nunca baixe o KH com água doce', d: 'RO pura no lugar da água salgada derruba a salinidade. Ela serve só para repor a evaporação.' });
    }
    if (phSubir) {
      if (agora > 550) {
        r.passos.push({ t: 'Reduza o CO₂ do ambiente', d: 'O pH medido corresponde a um ar com ' + f(agora, 0) + ' ppm de CO₂, contra cerca de 420 ppm ao ar livre. Ventile o cômodo, agite a superfície com uma bomba de circulação e leve a entrada de ar do skimmer para fora de casa.' });
        r.passos.push({ t: 'Confirme com o teste de aeração', d: 'Areje um copo de água do aquário ao ar livre por algumas horas. Se o pH subir, o problema é o CO₂ do cômodo.' });
      }
      if (nec < AR_EXTERNO * 0.97 || agora > 900) r.passos.push({ t: 'Remova CO₂ no skimmer ou no sump', d: 'Cal sodada na entrada de ar do skimmer e refúgio com Chaetomorpha iluminado à noite seguram a queda noturna.' + (nec < AR_EXTERNO * 0.97 ? ' Só com ar externo o pH tende a parar perto de ' + f(phAr, 2) + '.' : '') });
      if (!sobeKh) r.passos.push({ t: 'Não use elevador de pH', d: 'O KH está em ordem. Dosar carbonato agora só subiria o KH, sem resolver a causa.' });
    } else if (pt < ph - 0.05) {
      r.passos.push({ t: 'Não use acidificantes', d: 'Suspenda kalkwasser e carbonato de sódio, confira a calibração do medidor e mantenha a aeração. O pH volta com o CO₂ do ar.' });
    }
    if (!desceKh) aguaNova(r, e.khRep, kt, 'bicarbonato');
    if (!sobeKh && !desceKh && phSubir) r.semDose = true;

    fechar(r, e, { ph: ph, kh: kh, phFim: phPrev, khAlvo: kt, vol: e.vol, produto: produto, khRep: khRep, limPh: limPh, limKh: limKh });
    return r;
  }

  function fechar(r, e, o) {
    var dPh = Math.abs(e.phAlvo - e.ph), mudaKh = Math.abs(o.khAlvo - e.kh) > 0.05;
    var naFaixa = e.ph >= e.phMin - 0.001 && e.ph <= e.phMax + 0.001 && e.kh >= e.khMin - 0.05 && e.kh <= e.khMax + 0.05;
    var critico = r.alertas.some(function (a) { return a.n === 'critico'; });
    var nada = dPh <= 0.1 + 1e-9 && !mudaKh && !critico;
    if (!nada) r.plano = etapas(o);

    if (e.tan > 0) {
      var T = e.temp || 25, a0 = e.tan * fracaoNH3(e.ph, T), a1 = e.tan * fracaoNH3(Math.max(o.phFim, e.ph), T);
      r.nh3 = a0; r.nh3Fim = a1;
      r.calculos.push({ n: 'Amônia tóxica (NH₃) agora', f: 'NH₃ = amônia total ÷ (1 + 10^(pKa − pH))', c: f(e.tan, 2) + ' mg/L, pH ' + f(e.ph, 2) + ', ' + f(T) + ' °C', v: f(a0, 3) + ' mg/L' });
      if (o.phFim > e.ph + 0.05) r.calculos.push({ n: 'Amônia tóxica no pH final', f: 'Mesma conta, no pH final', c: 'pH ' + f(o.phFim, 2), v: f(a1, 3) + ' mg/L' });
      if (a0 > 0.05) { critico = true; r.alertas.unshift({ n: 'critico', t: 'Amônia tóxica em ' + f(a0, 3) + ' mg/L', d: 'Trate a amônia primeiro: TPA com água no mesmo pH, menos ração e filtro biológico. Não suba o pH agora.' }); }
      else if (a1 > 0.02 && o.phFim > e.ph + 0.05) r.alertas.push({ n: 'aviso', t: 'Subir o pH vai aumentar a amônia tóxica', d: 'De ' + f(a0, 3) + ' para ' + f(a1, 3) + ' mg/L. Zere a amônia antes de corrigir.' });
    }

    if (nada) {
      r.nivel = naFaixa ? 'ok' : 'atencao';
      r.titulo = 'Não mexa na água';
      r.resumo = 'pH e KH já estão no alvo. Estabilidade vale mais do que o número perfeito: mantenha a rotina de TPAs e medições.';
      r.passos = r.passos.filter(function (p) { return p.t === 'Prepare a água das TPAs'; });
    } else if (critico) { r.nivel = 'critico'; r.titulo = 'Aja hoje'; r.resumo = 'Há um risco imediato. Resolva os alertas antes de seguir o plano.'; }
    else if (naFaixa) { r.nivel = 'ok'; r.titulo = 'Correção opcional'; r.resumo = 'A água já está na faixa dos habitantes. Se quiser chegar ao alvo, siga o plano devagar.'; }
    else { r.nivel = 'atencao'; r.titulo = 'Correção recomendada'; r.resumo = r.plano.length > 1 ? 'Divida em ' + r.plano.length + ' dias, medindo antes de cada etapa.' : 'Cabe em uma etapa. Meça de novo em 24 h.'; }
    r.naFaixa = naFaixa;
  }

  function planejar(e) { return e.tipo === 'salgado' ? planoMar(e) : planoDoce(e); }

  // Faixa comum a vários habitantes
  function faixaComum(lista) {
    if (!lista.length) return null;
    var g = { phMin: 0, phMax: 14, khMin: 0, khMax: 99, tMin: 0, tMax: 99 };
    lista.forEach(function (s) {
      g.phMin = Math.max(g.phMin, s.ph[0]); g.phMax = Math.min(g.phMax, s.ph[1]);
      g.khMin = Math.max(g.khMin, s.kh[0]); g.khMax = Math.min(g.khMax, s.kh[1]);
      g.tMin = Math.max(g.tMin, s.t[0]); g.tMax = Math.min(g.tMax, s.t[1]);
    });
    g.conflitos = [];
    if (g.phMin > g.phMax) g.conflitos.push('pH');
    if (g.khMin > g.khMax) g.conflitos.push('KH');
    if (g.tMin > g.tMax) g.conflitos.push('temperatura');
    return g;
  }

  return { MEQ: MEQ, PRODUTOS: PRODUTOS, co2Doce: co2Doce, phDoce: phDoce, khDoce: khDoce, pco2Mar: pco2Mar, phMar: phMar, fracaoNH3: fracaoNH3,
    volumeAquario: volumeAquario, dose: dose, kalkLitros: kalkLitros, planejar: planejar, faixaComum: faixaComum, etapas: etapas, f: f, massa: massa, litros: litros };
});
