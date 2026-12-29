// OCTOPUS, etapa O6a (29/12/2026): notas de serviço a emitir. Não emite nada: separa o que falta, junta os dados para o Emissor Nacional e guarda o número.
//
//   octopus/axia/config/fiscal -> { emissao: "site" (previsto: "api", com certificado A1, ainda não existe), codigo (tributação nacional, 6 números), nbs (9 números), complemento }   valem quando o serviço não tem os próprios
//   lancamentos/{id} -> nf (número), nfEm, nfValor, nfLink, nfId (o mesmo em todas as contas de uma nota), nfComo ("site"; previsto "api"), nfDispensa
// Revenda de produtos fica de fora: é NF-e de mercadoria, não NFS-e. O momento de emitir e os códigos quem confirma é o contador.

export const EMISSOR = "https://www.nfse.gov.br/EmissorNacional";
const REVENDA = "Revenda de produtos";
const c = (v) => Math.round((Number(v) || 0) * 100);
export const faltaNota = (l, ym) => l.tipo === "receber" && (l.situacao === "aberto" || l.situacao === "pago") && !l.nf && !l.nfDispensa && l.categoria !== REVENDA && l.vencimento.slice(0, 7) <= ym;
/** Notas registradas, uma linha por nota mesmo quando cobre várias contas. */
export function notasEmitidas(lancs) {
  const m = new Map();
  lancs.filter((l) => l.tipo === "receber" && l.nf).forEach((l) => { const k = l.nfId || l.id, n = m.get(k) || { id: k, nf: l.nf, em: l.nfEm || "", link: l.nfLink || "", cliente: l.entidadeNome || "", entidadeId: l.entidadeId || "", valor: l.nfId ? l.nfValor : 0, contas: [] }; if (!l.nfId) n.valor = l.valor; n.contas.push(l); m.set(k, n); });
  return [...m.values()].sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : 0));
}
/** Parte de serviço do valor (o orçamento pode ter material junto). */
export function parteServico(valor, itens, mensal) {
  const l = (itens || []).filter((i) => (i.cobranca === "mensal") === mensal), t = (x) => x.reduce((s, i) => s + Math.round((Number(i.qtd) || 0) * c(i.preco)), 0), total = t(l), serv = t(l.filter((i) => i.grupo !== "material"));
  return !total || serv === total ? Number(valor) || 0 : Math.round(c(valor) * serv / total) / 100;
}

export function criarNotas(h) {
  const { db, fs, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, kpi, botao, link, carimbo, falha, dupla, etiqueta, vazio, seletor, baixarCsv, formatarDoc, formatarTel, render } = h;
  const { doc, setDoc, writeBatch } = fs;
  const hoje = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const br = (i) => (i ? i.split("-").reverse().join("/") : "");
  const todos = () => st.abertos.concat(st.pagos), cfg = () => st.config.find((x) => x.id === "fiscal") || {};
  let atual = null; // { base, marcadas: Set }

  /** Orçamento de origem e códigos dos serviços da conta. */
  function origem(l) {
    const ctr = l.origem === "contrato" ? st.contratos.find((x) => x.id === l.origemId) : null, o = st.orcamentos.find((x) => x.id === (ctr ? ctr.orcamentoId : l.origem === "orcamento" ? l.origemId : "")), itens = (o && o.itens) || [];
    const sv = itens.filter((i) => i.grupo !== "material" && (i.cobranca === "mensal") === !!ctr).map((i) => st.servicos.find((s) => s.id === i.refId)).filter(Boolean);
    return { itens, mensal: !!ctr, sv };
  }

  function renderNotas(box) {
    const ym = st.mesFin, f = todos().filter((l) => faltaNota(l, ym)).sort((a, b) => (a.vencimento < b.vencimento ? -1 : 1)), em = notasEmitidas(todos()).filter((n) => (n.em || n.contas[0].vencimento).slice(0, 7) === ym), disp = todos().filter((l) => l.nfDispensa && !l.nf && l.vencimento.slice(0, 7) === ym), soma = (x) => moeda(x.reduce((s, i) => s + c(i.valor), 0) / 100);
    box.appendChild(el("div", { class: "kpis fn-kpis" }, [kpi("NOTAS A EMITIR", String(f.length), soma(f) + " em contas"), kpi("EMITIDAS NO MÊS", String(em.length), soma(em))]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [seletor("Situação da nota", "sitNf", [["", "A emitir"], ["emitidas", "Emitidas no mês"], ["dispensadas", "Sem nota (dispensadas)"]]), link(EMISSOR, "Abrir Emissor Nacional")]));
    if (!st.carregou.abertos || !st.carregou.pagos) return box.appendChild(el("p", { class: "muted", text: "Carregando..." }));
    const tab = (cab, linhas) => box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table oc-tabela" }, [el("thead", {}, [el("tr", {}, cab.map((t) => el("th", { text: t })))]), el("tbody", {}, linhas)])]));
    if (st.sitNf === "emitidas") {
      if (!em.length) return box.appendChild(vazio("Nenhuma nota neste mês", "As notas registradas aparecem aqui."));
      box.appendChild(el("div", { class: "row-btns" }, [botao("Exportar CSV para o contador", "lnk-btn", () => baixarCsv("octopus-notas-" + ym + ".csv", [["Número", "Emissão", "Cliente", "CNPJ/CPF", "Valor", "Contas", "Link"]].concat(em.map((n) => [n.nf, br(n.em), n.cliente, formatarDoc((st.entidades.find((e) => e.id === n.entidadeId) || {}).documento), String(n.valor).replace(".", ","), n.contas.map((l) => l.descricao).join(" | "), n.link]))))]));
      return tab(["Nota", "Cliente", "Valor", "Ações"], em.map((n) => el("tr", {}, [dupla("Nº " + n.nf, br(n.em)), dupla(n.cliente || "Sem cadastro", n.contas.map((l) => l.descricao).join(", ")), el("td", { class: "num" }, [el("b", { text: moeda(n.valor) })]), el("td", { class: "oc-acoes" }, [/^https:\/\//i.test(n.link) ? link(n.link, "Abrir") : null, botao("Desfazer", "lnk-btn", () => gravar(n.contas, { nf: "", nfEm: "", nfValor: 0, nfLink: "", nfId: "", nfComo: "" }, "Registro da nota desfeito. Isso não cancela a nota no Emissor Nacional."))])])));
    }
    if (st.sitNf === "dispensadas") return disp.length ? tab(["Conta", "Vencimento", "Valor", "Ações"], disp.map((l) => el("tr", {}, [dupla(l.descricao, l.entidadeNome), el("td", { text: br(l.vencimento) }), el("td", { class: "num", text: moeda(l.valor) }), el("td", { class: "oc-acoes" }, [botao("Voltar para a lista", "lnk-btn", () => gravar([l], { nfDispensa: false }, "A conta voltou para a lista."))])]))) : box.appendChild(vazio("Nenhuma conta dispensada", "Contas marcadas como sem nota neste mês aparecem aqui."));
    if (!f.length) return box.appendChild(vazio("Nenhuma nota para emitir", "As contas de serviço com vencimento até este mês, sem nota registrada, aparecem aqui."));
    tab(["Cliente", "Vencimento", "Valor", "Situação", "Ações"], f.map((l) => { const tr = el("tr", { class: "iv-linha" }, [dupla(l.entidadeNome || "Sem cadastro", l.descricao), el("td", { text: br(l.vencimento) }), el("td", { class: "num" }, [el("b", { text: moeda(l.valor) })]), el("td", {}, [etiqueta(l.situacao === "pago" ? "Recebida" : "Em aberto", l.situacao === "pago" ? "b-ok" : "b-lento")]), el("td", { class: "oc-acoes" }, [botao("Dados da nota", "lnk-btn", () => abrir(l)), botao("Sem nota", "lnk-btn", () => gravar([l], { nfDispensa: true }, "Conta marcada como sem nota."))])]); tr.addEventListener("click", () => abrir(l)); return tr; }));
    box.appendChild(el("p", { class: "muted small", text: "Revenda de produtos não aparece aqui, porque usa outra nota (NF-e de mercadoria). Confirme com o contador quando emitir: na prestação do serviço ou a cada parcela." }));
  }

  function abrir(l) {
    const irmas = l.entidadeId ? todos().filter((x) => x.id !== l.id && x.entidadeId === l.entidadeId && faltaNota(x, "9999-12")).sort((a, b) => (a.vencimento < b.vencimento ? -1 : 1)) : [];
    atual = { base: l, marcadas: new Set([l.id]), lista: [l].concat(irmas) };
    $("fnTitulo").textContent = "Nota de " + (l.entidadeNome || "cliente sem cadastro");
    const b = $("fnContas"); b.textContent = "";
    irmas.forEach((x) => { const i = el("input", { type: "checkbox" }); i.addEventListener("change", () => { if (i.checked) atual.marcadas.add(x.id); else atual.marcadas.delete(x.id); preencher(); }); b.appendChild(el("label", { class: "f-check" }, [i, " " + x.descricao + " · " + br(x.vencimento) + " · " + moeda(x.valor)])); });
    $("fnBoxContas").hidden = !irmas.length;
    $("fn_nf").value = ""; $("fn_em").value = hoje(); $("fn_link").value = ""; preencher(); setMsg($("fnMsg"), ""); $("dlgOcNota").showModal();
  }
  const contas = () => atual.lista.filter((x) => atual.marcadas.has(x.id));
  function preencher() {
    const ls = contas(), g = cfg(), e = st.entidades.find((x) => x.id === atual.base.entidadeId) || {}, en = e.endereco || {}, os = ls.map(origem), sv = os.flatMap((o) => o.sv);
    const unicos = (k, p) => [...new Set((sv.length ? sv.map((s) => s[k] || p) : [p]).filter(Boolean))], cod = unicos("codigoServico", g.codigo), nbs = unicos("nbs", g.nbs);
    const valor = ls.reduce((s, x, i) => s + c(parteServico(x.valor, os[i].itens, os[i].mensal)), 0) / 100, total = ls.reduce((s, x) => s + c(x.valor), 0) / 100;
    $("fn_valor").value = valorCampo(valor);
    $("fn_desc").value = ls.map((x) => x.descricao).concat(g.complemento || []).join("\n");
    const k = (e.contatos || []).find((x) => x.financeiro) || (e.contatos || []).find((x) => x.principal) || {};
    const linhas = [["CNPJ ou CPF", formatarDoc(e.documento)], ["Nome", e.nome], ["Inscrição municipal", e.im], ["E-mail", k.email || e.email], ["Telefone", formatarTel(k.telefone || e.telefone)], ["CEP", en.cep], ["Endereço", [en.logradouro, en.numero, en.complemento, en.bairro].filter(Boolean).join(", ")], ["Cidade", [en.cidade, en.uf].filter(Boolean).join("/")], ["Código de tributação nacional", cod.join(" ou ")], ["Código NBS", nbs.join(" ou ")]];
    const dl = $("fnDados"); dl.textContent = "";
    linhas.filter((x) => x[1]).forEach(([r, v]) => dl.appendChild(el("li", {}, [el("span", { class: "oc-aniv-n" }, [el("span", { class: "muted small td-sub", text: r }), el("b", { text: v })]), botao("Copiar", "lnk-btn", () => copiar(v))])));
    const av = [];
    if (!e.documento) av.push("Falta o CNPJ ou CPF do cliente no cadastro.");
    if (!en.cidade || !en.logradouro) av.push("O endereço do cliente está incompleto.");
    if (!cod.length) av.push("Falta o código de tributação nacional. Cadastre no serviço ou em Dados da Axia.");
    if (!nbs.length) av.push("Falta o código NBS. Cadastre no serviço ou em Dados da Axia.");
    if (cod.length > 1 || nbs.length > 1) av.push("Há serviços com códigos diferentes. Pode ser preciso uma nota para cada um.");
    if (c(valor) !== c(total)) av.push("As contas somam " + moeda(total) + " e têm material junto. Sugeri só a parte de serviço: confirme com o contador.");
    const ua = $("fnAvisos"); ua.textContent = ""; av.forEach((t) => ua.appendChild(el("li", { text: t }))); ua.hidden = !av.length;
  }
  async function copiar(t) { try { await navigator.clipboard.writeText(t); setMsg($("fnMsg"), "Copiado."); } catch (e) { setMsg($("fnMsg"), "Não consegui copiar. Selecione o texto e use Ctrl+C.", true); } }
  async function gravar(ls, d, texto) {
    try { const lote = writeBatch(db); ls.forEach((l) => lote.set(doc(col("lancamentos"), l.id), Object.assign({}, d, carimbo(false)), { merge: true })); await lote.commit(); setMsg($("ocMsg"), texto); return true; }
    catch (err) { setMsg($("dlgOcNota").open ? $("fnMsg") : $("ocMsg"), falha("registrar", err), true); return false; }
  }
  async function salvar(ev) {
    ev.preventDefault();
    const v = (k) => $("fn_" + k).value.trim(), msg = $("fnMsg"), nf = v("nf"), valor = lerValor(v("valor")), btn = $("btnFnSalvar");
    if (!nf) return setMsg(msg, "Informe o número da nota.", true);
    if (!v("em") || v("em") > hoje()) return setMsg(msg, "Informe a data de emissão, até hoje.", true);
    if (!valor) return setMsg(msg, "Informe o valor da nota.", true);
    if (v("link") && !/^https:\/\//i.test(v("link"))) return setMsg(msg, "O link precisa começar com https://", true);
    if (notasEmitidas(todos()).some((n) => n.nf === nf)) return setMsg(msg, "Já existe uma nota registrada com esse número.", true);
    btn.disabled = true;
    if (await gravar(contas(), { nf, nfEm: v("em"), nfValor: valor, nfLink: v("link"), nfId: novoId("n"), nfComo: "site" }, "Nota " + nf + " registrada.")) $("dlgOcNota").close();
    btn.disabled = false;
  }

  function renderConfig(box) {
    if (!st.carregou.config) return;
    const g = cfg(), v = {}, msg = el("p", { class: "msg", role: "status" }), f = el("form", { class: "p-card", id: "formFiscal", novalidate: true });
    const campo = (k, rot, n, cls) => { n.value = g[k] || ""; v[k] = n; return el("label", { class: "f-field" + (cls || "") }, [el("span", { text: rot }), n]); };
    f.append(el("h2", { text: "Nota fiscal de serviço" }), el("p", { class: "muted small", text: "Peça os códigos ao contador. Eles valem para os serviços que não têm código próprio no cadastro." }),
      el("label", { class: "f-field" }, [el("span", { text: "Como emitir" }), el("select", {}, [el("option", { value: "site", text: "Pelo site do Emissor Nacional, sem certificado" }), el("option", { value: "api", disabled: true, text: "Automática, com certificado A1 (previsto)" })])]),
      el("div", { class: "f-grid" }, [campo("codigo", "Código de tributação nacional (6 números)", el("input", { type: "text", maxlength: "12", inputmode: "numeric", autocomplete: "off" })), campo("nbs", "Código NBS (9 números)", el("input", { type: "text", maxlength: "14", inputmode: "numeric", autocomplete: "off" })), campo("complemento", "Texto no fim da descrição (opcional)", el("textarea", { rows: "2", maxlength: "500" }), " f-span")]),
      el("div", { class: "row-btns" }, [el("button", { type: "submit", class: "pill-btn btn-primary", text: "Salvar nota fiscal" })]), msg);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const d = { emissao: "site", codigo: v.codigo.value.replace(/\D/g, ""), nbs: v.nbs.value.replace(/\D/g, ""), complemento: v.complemento.value.trim() };
      if (d.codigo && d.codigo.length !== 6) return setMsg(msg, "O código de tributação nacional tem 6 números.", true);
      if (d.nbs && d.nbs.length !== 9) return setMsg(msg, "O código NBS tem 9 números.", true);
      try { await setDoc(doc(col("config"), "fiscal"), Object.assign(d, carimbo(false)), { merge: true }); setMsg($("ocMsg"), "Dados da nota salvos."); if (document.activeElement) document.activeElement.blur(); render(); }
      catch (err) { setMsg(msg, falha("salvar", err), true); }
    });
    box.appendChild(f);
  }
  function ligarEventos() {
    $("formOcNota").addEventListener("submit", salvar); $("btnFnDesc").addEventListener("click", () => copiar($("fn_desc").value));
    $("fnEmissor").href = EMISSOR;
    $("dlgOcNota").querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("dlgOcNota").close()));
  }
  return { renderNotas, renderConfig, ligarEventos };
}
