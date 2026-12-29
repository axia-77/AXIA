// OCTOPUS, etapas O3 e O4 (28/12/2026): contratos e financeiro da Axia.
//
//   octopus/axia/contratos/{id} -> { numero, codigo ("CTR-2026-001"), clienteId, clienteNome, titulo, situacao: "Ativo" | "Suspenso" | "Encerrado", inicio, fim ("" = sem prazo),
//       dia (vencimento), valores: [{ desde (AAAA-MM-DD), valor, pct }], indice, proximoReajuste, avisoDias, objeto, observacoes, link, orcamentoId, geradoAte ("AAAA-MM"), ... }
//   octopus/axia/recorrentes/{id} -> contas fixas: { tipo: "pagar" | "receber", descricao, entidadeId, categoria, valor, dia, inicio, fim, ativo, geradoAte }
//   octopus/axia/lancamentos/{id} -> { tipo: "receber" | "pagar", descricao, entidadeId, entidadeNome, categoria, natureza: "fixa" | "variavel", vencimento, valor,
//       situacao: "aberto" | "pago" | "cancelado", pagoEm, valorPago, forma, aliq (% estimada do Simples, só receber), origem, origemId, nf, observacoes, ... }
// Contratos e contas fixas geram o mês atual e o próximo quando o Octopus abre, numa transação que avança "geradoAte": nunca duplica.
// Este arquivo é público: valores e nomes ficam só no banco.

import { parcelar, aliquotaEm, somarDias } from "./octopus-orcamentos.js?v=20261228h";

const CAT_REC = ["Projetos", "Serviços avulsos", "Contratos", "Revenda de produtos", "Outras receitas"];
const CAT_PAG = ["Impostos (DAS)", "Contador", "Software e hospedagem", "Telefone e internet", "Produtos para revenda", "Combustível e transporte", "Equipamentos", "Taxas bancárias", "Terceiros", "Pró-labore", "Outras despesas"];
const FORMAS = ["Pix", "Boleto", "Transferência", "Cartão", "Dinheiro", "Débito automático"];
const INDICES = ["IPCA", "IGP-M", "INPC", "Percentual fixo", "Sem reajuste"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/* ---------- datas e contas (funções puras) ---------- */
export const somarMeses = (ym, n) => { const [a, m] = ym.split("-").map(Number), t = a * 12 + m - 1 + n; return Math.floor(t / 12) + "-" + String((t % 12) + 1).padStart(2, "0"); };
/** Dia do mês; se o mês for mais curto, o último dia. */
export const diaNoMes = (ym, dia) => { const [a, m] = ym.split("-").map(Number); return ym + "-" + String(Math.min(Number(dia) || 1, new Date(Date.UTC(a, m, 0)).getUTCDate())).padStart(2, "0"); };
export function maisMeses(iso, n) { return diaNoMes(somarMeses(iso.slice(0, 7), n), Number(iso.slice(8))); }
/** Valor do contrato na data: o último reajuste que já começou (ou o primeiro valor). */
export function valorEm(valores, data) { const l = (valores || []).slice().sort((a, b) => (a.desde < b.desde ? -1 : 1)); return (l.filter((v) => v.desde <= data).pop() || l[0] || { valor: 0 }).valor; }
export const reajustar = (valor, pct) => Math.round(Math.round(valor * 100) * (1 + pct / 100)) / 100;
/** Vencimentos que faltam gerar, do mês seguinte ao "geradoAte" até "ate", dentro da vigência. */
export function vencimentosAGerar(r, ate) {
  const out = [];
  if (!r.geradoAte) return out;
  for (let ym = somarMeses(r.geradoAte, 1); ym <= ate; ym = somarMeses(ym, 1)) { const v = diaNoMes(ym, r.dia); if (v >= r.inicio && (!r.fim || v <= r.fim)) out.push(v); }
  return out;
}
/** Mês de partida ("geradoAte") de quem começa agora: não cria conta com vencimento que já passou. */
export function partida(inicio, dia, hoje) { const ym = hoje.slice(0, 7), ini = inicio.slice(0, 7); return ini > ym ? somarMeses(ini, -1) : diaNoMes(ym, dia) < hoje ? ym : somarMeses(ym, -1); }
/** "geradoAte" depois de editar: volta quando reativa ou quando o término foi estendido, para não pular mês. */
export function geradoAposEditar(antes, d, ativoAntes, ativoDepois, hoje) {
  const base = partida(d.inicio, d.dia, hoje);
  if (!ativoAntes && ativoDepois) return base;
  if (antes.fim && (!d.fim || d.fim > antes.fim)) { const v = somarMeses(antes.fim.slice(0, 7), -1), alvo = v > base ? v : base; return alvo < antes.geradoAte ? alvo : antes.geradoAte; }
  return antes.geradoAte;
}
/** Parcelas do orçamento aprovado: entrada na aprovação e saldo a cada 30 dias; sem plano, uma só em 30 dias. */
export function parcelasDoOrcamento(o, data) {
  const total = (o.totais && o.totais.unico.total) || 0;
  if (!total) return [];
  if ((o.pagamento || {}).plano !== "projeto") return [{ nome: "Valor único", vencimento: somarDias(data, 30), valor: total }];
  const c = parcelar(total, o.condicoes, o.pagamento.parcelas), l = c.entrada ? [{ nome: "Entrada", vencimento: data, valor: c.entrada }] : [];
  c.valores.forEach((v, i) => { if (v) l.push({ nome: c.n === 1 ? "Saldo na entrega" : "Parcela " + (i + 1) + " de " + c.n, vencimento: somarDias(data, 30 * (i + 1)), valor: v }); });
  return l;
}
export function resumoMes(lancs, ym, hoje, aliqDe) {
  const c = (v) => Math.round((Number(v) || 0) * 100), r = { receber: 0, recebido: 0, pagar: 0, pago: 0, atrasoReceber: 0, atrasoPagar: 0, das: 0, semAliquota: 0 };
  lancs.forEach((l) => {
    const rec = l.tipo === "receber";
    if (l.situacao === "aberto") { if (l.vencimento.slice(0, 7) === ym) r[rec ? "receber" : "pagar"] += c(l.valor); if (l.vencimento < hoje) r[rec ? "atrasoReceber" : "atrasoPagar"] += c(l.valor); }
    else if (l.situacao === "pago" && l.pagoEm.slice(0, 7) === ym) { r[rec ? "recebido" : "pago"] += c(l.valorPago); if (rec) { const a = l.aliq === null || l.aliq === undefined ? (aliqDe ? aliqDe(l) : null) : l.aliq; if (a === null || a === undefined) r.semAliquota++; else r.das += Math.round(c(l.valorPago) * a / 100); } }
  });
  Object.keys(r).forEach((k) => { if (k !== "semAliquota") r[k] = r[k] / 100; });
  return r;
}

export function criarFinanceiro(h) {
  const { db, fs, estado, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, whats, link, kpi, botao, carimbo, falha, etiqueta, campoBusca, seletor, lista, dupla, vazio, semAcento, baixarCsv, ouvir, parar, render, prepararExcluir } = h;
  const { doc, setDoc, getDocs, runTransaction, writeBatch, query, where } = fs;
  const hoje = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const br = (i) => (i ? i.split("-").reverse().join("/") : "");
  const nomeMes = (ym) => MESES[Number(ym.slice(5)) - 1] + " de " + ym.slice(0, 4);
  const cfg = () => st.config.find((c) => c.id === "empresa") || {};
  const pctBr = (v) => (Number(v) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + "%";
  const aliqDe = (l) => aliquotaEm(cfg().aliquotas, l.pagoEm || l.vencimento)[l.categoria === "Revenda de produtos" ? "material" : "servico"];
  const todos = () => st.abertos.concat(st.pagos);
  let edCtr = null, edRec = null, edLan = null, baixa = null, parc = null, gerando = false;

  /* ---------- escuta ---------- */
  function escutarBase() { ouvir("contratos"); ouvir("abertos", query(col("lancamentos"), where("situacao", "==", "aberto"))); }
  function escutarTudo() { escutarBase(); ouvir("recorrentes"); escutarPagos(); }
  /** Pagos: só o ano do mês aberto na tela e o seguinte (o fluxo de caixa mostra 6 meses), para gastar poucas leituras. */
  function escutarPagos() {
    if (!st.mesFin) st.mesFin = hoje().slice(0, 7);
    const ano = st.mesFin.slice(0, 4);
    if (st.anoPagos === ano) return;
    parar("pagos"); st.anoPagos = ano; st.pagos = [];
    ouvir("pagos", query(col("lancamentos"), where("pagoEm", ">=", ano + "-01-01"), where("pagoEm", "<=", Number(ano) + 1 + "-12-31")));
  }

  /* ---------- geração automática ---------- */
  async function gerar() {
    if (gerando || !st.carregou.contratos || !st.carregou.recorrentes || !st.carregou.config) return;
    const ate = somarMeses(hoje().slice(0, 7), 1);
    const fila = st.contratos.filter((c) => c.situacao === "Ativo" && c.geradoAte && c.geradoAte < ate).map((c) => ["contratos", c.id]).concat(st.recorrentes.filter((r) => r.ativo !== false && r.geradoAte && r.geradoAte < ate).map((r) => ["recorrentes", r.id]));
    if (!fila.length) return;
    gerando = true;
    try {
      for (const [nome, id] of fila) await runTransaction(db, async (tx) => {
        const ref = doc(col(nome), id), s = await tx.get(ref);
        if (!s.exists()) return;
        const r = s.data(), ctr = nome === "contratos";
        if ((ctr ? r.situacao !== "Ativo" : r.ativo === false) || !(r.geradoAte < ate)) return;
        const novos = [];
        for (const v of vencimentosAGerar(r, ate)) { const lr = doc(col("lancamentos"), (ctr ? "ctr-" : "fix-") + id + "-" + v.slice(0, 7)), x = await tx.get(lr); if (!x.exists() || (x.data().situacao === "cancelado" && x.data().canceladoAuto)) novos.push([v, lr]); }
        novos.forEach(([v, lr]) => tx.set(lr, Object.assign(ctr
          ? { tipo: "receber", descricao: r.codigo + " · " + r.titulo + " (" + v.slice(5, 7) + "/" + v.slice(0, 4) + ")", entidadeId: r.clienteId, entidadeNome: r.clienteNome, categoria: "Contratos", valor: valorEm(r.valores, v), aliq: aliquotaEm(cfg().aliquotas, v).servico }
          : { tipo: r.tipo, descricao: r.descricao + " (" + v.slice(5, 7) + "/" + v.slice(0, 4) + ")", entidadeId: r.entidadeId || "", entidadeNome: r.entidadeNome || "", categoria: r.categoria || "", valor: r.valor, aliq: r.tipo === "receber" ? aliquotaEm(cfg().aliquotas, v).servico : null },
        { natureza: "fixa", vencimento: v, situacao: "aberto", pagoEm: "", valorPago: 0, forma: "", origem: ctr ? "contrato" : "recorrente", origemId: id, nf: "", observacoes: "" }, carimbo(true))));
        tx.set(ref, Object.assign({ geradoAte: ate }, carimbo(false)), { merge: true });
      });
    } catch (err) { if (st.iniciado) setMsg($("ocMsg"), falha("gerar as contas do mês", err), true); }
    finally { gerando = false; }
  }

  /* ---------- avisos ---------- */
  function avisos() {
    const h0 = hoje(), em3 = somarDias(h0, 3), l = [];
    const at = (t) => st.abertos.filter((x) => x.tipo === t && x.vencimento < h0), soma = (x) => moeda(x.reduce((s, i) => s + Math.round(i.valor * 100), 0) / 100);
    const p = at("pagar"), r = at("receber"), b = st.abertos.filter((x) => x.tipo === "pagar" && x.vencimento >= h0 && x.vencimento <= em3);
    const fin = (tipo) => () => { st.aba = "financeiro"; st.visaoFin = "contas"; st.tipoFin = tipo; st.sitFin = "atrasado"; st.busca = ""; render(); };
    if (p.length) l.push({ n: p.length, classe: "b-fora", etiqueta: "Atrasado", texto: p.length + " conta(s) a pagar, " + soma(p), acao: ["Ver", fin("pagar")] });
    if (r.length) l.push({ n: r.length, classe: "b-fora", etiqueta: "Atrasado", texto: r.length + " conta(s) a receber, " + soma(r), acao: ["Ver", fin("receber")] });
    if (b.length) l.push({ n: b.length, classe: "b-lento", etiqueta: "Até 3 dias", texto: b.length + " conta(s) a pagar, " + soma(b), acao: ["Ver", () => { fin("pagar")(); st.sitFin = "proximos"; render(); }] });
    st.contratos.filter((c) => c.situacao === "Ativo").forEach((c) => {
      const abrir = ["Abrir", () => abrirContrato(c.id)];
      if (c.fim && c.fim <= somarDias(h0, c.avisoDias || 60)) l.push({ n: 1, classe: c.fim < h0 ? "b-fora" : "b-lento", etiqueta: c.fim < h0 ? "Vencido" : "Vence", texto: "Contrato " + c.codigo + " de " + c.clienteNome + (c.fim < h0 ? " terminou em " : " termina em ") + br(c.fim), acao: abrir });
      if (c.proximoReajuste && c.indice !== "Sem reajuste" && c.proximoReajuste <= somarDias(h0, 30)) l.push({ n: 1, classe: "b-lento", etiqueta: "Reajuste", texto: "Contrato " + c.codigo + " de " + c.clienteNome + ", " + c.indice + " em " + br(c.proximoReajuste), acao: abrir });
    });
    return l;
  }

  /* ---------- contratos ---------- */
  function renderContratos(box) {
    const at = st.contratos.filter((c) => c.situacao === "Ativo"), h0 = hoje(), mensal = at.reduce((s, c) => s + valorEm(c.valores, h0), 0);
    box.appendChild(el("div", { class: "kpis" }, [kpi("CONTRATOS ATIVOS", String(at.length)), kpi("RECEITA MENSAL", moeda(mensal), "dos contratos ativos"), kpi("A VENCER", String(at.filter((c) => c.fim && c.fim <= somarDias(h0, c.avisoDias || 60)).length), "dentro do prazo de aviso")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Novo contrato", "pill-btn btn-primary sq-btn", () => abrirContrato(null))]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar contrato ou cliente..."), seletor("Situação do contrato", "sitCtr", [["", "Todas as situações"], ["Ativo", "Ativo"], ["Suspenso", "Suspenso"], ["Encerrado", "Encerrado"]])]));
    const b = semAcento(st.busca);
    lista(box, "contratos", st.contratos.filter((c) => (!st.sitCtr || c.situacao === st.sitCtr) && (!b || semAcento([c.codigo, c.titulo, c.clienteNome].join(" ")).includes(b))).sort((x, y) => (y.numero || 0) - (x.numero || 0)), ["Nenhum contrato", "Cadastre os contratos mensais. As contas a receber de cada mês são criadas sozinhas, e você é avisado do reajuste e do vencimento."],
      ["Contrato", "Cliente", "Valor mensal", "Vigência", "Situação"], (c) => [dupla(c.codigo, c.titulo), el("td", { text: c.clienteNome }), dupla(moeda(valorEm(c.valores, h0)), "vence dia " + c.dia, "num"), dupla(br(c.inicio) + " a " + (br(c.fim) || "sem prazo"), c.indice === "Sem reajuste" ? c.indice : c.indice + (c.proximoReajuste ? " em " + br(c.proximoReajuste) : "")),
        el("td", {}, [etiqueta(c.situacao, { Ativo: "b-ok", Suspenso: "b-lento", Encerrado: "b-sem-dados" }[c.situacao])])], abrirContrato, (c) => c.situacao === "Encerrado");
  }
  const opcoes = (s, itens, v) => { s.textContent = ""; itens.forEach(([a, t]) => s.appendChild(el("option", { value: a, text: t }))); s.value = v; if (s.selectedIndex < 0) s.selectedIndex = 0; };
  const entidades = (papel, atual) => [["", papel === "cliente" ? "Escolha o cliente" : "Sem cadastro"]].concat(st.entidades.filter((e) => (e.situacao !== "Inativo" && (!papel || e[papel])) || e.id === atual).map((e) => [e.id, nomeEnt(e)]));
  function abrirContrato(id, pre) {
    const c = id ? st.contratos.find((x) => x.id === id) : null, h0 = hoje();
    edCtr = c; const d = c || Object.assign({ situacao: "Ativo", inicio: h0, fim: "", dia: 10, indice: "IPCA", proximoReajuste: maisMeses(h0, 12), avisoDias: 60, valores: [] }, pre || {});
    st.preCtr = c ? null : pre || null;
    $("fcTitulo").textContent = c ? c.codigo : "Novo contrato";
    opcoes($("fc_clienteId"), entidades("cliente", d.clienteId), d.clienteId || "");
    opcoes($("fc_indice"), INDICES.map((i) => [i, i]), d.indice);
    ["titulo", "situacao", "inicio", "fim", "dia", "proximoReajuste", "avisoDias", "objeto", "observacoes", "link"].forEach((k) => { $("fc_" + k).value = d[k] === undefined ? "" : d[k]; });
    $("fc_valor").value = valorCampo(c ? valorEm(c.valores, h0) : (pre && pre.valor) || 0);
    $("fc_valor").disabled = !!c; $("fcAcoes").hidden = !c || c.situacao === "Encerrado";
    $("fc_pct").value = ""; $("fc_desde").value = c ? (c.proximoReajuste > h0 ? c.proximoReajuste : diaNoMes(somarMeses(h0.slice(0, 7), 1), 1)) : "";
    const hv = $("fcHistorico"); hv.textContent = "";
    if (c) c.valores.slice().sort((a, b) => (a.desde < b.desde ? 1 : -1)).forEach((v) => hv.appendChild(el("li", { text: moeda(v.valor) + " desde " + br(v.desde) + (v.pct ? " (reajuste de " + pctBr(v.pct) + ")" : "") })));
    $("fcHistBox").hidden = !c;
    prepararExcluir($("btnFcExcluir"), !!c); setMsg($("fcMsg"), "");
    if (!$("dlgOcContrato").open) $("dlgOcContrato").showModal();
  }
  async function proximo(tx, nome, itens) {
    const r = doc(col("contadores"), nome), s = await tx.get(r), v = Math.max(s.exists() ? s.data().valor || 0 : 0, itens.reduce((m, o) => Math.max(m, o.numero || 0), 0)) + 1;
    return { v, gravar: () => tx.set(r, { valor: v, atualizadoPor: estado.email }) };
  }
  async function salvarContrato(ev) {
    ev.preventDefault();
    const msg = $("fcMsg"), v = (k) => $("fc_" + k).value.trim(), btn = $("btnFcSalvar"), erro = (t) => setMsg(msg, t, true), d = {};
    ["clienteId", "titulo", "situacao", "inicio", "fim", "indice", "proximoReajuste", "objeto", "observacoes", "link"].forEach((k) => { d[k] = v(k); });
    d.dia = Math.round(Number(v("dia"))); d.avisoDias = Math.round(Number(v("avisoDias"))) || 60;
    const e = st.entidades.find((x) => x.id === d.clienteId), valor = lerValor(v("valor"));
    if (!e) return erro("Escolha o cliente.");
    if (!d.titulo) return erro("Informe o título, por exemplo: Suporte de TI mensal.");
    if (!d.inicio) return erro("Informe a data de início.");
    if (d.fim && d.fim <= d.inicio) return erro("O término precisa ser depois do início.");
    if (!(d.dia >= 1 && d.dia <= 31)) return erro("O dia do vencimento vai de 1 a 31.");
    if (!edCtr && !valor) return erro("Informe o valor mensal.");
    if (d.link && !/^https:\/\//i.test(d.link)) return erro("O link do contrato precisa começar com https://");
    if (d.indice === "Sem reajuste") d.proximoReajuste = "";
    d.clienteNome = nomeEnt(e);
    btn.disabled = true;
    try {
      if (!edCtr) {
        d.valores = [{ desde: d.inicio, valor, pct: 0 }];
        d.geradoAte = partida(d.inicio, d.dia, hoje());
        if (st.preCtr && st.preCtr.orcamentoId) d.orcamentoId = st.preCtr.orcamentoId;
        await runTransaction(db, async (tx) => { const n = await proximo(tx, "contratos", st.contratos); d.numero = n.v; d.codigo = "CTR-" + d.inicio.slice(0, 4) + "-" + String(n.v).padStart(3, "0"); n.gravar(); tx.set(doc(col("contratos"), novoId("t")), Object.assign(d, carimbo(true))); });
      } else {
        d.geradoAte = geradoAposEditar(edCtr, d, edCtr.situacao === "Ativo", d.situacao === "Ativo", hoje());
        const lote = writeBatch(db); lote.set(doc(col("contratos"), edCtr.id), Object.assign(d, carimbo(false)), { merge: true });
        futuros(edCtr.id, "contrato").filter((l) => d.situacao !== "Ativo" || (d.fim && l.vencimento > d.fim)).forEach((l) => lote.set(doc(col("lancamentos"), l.id), Object.assign({ situacao: "cancelado", canceladoAuto: true }, carimbo(false)), { merge: true }));
        await lote.commit();
      }
      $("dlgOcContrato").close(); setMsg($("ocMsg"), (d.codigo || edCtr.codigo) + " salvo.");
    } catch (err) { erro(falha("salvar", err)); }
    finally { btn.disabled = false; }
  }
  const futuros = (id, origem) => st.abertos.filter((l) => l.origem === origem && l.origemId === id && l.vencimento > hoje());
  /** Reajuste: grava o novo valor com a data e corrige as contas em aberto daquela data em diante. */
  async function reajustarContrato() {
    const c = edCtr, msg = $("fcMsg"), pct = Number($("fc_pct").value.replace("%", "").replace(",", ".")), desde = $("fc_desde").value;
    if (!c || !$("fc_pct").value.trim() || !Number.isFinite(pct) || pct <= -100 || pct > 100 || !pct) return setMsg(msg, "Informe o percentual do reajuste, por exemplo 4,83.", true);
    if (!desde || desde < c.inicio || c.valores.some((v) => v.desde >= desde)) return setMsg(msg, "A data precisa ser depois do último valor.", true);
    const novo = reajustar(valorEm(c.valores, desde), pct), valores = c.valores.concat({ desde, valor: novo, pct });
    try {
      const lote = writeBatch(db);
      lote.set(doc(col("contratos"), c.id), Object.assign({ valores, proximoReajuste: c.indice === "Sem reajuste" ? "" : maisMeses(desde, 12) }, carimbo(false)), { merge: true });
      st.abertos.filter((l) => l.origem === "contrato" && l.origemId === c.id && l.vencimento >= desde).forEach((l) => lote.set(doc(col("lancamentos"), l.id), Object.assign({ valor: novo }, carimbo(false)), { merge: true }));
      await lote.commit();
      $("dlgOcContrato").close(); setMsg($("ocMsg"), c.codigo + " reajustado para " + moeda(novo) + " a partir de " + br(desde) + ".");
    } catch (err) { setMsg(msg, falha("reajustar", err), true); }
  }
  async function renovar() {
    const c = edCtr; if (!c) return;
    if (!c.fim) return setMsg($("fcMsg"), "Este contrato não tem prazo final.", true);
    $("fc_fim").value = maisMeses(c.fim, 12); setMsg($("fcMsg"), "Novo término: " + br($("fc_fim").value) + ". Confira e salve.");
  }

  /* ---------- orçamento aprovado ---------- */
  const faltaContrato = (o) => !!(o.totais && o.totais.mensal.total) && !st.contratos.some((c) => c.orcamentoId === o.id);
  /** Aprovado que ainda não virou conta a receber ou contrato. */
  const pendente = (o) => o.situacao === "Aprovado" && ((!o.faturado && !!(o.totais && o.totais.unico.total)) || faltaContrato(o));
  const temContas = (o) => todos().some((l) => l.origem === "orcamento" && l.origemId === o.id) || st.contratos.some((c) => c.orcamentoId === o.id);
  function abrirParcelas(o) {
    const l = o.faturado ? [] : parcelasDoOrcamento(o, o.aprovadoEm || hoje());
    parc = { o, l };
    $("fpTitulo").textContent = "Contas a receber de " + o.codigo;
    $("fpContrato").hidden = !faltaContrato(o);
    const box = $("fpLinhas"); box.textContent = "";
    l.forEach((p, i) => { const inp = (k, tipo, val) => { const n = el("input", { type: tipo, autocomplete: "off", inputmode: tipo === "text" && k === "valor" ? "decimal" : null, "aria-label": k + " da parcela " + (i + 1) }); n.value = val; n.addEventListener("input", () => { p[k] = k === "valor" ? lerValor(n.value) : n.value; somaParc(); }); return n; };
      box.appendChild(el("div", { class: "oq-l3" }, [el("label", { class: "f-field" }, [el("span", { text: "Parcela" }), inp("nome", "text", p.nome)]), el("label", { class: "f-field" }, [el("span", { text: "Vencimento" }), inp("vencimento", "date", p.vencimento)]), el("label", { class: "f-field" }, [el("span", { text: "Valor (R$)" }), inp("valor", "text", valorCampo(p.valor))])])); });
    if (!l.length) box.appendChild(el("p", { class: "muted small", text: "Falta a parte mensal. Crie o contrato para gerar as mensalidades." }));
    $("btnFpGerar").hidden = !l.length; somaParc(); setMsg($("fpMsg"), "");
    $("dlgOcParcelas").showModal();
  }
  function somaParc() { const s = parc.l.reduce((t, p) => t + Math.round((p.valor || 0) * 100), 0), t = Math.round(((parc.o.totais && parc.o.totais.unico.total) || 0) * 100); $("fpSoma").textContent = parc.l.length ? "Soma: " + moeda(s / 100) + " de " + moeda(t / 100) : ""; return s === t; }
  async function gerarParcelas() {
    const { o, l } = parc, msg = $("fpMsg");
    if (l.some((p) => !p.vencimento || !(p.valor > 0))) return setMsg(msg, "Preencha a data e o valor de cada parcela.", true);
    if (!somaParc()) return setMsg(msg, "A soma das parcelas precisa ser igual ao total do orçamento.", true);
    const u = o.totais.unico, aliq = u.imposto === null || !u.total ? null : Math.round((u.imposto / u.total) * 1000000) / 10000;
    const soMat = o.itens.every((i) => i.grupo === "material" || i.cobranca === "mensal");
    try {
      const lote = writeBatch(db);
      l.forEach((p, i) => lote.set(doc(col("lancamentos"), "orc-" + o.id + "-" + (i + 1)), Object.assign({ tipo: "receber", descricao: o.codigo + " · " + o.titulo + " (" + p.nome + ")", entidadeId: o.clienteId, entidadeNome: nomeEnt(o.cliente), categoria: soMat ? "Revenda de produtos" : o.modelo === "proposta" ? "Projetos" : "Serviços avulsos", natureza: "variavel", vencimento: p.vencimento, valor: p.valor, situacao: "aberto", pagoEm: "", valorPago: 0, forma: "", aliq, origem: "orcamento", origemId: o.id, nf: "", observacoes: "" }, carimbo(true))));
      lote.set(doc(col("orcamentos"), o.id), Object.assign({ faturado: true }, carimbo(false)), { merge: true });
      await lote.commit();
      $("dlgOcParcelas").close(); setMsg($("ocMsg"), l.length + " conta(s) a receber criadas de " + o.codigo + ".");
    } catch (err) { setMsg(msg, falha("gerar", err), true); }
  }
  function contratoDoOrcamento() {
    const o = parc.o; $("dlgOcParcelas").close();
    abrirContrato(null, { clienteId: o.clienteId, titulo: o.titulo, valor: o.totais.mensal.total, objeto: o.itens.filter((i) => i.cobranca === "mensal").map((i) => i.nome).join("\n"), orcamentoId: o.id });
  }

  /* ---------- financeiro ---------- */
  function renderFinanceiro(box) {
    escutarPagos();
    const ym = st.mesFin, h0 = hoje(), r = resumoMes(todos(), ym, h0, aliqDe), mudar = (n) => { st.mesFin = somarMeses(st.mesFin, n); render(); };
    box.appendChild(el("div", { class: "row-btns iv-barra fn-mes" }, [botao("‹", "pill-btn btn-ghost", () => mudar(-1)), el("b", { class: "fn-mesn", text: nomeMes(ym) }), botao("›", "pill-btn btn-ghost", () => mudar(1)), ym !== h0.slice(0, 7) ? botao("Mês atual", "pill-btn btn-ghost", () => { st.mesFin = h0.slice(0, 7); render(); }) : null]));
    box.lastChild.firstChild.setAttribute("aria-label", "Mês anterior"); box.lastChild.children[2].setAttribute("aria-label", "Próximo mês");
    const c2 = (v) => Math.round(v * 100), saldo = (c2(r.recebido) + c2(r.receber) - c2(r.pago) - c2(r.pagar)) / 100;
    box.appendChild(el("div", { class: "kpis fn-kpis" }, [kpi("RECEBIDO", moeda(r.recebido), "falta receber " + moeda(r.receber)), kpi("PAGO", moeda(r.pago), "falta pagar " + moeda(r.pagar)), kpi("RESULTADO PREVISTO", moeda(saldo), "do mês"),
      kpi("RESERVE PARA O DAS", r.semAliquota ? "—" : moeda(r.das), r.semAliquota ? "informe a alíquota em Dados da Axia" : "estimativa sobre o recebido")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ A receber", "pill-btn btn-primary sq-btn", () => abrirLanc(null, "receber")), botao("+ A pagar", "pill-btn btn-ghost", () => abrirLanc(null, "pagar")), botao("+ Conta fixa", "pill-btn btn-ghost", () => abrirFixa(null))]));
    const v = st.visaoFin || "contas";
    box.appendChild(el("div", { class: "cfg-filtros" }, [seletor("Visão", "visaoFin", [["contas", "Contas do mês"], ["fixas", "Contas fixas"], ["fluxo", "Fluxo de caixa"], ["categorias", "Por categoria"]])]));
    if (v === "fixas") return renderFixas(box);
    if (v === "fluxo") return renderFluxo(box);
    if (v === "categorias") return renderCategorias(box);
    box.lastChild.append(campoBusca("Buscar descrição, cliente ou fornecedor..."), seletor("Tipo", "tipoFin", [["", "A receber e a pagar"], ["receber", "Só a receber"], ["pagar", "Só a pagar"]]), seletor("Situação da conta", "sitFin", [["", "Todas do mês"], ["aberto", "Em aberto"], ["atrasado", "Atrasadas (todas)"], ["proximos", "Vencem em até 3 dias"], ["pago", "Pagas"]]));
    const b = semAcento(st.busca), itens = todos().filter((l) => (l.situacao === "aberto" || l.situacao === "pago") && (!st.tipoFin || l.tipo === st.tipoFin)
      && (st.sitFin === "atrasado" ? l.situacao === "aberto" && l.vencimento < h0 : st.sitFin === "proximos" ? l.situacao === "aberto" && l.vencimento >= h0 && l.vencimento <= somarDias(h0, 3) : (l.situacao === "pago" ? l.pagoEm : l.vencimento).slice(0, 7) === ym && (!st.sitFin || l.situacao === st.sitFin))
      && (!b || semAcento([l.descricao, l.entidadeNome, l.categoria, l.nf].join(" ")).includes(b))).sort((x, y) => (x.vencimento < y.vencimento ? -1 : x.vencimento > y.vencimento ? 1 : 0));
    box.appendChild(el("div", { class: "row-btns" }, [botao("Exportar CSV", "lnk-btn", () => exportar(itens))]));
    if (!st.carregou.abertos || !st.carregou.pagos) return box.appendChild(el("p", { class: "muted", text: "Carregando..." }));
    if (!itens.length) return box.appendChild(vazio("Nenhuma conta aqui", "Mude o mês ou os filtros, ou inclua uma conta."));
    const tb = el("tbody");
    itens.forEach((l) => {
      const rec = l.tipo === "receber", pago = l.situacao === "pago", atras = !pago && l.vencimento < h0;
      const tr = el("tr", { class: "iv-linha" }, [dupla(br(l.vencimento), pago ? (rec ? "recebida " : "paga ") + br(l.pagoEm) : ""), dupla(l.descricao, [l.entidadeNome, l.categoria].filter(Boolean).join(" · ")), el("td", { class: "num " + (rec ? "fn-rec" : "fn-pag") }, [el("b", { text: (rec ? "+ " : "- ") + moeda(pago ? l.valorPago : l.valor) })]),
        el("td", {}, [etiqueta(pago ? (rec ? "Recebida" : "Paga") : atras ? "Atrasada" : "Em aberto", pago ? "b-ok" : atras ? "b-fora" : "b-lento")]),
        el("td", { class: "oc-acoes" }, [pago ? botao("Desfazer", "lnk-btn", () => desfazer(l)) : botao(rec ? "Receber" : "Pagar", "lnk-btn", () => abrirBaixa(l)), !pago && rec ? cobrar(l, atras) : null])]);
      tr.addEventListener("click", () => abrirLanc(l.id)); tb.appendChild(tr);
    });
    box.appendChild(tabela(["Vencimento", "Conta", "Valor", "Situação", "Ações"], tb));
  }
  const tabela = (cab, tb) => el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table oc-tabela" }, [el("thead", {}, [el("tr", {}, cab.map((c) => el("th", { text: c })))]), tb])]);
  function cobrar(l, atras) {
    const e = st.entidades.find((x) => x.id === l.entidadeId), k = e && ((e.contatos || []).find((x) => x.financeiro) || (e.contatos || []).find((x) => x.principal));
    const wa = e && whats((k && k.telefone) || e.telefone, "Olá" + (k ? ", " + k.nome.split(" ")[0] : "") + "! " + (atras ? "Consta em aberto" : "Lembrete do vencimento de") + " " + l.descricao + ", no valor de " + moeda(l.valor) + ", com vencimento em " + br(l.vencimento) + ". " + (atras ? "Se já pagou, por favor desconsidere e me envie o comprovante." : "Qualquer dúvida, estou à disposição.") + " Axia Suporte PME");
    return wa ? link(wa, "Cobrar") : null;
  }
  function renderFixas(box) {
    lista(box, "recorrentes", st.recorrentes, ["Nenhuma conta fixa", "Cadastre o que se repete todo mês: contador, internet, sistemas. O lançamento do mês é criado sozinho."], ["Conta", "Dia", "Valor", "Vigência", "Situação"], (r) => [dupla(r.descricao, [r.tipo === "pagar" ? "A pagar" : "A receber", r.entidadeNome, r.categoria].filter(Boolean).join(" · ")), el("td", { text: String(r.dia) }), el("td", { class: "num", text: moeda(r.valor) }), el("td", { text: br(r.inicio) + (r.fim ? " a " + br(r.fim) : "") }), el("td", {}, [etiqueta(r.ativo === false ? "Parada" : "Ativa", r.ativo === false ? "b-sem-dados" : "b-ok")])], abrirFixa, (r) => r.ativo === false);
  }
  function renderFluxo(box) {
    const h0 = hoje(), tb = el("tbody"), n = (v) => el("td", { class: "num", text: moeda(v) }), base = st.mesFin;
    for (let i = 0; i < 6; i++) { const ym = somarMeses(base, i), r = resumoMes(todos(), ym, h0, aliqDe), ent = r.recebido + r.receber, sai = r.pago + r.pagar, s = Math.round((ent - sai) * 100) / 100; tb.appendChild(el("tr", {}, [el("td", {}, [el("b", { text: nomeMes(ym) })]), n(ent), n(sai), el("td", { class: "num " + (s < 0 ? "fn-pag" : "fn-rec") }, [el("b", { text: moeda(s) })])])); }
    box.append(tabela(["Mês", "Entradas", "Saídas", "Resultado"], tb), el("p", { class: "muted small", text: "Soma o que já foi pago com o que está em aberto. Contratos e contas fixas entram até o próximo mês; os meses seguintes aparecem conforme são gerados." }));
  }
  function renderCategorias(box) {
    ["receber", "pagar"].forEach((t) => {
      const m = new Map(); todos().filter((l) => l.tipo === t && ((l.situacao === "pago" && l.pagoEm.slice(0, 7) === st.mesFin) || (l.situacao === "aberto" && l.vencimento.slice(0, 7) === st.mesFin))).forEach((l) => m.set(l.categoria || "Sem categoria", (m.get(l.categoria || "Sem categoria") || 0) + Math.round((l.situacao === "pago" ? l.valorPago : l.valor) * 100)));
      const total = [...m.values()].reduce((a, b) => a + b, 0), tb = el("tbody");
      [...m].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => tb.appendChild(el("tr", {}, [el("td", { text: k }), el("td", { class: "num", text: moeda(v / 100) }), el("td", { class: "num", text: Math.round((v / total) * 100) + "%" })])));
      box.appendChild(el("h3", { class: "fn-h", text: t === "receber" ? "Receitas do mês" : "Despesas do mês" }));
      box.appendChild(m.size ? tabela(["Categoria", "Valor", "Parte"], tb) : el("p", { class: "muted small", text: "Nada neste mês." }));
    });
  }
  function exportar(itens) {
    baixarCsv("octopus-contas-" + st.mesFin + ".csv", [["Tipo", "Descrição", "Cliente ou fornecedor", "Categoria", "Fixa ou variável", "Vencimento", "Valor", "Situação", "Data do pagamento", "Valor pago", "Forma", "Nota fiscal"]].concat(itens.map((l) => [l.tipo === "receber" ? "A receber" : "A pagar", l.descricao, l.entidadeNome || "", l.categoria || "", l.natureza === "fixa" ? "Fixa" : "Variável", br(l.vencimento), String(l.valor).replace(".", ","), l.situacao === "pago" ? "Pago" : "Em aberto", br(l.pagoEm), l.situacao === "pago" ? String(l.valorPago).replace(".", ",") : "", l.forma || "", l.nf || ""])));
  }

  /* ---------- lançamento ---------- */
  const cats = (tipo) => { const dl = $("fldlCategorias"); dl.textContent = ""; [...new Set((tipo === "receber" ? CAT_REC : CAT_PAG).concat(todos().filter((l) => l.tipo === tipo).map((l) => l.categoria)))].filter(Boolean).forEach((c) => dl.appendChild(el("option", { value: c }))); };
  function abrirLanc(id, tipo) {
    const l = id ? todos().find((x) => x.id === id) : null, t = l ? l.tipo : tipo;
    edLan = l; st.tipoLan = t;
    $("flTitulo").textContent = (l ? "" : "Nova conta ") + (t === "receber" ? (l ? "Conta a receber" : "a receber") : (l ? "Conta a pagar" : "a pagar"));
    opcoes($("fl_entidadeId"), entidades("", l && l.entidadeId), (l && l.entidadeId) || "");
    ["descricao", "categoria", "vencimento", "nf", "observacoes"].forEach((k) => { $("fl_" + k).value = (l && l[k]) || ""; });
    if (!l) $("fl_vencimento").value = hoje();
    $("fl_natureza").value = (l && l.natureza) || "variavel"; $("fl_valor").value = valorCampo(l && l.valor); $("fl_vezes").value = "1"; $("flBoxVezes").hidden = !!l;
    const pago = !!l && l.situacao === "pago"; $("fl_valor").disabled = pago; $("fl_vencimento").disabled = pago;
    cats(t); $("btnFlCancelar").hidden = !l || pago; $("btnFlCancelar").textContent = "Cancelar conta"; $("btnFlCancelar").dataset.ok = "";
    setMsg($("flMsg"), pago ? "Já foi " + (t === "receber" ? "recebida" : "paga") + ": para mudar valor ou data, use Desfazer na lista." : ""); $("dlgOcLanc").showModal();
  }
  async function salvarLanc(ev) {
    ev.preventDefault();
    const msg = $("flMsg"), v = (k) => $("fl_" + k).value.trim(), btn = $("btnFlSalvar"), e = st.entidades.find((x) => x.id === v("entidadeId")), n = edLan ? 1 : Math.round(Number(v("vezes")));
    const d = { descricao: v("descricao"), categoria: v("categoria"), natureza: v("natureza"), vencimento: v("vencimento"), valor: lerValor(v("valor")), nf: v("nf"), observacoes: v("observacoes"), entidadeId: e ? e.id : "", entidadeNome: e ? nomeEnt(e) : "" };
    if (!d.descricao) return setMsg(msg, "Informe a descrição.", true);
    if (!d.vencimento) return setMsg(msg, "Informe o vencimento.", true);
    if (!d.valor) return setMsg(msg, "Informe o valor.", true);
    if (!(n >= 1 && n <= 60)) return setMsg(msg, "As parcelas vão de 1 a 60.", true);
    btn.disabled = true;
    try {
      const lote = writeBatch(db);
      if (edLan) lote.set(doc(col("lancamentos"), edLan.id), Object.assign(d, carimbo(false)), { merge: true });
      else { const g = novoId("l"); for (let i = 0; i < n; i++) { const venc = maisMeses(d.vencimento, i); lote.set(doc(col("lancamentos"), g + "-" + (i + 1)), Object.assign({}, d, { tipo: st.tipoLan, vencimento: venc, descricao: d.descricao + (n > 1 ? " (" + (i + 1) + "/" + n + ")" : ""), situacao: "aberto", pagoEm: "", valorPago: 0, forma: "", aliq: st.tipoLan === "receber" ? aliquotaEm(cfg().aliquotas, venc)[d.categoria === "Revenda de produtos" ? "material" : "servico"] : null, origem: "manual", origemId: "" }, carimbo(true))); } }
      await lote.commit(); $("dlgOcLanc").close(); setMsg($("ocMsg"), d.descricao + (n > 1 ? ": " + n + " parcelas de " + moeda(d.valor) + " criadas." : " salvo."));
    } catch (err) { setMsg(msg, falha("salvar", err), true); }
    finally { btn.disabled = false; }
  }
  async function cancelarLanc() {
    const b = $("btnFlCancelar"), l = edLan; if (!l) return;
    if (b.dataset.ok !== l.id) { b.dataset.ok = l.id; b.textContent = "Confirmar cancelamento"; return setMsg($("flMsg"), "A conta sai das listas e dos totais.", true); }
    try { await setDoc(doc(col("lancamentos"), l.id), Object.assign({ situacao: "cancelado" }, carimbo(false)), { merge: true }); $("dlgOcLanc").close(); setMsg($("ocMsg"), "Conta cancelada."); }
    catch (err) { setMsg($("flMsg"), falha("cancelar", err), true); }
  }

  /* ---------- baixa ---------- */
  function abrirBaixa(l) {
    baixa = l; const rec = l.tipo === "receber";
    $("fbTitulo").textContent = rec ? "Registrar recebimento" : "Registrar pagamento"; $("fbDesc").textContent = l.descricao + " · " + moeda(l.valor);
    $("fb_data").value = hoje(); $("fb_valor").value = valorCampo(l.valor); opcoes($("fb_forma"), FORMAS.map((f) => [f, f]), l.forma || "Pix"); $("fb_resto").checked = true;
    restoBaixa(); setMsg($("fbMsg"), ""); $("dlgOcBaixa").showModal();
  }
  function restoBaixa() { const v = lerValor($("fb_valor").value), falta = v ? Math.round((baixa.valor - v) * 100) / 100 : 0; $("fbBoxResto").hidden = !(falta > 0); $("fbResto").textContent = "Deixar em aberto o que falta: " + moeda(falta); return falta; }
  async function salvarBaixa(ev) {
    ev.preventDefault();
    const l = baixa, v = lerValor($("fb_valor").value), data = $("fb_data").value, msg = $("fbMsg"), btn = $("btnFbSalvar");
    if (!v) return setMsg(msg, "Informe o valor.", true);
    if (!data || data > hoje()) return setMsg(msg, "Informe a data em que aconteceu, até hoje.", true);
    const falta = restoBaixa();
    btn.disabled = true;
    try {
      const lote = writeBatch(db), parcial = falta > 0 && $("fb_resto").checked;
      lote.set(doc(col("lancamentos"), l.id), Object.assign({ situacao: "pago", pagoEm: data, valorPago: v, forma: $("fb_forma").value }, parcial ? { valor: v } : {}, carimbo(false)), { merge: true });
      if (parcial) { const { id, criadoEm, ...r } = l; lote.set(doc(col("lancamentos"), novoId("l")), Object.assign(r, { descricao: l.descricao.replace(/ \(restante\)$/, "") + " (restante)", valor: falta, situacao: "aberto", pagoEm: "", valorPago: 0, forma: "" }, carimbo(true))); }
      await lote.commit(); $("dlgOcBaixa").close(); setMsg($("ocMsg"), (l.tipo === "receber" ? "Recebimento" : "Pagamento") + " de " + moeda(v) + " registrado.");
    } catch (err) { setMsg(msg, falha("registrar", err), true); }
    finally { btn.disabled = false; }
  }
  async function desfazer(l) {
    try { await setDoc(doc(col("lancamentos"), l.id), Object.assign({ situacao: "aberto", pagoEm: "", valorPago: 0 }, carimbo(false)), { merge: true }); setMsg($("ocMsg"), "A conta voltou para em aberto."); }
    catch (err) { setMsg($("ocMsg"), falha("desfazer", err), true); }
  }

  /* ---------- conta fixa ---------- */
  function abrirFixa(id) {
    const r = id ? st.recorrentes.find((x) => x.id === id) : null; edRec = r;
    $("frTitulo").textContent = r ? "Editar conta fixa" : "Nova conta fixa";
    $("fr_tipo").value = (r && r.tipo) || "pagar"; opcoes($("fr_entidadeId"), entidades("", r && r.entidadeId), (r && r.entidadeId) || "");
    ["descricao", "categoria", "inicio", "fim"].forEach((k) => { $("fr_" + k).value = (r && r[k]) || ""; });
    if (!r) $("fr_inicio").value = hoje();
    $("fr_dia").value = (r && r.dia) || 10; $("fr_valor").value = valorCampo(r && r.valor); $("fr_ativo").checked = !r || r.ativo !== false;
    cats($("fr_tipo").value); setMsg($("frMsg"), ""); $("dlgOcFixa").showModal();
  }
  async function salvarFixa(ev) {
    ev.preventDefault();
    const msg = $("frMsg"), v = (k) => $("fr_" + k).value.trim(), e = st.entidades.find((x) => x.id === v("entidadeId")), btn = $("btnFrSalvar");
    const d = { tipo: v("tipo"), descricao: v("descricao"), categoria: v("categoria"), inicio: v("inicio"), fim: v("fim"), dia: Math.round(Number(v("dia"))), valor: lerValor(v("valor")), ativo: $("fr_ativo").checked, entidadeId: e ? e.id : "", entidadeNome: e ? nomeEnt(e) : "" };
    if (!d.descricao || !d.valor || !d.inicio) return setMsg(msg, "Informe a descrição, o valor e o início.", true);
    if (!(d.dia >= 1 && d.dia <= 31)) return setMsg(msg, "O dia vai de 1 a 31.", true);
    if (d.fim && d.fim < d.inicio) return setMsg(msg, "O término precisa ser depois do início.", true);
    btn.disabled = true;
    try {
      const lote = writeBatch(db);
      d.geradoAte = edRec ? geradoAposEditar(edRec, d, edRec.ativo !== false, d.ativo, hoje()) : partida(d.inicio, d.dia, hoje());
      lote.set(doc(col("recorrentes"), edRec ? edRec.id : novoId("r")), Object.assign({}, d, carimbo(!edRec)), { merge: true });
      // Mudou o valor ou parou: vale para o que ainda vai vencer.
      if (edRec) futuros(edRec.id, "recorrente").forEach((l) => { if (!d.ativo || (d.fim && l.vencimento > d.fim)) lote.set(doc(col("lancamentos"), l.id), Object.assign({ situacao: "cancelado", canceladoAuto: true }, carimbo(false)), { merge: true }); else if (l.valor !== d.valor) lote.set(doc(col("lancamentos"), l.id), Object.assign({ valor: d.valor }, carimbo(false)), { merge: true }); });
      await lote.commit(); $("dlgOcFixa").close(); setMsg($("ocMsg"), d.descricao + " salvo.");
    } catch (err) { setMsg(msg, falha("salvar", err), true); }
    finally { btn.disabled = false; }
  }
  async function excluirContrato() {
    const c = edCtr, b = $("btnFcExcluir"), msg = $("fcMsg"); if (!c) return;
    try {
      const ls = (await getDocs(query(col("lancamentos"), where("origemId", "==", c.id)))).docs;
      if (ls.some((l) => l.data().situacao === "pago")) return setMsg(msg, "Este contrato já tem contas recebidas. Mude a situação para Encerrado.", true);
      if (b.dataset.ok !== c.id) { b.dataset.ok = c.id; b.textContent = "Confirmar exclusão"; return setMsg(msg, "Apaga o contrato e as contas dele em aberto. Não dá para desfazer.", true); }
      const lote = writeBatch(db); ls.forEach((l) => lote.delete(doc(col("lancamentos"), l.id))); lote.delete(doc(col("contratos"), c.id));
      await lote.commit(); $("dlgOcContrato").close(); setMsg($("ocMsg"), c.codigo + " excluído.");
    } catch (err) { setMsg(msg, falha("excluir", err), true); }
  }

  function ligarEventos() {
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on("formOcContrato", "submit", salvarContrato); on("btnFcReajustar", "click", reajustarContrato); on("btnFcRenovar", "click", renovar); on("btnFcExcluir", "click", excluirContrato);
    on("formOcLanc", "submit", salvarLanc); on("btnFlCancelar", "click", cancelarLanc);
    on("formOcBaixa", "submit", salvarBaixa); on("fb_valor", "input", restoBaixa);
    on("formOcFixa", "submit", salvarFixa); on("fr_tipo", "change", () => cats($("fr_tipo").value));
    on("btnFpGerar", "click", gerarParcelas); on("fpContrato", "click", contratoDoOrcamento);
    ["dlgOcContrato", "dlgOcLanc", "dlgOcBaixa", "dlgOcFixa", "dlgOcParcelas"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }
  return { escutarBase, escutarTudo, gerar, avisos, renderContratos, renderFinanceiro, abrirParcelas, pendente, temContas, ligarEventos };
}
