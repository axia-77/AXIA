// APIS · Gestão de Processos: Pesquisas (Etapa P6) — NPS, clima (humor da equipe) e enquetes.
//
// Firestore (por empresa):
//   empresas/{e}/pesquisas/{id} -> { tipo: "nps" | "clima" | "enquete", titulo, descricao, perguntas: [Pergunta],
//        publico: "todos" | "selecao", unidades: [ids], perfis: [ids], destinatarios: [emails] (calculado ao salvar),
//        obrigatoria, anonima, inicio, fim ("AAAA-MM-DD"), status: "rascunho" | "ativa" | "encerrada",
//        etiquetas: [textos], autor: { email, nome }, criadoEm, atualizadoEm }
//     Pergunta = { id, texto, tipo: "nps" | "humor" | "escala" | "unica" | "multipla" | "texto", opcoes: [textos], obrigatoria }
//     /respondentes/{email} -> { quando }   (marca quem já respondeu; garante uma resposta por pessoa)
//     /respostas/{id}       -> { respostas: { [perguntaId]: valor }, unidadeId, unidadeNome, email? (sem e-mail se anônima), quando }
// NPS = % promotores (9 e 10) − % detratores (0 a 6). Humor: 1 a 5 (muito mal a muito bem); clima = % de 4 e 5.

export const TIPOS_PESQ = { nps: "NPS", clima: "Clima da equipe", enquete: "Enquete" };
const TIPOS_PERG = { nps: "Nota de 0 a 10 (NPS)", humor: "Humor (5 carinhas)", escala: "Escala de 1 a 5", unica: "Escolha única", multipla: "Múltipla escolha", texto: "Texto livre" };
const HUMOR = ["😣", "🙁", "😐", "🙂", "😄"];
const HUMOR_TXT = ["Muito mal", "Mal", "Normal", "Bem", "Muito bem"];
const HOJE = () => new Date().toLocaleDateString("sv-SE");
const fmtData = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");

export function criarPesquisas(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, aoMudarPendentes } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, serverTimestamp, writeBatch } = fs;
  const st = { empresaId: "", iniciado: false, eventos: false, unsubs: [], lista: [], respondidas: new Set(), conferidas: new Set(), aba: "responder", editando: null, perguntas: [], aberta: null, obrigatoriaMostrada: false };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const col = (n) => collection(db, "empresas", st.empresaId, n);
  const novoId = () => Math.random().toString(36).slice(2, 10);
  const ativaHoje = (p) => p.status === "ativa" && (!p.inicio || p.inicio <= HOJE()) && (!p.fim || p.fim >= HOJE());
  const paraMim = (p) => p.publico === "todos" || (p.destinatarios || []).includes(estado.email);
  const pendentes = () => st.lista.filter((p) => ativaHoje(p) && paraMim(p) && !st.respondidas.has(p.id));

  /* ---------- carga ---------- */
  async function iniciar() {
    if (!st.eventos) { st.eventos = true; ligarEventos(); }
    if (st.iniciado) return;
    st.iniciado = true;
    st.empresaId = estado.empresa.id;
    const erro = (err) => setMsg($("peMsg"), "Não foi possível carregar as pesquisas: " + (err.code || err.message), true);
    const juntar = {};
    const montar = (chave, docs) => {
      juntar[chave] = docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      const m = new Map(); Object.values(juntar).flat().forEach((p) => m.set(p.id, p));
      st.lista = [...m.values()].sort((a, b) => String(b.inicio || "").localeCompare(String(a.inicio || "")));
      conferir().then(() => { render(); mostrarObrigatoria(); });
    };
    if (ehGestor()) st.unsubs.push(onSnapshot(col("pesquisas"), (s) => montar("g", s.docs), erro));
    else {
      st.unsubs.push(onSnapshot(query(col("pesquisas"), where("status", "==", "ativa"), where("publico", "==", "todos")), (s) => montar("t", s.docs), erro));
      st.unsubs.push(onSnapshot(query(col("pesquisas"), where("status", "==", "ativa"), where("destinatarios", "array-contains", estado.email)), (s) => montar("d", s.docs), erro));
    }
  }
  async function conferir() {
    const falta = st.lista.filter((p) => ativaHoje(p) && paraMim(p) && !st.conferidas.has(p.id));
    await Promise.all(falta.map(async (p) => {
      st.conferidas.add(p.id);
      const s = await getDoc(doc(db, "empresas", st.empresaId, "pesquisas", p.id, "respondentes", estado.email)).catch(() => null);
      if (s && s.exists()) st.respondidas.add(p.id);
    }));
    if (aoMudarPendentes) aoMudarPendentes(pendentes().length);
  }
  function sair() { st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false; st.lista = []; st.respondidas = new Set(); st.conferidas = new Set(); st.obrigatoriaMostrada = false; }
  /** Pesquisa obrigatória pendente: abre sozinha, uma vez por sessão, e não fecha sem responder. */
  function mostrarObrigatoria() {
    if (st.obrigatoriaMostrada || $("dlgResponder").open || ehGestor()) return; // a gestão não é obrigada (ela cria as pesquisas)
    const p = pendentes().find((x) => x.obrigatoria);
    if (!p) return;
    st.obrigatoriaMostrada = true;
    abrirResponder(p, true);
  }

  /* ---------- tela ---------- */
  async function entrar() {
    await iniciar();
    document.querySelectorAll("#peAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    $("btnNovaPesq").hidden = !ehGestor();
    if (!ehGestor() && st.aba !== "responder") st.aba = "responder";
    render();
  }
  function kpi(r, v, s) { return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: String(v) }), s ? el("span", { class: "kpi-sub", text: s }) : null]); }
  function render() {
    if (!$("peConteudo")) return;
    document.querySelectorAll("#peAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const box = $("peConteudo");
    box.textContent = "";
    if (st.aba === "gerenciar") return renderGerenciar(box);
    const minhas = st.lista.filter((p) => ativaHoje(p) && paraMim(p));
    if (!minhas.length) { box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhuma pesquisa aberta para você agora." })); return; }
    minhas.forEach((p) => {
      const feita = st.respondidas.has(p.id);
      const b = el("button", { type: "button", class: "pill-btn " + (feita ? "btn-ghost" : "btn-primary"), text: feita ? "Respondida" : "Responder", disabled: feita });
      b.addEventListener("click", () => abrirResponder(p));
      box.appendChild(el("div", { class: "p-card co-modelo" }, [
        el("div", {}, [el("div", { class: "tags" }, [el("span", { class: "tag", text: TIPOS_PESQ[p.tipo] }), p.obrigatoria ? el("span", { class: "tag tag-novo", text: "Obrigatória" }) : null, p.anonima ? el("span", { class: "tag tag-muted", text: "Anônima" }) : null]),
          el("b", { text: p.titulo }), el("span", { class: "muted small", style: "display:block", text: (p.descricao || "") + (p.fim ? " · até " + fmtData(p.fim) : "") })]),
        b]));
    });
  }

  /* ---------- responder ---------- */
  function abrirResponder(p, obrigatoria) {
    st.aberta = p;
    $("rpTitulo").textContent = p.titulo;
    $("rpDesc").textContent = (p.descricao || "") + (p.anonima ? " Suas respostas são anônimas: a empresa vê só o total e a unidade." : "");
    $("rpFechar").hidden = !!obrigatoria;
    const box = $("rpPerguntas");
    box.textContent = "";
    (p.perguntas || []).forEach((q, i) => {
      const nome = "rp_" + q.id;
      let corpo;
      if (q.tipo === "nps" || q.tipo === "escala") {
        const ns = q.tipo === "nps" ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5];
        corpo = el("div", { class: "rp-escala" + (q.tipo === "nps" ? " rp-nps" : ""), role: "radiogroup" }, ns.map((n) => el("label", { class: "rp-op" }, [el("input", { type: "radio", name: nome, value: String(n) }), el("span", { text: String(n) })])));
        if (q.tipo === "nps") corpo = el("div", {}, [corpo, el("div", { class: "rp-legenda muted small" }, [el("span", { text: "Nada provável" }), el("span", { text: "Muito provável" })])]);
      } else if (q.tipo === "humor") {
        corpo = el("div", { class: "rp-escala rp-humor", role: "radiogroup" }, HUMOR.map((h, j) => el("label", { class: "rp-op", title: HUMOR_TXT[j] }, [el("input", { type: "radio", name: nome, value: String(j + 1) }), el("span", { text: h }), el("small", { text: HUMOR_TXT[j] })])));
      } else if (q.tipo === "unica" || q.tipo === "multipla") {
        corpo = el("div", { class: "nc-opcoes" }, (q.opcoes || []).map((o) => el("label", { class: "f-check" }, [el("input", { type: q.tipo === "unica" ? "radio" : "checkbox", name: nome, value: o }), " " + o])));
      } else {
        corpo = el("textarea", { name: nome, rows: "3", maxlength: "2000" });
      }
      box.appendChild(el("div", { class: "rp-perg" }, [el("b", { text: (i + 1) + ". " + q.texto + (q.obrigatoria !== false ? " *" : "") }), corpo]));
    });
    const selU = $("rpUnidade");
    selU.textContent = "";
    (estado.unidades || []).forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome })));
    $("rpUnidadeBox").hidden = (estado.unidades || []).length < 2;
    setMsg($("rpMsg"), "");
    if (!$("dlgResponder").open) $("dlgResponder").showModal();
  }
  async function enviar(e) {
    e.preventDefault();
    const p = st.aberta, msg = $("rpMsg");
    const respostas = {};
    for (const q of p.perguntas || []) {
      const nome = "rp_" + q.id;
      let v;
      if (q.tipo === "multipla") v = [...document.querySelectorAll('input[name="' + nome + '"]:checked')].map((i) => i.value);
      else if (q.tipo === "texto") v = (document.querySelector('textarea[name="' + nome + '"]').value || "").trim();
      else { const r = document.querySelector('input[name="' + nome + '"]:checked'); v = r ? (["nps", "escala", "humor"].includes(q.tipo) ? Number(r.value) : r.value) : null; }
      const vazio = v === null || v === "" || (Array.isArray(v) && !v.length);
      if (vazio && q.obrigatoria !== false) return setMsg(msg, "Responda: " + q.texto, true);
      if (!vazio) respostas[q.id] = v;
    }
    const uni = (estado.unidades || []).find((u) => u.id === ($("rpUnidadeBox").hidden ? ((estado.unidades || [])[0] || {}).id : $("rpUnidade").value));
    const resp = { respostas, unidadeId: uni ? uni.id : "", unidadeNome: uni ? uni.nome : "", quando: serverTimestamp() };
    if (!p.anonima) Object.assign(resp, { email: estado.email, nome: euNome() });
    $("btnEnviarResp").disabled = true;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "empresas", st.empresaId, "pesquisas", p.id, "respondentes", estado.email), { quando: serverTimestamp() });
      batch.set(doc(collection(db, "empresas", st.empresaId, "pesquisas", p.id, "respostas")), resp);
      await batch.commit();
      st.respondidas.add(p.id);
      if (aoMudarPendentes) aoMudarPendentes(pendentes().length);
      $("dlgResponder").close();
      setMsg($("peMsg"), "Obrigado! Resposta enviada.");
      render();
      setTimeout(mostrarObrigatoriaSeguinte, 400);
    } catch (err) {
      setMsg(msg, "Não foi possível enviar: " + (err.code || err.message), true);
    } finally { $("btnEnviarResp").disabled = false; }
  }
  function mostrarObrigatoriaSeguinte() { if (ehGestor()) return; const p = pendentes().find((x) => x.obrigatoria); if (p) abrirResponder(p, true); }

  /* ---------- gestão ---------- */
  function renderGerenciar(box) {
    const ativas = st.lista.filter((p) => p.status === "ativa").length;
    box.appendChild(el("div", { class: "kpis" }, [kpi("PESQUISAS", st.lista.length), kpi("ATIVAS", ativas), kpi("OBRIGATÓRIAS ATIVAS", st.lista.filter((p) => p.status === "ativa" && p.obrigatoria).length)]));
    const tb = el("tbody");
    st.lista.forEach((p) => {
      const ver = el("button", { type: "button", class: "lnk-btn", text: "Resultado" });
      ver.addEventListener("click", () => abrirResultado(p));
      const ed = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
      ed.addEventListener("click", () => abrirEditor(p));
      const sitTxt = { rascunho: "Rascunho", ativa: ativaHoje(p) ? "Aberta" : p.inicio > HOJE() ? "Agendada" : "Fora do período", encerrada: "Encerrada" }[p.status];
      tb.appendChild(el("tr", {}, [el("td", {}, [el("b", { text: p.titulo })]), el("td", { text: TIPOS_PESQ[p.tipo] }),
        el("td", { text: p.publico === "todos" ? "Toda a empresa" : (p.destinatarios || []).length + " pessoas" }), el("td", { text: fmtData(p.inicio) + " a " + fmtData(p.fim) }),
        el("td", {}, [el("span", { class: "tag", text: sitTxt }), p.obrigatoria ? el("span", { class: "tag tag-novo", text: "Obrigatória" }) : null]), el("td", { class: "td-acoes" }, [ver, ed])]));
    });
    if (!st.lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "6", class: "muted", text: "Nenhuma pesquisa ainda." })]));
    box.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Pesquisa", "Tipo", "Para quem", "Período", "Situação", ""].map((h) => el("th", { text: h })))]), tb])]));
  }
  const PADRAO = {
    nps: () => [{ id: novoId(), tipo: "nps", texto: "De 0 a 10, quanto você recomendaria a nossa empresa a um amigo?", obrigatoria: true }, { id: novoId(), tipo: "texto", texto: "O que motivou a sua nota?", obrigatoria: false }],
    clima: () => [{ id: novoId(), tipo: "humor", texto: "Como você está se sentindo no trabalho esta semana?", obrigatoria: true }, { id: novoId(), tipo: "escala", texto: "Tenho as ferramentas de que preciso para trabalhar bem.", obrigatoria: true }, { id: novoId(), tipo: "texto", texto: "Quer contar algo para a gestão?", obrigatoria: false }],
    enquete: () => [{ id: novoId(), tipo: "unica", texto: "Pergunta", opcoes: ["Opção 1", "Opção 2"], obrigatoria: true }]
  };
  async function abrirEditor(p) {
    st.editando = p || null;
    $("pqTitulo").textContent = p ? "Editar pesquisa" : "Nova pesquisa";
    $("pqTipo").value = p ? p.tipo : "nps"; $("pqTipo").disabled = !!p;
    $("pqNome").value = p ? p.titulo : ""; $("pqDesc").value = p ? p.descricao || "" : "";
    $("pqInicio").value = p ? p.inicio || "" : HOJE(); $("pqFim").value = p ? p.fim || "" : "";
    $("pqObrig").checked = !!(p && p.obrigatoria); $("pqAnon").checked = p ? !!p.anonima : true;
    $("pqPublico").value = p ? p.publico : "todos";
    $("pqStatus").value = p ? p.status : "ativa";
    st.perguntas = p ? JSON.parse(JSON.stringify(p.perguntas || [])) : PADRAO.nps();
    renderPerguntas();
    setMsg($("pqMsg"), "");
    $("dlgPesquisa").showModal();
    // público: unidades e perfis
    const [us, ps] = await Promise.all([getDocs(col("unidades")).catch(() => null), getDocs(col("perfis")).catch(() => null)]);
    const marcar = (box, docs, marcados) => { box.textContent = ""; (docs ? docs.docs : []).forEach((d) => box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: d.id, checked: (marcados || []).includes(d.id) }), " " + (d.data().nome || d.id)]))); };
    marcar($("pqUnidades"), us, p && p.unidades); marcar($("pqPerfis"), ps, p && p.perfis);
    $("pqPublicoBox").hidden = $("pqPublico").value !== "selecao";
  }
  function renderPerguntas() {
    const box = $("pqPerguntas");
    box.textContent = "";
    st.perguntas.forEach((q, i) => {
      const tx = el("input", { type: "text", value: q.texto, maxlength: "300", "aria-label": "Pergunta" });
      tx.addEventListener("input", () => { q.texto = tx.value; });
      const tp = el("select", { "aria-label": "Tipo de resposta" }, Object.entries(TIPOS_PERG).map(([k, v]) => el("option", { value: k, text: v })));
      tp.value = q.tipo;
      const ops = el("input", { type: "text", value: (q.opcoes || []).join("; "), placeholder: "Opções separadas por ;", "aria-label": "Opções", hidden: !["unica", "multipla"].includes(q.tipo) });
      ops.addEventListener("input", () => { q.opcoes = ops.value.split(";").map((x) => x.trim()).filter(Boolean); });
      tp.addEventListener("change", () => { q.tipo = tp.value; ops.hidden = !["unica", "multipla"].includes(q.tipo); });
      const ob = el("input", { type: "checkbox", checked: q.obrigatoria !== false });
      ob.addEventListener("change", () => { q.obrigatoria = ob.checked; });
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover" });
      rm.addEventListener("click", () => { st.perguntas.splice(i, 1); renderPerguntas(); });
      box.appendChild(el("div", { class: "dp-campo pq-perg" }, [el("b", { text: String(i + 1) }), tx, tp, ops, el("label", { class: "f-check small" }, [ob, " Obrigatória"]), rm]));
    });
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("pqMsg"), titulo = $("pqNome").value.trim();
    if (!titulo) return setMsg(msg, "Dê um título.", true);
    const perguntas = st.perguntas.filter((q) => String(q.texto || "").trim());
    if (!perguntas.length) return setMsg(msg, "Inclua pelo menos uma pergunta.", true);
    if (perguntas.some((q) => ["unica", "multipla"].includes(q.tipo) && (q.opcoes || []).length < 2)) return setMsg(msg, "Perguntas de escolha precisam de pelo menos 2 opções.", true);
    const inicio = $("pqInicio").value || HOJE(), fim = $("pqFim").value || "";
    if (fim && fim < inicio) return setMsg(msg, "O fim precisa ser depois do início.", true);
    const publico = $("pqPublico").value;
    const unidades = [...$("pqUnidades").querySelectorAll("input:checked")].map((i) => i.value);
    const perfis = [...$("pqPerfis").querySelectorAll("input:checked")].map((i) => i.value);
    let destinatarios = [];
    if (publico === "selecao") {
      if (!unidades.length && !perfis.length) return setMsg(msg, "Marque unidades ou perfis.", true);
      const us = await getDocs(query(collection(db, "usuarios"), where("empresaId", "==", st.empresaId)));
      destinatarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data())).filter((u) => u.ativo === true
        && ((u.unidades || []).some((x) => unidades.includes(x)) || (u.perfilId && perfis.includes(u.perfilId)))).map((u) => u.email);
    }
    const dados = { tipo: $("pqTipo").value, titulo, descricao: $("pqDesc").value.trim(), perguntas, publico, unidades: publico === "selecao" ? unidades : [], perfis: publico === "selecao" ? perfis : [],
      destinatarios, obrigatoria: $("pqObrig").checked, anonima: $("pqAnon").checked, inicio, fim, status: $("pqStatus").value, atualizadoEm: serverTimestamp() };
    if (st.editando && st.editando.anonima !== dados.anonima) {
      const r = await getDocs(collection(db, "empresas", st.empresaId, "pesquisas", st.editando.id, "respondentes")).catch(() => null);
      if (r && !r.empty) return setMsg(msg, "Já há respostas: não dá para mudar se a pesquisa é anônima.", true);
    }
    $("btnSalvarPesq").disabled = true;
    try {
      if (st.editando) await updateDoc(doc(db, "empresas", st.empresaId, "pesquisas", st.editando.id), dados);
      else await addDoc(col("pesquisas"), Object.assign(dados, { autor: { email: estado.email, nome: euNome() }, criadoEm: serverTimestamp() }));
      $("dlgPesquisa").close();
      setMsg($("peMsg"), "Pesquisa salva" + (publico === "selecao" ? " para " + destinatarios.length + " pessoas." : "."));
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { $("btnSalvarPesq").disabled = false; }
  }

  /* ---------- resultado ---------- */
  async function abrirResultado(p) {
    $("prsTitulo").textContent = p.titulo;
    $("prsSub").textContent = TIPOS_PESQ[p.tipo] + " · " + fmtData(p.inicio) + " a " + fmtData(p.fim) + (p.anonima ? " · anônima" : "");
    const box = $("prsCorpo");
    box.textContent = "Carregando...";
    $("dlgResultado").showModal();
    try {
      const [rs, us] = await Promise.all([
        getDocs(collection(db, "empresas", st.empresaId, "pesquisas", p.id, "respostas")),
        getDocs(query(collection(db, "usuarios"), where("empresaId", "==", st.empresaId))).catch(() => null)
      ]);
      const resps = rs.docs.map((d) => d.data({ serverTimestamps: "estimate" }));
      const alvo = p.publico === "todos" ? (us ? us.docs.filter((d) => d.data().ativo === true && d.data().papel !== "admin").length : 0) : (p.destinatarios || []).length;
      box.textContent = "";
      box.appendChild(el("div", { class: "kpis" }, [kpi("RESPOSTAS", resps.length, alvo ? "de " + alvo + " (" + Math.round((resps.length * 100) / alvo) + "%)" : "")]));
      (p.perguntas || []).forEach((q) => box.appendChild(blocoPergunta(q, resps)));
      // por unidade (NPS / humor)
      const chave = (p.perguntas || []).find((q) => q.tipo === "nps" || q.tipo === "humor");
      if (chave) {
        const porU = new Map();
        resps.forEach((r) => { if (r.respostas[chave.id] == null) return; const k = r.unidadeNome || "Sem unidade"; const l = porU.get(k) || []; l.push(r.respostas[chave.id]); porU.set(k, l); });
        const linhas = [...porU].map(([k, vs]) => [k, vs.length, chave.tipo === "nps" ? nps(vs) : Math.round((vs.filter((v) => v >= 4).length * 100) / vs.length) + "%"]);
        box.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("h3", { text: "Por unidade" }), el("table", { class: "u-table" }, [
          el("thead", {}, [el("tr", {}, ["Unidade", "Respostas", chave.tipo === "nps" ? "NPS" : "% bem ou muito bem"].map((h) => el("th", { text: h })))]),
          el("tbody", {}, linhas.map((l) => el("tr", {}, l.map((x) => el("td", { text: String(x) })))))])]));
      }
      const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar respostas (CSV)" });
      csv.addEventListener("click", () => {
        const cab = ["Quando", "Unidade"].concat(p.anonima ? [] : ["Pessoa"]).concat((p.perguntas || []).map((q) => q.texto));
        baixarCsv("pesquisa-" + p.id + ".csv", [cab].concat(resps.map((r) => [dataCurta(r.quando), r.unidadeNome || ""].concat(p.anonima ? [] : [r.nome || r.email || ""])
          .concat((p.perguntas || []).map((q) => { const v = r.respostas[q.id]; return Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v); })))));
      });
      box.appendChild(el("div", { class: "row-btns" }, [csv]));
    } catch (err) { box.textContent = "Não foi possível carregar: " + (err.code || err.message); }
  }
  function nps(vs) { if (!vs.length) return "—"; const pr = vs.filter((v) => v >= 9).length, de = vs.filter((v) => v <= 6).length; return Math.round(((pr - de) * 100) / vs.length); }
  function barras(pares) {
    const max = Math.max(1, ...pares.map((x) => x[1]));
    return el("div", { class: "pq-barras" }, pares.map(([rot, n]) => el("div", { class: "pq-barra" }, [el("span", { class: "pq-rot", text: rot }), el("span", { class: "pq-trilho" }, [el("span", { style: "width:" + Math.round((n * 100) / max) + "%" })]), el("b", { text: String(n) })])));
  }
  function blocoPergunta(q, resps) {
    const vs = resps.map((r) => r.respostas[q.id]).filter((v) => v != null && v !== "");
    const sec = el("section", { class: "p-card" }, [el("h3", { text: q.texto }), el("p", { class: "muted small", text: vs.length + " respostas" })]);
    if (q.tipo === "nps") {
      const pr = vs.filter((v) => v >= 9).length, ne = vs.filter((v) => v >= 7 && v <= 8).length, de = vs.filter((v) => v <= 6).length;
      sec.appendChild(el("div", { class: "kpis" }, [kpi("NPS", nps(vs)), kpi("PROMOTORES", pr), kpi("NEUTROS", ne), kpi("DETRATORES", de)]));
      sec.appendChild(barras([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [String(n), vs.filter((v) => v === n).length])));
    } else if (q.tipo === "humor") {
      sec.appendChild(el("div", { class: "kpis" }, [kpi("CLIMA", vs.length ? Math.round((vs.filter((v) => v >= 4).length * 100) / vs.length) + "%" : "—", "bem ou muito bem"), kpi("MÉDIA", vs.length ? (vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(1).replace(".", ",") : "—", "de 1 a 5")]));
      sec.appendChild(barras(HUMOR.map((h, i) => [h + " " + HUMOR_TXT[i], vs.filter((v) => v === i + 1).length])));
    } else if (q.tipo === "escala") {
      sec.appendChild(barras([1, 2, 3, 4, 5].map((n) => [String(n), vs.filter((v) => v === n).length])));
    } else if (q.tipo === "unica" || q.tipo === "multipla") {
      sec.appendChild(barras((q.opcoes || []).map((o) => [o, vs.filter((v) => (Array.isArray(v) ? v.includes(o) : v === o)).length])));
    } else {
      sec.appendChild(el("ul", { class: "pq-textos" }, vs.slice(0, 200).map((v) => el("li", { text: String(v) }))));
    }
    return sec;
  }

  function ligarEventos() {
    document.querySelectorAll("#peAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; render(); }));
    $("btnNovaPesq").addEventListener("click", () => abrirEditor(null));
    $("pqTipo").addEventListener("change", () => { if (!st.editando) { st.perguntas = PADRAO[$("pqTipo").value](); renderPerguntas(); } });
    $("pqPublico").addEventListener("change", () => { $("pqPublicoBox").hidden = $("pqPublico").value !== "selecao"; });
    $("btnPqPergunta").addEventListener("click", () => { st.perguntas.push({ id: novoId(), tipo: "escala", texto: "", obrigatoria: true }); renderPerguntas(); });
    $("formPesquisa").addEventListener("submit", salvar);
    $("formResponder").addEventListener("submit", enviar);
    $("dlgResponder").addEventListener("cancel", (e) => { if ($("rpFechar").hidden) e.preventDefault(); });
  }
  return { iniciar, entrar, sair };
}
