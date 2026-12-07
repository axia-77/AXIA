// APIS · Gestão de Processos: Tarefas e Projetos (Etapa P4). O mesmo motor serve a Implantação de unidades (Etapa P5).
//
// Firestore (por empresa):
//   empresas/{e}/projetos/{id} -> { nome, descricao, tipo: "projeto" | "implantacao", unidadeId, unidadeNome,
//        responsavel: { email, nome }, time: [{ email, nome }], participantes: [emails], etiquetas: [textos],
//        situacao: "aberto" | "andamento" | "pausado" | "concluido" | "cancelado",
//        inicioPlanejado, fimPlanejado ("AAAA-MM-DD"), fases: [{ id, nome }], faseAtual (P5), marcos: [{ id, nome, data, feito }],
//        historico: [{ quando, por, texto }] (últimos 80), modeloId, criadoPor, criadoEm, atualizadoEm }
//   empresas/{e}/tarefas/{id}  -> { titulo, descricao, projetoId ("" = tarefa avulsa), projetoNome, faseId,
//        responsavel: { email, nome }, responsavelEmail, participantes: [emails], status: "afazer" | "andamento" | "concluida" | "cancelada",
//        prioridade: "baixa" | "media" | "alta", prazo ("AAAA-MM-DD"), itens: [{ t, ok }], comentarios: [{ por, nome, texto, quando }],
//        checkpoint (P5: precisa estar concluída para o projeto avançar da fase dela),
//        criadoPor, criadoEm, atualizadoEm, concluidaEm }
//   empresas/{e}/projetoModelos/{id} -> { nome, tipo, descricao, fases: [{ id, nome }], tarefas: [{ titulo, faseId, dia, prioridade }],
//        marcos: [{ nome, dia }], duracao (dias) }
// Quem vê: a gestão (master e Axia) vê tudo; os demais veem os projetos em que estão no time e as tarefas em que participam.
// Atraso: projeto com tarefa prevista para depois do fim planejado (fim projetado > planejado) ou com o fim planejado vencido.

export const SIT_PROJ = { aberto: "Aberto", andamento: "Em andamento", pausado: "Pausado", concluido: "Concluído", cancelado: "Cancelado" };
export const SIT_TAREFA = { afazer: "A fazer", andamento: "Em andamento", concluida: "Concluída", cancelada: "Cancelada" };
export const PRIORIDADE = { baixa: "Baixa", media: "Média", alta: "Alta" };
const HOJE = () => new Date().toLocaleDateString("sv-SE");
const somaDias = (iso, n) => { const d = new Date((iso || HOJE()) + "T12:00:00"); d.setDate(d.getDate() + Number(n || 0)); return d.toLocaleDateString("sv-SE"); };
const difDias = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);
const fmtData = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");

export function criarProjetos(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl, aoMudarMinhas } = ctx;
  const { doc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, limit, serverTimestamp, writeBatch } = fs;

  const st = {
    empresaId: "", empresas: [], iniciado: false, unsubs: [], projetos: [], tarefas: [], modelos: [], unidades: [], usuarios: null,
    abaT: "minhas", modoT: "lista", abaP: "projetos", modoP: "cartoes", tipoP: "projeto", aberto: null, tarefaAberta: null, eventos: false
  };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const eu = () => ({ email: estado.email, nome: euNome() });
  const col = (n) => collection(db, "empresas", st.empresaId, n);
  const novoId = () => Math.random().toString(36).slice(2, 10);
  const projDe = (id) => st.projetos.find((p) => p.id === id);
  const tarefasDe = (pid) => st.tarefas.filter((t) => t.projetoId === pid);
  const tarefaAtrasada = (t) => !["concluida", "cancelada"].includes(t.status) && t.prazo && t.prazo < HOJE();

  /* ---------- carga ---------- */
  async function iniciar() {
    if (!st.eventos) { st.eventos = true; ligarEventos(); }
    if (st.iniciado) return;
    st.iniciado = true;
    if (estado.admin) {
      const es = await getDocs(collection(db, "empresas")).catch(() => null);
      st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
      let salvo = ""; try { salvo = localStorage.getItem("axia-pr-empresa") || ""; } catch (e) {}
      st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
    } else st.empresaId = estado.empresa.id;
    escutar();
  }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = []; st.usuarios = null; st.unidades = [];
    const erro = (alvo) => (err) => setMsg($(alvo), "Não foi possível carregar: " + (err.code || err.message), true);
    const qP = ehGestor() ? query(col("projetos"), limit(500)) : query(col("projetos"), where("participantes", "array-contains", estado.email));
    const qT = ehGestor() ? query(col("tarefas"), limit(1500)) : query(col("tarefas"), where("participantes", "array-contains", estado.email));
    if (ctx.podeProjetos()) {
      st.unsubs.push(onSnapshot(qP, (s) => {
        st.projetos = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
        if (st.aberto) { const n = projDe(st.aberto.id); if (n) st.aberto = n; }
        renderTudo();
      }, erro("prMsg")));
    }
    st.unsubs.push(onSnapshot(qT, (s) => {
      st.tarefas = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      if (st.tarefaAberta) { const n = st.tarefas.find((t) => t.id === st.tarefaAberta.id); if (n) { st.tarefaAberta = n; renderComentarios(); } }
      renderTudo();
    }, erro("taMsg")));
    carregarApoio().catch(() => {});
  }
  async function carregarApoio() {
    if (ehGestor()) {
      const [us, un] = await Promise.all([
        getDocs(query(collection(db, "usuarios"), where("empresaId", "==", st.empresaId))).catch(() => null),
        getDocs(col("unidades")).catch(() => null)
      ]);
      st.usuarios = us ? us.docs.map((d) => Object.assign({ email: d.id }, d.data())).filter((u) => u.ativo === true).map((u) => ({ email: u.email, nome: u.nome || u.email })) : [];
      st.unidades = un ? un.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada") : [];
    } else {
      st.unidades = (estado.unidades || []).slice();
    }
    st.unidades.sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    if (ctx.podeProjetos()) {
      const ms = await getDocs(col("projetoModelos")).catch(() => null);
      st.modelos = ms ? ms.docs.map((d) => Object.assign({ id: d.id }, d.data())) : [];
    }
    renderTudo();
  }
  /** Pessoas que posso escolher: a empresa toda (gestão) ou eu + quem está nos meus projetos. */
  function pessoas(projeto) {
    const m = new Map([[estado.email, euNome()]]);
    if (st.usuarios) st.usuarios.forEach((u) => m.set(u.email, u.nome));
    const ps = projeto ? [projeto] : st.projetos;
    ps.forEach((p) => (p.time || []).concat(p.responsavel ? [p.responsavel] : []).forEach((x) => m.set(x.email, x.nome || x.email)));
    return [...m].map(([email, nome]) => ({ email, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = []; st.iniciado = false; st.projetos = []; st.tarefas = []; st.aberto = null;
  }
  function trocarEmpresa(id) {
    st.empresaId = id;
    try { localStorage.setItem("axia-pr-empresa", id); } catch (e) {}
    escutar();
  }
  function seletorEmpresa(sel) {
    sel.hidden = !estado.admin;
    if (!estado.admin) return;
    sel.textContent = "";
    st.empresas.forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
    sel.value = st.empresaId;
  }
  function renderTudo() {
    if (!$("taConteudo")) return;
    if (!$("taConteudo").closest(".p-page").hidden) renderTarefas();
    if (!$("prConteudo").closest(".p-page").hidden) renderProjetos();
    if (st.aberto && $("dlgProjeto").open) renderDetalhe();
    const n = st.tarefas.filter((t) => t.responsavelEmail === estado.email && !["concluida", "cancelada"].includes(t.status)).length;
    if (aoMudarMinhas) aoMudarMinhas(n, st.tarefas.filter((t) => t.responsavelEmail === estado.email && tarefaAtrasada(t)).length);
  }

  /* ============================================================
   * TAREFAS
   * ============================================================ */
  async function entrarTarefas(params) {
    await iniciar();
    seletorEmpresa($("taEmpresa"));
    document.querySelectorAll("#taAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && st.abaT === "todas") st.abaT = "minhas";
    renderTarefas();
    if (params && params.id) { const t = st.tarefas.find((x) => x.id === params.id); if (t) abrirTarefa(t); }
  }
  function filtrarTarefas() {
    const busca = $("taBusca").value.trim().toLowerCase(), sit = $("taSituacao").value, pr = $("taProjeto").value;
    return st.tarefas.filter((t) => {
      if (st.abaT === "minhas" && t.responsavelEmail !== estado.email) return false;
      if (st.abaT === "criadas" && t.criadoPor !== estado.email) return false;
      if (st.abaT === "equipe" && (t.responsavelEmail === estado.email || !(t.participantes || []).includes(estado.email))) return false;
      if (sit === "abertas" && ["concluida", "cancelada"].includes(t.status)) return false;
      if (sit === "atrasadas" && !tarefaAtrasada(t)) return false;
      if (sit === "concluidas" && t.status !== "concluida") return false;
      if (pr === "_avulsas" && t.projetoId) return false;
      if (pr && pr !== "_avulsas" && t.projetoId !== pr) return false;
      if (busca && !(t.titulo + " " + (t.descricao || "") + " " + (t.projetoNome || "") + " " + (t.responsavel ? t.responsavel.nome : "")).toLowerCase().includes(busca)) return false;
      return true;
    }).sort((a, b) => (["concluida", "cancelada"].includes(a.status) ? 1 : 0) - (["concluida", "cancelada"].includes(b.status) ? 1 : 0)
      || String(a.prazo || "9999").localeCompare(String(b.prazo || "9999")));
  }
  function chipsTarefa(t) {
    const out = [el("span", { class: "st st-" + (t.status === "concluida" ? "concluido" : t.status === "andamento" ? "andamento" : t.status === "cancelada" ? "resolvido" : "novo"), text: SIT_TAREFA[t.status] || t.status })];
    if (t.prioridade === "alta") out.push(el("span", { class: "pri pri-alta", text: "Alta" }));
    if (tarefaAtrasada(t)) out.push(el("span", { class: "atraso", text: "Atrasada" }));
    if (t.checkpoint) out.push(el("span", { class: "tag tag-fix", text: "Checkpoint" }));
    return out;
  }
  function renderTarefas() {
    if (!st.iniciado) return;
    document.querySelectorAll("#taAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.abaT));
    document.querySelectorAll("[data-modo-t]").forEach((b) => b.classList.toggle("on", b.dataset.modoT === st.modoT));
    const selP = $("taProjeto"), atual = selP.value;
    selP.textContent = "";
    [["", "Todos os projetos"], ["_avulsas", "Só tarefas avulsas"]].concat(st.projetos.filter((p) => !["concluido", "cancelado"].includes(p.situacao)).map((p) => [p.id, p.nome]))
      .forEach(([v, t]) => selP.appendChild(el("option", { value: v, text: t })));
    selP.value = [...selP.options].some((o) => o.value === atual) ? atual : "";
    const lista = filtrarTarefas();
    const box = $("taConteudo");
    box.textContent = "";
    const minhas = st.tarefas.filter((t) => t.responsavelEmail === estado.email);
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("MINHAS EM ABERTO", minhas.filter((t) => !["concluida", "cancelada"].includes(t.status)).length),
      kpi("ATRASADAS", minhas.filter(tarefaAtrasada).length),
      kpi("VENCEM HOJE", minhas.filter((t) => t.prazo === HOJE() && !["concluida", "cancelada"].includes(t.status)).length),
      kpi("CONCLUÍDAS (30 DIAS)", minhas.filter((t) => t.status === "concluida" && t.concluidaEm && Date.now() - toDate(t.concluidaEm) < 30 * 86400000).length)
    ]));
    if (st.modoT === "kanban") {
      const k = el("section", { class: "ch-kanban" });
      ["afazer", "andamento", "concluida"].forEach((s) => {
        const dela = lista.filter((t) => t.status === s);
        const c = el("div", { class: "kb-col" }, [el("h3", {}, [SIT_TAREFA[s], el("span", { class: "muted", text: String(dela.length) })])]);
        dela.forEach((t) => c.appendChild(cartaoTarefa(t)));
        k.appendChild(c);
      });
      box.appendChild(k);
    } else {
      const sec = el("section", { class: "p-card ch-lista" });
      if (!lista.length) sec.appendChild(el("div", { class: "ch-vazio", text: "Nenhuma tarefa aqui." }));
      lista.forEach((t) => {
        const feito = el("input", { type: "checkbox", checked: t.status === "concluida", "aria-label": "Concluir " + t.titulo, disabled: !podeMexerTarefa(t) });
        feito.addEventListener("click", (e) => e.stopPropagation());
        feito.addEventListener("change", () => mudarStatusTarefa(t, feito.checked ? "concluida" : "afazer"));
        const it = el("div", { class: "ch-item pj-tarefa", tabindex: "0", role: "button" }, [
          feito,
          el("span", { style: "min-width:0" }, [el("span", { class: "ch-tit" + (t.status === "concluida" ? " riscado" : ""), text: t.titulo }),
            el("span", { class: "ch-sub", text: [t.projetoNome || "Avulsa", t.responsavel ? t.responsavel.nome : "", (t.itens || []).length ? (t.itens.filter((x) => x.ok).length + "/" + t.itens.length + " itens") : ""].filter(Boolean).join(" · ") })]),
          el("span", { class: "ch-dir" }, [el("span", { class: "tags" }, chipsTarefa(t)), el("span", { class: "muted small", text: t.prazo ? "Prazo " + fmtData(t.prazo) : "Sem prazo" })])
        ]);
        it.addEventListener("click", () => abrirTarefa(t));
        it.addEventListener("keydown", (e) => { if (e.key === "Enter") abrirTarefa(t); });
        sec.appendChild(it);
      });
      box.appendChild(sec);
    }
  }
  function cartaoTarefa(t) {
    const c = el("button", { type: "button", class: "kb-card" }, [
      el("span", { class: "ch-num", text: t.projetoNome || "Avulsa" }), el("b", { text: t.titulo }),
      el("span", { class: "tags" }, chipsTarefa(t).slice(1)),
      el("span", { class: "muted small", text: (t.responsavel ? t.responsavel.nome : "—") + (t.prazo ? " · " + fmtData(t.prazo) : "") })
    ]);
    c.addEventListener("click", () => abrirTarefa(t));
    return c;
  }
  const podeMexerTarefa = (t) => ehGestor() || (t.participantes || []).includes(estado.email);
  function kpi(r, v) { return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: String(v) })]); }
  const toDate = (v) => (v && v.toDate ? v.toDate() : new Date(v));

  /* ---------- diálogo da tarefa ---------- */
  function abrirTarefa(t, novaEm) {
    st.tarefaAberta = t || null;
    const p = t ? projDe(t.projetoId) : novaEm ? projDe(novaEm.projetoId) : null;
    $("tfTitulo").textContent = t ? "Tarefa" : "Nova tarefa";
    $("tfNome").value = t ? t.titulo : "";
    $("tfDesc").value = t ? t.descricao || "" : "";
    $("tfPrazo").value = t ? t.prazo || "" : (novaEm && novaEm.prazo) || "";
    $("tfPrioridade").value = t ? t.prioridade || "media" : "media";
    $("tfStatus").value = t ? t.status : "afazer";
    $("tfStatusBox").hidden = !t;
    $("tfCheckpoint").checked = !!(t && t.checkpoint);
    const selP = $("tfProjeto");
    selP.textContent = "";
    selP.appendChild(el("option", { value: "", text: "Avulsa (sem projeto)" }));
    st.projetos.filter((x) => !["concluido", "cancelado"].includes(x.situacao) || (p && x.id === p.id)).forEach((x) => selP.appendChild(el("option", { value: x.id, text: x.nome })));
    selP.value = p ? p.id : "";
    preencherFases(t ? t.faseId : novaEm && novaEm.faseId);
    preencherResp(t ? t.responsavelEmail : estado.email);
    st.itens = t ? (t.itens || []).map((x) => Object.assign({}, x)) : [];
    renderItens();
    renderComentarios();
    $("tfComentBox").hidden = !t;
    $("btnExcluirTarefa").hidden = !t || !(ehGestor() || t.criadoPor === estado.email);
    setMsg($("tfMsg"), "");
    const so = t && !podeMexerTarefa(t);
    $("btnSalvarTarefa").disabled = !!so;
    if (!$("dlgTarefa").open) $("dlgTarefa").showModal();
  }
  function preencherFases(faseId) {
    const p = projDe($("tfProjeto").value);
    const sel = $("tfFase");
    sel.textContent = "";
    (p ? p.fases || [] : []).forEach((f) => sel.appendChild(el("option", { value: f.id, text: f.nome })));
    $("tfFaseBox").hidden = !p || !(p.fases || []).length;
    $("tfCheckpointBox").hidden = $("tfFaseBox").hidden;
    if (faseId) sel.value = faseId;
  }
  function preencherResp(email) {
    const p = projDe($("tfProjeto").value);
    const sel = $("tfResp");
    sel.textContent = "";
    pessoas(p && !ehGestor() ? p : null).forEach((x) => sel.appendChild(el("option", { value: x.email, text: x.nome })));
    if (email && ![...sel.options].some((o) => o.value === email)) sel.appendChild(el("option", { value: email, text: email }));
    sel.value = email || estado.email;
  }
  function renderItens() {
    const box = $("tfItens");
    box.textContent = "";
    st.itens.forEach((x, i) => {
      const cb = el("input", { type: "checkbox", checked: !!x.ok, "aria-label": "Feito" });
      cb.addEventListener("change", () => { x.ok = cb.checked; });
      const tx = el("input", { type: "text", value: x.t, maxlength: "200", "aria-label": "Item" });
      tx.addEventListener("input", () => { x.t = tx.value; });
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "×", "aria-label": "Remover item" });
      rm.addEventListener("click", () => { st.itens.splice(i, 1); renderItens(); });
      box.appendChild(el("div", { class: "tf-item" }, [cb, tx, rm]));
    });
  }
  function renderComentarios() {
    const t = st.tarefaAberta, box = $("tfComentarios");
    if (!box) return;
    box.textContent = "";
    ((t && t.comentarios) || []).forEach((c) => box.appendChild(el("div", { class: "msg-b" + (c.por === estado.email ? " eu" : "") }, [
      el("span", { class: "quem" }, [c.nome || c.por, el("span", { class: "quando", text: dataCurta(c.quando) })]), el("p", { text: c.texto })])));
    if (t && !(t.comentarios || []).length) box.appendChild(el("p", { class: "muted small", text: "Sem comentários." }));
  }
  /** Quem enxerga a tarefa: criador, responsável e, se tiver projeto, o time do projeto. */
  function participantesTarefa(resp, projeto, criador) {
    const s = new Set([criador || estado.email, resp]);
    if (projeto) (projeto.participantes || []).forEach((e) => s.add(e));
    return [...s].filter(Boolean);
  }
  async function salvarTarefa(e) {
    e.preventDefault();
    const msg = $("tfMsg"), t = st.tarefaAberta;
    const titulo = $("tfNome").value.trim();
    if (!titulo) return setMsg(msg, "Escreva o título da tarefa.", true);
    const p = projDe($("tfProjeto").value);
    const respEmail = $("tfResp").value;
    const resp = { email: respEmail, nome: ($("tfResp").selectedOptions[0] || {}).textContent || respEmail };
    const status = t ? $("tfStatus").value : "afazer";
    const dados = {
      titulo, descricao: $("tfDesc").value.trim(), prazo: $("tfPrazo").value || "", prioridade: $("tfPrioridade").value, status,
      projetoId: p ? p.id : "", projetoNome: p ? p.nome : "", faseId: p && !$("tfFaseBox").hidden ? $("tfFase").value : "",
      checkpoint: !$("tfCheckpointBox").hidden && $("tfCheckpoint").checked,
      responsavel: resp, responsavelEmail: resp.email, itens: st.itens.filter((x) => String(x.t || "").trim()).map((x) => ({ t: String(x.t).trim(), ok: !!x.ok })),
      participantes: participantesTarefa(resp.email, p, t ? t.criadoPor : estado.email), atualizadoEm: serverTimestamp()
    };
    if (status === "concluida" && (!t || t.status !== "concluida")) dados.concluidaEm = serverTimestamp();
    if (status !== "concluida") dados.concluidaEm = null;
    $("btnSalvarTarefa").disabled = true;
    try {
      let id;
      if (t) { id = t.id; await updateDoc(doc(db, "empresas", st.empresaId, "tarefas", id), dados); }
      else {
        Object.assign(dados, { criadoPor: estado.email, criadoPorNome: euNome(), criadoEm: serverTimestamp(), comentarios: [] });
        id = (await addDoc(col("tarefas"), dados)).id;
      }
      if (p) await registrar(p, (t ? "Tarefa atualizada: " : "Tarefa criada: ") + titulo);
      if ((!t || t.responsavelEmail !== resp.email) && resp.email !== estado.email) avisar("tarefa", id);
      $("dlgTarefa").close();
      setMsg($(st.aberto ? "pdMsg" : "taMsg"), t ? "Tarefa salva." : "Tarefa criada.");
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally { $("btnSalvarTarefa").disabled = false; }
  }
  async function mudarStatusTarefa(t, status) {
    try {
      await updateDoc(doc(db, "empresas", st.empresaId, "tarefas", t.id), { status, concluidaEm: status === "concluida" ? serverTimestamp() : null, atualizadoEm: serverTimestamp() });
      const p = projDe(t.projetoId);
      if (p) await registrar(p, (status === "concluida" ? "Concluiu: " : "Reabriu: ") + t.titulo);
    } catch (err) { setMsg($("taMsg"), "Não foi possível: " + (err.code || err.message), true); }
  }
  async function comentar() {
    const t = st.tarefaAberta, texto = $("tfComentario").value.trim();
    if (!t || !texto) return;
    try {
      const comentarios = (t.comentarios || []).concat([{ por: estado.email, nome: euNome(), texto, quando: new Date().toISOString() }]).slice(-100);
      await updateDoc(doc(db, "empresas", st.empresaId, "tarefas", t.id), { comentarios, atualizadoEm: serverTimestamp() });
      $("tfComentario").value = "";
    } catch (err) { setMsg($("tfMsg"), "Não foi possível comentar: " + (err.code || err.message), true); }
  }
  async function excluirTarefa() {
    const t = st.tarefaAberta, b = $("btnExcluirTarefa");
    if (!t) return;
    if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Confirmar exclusão"; setTimeout(() => { b.dataset.ok = ""; b.textContent = "Excluir"; }, 5000); return; }
    try { await deleteDoc(doc(db, "empresas", st.empresaId, "tarefas", t.id)); $("dlgTarefa").close(); }
    catch (err) { setMsg($("tfMsg"), "Não foi possível excluir: " + (err.code || err.message), true); }
  }
  function avisar(evento, tarefaId) {
    if (!roboUrl || !estado.user) return;
    estado.user.getIdToken().then((idToken) => fetch(roboUrl, { method: "POST", body: JSON.stringify({ acao: "notificar", idToken, empresaId: st.empresaId, tarefaId, evento }) })).catch(() => {});
  }

  /* ============================================================
   * PROJETOS (e implantação de unidades, com tipo "implantacao")
   * ============================================================ */
  async function entrarProjetos(params, tipo) {
    st.tipoP = tipo || "projeto";
    await iniciar();
    seletorEmpresa($("prEmpresa"));
    document.querySelectorAll("#prAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && st.abaP === "modelos") st.abaP = "projetos";
    renderProjetos();
    if (params && params.id) { const p = projDe(params.id); if (p) abrirProjeto(p); }
  }
  /** Progresso e datas calculados pelas tarefas. */
  function resumoProjeto(p) {
    const ts = tarefasDe(p.id).filter((t) => t.status !== "cancelada");
    const feitas = ts.filter((t) => t.status === "concluida").length;
    const prazos = ts.map((t) => t.prazo).filter(Boolean).sort();
    const fimProjetado = prazos.length ? prazos[prazos.length - 1] : p.fimPlanejado || "";
    const aberto = !["concluido", "cancelado"].includes(p.situacao);
    const atrasado = aberto && ((p.fimPlanejado && fimProjetado > p.fimPlanejado) || (p.fimPlanejado && p.fimPlanejado < HOJE()) || ts.some(tarefaAtrasada));
    return { total: ts.length, feitas, pct: ts.length ? Math.round((feitas * 100) / ts.length) : 0, fimProjetado, atrasado, atrasadas: ts.filter(tarefaAtrasada).length };
  }
  function filtrarProjetos() {
    const busca = $("prBusca").value.trim().toLowerCase(), sit = $("prSituacao").value, uni = $("prUnidade").value, resp = $("prResp").value, etq = $("prEtiqueta").value;
    return st.projetos.filter((p) => (p.tipo || "projeto") === st.tipoP).filter((p) => {
      const r = resumoProjeto(p);
      if (sit === "abertos" && ["concluido", "cancelado"].includes(p.situacao)) return false;
      if (sit === "atrasados" && !r.atrasado) return false;
      if (sit && !["abertos", "atrasados"].includes(sit) && p.situacao !== sit) return false;
      if (uni && p.unidadeId !== uni) return false;
      if (resp && (!p.responsavel || p.responsavel.email !== resp)) return false;
      if (etq && !(p.etiquetas || []).includes(etq)) return false;
      if (busca && !(p.nome + " " + (p.descricao || "") + " " + (p.unidadeNome || "")).toLowerCase().includes(busca)) return false;
      return true;
    }).sort((a, b) => String(a.fimPlanejado || "9999").localeCompare(String(b.fimPlanejado || "9999")));
  }
  function chipsProjeto(p, r) {
    const out = [el("span", { class: "tag pj-sit pj-" + p.situacao, text: SIT_PROJ[p.situacao] || p.situacao })];
    if (r.atrasado) out.push(el("span", { class: "atraso", text: "Atrasado" }));
    (p.etiquetas || []).forEach((t) => out.push(el("span", { class: "tag", text: t })));
    return out;
  }
  function barra(pct) { return el("span", { class: "pj-barra", title: pct + "%" }, [el("span", { style: "width:" + pct + "%" })]); }
  function renderProjetos() {
    if (!st.iniciado) return;
    const nome = st.tipoP === "implantacao" ? "implantação" : "projeto";
    $("btnNovoProjeto").textContent = st.tipoP === "implantacao" ? "+ Nova implantação" : "+ Novo projeto";
    const abaLista = document.querySelector('#prAbas [data-aba="projetos"]');
    if (abaLista) abaLista.textContent = st.tipoP === "implantacao" ? "Implantações" : "Projetos";
    document.querySelectorAll("#prAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.abaP));
    document.querySelectorAll("[data-modo-p]").forEach((b) => b.classList.toggle("on", b.dataset.modoP === st.modoP));
    $("prFiltros").hidden = st.abaP !== "projetos";
    // filtros
    const encher = (id, pares, todos) => { const s = $(id), v = s.value; s.textContent = ""; s.appendChild(el("option", { value: "", text: todos })); pares.forEach(([k, t]) => s.appendChild(el("option", { value: k, text: t }))); s.value = [...s.options].some((o) => o.value === v) ? v : ""; };
    const meus = st.projetos.filter((p) => (p.tipo || "projeto") === st.tipoP);
    encher("prUnidade", [...new Map(meus.filter((p) => p.unidadeId).map((p) => [p.unidadeId, p.unidadeNome]))], "Todas as unidades");
    encher("prResp", [...new Map(meus.filter((p) => p.responsavel).map((p) => [p.responsavel.email, p.responsavel.nome]))], "Todos os responsáveis");
    encher("prEtiqueta", [...new Set(meus.flatMap((p) => p.etiquetas || []))].sort().map((x) => [x, x]), "Todas as etiquetas");
    const box = $("prConteudo");
    box.textContent = "";
    if (st.abaP === "modelos") return renderModelos(box);
    if (st.abaP === "marcos") return renderMarcos(box);
    const lista = filtrarProjetos();
    const rs = lista.map((p) => resumoProjeto(p));
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("EM ABERTO", lista.filter((p) => !["concluido", "cancelado"].includes(p.situacao)).length),
      kpi("ATRASADOS", rs.filter((r) => r.atrasado).length),
      kpi("CONCLUÍDOS", lista.filter((p) => p.situacao === "concluido").length),
      kpi("TAREFAS ATRASADAS", rs.reduce((s, r) => s + r.atrasadas, 0))
    ]));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhum " + nome + " aqui. Use o botão para criar o primeiro." })); return; }
    if (st.modoP === "tabela") {
      const tb = el("tbody");
      lista.forEach((p, i) => {
        const r = rs[i];
        const tr = el("tr", { class: "ch-tr", tabindex: "0" }, [el("td", {}, [el("b", { text: p.nome })]), el("td", { text: p.unidadeNome || "—" }), el("td", { text: p.responsavel ? p.responsavel.nome : "—" }),
          el("td", {}, [el("span", { class: "tags" }, chipsProjeto(p, r))]), el("td", {}, [barra(r.pct), " " + r.pct + "%"]),
          el("td", { text: fmtData(p.inicioPlanejado) }), el("td", { text: fmtData(p.fimPlanejado) }), el("td", { class: r.atrasado ? "atraso-txt" : "", text: fmtData(r.fimProjetado) })]);
        tr.addEventListener("click", () => abrirProjeto(p));
        tb.appendChild(tr);
      });
      box.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Nome", "Unidade", "Responsável", "Situação", "Progresso", "Início", "Fim planejado", "Fim projetado"].map((h) => el("th", { text: h })))]), tb])]));
    } else if (st.modoP === "kanban") {
      const k = el("section", { class: "ch-kanban" });
      ["aberto", "andamento", "pausado", "concluido"].forEach((s) => {
        const dela = lista.filter((p) => p.situacao === s);
        const c = el("div", { class: "kb-col" }, [el("h3", {}, [SIT_PROJ[s], el("span", { class: "muted", text: String(dela.length) })])]);
        dela.forEach((p) => c.appendChild(cartaoProjeto(p, resumoProjeto(p), true)));
        k.appendChild(c);
      });
      box.appendChild(k);
    } else {
      box.appendChild(el("div", { class: "pj-cartoes" }, lista.map((p, i) => cartaoProjeto(p, rs[i]))));
    }
  }
  function cartaoProjeto(p, r, curto) {
    const c = el("button", { type: "button", class: curto ? "kb-card" : "p-card pj-cartao" }, [
      el("div", { class: "tags" }, chipsProjeto(p, r)),
      el("b", { class: "pj-nome", text: p.nome }),
      curto ? null : el("span", { class: "muted small", text: (p.unidadeNome || "Sem unidade") + " · " + (p.responsavel ? p.responsavel.nome : "—") }),
      el("div", { class: "pj-prog" }, [barra(r.pct), el("span", { class: "small", text: r.feitas + "/" + r.total + " tarefas" })]),
      el("span", { class: "muted small", text: "Planejado " + fmtData(p.inicioPlanejado) + " → " + fmtData(p.fimPlanejado) + (r.fimProjetado && r.fimProjetado !== p.fimPlanejado ? " · projetado " + fmtData(r.fimProjetado) : "") })
    ]);
    c.addEventListener("click", () => abrirProjeto(p));
    return c;
  }
  function renderMarcos(box) {
    const linhas = [];
    st.projetos.filter((p) => (p.tipo || "projeto") === st.tipoP && !["cancelado"].includes(p.situacao))
      .forEach((p) => (p.marcos || []).forEach((m) => linhas.push({ p, m })));
    linhas.sort((a, b) => String(a.m.data || "9999").localeCompare(String(b.m.data || "9999")));
    const sec = el("section", { class: "p-card pj-marcos" }, [el("h2", { text: "Linha de marcos" })]);
    if (!linhas.length) sec.appendChild(el("p", { class: "muted", text: "Nenhum marco cadastrado." }));
    let mesAtual = "";
    linhas.forEach(({ p, m }) => {
      const mes = (m.data || "").slice(0, 7);
      if (mes !== mesAtual) { mesAtual = mes; sec.appendChild(el("h3", { class: "pj-mes", text: mes ? mes.split("-").reverse().join("/") : "Sem data" })); }
      const atrasado = !m.feito && m.data && m.data < HOJE();
      const b = el("button", { type: "button", class: "pj-marco" + (m.feito ? " feito" : "") + (atrasado ? " atrasado" : "") }, [
        el("span", { class: "pj-ponto" }), el("span", {}, [el("b", { text: m.nome }), el("span", { class: "muted small", style: "display:block", text: p.nome + " · " + fmtData(m.data) + (m.feito ? " · feito" : atrasado ? " · atrasado" : "") })])]);
      b.addEventListener("click", () => abrirProjeto(p));
      sec.appendChild(b);
    });
    box.appendChild(sec);
  }

  /* ---------- novo projeto ---------- */
  function abrirNovoProjeto() {
    $("npTitulo").textContent = st.tipoP === "implantacao" ? "Nova implantação de unidade" : "Novo projeto";
    $("npNome").value = ""; $("npDesc").value = ""; $("npEtiquetas").value = "";
    $("npInicio").value = HOJE(); $("npFim").value = "";
    const selM = $("npModelo");
    selM.textContent = "";
    selM.appendChild(el("option", { value: "", text: "Em branco" }));
    st.modelos.filter((m) => (m.tipo || "projeto") === st.tipoP).forEach((m) => selM.appendChild(el("option", { value: m.id, text: m.nome + (m.duracao ? " (" + m.duracao + " dias)" : "") })));
    const selU = $("npUnidade");
    selU.textContent = "";
    selU.appendChild(el("option", { value: "", text: "Sem unidade" }));
    st.unidades.forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome + (u.situacao === "implantacao" ? " (em implantação)" : "") })));
    const selR = $("npResp");
    selR.textContent = "";
    pessoas().forEach((x) => selR.appendChild(el("option", { value: x.email, text: x.nome })));
    selR.value = estado.email;
    const tm = $("npTime");
    tm.textContent = "";
    pessoas().forEach((x) => tm.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: x.email, "data-nome": x.nome, checked: x.email === estado.email }), " " + x.nome])));
    setMsg($("npMsg"), "");
    $("dlgNovoProjeto").showModal();
  }
  async function criarProjeto(e) {
    e.preventDefault();
    const msg = $("npMsg");
    const nome = $("npNome").value.trim();
    if (!nome) return setMsg(msg, "Dê um nome.", true);
    const inicio = $("npInicio").value || HOJE();
    const modelo = st.modelos.find((m) => m.id === $("npModelo").value);
    let fim = $("npFim").value;
    if (!fim && modelo && modelo.duracao) fim = somaDias(inicio, modelo.duracao);
    if (fim && fim < inicio) return setMsg(msg, "O fim planejado precisa ser depois do início.", true);
    const respEmail = $("npResp").value;
    const resp = { email: respEmail, nome: $("npResp").selectedOptions[0].textContent };
    const time = [...$("npTime").querySelectorAll("input:checked")].map((i) => ({ email: i.value, nome: i.dataset.nome }));
    if (!time.some((x) => x.email === resp.email)) time.push(resp);
    const uni = st.unidades.find((u) => u.id === $("npUnidade").value);
    if (st.tipoP === "implantacao" && !uni) return setMsg(msg, "Escolha a unidade que está sendo implantada.", true);
    const participantes = [...new Set(time.map((x) => x.email).concat([estado.email]))];
    const fases = modelo ? (modelo.fases || []).map((f) => Object.assign({}, f)) : [{ id: novoId(), nome: "Planejamento" }, { id: novoId(), nome: "Execução" }, { id: novoId(), nome: "Entrega" }];
    const dados = {
      nome, descricao: $("npDesc").value.trim(), tipo: st.tipoP, unidadeId: uni ? uni.id : "", unidadeNome: uni ? uni.nome : "",
      responsavel: resp, time, participantes, etiquetas: $("npEtiquetas").value.split(",").map((x) => x.trim()).filter(Boolean),
      situacao: "aberto", inicioPlanejado: inicio, fimPlanejado: fim || "", fases, faseAtual: fases.length ? fases[0].id : "",
      marcos: modelo ? (modelo.marcos || []).map((m) => ({ id: novoId(), nome: m.nome, data: somaDias(inicio, m.dia), feito: false })) : [],
      historico: [{ quando: new Date().toISOString(), por: euNome(), texto: "Criou" + (modelo ? " a partir do modelo " + modelo.nome : "") }],
      modeloId: modelo ? modelo.id : "", criadoPor: estado.email, criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp()
    };
    $("btnCriarProjeto").disabled = true;
    setMsg(msg, "Criando...");
    try {
      const ref = await addDoc(col("projetos"), dados);
      // Implantação: a unidade fica "em implantação" até a implantação ser concluída.
      if (st.tipoP === "implantacao" && uni && ehGestor() && uni.situacao !== "implantacao") {
        await setDoc(doc(db, "empresas", st.empresaId, "unidades", uni.id), { situacao: "implantacao" }, { merge: true }).catch(() => {});
        uni.situacao = "implantacao";
      }
      if (modelo && (modelo.tarefas || []).length) {
        const batch = writeBatch(db);
        modelo.tarefas.forEach((t) => batch.set(doc(col("tarefas")), {
          titulo: t.titulo, descricao: t.descricao || "", projetoId: ref.id, projetoNome: nome, faseId: t.faseId || "", responsavel: resp, responsavelEmail: resp.email,
          participantes, status: "afazer", prioridade: t.prioridade || "media", checkpoint: !!t.checkpoint, prazo: somaDias(inicio, t.dia || 0), itens: (t.itens || []).map((x) => ({ t: x, ok: false })),
          comentarios: [], criadoPor: estado.email, criadoPorNome: euNome(), criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp()
        }));
        await batch.commit();
      }
      $("dlgNovoProjeto").close();
      setMsg($("prMsg"), (st.tipoP === "implantacao" ? "Implantação" : "Projeto") + " criado" + (st.tipoP === "implantacao" ? "a" : "") + ".");
      setTimeout(() => { const p = projDe(ref.id); if (p) abrirProjeto(p); }, 400);
    } catch (err) {
      setMsg(msg, "Não foi possível criar: " + (err.code || err.message), true);
    } finally { $("btnCriarProjeto").disabled = false; }
  }

  /* ---------- fases e checkpoints (Etapa P5) ---------- */
  function faseAtualDe(p) {
    const fs_ = p.fases || [];
    return fs_.find((f) => f.id === p.faseAtual) || fs_[0] || null;
  }
  const pendentesCheckpoint = (p, faseId) => tarefasDe(p.id).filter((t) => t.checkpoint && t.faseId === faseId && !["concluida", "cancelada"].includes(t.status));

  /* ---------- detalhe do projeto ---------- */
  const podeEditarProjeto = (p) => ehGestor() || (p.participantes || []).includes(estado.email);
  function abrirProjeto(p) {
    st.aberto = p;
    renderDetalhe();
    setMsg($("pdMsg"), "");
    if (!$("dlgProjeto").open) $("dlgProjeto").showModal();
  }
  async function registrar(p, texto, extra) {
    const historico = (p.historico || []).concat([{ quando: new Date().toISOString(), por: euNome(), texto }]).slice(-80);
    await updateDoc(doc(db, "empresas", st.empresaId, "projetos", p.id), Object.assign({ historico, atualizadoEm: serverTimestamp() }, extra || {}));
  }
  async function alterarProjeto(campos, texto) {
    const p = st.aberto;
    try { await registrar(p, texto, campos); } catch (err) { setMsg($("pdMsg"), "Não foi possível: " + (err.code || err.message), true); }
  }
  function renderDetalhe() {
    const p = st.aberto;
    if (!p || !$("dlgProjeto")) return;
    const r = resumoProjeto(p), edita = podeEditarProjeto(p);
    $("pdTipo").textContent = (p.tipo === "implantacao" ? "Implantação" : "Projeto") + (p.unidadeNome ? " · " + p.unidadeNome : "");
    $("pdNome").textContent = p.nome;
    const tags = $("pdTags"); tags.textContent = ""; chipsProjeto(p, r).forEach((x) => tags.appendChild(x));
    const info = $("pdInfo"); info.textContent = "";
    const linha = (t, v) => info.appendChild(el("div", {}, [el("dt", { text: t }), el("dd", { text: v || "—" })]));
    linha("Responsável", p.responsavel && p.responsavel.nome);
    linha("Time", (p.time || []).map((x) => x.nome).join(", "));
    linha("Início planejado", fmtData(p.inicioPlanejado));
    linha("Fim planejado", fmtData(p.fimPlanejado));
    linha("Fim projetado", fmtData(r.fimProjetado) + (r.atrasado ? " (atrasado)" : ""));
    linha("Progresso", r.pct + "% · " + r.feitas + " de " + r.total + " tarefas");
    const faseAt = faseAtualDe(p);
    if (faseAt) linha("Fase atual", faseAt.nome);
    $("pdDesc").textContent = p.descricao || "";
    // ações
    const ac = $("pdAcoes"); ac.textContent = "";
    if (edita) {
      const sit = el("select", { "aria-label": "Situação" }, Object.entries(SIT_PROJ).map(([k, v]) => el("option", { value: k, text: v })));
      sit.value = p.situacao;
      sit.addEventListener("change", () => {
        const pendTodos = tarefasDe(p.id).filter((t) => t.checkpoint && !["concluida", "cancelada"].includes(t.status));
        if (sit.value === "concluido" && pendTodos.length) {
          sit.value = p.situacao;
          return setMsg($("pdMsg"), "Ainda há " + pendTodos.length + " checkpoint(s) pendente(s): " + pendTodos.map((t) => t.titulo).join(", ") + ".", true);
        }
        const extra = { situacao: sit.value };
        if (p.tipo === "implantacao" && sit.value === "concluido") extra.unidadeAtivada = true;
        alterarProjeto(extra, "Situação: " + SIT_PROJ[sit.value]).then(() => { if (extra.unidadeAtivada) ativarUnidade(p); });
      });
      ac.appendChild(sit);
      const nt = el("button", { type: "button", class: "pill-btn btn-primary", text: "+ Tarefa" });
      nt.addEventListener("click", () => abrirTarefa(null, { projetoId: p.id }));
      ac.appendChild(nt);
      // Checkpoints (Etapa P5): só avança de fase com as tarefas-checkpoint da fase atual concluídas.
      const fs_ = p.fases || [], i = fs_.findIndex((f) => faseAt && f.id === faseAt.id);
      if (faseAt && i < fs_.length - 1) {
        const pend = pendentesCheckpoint(p, faseAt.id);
        const prox = fs_[i + 1];
        const av = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Avançar para " + prox.nome, disabled: pend.length > 0,
          title: pend.length ? "Conclua antes: " + pend.map((t) => t.titulo).join(", ") : "" });
        av.addEventListener("click", () => alterarProjeto({ faseAtual: prox.id, situacao: p.situacao === "aberto" ? "andamento" : p.situacao }, "Avançou para a fase " + prox.nome));
        ac.appendChild(av);
        if (pend.length) ac.appendChild(el("span", { class: "muted small", text: pend.length + " checkpoint(s) pendente(s) em " + faseAt.nome }));
      }
      if (ehGestor()) {
        const mod = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Salvar como modelo" });
        mod.addEventListener("click", () => salvarModelo(p, mod));
        ac.appendChild(mod);
      }
    }
    // fases e tarefas
    const fasesBox = $("pdFases"); fasesBox.textContent = "";
    const ts = tarefasDe(p.id);
    const fases = (p.fases || []).concat(ts.some((t) => !t.faseId || !(p.fases || []).some((f) => f.id === t.faseId)) ? [{ id: "", nome: "Sem fase" }] : []);
    fases.forEach((f) => {
      const dela = ts.filter((t) => (f.id ? t.faseId === f.id : !t.faseId || !(p.fases || []).some((x) => x.id === t.faseId)));
      const feitas = dela.filter((t) => t.status === "concluida").length;
      const atual = faseAt && f.id === faseAt.id;
      const c = el("div", { class: "kb-col pj-fase" + (atual ? " pj-fase-atual" : "") }, [el("h3", {}, [f.nome + (atual ? " · atual" : ""), el("span", { class: "muted", text: feitas + "/" + dela.length })])]);
      dela.sort((a, b) => String(a.prazo || "9").localeCompare(String(b.prazo || "9"))).forEach((t) => c.appendChild(cartaoTarefa(t)));
      if (edita && f.id) {
        const add = el("button", { type: "button", class: "lnk-btn", text: "+ tarefa" });
        add.addEventListener("click", () => abrirTarefa(null, { projetoId: p.id, faseId: f.id }));
        c.appendChild(add);
      }
      fasesBox.appendChild(c);
    });
    if (edita) {
      const nf = el("input", { type: "text", maxlength: "60", placeholder: "Nova fase", "aria-label": "Nome da nova fase" });
      const bf = el("button", { type: "button", class: "pill-btn btn-ghost", text: "+ Fase" });
      bf.addEventListener("click", () => { const n = nf.value.trim(); if (!n) return; alterarProjeto({ fases: (p.fases || []).concat([{ id: novoId(), nome: n }]) }, "Nova fase: " + n); });
      fasesBox.appendChild(el("div", { class: "kb-col pj-fase pj-fase-nova" }, [nf, bf]));
    }
    // marcos
    const mb = $("pdMarcos"); mb.textContent = "";
    (p.marcos || []).slice().sort((a, b) => String(a.data || "9").localeCompare(String(b.data || "9"))).forEach((m) => {
      const cb = el("input", { type: "checkbox", checked: !!m.feito, disabled: !edita, "aria-label": "Marco concluído" });
      cb.addEventListener("change", () => alterarProjeto({ marcos: (p.marcos || []).map((x) => (x.id === m.id ? Object.assign({}, x, { feito: cb.checked }) : x)) }, (cb.checked ? "Marco feito: " : "Marco reaberto: ") + m.nome));
      const atrasado = !m.feito && m.data && m.data < HOJE();
      mb.appendChild(el("label", { class: "f-check pj-marco-l" + (atrasado ? " atraso-txt" : "") }, [cb, " " + m.nome + " · " + fmtData(m.data) + (atrasado ? " (atrasado)" : "")]));
    });
    if (!(p.marcos || []).length) mb.appendChild(el("p", { class: "muted small", text: "Nenhum marco." }));
    $("pdMarcoForm").hidden = !edita;
    // histórico (auditoria)
    const hb = $("pdHistorico"); hb.textContent = "";
    (p.historico || []).slice().reverse().slice(0, 40).forEach((h) => hb.appendChild(el("li", {}, [el("span", { class: "muted small", text: dataCurta(h.quando) + " · " + h.por + ": " }), h.texto])));
    // time
    $("pdTimeBox").hidden = !ehGestor() && !(p.responsavel && p.responsavel.email === estado.email);
  }
  async function adicionarMarco() {
    const p = st.aberto, nome = $("pdMarcoNome").value.trim(), data = $("pdMarcoData").value;
    if (!nome || !data) return setMsg($("pdMsg"), "Informe o nome e a data do marco.", true);
    await alterarProjeto({ marcos: (p.marcos || []).concat([{ id: novoId(), nome, data, feito: false }]) }, "Novo marco: " + nome);
    $("pdMarcoNome").value = ""; $("pdMarcoData").value = "";
  }
  async function editarTime() {
    const p = st.aberto;
    const box = $("pdTimeLista");
    if (box.hidden) {
      box.textContent = "";
      const atuais = new Set((p.time || []).map((x) => x.email));
      pessoas().forEach((x) => box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: x.email, "data-nome": x.nome, checked: atuais.has(x.email) }), " " + x.nome])));
      box.hidden = false;
      $("btnPdTime").textContent = "Salvar time";
      return;
    }
    const time = [...box.querySelectorAll("input:checked")].map((i) => ({ email: i.value, nome: i.dataset.nome }));
    if (p.responsavel && !time.some((x) => x.email === p.responsavel.email)) time.push(p.responsavel);
    const participantes = [...new Set(time.map((x) => x.email).concat([p.criadoPor]).filter(Boolean))];
    try {
      await registrar(p, "Time atualizado (" + time.length + " pessoas)", { time, participantes });
      // As tarefas do projeto passam a ser vistas pelo time novo.
      const batch = writeBatch(db);
      tarefasDe(p.id).forEach((t) => batch.update(doc(db, "empresas", st.empresaId, "tarefas", t.id), { participantes: [...new Set(participantes.concat([t.responsavelEmail, t.criadoPor]).filter(Boolean))] }));
      await batch.commit();
      box.hidden = true;
      $("btnPdTime").textContent = "Editar time";
    } catch (err) { setMsg($("pdMsg"), "Não foi possível salvar o time: " + (err.code || err.message), true); }
  }
  /** Implantação concluída: a unidade passa de "em implantação" para "ativa". */
  async function ativarUnidade(p) {
    if (!p.unidadeId || !ehGestor()) return;
    try { await setDoc(doc(db, "empresas", st.empresaId, "unidades", p.unidadeId), { situacao: "ativa" }, { merge: true }); setMsg($("pdMsg"), "Implantação concluída: " + p.unidadeNome + " agora está ativa."); }
    catch (err) { setMsg($("pdMsg"), "A implantação foi concluída, mas não foi possível ativar a unidade: " + (err.code || err.message), true); }
  }

  /* ---------- modelos ---------- */
  async function salvarModelo(p, botao) {
    const ini = p.inicioPlanejado || HOJE();
    const ts = tarefasDe(p.id).filter((t) => t.status !== "cancelada");
    const modelo = {
      nome: p.nome, tipo: p.tipo || "projeto", descricao: p.descricao || "", fases: (p.fases || []).map((f) => ({ id: f.id, nome: f.nome })),
      tarefas: ts.map((t) => ({ titulo: t.titulo, descricao: t.descricao || "", faseId: t.faseId || "", prioridade: t.prioridade || "media", checkpoint: !!t.checkpoint, dia: t.prazo ? Math.max(0, difDias(ini, t.prazo)) : 0, itens: (t.itens || []).map((x) => x.t) })),
      marcos: (p.marcos || []).map((m) => ({ nome: m.nome, dia: m.data ? Math.max(0, difDias(ini, m.data)) : 0 })),
      duracao: p.fimPlanejado ? Math.max(1, difDias(ini, p.fimPlanejado)) : null, criadoEm: serverTimestamp(), criadoPor: estado.email
    };
    botao.disabled = true;
    try { await addDoc(col("projetoModelos"), modelo); setMsg($("pdMsg"), "Modelo \"" + p.nome + "\" salvo com " + modelo.tarefas.length + " tarefas."); await carregarApoio(); }
    catch (err) { setMsg($("pdMsg"), "Não foi possível salvar o modelo: " + (err.code || err.message), true); }
    finally { botao.disabled = false; }
  }
  function renderModelos(box) {
    const ms = st.modelos.filter((m) => (m.tipo || "projeto") === st.tipoP);
    box.appendChild(el("p", { class: "muted", text: "Modelos guardam fases, tarefas (com o dia em relação ao início) e marcos. Para criar, abra um projeto pronto e use \"Salvar como modelo\"." }));
    if (!ms.length) box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhum modelo ainda." }));
    ms.forEach((m) => {
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Excluir" });
      rm.addEventListener("click", async () => {
        if (rm.dataset.ok !== "1") { rm.dataset.ok = "1"; rm.textContent = "Confirmar"; return; }
        try { await deleteDoc(doc(db, "empresas", st.empresaId, "projetoModelos", m.id)); await carregarApoio(); } catch (err) { setMsg($("prMsg"), err.code || err.message, true); }
      });
      box.appendChild(el("div", { class: "p-card co-modelo" }, [el("div", {}, [el("b", { text: m.nome }),
        el("span", { class: "muted small", style: "display:block", text: (m.fases || []).length + " fases · " + (m.tarefas || []).length + " tarefas · " + (m.marcos || []).length + " marcos" + (m.duracao ? " · " + m.duracao + " dias" : "") })]), rm]));
    });
  }

  function exportar() {
    const linhas = [["Projeto", "Tipo", "Unidade", "Responsável", "Situação", "Progresso %", "Tarefas", "Concluídas", "Início planejado", "Fim planejado", "Fim projetado", "Atrasado"]];
    filtrarProjetos().forEach((p) => { const r = resumoProjeto(p); linhas.push([p.nome, p.tipo || "projeto", p.unidadeNome || "", p.responsavel ? p.responsavel.nome : "", SIT_PROJ[p.situacao] || p.situacao, r.pct, r.total, r.feitas, fmtData(p.inicioPlanejado), fmtData(p.fimPlanejado), fmtData(r.fimProjetado), r.atrasado ? "Sim" : "Não"]); });
    baixarCsv((st.tipoP === "implantacao" ? "implantacoes" : "projetos") + "-" + HOJE() + ".csv", linhas);
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    document.querySelectorAll("#taAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.abaT = b.dataset.aba; renderTarefas(); }));
    document.querySelectorAll("[data-modo-t]").forEach((b) => b.addEventListener("click", () => { st.modoT = b.dataset.modoT; renderTarefas(); }));
    ["taBusca", "taSituacao", "taProjeto"].forEach((id) => $(id).addEventListener(id === "taBusca" ? "input" : "change", renderTarefas));
    $("taEmpresa").addEventListener("change", () => trocarEmpresa($("taEmpresa").value));
    $("prEmpresa").addEventListener("change", () => trocarEmpresa($("prEmpresa").value));
    $("btnNovaTarefa").addEventListener("click", () => abrirTarefa(null));
    $("formTarefa").addEventListener("submit", salvarTarefa);
    $("tfProjeto").addEventListener("change", () => { preencherFases(); preencherResp($("tfResp").value); });
    $("btnTfItem").addEventListener("click", () => { st.itens.push({ t: "", ok: false }); renderItens(); const ins = $("tfItens").querySelectorAll("input[type=text]"); if (ins.length) ins[ins.length - 1].focus(); });
    $("btnTfComentar").addEventListener("click", comentar);
    $("btnExcluirTarefa").addEventListener("click", excluirTarefa);
    $("dlgTarefa").addEventListener("close", () => { st.tarefaAberta = null; });
    document.querySelectorAll("#prAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.abaP = b.dataset.aba; renderProjetos(); }));
    document.querySelectorAll("[data-modo-p]").forEach((b) => b.addEventListener("click", () => { st.modoP = b.dataset.modoP; renderProjetos(); }));
    ["prBusca", "prSituacao", "prUnidade", "prResp", "prEtiqueta"].forEach((id) => $(id).addEventListener(id === "prBusca" ? "input" : "change", renderProjetos));
    $("btnNovoProjeto").addEventListener("click", abrirNovoProjeto);
    $("btnPrCsv").addEventListener("click", exportar);
    $("formNovoProjeto").addEventListener("submit", criarProjeto);
    $("npModelo").addEventListener("change", () => { const m = st.modelos.find((x) => x.id === $("npModelo").value); if (m && m.duracao && !$("npFim").value) $("npFim").value = somaDias($("npInicio").value, m.duracao); });
    $("btnPdMarco").addEventListener("click", () => adicionarMarco().catch(() => {}));
    $("btnPdTime").addEventListener("click", () => editarTime().catch(() => {}));
    $("dlgProjeto").addEventListener("close", () => { st.aberto = null; $("pdTimeLista").hidden = true; $("btnPdTime").textContent = "Editar time"; });
  }

  return { iniciar, entrarTarefas, entrarProjetos, sair };
}
