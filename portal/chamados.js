// Área do cliente Axia: módulo de Chamados (Etapas 2, 3 e 4).
//
// Firestore (por empresa):
//   empresas/{e}/chamadosConfig/geral -> { horario: { dias: [1..5], inicio: "08:00", fim: "18:00" } }
//   empresas/{e}/departamentos/{id}   -> { nome, abertoPor: "todos" | "unidades" | "matriz", ativo, integrantes: [emails],
//                                          categorias: [{ id, nome, assuntos: [{ id, nome, prioridade, prazoHoras }] }],
//                                          modelos: [{ id, titulo, texto }] }  (respostas prontas)
//   empresas/{e}/contadores/chamados  -> { valor }  (número sequencial)
//   empresas/{e}/chamados/{id}        -> { numero, titulo, descricao, status, prioridade, prazoEm, departamentoId,
//                                          departamentoNome, categoria, assunto, unidadeId, unidadeNome, solicitante,
//                                          responsavel, participantes: [emails], criadoEm, atualizadoEm, ...,
//                                          avaliacao (1-5), avaliacaoComentario, avaliadoEm, alertas (gravado pelo robô) }
//     /mensagens/{id}                 -> { autor: { email, nome }, tipo: "mensagem" | "evento", texto, anexos, quando }
// Anexos: arquivos privados no Google Drive, enviados e baixados pelo robô Axia Monitor (só participantes).
// Avisos por e-mail: o portal avisa o robô do evento (novo, transferido, status, mensagem) e o robô decide quem recebe.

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
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl } = ctx;
  const {
    doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy,
    serverTimestamp, Timestamp, runTransaction, writeBatch
  } = fs;

  const st = {
    empresaId: "", empresas: [], deps: [], horario: HORARIO_PADRAO, chamados: [], visao: "fila", modo: "lista",
    unsub: null, unsubMsg: null, aberto: null, mensagens: [], iniciado: false,
    unidadesEmp: [], abrirAoCarregar: "", nota: 0, previas: new Map(),
    fotos: { nc: [], cr: [] }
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
  /** Fotos grandes (câmera do celular) viram JPEG de até 1920 px antes de subir. Outros arquivos seguem como estão. */
  async function reduzirImagem(arq) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(arq.type || "") || arq.size < 1.2 * 1024 * 1024) return arq;
    try {
      const bmp = await createImageBitmap(arq);
      const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.82));
      if (!blob || blob.size >= arq.size) return arq;
      return new File([blob], arq.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch (e) {
      return arq;
    }
  }

  /** Foto tirada na hora pela câmera (botão "Tirar foto"): fica numa lista com miniatura até enviar. */
  function adicionarFoto(chave, input) {
    const f = input.files && input.files[0];
    input.value = "";
    if (!f) return;
    const ext = ((f.type || "image/jpeg").split("/")[1] || "jpg").replace("jpeg", "jpg");
    const nome = "foto-" + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "") + "." + ext;
    st.fotos[chave].push(new File([f], nome, { type: f.type || "image/jpeg" }));
    renderFotos(chave);
  }
  function renderFotos(chave) {
    const box = $(chave === "nc" ? "ncFotos" : "crFotos");
    box.textContent = "";
    st.fotos[chave].forEach((f, i) => {
      const url = URL.createObjectURL(f);
      const img = el("img", { src: url, alt: f.name });
      img.addEventListener("load", () => URL.revokeObjectURL(url));
      const rm = el("button", { type: "button", class: "anx-rm", "aria-label": "Remover " + f.name, text: "×" });
      rm.addEventListener("click", () => { st.fotos[chave].splice(i, 1); renderFotos(chave); });
      box.appendChild(el("span", { class: "anx-item" }, [img, rm]));
    });
  }
  function limparFotos(chave) { st.fotos[chave] = []; renderFotos(chave); }

  async function enviarAnexos(chamadoId, arquivos, msgEl) {
    const out = [];
    for (const original of arquivos) {
      setMsg(msgEl, "Preparando " + original.name + "...");
      const a = await reduzirImagem(original);
      if (a.size > MAX_ANEXO) throw new Error(a.name + " passa de 10 MB.");
      setMsg(msgEl, "Enviando " + a.name + "...");
      const j = await robo({ op: "enviar", empresaId: st.empresaId, chamadoId, nome: a.name, tipo: a.type || "application/octet-stream", dados: await lerBase64(a) });
      out.push(j.anexo);
    }
    return out;
  }
  /** Baixa o arquivo pelo robô e devolve um Blob. */
  async function obterArquivo(chamadoId, anexo) {
    const j = await robo({ op: "baixar", empresaId: st.empresaId, chamadoId, arquivoId: anexo.id });
    const bin = atob(j.dados);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { blob: new Blob([bytes], { type: j.tipo || anexo.tipo || "" }), nome: j.nome || anexo.nome };
  }

  /* Prévia das imagens na conversa: carrega uma vez por anexo e guarda enquanto o chamado está aberto. */
  const PREVIA_MAX = 6 * 1024 * 1024;
  const ehImagem = (a) => /^image\/(jpeg|png|webp|gif)$/i.test(a.tipo || "") || /\.(jpe?g|png|webp|gif)$/i.test(a.nome || "");
  function previa(chamadoId, anexo) {
    if (!st.previas.has(anexo.id)) {
      st.previas.set(anexo.id, obterArquivo(chamadoId, anexo).then((r) => URL.createObjectURL(r.blob)));
      st.previas.get(anexo.id).catch(() => st.previas.delete(anexo.id));
    }
    return st.previas.get(anexo.id);
  }
  function limparPrevias() {
    st.previas.forEach((p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {}));
    st.previas.clear();
  }
  function verImagem(url, anexo, chamadoId) {
    let dlg = $("dlgImagem");
    if (!dlg) {
      dlg = el("dialog", { class: "p-dialog img-dlg", id: "dlgImagem", "aria-label": "Imagem do anexo" });
      document.body.appendChild(dlg);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.textContent = "";
    const baixar = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Baixar" });
    baixar.addEventListener("click", () => baixarAnexo(chamadoId, anexo, baixar));
    const fechar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Fechar" });
    fechar.addEventListener("click", () => dlg.close());
    dlg.appendChild(el("img", { src: url, alt: anexo.nome }));
    dlg.appendChild(el("div", { class: "img-dlg-bar" }, [el("span", { class: "muted small", text: anexo.nome }), el("div", { class: "row-btns" }, [baixar, fechar])]));
    dlg.showModal();
  }

  async function baixarAnexo(chamadoId, anexo, botao) {
    const txt = botao.textContent;
    botao.disabled = true; botao.textContent = "Baixando...";
    try {
      const r = await obterArquivo(chamadoId, anexo);
      const url = URL.createObjectURL(r.blob);
      const a = el("a", { href: url, download: r.nome });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      alertaChamado(err.message);
    } finally {
      botao.disabled = false; botao.textContent = txt;
    }
  }
  function alertaChamado(t, erro = true) { setMsg($("crMsg"), t, erro); }

  /** Pede ao robô para avisar por e-mail quem precisa saber. Não trava a tela se falhar. */
  function avisar(evento, chamadoId) {
    if (!roboUrl || !estado.user) return;
    const empresaId = st.empresaId;
    estado.user.getIdToken()
      .then((idToken) => fetch(roboUrl, { method: "POST", body: JSON.stringify({ acao: "notificar", idToken, empresaId, chamadoId, evento }) }))
      .catch(() => {});
  }

  /* ---------- carga ---------- */
  async function carregarConfig(empresaId) {
    const [deps, geral] = await Promise.all([
      getDocs(collection(db, "empresas", empresaId, "departamentos")),
      getDoc(doc(db, "empresas", empresaId, "chamadosConfig", "geral")).catch(() => null)
    ]);
    st.deps = deps.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    st.horario = geral && geral.exists() && geral.data().horario ? geral.data().horario : HORARIO_PADRAO;
    st.unidadesEmp = [];
    if (ehGestor()) {
      const us = await getDocs(collection(db, "empresas", empresaId, "unidades")).catch(() => null);
      st.unidadesEmp = us ? us.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
    }
  }

  async function entrar(params) {
    params = params || {};
    if (params.id) st.abrirAoCarregar = String(params.id);
    if (params.id && estado.admin && params.e && st.iniciado && params.e !== st.empresaId && st.empresas.some((x) => x.id === params.e)) {
      st.empresaId = params.e;
    }
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-ch-empresa") || ""; } catch (e) {}
        st.empresaId = params.e && st.empresas.some((e) => e.id === params.e) ? params.e
          : st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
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
    if (params.novo) {
      history.replaceState(null, "", location.pathname + location.search + "#chamados");
      abrirNovo();
    }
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
    if (!ehGestor() && (st.visao === "todos" || st.visao === "relatorios")) st.visao = "fila";
    if (st.visao === "fila" && !st.deps.some(souIntegrante) && !ehGestor()) st.visao = "meus";
    escutar();
  }

  /** Abre o chamado pedido pelo link do e-mail (#chamados?id=...), assim que a lista chega. */
  function abrirPendente() {
    if (!st.abrirAoCarregar) return;
    const id = st.abrirAoCarregar;
    st.abrirAoCarregar = "";
    history.replaceState(null, "", location.pathname + location.search + "#chamados");
    if (st.chamados.some((c) => c.id === id)) abrirDetalhe(id);
    else setMsg($("chMsg"), "Esse chamado não está disponível para você (pode ser de outra empresa ou você não participa mais dele).", true);
  }

  function escutar() {
    if (st.unsub) { st.unsub(); st.unsub = null; }
    const col = collection(db, "empresas", st.empresaId, "chamados");
    const q = ehGestor() ? col : query(col, where("participantes", "array-contains", estado.email));
    st.unsub = onSnapshot(q, (snap) => {
      st.chamados = snap.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      if ($("chMsg").textContent === "Carregando...") setMsg($("chMsg"), "");
      render();
      abrirPendente();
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

    const rel = st.visao === "relatorios";
    $("chRelatorio").hidden = !rel;
    ["chBusca", "chSituacao", "chModos"].forEach((id) => { $(id).hidden = rel; });
    ["chPeriodo", "btnRelCsv"].forEach((id) => { $(id).hidden = !rel; });
    if (rel) {
      $("chLista").hidden = true; $("chKanban").hidden = true;
      renderRelatorio();
      return;
    }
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

  /* ---------- relatórios (gestor) ---------- */
  function inicioPeriodo() {
    const v = $("chPeriodo").value, agora = new Date();
    if (v === "tudo") return null;
    if (v === "mes") return new Date(agora.getFullYear(), agora.getMonth(), 1);
    if (v === "ano") return new Date(agora.getFullYear(), 0, 1);
    return new Date(agora.getTime() - Number(v || 30) * 86400000);
  }
  const fimDe = (c) => tsData(c.resolvidoEm || c.concluidoEm);
  function noPrazo(c) { const r = fimDe(c), p = tsData(c.prazoEm); return r && p ? r <= p : null; }
  function horasResolucao(c) { const a = tsData(c.criadoEm), r = fimDe(c); return a && r ? Math.max(0, (r - a) / 3600000) : null; }
  function fmtHoras(h) {
    if (h === null || h === undefined || isNaN(h)) return "—";
    if (h < 1) return Math.round(h * 60) + " min";
    if (h < 48) return h.toFixed(1).replace(".", ",") + " h";
    return (h / 24).toFixed(1).replace(".", ",") + " dias";
  }
  const pct = (a, b) => (b ? Math.round((a * 100) / b) + "%" : "—");
  const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

  function resumo(lista) {
    const resolvidos = lista.filter((c) => fimDe(c) && !ABERTOS.includes(c.status));
    const comPrazo = resolvidos.filter((c) => noPrazo(c) !== null);
    const notas = lista.map((c) => c.avaliacao).filter((n) => n >= 1);
    const nota = media(notas);
    return {
      total: lista.length,
      abertos: lista.filter((c) => ABERTOS.includes(c.status)).length,
      atrasados: lista.filter(atrasado).length,
      resolvidos: resolvidos.length,
      noPrazo: pct(comPrazo.filter(noPrazo).length, comPrazo.length),
      tempo: fmtHoras(media(resolvidos.map(horasResolucao).filter((h) => h !== null))),
      nota: nota === null ? "—" : nota.toFixed(1).replace(".", ",") + " (" + notas.length + ")"
    };
  }
  function doPeriodo() {
    const ini = inicioPeriodo(), dep = $("chDepartamento").value;
    return st.chamados.filter((c) => (!dep || c.departamentoId === dep) && (!ini || (tsData(c.criadoEm) && tsData(c.criadoEm) >= ini)));
  }

  function kpi(rotulo, valor, sub) {
    return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: rotulo }), el("b", { class: "kpi-val", text: String(valor) }), el("span", { class: "kpi-sub", text: sub || "\u00a0" })]);
  }
  function tabela(cab, linhas, vazio) {
    const tb = el("tbody");
    if (!linhas.length) tb.appendChild(el("tr", {}, [el("td", { colspan: String(cab.length), class: "muted", text: vazio || "Nada no período." })]));
    linhas.forEach((l) => tb.appendChild(el("tr", {}, l.map((v, i) => el("td", { class: i ? "n" : "", text: String(v) })))));
    return el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
      el("thead", {}, [el("tr", {}, cab.map((t, i) => el("th", { class: i ? "n" : "", text: t })))]), tb
    ])]);
  }
  /** Agrupa por uma chave e devolve linhas com os indicadores do período, maiores primeiro. */
  function porGrupo(lista, chave, limite) {
    const grupos = new Map();
    lista.forEach((c) => { const k = chave(c) || "—"; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(c); });
    return [...grupos.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, limite || 50).map(([k, cs]) => {
      const r = resumo(cs);
      return [k, r.total, r.abertos, r.atrasados, r.resolvidos, r.noPrazo, r.tempo, r.nota];
    });
  }
  const CAB_GRUPO = (nome) => [nome, "Chamados", "Em aberto", "Atrasados", "Resolvidos", "No prazo", "Tempo médio", "Avaliação"];

  function cartao(titulo, sub, filhos) {
    return el("section", { class: "p-card" }, [el("div", {}, [el("h3", { text: titulo }), sub ? el("p", { class: "muted small", style: "margin:4px 0 0", text: sub }) : null])].concat(filhos));
  }

  function renderRelatorio() {
    const box = $("chRelatorio");
    box.textContent = "";
    const dep = $("chDepartamento").value;
    const agora = st.chamados.filter((c) => (!dep || c.departamentoId === dep) && ABERTOS.includes(c.status));
    const per = doPeriodo();
    const r = resumo(per);
    const nomePer = $("chPeriodo").selectedOptions[0] ? $("chPeriodo").selectedOptions[0].text.toLowerCase() : "";

    // Agora (tempo real)
    const porSituacao = ["novo", "andamento", "aguard_solicitante", "aguard_responsavel"].map((s) => {
      const cs = agora.filter((c) => c.status === s);
      return [STATUS[s], cs.length, cs.filter(atrasado).length];
    });
    const resp = new Map();
    agora.forEach((c) => {
      const k = c.responsavel ? c.responsavel.nome : "Na fila (sem responsável)";
      if (!resp.has(k)) resp.set(k, []);
      resp.get(k).push(c);
    });
    const porResp = [...resp.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, cs]) => {
      const antigo = cs.map((c) => tsData(c.criadoEm)).filter(Boolean).sort((a, b) => a - b)[0];
      return [k, cs.length, cs.filter(atrasado).length, antigo ? dataCurta(antigo) : "—"];
    });
    box.appendChild(cartao("Agora", "Atualiza sozinho enquanto a tela está aberta.", [
      el("div", { class: "kpis" }, [
        kpi("EM ABERTO", agora.length),
        kpi("ATRASADOS", agora.filter(atrasado).length, "prazo vencido"),
        kpi("NA FILA", agora.filter((c) => !c.responsavel).length, "ninguém assumiu"),
        kpi("COM O SOLICITANTE", agora.filter((c) => c.status === "aguard_solicitante").length, "aguardando resposta")
      ]),
      el("div", { class: "rel-2" }, [
        tabela(["Situação", "Chamados", "Atrasados"], porSituacao),
        tabela(["Responsável", "Em aberto", "Atrasados", "Mais antigo"], porResp, "Nenhum chamado em aberto.")
      ])
    ]));

    // Período
    box.appendChild(cartao("No período", "Chamados abertos " + nomePer + (dep ? ", só do departamento escolhido" : "") + ". Tempo médio = da abertura até resolver, em horas corridas.", [
      el("div", { class: "kpis" }, [
        kpi("ABERTOS", r.total, "no período"),
        kpi("RESOLVIDOS", r.resolvidos, "dos abertos no período"),
        kpi("NO PRAZO", r.noPrazo, "resolvidos dentro do prazo"),
        kpi("TEMPO MÉDIO", r.tempo, "até resolver"),
        kpi("AVALIAÇÃO", r.nota, "nota média (1 a 5)")
      ])
    ]));
    box.appendChild(cartao("Por departamento", "", [tabela(CAB_GRUPO("Departamento"), porGrupo(per, (c) => c.departamentoNome))]));
    box.appendChild(cartao("Por unidade", "", [tabela(CAB_GRUPO("Unidade"), porGrupo(per, (c) => c.unidadeNome || "Sem unidade"))]));
    box.appendChild(cartao("Por assunto", "Os 20 mais frequentes.", [tabela(CAB_GRUPO("Assunto"), porGrupo(per, (c) => [c.categoria, c.assunto].filter(Boolean).join(" › "), 20))]));
    box.appendChild(cartao("Por responsável", "Quem atendeu os chamados do período.", [tabela(CAB_GRUPO("Responsável"), porGrupo(per, (c) => (c.responsavel ? c.responsavel.nome : "Sem responsável")))]));

    const comentarios = per.filter((c) => c.avaliacao >= 1).sort((a, b) => (tsData(b.avaliadoEm) || 0) - (tsData(a.avaliadoEm) || 0)).slice(0, 10);
    if (comentarios.length) {
      box.appendChild(cartao("Últimas avaliações", "", [tabela(["Chamado", "Nota", "Comentário"],
        comentarios.map((c) => ["#" + c.numero + " " + c.titulo, "★".repeat(c.avaliacao) + "☆".repeat(5 - c.avaliacao), c.avaliacaoComentario || "—"]))]));
    }
  }

  function exportarRelatorio() {
    const per = doPeriodo().sort((a, b) => (a.numero || 0) - (b.numero || 0));
    const linhas = [["Número", "Título", "Situação", "Prioridade", "Departamento", "Categoria", "Assunto", "Unidade", "Solicitante", "Responsável",
      "Aberto em", "Prazo", "Resolvido em", "Concluído em", "No prazo", "Horas até resolver", "Avaliação", "Comentário"]];
    per.forEach((c) => {
      const np = noPrazo(c), h = horasResolucao(c);
      linhas.push([c.numero, c.titulo, STATUS[c.status] || c.status, (PRIORIDADES[c.prioridade] || {}).nome || c.prioridade || "",
        c.departamentoNome, c.categoria, c.assunto, c.unidadeNome, c.solicitante ? c.solicitante.nome : "", c.responsavel ? c.responsavel.nome : "",
        dataCurta(c.criadoEm), c.prazoEm ? dataCurta(c.prazoEm) : "", c.resolvidoEm ? dataCurta(c.resolvidoEm) : "", c.concluidoEm ? dataCurta(c.concluidoEm) : "",
        np === null ? "" : np ? "Sim" : "Não", h === null ? "" : h.toFixed(1).replace(".", ","), c.avaliacao || "", c.avaliacaoComentario || ""]);
    });
    baixarCsv("chamados-" + st.empresaId + "-" + new Date().toISOString().slice(0, 10) + ".csv", linhas);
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

  function unidadesParaAbrir() {
    const base = ehGestor() && st.unidadesEmp.length ? st.unidadesEmp : estado.unidades;
    return base.filter((u) => u.situacao !== "desligada");
  }
  function alternarMassa() {
    const on = $("ncMassa").checked;
    $("ncMassaArea").hidden = !on;
    $("ncUnidadeBox").hidden = on || !unidadesParaAbrir().length;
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
    const unis = unidadesParaAbrir();
    selU.appendChild(el("option", { value: "", text: unis.length ? "Escolha a unidade" : "—" }));
    unis.forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome })));
    if (unis.length === 1) selU.value = unis[0].id;
    $("ncUnidadeBox").hidden = !unis.length;
    // Abertura em massa: só gestor, com mais de uma unidade
    const massa = ehGestor() && unis.length > 1;
    $("ncMassaBox").hidden = !massa;
    $("ncMassa").checked = false;
    $("ncMassaArea").hidden = true;
    const lista = $("ncMassaLista");
    lista.textContent = "";
    if (massa) unis.forEach((u) => lista.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: u.id }), " " + u.nome])));
    ["ncTitulo", "ncDescricao", "ncData"].forEach((id) => { $(id).value = ""; });
    $("ncAnexos").value = ""; limparFotos("nc");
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
    const emMassa = !$("ncMassaBox").hidden && $("ncMassa").checked;
    const alvos = emMassa ? [...$("ncMassaLista").querySelectorAll("input:checked")].map((i) => i.value) : [unidadeId];
    const arquivos = [...$("ncAnexos").files, ...st.fotos.nc];
    if (!dep) return setMsg(msg, "Escolha o departamento.", true);
    if (!ass) return setMsg(msg, "Escolha o assunto.", true);
    if (!titulo) return setMsg(msg, "Escreva um título.", true);
    if (emMassa && alvos.length < 2) return setMsg(msg, "Marque pelo menos duas unidades (ou desmarque a abertura em massa).", true);
    if (!emMassa && !$("ncUnidadeBox").hidden && !unidadeId) return setMsg(msg, "Escolha a unidade.", true);
    if (emMassa && arquivos.length) return setMsg(msg, "Na abertura em massa não dá para anexar arquivos. Anexe depois, em cada chamado.", true);
    if (arquivos.some((a) => a.size > MAX_ANEXO && !/^image\//.test(a.type || ""))) return setMsg(msg, "Cada anexo pode ter até 10 MB.", true);
    let prazoEm = null;
    if (ass.prioridade === "planejada") {
      const d = $("ncData").value;
      if (!d) return setMsg(msg, "Escolha a data planejada.", true);
      prazoEm = Timestamp.fromDate(new Date(d + "T" + (st.horario.fim || "18:00") + ":00-03:00"));
    } else {
      const h = Number(ass.prazoHoras) || (PRIORIDADES[ass.prioridade] || {}).prazo || 24;
      prazoEm = Timestamp.fromDate(somarHorasUteis(new Date(), h, st.horario));
    }
    $("btnAbrirChamado").disabled = true;
    setMsg(msg, "Abrindo...");
    const numeros = [];
    try {
      const participantes = [...new Set([estado.email, ...(dep.integrantes || [])])];
      const eu = { email: estado.email, nome: euNome() };
      for (const uid of alvos) {
        const unidade = unidadesParaAbrir().find((u) => u.id === uid);
        if (emMassa) setMsg(msg, "Abrindo " + (numeros.length + 1) + " de " + alvos.length + "...");
        const numero = await proximoNumero();
        const ref = await addDoc(collection(db, "empresas", st.empresaId, "chamados"), {
          numero, titulo, descricao, status: "novo", prioridade: ass.prioridade, prazoEm,
          departamentoId: dep.id, departamentoNome: dep.nome, categoria: cat.nome, assunto: ass.nome,
          unidadeId: uid || "", unidadeNome: unidade ? unidade.nome : "",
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
        numeros.push(numero);
        avisar("novo", ref.id);
      }
      $("dlgNovoChamado").close();
      setMsg($("chMsg"), numeros.length > 1 ? numeros.length + " chamados abertos (#" + numeros[0] + " a #" + numeros[numeros.length - 1] + ")." : "Chamado #" + numeros[0] + " aberto.");
      st.visao = "meus";
      render();
    } catch (err) {
      setMsg(msg, (numeros.length ? numeros.length + " chamado(s) aberto(s), mas parou: " : "Não foi possível abrir o chamado: ") + (err.code || err.message), true);
    } finally {
      $("btnAbrirChamado").disabled = false;
    }
  }

  /* ---------- detalhe e conversa ---------- */
  function abrirDetalhe(id) {
    const c = st.chamados.find((x) => x.id === id);
    if (!c) return;
    if (st.previasDe !== id) { limparPrevias(); st.previasDe = id; }
    st.aberto = c;
    st.mensagens = [];
    if (st.unsubMsg) st.unsubMsg();
    st.unsubMsg = onSnapshot(query(collection(db, "empresas", st.empresaId, "chamados", id, "mensagens"), orderBy("quando", "asc")), (snap) => {
      st.mensagens = snap.docs.map((d) => d.data({ serverTimestamps: "estimate" }));
      renderConversa();
    }, (err) => setMsg($("crMsg"), "Não foi possível carregar a conversa: " + (err.code || err.message), true));
    $("crTexto").value = ""; $("crAnexos").value = ""; limparFotos("cr"); setMsg($("crMsg"), "");
    $("cdAvaliacao").dataset.chamado = ""; $("crModelo").dataset.dep = "";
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
    if (c.avaliacao) linha("Avaliação", "★".repeat(c.avaliacao) + "☆".repeat(5 - c.avaliacao));
    renderAcoes();
    renderAvaliacao();
    const fechado = c.status === "concluido";
    $("formResposta").hidden = fechado;
    // Respostas prontas do departamento (para quem atende)
    const dep = depDe(c.departamentoId);
    const modelos = (dep && dep.modelos) || [];
    const sel = $("crModelo");
    sel.hidden = !(souAtendente(c) && modelos.length && !fechado);
    if (!sel.hidden && sel.dataset.dep !== c.departamentoId) {
      sel.dataset.dep = c.departamentoId;
      sel.textContent = "";
      sel.appendChild(el("option", { value: "", text: "Resposta pronta..." }));
      modelos.forEach((m) => sel.appendChild(el("option", { value: m.id, text: m.titulo })));
    }
  }

  function usarModelo() {
    const sel = $("crModelo"), c = st.aberto;
    const dep = c && depDe(c.departamentoId);
    const m = dep && (dep.modelos || []).find((x) => x.id === sel.value);
    sel.value = "";
    if (!m) return;
    const nome = String((c.solicitante && c.solicitante.nome) || "").split(" ")[0];
    const txt = String(m.texto || "").replace(/\{nome\}/g, nome).replace(/\{numero\}/g, String(c.numero));
    const ta = $("crTexto");
    ta.value = ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n\n" + txt : txt;
    ta.focus();
  }

  /** Avaliação do atendimento: o solicitante dá nota de 1 a 5 depois de concluir. */
  function renderAvaliacao() {
    const c = st.aberto, box = $("cdAvaliacao");
    const souSolic = c.solicitante && c.solicitante.email === estado.email;
    const pode = souSolic && c.status === "concluido" && !c.avaliacao;
    box.hidden = !pode;
    if (!pode) { box.dataset.chamado = ""; return; }
    if (box.dataset.chamado === c.id) return; // já está na tela; não apaga o que a pessoa digitou
    box.dataset.chamado = c.id;
    box.textContent = "";
    st.nota = 0;
    const estrelas = el("div", { class: "estrelas", role: "group", "aria-label": "Nota de 1 a 5" });
    for (let i = 1; i <= 5; i++) {
      const b = el("button", { type: "button", "aria-label": i + (i > 1 ? " estrelas" : " estrela"), text: "★" });
      b.addEventListener("click", () => {
        st.nota = i;
        [...estrelas.children].forEach((x, j) => { x.classList.toggle("on", j < i); x.setAttribute("aria-pressed", j < i ? "true" : "false"); });
      });
      estrelas.appendChild(b);
    }
    const com = el("textarea", { rows: "2", maxlength: "1000", placeholder: "Comentário (opcional)", "aria-label": "Comentário da avaliação" });
    const msg = el("p", { class: "msg", role: "status", "aria-live": "polite" });
    const enviar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Enviar avaliação" });
    enviar.addEventListener("click", async () => {
      if (!st.nota) return setMsg(msg, "Escolha uma nota de 1 a 5.", true);
      enviar.disabled = true;
      setMsg(msg, "Enviando...");
      try {
        await updateDoc(doc(db, "empresas", st.empresaId, "chamados", c.id), {
          avaliacao: st.nota, avaliacaoComentario: com.value.trim(), avaliadoEm: serverTimestamp()
        });
      } catch (err) {
        setMsg(msg, "Não foi possível enviar: " + (err.code || err.message), true);
        enviar.disabled = false;
      }
    });
    [el("b", { text: "Como foi o atendimento?" }), el("span", { class: "muted small", text: "Sua nota ajuda a equipe a melhorar. Leva 5 segundos." }),
      estrelas, com, el("div", { class: "row-btns" }, [enviar]), msg].forEach((x) => box.appendChild(x));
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
    // APIS: quem atende e tem o inventário liberado transforma o chamado em ordem de serviço.
    if (ctx.podeAbrirOs && ctx.podeAbrirOs() && (souAtendente(c) || ehGestor())) {
      const os = el("a", { href: "#ordens?chamado=" + c.id + "&e=" + st.empresaId, class: "pill-btn btn-ghost", text: "Abrir OS" });
      os.addEventListener("click", () => $("dlgChamado").close());
      box.appendChild(os);
    }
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
    avisar("status", c.id);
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
    avisar("status", c.id);
  }

  async function transferir(c, dep) {
    if (!dep) return;
    const participantes = [...new Set([c.solicitante.email, estado.email, ...(dep.integrantes || [])])];
    await registrarEvento(c, euNome() + " transferiu de " + c.departamentoNome + " para " + dep.nome + ".", {
      departamentoId: dep.id, departamentoNome: dep.nome, responsavel: null, status: "novo", participantes
    });
    avisar("transferido", c.id);
  }

  function botaoAnexo(chamadoId, a) {
    const bt = el("button", { type: "button", text: "📎 " + a.nome + " (" + Math.max(1, Math.round((a.tamanho || 0) / 1024)) + " KB)" });
    bt.addEventListener("click", () => baixarAnexo(chamadoId, a, bt));
    return bt;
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
        const chamadoId = st.aberto.id;
        m.anexos.forEach((a) => {
          if (ehImagem(a) && (a.tamanho || 0) <= PREVIA_MAX) {
            const fig = el("button", { type: "button", class: "anx-prev", "aria-label": "Ver imagem " + a.nome, title: a.nome }, [el("span", { class: "muted small", text: "Carregando imagem..." })]);
            previa(chamadoId, a).then((url) => {
              const img = el("img", { src: url, alt: a.nome, loading: "lazy" });
              img.addEventListener("error", () => { fig.replaceWith(botaoAnexo(chamadoId, a)); });
              fig.textContent = "";
              fig.appendChild(img);
              fig.addEventListener("click", () => verImagem(url, a, chamadoId));
            }).catch(() => fig.replaceWith(botaoAnexo(chamadoId, a)));
            ax.appendChild(fig);
          } else {
            ax.appendChild(botaoAnexo(chamadoId, a));
          }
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
    const arquivos = [...$("crAnexos").files, ...st.fotos.cr];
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
      avisar("mensagem", c.id);
      $("crTexto").value = ""; $("crAnexos").value = ""; limparFotos("cr");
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
    $("crModelo").addEventListener("change", usarModelo);
    $("ncFoto").addEventListener("change", () => adicionarFoto("nc", $("ncFoto")));
    $("crFoto").addEventListener("change", () => adicionarFoto("cr", $("crFoto")));
    $("ncMassa").addEventListener("change", alternarMassa);
    $("ncMassaTodas").addEventListener("click", () => $("ncMassaLista").querySelectorAll("input").forEach((i) => { i.checked = true; }));
    $("ncMassaNenhuma").addEventListener("click", () => $("ncMassaLista").querySelectorAll("input").forEach((i) => { i.checked = false; }));
    $("chPeriodo").addEventListener("change", render);
    $("btnRelCsv").addEventListener("click", exportarRelatorio);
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

  function blocoModelo(m) {
    const titulo = el("input", { type: "text", maxlength: "60", placeholder: "Título (ex.: Pedir print do erro)", value: m.titulo || "", "aria-label": "Título da resposta pronta" });
    const texto = el("textarea", { rows: "3", maxlength: "2000", placeholder: "Olá {nome}, para seguir com o chamado #{numero}, pode enviar...", "aria-label": "Texto da resposta pronta" });
    texto.value = m.texto || "";
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover" });
    const bloco = el("div", { class: "dp-cat dp-modelo", "data-id": m.id || novoId() }, [el("div", { class: "dp-cat-head" }, [titulo, rm]), texto]);
    rm.addEventListener("click", () => bloco.remove());
    return bloco;
  }
  function lerModelos() {
    const out = [];
    document.querySelectorAll("#dpModelos .dp-modelo").forEach((b) => {
      const titulo = b.querySelector("input").value.trim(), texto = b.querySelector("textarea").value.trim();
      if (titulo && texto) out.push({ id: b.getAttribute("data-id"), titulo, texto });
    });
    return out;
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
    const mods = $("dpModelos"); mods.textContent = "";
    ((d && d.modelos) || []).forEach((m) => mods.appendChild(blocoModelo(m)));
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
    const modelos = lerModelos();
    const dados = { nome, abertoPor: $("dpAberto").value, ativo: $("dpAtivo").checked, integrantes, categorias, modelos, atualizadoEm: serverTimestamp() };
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
    $("btnAddModelo").addEventListener("click", () => $("dpModelos").appendChild(blocoModelo({})));
    $("formDep").addEventListener("submit", salvarDep);
    $("formHorario").addEventListener("submit", salvarHorario);
  }

  return { entrar, sair, abrirNovo, renderConfig };
}
