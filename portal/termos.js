// APIS: Colaboradores e Termos de responsabilidade (Fase 3 da migração do SigaTI para o APIS).
//
// Firestore:
//   empresas/{e}/colaboradores/{id} -> { nome, cpf, rg, email, telefone, ramal, matricula, setor, cargo, unidadeId, unidadeNome,
//                                       status: "Ativo" | "Inativo", origem, atualizadoEm, atualizadoPor }
//   empresas/{e}/termos/{id}        -> { numero, status: "Emitido" | "Assinado" | "Devolvido" | "Cancelado",
//                                       colaborador: { id, nome, cpf, rg, email, cargo, setor },
//                                       empresa: { razaoSocial, cnpj, cidade, uf }, unidadeId, unidadeNome,
//                                       itens: [{ ativoId, qr, nome, tipo, marca, modelo, numSerie, imei1 }], ativoIds: [ids],
//                                       clausulas: [texto], observacoes, emitidoEm, emitidoPor, assinado: anexo | null, assinadoEm,
//                                       devolvidoEm, canceladoEm, motivoCancelamento, legado: { pdfUrl, assinadoUrl, itensResumo },
//                                       origem, codigoSigati, atualizadoEm, atualizadoPor }
//   empresas/{e}/inventarioConfig/termos -> { clausulas: [texto] }   (gestão)
//   empresas/{e}/contadores/termos  -> { valor }
// O termo guarda uma cópia dos dados na emissão: reimprimir sai igual, mesmo que o cadastro mude depois.
// PDF: pela impressão do navegador ("Salvar como PDF"). Termo assinado: arquivo privado no Drive, pelo robô (alvo "termo").

import { ouvir, podeUnidade, erroUnidade } from "./unidade.js?v=20261228c";
import { normalizar, idDoQr } from "./inventario.js?v=20261206d";

export const CLAUSULAS_PADRAO = [
  "Os equipamentos relacionados são de propriedade da EMPRESA e foram entregues ao COLABORADOR exclusivamente para uso nas atividades profissionais.",
  "O COLABORADOR compromete-se a zelar pela guarda, conservação e bom uso dos equipamentos, seguindo as orientações de segurança da informação da EMPRESA.",
  "É vedado ceder, emprestar ou permitir o uso dos equipamentos por terceiros, bem como instalar softwares não autorizados.",
  "Defeitos, perda, furto ou roubo devem ser comunicados imediatamente ao setor de TI; em caso de furto ou roubo, o COLABORADOR deve apresentar boletim de ocorrência.",
  "Danos causados por dolo, ou por culpa quando houver acordo entre as partes, poderão ser ressarcidos nos termos da legislação trabalhista aplicável (art. 462, § 1º, da CLT).",
  "Os equipamentos deverão ser devolvidos ao término do vínculo ou sempre que solicitado, nas mesmas condições em que foram recebidos, ressalvado o desgaste natural de uso.",
  "Os dados pessoais deste termo são tratados apenas para controle patrimonial e cumprimento de obrigações legais, conforme a Lei nº 13.709/2018 (LGPD)."
];
const STATUS_TERMO = { Emitido: "b-lento", Assinado: "b-ok", Devolvido: "b-sem-dados", Cancelado: "b-fora" };
const MAX_ANEXO = 10 * 1024 * 1024;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/* ---------- funções puras ---------- */
export function soDigitos(v) { return String(v || "").replace(/\D+/g, ""); }
export function formatarCpf(v) {
  let d = soDigitos(v);
  if (d.length >= 9 && d.length < 11) d = d.padStart(11, "0");
  return d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : String(v || "").trim();
}
export function mascararCpf(v) {
  const d = soDigitos(v).padStart(11, "0");
  return soDigitos(v) ? "***." + d.substr(3, 3) + "." + d.substr(6, 3) + "-**" : "";
}
/** Chave do colaborador: CPF (só dígitos) ou, sem CPF, o nome normalizado. */
export function idColaborador(c) {
  const d = soDigitos(c.cpf);
  if (d.length >= 9) return "cpf-" + d.padStart(11, "0");
  return "nome-" + normalizar(c.nome).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}
const pega = (l, ...nomes) => { for (const n of nomes) if (l[n] !== undefined && l[n] !== null && String(l[n]).trim() !== "") return String(l[n]).trim(); return ""; };
const cab = (k) => normalizar(k).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").toUpperCase();
/** Linhas de DB_Colaboradores ou DB_Responsaveis do SigaTI → colaboradores (juntando pelo CPF ou nome). */
export function lerLinhasColaboradores(linhas, unidades) {
  const porNome = new Map((unidades || []).map((u) => [normalizar(u.nome), u]));
  const porId = new Map((unidades || []).map((u) => [String(u.id), u]));
  const mapa = new Map();
  (linhas || []).forEach((bruta) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[cab(k)] = bruta[k]; });
    const nome = pega(l, "NOME_COMPLETO", "NOME");
    if (!nome) return;
    const uRaw = pega(l, "UNIDADE", "ID_UNIDADE");
    const u = porNome.get(normalizar(uRaw)) || porId.get(uRaw);
    const c = {
      nome, cpf: formatarCpf(pega(l, "CPF")), rg: pega(l, "RG"), email: pega(l, "EMAIL").toLowerCase(),
      telefone: pega(l, "WHATSAPP", "TELEFONE", "CELULAR"), ramal: pega(l, "RAMAL"), matricula: pega(l, "MATRICULA"),
      setor: pega(l, "SETOR", "DEPARTAMENTO"), cargo: pega(l, "CARGO", "FUNCAO"),
      unidadeId: u ? u.id : "", unidadeNome: u ? u.nome : uRaw,
      status: normalizar(pega(l, "STATUS")) === "inativo" ? "Inativo" : "Ativo"
    };
    const id = idColaborador(c);
    const antes = mapa.get(id);
    if (antes) Object.keys(c).forEach((k) => { if (!antes[k] && c[k]) antes[k] = c[k]; });
    else mapa.set(id, Object.assign({ id }, c));
  });
  return [...mapa.values()];
}
/** Linhas de DB_Termos do SigaTI → termos antigos (com os links do PDF e do assinado). */
export function lerLinhasTermos(linhas, ativos, colaboradores) {
  const porQr = new Map((ativos || []).map((a) => [String(a.qr), a]));
  const porNome = new Map((colaboradores || []).map((c) => [normalizar(c.nome), c]));
  const termos = [];
  (linhas || []).forEach((bruta) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[cab(k)] = bruta[k]; });
    const cod = pega(l, "ID_TERMO");
    const num = parseInt(cod.replace(/\D+/g, ""), 10);
    if (!num) return;
    const nome = pega(l, "RESPONSAVEL_NOME");
    const col = porNome.get(normalizar(nome));
    const qrs = pega(l, "QR_CODES").split(/[;,|]/).map((x) => x.trim()).filter(Boolean);
    const itens = qrs.map((qr) => { const a = porQr.get(qr); return { ativoId: a ? a.id : idDoQr(qr), qr, nome: a ? a.nome || "" : "", tipo: a ? a.tipo || "" : "", marca: a ? a.marca || "" : "", modelo: a ? a.modelo || "" : "", numSerie: a ? a.numSerie || "" : "", imei1: a ? a.imei1 || "" : "" }; });
    const st = ["Emitido", "Assinado", "Devolvido", "Cancelado"].find((s) => normalizar(s) === normalizar(pega(l, "STATUS"))) || "Emitido";
    const emit = l.EMITIDO_EM;
    termos.push({
      numero: num, codigoSigati: cod, status: st,
      colaborador: { id: col ? col.id : "", nome, cpf: "", rg: "", email: pega(l, "EMAIL_RESPONSAVEL"), cargo: "", setor: "" },
      empresa: { razaoSocial: pega(l, "EMPRESA"), cnpj: "", cidade: "", uf: "" }, unidadeId: "", unidadeNome: pega(l, "UNIDADE"),
      itens, ativoIds: itens.map((i) => i.ativoId), clausulas: [], observacoes: pega(l, "OBSERVACOES"),
      emitidoEm: typeof emit === "number" ? new Date(Math.round((emit - 25569) * 86400000) + 3 * 3600000) : emit instanceof Date ? emit : emit ? new Date(emit) : null,
      emitidoPor: pega(l, "EMITIDO_POR"), motivoCancelamento: pega(l, "MOTIVO_CANCELAMENTO"),
      legado: { pdfUrl: pega(l, "PDF_URL"), assinadoUrl: pega(l, "ASSINADO_URL"), itensResumo: pega(l, "ITENS_RESUMO"), cpfMascarado: pega(l, "CPF_MASCARADO") }
    });
  });
  return termos;
}

/* ============================================================
 * Módulo
 * ============================================================ */
export function criarTermos(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, collection, onSnapshot, serverTimestamp, writeBatch, runTransaction } = fs;

  const st = {
    empresaId: "", empresas: [], iniciado: false, aba: "termos", termos: [], colaboradores: [], ativos: [], unidades: [],
    clausulas: CLAUSULAS_PADRAO, unsubs: [], filtro: { busca: "", status: "" }, detalhe: null, edCol: null, importar: null, pendente: null
  };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const col = (nome) => collection(db, "empresas", st.empresaId, nome);
  const idTermo = (n) => "termo-" + String(n).padStart(6, "0");
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);

  /* ---------- robô (termo assinado) ---------- */
  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "anexo", alvo: "termo", idToken, empresaId: st.empresaId }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha ao processar o arquivo.");
    return j;
  }
  function lerBase64(arquivo) {
    return new Promise((ok, erro) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result).split(",")[1] || "");
      fr.onerror = () => erro(new Error("Não foi possível ler " + arquivo.name));
      fr.readAsDataURL(arquivo);
    });
  }
  async function baixarAssinado(t) {
    const j = await robo({ op: "baixar", termoId: t.id, arquivoId: t.assinado.id });
    const bin = atob(j.dados);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: j.tipo || "application/pdf" }));
    const a = el("a", { href: url, download: j.nome || "termo-assinado" });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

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
    const selE = $("tmEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    document.querySelectorAll("#tmAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && st.aba === "clausulas") st.aba = "termos";
    if (params.colaborador || params.id) st.pendente = params;
    render();
    tratarPendente();
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.iniciado = false;
    st.termos = []; st.colaboradores = []; st.ativos = []; st.unidades = [];
  }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.termos = []; st.colaboradores = []; st.ativos = [];
    const erro = (err) => setMsg($("tmMsg"), "Não foi possível carregar: " + (err.code || err.message), true);
    st.unsubs.push(ouvir(fs, estado, col("termos"), (s) => {
      st.termos = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" }))).sort((a, b) => (b.numero || 0) - (a.numero || 0));
      render(); tratarPendente();
      if (st.detalhe && $("dlgTermo").open) { const n = st.termos.find((x) => x.id === st.detalhe.id); if (n) { st.detalhe = n; renderDetalhe(); } }
    }, erro));
    st.unsubs.push(ouvir(fs, estado, col("colaboradores"), (s) => {
      st.colaboradores = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      render(); tratarPendente();
    }, erro));
    st.unsubs.push(ouvir(fs, estado, col("ativos"), (s) => {
      st.ativos = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.qr).localeCompare(String(b.qr), "pt-BR", { numeric: true }));
    }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "inventarioConfig", "termos"), (s) => {
      const c = s.exists() && s.data().clausulas;
      st.clausulas = Array.isArray(c) && c.length ? c : CLAUSULAS_PADRAO;
      if (st.aba === "clausulas") render();
    }, () => {}));
    getDocs(col("unidades")).then((us) => {
      st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada" && podeUnidade(estado, u.id)).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    }).catch(() => {});
  }
  function tratarPendente() {
    const p = st.pendente;
    if (!p) return;
    if (p.id) { const t = st.termos.find((x) => x.id === p.id); if (t) { st.pendente = null; abrirDetalhe(t.id); } return; }
    if (p.colaborador && st.colaboradores.length) { st.pendente = null; abrirEmissao(p.colaborador); }
  }

  /* ---------- telas ---------- */
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#tmAbas .cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const box = $("tmConteudo");
    box.textContent = "";
    if (st.aba === "termos") renderTermos(box);
    else if (st.aba === "colaboradores") renderColaboradores(box);
    else if (st.aba === "clausulas") renderClausulas(box);
  }
  function barraBusca(box, placeholder, filtros) {
    const bar = el("div", { class: "cfg-filtros ch-filtros" });
    const busca = el("input", { type: "search", placeholder, "aria-label": "Buscar", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); const n = $("tmConteudo").querySelector("input[type=search]"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
    bar.appendChild(busca);
    (filtros || []).forEach((f) => bar.appendChild(f));
    box.appendChild(bar);
  }
  function renderTermos(box) {
    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Emitir termo" });
    novo.addEventListener("click", () => abrirEmissao(""));
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", exportarTermos);
    barra.append(novo, csv);
    if (ehGestor()) {
      const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar do SigaTI" });
      imp.addEventListener("click", () => abrirImportacao("termos"));
      barra.appendChild(imp);
    }
    box.appendChild(barra);
    const selSt = el("select", { "aria-label": "Status" });
    [["", "Todos os status"], ["Emitido", "Emitido (aguardando assinatura)"], ["Assinado", "Assinado"], ["Devolvido", "Devolvido"], ["Cancelado", "Cancelado"]].forEach(([v, t]) => selSt.appendChild(el("option", { value: v, text: t })));
    selSt.value = st.filtro.status;
    selSt.addEventListener("change", () => { st.filtro.status = selSt.value; render(); });
    barraBusca(box, "Buscar colaborador, patrimônio, número...", [selSt]);
    const b = normalizar(st.filtro.busca);
    const lista = st.termos.filter((t) => (!st.filtro.status || t.status === st.filtro.status) &&
      (!b || normalizar([t.numero, t.codigoSigati, t.colaborador && t.colaborador.nome, t.unidadeNome, (t.itens || []).map((i) => i.qr + " " + i.nome).join(" ")].join(" ")).includes(b)));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.termos.length ? "Nenhum termo com esses filtros." : "Nenhum termo emitido ainda." })])); return; }
    const tb = el("tbody");
    lista.slice(0, 500).forEach((t) => {
      const tr = el("tr", { class: "iv-linha" + (t.status === "Cancelado" || t.status === "Devolvido" ? " off" : "") }, [
        el("td", {}, [el("b", { text: "#" + t.numero }), el("span", { class: "muted small", text: dataCurta(t.emitidoEm) })]),
        el("td", {}, [el("b", { text: (t.colaborador && t.colaborador.nome) || "—" }), el("span", { class: "muted small", text: t.unidadeNome || "" })]),
        el("td", { text: (t.itens || []).map((i) => i.qr).join(", ") || "—" }),
        el("td", {}, [el("span", { class: "badge " + (STATUS_TERMO[t.status] || "b-sem-dados"), text: t.status })])
      ]);
      tr.addEventListener("click", () => abrirDetalhe(t.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table tm-tabela" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Termo" }), el("th", { text: "Colaborador" }), el("th", { text: "Equipamentos" }), el("th", { text: "Status" })])]), tb
    ])]));
  }
  function renderColaboradores(box) {
    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Colaborador" });
    novo.addEventListener("click", () => abrirColaborador(null));
    const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar planilha" });
    imp.addEventListener("click", () => abrirImportacao("colaboradores"));
    imp.hidden = !!estado.tiUnidades;
    barra.append(novo, imp);
    box.appendChild(barra);
    barraBusca(box, "Buscar nome, cargo, setor, e-mail...");
    const b = normalizar(st.filtro.busca);
    const lista = st.colaboradores.filter((c) => !b || normalizar([c.nome, c.cargo, c.setor, c.email, c.unidadeNome, c.matricula].join(" ")).includes(b));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.colaboradores.length ? "Ninguém com essa busca." : "Nenhum colaborador cadastrado. Cadastre ou importe as abas DB_Colaboradores e DB_Responsaveis do SigaTI." })])); return; }
    const ativosDe = (c) => st.ativos.filter((a) => normalizar(a.responsavel) === normalizar(c.nome)).length;
    const termosDe = (c) => st.termos.filter((t) => t.colaborador && (t.colaborador.id === c.id || normalizar(t.colaborador.nome) === normalizar(c.nome)) && (t.status === "Emitido" || t.status === "Assinado")).length;
    const tb = el("tbody");
    lista.forEach((c) => {
      const termo = el("button", { type: "button", class: "lnk-btn", text: "Emitir termo" });
      termo.addEventListener("click", (e) => { e.stopPropagation(); abrirEmissao(c.id); });
      const tr = el("tr", { class: "iv-linha" + (c.status === "Inativo" ? " off" : "") }, [
        el("td", {}, [el("b", { text: c.nome }), el("span", { class: "muted small", text: [c.cargo, c.setor].filter(Boolean).join(" · ") })]),
        el("td", { text: c.unidadeNome || "—" }),
        el("td", { class: "small", text: mascararCpf(c.cpf) || "—" }),
        el("td", { class: "num", text: String(ativosDe(c)) }),
        el("td", { class: "num", text: String(termosDe(c)) }),
        el("td", {}, [termo])
      ]);
      tr.addEventListener("click", () => abrirColaborador(c.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table tm-tabela" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Colaborador" }), el("th", { text: "Unidade" }), el("th", { text: "CPF" }), el("th", { class: "num", text: "Ativos" }), el("th", { class: "num", text: "Termos vigentes" }), el("th", { text: "" })])]), tb
    ])]));
  }
  function renderClausulas(box) {
    const ta = el("textarea", { rows: "16", class: "tm-clausulas", "aria-label": "Cláusulas, uma por parágrafo" });
    ta.value = st.clausulas.join("\n\n");
    const msg = el("p", { class: "msg", role: "status" });
    const salvar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar cláusulas" });
    const padrao = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Voltar ao texto padrão" });
    padrao.addEventListener("click", () => { ta.value = CLAUSULAS_PADRAO.join("\n\n"); });
    salvar.addEventListener("click", async () => {
      const cl = ta.value.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
      if (!cl.length) return setMsg(msg, "Escreva pelo menos uma cláusula.", true);
      salvar.disabled = true;
      try {
        await setDoc(doc(db, "empresas", st.empresaId, "inventarioConfig", "termos"), { clausulas: cl, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
        setMsg(msg, "Cláusulas salvas. Valem para os próximos termos; os já emitidos não mudam.");
      } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
      finally { salvar.disabled = false; }
    });
    box.appendChild(el("section", { class: "p-card" }, [
      el("h2", { text: "Cláusulas do termo" }),
      el("p", { class: "muted small", text: "Uma cláusula por parágrafo (separe com uma linha em branco). Revise com o jurídico da empresa." }),
      ta, msg, el("div", { class: "row-btns" }, [padrao, salvar])
    ]));
  }

  /* ---------- colaborador ---------- */
  function abrirColaborador(id) {
    const c = id ? st.colaboradores.find((x) => x.id === id) : null;
    st.edCol = c;
    $("tcTitulo").textContent = c ? "Editar colaborador" : "Novo colaborador";
    const su = $("tc_unidadeId");
    su.textContent = "";
    su.appendChild(el("option", { value: "", text: "Selecione" }));
    st.unidades.forEach((u) => su.appendChild(el("option", { value: u.id, text: u.nome })));
    ["nome", "cpf", "rg", "email", "telefone", "ramal", "matricula", "setor", "cargo"].forEach((k) => { $("tc_" + k).value = (c && c[k]) || ""; });
    su.value = (c && c.unidadeId) || "";
    $("tc_status").value = (c && c.status) || "Ativo";
    setMsg($("tcMsg"), "");
    $("dlgColab").showModal();
  }
  async function salvarColaborador(e) {
    e.preventDefault();
    const msg = $("tcMsg");
    const d = {};
    ["nome", "cpf", "rg", "email", "telefone", "ramal", "matricula", "setor", "cargo", "status"].forEach((k) => { d[k] = $("tc_" + k).value.trim(); });
    if (!d.nome) return setMsg(msg, "Informe o nome.", true);
    const cpfD = soDigitos(d.cpf);
    if (cpfD && cpfD.length !== 11) return setMsg(msg, "CPF deve ter 11 dígitos.", true);
    d.cpf = formatarCpf(d.cpf);
    d.email = d.email.toLowerCase();
    d.unidadeId = $("tc_unidadeId").value;
    if (erroUnidade(estado, d.unidadeId)) return setMsg(msg, erroUnidade(estado, d.unidadeId), true);
    const u = st.unidades.find((x) => x.id === d.unidadeId);
    d.unidadeNome = u ? u.nome : (st.edCol && st.edCol.unidadeNome) || "";
    const id = st.edCol ? st.edCol.id : idColaborador(d);
    if (!st.edCol && st.colaboradores.some((x) => x.id === id)) return setMsg(msg, "Já existe um colaborador com esse CPF.", true);
    try {
      await setDoc(doc(col("colaboradores"), id), Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, st.edCol ? {} : { origem: "apis", criadoEm: serverTimestamp() }), { merge: true });
      $("dlgColab").close();
      setMsg($("tmMsg"), d.nome + " salvo.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
  }

  /* ---------- emissão ---------- */
  function abrirEmissao(colaboradorId) {
    const sc = $("te_colaborador");
    sc.textContent = "";
    sc.appendChild(el("option", { value: "", text: "Selecione o colaborador" }));
    st.colaboradores.filter((c) => c.status !== "Inativo").forEach((c) => sc.appendChild(el("option", { value: c.id, text: c.nome + (c.unidadeNome ? " · " + c.unidadeNome : "") })));
    sc.value = colaboradorId || "";
    $("te_busca").value = "";
    $("te_obs").value = "";
    $("te_responsavel").checked = true;
    st.selecao = new Set();
    if (colaboradorId) {
      const c = st.colaboradores.find((x) => x.id === colaboradorId);
      if (c) st.ativos.filter((a) => normalizar(a.responsavel) === normalizar(c.nome) && a.status !== "Descartado").forEach((a) => st.selecao.add(a.id));
    }
    renderSelecaoAtivos();
    setMsg($("teMsg"), st.colaboradores.length ? "" : "Cadastre o colaborador antes (aba Colaboradores).", !st.colaboradores.length);
    $("dlgEmitir").showModal();
  }
  function renderSelecaoAtivos() {
    const b = normalizar($("te_busca").value);
    const box = $("teAtivos");
    box.textContent = "";
    const lista = st.ativos.filter((a) => a.status !== "Descartado" && (st.selecao.has(a.id) || !b || normalizar([a.qr, a.nome, a.tipo, a.marca, a.modelo, a.numSerie, a.responsavel, a.unidadeNome].join(" ")).includes(b)));
    lista.sort((x, y) => (st.selecao.has(y.id) ? 1 : 0) - (st.selecao.has(x.id) ? 1 : 0));
    lista.slice(0, 80).forEach((a) => {
      const ck = el("input", { type: "checkbox", value: a.id });
      ck.checked = st.selecao.has(a.id);
      ck.addEventListener("change", () => { ck.checked ? st.selecao.add(a.id) : st.selecao.delete(a.id); $("teContagem").textContent = st.selecao.size + " selecionado(s)"; });
      box.appendChild(el("label", { class: "te-ativo" }, [ck, el("span", {}, [el("b", { text: a.qr }), " " + [a.nome, a.tipo, a.marca, a.modelo].filter(Boolean).join(" · "),
        el("span", { class: "muted small", text: " " + [a.unidadeNome, a.responsavel ? "com " + a.responsavel : ""].filter(Boolean).join(" · ") })])]));
    });
    if (!lista.length) box.appendChild(el("p", { class: "muted small", text: "Nenhum ativo encontrado." }));
    $("teContagem").textContent = st.selecao.size + " selecionado(s)";
  }
  async function proximoNumero() {
    const ref = doc(db, "empresas", st.empresaId, "contadores", "termos");
    return runTransaction(db, async (tx) => {
      const s = await tx.get(ref);
      const maior = st.termos.reduce((m, t) => Math.max(m, t.numero || 0), 0);
      const valor = Math.max(s.exists() ? (s.data().valor || 0) : 0, maior) + 1;
      tx.set(ref, { valor });
      return valor;
    });
  }
  async function emitir(e) {
    e.preventDefault();
    const msg = $("teMsg"), btn = $("btnEmitir");
    const c = st.colaboradores.find((x) => x.id === $("te_colaborador").value);
    if (!c) return setMsg(msg, "Escolha o colaborador.", true);
    const itensA = st.ativos.filter((a) => st.selecao.has(a.id));
    if (!itensA.length) return setMsg(msg, "Selecione pelo menos um equipamento.", true);
    const unidadesIt = [...new Set(itensA.map((a) => a.unidadeId || a.unidadeNome || ""))];
    if (unidadesIt.length > 1) return setMsg(msg, "Os equipamentos são de unidades diferentes. Emita um termo por unidade.", true);
    const uId = itensA[0].unidadeId || c.unidadeId || "";
    if (erroUnidade(estado, uId)) return setMsg(msg, "O equipamento está sem unidade no inventário. Peça à gestão para corrigir.", true);
    const u = st.unidades.find((x) => x.id === uId) || {};
    btn.disabled = true;
    try {
      const numero = await proximoNumero();
      const id = idTermo(numero);
      const termo = {
        numero, status: "Emitido",
        colaborador: { id: c.id, nome: c.nome, cpf: c.cpf || "", rg: c.rg || "", email: c.email || "", cargo: c.cargo || "", setor: c.setor || "" },
        empresa: { razaoSocial: u.razaoSocial || (estado.empresa && estado.empresa.nome) || "", cnpj: u.cnpj || "", cidade: u.cidade || "", uf: u.uf || "" },
        unidadeId: uId, unidadeNome: u.nome || itensA[0].unidadeNome || c.unidadeNome || "",
        itens: itensA.map((a) => ({ ativoId: a.id, qr: a.qr, nome: a.nome || "", tipo: a.tipo || "", marca: a.marca || "", modelo: a.modelo || "", numSerie: a.numSerie || "", imei1: a.imei1 || "" })),
        ativoIds: itensA.map((a) => a.id), clausulas: st.clausulas.slice(), observacoes: $("te_obs").value.trim().slice(0, 1500),
        emitidoEm: new Date(), emitidoPor: estado.email, emitidoPorNome: euNome(), assinado: null, origem: "apis",
        atualizadoEm: serverTimestamp(), atualizadoPor: estado.email
      };
      await setDoc(doc(col("termos"), id), termo);
      if ($("te_responsavel").checked) {
        const lote = writeBatch(db);
        itensA.filter((a) => a.responsavel !== c.nome).forEach((a) => lote.set(doc(col("ativos"), a.id), { responsavel: c.nome, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, { merge: true }));
        await lote.commit();
      }
      $("dlgEmitir").close();
      setMsg($("tmMsg"), "Termo #" + numero + " emitido.");
      st.detalhe = Object.assign({ id }, termo);
      abrirDetalhe(id, true);
    } catch (err) {
      setMsg(msg, "Não foi possível emitir: " + (err.code || err.message), true);
    } finally { btn.disabled = false; }
  }

  /* ---------- documento ---------- */
  function documento(t) {
    const d = tsData(t.emitidoEm) || new Date();
    const emp = t.empresa || {}, r = t.colaborador || {};
    const wrap = el("div", { class: "tm-doc" });
    wrap.appendChild(el("div", { class: "tm-emp" }, [el("strong", { text: emp.razaoSocial || "" }), emp.cnpj ? " · CNPJ " + emp.cnpj : "", (emp.cidade ? el("br") : null), emp.cidade ? [emp.cidade, emp.uf].filter(Boolean).join("/") : ""]));
    wrap.appendChild(el("h1", { text: "Termo de responsabilidade pela guarda e uso de equipamentos" }));
    const qual = [r.cpf ? ", inscrito(a) no CPF sob o nº " + r.cpf : "", r.rg ? ", RG " + r.rg : "", r.cargo ? ", na função de " + r.cargo : "", r.setor ? ", setor " + r.setor : ""].join("");
    wrap.appendChild(el("p", {}, ["Pelo presente termo, ", el("strong", { text: r.nome || "" }), qual + ", doravante COLABORADOR, declara ter recebido de ", el("strong", { text: emp.razaoSocial || "" }),
      ", doravante EMPRESA, os equipamentos abaixo, em perfeito estado de funcionamento, comprometendo-se com as condições a seguir."]));
    const tb = el("tbody");
    (t.itens || []).forEach((a, i) => tb.appendChild(el("tr", {}, [
      el("td", { text: String(i + 1) }), el("td", {}, [a.qr, el("br"), el("span", { class: "tm-sub", text: a.nome || "" })]), el("td", { text: a.tipo || "" }),
      el("td", { text: [a.marca, a.modelo].filter(Boolean).join(" ") }), el("td", {}, [a.numSerie || "-", a.imei1 ? el("br") : null, a.imei1 ? el("span", { class: "tm-sub", text: "IMEI " + a.imei1 }) : null])
    ])));
    wrap.appendChild(el("table", {}, [el("thead", {}, [el("tr", {}, ["#", "Patrimônio", "Tipo", "Marca / modelo", "Nº de série"].map((h) => el("th", { text: h })))]), tb]));
    wrap.appendChild(el("ol", {}, (t.clausulas || []).map((c) => el("li", { text: c }))));
    if (t.observacoes) wrap.appendChild(el("p", {}, [el("strong", { text: "Observações: " }), t.observacoes]));
    wrap.appendChild(el("p", { text: (emp.cidade ? emp.cidade + ", " : "") + d.getDate() + " de " + MESES[d.getMonth()] + " de " + d.getFullYear() + "." }));
    wrap.appendChild(el("div", { class: "tm-ass" }, [
      el("div", {}, [el("div", { class: "tm-linha" }, [r.nome || "", el("br"), "COLABORADOR"])]),
      el("div", {}, [el("div", { class: "tm-linha" }, [emp.razaoSocial || "", el("br"), "EMPRESA"])])
    ]));
    wrap.appendChild(el("div", { class: "tm-rod", text: "Termo nº " + t.numero + (t.codigoSigati ? " (" + t.codigoSigati + ")" : "") + " emitido pelo APIS em " + d.toLocaleDateString("pt-BR") + " · " + (t.itens || []).length + " equipamento(s)." }));
    return wrap;
  }
  function imprimir(t) {
    let area = $("areaImpressao");
    if (!area) { area = el("div", { id: "areaImpressao" }); document.body.appendChild(area); }
    area.textContent = "";
    area.appendChild(documento(t));
    document.body.classList.add("imprimindo");
    const antes = document.title;
    document.title = "Termo " + t.numero + " - " + ((t.colaborador && t.colaborador.nome) || "");
    const fim = () => { document.body.classList.remove("imprimindo"); document.title = antes; window.removeEventListener("afterprint", fim); };
    window.addEventListener("afterprint", fim);
    setTimeout(() => { window.print(); setTimeout(fim, 1500); }, 100);
  }
  function abrirDetalhe(id, recem) {
    const t = st.termos.find((x) => x.id === id) || (st.detalhe && st.detalhe.id === id ? st.detalhe : null);
    if (!t) { st.pendente = { id }; return; }
    st.detalhe = t;
    setMsg($("tdMsg"), recem ? "Termo emitido. Imprima ou salve em PDF, colha a assinatura e anexe o arquivo assinado aqui." : "");
    renderDetalhe();
    if (!$("dlgTermo").open) $("dlgTermo").showModal();
  }
  function renderDetalhe() {
    const t = st.detalhe;
    $("tdNumero").textContent = "Termo #" + t.numero + (t.codigoSigati ? " · " + t.codigoSigati + " no SigaTI" : "");
    $("tdTitulo").textContent = (t.colaborador && t.colaborador.nome) || "Termo";
    const vivo = t.status === "Emitido" || t.status === "Assinado";
    $("btnTdImprimir").hidden = !(t.itens && t.itens.length && t.clausulas && t.clausulas.length);
    $("btnTdAssinado").hidden = !vivo;
    $("btnTdDevolver").hidden = !vivo;
    $("btnTdCancelar").hidden = !(t.status === "Emitido" && ehGestor());
    const box = $("tdCorpo");
    box.textContent = "";
    const topo = el("div", { class: "iv-det-topo" }, [el("span", { class: "badge " + (STATUS_TERMO[t.status] || "b-sem-dados"), text: t.status }),
      el("span", { class: "muted small", text: "Emitido em " + dataCurta(t.emitidoEm) + (t.emitidoPorNome || t.emitidoPor ? " por " + (t.emitidoPorNome || t.emitidoPor) : "") })]);
    box.appendChild(topo);
    const arqs = el("div", { class: "row-btns" });
    if (t.assinado) { const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Baixar termo assinado" }); b.addEventListener("click", () => baixarAssinado(t).catch((err) => setMsg($("tdMsg"), err.message, true))); arqs.appendChild(b); }
    const leg = t.legado || {};
    if (leg.pdfUrl) arqs.appendChild(el("a", { href: leg.pdfUrl, target: "_blank", rel: "noopener", class: "pill-btn btn-ghost", text: "PDF (SigaTI)" }));
    if (leg.assinadoUrl) arqs.appendChild(el("a", { href: leg.assinadoUrl, target: "_blank", rel: "noopener", class: "pill-btn btn-ghost", text: "Assinado (SigaTI)" }));
    if (arqs.childNodes.length) box.appendChild(arqs);
    if (t.status === "Cancelado" && t.motivoCancelamento) box.appendChild(el("p", { class: "msg err", text: "Cancelado: " + t.motivoCancelamento }));
    if (t.devolvidoEm) box.appendChild(el("p", { class: "muted small", text: "Devolvido em " + dataCurta(t.devolvidoEm) }));
    if (t.clausulas && t.clausulas.length) box.appendChild(el("div", { class: "tm-previa" }, [documento(t)]));
    else box.appendChild(el("p", { class: "muted", text: "Termo importado do SigaTI: " + (leg.itensResumo || (t.itens || []).map((i) => i.qr).join(", ")) }));
  }
  async function anexarAssinado(arquivo) {
    const t = st.detalhe, msg = $("tdMsg");
    if (!arquivo) return;
    if (!/^(application\/pdf|image\/(png|jpeg|webp))$/i.test(arquivo.type || "")) return setMsg(msg, "Envie PDF, JPG ou PNG.", true);
    if (arquivo.size > MAX_ANEXO) return setMsg(msg, "Arquivo maior que 10 MB.", true);
    setMsg(msg, "Enviando...");
    try {
      const j = await robo({ op: "enviar", termoId: t.id, nome: "Termo " + t.numero + " - assinado" + (/pdf/i.test(arquivo.type) ? ".pdf" : ".jpg"), tipo: arquivo.type, dados: await lerBase64(arquivo) });
      await updateDoc(doc(col("termos"), t.id), { assinado: j.anexo, status: "Assinado", assinadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      setMsg(msg, "Termo assinado anexado.");
    } catch (err) { setMsg(msg, "Não foi possível anexar: " + (err.code || err.message), true); }
  }
  async function devolver() {
    const t = st.detalhe, btn = $("btnTdDevolver");
    if (btn.dataset.confirmar !== "1") {
      btn.dataset.confirmar = "1"; btn.textContent = "Confirmar devolução";
      setMsg($("tdMsg"), "Registra que os " + (t.itens || []).length + " equipamentos voltaram e tira o colaborador como responsável deles no inventário.", true);
      setTimeout(() => { btn.dataset.confirmar = ""; btn.textContent = "Registrar devolução"; }, 6000);
      return;
    }
    btn.disabled = true;
    try {
      await updateDoc(doc(col("termos"), t.id), { status: "Devolvido", devolvidoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      const nome = t.colaborador && t.colaborador.nome;
      const lote = writeBatch(db);
      let n = 0;
      (t.ativoIds || []).forEach((aid) => { const a = st.ativos.find((x) => x.id === aid); if (a && normalizar(a.responsavel) === normalizar(nome)) { n++; lote.set(doc(col("ativos"), aid), { responsavel: "", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, { merge: true }); } });
      if (n) await lote.commit();
      setMsg($("tdMsg"), "Devolução registrada.");
    } catch (err) { setMsg($("tdMsg"), "Não foi possível registrar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; btn.dataset.confirmar = ""; btn.textContent = "Registrar devolução"; }
  }
  async function cancelar() {
    const t = st.detalhe, mot = $("tdMotivo");
    if (mot.hidden) { mot.hidden = false; mot.focus(); setMsg($("tdMsg"), "Escreva o motivo e clique em Cancelar termo de novo."); return; }
    if (!mot.value.trim()) return setMsg($("tdMsg"), "Informe o motivo do cancelamento.", true);
    try {
      await updateDoc(doc(col("termos"), t.id), { status: "Cancelado", canceladoEm: serverTimestamp(), motivoCancelamento: mot.value.trim().slice(0, 500), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      mot.hidden = true; mot.value = "";
      setMsg($("tdMsg"), "Termo cancelado.");
    } catch (err) { setMsg($("tdMsg"), "Não foi possível cancelar: " + (err.code || err.message), true); }
  }
  function exportarTermos() {
    const c = ["TERMO", "ID_SIGATI", "STATUS", "COLABORADOR", "UNIDADE", "EQUIPAMENTOS", "EMITIDO_EM", "EMITIDO_POR", "ASSINADO_EM", "DEVOLVIDO_EM"];
    baixarCsv("termos-" + new Date().toISOString().slice(0, 10) + ".csv", [c].concat(st.termos.map((t) => [t.numero, t.codigoSigati || "", t.status, (t.colaborador && t.colaborador.nome) || "", t.unidadeNome || "",
      (t.itens || []).map((i) => i.qr).join(" "), dataCurta(t.emitidoEm), t.emitidoPor || "", t.assinadoEm ? dataCurta(t.assinadoEm) : "", t.devolvidoEm ? dataCurta(t.devolvidoEm) : ""])));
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
  function abrirImportacao(tipo) {
    st.importar = { tipo, dados: null };
    $("tiTitulo").textContent = tipo === "termos" ? "Importar termos do SigaTI" : "Importar colaboradores";
    $("tiAjuda").textContent = tipo === "termos"
      ? "Baixe a aba DB_Termos do SigaTI como Excel. Importe antes os ativos e os colaboradores. Os links do PDF e do assinado continuam valendo; o número do termo é a chave."
      : "Baixe as abas DB_Colaboradores e/ou DB_Responsaveis do SigaTI como Excel (pode ser o mesmo arquivo). Quem tem o mesmo CPF (ou nome) vira uma pessoa só; importar de novo atualiza.";
    $("tiArquivo").value = "";
    $("tiResumo").textContent = "";
    $("btnTiConfirmar").disabled = true;
    setMsg($("tiMsg"), "");
    $("dlgTmImportar").showModal();
  }
  async function lerImportacao() {
    const arq = $("tiArquivo").files[0], msg = $("tiMsg");
    st.importar.dados = null; $("btnTiConfirmar").disabled = true; $("tiResumo").textContent = "";
    if (!arq) return;
    setMsg(msg, "Lendo a planilha...");
    try {
      const XLSX = await carregarXlsx();
      const wb = XLSX.read(await arq.arrayBuffer(), { type: "array" });
      const linhasDe = (re) => wb.SheetNames.filter((n) => re.test(n)).flatMap((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: "", raw: true }));
      if (st.importar.tipo === "termos") {
        let linhas = linhasDe(/termo/i);
        if (!linhas.length) linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });
        const termos = lerLinhasTermos(linhas, st.ativos, st.colaboradores);
        st.importar.dados = termos;
        $("tiResumo").appendChild(el("p", {}, [el("b", { text: termos.length + " termos" }), " encontrados."]));
      } else {
        let linhas = linhasDe(/colab|respons/i);
        if (!linhas.length) linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });
        const cols = lerLinhasColaboradores(linhas, st.unidades);
        const novos = cols.filter((c) => !st.colaboradores.some((x) => x.id === c.id)).length;
        st.importar.dados = cols;
        $("tiResumo").appendChild(el("p", {}, [el("b", { text: cols.length + " colaboradores" }), ": " + novos + " novos e " + (cols.length - novos) + " que já existem (serão atualizados)."]));
      }
      setMsg(msg, "");
      $("btnTiConfirmar").disabled = !(st.importar.dados && st.importar.dados.length);
    } catch (err) { setMsg(msg, "Não foi possível ler a planilha: " + err.message, true); }
  }
  async function confirmarImportacao() {
    const { tipo, dados } = st.importar || {};
    if (!dados || !dados.length) return;
    const msg = $("tiMsg"), btn = $("btnTiConfirmar");
    btn.disabled = true;
    try {
      for (let i = 0; i < dados.length; i += 400) {
        const lote = writeBatch(db);
        dados.slice(i, i + 400).forEach((d) => {
          const base = { origem: "sigati", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email, importadoEm: serverTimestamp() };
          if (tipo === "termos") lote.set(doc(col("termos"), idTermo(d.numero)), Object.assign({}, d, base, { emitidoEm: d.emitidoEm || new Date() }), { merge: true });
          else { const c = Object.assign({}, d); delete c.id; lote.set(doc(col("colaboradores"), d.id), Object.assign(c, base), { merge: true }); }
        });
        await lote.commit();
        setMsg(msg, "Gravados " + Math.min(i + 400, dados.length) + " de " + dados.length + "...");
      }
      if (tipo === "termos") {
        const maior = dados.reduce((m, t) => Math.max(m, t.numero), 0);
        const ref = doc(db, "empresas", st.empresaId, "contadores", "termos");
        await runTransaction(db, async (tx) => { const s = await tx.get(ref); const v = s.exists() ? s.data().valor || 0 : 0; if (maior > v) tx.set(ref, { valor: maior }); });
      }
      $("dlgTmImportar").close();
      setMsg($("tmMsg"), dados.length + (tipo === "termos" ? " termos" : " colaboradores") + " importados.");
    } catch (err) {
      setMsg(msg, "A importação parou: " + (err.code || err.message) + ". Rode de novo para completar.", true);
      btn.disabled = false;
    }
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    document.querySelectorAll("#tmAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; st.filtro.busca = ""; render(); }));
    $("tmEmpresa").addEventListener("change", () => {
      st.empresaId = $("tmEmpresa").value;
      try { localStorage.setItem("axia-inv-empresa", st.empresaId); } catch (e) {}
      escutar(); render();
    });
    $("formColab").addEventListener("submit", salvarColaborador);
    $("formEmitir").addEventListener("submit", emitir);
    $("te_busca").addEventListener("input", renderSelecaoAtivos);
    $("te_colaborador").addEventListener("change", () => {
      const c = st.colaboradores.find((x) => x.id === $("te_colaborador").value);
      if (c && !st.selecao.size) st.ativos.filter((a) => normalizar(a.responsavel) === normalizar(c.nome) && a.status !== "Descartado").forEach((a) => st.selecao.add(a.id));
      renderSelecaoAtivos();
    });
    $("btnTdImprimir").addEventListener("click", () => st.detalhe && imprimir(st.detalhe));
    $("btnTdAssinado").addEventListener("click", () => $("tdArquivo").click());
    $("tdArquivo").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; anexarAssinado(f); });
    $("btnTdDevolver").addEventListener("click", devolver);
    $("btnTdCancelar").addEventListener("click", cancelar);
    $("tiArquivo").addEventListener("change", lerImportacao);
    $("btnTiConfirmar").addEventListener("click", confirmarImportacao);
    ["dlgColab", "dlgEmitir", "dlgTermo", "dlgTmImportar"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }

  return { entrar, sair };
}
