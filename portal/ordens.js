// APIS: Ordens de serviço de TI (Fase 2 da migração do SigaTI para o APIS).
//
// Firestore:
//   empresas/{e}/ordens/{id}  -> { numero, titulo, descricao, tipo, prioridade, status, ativoId, ativoQr, ativoNome,
//                                 unidadeId, unidadeNome, solicitante, tecnico, chamadoId, chamadoNumero,
//                                 abertaEm, iniciadaEm, concluidaEm, solucao, custoPecas, custoServico, fornecedor,
//                                 emGarantia, statusAtivoAnterior, origem: "apis" | "sigati", codigoSigati,
//                                 abertaPor, atualizadoEm, atualizadoPor }
//     /eventos/{id}           -> { tipo: "abertura" | "status" | "tecnico" | "solucao" | "comentario" | "edicao", texto, por, nome, quando }
//   empresas/{e}/contadores/os -> { valor } (número da OS, sobe dentro de uma transação)
// Ativo em manutenção: ao abrir a OS (se marcado) o ativo vai para "Em manutenção"; ao concluir ou cancelar volta ao status anterior.
// Mesmo módulo de permissão do inventário ("inventario").

import { ouvir, podeUnidade, erroUnidade } from "./unidade.js?v=20261228c";
import { normalizar, numero as numeroBr, idDoQr } from "./inventario.js?v=20261206d";

export const STATUS_OS = ["Aberta", "Em andamento", "Aguardando peça", "Aguardando terceiro", "Concluída", "Cancelada"];
export const ENCERRADOS = ["Concluída", "Cancelada"];
const TIPOS = ["Corretiva", "Preventiva", "Instalação", "Garantia", "Melhoria", "Outro"];
const PRIORIDADES = ["Baixa", "Normal", "Alta", "Urgente"];
const CLASSE_STATUS = { "Aberta": "b-lento", "Em andamento": "b-ok", "Aguardando peça": "b-impl", "Aguardando terceiro": "b-impl", "Concluída": "b-sem-dados", "Cancelada": "b-sem-dados" };
const CLASSE_PRIO = { "Urgente": "b-fora", "Alta": "b-lento" };

/* ---------- funções puras ---------- */
export function opcao(lista, v, padrao) {
  const n = normalizar(v);
  return lista.find((x) => normalizar(x) === n) || padrao;
}
/** Data/hora de uma célula da planilha: Date, número de série do Excel ou texto "dd/mm/aaaa hh:mm". */
export function dataHora(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return isNaN(v) ? null : v;
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000) + 3 * 3600000); // horário de Brasília
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], (+m[4] || 0) + 3, +m[5] || 0));
  const d = new Date(s);
  return isNaN(d) ? null : d;
}
/** Linhas da aba DB_OS do SigaTI → ordens. { ordens, erros } */
export function lerLinhasOs(linhas, ativos, unidades) {
  const porQr = new Map((ativos || []).map((a) => [String(a.qr), a]));
  const porNome = new Map((unidades || []).map((u) => [normalizar(u.nome), u]));
  const ordens = [], erros = [], vistos = new Set();
  (linhas || []).forEach((bruta, i) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[normalizar(k).replace(/[^a-z0-9]+/g, "_").toUpperCase()] = bruta[k]; });
    const cod = String(l.ID_OS || "").trim();
    const titulo = String(l.TITULO || "").trim();
    if (!cod && !titulo) return;
    if (!cod) { erros.push({ linha: i + 2, erro: "Sem ID_OS (" + titulo + ")" }); return; }
    const num = parseInt(cod.replace(/\D+/g, ""), 10);
    if (!num) { erros.push({ linha: i + 2, erro: "ID_OS sem número: " + cod }); return; }
    if (vistos.has(num)) { erros.push({ linha: i + 2, erro: "OS repetida: " + cod }); return; }
    vistos.add(num);
    const qr = String(l.QR_CODE || "").trim();
    const ativo = qr ? porQr.get(qr) : null;
    const unidadeNome = String(l.UNIDADE || (ativo && ativo.unidadeNome) || "").trim();
    const u = porNome.get(normalizar(unidadeNome));
    ordens.push({
      numero: num, codigoSigati: cod, titulo: titulo || "(sem título)", descricao: String(l.DESCRICAO || ""),
      tipo: opcao(TIPOS, l.TIPO, "Corretiva"), prioridade: opcao(PRIORIDADES, l.PRIORIDADE, "Normal"),
      status: opcao(STATUS_OS, l.STATUS, "Aberta"),
      ativoId: ativo ? ativo.id : qr ? idDoQr(qr) : "", ativoQr: qr, ativoNome: String(l.ATIVO_NOME || (ativo && ativo.nome) || ""),
      unidadeId: u ? u.id : (ativo && ativo.unidadeId) || "", unidadeNome: u ? u.nome : unidadeNome,
      solicitante: String(l.SOLICITANTE || ""), tecnico: String(l.TECNICO || ""),
      abertaEm: dataHora(l.ABERTA_EM), iniciadaEm: dataHora(l.INICIADA_EM), concluidaEm: dataHora(l.CONCLUIDA_EM),
      solucao: String(l.SOLUCAO || ""), custoPecas: numeroBr(l.CUSTO_PECAS), custoServico: numeroBr(l.CUSTO_SERVICO),
      fornecedor: String(l.FORNECEDOR || ""), emGarantia: normalizar(l.EM_GARANTIA) === "sim",
      statusAtivoAnterior: String(l.STATUS_ATIVO_ANTERIOR || ""), abertaPor: String(l.ABERTA_POR || "")
    });
  });
  return { ordens, erros };
}

/* ============================================================
 * Módulo
 * ============================================================ */
export function criarOrdens(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, orderBy, limit, serverTimestamp, writeBatch, runTransaction } = fs;

  const st = {
    empresaId: "", empresas: [], iniciado: false, ordens: [], ativos: [], unidades: [], unsubs: [],
    filtro: { busca: "", status: "abertas", unidade: "", tecnico: "" }, edicao: null, detalhe: null,
    pendente: null, importacao: null
  };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const col = (nome) => collection(db, "empresas", st.empresaId, nome);
  const moeda = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  const aberta = (o) => !ENCERRADOS.includes(o.status);
  const idOs = (n) => "os-" + String(n).padStart(6, "0");

  /* ---------- entrada e saída ---------- */
  async function entrar(params) {
    params = params || {};
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-inv-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else {
        st.empresaId = estado.empresa.id;
      }
      escutar();
    }
    if (estado.admin && params.e && params.e !== st.empresaId && st.empresas.some((x) => x.id === params.e)) {
      st.empresaId = params.e;
      escutar();
    }
    const selE = $("osEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    $("btnOsImportar").hidden = !ehGestor();
    if (params.id || params.chamado || params.ativo) st.pendente = params;
    render();
    tratarPendente();
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.iniciado = false;
    st.ordens = []; st.ativos = []; st.unidades = [];
  }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.ordens = []; st.ativos = [];
    const erro = (err) => setMsg($("osMsg"), "Não foi possível carregar as ordens de serviço: " + (err.code || err.message), true);
    setMsg($("osMsg"), "Carregando...");
    st.unsubs.push(ouvir(fs, estado, col("ordens"), (snap) => {
      st.ordens = snap.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" }))).sort((a, b) => (b.numero || 0) - (a.numero || 0));
      if ($("osMsg").textContent === "Carregando...") setMsg($("osMsg"), "");
      render();
      if (st.detalhe && $("dlgOsDet").open) { const n = st.ordens.find((x) => x.id === st.detalhe.id); if (n) { st.detalhe = n; renderDetalhe(); } }
      tratarPendente();
    }, erro));
    st.unsubs.push(ouvir(fs, estado, col("ativos"), (snap) => {
      st.ativos = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.qr).localeCompare(String(b.qr), "pt-BR", { numeric: true }));
      tratarPendente();
    }, () => {}));
    getDocs(col("unidades")).then((us) => {
      st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada" && podeUnidade(estado, u.id)).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    }).catch(() => {});
  }
  /** Abre o que veio no endereço: #ordens?id=..., #ordens?chamado=... (nova OS do chamado), #ordens?ativo=... (nova OS do ativo). */
  async function tratarPendente() {
    const p = st.pendente;
    if (!p || !st.iniciado) return;
    if (p.id) {
      const o = st.ordens.find((x) => x.id === p.id);
      if (o) { st.pendente = null; abrirDetalhe(o.id); }
      return;
    }
    if (p.ativo) {
      if (!st.ativos.length) return;
      st.pendente = null;
      const a = st.ativos.find((x) => x.id === p.ativo);
      abrirEditor(null, a ? { ativoId: a.id } : {});
      return;
    }
    if (p.chamado) {
      st.pendente = null;
      try {
        const s = await getDoc(doc(db, "empresas", st.empresaId, "chamados", p.chamado));
        if (!s.exists()) throw new Error("chamado não encontrado");
        const c = s.data();
        abrirEditor(null, {
          titulo: c.titulo || "", descricao: c.descricao || "", solicitante: (c.solicitante && c.solicitante.nome) || "",
          unidadeId: c.unidadeId || "", unidadeNome: c.unidadeNome || "", chamadoId: p.chamado, chamadoNumero: c.numero || null,
          tecnico: euNome()
        });
      } catch (err) {
        setMsg($("osMsg"), "Não foi possível ler o chamado: " + (err.code || err.message), true);
      }
    }
  }

  /* ---------- lista ---------- */
  function filtradas() {
    const f = st.filtro, b = normalizar(f.busca);
    return st.ordens.filter((o) => {
      if (f.status === "abertas" && !aberta(o)) return false;
      if (f.status && f.status !== "abertas" && f.status !== "todas" && o.status !== f.status) return false;
      if (f.unidade && (o.unidadeNome || "") !== f.unidade) return false;
      if (f.tecnico && (o.tecnico || "") !== f.tecnico) return false;
      if (b && !normalizar([o.numero, o.codigoSigati, o.titulo, o.descricao, o.ativoQr, o.ativoNome, o.unidadeNome, o.solicitante, o.tecnico, o.fornecedor, o.chamadoNumero ? "chamado " + o.chamadoNumero : ""].join(" ")).includes(b)) return false;
      return true;
    });
  }
  function preencherFiltros() {
    const sel = (id, itens, rotulo) => {
      const s = $(id), atual = s.value;
      s.textContent = "";
      s.appendChild(el("option", { value: "", text: rotulo }));
      itens.forEach((v) => s.appendChild(el("option", { value: v, text: v })));
      s.value = itens.includes(atual) ? atual : "";
    };
    sel("osFUnidade", [...new Set(st.ordens.map((o) => o.unidadeNome).filter(Boolean))].sort(), "Todas as unidades");
    sel("osFTecnico", [...new Set(st.ordens.map((o) => o.tecnico).filter(Boolean))].sort(), "Todos os técnicos");
  }
  function kpi(rotulo, valor, sub) {
    return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: rotulo }), el("span", { class: "kpi-val", text: valor }), sub ? el("span", { class: "kpi-sub", text: sub }) : null]);
  }
  function render() {
    if (!st.iniciado) return;
    preencherFiltros();
    const box = $("osConteudo");
    box.textContent = "";
    const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
    const doMes = st.ordens.filter((o) => o.status === "Concluída" && tsData(o.concluidaEm) >= mes);
    const custoMes = doMes.reduce((s, o) => s + (Number(o.custoPecas) || 0) + (Number(o.custoServico) || 0), 0);
    const tempos = doMes.map((o) => (tsData(o.concluidaEm) - tsData(o.abertaEm)) / 3600000).filter((h) => h >= 0 && isFinite(h));
    const medio = tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null;
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("ABERTAS", String(st.ordens.filter(aberta).length), st.ordens.filter((o) => aberta(o) && o.prioridade === "Urgente").length + " urgentes"),
      kpi("AGUARDANDO", String(st.ordens.filter((o) => o.status.startsWith("Aguardando")).length), "peça ou terceiro"),
      kpi("CONCLUÍDAS NO MÊS", String(doMes.length), medio === null ? "" : "tempo médio " + (medio < 48 ? Math.round(medio) + " h" : Math.round(medio / 24) + " dias")),
      kpi("CUSTO NO MÊS", moeda(custoMes), "peças + serviço")
    ]));
    const lista = filtradas();
    if (!lista.length) {
      box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.ordens.length ? "Nenhuma OS com esses filtros." : "Nenhuma ordem de serviço ainda. Abra a primeira aqui, pela ficha de um ativo ou por um chamado de TI." })]));
      return;
    }
    const tb = el("tbody");
    lista.slice(0, 500).forEach((o) => {
      const tr = el("tr", { class: "iv-linha" + (aberta(o) ? "" : " off") }, [
        el("td", {}, [el("b", { text: "#" + o.numero }), el("span", { class: "muted small", text: dataCurta(o.abertaEm) })]),
        el("td", {}, [el("b", { text: o.titulo }), el("span", { class: "muted small", text: [o.tipo, o.chamadoNumero ? "chamado #" + o.chamadoNumero : ""].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("b", { text: o.ativoQr || "—" }), el("span", { class: "muted small", text: o.unidadeNome || "" })]),
        el("td", { text: o.tecnico || "—" }),
        el("td", {}, [el("span", { class: "badge " + (CLASSE_STATUS[o.status] || "b-sem-dados"), text: o.status }),
          CLASSE_PRIO[o.prioridade] && aberta(o) ? el("span", { class: "badge " + CLASSE_PRIO[o.prioridade], style: "margin-left:4px", text: o.prioridade }) : null])
      ]);
      tr.addEventListener("click", () => abrirDetalhe(o.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table os-tabela" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "OS" }), el("th", { text: "Título" }), el("th", { text: "Ativo / unidade" }), el("th", { text: "Técnico" }), el("th", { text: "Status" })])]), tb
    ])]));
    if (lista.length > 500) box.appendChild(el("p", { class: "muted small", text: "Mostrando 500 de " + lista.length + "." }));
  }

  /* ---------- cadastro ---------- */
  function opcoes(sel, itens, valor) {
    sel.textContent = "";
    itens.forEach((i) => sel.appendChild(el("option", { value: i, text: i })));
    sel.value = valor;
  }
  function abrirEditor(id, base) {
    const o = id ? st.ordens.find((x) => x.id === id) : null;
    st.edicao = o;
    const d = o || Object.assign({ status: "Aberta", tipo: "Corretiva", prioridade: "Normal" }, base || {});
    $("osEdTitulo").textContent = o ? "Editar OS #" + o.numero : "Nova ordem de serviço";
    $("osEdChamado").textContent = d.chamadoNumero ? "Ligada ao chamado #" + d.chamadoNumero : "";
    $("osEdChamado").dataset.id = d.chamadoId || "";
    $("osEdChamado").dataset.numero = d.chamadoNumero || "";
    const dl = $("osdlAtivos");
    dl.textContent = "";
    st.ativos.forEach((a) => dl.appendChild(el("option", { value: a.qr + " — " + (a.nome || "") + (a.unidadeNome ? " (" + a.unidadeNome + ")" : "") })));
    const ativo = d.ativoId ? st.ativos.find((a) => a.id === d.ativoId) : null;
    $("os_ativo").value = ativo ? ativo.qr + " — " + (ativo.nome || "") : d.ativoQr || "";
    const su = $("os_unidade");
    su.textContent = "";
    su.appendChild(el("option", { value: "", text: "Selecione" }));
    st.unidades.forEach((u) => su.appendChild(el("option", { value: u.id, text: u.nome })));
    if (d.unidadeNome && !st.unidades.some((u) => u.id === d.unidadeId)) su.appendChild(el("option", { value: "nome:" + d.unidadeNome, text: d.unidadeNome }));
    su.value = d.unidadeId && st.unidades.some((u) => u.id === d.unidadeId) ? d.unidadeId : d.unidadeNome ? "nome:" + d.unidadeNome : "";
    opcoes($("os_tipo"), TIPOS, d.tipo);
    opcoes($("os_prioridade"), PRIORIDADES, d.prioridade);
    opcoes($("os_status"), STATUS_OS, d.status);
    ["titulo", "descricao", "solicitante", "tecnico", "solucao", "fornecedor"].forEach((k) => { $("os_" + k).value = d[k] || ""; });
    $("os_custoPecas").value = d.custoPecas || "";
    $("os_custoServico").value = d.custoServico || "";
    $("os_emGarantia").checked = !!d.emGarantia;
    const dt = $("osdlTecnicos");
    dt.textContent = "";
    [...new Set([euNome(), ...st.ordens.map((x) => x.tecnico).filter(Boolean)])].forEach((t) => dt.appendChild(el("option", { value: t })));
    $("osMarcarBox").hidden = !!o;
    $("os_marcar").checked = !o;
    ajustarAtivo();
    setMsg($("osEdMsg"), "");
    $("dlgOs").showModal();
  }
  function ativoDoCampo() {
    const v = $("os_ativo").value.trim();
    if (!v) return null;
    const qr = v.split(" — ")[0].trim();
    return st.ativos.find((a) => a.qr === qr) || null;
  }
  function ajustarAtivo() {
    const a = ativoDoCampo();
    $("osAtivoInfo").textContent = a ? [a.tipo, a.marca, a.modelo, a.status].filter(Boolean).join(" · ") : $("os_ativo").value.trim() ? "Ativo não encontrado no inventário" : "Sem ativo (opcional)";
    if (a && a.unidadeId && st.unidades.some((u) => u.id === a.unidadeId)) $("os_unidade").value = a.unidadeId;
    $("os_marcar").disabled = !a;
    $("osSolucaoBox").hidden = !ENCERRADOS.includes($("os_status").value) && !$("os_solucao").value;
  }
  async function proximoNumero() {
    const ref = doc(db, "empresas", st.empresaId, "contadores", "os");
    return runTransaction(db, async (tx) => {
      const s = await tx.get(ref);
      const maior = st.ordens.reduce((m, o) => Math.max(m, o.numero || 0), 0);
      const valor = Math.max(s.exists() ? (s.data().valor || 0) : 0, maior) + 1;
      tx.set(ref, { valor });
      return valor;
    });
  }
  async function evento(osId, tipo, texto) {
    await addDoc(collection(doc(col("ordens"), osId), "eventos"), { tipo, texto, por: estado.email, nome: euNome(), quando: serverTimestamp() });
  }
  async function mudarStatusAtivo(ativoId, novo, texto) {
    const ref = doc(col("ativos"), ativoId);
    await updateDoc(ref, { status: novo, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
    await addDoc(collection(ref, "eventos"), { tipo: "status", texto, por: estado.email, nome: euNome(), quando: serverTimestamp() });
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("osEdMsg"), btn = $("btnSalvarOs");
    const titulo = $("os_titulo").value.trim();
    const status = $("os_status").value;
    const solucao = $("os_solucao").value.trim();
    if (!titulo) return setMsg(msg, "Informe o título da OS.", true);
    if (status === "Concluída" && !solucao) { $("osSolucaoBox").hidden = false; return setMsg(msg, "Descreva a solução para concluir a OS.", true); }
    const ativo = ativoDoCampo();
    if ($("os_ativo").value.trim() && !ativo) return setMsg(msg, "Escolha um ativo da lista (ou deixe em branco).", true);
    const antes = st.edicao;
    if (antes && antes.statusAtivoAnterior && antes.ativoId && (!ativo || ativo.id !== antes.ativoId)) {
      return setMsg(msg, "Esta OS colocou o ativo " + antes.ativoQr + " em manutenção; conclua-a antes de trocar o ativo.", true);
    }
    let unidadeId = $("os_unidade").value, unidadeNome = "";
    if (unidadeId.startsWith("nome:")) { unidadeNome = unidadeId.slice(5); unidadeId = ""; }
    else { const u = st.unidades.find((x) => x.id === unidadeId); unidadeNome = u ? u.nome : (ativo && ativo.unidadeNome) || ""; }
    if (estado.tiUnidades && !unidadeId && ativo) { unidadeId = ativo.unidadeId || ""; unidadeNome = ativo.unidadeNome || ""; }
    if (erroUnidade(estado, unidadeId)) return setMsg(msg, erroUnidade(estado, unidadeId), true);
    const agora = new Date();
    const dados = {
      titulo: titulo.slice(0, 200), descricao: $("os_descricao").value.trim().slice(0, 5000),
      tipo: $("os_tipo").value, prioridade: $("os_prioridade").value, status,
      ativoId: ativo ? ativo.id : "", ativoQr: ativo ? ativo.qr : "", ativoNome: ativo ? [ativo.nome, ativo.tipo].filter(Boolean).join(" · ") : "",
      unidadeId, unidadeNome, solicitante: $("os_solicitante").value.trim().slice(0, 120), tecnico: $("os_tecnico").value.trim().slice(0, 120),
      solucao: solucao.slice(0, 5000), custoPecas: numeroBr($("os_custoPecas").value), custoServico: numeroBr($("os_custoServico").value),
      fornecedor: $("os_fornecedor").value.trim().slice(0, 120), emGarantia: $("os_emGarantia").checked,
      atualizadoEm: serverTimestamp(), atualizadoPor: estado.email
    };
    if (status !== "Aberta" && !ENCERRADOS.includes(status) && !(antes && antes.iniciadaEm)) dados.iniciadaEm = agora;
    if (ENCERRADOS.includes(status) && !(antes && ENCERRADOS.includes(antes.status))) dados.concluidaEm = agora;
    if (!ENCERRADOS.includes(status)) dados.concluidaEm = null;
    btn.disabled = true;
    try {
      let id, numero;
      if (antes) {
        id = antes.id; numero = antes.numero;
        await setDoc(doc(col("ordens"), id), dados, { merge: true });
        if (antes.status !== status) await evento(id, "status", antes.status + " → " + status);
        if ((antes.tecnico || "") !== dados.tecnico) await evento(id, "tecnico", "Técnico: " + (dados.tecnico || "—"));
        if (ENCERRADOS.includes(status) && !ENCERRADOS.includes(antes.status) && solucao) await evento(id, "solucao", solucao);
        if (antes.status === status && (antes.tecnico || "") === dados.tecnico) await evento(id, "edicao", "OS editada");
      } else {
        numero = await proximoNumero();
        id = idOs(numero);
        const chamadoId = $("osEdChamado").dataset.id || "";
        Object.assign(dados, {
          numero, abertaEm: agora, abertaPor: estado.email, origem: "apis", statusAtivoAnterior: "",
          chamadoId, chamadoNumero: chamadoId ? Number($("osEdChamado").dataset.numero) || null : null
        });
        if (ativo && $("os_marcar").checked && !ENCERRADOS.includes(status)) dados.statusAtivoAnterior = ativo.status || "Ativo";
        await setDoc(doc(col("ordens"), id), dados);
        await evento(id, "abertura", "OS aberta: " + titulo + (ativo ? " (ativo " + ativo.qr + ")" : "") + (chamadoId ? " a partir do chamado #" + dados.chamadoNumero : ""));
        if (dados.statusAtivoAnterior) await mudarStatusAtivo(ativo.id, "Em manutenção", "Em manutenção pela OS #" + numero);
      }
      // Fechou: devolve o status anterior do ativo
      const anterior = antes ? antes.statusAtivoAnterior : dados.statusAtivoAnterior;
      const fechou = ENCERRADOS.includes(status) && !(antes && ENCERRADOS.includes(antes.status));
      if (fechou && anterior && dados.ativoId) {
        await mudarStatusAtivo(dados.ativoId, anterior, "Voltou para " + anterior + " (OS #" + numero + " " + status.toLowerCase() + ")");
        await updateDoc(doc(col("ordens"), id), { statusAtivoAnterior: "", atualizadoPor: estado.email });
      }
      $("dlgOs").close();
      setMsg($("osMsg"), "OS #" + numero + " salva.");
      if (!antes) abrirDetalhe(id);
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- detalhe ---------- */
  function abrirDetalhe(id) {
    const o = st.ordens.find((x) => x.id === id);
    if (!o) { st.pendente = { id }; return; }
    st.detalhe = o;
    $("osComentario").value = "";
    setMsg($("osDetMsg"), "");
    renderDetalhe();
    if (!$("dlgOsDet").open) $("dlgOsDet").showModal();
  }
  async function renderDetalhe() {
    const o = st.detalhe;
    $("osDetNumero").textContent = "OS #" + o.numero + (o.codigoSigati ? " · " + o.codigoSigati + " no SigaTI" : "");
    $("osDetTitulo").textContent = o.titulo;
    $("btnOsExcluir").hidden = !ehGestor();
    const box = $("osDetCorpo");
    box.textContent = "";
    box.appendChild(el("div", { class: "iv-det-topo" }, [
      el("span", { class: "badge " + (CLASSE_STATUS[o.status] || "b-sem-dados"), text: o.status }),
      el("span", { class: "badge " + (CLASSE_PRIO[o.prioridade] || "b-sem-dados"), text: o.prioridade }),
      el("span", { class: "muted small", text: o.tipo + (o.emGarantia ? " · em garantia" : "") })
    ]));
    const linha = (r, v) => (v === undefined || v === null || v === "" ? null : [el("dt", { text: r }), el("dd", { text: String(v) })]);
    const dl = (pares) => el("dl", { class: "acct iv-dl" }, pares.filter(Boolean).flat());
    const ativoLink = o.ativoId ? el("a", { href: "#inventario?qr=" + encodeURIComponent(o.ativoQr || o.ativoId), class: "lnk-btn", text: (o.ativoQr || o.ativoId) + (o.ativoNome ? " · " + o.ativoNome : "") }) : null;
    if (ativoLink) ativoLink.addEventListener("click", () => $("dlgOsDet").close());
    const chamadoLink = o.chamadoId ? el("a", { href: "#chamados?id=" + o.chamadoId + "&e=" + st.empresaId, class: "lnk-btn", text: "Chamado #" + (o.chamadoNumero || "") }) : null;
    if (chamadoLink) chamadoLink.addEventListener("click", () => $("dlgOsDet").close());
    box.appendChild(el("div", { class: "iv-det-grid" }, [
      el("section", { class: "p-card" }, [el("h3", { text: "Atendimento" }), dl([
        linha("Unidade", o.unidadeNome), linha("Solicitante", o.solicitante), linha("Técnico", o.tecnico),
        linha("Aberta em", dataCurta(o.abertaEm)), linha("Iniciada em", o.iniciadaEm ? dataCurta(o.iniciadaEm) : ""),
        linha(o.status === "Cancelada" ? "Cancelada em" : "Concluída em", o.concluidaEm ? dataCurta(o.concluidaEm) : "")
      ]), ativoLink ? el("p", {}, ["Ativo: ", ativoLink]) : null, chamadoLink ? el("p", {}, [chamadoLink]) : null]),
      el("section", { class: "p-card" }, [el("h3", { text: "Custos" }), dl([
        linha("Peças", o.custoPecas ? moeda(o.custoPecas) : ""), linha("Serviço", o.custoServico ? moeda(o.custoServico) : ""),
        linha("Total", (o.custoPecas || o.custoServico) ? moeda((Number(o.custoPecas) || 0) + (Number(o.custoServico) || 0)) : ""),
        linha("Fornecedor", o.fornecedor)
      ]), (o.custoPecas || o.custoServico || o.fornecedor) ? null : el("p", { class: "muted small", text: "Sem custos lançados." })])
    ]));
    if (o.descricao) box.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Descrição" }), el("p", { class: "pre", text: o.descricao })]));
    if (o.solucao) box.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Solução" }), el("p", { class: "pre", text: o.solucao })]));
    const hist = el("div", { class: "iv-hist" }, [el("p", { class: "muted small", text: "Carregando..." })]);
    box.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Linha do tempo" }), hist]));
    try {
      const evs = await getDocs(query(collection(doc(col("ordens"), o.id), "eventos"), orderBy("quando", "desc"), limit(100)));
      hist.textContent = "";
      if (evs.empty) hist.appendChild(el("p", { class: "muted small", text: "Sem eventos." }));
      evs.docs.forEach((d) => {
        const v = d.data({ serverTimestamps: "estimate" });
        hist.appendChild(el("div", { class: "iv-ev" + (v.tipo === "comentario" ? " os-com" : "") }, [el("span", { class: "muted small", text: dataCurta(v.quando) + " · " + (v.nome || v.por || "") }), el("span", { class: "pre", text: v.texto || "" })]));
      });
    } catch (err) {
      hist.textContent = "";
      hist.appendChild(el("p", { class: "muted small", text: "Linha do tempo indisponível." }));
    }
  }
  async function comentar() {
    const o = st.detalhe, t = $("osComentario").value.trim();
    if (!o || !t) return;
    $("btnOsComentar").disabled = true;
    try {
      await evento(o.id, "comentario", t.slice(0, 2000));
      await updateDoc(doc(col("ordens"), o.id), { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      $("osComentario").value = "";
      renderDetalhe();
    } catch (err) {
      setMsg($("osDetMsg"), "Não foi possível comentar: " + (err.code || err.message), true);
    } finally { $("btnOsComentar").disabled = false; }
  }
  async function excluir() {
    const o = st.detalhe, btn = $("btnOsExcluir");
    if (!o || !ehGestor()) return;
    if (btn.dataset.confirmar !== "1") {
      btn.dataset.confirmar = "1"; btn.textContent = "Confirmar exclusão";
      setMsg($("osDetMsg"), "Excluir apaga a OS #" + o.numero + ". Para encerrar sem apagar, mude o status para Cancelada.", true);
      setTimeout(() => { btn.dataset.confirmar = ""; btn.textContent = "Excluir"; }, 6000);
      return;
    }
    btn.disabled = true;
    try {
      if (o.statusAtivoAnterior && o.ativoId) await mudarStatusAtivo(o.ativoId, o.statusAtivoAnterior, "Voltou para " + o.statusAtivoAnterior + " (OS #" + o.numero + " excluída)");
      await deleteDoc(doc(col("ordens"), o.id));
      $("dlgOsDet").close();
      setMsg($("osMsg"), "OS #" + o.numero + " excluída.");
    } catch (err) {
      setMsg($("osDetMsg"), "Não foi possível excluir: " + (err.code || err.message), true);
    } finally { btn.disabled = false; btn.dataset.confirmar = ""; btn.textContent = "Excluir"; }
  }

  /* ---------- planilha ---------- */
  function exportar() {
    const lista = filtradas();
    const cab = ["OS", "ID_SIGATI", "TITULO", "TIPO", "PRIORIDADE", "STATUS", "QR_CODE", "ATIVO", "UNIDADE", "SOLICITANTE", "TECNICO", "CHAMADO", "ABERTA_EM", "CONCLUIDA_EM", "SOLUCAO", "CUSTO_PECAS", "CUSTO_SERVICO", "FORNECEDOR", "EM_GARANTIA"];
    const linhas = lista.map((o) => [o.numero, o.codigoSigati || "", o.titulo, o.tipo, o.prioridade, o.status, o.ativoQr || "", o.ativoNome || "", o.unidadeNome || "",
      o.solicitante || "", o.tecnico || "", o.chamadoNumero || "", dataCurta(o.abertaEm), o.concluidaEm ? dataCurta(o.concluidaEm) : "", o.solucao || "",
      Number(o.custoPecas) || 0, Number(o.custoServico) || 0, o.fornecedor || "", o.emGarantia ? "Sim" : "Não"]);
    baixarCsv("ordens-de-servico-" + new Date().toISOString().slice(0, 10) + ".csv", [cab].concat(linhas));
  }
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
    st.importacao = null;
    $("osImpArquivo").value = "";
    $("osImpResumo").textContent = "";
    $("btnOsImpConfirmar").disabled = true;
    setMsg($("osImpMsg"), "");
    $("dlgOsImportar").showModal();
  }
  async function lerImportacao() {
    const arq = $("osImpArquivo").files[0], msg = $("osImpMsg");
    st.importacao = null; $("btnOsImpConfirmar").disabled = true; $("osImpResumo").textContent = "";
    if (!arq) return;
    setMsg(msg, "Lendo a planilha...");
    try {
      const XLSX = await carregarXlsx();
      const wb = XLSX.read(await arq.arrayBuffer(), { type: "array" });
      const nomeAba = wb.SheetNames.find((n) => /^db_os$/i.test(n)) || wb.SheetNames.find((n) => /os|ordem/i.test(n) && !/evento/i.test(n)) || wb.SheetNames[0];
      const linhas = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { defval: "", raw: true });
      const { ordens, erros } = lerLinhasOs(linhas, st.ativos, st.unidades);
      const existentes = new Set(st.ordens.map((o) => o.numero));
      const novas = ordens.filter((o) => !existentes.has(o.numero)).length;
      const semAtivo = ordens.filter((o) => o.ativoQr && !st.ativos.some((a) => a.qr === o.ativoQr)).length;
      st.importacao = ordens;
      const r = $("osImpResumo");
      r.appendChild(el("p", {}, [el("b", { text: ordens.length + " ordens" }), " na aba \"" + nomeAba + "\": " + novas + " novas e " + (ordens.length - novas) + " que já existem (mesmo número; serão atualizadas)."]));
      if (semAtivo) r.appendChild(el("p", { class: "muted small", text: semAtivo + " OS citam ativos que ainda não estão no inventário (importe os ativos antes, se quiser o vínculo)." }));
      if (erros.length) r.appendChild(el("p", { class: "msg err", text: erros.length + " linha(s) ignorada(s): " + erros.slice(0, 8).map((e) => "linha " + e.linha + ": " + e.erro).join("; ") }));
      setMsg(msg, "");
      $("btnOsImpConfirmar").disabled = !ordens.length;
    } catch (err) {
      setMsg(msg, "Não foi possível ler a planilha: " + err.message, true);
    }
  }
  async function confirmarImportacao() {
    const ordens = st.importacao || [];
    if (!ordens.length) return;
    const msg = $("osImpMsg"), btn = $("btnOsImpConfirmar");
    btn.disabled = true;
    try {
      for (let i = 0; i < ordens.length; i += 400) {
        const lote = writeBatch(db);
        ordens.slice(i, i + 400).forEach((o) => {
          const d = Object.assign({}, o, { origem: "sigati", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email, importadoEm: serverTimestamp() });
          if (!d.abertaEm) d.abertaEm = new Date();
          lote.set(doc(col("ordens"), idOs(o.numero)), d, { merge: true });
        });
        await lote.commit();
        setMsg(msg, "Gravadas " + Math.min(i + 400, ordens.length) + " de " + ordens.length + "...");
      }
      const maior = ordens.reduce((m, o) => Math.max(m, o.numero), 0);
      const ref = doc(db, "empresas", st.empresaId, "contadores", "os");
      await runTransaction(db, async (tx) => {
        const s = await tx.get(ref);
        const atual = s.exists() ? s.data().valor || 0 : 0;
        if (maior > atual) tx.set(ref, { valor: maior });
      });
      $("dlgOsImportar").close();
      setMsg($("osMsg"), ordens.length + " ordens importadas. A próxima OS nova continua a numeração do SigaTI.");
    } catch (err) {
      setMsg(msg, "A importação parou: " + (err.code || err.message) + ". O que já foi gravado fica; rode de novo para completar.", true);
      btn.disabled = false;
    }
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    $("osEmpresa").addEventListener("change", () => {
      st.empresaId = $("osEmpresa").value;
      try { localStorage.setItem("axia-inv-empresa", st.empresaId); } catch (e) {}
      escutar(); render();
    });
    let t = null;
    $("osBusca").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = $("osBusca").value; render(); }, 200); });
    $("osFStatus").addEventListener("change", () => { st.filtro.status = $("osFStatus").value; render(); });
    $("osFUnidade").addEventListener("change", () => { st.filtro.unidade = $("osFUnidade").value; render(); });
    $("osFTecnico").addEventListener("change", () => { st.filtro.tecnico = $("osFTecnico").value; render(); });
    $("btnOsNova").addEventListener("click", () => abrirEditor(null, { tecnico: euNome() }));
    $("btnOsCsv").addEventListener("click", exportar);
    $("btnOsImportar").addEventListener("click", abrirImportacao);
    $("osImpArquivo").addEventListener("change", lerImportacao);
    $("btnOsImpConfirmar").addEventListener("click", confirmarImportacao);
    $("formOs").addEventListener("submit", salvar);
    $("os_ativo").addEventListener("change", ajustarAtivo);
    $("os_ativo").addEventListener("input", ajustarAtivo);
    $("os_status").addEventListener("change", ajustarAtivo);
    $("btnOsEditar").addEventListener("click", () => { const o = st.detalhe; $("dlgOsDet").close(); if (o) abrirEditor(o.id); });
    $("btnOsComentar").addEventListener("click", comentar);
    $("btnOsExcluir").addEventListener("click", excluir);
    ["dlgOs", "dlgOsDet", "dlgOsImportar"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }

  return { entrar, sair };
}
