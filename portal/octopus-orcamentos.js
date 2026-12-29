// OCTOPUS, etapa O2 (28/12/2026): orçamentos e propostas da Axia, com PDF pela impressão do navegador ("Salvar como PDF").
//
//   octopus/axia/config/empresa -> { razao, fantasia, cnpj, ie, im, email, telefone, site, validadeDias, entradaPct, maxParcelas, minParcelar,
//                                    impostoModo: "incluso" | "somar", aliquotas: [{ desde (AAAA-MM-DD), servico (%), material (%) }] }
//   octopus/axia/contadores/orcamentos -> { valor }
//   octopus/axia/orcamentos/{id} -> { numero, codigo ("ORC-2026-001"), revisao, modelo: "orcamento" | "proposta", titulo, situacao, data, validadeDias, prazo,
//       clienteId, cliente: { nome, fantasia, documento, cidade, uf, email, telefone }, contato: { nome, cargo, email, telefone },
//       itens: [{ id, refId, grupo: "servico" | "material", nome, descricao, cobranca, unidade, qtd, preco, custo }],
//       descontoTipo: "valor" | "pct", desconto, impostoModo, aliqServico, aliqMaterial (% ou null = não informada),
//       pagamento: { plano: "projeto" | "combinar" | "texto", parcelas, texto }, condicoes (cópia das regras), apresentacao, objetivo,
//       etapas: [{ nome, entregas, prazo }], fora, observacoes, totais, enviadoEm, aprovadoEm, ... }
// O orçamento guarda cópia do cliente, dos preços e das alíquotas: o PDF sai igual mesmo que o cadastro mude depois.
// Este arquivo é público: os dados da empresa e dos clientes ficam só no banco.

export const SITUACOES_ORC = ["Rascunho", "Enviado", "Aprovado", "Recusado"];
const CLASSE = { Rascunho: "b-sem-dados", Enviado: "b-lento", Aprovado: "b-ok", Recusado: "b-fora", Vencido: "b-fora" };
const UN = { hora: "h", projeto: "projeto", mensal: "mês", unidade: "un" };
export const CONFIG_PADRAO = { fantasia: "Axia Suporte PME", validadeDias: 15, entradaPct: 50, maxParcelas: 3, minParcelar: 3000, impostoModo: "incluso", aliquotas: [] };

/* ---------- contas (em centavos, para não sobrar nem faltar) ---------- */
const cent = (v) => Math.round((Number(v) || 0) * 100);
const real = (c) => c / 100;
export const totalLinha = (i) => real(Math.round((Number(i.qtd) || 0) * cent(i.preco)));

/** Alíquota que vale na data: a de início mais recente que já começou. */
export function aliquotaEm(aliquotas, data) {
  const l = (aliquotas || []).filter((a) => a.desde && a.desde <= data).sort((a, b) => (a.desde < b.desde ? 1 : -1))[0];
  return { servico: l && l.servico !== null && l.servico !== undefined ? l.servico : null, material: l && l.material !== null && l.material !== undefined ? l.material : null };
}
/**
 * Totais do que se paga uma vez (unico) e por mês (mensal). Desconto só no valor único, dividido na proporção de material e serviço.
 * "incluso": o preço já contém o imposto, que só é mostrado à parte. "somar": o imposto entra por dentro, valor / (1 - alíquota).
 */
export function calcular(o) {
  const soma = (mensal, grupo) => (o.itens || []).filter((i) => (i.cobranca === "mensal") === mensal && i.grupo === grupo).reduce((s, i) => s + cent(totalLinha(i)), 0);
  const custo = (mensal) => (o.itens || []).filter((i) => (i.cobranca === "mensal") === mensal).reduce((s, i) => s + Math.round((Number(i.qtd) || 0) * cent(i.custo)), 0);
  const parte = (mensal) => {
    let mat = soma(mensal, "material"), ser = soma(mensal, "servico");
    const subtotal = mat + ser;
    let desc = 0;
    if (!mensal && subtotal) {
      desc = o.descontoTipo === "pct" ? Math.round(subtotal * Math.min(100, Math.max(0, Number(o.desconto) || 0)) / 100) : Math.min(subtotal, Math.max(0, cent(o.desconto)));
      const dm = Math.round(desc * mat / subtotal); mat -= dm; ser -= desc - dm;
    }
    const falta = (mat > 0 && (o.aliqMaterial === null || o.aliqMaterial === undefined)) || (ser > 0 && (o.aliqServico === null || o.aliqServico === undefined));
    const taxa = (v, a) => { const t = (Number(a) || 0) / 100; if (falta) return [v, 0]; if (o.impostoModo === "somar") return [v, Math.round(v / (1 - t)) - v]; const i = Math.round(v * t); return [v - i, i]; };
    const [ml, mi] = taxa(mat, o.aliqMaterial), [sl, si] = taxa(ser, o.aliqServico);
    const total = ml + mi + sl + si, c = custo(mensal);
    return { subtotal: real(subtotal), desconto: real(desc), material: real(ml), servico: real(sl), imposto: falta ? null : real(mi + si), total: real(total), custo: real(c), resultado: real(total - (falta ? 0 : mi + si) - c) };
  };
  return { unico: parte(false), mensal: parte(true) };
}
/** Entrada na aprovação e saldo; parcela só acima do mínimo. Os centavos que sobram vão na primeira parcela. */
export function parcelar(total, cond, parcelas) {
  const t = cent(total), entrada = Math.round(t * (Number(cond.entradaPct) || 0) / 100), saldo = t - entrada;
  const n = total > (Number(cond.minParcelar) || 0) ? Math.min(Math.max(1, Number(parcelas) || 1), Number(cond.maxParcelas) || 1) : 1;
  const base = Math.floor(saldo / n);
  return { entrada: real(entrada), saldo: real(saldo), n, valores: Array.from({ length: n }, (_, i) => real(i ? base : saldo - base * (n - 1))) };
}
export function somarDias(iso, n) { const [a, m, d] = String(iso).split("-").map(Number); return new Date(Date.UTC(a, m - 1, d + (Number(n) || 0))).toISOString().slice(0, 10); }
export const situacaoReal = (o, hoje) => (o.situacao === "Enviado" && somarDias(o.data, o.validadeDias) < hoje ? "Vencido" : o.situacao || "Rascunho");

export function criarOrcamentos(h) {
  const { db, fs, estado, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, whats, link, kpi, botao, carimbo, falha, etiqueta, campoBusca, seletor, lista, dupla, fin, semAcento, formatarDoc, formatarTel, limparDoc, documentoValido, render } = h;
  const { doc, setDoc, deleteDoc, runTransaction } = fs;
  const hojeIso = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const dataBr = (i) => (i ? i.split("-").reverse().join("/") : "");
  const num = (v) => (Number(v) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  const cfg = () => Object.assign({}, CONFIG_PADRAO, st.config.find((c) => c.id === "empresa") || {});
  let ed = null, ref = null; // orçamento em edição e o que está salvo

  /* ---------- lista ---------- */
  function renderLista(box) {
    const hoje = hojeIso(), aberto = st.orcamentos.filter((o) => situacaoReal(o, hoje) === "Enviado"), mes = hoje.slice(0, 7);
    const apr = st.orcamentos.filter((o) => o.situacao === "Aprovado" && String(o.aprovadoEm || "").startsWith(mes)), soma = (l) => l.reduce((s, o) => s + ((o.totais && o.totais.unico.total) || 0), 0);
    const fechados = st.orcamentos.filter((o) => o.situacao === "Aprovado" || o.situacao === "Recusado"), ok = fechados.filter((o) => o.situacao === "Aprovado").length;
    box.appendChild(el("div", { class: "kpis" }, [kpi("AGUARDANDO RESPOSTA", String(aberto.length), moeda(soma(aberto))), kpi("APROVADOS NO MÊS", String(apr.length), moeda(soma(apr))), kpi("APROVAÇÃO", fechados.length ? Math.round((ok / fechados.length) * 100) + "%" : "—", "dos respondidos")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Orçamento", "pill-btn btn-primary sq-btn", () => novo("orcamento")), botao("+ Proposta de projeto", "pill-btn btn-ghost", () => novo("proposta"))]));
    if (!cfg().cnpj && st.carregou.config) box.appendChild(el("p", { class: "msg err", text: "Preencha a aba Dados da Axia antes de enviar o primeiro orçamento." }));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar por número, cliente ou título..."), seletor("Situação do orçamento", "sitOrc", [["", "Todas as situações"]].concat(SITUACOES_ORC.concat("Vencido").map((s) => [s, s])))]));
    const b = semAcento(st.busca), itens = st.orcamentos.filter((o) => (!st.sitOrc || situacaoReal(o, hoje) === st.sitOrc) && (!b || semAcento([o.codigo, o.titulo, o.cliente && o.cliente.nome, o.cliente && o.cliente.fantasia].join(" ")).includes(b))).sort((x, y) => (y.numero || 0) - (x.numero || 0));
    lista(box, "orcamentos", itens, ["Nenhum orçamento ainda", "Use + Orçamento para o dia a dia ou + Proposta de projeto para sistemas e sites, com capa, etapas e condições."], ["Número", "Cliente", "Valor", "Situação", "Ações"], (o) => {
      const s = situacaoReal(o, hoje), t = o.totais || { unico: {}, mensal: {} };
      return [dupla(o.codigo + (o.revisao ? " rev. " + o.revisao : ""), dataBr(o.data) + " · " + (o.modelo === "proposta" ? "Proposta" : "Orçamento")), dupla(nomeEnt(o.cliente), o.titulo),
        dupla(t.unico.total || !t.mensal.total ? moeda(t.unico.total) : moeda(t.mensal.total) + "/mês", t.unico.total && t.mensal.total ? "+ " + moeda(t.mensal.total) + "/mês" : "", "num"),
        el("td", {}, [etiqueta(s, CLASSE[s])]), el("td", { class: "oc-acoes" }, [botao(o.situacao === "Aprovado" ? "Ver" : "Editar", "lnk-btn", () => abrir(o.id)), botao("PDF", "lnk-btn", () => imprimir(o)), botao("Duplicar", "lnk-btn", () => duplicar(o)), fin.pendente(o) ? botao("Gerar contas", "lnk-btn", () => fin.abrirParcelas(o)) : null])];
    }, abrir, (o) => o.situacao === "Recusado");
  }

  /* ---------- editor ---------- */
  function base(modelo) {
    const c = cfg(), hoje = hojeIso(), a = aliquotaEm(c.aliquotas, hoje);
    return { modelo, titulo: "", situacao: "Rascunho", data: hoje, validadeDias: c.validadeDias, prazo: "", clienteId: "", contatoId: "", itens: [], descontoTipo: "valor", desconto: 0, impostoModo: c.impostoModo, aliqServico: a.servico, aliqMaterial: a.material,
      pagamento: { plano: modelo === "proposta" ? "projeto" : "combinar", parcelas: c.maxParcelas, texto: "" }, condicoes: { entradaPct: c.entradaPct, maxParcelas: c.maxParcelas, minParcelar: c.minParcelar },
      apresentacao: "", objetivo: "", etapas: [], fora: "", observacoes: "", revisao: 0 };
  }
  const copia = (o) => JSON.parse(JSON.stringify(o, (k, v) => (["criadoEm", "atualizadoEm"].includes(k) ? undefined : v)));
  function novo(modelo) { ref = null; ed = base(modelo); if (modelo === "proposta") ed.etapas.push({ nome: "", entregas: "", prazo: "" }); mostrar(); }
  function abrir(id) { const o = st.orcamentos.find((x) => x.id === id); if (!o) return; ref = o; ed = Object.assign(base(o.modelo), copia(o)); mostrar(); }
  function duplicar(o) {
    const n = Object.assign(base(o.modelo), copia(o)), b = base(o.modelo);
    ["id", "numero", "codigo", "enviadoEm", "aprovadoEm", "recusadoEm", "totais", "faturado", "atualizadoPor"].forEach((k) => delete n[k]);
    // Cópia nova: data, validade, alíquotas e condições de hoje; os preços são os do original.
    Object.assign(n, { situacao: "Rascunho", revisao: 0, data: b.data, validadeDias: b.validadeDias, aliqServico: b.aliqServico, aliqMaterial: b.aliqMaterial, condicoes: b.condicoes });
    ref = null; ed = n; mostrar();
    setMsg($("oqMsg"), "Cópia de " + o.codigo + ". Confira os preços e salve.");
  }
  const travado = () => !!ref && ref.situacao === "Aprovado";
  function mostrar() {
    $("oqTitulo").textContent = (ed.codigo ? ed.codigo + " · " : ed.modelo === "proposta" ? "Nova " : "Novo ") + (ed.modelo === "proposta" ? "proposta de projeto" : "orçamento");
    const sc = $("oq_clienteId"); sc.textContent = "";
    sc.appendChild(el("option", { value: "", text: "Escolha o cliente" }));
    st.entidades.filter((e) => (e.cliente && e.situacao !== "Inativo") || e.id === ed.clienteId).forEach((e) => sc.appendChild(el("option", { value: e.id, text: nomeEnt(e) + (e.situacao === "Prospecto" ? " (prospecto)" : "") })));
    sc.value = ed.clienteId; if (sc.selectedIndex < 0) sc.value = "";
    contatos();
    ["titulo", "data", "validadeDias", "prazo", "apresentacao", "objetivo", "fora", "observacoes", "descontoTipo", "impostoModo", "situacao"].forEach((k) => { $("oq_" + k).value = ed[k] === undefined || ed[k] === null ? "" : ed[k]; });
    $("oq_desconto").value = ed.descontoTipo === "pct" ? (ed.desconto ? num(ed.desconto) : "") : valorCampo(ed.desconto);
    $("oq_plano").value = ed.pagamento.plano; $("oq_pagTexto").value = ed.pagamento.texto || "";
    const sp = $("oq_parcelas"); sp.textContent = "";
    for (let i = 1; i <= Math.max(1, ed.condicoes.maxParcelas); i++) sp.appendChild(el("option", { value: String(i), text: i + "x" }));
    sp.value = String(Math.min(ed.pagamento.parcelas || 1, ed.condicoes.maxParcelas));
    document.querySelectorAll("#dlgOcOrc [data-proposta]").forEach((n) => { n.hidden = ed.modelo !== "proposta"; });
    opcoesItens(); linhas(); etapas(); totais();
    document.querySelectorAll("#dlgOcOrc fieldset[data-trava]").forEach((f) => { f.disabled = travado(); });
    $("btnOqExcluir").hidden = !ref || ref.situacao !== "Rascunho"; $("btnOqExcluir").textContent = "Excluir"; $("btnOqExcluir").dataset.ok = "";
    setMsg($("oqMsg"), travado() ? "Orçamento aprovado: o conteúdo não muda mais. Para alterar, use Duplicar na lista." : "");
    if (!$("dlgOcOrc").open) $("dlgOcOrc").showModal();
    $("dlgOcOrc").scrollTop = 0;
  }
  function contatos() {
    const s = $("oq_contatoId"), e = st.entidades.find((x) => x.id === $("oq_clienteId").value), l = (e && e.contatos) || [];
    s.textContent = "";
    s.appendChild(el("option", { value: "", text: l.length ? "Sem contato específico" : "Nenhum contato no cadastro" }));
    l.forEach((k) => s.appendChild(el("option", { value: k.id, text: k.nome + (k.cargo ? " · " + k.cargo : "") })));
    const p = l.find((k) => k.id === ed.contatoId) || (!ref && l.find((k) => k.principal));
    s.value = p ? p.id : "";
  }
  function opcoesItens() {
    const s = $("oqAdd"); s.textContent = "";
    s.appendChild(el("option", { value: "", text: "+ Adicionar do cadastro..." }));
    const grupo = (rotulo, itens) => { if (itens.length) { const g = el("optgroup", { label: rotulo }); itens.forEach(([v, t]) => g.appendChild(el("option", { value: v, text: t }))); s.appendChild(g); } };
    grupo("Serviços", st.servicos.filter((i) => i.ativo !== false).map((i) => ["s:" + i.id, i.nome + " · " + moeda(i.preco) + "/" + (UN[i.cobranca] || "un")]));
    grupo("Produtos para revenda", st.produtos.filter((p) => p.finalidade === "revenda" && p.ativo !== false).map((p) => ["p:" + p.id, p.nome + " · " + moeda((p.revenda || {}).preco) + "/" + ((p.revenda || {}).unidade || "un")]));
  }
  function adicionar(v) {
    const id = v.slice(2);
    if (v[0] === "s") { const i = st.servicos.find((x) => x.id === id); if (i) ed.itens.push({ id: novoId("l"), refId: id, grupo: "servico", nome: i.nome, descricao: i.descricao || "", cobranca: i.cobranca, unidade: UN[i.cobranca] || "un", qtd: 1, preco: i.preco || 0, custo: i.custo || 0 }); }
    else if (v[0] === "p") { const p = st.produtos.find((x) => x.id === id), r = (p && p.revenda) || {}; if (p) ed.itens.push({ id: novoId("l"), refId: id, grupo: "material", nome: [p.nome, p.marca, p.modelo].filter(Boolean).join(" "), descricao: p.descricao || "", cobranca: "unidade", unidade: r.unidade || "un", qtd: 1, preco: r.preco || 0, custo: r.custo || 0 }); }
    else ed.itens.push({ id: novoId("l"), refId: "", grupo: v === "am" ? "material" : "servico", nome: "", descricao: "", cobranca: "unidade", unidade: "un", qtd: 1, preco: 0, custo: 0 });
    linhas(); totais();
  }
  function campo(rotulo, valor, mudar, attrs, area) {
    const i = el(area ? "textarea" : "input", Object.assign(area ? { rows: "2", maxlength: "2000" } : { type: "text", maxlength: "160", autocomplete: "off" }, attrs || {}));
    i.value = valor;
    i.addEventListener("input", () => { mudar(i.value, i); totais(); });
    return el("label", { class: "f-field" }, [el("span", { text: rotulo }), i]);
  }
  /** Número digitado: guarda o valor ou null e marca o campo, para não salvar conta errada. */
  const numero = (obj, k) => (v, i) => { const n = lerValor(v); obj[k] = n; i.setAttribute("aria-invalid", n === null ? "true" : "false"); };
  function linhas() {
    const box = $("oqItens"); box.textContent = "";
    if (!ed.itens.length) box.appendChild(el("p", { class: "muted small", text: "Nenhum item. Escolha no cadastro ou inclua um item avulso." }));
    ed.itens.forEach((i, k) => {
      const mover = (d) => { const o = ed.itens.splice(k, 1)[0]; ed.itens.splice(k + d, 0, o); linhas(); };
      const tipo = el("select", { "aria-label": "Tipo e cobrança do item" });
      [["servico|unidade", "Serviço"], ["servico|hora", "Serviço por hora"], ["servico|projeto", "Serviço por projeto"], ["servico|mensal", "Serviço mensal"], ["material|unidade", "Material"], ["material|mensal", "Material mensal"]].forEach(([v, t]) => tipo.appendChild(el("option", { value: v, text: t })));
      tipo.value = i.grupo + "|" + i.cobranca;
      tipo.addEventListener("change", () => { [i.grupo, i.cobranca] = tipo.value.split("|"); if (i.grupo === "servico" || i.cobranca === "mensal") i.unidade = UN[i.cobranca]; linhas(); totais(); });
      box.appendChild(el("div", { class: "oc-contato oq-item", role: "group", "aria-label": "Item " + (k + 1) }, [
        el("div", { class: "oq-l1" }, [campo("Item " + (k + 1), i.nome, (v) => { i.nome = v; }), el("label", { class: "f-field" }, [el("span", { text: "Tipo" }), tipo])]),
        campo("Descrição (sai no PDF)", i.descricao, (v) => { i.descricao = v; }, null, true),
        el("div", { class: "oq-l2" }, [campo("Quantidade", num(i.qtd), numero(i, "qtd"), { inputmode: "decimal" }), campo("Unidade", i.unidade, (v) => { i.unidade = v; }, { maxlength: "10" }), campo("Preço (R$)", valorCampo(i.preco), numero(i, "preco"), { inputmode: "decimal" }),
          campo("Custo (só você vê)", valorCampo(i.custo), numero(i, "custo"), { inputmode: "decimal" }), el("div", { class: "f-field" }, [el("span", { text: "Total" }), el("b", { class: "oq-tot", "data-linha": i.id, text: moeda(totalLinha(i)) })])]),
        el("div", { class: "oc-contato-pe" }, [k ? botao("Subir", "lnk-btn", () => mover(-1)) : null, k < ed.itens.length - 1 ? botao("Descer", "lnk-btn", () => mover(1)) : null, botao("Remover", "lnk-btn danger", () => { ed.itens.splice(k, 1); linhas(); totais(); })])
      ]));
    });
  }
  function etapas() {
    const box = $("oqEtapas"); box.textContent = "";
    ed.etapas.forEach((e, k) => box.appendChild(el("div", { class: "oc-contato" }, [
      el("div", { class: "oq-l1" }, [campo("Etapa " + (k + 1), e.nome, (v) => { e.nome = v; }), campo("Prazo", e.prazo, (v) => { e.prazo = v; }, { maxlength: "60", placeholder: "2 semanas" })]),
      campo("Entregas (uma por linha)", e.entregas, (v) => { e.entregas = v; }, { rows: "3" }, true),
      el("div", { class: "oc-contato-pe" }, [botao("Remover", "lnk-btn danger", () => { ed.etapas.splice(k, 1); etapas(); })])
    ])));
  }
  function lerTela() {
    ["titulo", "data", "prazo", "apresentacao", "objetivo", "fora", "observacoes", "descontoTipo", "impostoModo", "situacao", "clienteId", "contatoId"].forEach((k) => { ed[k] = $("oq_" + k).value.trim(); });
    ed.validadeDias = Math.max(1, Math.round(Number($("oq_validadeDias").value) || 0));
    ed.desconto = lerValor($("oq_desconto").value);
    ed.pagamento = { plano: $("oq_plano").value, parcelas: Number($("oq_parcelas").value) || 1, texto: $("oq_pagTexto").value.trim() };
  }
  function totais() {
    lerTela();
    if (!travado() && ed.data && (!ref || ref.data !== ed.data)) { const a = aliquotaEm(cfg().aliquotas, ed.data); ed.aliqServico = a.servico; ed.aliqMaterial = a.material; }
    ed.itens.forEach((i) => { const n = document.querySelector('#oqItens [data-linha="' + i.id + '"]'); if (n) n.textContent = moeda(totalLinha(i)); });
    const t = calcular(ed), box = $("oqTotais"); box.textContent = "";
    const bloco = (titulo, p) => {
      if (!p.subtotal) return;
      const l = (r, v, c) => el("div", { class: "oq-tl " + (c || "") }, [el("span", { text: r }), el("b", { text: v })]);
      box.appendChild(el("div", { class: "oq-bloco" }, [el("h3", { text: titulo }), p.desconto ? l("Desconto", "- " + moeda(p.desconto)) : null, p.material ? l("Materiais", moeda(p.material)) : null, p.servico ? l("Serviços", moeda(p.servico)) : null,
        l("Impostos", p.imposto === null ? "alíquota não informada" : moeda(p.imposto)), l("Total", moeda(p.total), "forte"), l("Seu resultado (não sai no PDF)", moeda(p.resultado), p.resultado < 0 ? "ruim" : "leve")]));
    };
    bloco("Valor único", t.unico); bloco("Por mês", t.mensal);
    if (!t.unico.subtotal && !t.mensal.subtotal) box.appendChild(el("p", { class: "muted small", text: "Os totais aparecem quando houver itens com preço." }));
    $("oqPagPrevia").textContent = textoPagamento(ed, t).join(" ");
    $("oqBoxParcelas").hidden = ed.pagamento.plano !== "projeto" || t.unico.total <= ed.condicoes.minParcelar;
    $("oqBoxPagTexto").hidden = ed.pagamento.plano !== "texto";
  }
  function textoPagamento(o, t) {
    const l = [], p = o.pagamento || {};
    if (p.plano === "texto" && p.texto) l.push(p.texto);
    else if (p.plano === "projeto" && t.unico.total) {
      const c = parcelar(t.unico.total, o.condicoes, p.parcelas);
      l.push(o.condicoes.entradaPct + "% na aprovação: " + moeda(c.entrada) + ".");
      l.push(c.n === 1 ? "Saldo de " + moeda(c.saldo) + " na entrega." : "Saldo de " + moeda(c.saldo) + " em até " + c.n + "x: " + (c.valores[0] === c.valores[1] ? c.n + " parcelas de " + moeda(c.valores[0]) : "1ª de " + moeda(c.valores[0]) + " e as demais de " + moeda(c.valores[1])) + ".");
    } else if (t.unico.total || !t.mensal.total) l.push("Forma de pagamento a combinar.");
    if (t.mensal.total) l.push("Mensalidade de " + moeda(t.mensal.total) + ", conforme contrato.");
    return l;
  }
  const conteudo = (o) => JSON.stringify(["modelo", "titulo", "data", "validadeDias", "prazo", "clienteId", "contatoId", "itens", "descontoTipo", "desconto", "impostoModo", "aliqServico", "aliqMaterial", "pagamento", "apresentacao", "objetivo", "etapas", "fora", "observacoes"].map((k) => o[k]));
  const cano = (o) => JSON.stringify(JSON.parse(conteudo(o)), (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

  async function salvar(imprimirDepois) {
    const msg = $("oqMsg"), btns = [$("btnOqSalvar"), $("btnOqPdf")];
    lerTela();
    const hoje = hojeIso(), erro = (t) => setMsg(msg, t, true);
    if (!travado()) {
      const e = st.entidades.find((x) => x.id === ed.clienteId);
      if (!e) return erro("Escolha o cliente.");
      if (!ed.titulo) return erro("Informe o título, por exemplo: Rede e Wi-Fi da loja.");
      if (!ed.data) return erro("Informe a data.");
      ed.itens = ed.itens.filter((i) => i.nome.trim() || i.preco || i.descricao.trim());
      if (!ed.itens.length) return erro("Inclua pelo menos um item.");
      const ruim = ed.itens.findIndex((i) => !i.nome.trim() || i.qtd === null || i.preco === null || i.custo === null || !(i.qtd > 0));
      if (ruim >= 0) return erro("Confira o nome, a quantidade e os valores do item " + (ruim + 1) + ".");
      if (ed.desconto === null || (ed.descontoTipo === "pct" && ed.desconto > 100)) return erro("Desconto inválido.");
      if (ed.pagamento.plano === "texto" && !ed.pagamento.texto) return erro("Escreva a forma de pagamento.");
      ed.etapas = ed.etapas.filter((x) => x.nome.trim() || x.entregas.trim());
      const k = (e.contatos || []).find((x) => x.id === ed.contatoId), en = e.endereco || {};
      ed.cliente = { nome: e.nome || "", fantasia: e.fantasia || "", documento: e.documento || "", cidade: en.cidade || "", uf: en.uf || "", email: e.email || "", telefone: e.telefone || "" };
      ed.contato = k ? { nome: k.nome || "", cargo: k.cargo || "", email: k.email || "", telefone: k.telefone || "" } : null;
      ed.totais = calcular(ed);
      if (ref && ref.situacao === "Enviado" && cano(ed) !== cano(Object.assign(base(ref.modelo), copia(ref)))) ed.revisao = (ref.revisao || 0) + 1;
    }
    if (ed.situacao !== (ref ? ref.situacao : "Rascunho")) { const c = { Enviado: "enviadoEm", Aprovado: "aprovadoEm", Recusado: "recusadoEm" }[ed.situacao]; if (c) ed[c] = hoje; }
    if (travado() && ed.situacao !== "Aprovado" && fin.temContas(ref)) return erro("Este orçamento já gerou contas a receber ou contrato. Cancele-os antes de mudar a situação.");
    const aprovou = ed.situacao === "Aprovado" && !travado();
    btns.forEach((b) => { b.disabled = true; });
    try {
      if (!ref) {
        const c = doc(col("contadores"), "orcamentos");
        ed.numero = await runTransaction(db, async (tx) => {
          const s = await tx.get(c), v = Math.max(s.exists() ? s.data().valor || 0 : 0, st.orcamentos.reduce((m, o) => Math.max(m, o.numero || 0), 0)) + 1;
          tx.set(c, { valor: v, atualizadoPor: estado.email }); return v;
        });
        ed.codigo = (ed.modelo === "proposta" ? "PROP-" : "ORC-") + ed.data.slice(0, 4) + "-" + String(ed.numero).padStart(3, "0");
        ed.id = novoId("o");
      }
      const { id, ...dados } = ed;
      await setDoc(doc(col("orcamentos"), id), Object.assign({}, travado() ? { situacao: ed.situacao, aprovadoEm: ed.aprovadoEm || "", enviadoEm: ed.enviadoEm || "", recusadoEm: ed.recusadoEm || "", faturado: ed.situacao === "Aprovado" && !!ref.faturado } : dados, carimbo(!ref)), { merge: true });
      const salvo = copia(ed);
      $("dlgOcOrc").close(); ref = null;
      setMsg($("ocMsg"), salvo.codigo + " salvo.");
      if (imprimirDepois) imprimir(salvo);
      else if (aprovou) fin.abrirParcelas(salvo);
    } catch (err) { erro(falha("salvar", err)); }
    finally { btns.forEach((b) => { b.disabled = false; }); }
  }
  async function excluir() {
    const b = $("btnOqExcluir");
    if (!ref || ref.situacao !== "Rascunho") return;
    if (b.dataset.ok !== ref.id) { b.dataset.ok = ref.id; b.textContent = "Confirmar exclusão"; return setMsg($("oqMsg"), "O número " + ref.codigo + " não será usado de novo.", true); }
    try { await deleteDoc(doc(col("orcamentos"), ref.id)); $("dlgOcOrc").close(); setMsg($("ocMsg"), ref.codigo + " excluído."); }
    catch (err) { setMsg($("oqMsg"), falha("excluir", err), true); }
  }

  /* ---------- PDF ---------- */
  /** Texto livre: linhas com "-" viram lista; o resto, parágrafos. */
  function texto(t) {
    const f = document.createDocumentFragment(); let ul = null;
    String(t || "").split("\n").map((x) => x.trim()).filter(Boolean).forEach((x) => {
      if (/^[-•*]\s+/.test(x)) { if (!ul) { ul = el("ul"); f.appendChild(ul); } ul.appendChild(el("li", { text: x.replace(/^[-•*]\s+/, "") })); } else { ul = null; f.appendChild(el("p", { text: x })); }
    });
    return f;
  }
  function logo() {
    const o = document.querySelector(".p-side-logo"), n = el("div", { class: "oq-logo" });
    if (o) [...o.children].forEach((c) => n.appendChild(c.cloneNode(true)));
    // Na impressão o menu some; com o id repetido, o degradê apontaria para o logo escondido.
    n.querySelectorAll("[id]").forEach((x) => { const a = x.id, b = a + "-pdf"; x.id = b; n.querySelectorAll("*").forEach((y) => [...y.attributes].forEach((t) => { if (t.value.includes("#" + a)) y.setAttribute(t.name, t.value.split("#" + a).join("#" + b)); })); });
    return n;
  }
  function documento(o) {
    const c = cfg(), t = calcular(o), cli = o.cliente || {}, prop = o.modelo === "proposta", d = el("article", { class: "oq-doc" + (prop ? " oq-prop" : "") });
    const sec = (titulo, filhos, classe) => el("section", { class: classe || "" }, [el("h2", { text: titulo })].concat(filhos));
    const ate = dataBr(somarDias(o.data, o.validadeDias)), codigo = o.codigo + (o.revisao ? " · revisão " + o.revisao : "");
    const linhasCli = [cli.nome && cli.fantasia && cli.nome !== cli.fantasia ? cli.nome : "", [formatarDoc(cli.documento), [cli.cidade, cli.uf].filter(Boolean).join("/")].filter(Boolean).join(" · "), o.contato ? "A/C " + [o.contato.nome, o.contato.cargo].filter(Boolean).join(", ") : ""].filter(Boolean);
    const valor = t.unico.total ? moeda(t.unico.total) : moeda(t.mensal.total) + "/mês";
    if (prop) {
      d.appendChild(el("header", { class: "oq-capa" }, [logo(), el("div", { class: "oq-capa-m" }, [el("span", { class: "oq-tag", text: "PROPOSTA DE PROJETO" }), el("h1", { text: o.titulo }), el("p", { text: "Preparada para " + (nomeEnt(cli) || "") })]),
        el("div", { class: "oq-kpis" }, [["Investimento", valor], t.unico.total && t.mensal.total ? ["Mensalidade", moeda(t.mensal.total)] : null, o.prazo ? ["Prazo", o.prazo] : null, ["Válida até", ate]].filter(Boolean).map(([r, v]) => el("div", {}, [el("b", { text: v }), el("span", { text: r })]))),
        el("p", { class: "oq-capa-p", text: codigo + " · " + dataBr(o.data) })]));
    } else {
      d.appendChild(el("header", { class: "oq-topo" }, [logo(), el("div", {}, [el("span", { class: "oq-tag", text: "ORÇAMENTO" }), el("b", { text: codigo }), el("span", { text: "Emitido em " + dataBr(o.data) }), el("span", { text: "Válido até " + ate })])]));
      d.appendChild(el("h1", { text: o.titulo }));
    }
    d.appendChild(el("div", { class: "oq-partes" }, [
      el("div", {}, [el("h3", { text: "Cliente" }), el("b", { text: nomeEnt(cli) })].concat(linhasCli.map((x) => el("span", { text: x })))),
      el("div", {}, [el("h3", { text: "Fornecedor" }), el("b", { text: c.razao || c.fantasia })].concat([c.cnpj ? "CNPJ " + formatarDoc(c.cnpj) : "", [c.ie ? "IE " + c.ie : "", c.im ? "IM " + c.im : ""].filter(Boolean).join(" · "), [c.email, formatarTel(c.telefone)].filter(Boolean).join(" · ")].filter(Boolean).map((x) => el("span", { text: x }))))]));
    if (o.apresentacao) d.appendChild(sec(prop ? "Apresentação" : "Sobre este orçamento", [texto(o.apresentacao)]));
    if (prop && o.objetivo) d.appendChild(sec("Objetivo do projeto", [texto(o.objetivo)]));
    if (prop && (o.etapas || []).length) d.appendChild(sec("Etapas e prazos", [el("div", { class: "oq-etapas" }, o.etapas.map((e, i) => el("div", { class: "oq-etapa" }, [el("i", { text: String(i + 1) }), el("div", {}, [el("div", { class: "oq-et" }, [el("b", { text: e.nome }), e.prazo ? el("span", { text: e.prazo }) : null]),
      el("ul", {}, String(e.entregas || "").split("\n").map((x) => x.replace(/^\s*[-•*]\s+/, "").trim()).filter(Boolean).map((x) => el("li", { text: x })))])])))]));
    const tabela = (itens) => el("table", {}, [el("thead", {}, [el("tr", {}, ["Item", "Qtd.", "Valor unitário", "Total"].map((x, i) => el("th", { class: i ? "n" : null, text: x })))]),
      el("tbody", {}, itens.map((i) => el("tr", {}, [el("td", {}, [el("b", { text: i.nome }), i.descricao ? el("div", { class: "oq-desc" }, [texto(i.descricao)]) : null]), el("td", { class: "n", text: num(i.qtd) + " " + (i.unidade || "") }), el("td", { class: "n", text: moeda(i.preco) }), el("td", { class: "n", text: moeda(totalLinha(i)) })])))]);
    const resumo = (p, rotulo) => el("div", { class: "oq-resumo" }, [p.desconto ? ["Subtotal", moeda(p.subtotal)] : null, p.desconto ? ["Desconto", "- " + moeda(p.desconto)] : null, p.material ? ["Materiais", moeda(p.material)] : null, p.servico ? ["Serviços", moeda(p.servico)] : null, p.imposto !== null ? ["Impostos (estimativa)", moeda(p.imposto)] : null].filter(Boolean).map(([r, v]) => el("div", {}, [el("span", { text: r }), el("b", { text: v })]))
      .concat(el("div", { class: "t" }, [el("span", { text: rotulo }), el("b", { text: moeda(p.total) })])));
    const inv = [];
    const grupo = (f, r) => { const l = o.itens.filter(f); if (l.length) inv.push(el("h3", { text: r }), tabela(l)); };
    grupo((i) => i.cobranca !== "mensal" && i.grupo === "servico", "Serviços"); grupo((i) => i.cobranca !== "mensal" && i.grupo === "material", "Materiais");
    if (t.unico.subtotal) inv.push(resumo(t.unico, "Total"));
    grupo((i) => i.cobranca === "mensal", "Valores mensais");
    if (t.mensal.subtotal) inv.push(resumo(t.mensal, "Total por mês"));
    const imp = (t.unico.subtotal && t.unico.imposto !== null) || (t.mensal.subtotal && t.mensal.imposto !== null);
    if (imp) inv.push(el("p", { class: "oq-nota", text: (o.impostoModo === "somar" ? "Nos itens, os valores estão sem impostos; eles aparecem somados no total." : "Os valores dos itens já incluem os impostos, separados no resumo para sua conferência.") + " Empresa optante pelo Simples Nacional: valor estimado pela alíquota atual." }));
    d.appendChild(sec("Investimento", inv, "oq-inv"));
    const pag = textoPagamento(o, t), secPag = sec("Pagamento", pag.length === 1 ? [el("p", { text: pag[0] })] : [el("ul", {}, pag.map((x) => el("li", { text: x })))], "junto");
    if (o.prazo && !prop) d.appendChild(el("div", { class: "oq-dois junto" }, [sec("Prazo", [texto(o.prazo)]), secPag])); else d.appendChild(secPag);
    if (prop && o.fora) d.appendChild(sec("Fora do escopo", [texto(o.fora)], "junto"));
    if (o.observacoes) d.appendChild(sec("Observações", [texto(o.observacoes)], "junto"));
    d.appendChild(el("section", { class: "oq-aceite junto" }, [el("h2", { text: "Aceite" }), el("p", { text: "De acordo com " + (prop ? "a proposta " : "o orçamento ") + codigo + ", no valor de " + valor + (t.unico.total && t.mensal.total ? " mais " + moeda(t.mensal.total) + " por mês" : "") + "." }),
      el("div", { class: "oq-ass" }, [el("div", {}, [el("span", { text: nomeEnt(cli) }), el("small", { text: "Nome, assinatura e data" })]), el("div", {}, [el("span", { text: c.razao || c.fantasia }), el("small", { text: "Assinatura e data" })])]),
      el("footer", { text: [c.fantasia, c.site, c.email, formatarTel(c.telefone)].filter(Boolean).join(" · ") })]));
    return d;
  }
  function imprimir(o) {
    if (!cfg().cnpj) { setMsg($("ocMsg"), "Preencha a aba Dados da Axia: eles saem no PDF.", true); return; }
    let area = $("areaImpressao");
    if (!area) { area = el("div", { id: "areaImpressao" }); document.body.appendChild(area); }
    area.textContent = ""; area.appendChild(documento(o));
    document.body.classList.add("imprimindo");
    const antes = document.title;
    document.title = (o.codigo + (o.revisao ? " rev" + o.revisao : "") + " - " + nomeEnt(o.cliente)).replace(/[\\/:*?"<>|]+/g, " ");
    const fim = () => { document.body.classList.remove("imprimindo"); document.title = antes; window.removeEventListener("afterprint", fim); };
    window.addEventListener("afterprint", fim);
    setTimeout(() => { window.print(); setTimeout(fim, 1500); }, 150);
    const k = o.contato || {}, tel = k.telefone || (o.cliente || {}).telefone, mail = k.email || (o.cliente || {}).email, t = calcular(o);
    const m = "Olá" + (k.nome ? ", " + k.nome.split(" ")[0] : "") + "! Segue " + (o.modelo === "proposta" ? "a proposta " : "o orçamento ") + o.codigo + " (" + o.titulo + "), no valor de " + (t.unico.total ? moeda(t.unico.total) : moeda(t.mensal.total) + " por mês") + ", válido até " + dataBr(somarDias(o.data, o.validadeDias)) + ". Fico à disposição.";
    const msg = $("ocMsg"), wa = whats(tel, m);
    setMsg(msg, "Na janela de impressão, escolha \"Salvar como PDF\". Depois anexe o arquivo: ");
    if (wa) msg.appendChild(link(wa, "abrir WhatsApp"));
    if (mail) msg.appendChild(link("mailto:" + encodeURIComponent(mail) + "?subject=" + encodeURIComponent(o.codigo + " - " + o.titulo) + "&body=" + encodeURIComponent(m), "abrir e-mail"));
  }

  /* ---------- dados da Axia ---------- */
  const C_TXT = ["razao", "fantasia", "cnpj", "ie", "im", "email", "telefone", "site"], C_NUM = ["validadeDias", "entradaPct", "maxParcelas"];
  function renderConfig(box) {
    if (!st.carregou.config) { box.appendChild(el("p", { class: "muted", text: "Carregando..." })); return; }
    const c = cfg(), f = el("form", { class: "p-card", novalidate: true }), v = {}, msg = el("p", { class: "msg", role: "status" });
    const inp = (k, rot, attrs, val) => { const i = el("input", Object.assign({ type: "text", maxlength: "160", autocomplete: "off" }, attrs || {})); i.value = val === undefined || val === null ? "" : val; v[k] = i; return el("label", { class: "f-field" }, [el("span", { text: rot }), i]); };
    const aliq = (c.aliquotas || []).slice().sort((a, b) => (a.desde < b.desde ? 1 : -1)).map((a) => Object.assign({}, a)), boxA = el("div", { class: "oc-contatos" });
    const pct = (x) => (x === null || x === undefined ? "" : Number(x).toLocaleString("pt-BR", { maximumFractionDigits: 4 }));
    const desenhar = () => { boxA.textContent = ""; if (!aliq.length) boxA.appendChild(el("p", { class: "muted small", text: "Nenhuma alíquota. Enquanto isso, o PDF sai sem a linha de impostos." }));
      aliq.forEach((a, k) => { const m = (ch, rot, attrs) => { const i = el("input", Object.assign({ type: "text", maxlength: "10", inputmode: "decimal" }, attrs || {})); i.value = ch === "desde" ? a.desde || "" : typeof a[ch] === "string" ? a[ch] : pct(a[ch]); i.addEventListener("input", () => { a[ch] = i.value; }); return el("label", { class: "f-field" }, [el("span", { text: rot }), i]); };
        boxA.appendChild(el("div", { class: "oc-contato" }, [el("div", { class: "oq-l3" }, [m("desde", "Vale a partir de", { type: "date" }), m("servico", "Serviços (%)"), m("material", "Materiais (%)")]), el("div", { class: "oc-contato-pe" }, [botao("Remover", "lnk-btn danger", () => { aliq.splice(k, 1); desenhar(); })])])); }); };
    desenhar();
    const modo = el("select", {}, [el("option", { value: "incluso", text: "Já incluídos no preço (mostra separado)" }), el("option", { value: "somar", text: "Somados ao preço" })]); modo.value = c.impostoModo;
    f.append(el("h2", { text: "Dados que saem no orçamento" }), el("div", { class: "f-grid" }, [inp("razao", "Razão social *", {}, c.razao), inp("fantasia", "Nome fantasia", {}, c.fantasia), inp("cnpj", "CNPJ *", { maxlength: "20" }, formatarDoc(c.cnpj)), inp("ie", "Inscrição estadual", {}, c.ie), inp("im", "Inscrição municipal", {}, c.im), inp("email", "E-mail", { type: "email" }, c.email), inp("telefone", "Telefone / WhatsApp", {}, formatarTel(c.telefone)), inp("site", "Site", {}, c.site)]),
      el("h2", { text: "Condições padrão" }), el("div", { class: "f-grid" }, [inp("validadeDias", "Validade (dias)", { type: "number", min: "1" }, c.validadeDias), inp("entradaPct", "Entrada na aprovação (%)", { type: "number", min: "0", max: "100" }, c.entradaPct), inp("maxParcelas", "Saldo em até (vezes)", { type: "number", min: "1", max: "24" }, c.maxParcelas), inp("minParcelar", "Parcelar o saldo só acima de (R$)", { inputmode: "decimal" }, valorCampo(c.minParcelar))]),
      el("h2", { text: "Impostos do Simples Nacional" }), el("p", { class: "muted small", text: "Peça ao contador a alíquota efetiva. Quando mudar, inclua uma nova com a data de início: os orçamentos antigos não mudam." }), el("label", { class: "f-field" }, [el("span", { text: "No orçamento, os impostos são" }), modo]), boxA,
      el("div", { class: "row-btns" }, [botao("+ Alíquota", "pill-btn btn-ghost", () => { aliq.unshift({ desde: hojeIso(), servico: "", material: "" }); desenhar(); }), el("button", { type: "submit", class: "pill-btn btn-primary", text: "Salvar dados da Axia" })]), msg);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const d = { impostoModo: modo.value };
      C_TXT.forEach((k) => { d[k] = v[k].value.trim(); }); C_NUM.forEach((k) => { d[k] = Math.round(Number(v[k].value)); });
      d.cnpj = limparDoc(d.cnpj); d.telefone = d.telefone.replace(/\D+/g, ""); d.minParcelar = lerValor(v.minParcelar.value);
      if (!d.razao) return setMsg(msg, "Informe a razão social.", true);
      if (!documentoValido(d.cnpj, "PJ")) return setMsg(msg, "CNPJ inválido.", true);
      if (!(d.validadeDias >= 1) || !(d.maxParcelas >= 1) || !(d.entradaPct >= 0 && d.entradaPct <= 100) || d.minParcelar === null) return setMsg(msg, "Confira as condições padrão.", true);
      const ler = (x) => { if (typeof x === "number") return x; const s = String(x || "").replace("%", "").replace(",", ".").trim(); return s === "" ? null : /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 10000) / 10000 : NaN; };
      d.aliquotas = aliq.map((a) => ({ desde: a.desde, servico: ler(a.servico), material: ler(a.material) }));
      if (d.aliquotas.some((a) => !a.desde || [a.servico, a.material].some((x) => Number.isNaN(x) || (x !== null && x >= 60)))) return setMsg(msg, "Confira as alíquotas: data preenchida e percentual entre 0 e 60.", true);
      if (new Set(d.aliquotas.map((a) => a.desde)).size !== d.aliquotas.length) return setMsg(msg, "Há duas alíquotas com a mesma data.", true);
      try { await setDoc(doc(col("config"), "empresa"), Object.assign(d, carimbo(false)), { merge: true }); setMsg($("ocMsg"), "Dados da Axia salvos."); render(); }
      catch (err) { setMsg(msg, falha("salvar", err), true); }
    });
    box.appendChild(f);
  }

  function ligarEventos() {
    $("oq_clienteId").addEventListener("change", () => { ed.contatoId = ""; const r = ref; ref = null; contatos(); ref = r; totais(); });
    $("oqAdd").addEventListener("change", () => { const v = $("oqAdd").value; $("oqAdd").value = ""; if (v) adicionar(v); });
    $("btnOqAvulsoS").addEventListener("click", () => adicionar("as")); $("btnOqAvulsoM").addEventListener("click", () => adicionar("am"));
    $("btnOqEtapa").addEventListener("click", () => { ed.etapas.push({ nome: "", entregas: "", prazo: "" }); etapas(); });
    ["oq_desconto", "oq_descontoTipo", "oq_impostoModo", "oq_plano", "oq_parcelas", "oq_pagTexto", "oq_data"].forEach((i) => $(i).addEventListener("input", totais));
    $("formOcOrc").addEventListener("submit", (e) => { e.preventDefault(); salvar(false); });
    $("btnOqPdf").addEventListener("click", () => salvar(true));
    $("btnOqExcluir").addEventListener("click", excluir);
    $("dlgOcOrc").querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("dlgOcOrc").close()));
  }
  return { renderLista, renderConfig, ligarEventos, documento };
}
