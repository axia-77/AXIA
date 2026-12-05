// Área do cliente Axia: módulo de Chamados (Etapa 2).
//
// Firestore (por empresa):
//   empresas/{e}/chamadosConfig/geral -> { horario: { dias: [1..5], inicio: "08:00", fim: "18:00" } }
//   empresas/{e}/departamentos/{id}   -> { nome, abertoPor: "todos" | "unidades" | "matriz", ativo, integrantes: [emails],
//                                          categorias: [{ id, nome, assuntos: [{ id, nome, prioridade, prazoHoras }] }] }
//   empresas/{e}/contadores/chamados  -> { valor }  (número sequencial)
//   empresas/{e}/chamados/{id}        -> { numero, titulo, descricao, status, prioridade, prazoEm, departamentoId,
//                                          departamentoNome, categoria, assunto, unidadeId, unidadeNome, solicitante,
//                                          responsavel, participantes: [emails], criadoEm, atualizadoEm, ... }
//     /mensagens/{id}                 -> { autor: { email, nome }, tipo: "mensagem" | "evento", texto, anexos, quando }
// Anexos: arquivos privados no Google Drive, enviados e baixados pelo robô Axia Monitor (só participantes).

export const STATUS = {
  novo: "Novo",
  andamento: "Em andamento",
  aguard_solicitante: "Aguardando solicitante",
  aguard_responsavel: "Aguardando responsável",
  resolvido: "Resolvido",
  concluido: "Concluído"
};
export const PRIORIDADES = {
  critica: { nome: "Crítica", prazo: 4 },
  alta: { nome: "Alta", prazo: 8 },
  media: { nome: "Média", prazo: 24 },
  baixa: { nome: "Baixa", prazo: 48 },
  planejada: { nome: "Planejada", prazo: null }
};
const ABERTOS = ["novo", "andamento", "aguard_solicitante", "aguard_responsavel"];
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const HORARIO_PADRAO = { dias: [1, 2, 3, 4, 5], inicio: "08:00", fim: "18:00" };
const MAX_ANEXO = 10 * 1024 * 1024;
const OFFSET_BR = -3 * 3600000; // Brasília, sem horário de verão

/* ============================================================
 * Prazo em horas de atendimento
 * ============================================================ */
function minutos(hhmm) { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); }

/** Soma horas de atendimento a partir de "inicio" (Date), respeitando dias e horário. Devolve Date. */
export function somarHorasUteis(inicio, horas, horario) {
  const hr = horario && horario.dias && horario.dias.length ? horario : HORARIO_PADRAO;
  const ini = minutos(hr.inicio), fim = minutos(hr.fim);
  if (fim <= ini) return new Date(inicio.getTime() + horas * 3600000);
  let resta = Math.round(horas * 60);
  // trabalha em "hora local de Brasília" representada em UTC
  let t = new Date(inicio.getTime() + OFFSET_BR);
  for (let guarda = 0; guarda < 2000 && resta > 0; guarda++) {
    const dia = t.getUTCDay();
    const agora = t.getUTCHours() * 60 + t.getUTCMinutes();
    if (!hr.dias.includes(dia) || agora >= fim) {
      t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1, 0, ini));
      continue;
    }
    if (agora < ini) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), 0, ini)); continue; }
    const usa = Math.min(resta, fim - agora);
    t = new Date(t.getTime() + usa * 60000);
    resta -= usa;
  }
  return new Date(t.getTime() - OFFSET_BR);
}

/* ============================================================
 * Módulo
 * ============================================================ */
export function criarChamados(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, roboUrl } = ctx;
  const {
    doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy,
    serverTimestamp, Timestamp, runTransaction, writeBatch
  } = fs;

  const st = {
    empresaId: "", empresas: [], deps: [], horario: HORARIO_PADRAO, chamados: [], visao: "fila", modo: "lista",
    unsub: null, unsubMsg: null, aberto: null, mensagens: [], iniciado: false
  };

  const ehGestor = () => estado.admin || estado.master;
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  const atrasado = (c) => ABERTOS.includes(c.status) && c.prazoEm && tsData(c.prazoEm) < new Date();
  const meuTipo = () => {
    if (ehGestor()) return "gestor";
    const tipos = new Set(estado.unidades.map((u) => u.tipo));
    if (tipos.size && !tipos.has("matriz")) return "unidade";
    return "matriz";
  };
  const souIntegrante = (dep) => !!dep && (dep.integrantes || []).includes(estado.email);
  const depDe = (id) => st.deps.find((d) => d.id === id);
  const souAtendente = (c) => ehGestor() || souIntegrante(depDe(c.departamentoId)) || (c.responsavel && c.responsavel.email === estado.email);
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;

  /* ---------- robô (anexos) ---------- */
  async function robo(dados) {
    const idToken = await estado.user.getIdToken(true);
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "anexo", idToken }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha ao processar o anexo.");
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
  async function enviarAnexos(chamadoId, arquivos, msgEl) {
    const out = [];
    for (const a of arquivos) {
      if (a.size > MAX_ANEXO) throw new Error(a.name + " passa de 10 MB.");
      setMsg(msgEl, "Enviando " + a.name + "...");
      const j = await robo({ op: "enviar", empresaId: st.empresaId, chamadoId, nome: a.name, tipo: a.type || "application/octet-stream", dados: await lerBase64(a) });
      out.push(j.anexo);
    }
    return out;
  }
  async function baixarAnexo(chamadoId, anexo, botao) {
    const txt = botao.textContent;
    botao.disabled = true; botao.textContent = "Baixando...";
    try {
      const j = await robo({ op: "baixar", empresaId: st.empresaId, chamadoId, arquivoId: anexo.id });
      const bin = atob(j.dados);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: j.tipo || anexo.tipo }));
      const a = el("a", { href: url, download: j.nome || anexo.nome });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      alertaChamado(err.message);
    } finally {
      botao.disabled = false; botao.textContent = txt;
    }
  }
  function alertaChamado(t, erro = true) { setMsg($("crMsg"), t, erro); }

  /* ---------- carga ---------- */
  async function carregarConfig(empresaId) {
    const [deps, geral] = await Promise.all([
      getDocs(collection(db, "empresas", empresaId, "departamentos")),
      getDoc(doc(db, "empresas", empresaId, "chamadosConfig", "geral")).catch(() => null)
    ]);
    st.deps = deps.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    st.horario = geral && geral.exists() && geral.data().horario ? geral.data().horario : HORARIO_PADRAO;
  }

  async function entrar() {
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-ch-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else {
        st.empresaId = estado.empresa.id;
      }
    }
    const selE = $("chEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    document.querySelectorAll("[data-visao][data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    await iniciarEmpresa();
  }

  async function iniciarEmpresa() {
    setMsg($("chMsg"), "Carregando...");
    try {
      await carregarConfig(st.empresaId);
    } catch (err) {
      setMsg($("chMsg"), "Não foi possível carregar os departamentos: " + (err.code || err.message), true);
      return;
    }
    const selD = $("chDepartamento"), atual = selD.value;
    selD.textContent = "";
    selD.appendChild(el("option", { value: "", text: "Todos os departamentos" }));
    st.deps.forEach((d) => selD.appendChild(el("option", { value: d.id, text: d.nome })));
    selD.value = st.deps.some((d) => d.id === atual) ? atual : "";
    if (!ehGestor() && st.visao === "todos") st.visao = "fila";
    if (st.visao === "fila" && !st.deps.some(souIntegrante) && !ehGestor()) st.visao = "meus";
    escutar();
  }

  function escutar() {
    if (st.unsub) { st.unsub(); st.unsub = null; }
    const col = collection(db, "empresas", st.empresaId, "chamados");
    const q = ehGestor() ? col : query(col, where("participantes", "array-contains", estado.email));
    st.unsub = onSnapshot(q, (snap) => {
      st.chamados = snap.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      setMsg($("chMsg"), "");
      render();
      if (st.aberto) {
        const novo = st.chamados.find((c) => c.id === st.aberto.id);
        if (novo) { st.aberto = novo; renderDetalhe(); }
      }
    }, (err) => setMsg($("chMsg"), "Não foi possível carregar os chamados: " + (err.code || err.message), true));
  }

  function sair() {
    if (st.unsub) { st.unsub(); st.unsub = null; }
    if (st.unsubMsg) { st.unsubMsg(); st.unsubMsg = null; }
    st.iniciado = false; st.chamados = []; st.aberto = null;
  }

  /* ---------- lista e quadro ---------- */
  function daVisao(c) {
    if (st.visao === "fila") return souIntegrante(depDe(c.departamentoId)) && !c.responsavel && ABERTOS.includes(c.status);
    if (st.visao === "comigo") return c.responsavel && c.responsavel.email === estado.email;
    if (st.visao === "meus") return c.solicitante && c.solicitante.email === estado.email;
    return true;
  }
  function filtrar(lista, ignorarSituacao) {
    const sit = $("chSituacao").value, dep = $("chDepartamento").value, busca = $("chBusca").value.trim().toLowerCase();
    return lista.filter((c) => {
      if (dep && c.departamentoId !== dep) return false;
      if (!ignorarSituacao) {
        if (sit === "abertos" && !ABERTOS.includes(c.status)) return false;
        if (sit === "atrasados" && !atrasado(c)) return false;
        if (sit === "resolvidos" && c.status !== "resolvido") return false;
        if (sit === "concluidos" && c.status !== "concluido") return false;
      }
      if (busca) {
        const alvo = ("#" + c.numero + " " + c.titulo + " " + (c.solicitante && c.solicitante.nome) + " " + (c.responsavel ? c.responsavel.nome : "") + " " + (c.unidadeNome || "")).toLowerCase();
        if (!alvo.includes(busca)) return false;
      }
      return true;
    }).sort((a, b) => {
      const aa = ABERTOS.includes(a.status), bb = ABERTOS.includes(b.status);
      if (aa !== bb) return aa ? -1 : 1;
      if (aa) {
        const pa = tsData(a.prazoEm), pb = tsData(b.prazoEm);
        if (pa && pb) return pa - pb;
        if (pa || pb) return pa ? -1 : 1;
      }
      return (tsData(b.atualizadoEm) || 0) - (tsData(a.atualizadoEm) || 0);
    });
  }

  function chips(c) {
    const out = [el("span", { class: "st st-" + c.status, text: STATUS[c.status] || c.status })];
    if (c.prioridade) out.push(el("span", { class: "pri pri-" + c.prioridade, text: (PRIORIDADES[c.prioridade] || {}).nome || c.prioridade }));
    if (atrasado(c)) out.push(el("span", { class: "atraso", text: "Atrasado" }));
    return out;
  }
  function textoPrazo(c) {
    if (!c.prazoEm) return "Sem prazo";
    return (atrasado(c) ? "Venceu " : "Prazo ") + dataCurta(c.prazoEm);
  }

  function render() {
    const cont = { fila: 0, comigo: 0, meus: 0, todos: 0 };
    st.chamados.forEach((c) => {
      const ab = ABERTOS.includes(c.status);
      if (souIntegrante(depDe(c.departamentoId)) && !c.responsavel && ab) cont.fila++;
      if (c.responsavel && c.responsavel.email === estado.email && ab) cont.comigo++;
      if (c.solicitante && c.solicitante.email === estado.email && ab) cont.meus++;
      if (ab) cont.todos++;
    });
    $("cntFila").textContent = cont.fila || ""; $("cntComigo").textContent = cont.comigo || "";
    $("cntMeus").textContent = cont.meus || ""; $("cntTodos").textContent = cont.todos || "";
    document.querySelectorAll("[data-visao]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-visao") === st.visao));
    document.querySelectorAll("[data-modo]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-modo") === st.modo));

    const daQui = st.chamados.filter(daVisao);
    $("chLista").hidden = st.modo !== "lista";
    $("chKanban").hidden = st.modo !== "kanban";
    $("chSituacao").disabled = st.modo === "kanban";

    if (st.modo === "lista") {
      const lista = filtrar(daQui);
      const box = $("chLista");
      box.textContent = "";
      if (!lista.length) {
        box.appendChild(el("div", { class: "ch-vazio", text: !st.deps.length ? "Nenhum departamento configurado ainda. O master da empresa cria os departamentos em Configurações > Chamados." : "Nenhum chamado aqui." }));
      }
      lista.forEach((c) => {
        const item = el("button", { type: "button", class: "ch-item" }, [
          el("span", { class: "ch-num", text: "#" + c.numero }),
          el("span", { style: "min-width:0" }, [
            el("span", { class: "ch-tit", text: c.titulo }),
            el("span", { class: "ch-sub", text: [c.departamentoNome, c.assunto, c.unidadeNome, "por " + (c.solicitante ? c.solicitante.nome : "—")].filter(Boolean).join(" · ") })
          ]),
          el("span", { class: "ch-dir" }, [
            el("span", { class: "tags" }, chips(c)),
            el("span", { class: "muted small", text: (c.responsavel ? c.responsavel.nome + " · " : "Na fila · ") + textoPrazo(c) })
          ])
        ]);
        item.addEventListener("click", () => abrirDetalhe(c.id));
        box.appendChild(item);
      });
    } else {
      const box = $("chKanban");
      box.textContent = "";
      const lista = filtrar(daQui, true);
      ["novo", "andamento", "aguard_solicitante", "aguard_responsavel", "resolvido"].forEach((s) => {
        const dela = lista.filter((c) => c.status === s);
        const col = el("div", { class: "kb-col" }, [el("h3", {}, [STATUS[s], el("span", { class: "muted", text: String(dela.length) })])]);
        dela.forEach((c) => {
          const card = el("button", { type: "button", class: "kb-card" }, [
            el("span", { class: "ch-num", text: "#" + c.numero + (c.unidadeNome ? " · " + c.unidadeNome : "") }),
            el("b", { text: c.titulo }),
            el("span", { class: "tags" }, chips(c).slice(1)),
            el("span", { class: "muted small", text: c.responsavel ? c.responsavel.nome : "Na fila" })
          ]);
          card.addEventListener("click", () => abrirDetalhe(c.id));
          col.appendChild(card);
        });
        box.appendChild(col);
      });
    }
  }

  /* ---------- novo chamado ---------- */
  function depsQuePossoAbrir() {
    const tipo = meuTipo();
    return st.deps.filter((d) => d.ativo !== false && (tipo === "gestor" || d.abertoPor === "todos" || !d.abertoPor
      || (d.abertoPor === "unidades" && tipo === "unidade") || (d.abertoPor === "matriz" && tipo === "matriz")));
  }
  function assuntoSelecionado() {
    const dep = depDe($("ncDep").value);
    const [catId, assId] = String($("ncAssunto").value || "").split("|");
    const cat = dep && (dep.categorias || []).find((c) => c.id === catId);
    const ass = cat && (cat.assuntos || []).find((a) => a.id === assId);
    return { dep, cat, ass };
  }
  function preencherAssuntos() {
    const sel = $("ncAssunto");
    sel.textContent = "";
    const dep = depDe($("ncDep").value);
    (dep ? dep.categorias || [] : []).forEach((cat) => {
      const og = el("optgroup", { label: cat.nome });
      (cat.assuntos || []).forEach((a) => og.appendChild(el("option", { value: cat.id + "|" + a.id, text: a.nome })));
      if (og.children.length) sel.appendChild(og);
    });
    if (!sel.options.length) sel.appendChild(el("option", { value: "", text: "Nenhum assunto cadastrado" }));
    infoAssunto();
  }
  function infoAssunto() {
    const { ass } = assuntoSelecionado();
    $("ncDataBox").hidden = !(ass && ass.prioridade === "planejada");
    if (!ass) { $("ncInfo").textContent = ""; return; }
    const p = PRIORIDADES[ass.prioridade] || {};
    $("ncInfo").textContent = "Prioridade " + (p.nome || ass.prioridade) + (ass.prioridade === "planejada" ? ": escolha a data." : " · prazo de " + (ass.prazoHoras || p.prazo) + " h de atendimento.");
  }

  async function abrirNovo() {
    if (!st.iniciado) await entrar();
    const deps = depsQuePossoAbrir();
    const sel = $("ncDep");
    sel.textContent = "";
    deps.forEach((d) => sel.appendChild(el("option", { value: d.id, text: d.nome })));
    if (!deps.length) sel.appendChild(el("option", { value: "", text: "Nenhum departamento disponível" }));
    preencherAssuntos();
    const selU = $("ncUnidade");
    selU.textContent = "";
    const unis = estado.unidades.filter((u) => u.situacao !== "desligada");
    selU.appendChild(el("option", { value: "", text: unis.length ? "Escolha a unidade" : "—" }));
    unis.forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome })));
    if (unis.length === 1) selU.value = unis[0].id;
    $("ncUnidadeBox").hidden = !unis.length;
    ["ncTitulo", "ncDescricao", "ncData"].forEach((id) => { $(id).value = ""; });
    $("ncAnexos").value = "";
    setMsg($("ncMsg"), deps.length ? "" : "Não há departamentos abertos para você. Fale com o master da sua empresa.", !deps.length);
    $("dlgNovoChamado").showModal();
  }

  async function proximoNumero() {
    const ref = doc(db, "empresas", st.empresaId, "contadores", "chamados");
    return runTransaction(db, async (tx) => {
      const s = await tx.get(ref);
      const valor = s.exists() ? (s.data().valor || 0) + 1 : 1;
      tx.set(ref, { valor });
      return valor;
    });
  }

  async function criarChamado(e) {
    e.preventDefault();
    const msg = $("ncMsg");
    const { dep, cat, ass } = assuntoSelecionado();
    const titulo = $("ncTitulo").value.trim();
    const descricao = $("ncDescricao").value.trim();
    const unidadeId = $("ncUnidade").value;
    const arquivos = [...$("ncAnexos").files];
    if (!dep) return setMsg(msg, "Escolha o departamento.", true);
    if (!ass) return setMsg(msg, "Escolha o assunto.", true);
    if (!titulo) return setMsg(msg, "Escreva um título.", true);
    if (!$("ncUnidadeBox").hidden && !unidadeId) return setMsg(msg, "Escolha a unidade.", true);
    if (arquivos.some((a) => a.size > MAX_ANEXO)) return setMsg(msg, "Cada anexo pode ter até 10 MB.", true);
    let prazoEm = null;
    if (ass.prioridade === "planejada") {
      const d = $("ncData").value;
      if (!d) return setMsg(msg, "Escolha a data planejada.", true);
      prazoEm = Timestamp.fromDate(new Date(d + "T" + (st.horario.fim || "18:00") + ":00-03:00"));
    } else {
      const h = Number(ass.prazoHoras) || (PRIORIDADES[ass.prioridade] || {}).prazo || 24;
      prazoEm = Timestamp.fromDate(somarHorasUteis(new Date(), h, st.horario));
    }
    const unidade = estado.unidades.find((u) => u.id === unidadeId);
    $("btnAbrirChamado").disabled = true;
    setMsg(msg, "Abrindo...");
    try {
      const numero = await proximoNumero();
      const participantes = [...new Set([estado.email, ...(dep.integrantes || [])])];
      const eu = { email: estado.email, nome: euNome() };
      const ref = await addDoc(collection(db, "empresas", st.empresaId, "chamados"), {
        numero, titulo, descricao, status: "novo", prioridade: ass.prioridade, prazoEm,
        departamentoId: dep.id, departamentoNome: dep.nome, categoria: cat.nome, assunto: ass.nome,
        unidadeId: unidadeId || "", unidadeNome: unidade ? unidade.nome : "",
        solicitante: eu, responsavel: null, participantes,
        criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), ultimaMensagemEm: serverTimestamp(), ultimaMensagemPor: estado.email,
        qtdMensagens: 1, qtdAnexos: arquivos.length
      });
      let anexos = [];
      if (arquivos.length) {
        try { anexos = await enviarAnexos(ref.id, arquivos, msg); } catch (err) { setMsg(msg, "Chamado aberto, mas um anexo falhou: " + err.message, true); }
      }
      await addDoc(collection(db, "empresas", st.empresaId, "chamados", ref.id, "mensagens"), {
        autor: eu, tipo: "mensagem", texto: descricao || titulo, anexos, quando: serverTimestamp()
      });
      $("dlgNovoChamado").close();
      setMsg($("chMsg"), "Chamado #" + numero + " aberto.");
      st.visao = "meus";
      render();
    } catch (err) {
      setMsg(msg, "Não foi possível abrir o chamado: " + (err.code || err.message), true);
    } finally {
      $("btnAbrirChamado").disabled = false;
    }
  }

  /* ---------- detalhe e conversa ---------- */
  function abrirDetalhe(id) {
    const c = st.chamados.find((x) => x.id === id);
    if (!c) return;
    st.aberto = c;
    st.mensagens = [];
    if (st.unsubMsg) st.unsubMsg();
    st.unsubMsg = onSnapshot(query(collection(db, "empresas", st.empresaId, "chamados", id, "mensagens"), orderBy("quando", "asc")), (snap) => {
      st.mensagens = snap.docs.map((d) => d.data({ serverTimestamps: "estimate" }));
      renderConversa();
    }, (err) => setMsg($("crMsg"), "Não foi possível carregar a conversa: " + (err.code || err.message), true));
    $("crTexto").value = ""; $("crAnexos").value = ""; setMsg($("crMsg"), "");
    renderDetalhe();
    if (!$("dlgChamado").open) $("dlgChamado").showModal();
  }

  function renderDetalhe() {
    const c = st.aberto;
    if (!c) return;
    $("cdNumero").textContent = "Chamado #" + c.numero;
    $("cdTitulo").textContent = c.titulo;
    const tags = $("cdTags"); tags.textContent = ""; chips(c).forEach((x) => tags.appendChild(x));
    const info = $("cdInfo"); info.textContent = "";
    const linha = (t, v) => info.appendChild(el("div", {}, [el("dt", { text: t }), el("dd", { text: v || "—" })]));
    linha("Solicitante", c.solicitante ? c.solicitante.nome : "");
    linha("Unidade", c.unidadeNome);
    linha("Departamento", c.departamentoNome);
    linha("Assunto", [c.categoria, c.assunto].filter(Boolean).join(" › "));
    linha("Responsável", c.responsavel ? c.responsavel.nome : "Na fila do departamento");
    linha("Aberto em", dataCurta(c.criadoEm));
    linha(atrasado(c) ? "Prazo (vencido)" : "Prazo", c.prazoEm ? dataCurta(c.prazoEm) : "Sem prazo");
    if (c.resolvidoEm) linha("Resolvido em", dataCurta(c.resolvidoEm));
    renderAcoes();
    const fechado = c.status === "concluido";
    $("formResposta").hidden = fechado;
  }

  function botao(texto, fn, classe) {
    const b = el("button", { type: "button", class: "pill-btn " + (classe || "btn-ghost"), text: texto });
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await fn(); } catch (err) { alertaChamado("Não foi possível: " + (err.code || err.message)); }
      finally { b.disabled = false; }
    });
    return b;
  }

  function renderAcoes() {
    const c = st.aberto, box = $("cdAcoes");
    box.textContent = "";
    const souSolic = c.solicitante && c.solicitante.email === estado.email;
    const atende = souAtendente(c);
    const ab = ABERTOS.includes(c.status);
    if (atende && ab && (!c.responsavel || c.responsavel.email !== estado.email)) {
      box.appendChild(botao(c.responsavel ? "Assumir de " + c.responsavel.nome.split(" ")[0] : "Assumir", () => assumir(c), "btn-primary"));
    }
    if (atende && ab) {
      const sel = el("select", { "aria-label": "Mudar situação" });
      sel.appendChild(el("option", { value: "", text: "Mudar situação..." }));
      ["andamento", "aguard_solicitante", "aguard_responsavel", "resolvido"].filter((s) => s !== c.status)
        .forEach((s) => sel.appendChild(el("option", { value: s, text: STATUS[s] })));
      sel.addEventListener("change", async () => {
        if (!sel.value) return;
        sel.disabled = true;
        try { await mudarStatus(c, sel.value); } catch (err) { alertaChamado("Não foi possível: " + (err.code || err.message)); }
        sel.disabled = false;
      });
      box.appendChild(sel);
      const outros = st.deps.filter((d) => d.ativo !== false && d.id !== c.departamentoId);
      if (outros.length) {
        const tr = el("select", { "aria-label": "Transferir para outro departamento" });
        tr.appendChild(el("option", { value: "", text: "Transferir para..." }));
        outros.forEach((d) => tr.appendChild(el("option", { value: d.id, text: d.nome })));
        tr.addEventListener("change", async () => {
          if (!tr.value) return;
          tr.disabled = true;
          try { await transferir(c, depDe(tr.value)); } catch (err) { alertaChamado("Não foi possível: " + (err.code || err.message)); }
          tr.disabled = false;
        });
        box.appendChild(tr);
      }
    }
    if (souSolic && c.status === "resolvido") {
      box.appendChild(botao("Confirmar e concluir", () => mudarStatus(c, "concluido"), "btn-primary"));
      box.appendChild(botao("Não resolveu, reabrir", () => mudarStatus(c, "andamento")));
    }
    if (ehGestor() && c.status === "resolvido" && !souSolic) {
      box.appendChild(botao("Concluir", () => mudarStatus(c, "concluido")));
    }
    if (c.status === "concluido" && (souSolic || ehGestor())) {
      box.appendChild(botao("Reabrir", () => mudarStatus(c, "andamento")));
    }
  }

  async function registrarEvento(c, texto, extra) {
    const ref = doc(db, "empresas", st.empresaId, "chamados", c.id);
    await updateDoc(ref, Object.assign({ atualizadoEm: serverTimestamp() }, extra || {}));
    await addDoc(collection(db, "empresas", st.empresaId, "chamados", c.id, "mensagens"), {
      autor: { email: estado.email, nome: euNome() }, tipo: "evento", texto, anexos: [], quando: serverTimestamp()
    });
  }

  async function assumir(c) {
    const resp = { email: estado.email, nome: euNome() };
    await registrarEvento(c, euNome() + " assumiu o chamado.", {
      responsavel: resp,
      status: c.status === "novo" ? "andamento" : c.status,
      participantes: [...new Set([...(c.participantes || []), estado.email])]
    });
  }

  async function mudarStatus(c, novo) {
    const extra = { status: novo };
    if (novo === "resolvido") extra.resolvidoEm = serverTimestamp();
    if (novo === "concluido") extra.concluidoEm = serverTimestamp();
    if (["andamento", "aguard_solicitante", "aguard_responsavel"].includes(novo) && ["resolvido", "concluido"].includes(c.status)) {
      extra.resolvidoEm = null; extra.concluidoEm = null;
    }
    const verbo = { resolvido: "marcou como resolvido", concluido: "concluiu o chamado", andamento: c.status === "resolvido" || c.status === "concluido" ? "reabriu o chamado" : "colocou em andamento", aguard_solicitante: "aguarda resposta do solicitante", aguard_responsavel: "aguarda o responsável" }[novo] || ("mudou para " + STATUS[novo]);
    await registrarEvento(c, euNome() + " " + verbo + ".", extra);
  }

  async function transferir(c, dep) {
    if (!dep) return;
    const participantes = [...new Set([c.solicitante.email, estado.email, ...(dep.integrantes || [])])];
    await registrarEvento(c, euNome() + " transferiu de " + c.departamentoNome + " para " + dep.nome + ".", {
      departamentoId: dep.id, departamentoNome: dep.nome, responsavel: null, status: "novo", participantes
    });
  }

  function renderConversa() {
    const box = $("cdConversa");
    const noFim = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.textContent = "";
    st.mensagens.forEach((m) => {
      if (m.tipo === "evento") {
        box.appendChild(el("div", { class: "msg-ev", text: m.texto + " · " + dataCurta(m.quando) }));
        return;
      }
      const eu = m.autor && m.autor.email === estado.email;
      const b = el("div", { class: "msg-b" + (eu ? " eu" : "") }, [
        el("span", { class: "quem" }, [m.autor ? m.autor.nome : "—", el("span", { class: "quando", text: dataCurta(m.quando) })]),
        m.texto ? el("p", { text: m.texto }) : null
      ]);
      if (m.anexos && m.anexos.length) {
        const ax = el("div", { class: "anx" });
        m.anexos.forEach((a) => {
          const bt = el("button", { type: "button", text: "📎 " + a.nome + " (" + Math.max(1, Math.round((a.tamanho || 0) / 1024)) + " KB)" });
          bt.addEventListener("click", () => baixarAnexo(st.aberto.id, a, bt));
          ax.appendChild(bt);
        });
        b.appendChild(ax);
      }
      box.appendChild(b);
    });
    if (noFim || st.mensagens.length < 4) box.scrollTop = box.scrollHeight;
  }

  async function responder(e) {
    e.preventDefault();
    const c = st.aberto, msg = $("crMsg");
    const texto = $("crTexto").value.trim();
    const arquivos = [...$("crAnexos").files];
    if (!texto && !arquivos.length) return setMsg(msg, "Escreva uma mensagem ou anexe um arquivo.", true);
    $("btnResponder").disabled = true;
    setMsg(msg, "Enviando...");
    try {
      const anexos = arquivos.length ? await enviarAnexos(c.id, arquivos, msg) : [];
      await addDoc(collection(db, "empresas", st.empresaId, "chamados", c.id, "mensagens"), {
        autor: { email: estado.email, nome: euNome() }, tipo: "mensagem", texto, anexos, quando: serverTimestamp()
      });
      const extra = {
        atualizadoEm: serverTimestamp(), ultimaMensagemEm: serverTimestamp(), ultimaMensagemPor: estado.email,
        qtdMensagens: (c.qtdMensagens || 0) + 1, qtdAnexos: (c.qtdAnexos || 0) + anexos.length
      };
      // O solicitante respondeu o que foi pedido: o chamado volta para o atendimento.
      if (c.status === "aguard_solicitante" && c.solicitante.email === estado.email) extra.status = "andamento";
      await updateDoc(doc(db, "empresas", st.empresaId, "chamados", c.id), extra);
      $("crTexto").value = ""; $("crAnexos").value = "";
      setMsg(msg, "");
    } catch (err) {
      setMsg(msg, "Não foi possível enviar: " + (err.code || err.message), true);
    } finally {
      $("btnResponder").disabled = false;
    }
  }

  /* ---------- eventos da página ---------- */
  function ligarEventos() {
    document.querySelectorAll("[data-visao]").forEach((b) => b.addEventListener("click", () => { st.visao = b.getAttribute("data-visao"); render(); }));
    document.querySelectorAll("[data-modo]").forEach((b) => b.addEventListener("click", () => { st.modo = b.getAttribute("data-modo"); render(); }));
    ["chSituacao", "chDepartamento"].forEach((id) => $(id).addEventListener("change", render));
    $("chBusca").addEventListener("input", render);
    $("chEmpresa").addEventListener("change", async () => {
      st.empresaId = $("chEmpresa").value;
      try { localStorage.setItem("axia-ch-empresa", st.empresaId); } catch (e) {}
      await iniciarEmpresa();
    });
    $("ncDep").addEventListener("change", preencherAssuntos);
    $("ncAssunto").addEventListener("change", infoAssunto);
    $("formNovoChamado").addEventListener("submit", criarChamado);
    $("formResposta").addEventListener("submit", responder);
    $("dlgChamado").addEventListener("close", () => {
      if (st.unsubMsg) { st.unsubMsg(); st.unsubMsg = null; }
      st.aberto = null;
    });
  }

  /* ============================================================
   * Configuração (Configurações > Chamados)
   * ============================================================ */
  const cfgCh = { empresaId: "", deps: [], editando: null, usuarios: [] };
  let cfgEventos = false;
  const novoId = () => Math.random().toString(36).slice(2, 10);

  async function renderConfig(empresaId, usuarios) {
    cfgCh.empresaId = empresaId;
    cfgCh.usuarios = (usuarios || []).filter((u) => u.empresaId === empresaId && u.ativo !== false);
    if (!cfgEventos) { cfgEventos = true; ligarEventosConfig(); }
    const tb = $("tbDeps");
    tb.textContent = "";
    if (!empresaId) return;
    try {
      const [deps, geral] = await Promise.all([
        getDocs(collection(db, "empresas", empresaId, "departamentos")),
        getDoc(doc(db, "empresas", empresaId, "chamadosConfig", "geral")).catch(() => null)
      ]);
      cfgCh.deps = deps.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      const hr = geral && geral.exists() && geral.data().horario ? geral.data().horario : HORARIO_PADRAO;
      const dias = $("hrDias"); dias.textContent = "";
      DIAS.forEach((n, i) => dias.appendChild(el("label", {}, [el("input", { type: "checkbox", value: String(i), checked: hr.dias.includes(i) }), n])));
      $("hrInicio").value = hr.inicio; $("hrFim").value = hr.fim;
    } catch (err) {
      setMsg($("depMsg"), "Não foi possível carregar: " + (err.code || err.message), true);
      return;
    }
    if (!cfgCh.deps.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "6", class: "muted", text: "Nenhum departamento ainda. Crie o primeiro, por exemplo \"01. TI - Suporte Técnico\"." })]));
    const ABERTO = { todos: "Matriz e unidades", unidades: "Só unidades", matriz: "Só matriz" };
    cfgCh.deps.forEach((d) => {
      const nAss = (d.categorias || []).reduce((s, c) => s + (c.assuntos || []).length, 0);
      const nomes = (d.integrantes || []).map((e) => (cfgCh.usuarios.find((u) => u.email === e) || { nome: e }).nome || e);
      const b = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
      b.addEventListener("click", () => abrirDep(d));
      tb.appendChild(el("tr", { class: d.ativo === false ? "off" : "" }, [
        el("td", {}, [el("b", { text: d.nome })]),
        el("td", { text: ABERTO[d.abertoPor || "todos"] }),
        el("td", { class: "small", text: nomes.length ? nomes.join(", ") : "—" }),
        el("td", { text: String(nAss) }),
        el("td", {}, [el("span", { class: "badge " + (d.ativo === false ? "b-fora" : "b-ok"), text: d.ativo === false ? "Inativo" : "Ativo" })]),
        el("td", { class: "td-acoes" }, [b])
      ]));
    });
  }

  function linhaAssunto(a) {
    const pr = el("select", { "aria-label": "Prioridade" });
    Object.entries(PRIORIDADES).forEach(([k, v]) => pr.appendChild(el("option", { value: k, text: v.nome })));
    pr.value = a.prioridade || "media";
    const hz = el("input", { type: "number", min: "1", max: "720", step: "1", "aria-label": "Prazo em horas", placeholder: "Prazo (h)", value: a.prazoHoras || "" });
    const ajusta = () => { hz.disabled = pr.value === "planejada"; if (!hz.value && pr.value !== "planejada") hz.placeholder = PRIORIDADES[pr.value].prazo + " h"; };
    pr.addEventListener("change", ajusta);
    const nome = el("input", { type: "text", maxlength: "80", placeholder: "Assunto", value: a.nome || "", "aria-label": "Nome do assunto" });
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover" });
    const row = el("div", { class: "dp-ass", "data-id": a.id || novoId() }, [nome, pr, hz, rm]);
    rm.addEventListener("click", () => row.remove());
    ajusta();
    return row;
  }
  function blocoCategoria(cat) {
    const lista = el("div", { class: "dp-ass-lista" });
    (cat.assuntos || []).forEach((a) => lista.appendChild(linhaAssunto(a)));
    const nome = el("input", { type: "text", maxlength: "80", placeholder: "Categoria (ex.: Internet e Wi-Fi)", value: cat.nome || "", "aria-label": "Nome da categoria" });
    const add = el("button", { type: "button", class: "lnk-btn", text: "+ Assunto" });
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover categoria" });
    const bloco = el("div", { class: "dp-cat", "data-id": cat.id || novoId() }, [el("div", { class: "dp-cat-head" }, [nome, rm]), lista, el("div", {}, [add])]);
    add.addEventListener("click", () => lista.appendChild(linhaAssunto({})));
    rm.addEventListener("click", () => bloco.remove());
    if (!(cat.assuntos || []).length) lista.appendChild(linhaAssunto({}));
    return bloco;
  }

  function abrirDep(d) {
    cfgCh.editando = d || null;
    $("dlgDepTitulo").textContent = d ? "Editar departamento" : "Novo departamento";
    $("dpNome").value = d ? d.nome : "";
    $("dpAberto").value = d ? d.abertoPor || "todos" : "todos";
    $("dpAtivo").checked = d ? d.ativo !== false : true;
    const box = $("dpIntegrantes"); box.textContent = "";
    cfgCh.usuarios.forEach((u) => {
      box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: u.email, checked: !!d && (d.integrantes || []).includes(u.email) }), " " + (u.nome || u.email)]));
    });
    if (!cfgCh.usuarios.length) box.appendChild(el("p", { class: "muted small f-span", text: "Crie os acessos da empresa primeiro (aba Acessos)." }));
    const cats = $("dpCategorias"); cats.textContent = "";
    (d && d.categorias && d.categorias.length ? d.categorias : [{}]).forEach((c) => cats.appendChild(blocoCategoria(c)));
    setMsg($("dlgDepMsg"), "");
    $("dlgDep").showModal();
  }

  function lerCategorias() {
    const out = [];
    document.querySelectorAll("#dpCategorias .dp-cat").forEach((b) => {
      const nome = b.querySelector(".dp-cat-head input").value.trim();
      const assuntos = [];
      b.querySelectorAll(".dp-ass").forEach((r) => {
        const [n, p, h] = r.querySelectorAll("input,select");
        const an = n.value.trim();
        if (!an) return;
        const prazoHoras = p.value === "planejada" ? null : (Number(h.value) || PRIORIDADES[p.value].prazo);
        assuntos.push({ id: r.getAttribute("data-id"), nome: an, prioridade: p.value, prazoHoras });
      });
      if (nome && assuntos.length) out.push({ id: b.getAttribute("data-id"), nome, assuntos });
    });
    return out;
  }

  async function salvarDep(e) {
    e.preventDefault();
    const msg = $("dlgDepMsg");
    const nome = $("dpNome").value.trim();
    const categorias = lerCategorias();
    const integrantes = [...$("dpIntegrantes").querySelectorAll("input:checked")].map((i) => i.value);
    if (!nome) return setMsg(msg, "Informe o nome do departamento.", true);
    if (!categorias.length) return setMsg(msg, "Cadastre pelo menos uma categoria com um assunto.", true);
    if (!integrantes.length) return setMsg(msg, "Marque pelo menos um integrante para atender.", true);
    const dados = { nome, abertoPor: $("dpAberto").value, ativo: $("dpAtivo").checked, integrantes, categorias, atualizadoEm: serverTimestamp() };
    $("btnSalvarDep").disabled = true;
    setMsg(msg, "Salvando...");
    try {
      const col = collection(db, "empresas", cfgCh.empresaId, "departamentos");
      let id;
      if (cfgCh.editando) {
        id = cfgCh.editando.id;
        await setDoc(doc(col, id), dados, { merge: true });
        await atualizarParticipantes(id, integrantes);
      } else {
        dados.criadoEm = serverTimestamp();
        id = (await addDoc(col, dados)).id;
      }
      $("dlgDep").close();
      setMsg($("depMsg"), "Departamento " + nome + " salvo.");
      await renderConfig(cfgCh.empresaId, cfgCh.usuarios.concat([]));
      if (st.iniciado && st.empresaId === cfgCh.empresaId) await carregarConfig(st.empresaId);
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally {
      $("btnSalvarDep").disabled = false;
    }
  }

  /** Quando os integrantes mudam, os chamados em aberto do departamento passam a ser vistos pela nova equipe. */
  async function atualizarParticipantes(depId, integrantes) {
    const snap = await getDocs(query(collection(db, "empresas", cfgCh.empresaId, "chamados"), where("departamentoId", "==", depId)));
    const batch = writeBatch(db);
    let n = 0;
    snap.docs.forEach((d) => {
      const c = d.data();
      if (!ABERTOS.includes(c.status) && c.status !== "resolvido") return;
      const nova = [...new Set([c.solicitante && c.solicitante.email, c.responsavel && c.responsavel.email, ...integrantes].filter(Boolean))];
      batch.update(d.ref, { participantes: nova });
      n++;
    });
    if (n) await batch.commit();
  }

  async function salvarHorario(e) {
    e.preventDefault();
    const dias = [...$("hrDias").querySelectorAll("input:checked")].map((i) => Number(i.value));
    const inicio = $("hrInicio").value, fim = $("hrFim").value;
    if (!dias.length) return setMsg($("hrMsg"), "Marque pelo menos um dia.", true);
    if (minutos(fim) <= minutos(inicio)) return setMsg($("hrMsg"), "O fim precisa ser depois do início.", true);
    try {
      await setDoc(doc(db, "empresas", cfgCh.empresaId, "chamadosConfig", "geral"), { horario: { dias, inicio, fim }, atualizadoEm: serverTimestamp() }, { merge: true });
      setMsg($("hrMsg"), "Horário salvo. Vale para os chamados abertos a partir de agora.");
      if (st.iniciado && st.empresaId === cfgCh.empresaId) st.horario = { dias, inicio, fim };
    } catch (err) {
      setMsg($("hrMsg"), "Não foi possível salvar: " + (err.code || err.message), true);
    }
  }

  function ligarEventosConfig() {
    $("btnNovoDep").addEventListener("click", () => {
      if (!cfgCh.empresaId) return setMsg($("depMsg"), "Escolha a empresa primeiro.", true);
      abrirDep(null);
    });
    $("btnAddCat").addEventListener("click", () => $("dpCategorias").appendChild(blocoCategoria({})));
    $("formDep").addEventListener("submit", salvarDep);
    $("formHorario").addEventListener("submit", salvarHorario);
  }

  return { entrar, sair, abrirNovo, renderConfig };
}
