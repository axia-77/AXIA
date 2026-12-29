// APIS: Almoxarifado de TI (Fase 3 da migração do SigaTI para o APIS).
//
// Firestore:
//   empresas/{e}/almoxarifado/{id}  -> { codigo, descricao, categoria, unidadeMedida, local, qtd, minimo, ativo,
//                                       atualizadoEm, atualizadoPor }
//   empresas/{e}/almoxMov/{id}      -> { itemId, codigo, descricao, tipo: "entrada" | "saida" | "ajuste", qtd, saldoAntes, saldoDepois,
//                                       documento, destino, unidadeNome, osNumero, por, nome, quando }
// O saldo muda dentro de uma transação junto com a movimentação (nunca fica negativo).

import { ler, podeUnidade } from "./unidade.js?v=20261228c";
import { normalizar, numero } from "./inventario.js?v=20261206d";

export function lerLinhasAlmox(linhas) {
  const itens = [], vistos = new Set();
  (linhas || []).forEach((bruta) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[normalizar(k).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").toUpperCase()] = bruta[k]; });
    const codigo = String(l.ID || l.CODIGO || "").trim();
    const descricao = String(l.DESCRICAO || l.ITEM || "").trim();
    if (!codigo && !descricao) return;
    const id = idItem(codigo || descricao);
    if (!id || vistos.has(id)) return;
    vistos.add(id);
    itens.push({ id, codigo: codigo || id, descricao: descricao || codigo, categoria: String(l.CATEGORIA || "").trim(),
      unidadeMedida: String(l.UNIDADE_MEDIDA || l.UN || "un").trim() || "un", local: String(l.LOCAL || "").trim(),
      qtd: Math.max(0, Math.round(numero(l.QTD || l.QUANTIDADE || l.SALDO))), minimo: Math.max(0, Math.round(numero(l.MINIMO || l.ESTOQUE_MINIMO))), ativo: true });
  });
  return itens;
}
export function idItem(codigo) {
  return String(codigo || "").trim().toUpperCase().replace(/[^A-Z0-9._-]/g, "_").slice(0, 80);
}

export function criarAlmox(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv } = ctx;
  const { doc, getDocs, setDoc, collection, onSnapshot, query, orderBy, limit, serverTimestamp, writeBatch, runTransaction } = fs;
  const st = { empresaId: "", empresas: [], iniciado: false, aba: "itens", itens: [], movs: [], unidades: [], colaboradores: [], unsubs: [], filtro: { busca: "", categoria: "", baixo: false }, mov: null, edItem: null, importar: null };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const col = (n) => collection(db, "empresas", st.empresaId, n);
  const baixo = (i) => i.ativo !== false && Number(i.minimo) > 0 && Number(i.qtd) <= Number(i.minimo);

  async function entrar() {
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-inv-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else st.empresaId = estado.empresa.id;
      escutar();
    }
    const selE = $("axEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    render();
  }
  function sair() { st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false; st.itens = []; st.movs = []; }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.itens = []; st.movs = [];
    const erro = (err) => setMsg($("axMsg"), "Não foi possível carregar o almoxarifado: " + (err.code || err.message), true);
    st.unsubs.push(onSnapshot(col("almoxarifado"), (s) => {
      st.itens = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.descricao).localeCompare(String(b.descricao)));
      const n = st.itens.filter(baixo).length;
      const b = $("axCntBaixo"); if (b) { b.hidden = !n; b.textContent = String(n); }
      render();
    }, erro));
    st.unsubs.push(onSnapshot(query(col("almoxMov"), orderBy("quando", "desc"), limit(300)), (s) => {
      st.movs = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      if (st.aba === "movs") render();
    }, () => {}));
    getDocs(col("unidades")).then((us) => { st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada" && podeUnidade(estado, u.id)).sort((a, b) => String(a.nome).localeCompare(String(b.nome))); }).catch(() => {});
    ler(fs, estado, col("colaboradores")).then((cs) => { st.colaboradores = cs.docs.map((d) => d.data().nome).filter(Boolean).sort(); }).catch(() => {});
  }
  function kpi(r, v, s) { return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: v }), s ? el("span", { class: "kpi-sub", text: s }) : null]); }
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#axAbas .cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const box = $("axConteudo");
    box.textContent = "";
    if (st.aba === "itens") renderItens(box); else renderMovs(box);
  }
  function renderItens(box) {
    const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
    const saidasMes = st.movs.filter((m) => m.tipo === "saida" && (m.quando && (m.quando.toDate ? m.quando.toDate() : new Date(m.quando))) >= mes).reduce((s, m) => s + (Number(m.qtd) || 0), 0);
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("ITENS", String(st.itens.filter((i) => i.ativo !== false).length), "no catálogo"),
      kpi("ABAIXO DO MÍNIMO", String(st.itens.filter(baixo).length), "repor"),
      kpi("SAÍDAS NO MÊS", String(saidasMes), "unidades entregues")
    ]));
    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Item" });
    novo.addEventListener("click", () => abrirItem(null));
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", () => baixarCsv("almoxarifado-" + new Date().toISOString().slice(0, 10) + ".csv", [["CODIGO", "DESCRICAO", "CATEGORIA", "UN", "LOCAL", "QTD", "MINIMO"]].concat(st.itens.map((i) => [i.codigo, i.descricao, i.categoria || "", i.unidadeMedida || "un", i.local || "", i.qtd || 0, i.minimo || 0]))));
    barra.append(novo, csv);
    if (ehGestor()) { const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar do SigaTI" }); imp.addEventListener("click", abrirImportacao); barra.appendChild(imp); }
    box.appendChild(barra);
    const bar = el("div", { class: "cfg-filtros ch-filtros" });
    const busca = el("input", { type: "search", placeholder: "Buscar item, código, local...", "aria-label": "Buscar item", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); const n = $("axConteudo").querySelector("input[type=search]"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
    const cat = el("select", { "aria-label": "Categoria" });
    cat.appendChild(el("option", { value: "", text: "Todas as categorias" }));
    [...new Set(st.itens.map((i) => i.categoria).filter(Boolean))].sort().forEach((c) => cat.appendChild(el("option", { value: c, text: c })));
    cat.value = st.filtro.categoria;
    cat.addEventListener("change", () => { st.filtro.categoria = cat.value; render(); });
    const so = el("label", { class: "f-check" }, [el("input", { type: "checkbox" }), " Só abaixo do mínimo"]);
    so.querySelector("input").checked = st.filtro.baixo;
    so.querySelector("input").addEventListener("change", (e) => { st.filtro.baixo = e.target.checked; render(); });
    bar.append(busca, cat, so);
    box.appendChild(bar);
    const b = normalizar(st.filtro.busca);
    const lista = st.itens.filter((i) => (!st.filtro.categoria || i.categoria === st.filtro.categoria) && (!st.filtro.baixo || baixo(i)) && (!b || normalizar([i.codigo, i.descricao, i.categoria, i.local].join(" ")).includes(b)));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.itens.length ? "Nenhum item com esses filtros." : "Catálogo vazio. Cadastre itens ou importe a aba DB_Almoxarifado do SigaTI." })])); return; }
    const tb = el("tbody");
    lista.forEach((i) => {
      const ent = el("button", { type: "button", class: "lnk-btn", text: "Entrada" });
      ent.addEventListener("click", (e) => { e.stopPropagation(); abrirMov(i.id, "entrada"); });
      const sai = el("button", { type: "button", class: "lnk-btn", text: "Saída" });
      sai.addEventListener("click", (e) => { e.stopPropagation(); abrirMov(i.id, "saida"); });
      const tr = el("tr", { class: "iv-linha" + (i.ativo === false ? " off" : "") }, [
        el("td", {}, [el("b", { text: i.descricao }), el("span", { class: "muted small", text: [i.codigo, i.categoria, i.local].filter(Boolean).join(" · ") })]),
        el("td", { class: "num" }, [el("b", { text: String(i.qtd || 0) + " " + (i.unidadeMedida || "un") }), baixo(i) ? el("span", { class: "badge b-fora", text: "mín. " + i.minimo }) : el("span", { class: "muted small", text: i.minimo ? "mín. " + i.minimo : "" })]),
        el("td", { class: "td-acoes" }, [ent, " ", sai])
      ]);
      tr.addEventListener("click", () => abrirItem(i.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table ax-tabela" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Item" }), el("th", { class: "num", text: "Saldo" }), el("th", { text: "" })])]), tb])]));
  }
  function renderMovs(box) {
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", () => baixarCsv("almoxarifado-movimentacoes-" + new Date().toISOString().slice(0, 10) + ".csv", [["QUANDO", "TIPO", "CODIGO", "ITEM", "QTD", "SALDO", "DESTINO", "UNIDADE", "DOCUMENTO", "OS", "POR"]].concat(st.movs.map((m) => [dataCurta(m.quando), m.tipo, m.codigo, m.descricao, m.qtd, m.saldoDepois, m.destino || "", m.unidadeNome || "", m.documento || "", m.osNumero || "", m.nome || m.por]))));
    box.appendChild(el("div", { class: "row-btns" }, [csv]));
    if (!st.movs.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhuma movimentação ainda." })])); return; }
    const tb = el("tbody");
    st.movs.forEach((m) => tb.appendChild(el("tr", {}, [
      el("td", {}, [el("b", { text: dataCurta(m.quando) }), el("span", { class: "muted small", text: m.nome || m.por || "" })]),
      el("td", {}, [el("span", { class: "badge " + (m.tipo === "entrada" ? "b-ok" : m.tipo === "saida" ? "b-lento" : "b-sem-dados"), text: m.tipo === "entrada" ? "Entrada" : m.tipo === "saida" ? "Saída" : "Ajuste" })]),
      el("td", {}, [el("b", { text: m.descricao || m.codigo }), el("span", { class: "muted small", text: [m.destino, m.unidadeNome, m.documento, m.osNumero ? "OS #" + m.osNumero : ""].filter(Boolean).join(" · ") })]),
      el("td", { class: "num", text: (m.tipo === "saida" ? "−" : "+") + m.qtd + " → " + m.saldoDepois })
    ])));
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table ax-tabela" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Quando" }), el("th", { text: "Tipo" }), el("th", { text: "Item / destino" }), el("th", { class: "num", text: "Qtd → saldo" })])]), tb])]));
  }

  /* ---------- item ---------- */
  function abrirItem(id) {
    const i = id ? st.itens.find((x) => x.id === id) : null;
    st.edItem = i;
    $("axItTitulo").textContent = i ? "Editar item" : "Novo item";
    ["codigo", "descricao", "categoria", "unidadeMedida", "local"].forEach((k) => { $("ax_" + k).value = (i && i[k]) || (k === "unidadeMedida" ? "un" : ""); });
    $("ax_minimo").value = i ? i.minimo || 0 : 0;
    $("ax_qtd").value = i ? i.qtd || 0 : 0;
    $("ax_qtd").disabled = !!i;
    $("axQtdAjuda").textContent = i ? "O saldo muda por Entrada, Saída ou Ajuste." : "Saldo inicial.";
    $("ax_codigo").readOnly = !!i;
    $("ax_ativo").checked = !i || i.ativo !== false;
    const dl = $("axdlCategorias"); dl.textContent = "";
    [...new Set(st.itens.map((x) => x.categoria).filter(Boolean))].sort().forEach((c) => dl.appendChild(el("option", { value: c })));
    $("btnAxAjuste").hidden = !(i && ehGestor());
    setMsg($("axItMsg"), "");
    $("dlgAxItem").showModal();
  }
  async function salvarItem(e) {
    e.preventDefault();
    const msg = $("axItMsg");
    const d = { codigo: $("ax_codigo").value.trim(), descricao: $("ax_descricao").value.trim(), categoria: $("ax_categoria").value.trim(), unidadeMedida: $("ax_unidadeMedida").value.trim() || "un",
      local: $("ax_local").value.trim(), minimo: Math.max(0, Math.round(Number($("ax_minimo").value) || 0)), ativo: $("ax_ativo").checked };
    if (!d.descricao) return setMsg(msg, "Informe a descrição.", true);
    const id = st.edItem ? st.edItem.id : idItem(d.codigo || d.descricao);
    if (!d.codigo) d.codigo = id;
    if (!st.edItem && st.itens.some((x) => x.id === id)) return setMsg(msg, "Já existe um item com esse código.", true);
    try {
      if (st.edItem) await setDoc(doc(col("almoxarifado"), id), Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }), { merge: true });
      else await setDoc(doc(col("almoxarifado"), id), Object.assign(d, { qtd: Math.max(0, Math.round(Number($("ax_qtd").value) || 0)), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }));
      $("dlgAxItem").close();
      setMsg($("axMsg"), d.descricao + " salvo.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
  }

  /* ---------- movimentação ---------- */
  function abrirMov(itemId, tipo) {
    const i = st.itens.find((x) => x.id === itemId);
    if (!i) return;
    st.mov = { itemId, tipo };
    $("axMvTitulo").textContent = (tipo === "entrada" ? "Entrada: " : tipo === "saida" ? "Saída: " : "Ajuste de saldo: ") + i.descricao;
    $("axMvSaldo").textContent = "Saldo atual: " + (i.qtd || 0) + " " + (i.unidadeMedida || "un");
    $("ax_mvQtd").value = tipo === "ajuste" ? i.qtd || 0 : 1;
    $("axMvQtdRot").textContent = tipo === "ajuste" ? "Saldo correto (contado)" : "Quantidade";
    ["documento", "destino", "os"].forEach((k) => { $("ax_mv_" + k).value = ""; });
    $("axMvDestinoBox").hidden = tipo !== "saida";
    $("axMvOsBox").hidden = tipo !== "saida";
    const su = $("ax_mv_unidade"); su.textContent = ""; su.appendChild(el("option", { value: "", text: "—" }));
    st.unidades.forEach((u) => su.appendChild(el("option", { value: u.nome, text: u.nome })));
    $("axMvUnidadeBox").hidden = tipo !== "saida";
    const dl = $("axdlDestinos"); dl.textContent = ""; st.colaboradores.forEach((n) => dl.appendChild(el("option", { value: n })));
    $("axDocRot").textContent = tipo === "entrada" ? "Nota fiscal / documento" : tipo === "saida" ? "Documento (opcional)" : "Motivo do ajuste";
    setMsg($("axMvMsg"), "");
    if ($("dlgAxItem").open) $("dlgAxItem").close();
    $("dlgAxMov").showModal();
  }
  async function salvarMov(e) {
    e.preventDefault();
    const msg = $("axMvMsg"), btn = $("btnAxMov");
    const { itemId, tipo } = st.mov || {};
    const qtd = Math.round(Number($("ax_mvQtd").value));
    if (!(qtd >= 0) || (tipo !== "ajuste" && qtd <= 0)) return setMsg(msg, "Informe uma quantidade válida.", true);
    if (tipo === "ajuste" && !$("ax_mv_documento").value.trim()) return setMsg(msg, "Informe o motivo do ajuste.", true);
    btn.disabled = true;
    try {
      const ref = doc(col("almoxarifado"), itemId);
      const movRef = doc(col("almoxMov"));
      await runTransaction(db, async (tx) => {
        const s = await tx.get(ref);
        if (!s.exists()) throw new Error("Item não encontrado.");
        const it = s.data(), antes = Number(it.qtd) || 0;
        let depois = tipo === "entrada" ? antes + qtd : tipo === "saida" ? antes - qtd : qtd;
        if (depois < 0) throw new Error("Saldo insuficiente: há " + antes + " " + (it.unidadeMedida || "un") + ".");
        tx.set(ref, { qtd: depois, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, { merge: true });
        tx.set(movRef, { itemId, codigo: it.codigo || itemId, descricao: it.descricao || "", tipo, qtd: tipo === "ajuste" ? Math.abs(depois - antes) : qtd, saldoAntes: antes, saldoDepois: depois,
          documento: $("ax_mv_documento").value.trim().slice(0, 120), destino: tipo === "saida" ? $("ax_mv_destino").value.trim().slice(0, 120) : "",
          unidadeNome: tipo === "saida" ? $("ax_mv_unidade").value : "", osNumero: tipo === "saida" ? Number($("ax_mv_os").value) || null : null,
          por: estado.email, nome: euNome(), quando: serverTimestamp() });
      });
      $("dlgAxMov").close();
      setMsg($("axMsg"), "Movimentação registrada.");
    } catch (err) { setMsg(msg, err.message || err.code, true); }
    finally { btn.disabled = false; }
  }

  /* ---------- importação ---------- */
  function carregarXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((ok, erro) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
      s.onload = () => (window.XLSX ? ok(window.XLSX) : erro(new Error("Leitor de planilha indisponível.")));
      s.onerror = () => erro(new Error("Não foi possível carregar o leitor de planilha."));
      document.head.appendChild(s);
    });
  }
  function abrirImportacao() {
    st.importar = null;
    $("axImpArquivo").value = ""; $("axImpResumo").textContent = ""; $("btnAxImp").disabled = true; setMsg($("axImpMsg"), "");
    $("dlgAxImportar").showModal();
  }
  async function lerImportacao() {
    const arq = $("axImpArquivo").files[0], msg = $("axImpMsg");
    st.importar = null; $("btnAxImp").disabled = true; $("axImpResumo").textContent = "";
    if (!arq) return;
    try {
      const XLSX = await carregarXlsx();
      const wb = XLSX.read(await arq.arrayBuffer(), { type: "array" });
      const nome = wb.SheetNames.find((n) => /almox/i.test(n)) || wb.SheetNames[0];
      const itens = lerLinhasAlmox(XLSX.utils.sheet_to_json(wb.Sheets[nome], { defval: "", raw: true }));
      st.importar = itens;
      const novos = itens.filter((i) => !st.itens.some((x) => x.id === i.id)).length;
      $("axImpResumo").appendChild(el("p", {}, [el("b", { text: itens.length + " itens" }), ": " + novos + " novos e " + (itens.length - novos) + " que já existem (o saldo será substituído pelo da planilha)."]));
      $("btnAxImp").disabled = !itens.length;
      setMsg(msg, "");
    } catch (err) { setMsg(msg, "Não foi possível ler a planilha: " + err.message, true); }
  }
  async function confirmarImportacao() {
    const itens = st.importar || [];
    if (!itens.length) return;
    $("btnAxImp").disabled = true;
    try {
      for (let i = 0; i < itens.length; i += 400) {
        const lote = writeBatch(db);
        itens.slice(i, i + 400).forEach((it) => { const d = Object.assign({}, it); delete d.id; lote.set(doc(col("almoxarifado"), it.id), Object.assign(d, { origem: "sigati", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }), { merge: true }); });
        await lote.commit();
      }
      $("dlgAxImportar").close();
      setMsg($("axMsg"), itens.length + " itens importados.");
    } catch (err) { setMsg($("axImpMsg"), "A importação parou: " + (err.code || err.message), true); $("btnAxImp").disabled = false; }
  }

  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    document.querySelectorAll("#axAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; render(); }));
    $("axEmpresa").addEventListener("change", () => { st.empresaId = $("axEmpresa").value; try { localStorage.setItem("axia-inv-empresa", st.empresaId); } catch (e) {} escutar(); render(); });
    $("formAxItem").addEventListener("submit", salvarItem);
    $("formAxMov").addEventListener("submit", salvarMov);
    $("btnAxAjuste").addEventListener("click", () => st.edItem && abrirMov(st.edItem.id, "ajuste"));
    $("axImpArquivo").addEventListener("change", lerImportacao);
    $("btnAxImp").addEventListener("click", confirmarImportacao);
    ["dlgAxItem", "dlgAxMov", "dlgAxImportar"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }
  return { entrar, sair };
}
