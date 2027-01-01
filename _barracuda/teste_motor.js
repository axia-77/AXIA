// node _barracuda/teste_motor.js
const M = require('../barracuda/motor.js'), E = require('../barracuda/especies.js'), A = require('assert');
const perto = (a, b, t, m) => A(Math.abs(a - b) <= t, `${m}: ${a} x ${b}`);
// 1. Tabela de referência enviada (132 células)
const T = `30 19 12 8 5 3 2 1 .8 .5 .3
60 38 24 15 10 6 4 2 1.5 1 .6
90 57 36 23 14 9 6 4 2.3 1.4 .9
120 76 48 30 19 12 8 5 3 1.9 1.2
150 95 60 38 24 15 9 6 3.8 2.4 1.5
180 114 72 45 29 18 11 7 4.5 2.9 1.8
210 133 84 53 33 21 13 8 5.3 3.3 2.1
240 151 96 60 38 24 15 9.6 6 3.8 2.4
270 170 107 68 43 27 17 11 6.8 4.3 2.7
300 189 119 75 48 30 19 12 7.5 4.8 3
330 208 131 83 52 33 21 13 8.3 5.2 3.3
360 227 143 90 57 36 23 14 9 5.7 3.6`.split('\n').map(l => l.split(' ').map(Number));
let n = 0; T.forEach((l, k) => l.forEach((v, p) => { const c = M.co2Doce(k + 1, 6 + p * .2); perto(c, v, Math.max(.52, v * .012), `KH${k + 1} pH${6 + p * .2}`); n++; }));
// 2. Inversas e doses conhecidas
perto(M.phDoce(4, 12), 7, 1e-9, 'pH'); perto(M.khDoce(7, 12), 4, 1e-9, 'KH');
perto(M.dose('bicarbonato', 100, 1), 3.0, .01, 'bicarbonato'); perto(M.dose('carbonato', 100, 1), 1.89, .01, 'carbonato');
// 3. Mar: constantes publicadas (S35, 25 °C) e valores típicos
perto(M.pco2Mar(8, M.phMar(8, 420, 25, 35), 25, 35), 420, .5, 'ida e volta');
console.log('pH com ar externo, KH 7/8/9/11:', [7, 8, 9, 11].map(k => M.phMar(k, 420, 25, 35).toFixed(2)).join(' '), '| KH8 pH7.8 =>', M.pco2Mar(8, 7.8, 25, 35).toFixed(0), 'ppm');
// 4. Amônia (Emerson): pH 8, 25 °C = 5,38%; pH 7 = 0,566%
perto(M.fracaoNH3(8, 25), .0538, .0005, 'NH3 8'); perto(M.fracaoNH3(7, 25), .00566, .0001, 'NH3 7');
perto(M.volumeAquario(100, 40, 50, 5, 10, 20), 182, .01, 'volume');
// 5. Varredura: todo plano respeita os limites de segurança, para toda espécie
let planos = 0, maxDias = 0;
for (const s of E) for (let kh = 0; kh <= 20; kh += 1) for (let ph = s.tipo === 'doce' ? 5 : 7.4; ph <= 9; ph += .2) for (const inj of [false, true]) for (const rep of [0, 4, 9]) {
  const e = { tipo: s.tipo, vol: 200, kh, ph, phAlvo: (s.ph[0] + s.ph[1]) / 2, phMin: s.ph[0], phMax: s.ph[1], khMin: s.kh[0], khMax: s.kh[1], khRep: rep, injecao: inj, temp: 25, sal: 35, tan: .1 };
  const r = M.planejar(e); let k = kh, p = ph;
  const txt = JSON.stringify(r); A(!/NaN|Infinity|undefined/.test(txt), 'NaN em ' + s.id + ' kh' + kh + ' ph' + ph + txt);
  A(r.khAlvo >= Math.min(s.kh[0], kh) - .31 && r.khAlvo <= Math.max(s.kh[1], .5) + .31, 'KH alvo fora ' + s.id + r.khAlvo);
  for (const l of r.plano) {
    A(Math.abs(l.ph - p) <= .2001, `pH ${s.id} ${kh} ${ph}`); A(Math.abs(l.kh - k) <= 1.0001, `KH ${s.id} ${kh} ${ph} ${inj} ${rep}`); A((l.pct || 0) <= 25.01, 'TPA');
    k = l.kh; p = l.ph;
  }
  if (r.plano.length) perto(k, r.khAlvo, 1e-6, 'chega no KH');
  planos++; maxDias = Math.max(maxDias, r.plano.length);
}
// 6. Balanço de massa das TPAs: refaz a diluição a partir dos litros
{ const r = M.planejar({ tipo: 'doce', vol: 200, kh: 10, ph: 7.8, phAlvo: 6.8, phMin: 6, phMax: 7, khMin: 1, khMax: 4, khRep: .5, temp: 26 }); let k = 10;
  for (const l of r.plano) k = (k * (200 - l.litros) + .5 * l.litros) / 200; perto(k, r.khAlvo, 1e-6, 'diluição'); }
// 7. Casos narrados
const mostra = (t, e) => { const r = M.planejar(e); console.log(`\n# ${t}\n${r.nivel} | ${r.titulo} | KH ${M.f(e.kh)}>${M.f(r.khAlvo)} pH ${e.ph}>${M.f(r.phPrevisto, 2)} | ${r.plano.length} dia(s) | etapa1 ${JSON.stringify(r.plano[0])}`); r.alertas.forEach(a => console.log(' !', a.t)); r.passos.forEach(p => console.log(' -', p.t, '|', p.d)); return r; };
const D = { tipo: 'doce', vol: 200, khRep: 3, temp: 26 }, S = { tipo: 'salgado', vol: 300, khRep: 8, temp: 25, sal: 35, phMin: 8.1, phMax: 8.4, khMin: 7, khMax: 11 };
mostra('Malawi pH baixo', { ...D, kh: 4, ph: 7.2, phAlvo: 8, phMin: 7.6, phMax: 8.6, khMin: 6, khMax: 14 });
mostra('Disco em água dura', { ...D, kh: 10, ph: 7.8, phAlvo: 6.5, phMin: 6, phMax: 7, khMin: 1, khMax: 4 });
mostra('Plantado com CO2', { ...D, kh: 5, ph: 7.4, phAlvo: 6.6, phMin: 6, phMax: 6.8, khMin: 2, khMax: 5, injecao: true });
mostra('Comunitário ok', { ...D, kh: 4, ph: 7, phAlvo: 7, phMin: 6.8, phMax: 7.2, khMin: 3, khMax: 5 });
const c = mostra('Mar pH baixo KH normal', { ...S, kh: 8.5, ph: 7.7, phAlvo: 8.2 }); A(c.plano.every(l => !l.gramas), 'não pode dosar'); A(c.passos.some(p => /Não use elevador/.test(p.t)));
const d = mostra('Mar pH e KH baixos', { ...S, kh: 5, ph: 7.9, phAlvo: 8.2 }); A(d.plano.some(l => l.gramas));
mostra('Mar pH alto', { ...S, kh: 12.5, ph: 8.6, phAlvo: 8.3 });
console.log(`\nOK: ${n} células da tabela, ${planos} planos varridos, maior plano ${maxDias} dias.`);
