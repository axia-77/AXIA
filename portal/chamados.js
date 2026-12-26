// Área do cliente Axia / APIS: módulo de Chamados (Etapas 2, 3 e 4; departamentalizado na Etapa P1).
//
// Firestore (por empresa):
//   empresas/{e}/chamadosConfig/geral -> { horario: { dias: [1..5], inicio: "08:00", fim: "18:00" }, feriados: ["AAAA-MM-DD"],
//                                          etiquetas: [{ id, nome, cor }], solicitanteReabre, unidadeVeEtiquetas }
//   empresas/{e}/departamentos/{id}   -> { nome, tipo: "atendimento" | "apoio", modo: "fila" | "designado",
//                                          abertoPor: "todos" | "unidades" | "matriz", ativo, integrantes: [emails],
//                                          membros: [{ email, recebe, veTodos, interage }],
//                                          categorias: [{ id, nome, assuntos: [{ id, nome, descricao, prioridade, prazoHoras,
//                                                        responsaveis: [emails], campos: [{ id, nome, tipo, obrigatorio, noTitulo, opcoes }] }] }],
//                                          modelos: [{ id, titulo, texto }] }  (respostas prontas)
//   Integrante sem "membros" (departamento de antes da P1) recebe, vê todos e interage em todos.
//   Chamado (P1): campos [{ nome, valor }], apoios [{ depId, depNome, email, nome }], apoioEmails, seguidores, etiquetas [ids],
//                 tempoStatus { status: ms }, statusDesde.
//   empresas/{e}/contadores/chamados  -> { valor }  (número sequencial)
//   empresas/{e}/chamados/{id}        -> { numero, titulo, descricao, status, prioridade, prazoEm, departamentoId,
//                                          departamentoNome, categoria, assunto, unidadeId, unidadeNome, solicitante,
//                                          responsavel, participantes: [emails], criadoEm, atualizadoEm, ...,
//                                          avaliacao (1-5), avaliacaoComentario, avaliadoEm, alertas (gravado pelo robô) }
//     /mensagens/{id}                 -> { autor: { email, nome }, tipo: "mensagem" | "evento", texto, anexos, quando }
// Anexos: arquivos privados no Google Drive, enviados e baixados pelo robô Axia Monitor (só participantes).
// Avisos por e-mail: o portal avisa o robô do evento (novo, transferido, status, mensagem) e o robô decide quem recebe.

import { criarAvaliacoes } from "./avaliacoes.js?v=20261226e";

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
// Etapa P1: formulário por assunto (tipos de campo), avaliação em 5 níveis e cores de etiqueta.
export const TIPOS_CAMPO = {
  texto: "Texto curto", textoLongo: "Texto longo", inteiro: "Número inteiro", decimal: "Número decimal", monetario: "Valor (R$)",
  simnao: "Sim ou não", lista: "Lista de opções", opcao: "Escolha única (botões)", data: "Data", hora: "Hora", dataHora: "Data e hora",
  unidade: "Unidade", informativo: "Texto informativo (só leitura)"
};
export const AVALIACOES = ["Péssimo", "Ruim", "Regular", "Bom", "Ótimo"];
const CORES_ETQ = ["#e5484d", "#f76b15", "#e2a400", "#30a46c", "#0090ff", "#8e4ec6", "#6f6e77"];
const MODOS_DEP = { fila: "Fila de solicitações", designado: "Responsável designado" };
const TIPOS_DEP = { atendimento: "Atendimento", apoio: "Apoio" };
const OFFSET_BR = -3 * 3600000; // Brasília, sem horário de verão

/* ============================================================
 * Prazo em horas de atendimento
 * ============================================================ */
function minutos(hhmm) { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); }

/** Soma horas de atendimento a partir de "inicio" (Date), respeitando dias e horário. Devolve Date. */
export function somarHorasUteis(inicio, horas, horario, feriados) {
  const hr = horario && horario.dias && horario.dias.length ? horario : HORARIO_PADRAO;
  const fer = new Set(feriados || []);
  const ehFeriado = (t) => fer.size > 0 && fer.has(t.toISOString().slice(0, 10));
  const ini = minutos(hr.inicio), fim = minutos(hr.fim);
  if (fim <= ini) return new Date(inicio.getTime() + horas * 3600000);
  let resta = Math.round(horas * 60);
  // trabalha em "hora local de Brasília" representada em UTC
  let t = new Date(inicio.getTime() + OFFSET_BR);
  for (let guarda = 0; guarda < 2000 && resta > 0; guarda++) {
    const dia = t.getUTCDay();
    const agora = t.getUTCHours() * 60 + t.getUTCMinutes();
    if (!hr.dias.includes(dia) || agora >= fim || ehFeriado(t)) {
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
    empresaId: "", empresas: [], deps: [], horario: HORARIO_PADRAO, geral: {}, chamados: [], visao: "recebidos", modo: "lista",
    unsub: null, unsubMsg: null, aberto: null, mensagens: [], iniciado: false,
    unidadesEmp: [], abrirAoCarregar: "", nota: 0, previas: new Map(),
    fotos: { nc: [], cr: [] }
  };

  const ehGestor = () => estado.admin || estado.master;
  const google = criarAvaliacoes(ctx);
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  const atrasado = (c) => ABERTOS.includes(c.status) && c.prazoEm && tsData(c.prazoEm) < new Date();
  const meuTipo = () => {
    if (ehGestor()) return "gestor";
    const tipos = new Set(estado.unidades.map((u) => u.tipo));
    if (tipos.size && !tipos.has("matriz")) return "unidade";
    return "matriz";
  };
  /** Opções do integrante no departamento. Departamento de antes da P1 (sem "membros"): recebe, vê todos e interage. */
  function flagsDe(dep, email) {
    if (!dep || !(dep.integrantes || []).includes(email)) return null;
    const m = (dep.membros || []).find((x) => x.email === email);
    return m || { email, recebe: true, veTodos: true, interage: true };
  }
  const quemRecebe = (dep) => (dep ? (dep.integrantes || []).filter((e) => { const f = flagsDe(dep, e); return f && f.recebe; }) : []);
  const quemVeTodos = (dep) => (dep ? (dep.integrantes || []).filter((e) => { const f = flagsDe(dep, e); return f && f.veTodos; }) : []);
  /**
   * Quem enxerga o chamado: solicitante, responsável, apoio, quem acompanha, quem "vê todos" no departamento
   * e, enquanto ninguém assumiu, quem "recebe chamados" no departamento (a fila).
   */
  function participantesDe(c, dep) {
    const s = new Set();
    if (c.solicitante && c.solicitante.email) s.add(c.solicitante.email);
    if (c.responsavel && c.responsavel.email) s.add(c.responsavel.email);
    (c.apoioEmails || []).forEach((e) => s.add(e));
    (c.seguidores || []).forEach((e) => s.add(e));
    quemVeTodos(dep).forEach((e) => s.add(e));
    if (!c.responsavel) quemRecebe(dep).forEach((e) => s.add(e));
    return [...s].filter(Boolean);
  }
  const souIntegrante = (dep) => !!flagsDe(dep, estado.email);
  const depDe = (id) => st.deps.find((d) => d.id === id);
  const souResp = (c) => !!(c.responsavel && c.responsavel.email === estado.email);
  const souApoio = (c) => (c.apoioEmails || []).includes(estado.email);
  /** Atende: assume, muda a situação, transfere (gestor, responsável ou integrante que recebe/interage). */
  const souAtendente = (c) => {
    if (ehGestor() || souResp(c)) return true;
    const f = flagsDe(depDe(c.departamentoId), estado.email);
    return !!f && (f.recebe || f.interage);
  };
  /** Pode escrever na conversa. Integrante sem "interage em todos" só fala nos chamados que estão com ele. */
  const podeInteragir = (c) => {
    if (ehGestor() || souResp(c) || souApoio(c)) return true;
    if (c.solicitante && c.solicitante.email === estado.email) return true;
    if ((c.seguidores || []).includes(estado.email)) return true;
    const f = flagsDe(depDe(c.departamentoId), estado.email);
    return !!f && (f.interage || (!c.responsavel && f.recebe));
  };
  const etiquetasCfg = () => st.geral.etiquetas || [];
  const veEtiquetas = (c) => st.geral.unidadeVeEtiquetas !== false || souAtendente(c) || souApoio(c);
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
    st.geral = geral && geral.exists() ? geral.data() : {};
    st.horario = st.geral.horario || HORARIO_PADRAO;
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
    if (!ehGestor() && (st.visao === "todos" || st.visao === "relatorios")) st.visao = "recebidos";
    if (["recebidos", "fila"].includes(st.visao) && !st.deps.some(souIntegrante) && !ehGestor()) st.visao = "meus";
    // Etiquetas no filtro
    const selT = $("chEtiqueta"), atT = selT.value;
    selT.textContent = "";
    selT.appendChild(el("option", { value: "", text: "Todas as etiquetas" }));
    etiquetasCfg().forEach((t) => selT.appendChild(el("option", { value: t.id, text: t.nome })));
    selT.value = etiquetasCfg().some((t) => t.id === atT) ? atT : "";
    selT.hidden = !etiquetasCfg().length;
    google.preparar(st.empresaId);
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
  const naFila = (c) => { const f = flagsDe(depDe(c.departamentoId), estado.email); return !!f && f.recebe && !c.responsavel && ABERTOS.includes(c.status); };
  function daVisao(c, visao) {
    const v = visao || st.visao;
    if (v === "recebidos") return souIntegrante(depDe(c.departamentoId)) || souResp(c);
    if (v === "fila") return naFila(c);
    if (v === "comigo") return souResp(c);
    if (v === "meus") return c.solicitante && c.solicitante.email === estado.email;
    if (v === "apoio") return souApoio(c);
    if (v === "acompanhando") return (c.seguidores || []).includes(estado.email);
    return true;
  }
  function filtrar(lista, ignorarSituacao) {
    const sit = $("chSituacao").value, dep = $("chDepartamento").value, busca = $("chBusca").value.trim().toLowerCase();
    const etq = $("chEtiqueta").value;
    return lista.filter((c) => {
      if (dep && c.departamentoId !== dep) return false;
      if (etq && !(c.etiquetas || []).includes(etq)) return false;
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
    if (veEtiquetas(c)) (c.etiquetas || []).forEach((id) => {
      const t = etiquetasCfg().find((x) => x.id === id);
      if (t) out.push(el("span", { class: "etq", style: "--etq:" + (t.cor || "#6f6e77"), text: t.nome }));
    });
    if ((c.apoios || []).length) out.push(el("span", { class: "tag tag-muted", text: "Com apoio" }));
    return out;
  }
  function textoPrazo(c) {
    if (!c.prazoEm) return "Sem prazo";
    return (atrasado(c) ? "Venceu " : "Prazo ") + dataCurta(c.prazoEm);
  }

  function render() {
    const VISOES = ["recebidos", "fila", "comigo", "meus", "apoio", "acompanhando", "todos"];
    const cont = Object.fromEntries(VISOES.map((v) => [v, 0]));
    st.chamados.forEach((c) => {
      if (!ABERTOS.includes(c.status)) return;
      VISOES.forEach((v) => { if (daVisao(c, v)) cont[v]++; });
    });
    VISOES.forEach((v) => { const b = document.querySelector('[data-visao="' + v + '"] .cnt'); if (b) b.textContent = cont[v] || ""; });
    // Apoio e Acompanhando só aparecem para quem tem algum chamado nelas (e não foram ocultados pelo perfil).
    ["apoio", "acompanhando"].forEach((v) => {
      const b = document.querySelector('[data-visao="' + v + '"]');
      if (b && !b.dataset.oculto) b.hidden = !st.chamados.some((c) => daVisao(c, v)) && st.visao !== v;
    });
    // Recebidos e Fila são de quem atende (integrante de algum departamento) e da gestão.
    const atende = ehGestor() || st.deps.some(souIntegrante);
    ["recebidos", "fila"].forEach((v) => {
      const b = document.querySelector('[data-visao="' + v + '"]');
      if (b && !b.dataset.oculto) b.hidden = !atende;
    });
    document.querySelectorAll("[data-visao]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-visao") === st.visao));
    document.querySelectorAll("[data-modo]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-modo") === st.modo));

    const rel = st.visao === "relatorios";
    $("chRelatorio").hidden = !rel;
    ["chBusca", "chSituacao", "chModos"].forEach((id) => { $(id).hidden = rel; });
    ["chPeriodo", "btnRelCsv"].forEach((id) => { $(id).hidden = !rel; });
    if (rel) {
      $("chLista").hidden = true; $("chKanban").hidden = true; $("chTabela").hidden = true;
      renderRelatorio();
      return;
    }
    const daQui = st.chamados.filter(daVisao);
    $("chLista").hidden = st.modo !== "lista";
    $("chKanban").hidden = st.modo !== "kanban";
    $("chTabela").hidden = st.modo !== "tabela";
    $("chSituacao").disabled = st.modo === "kanban";

    if (st.modo === "tabela") {
      renderTabela(filtrar(daQui));
    } else if (st.modo === "lista") {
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

  /** Visão em tabela (Etapa P1): uma linha por chamado, com as colunas principais. */
  function renderTabela(lista) {
    const box = $("chTabela");
    box.textContent = "";
    const cab = ["Nº", "Título", "Situação", "Prioridade", "Departamento", "Assunto", "Unidade", "Solicitante", "Responsável", "Prazo", "Atualizado"];
    const tb = el("tbody");
    lista.forEach((c) => {
      const tr = el("tr", { class: "ch-tr", tabindex: "0" }, [
        el("td", { class: "mono", text: "#" + c.numero }),
        el("td", {}, [el("b", { text: c.titulo })]),
        el("td", {}, [el("span", { class: "st st-" + c.status, text: STATUS[c.status] || c.status })]),
        el("td", { text: (PRIORIDADES[c.prioridade] || {}).nome || "—" }),
        el("td", { text: c.departamentoNome || "—" }),
        el("td", { text: c.assunto || "—" }),
        el("td", { text: c.unidadeNome || "—" }),
        el("td", { text: c.solicitante ? c.solicitante.nome : "—" }),
        el("td", { text: c.responsavel ? c.responsavel.nome : "Na fila" }),
        el("td", { class: atrasado(c) ? "atraso-txt" : "", text: c.prazoEm ? dataCurta(c.prazoEm) : "—" }),
        el("td", { text: dataCurta(c.atualizadoEm) })
      ]);
      tr.addEventListener("click", () => abrirDetalhe(c.id));
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter") abrirDetalhe(c.id); });
      tb.appendChild(tr);
    });
    if (!lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: String(cab.length), class: "muted", text: "Nenhum chamado aqui." })]));
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table ch-tabela" }, [el("thead", {}, [el("tr", {}, cab.map((h) => el("th", { text: h })))]), tb])]));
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
    return st.deps.filter((d) => d.ativo !== false && d.tipo !== "apoio" && (tipo === "gestor" || d.abertoPor === "todos" || !d.abertoPor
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
    const { dep, ass } = assuntoSelecionado();
    $("ncDataBox").hidden = !(ass && ass.prioridade === "planejada");
    montarCampos(ass);
    if (!ass) { $("ncInfo").textContent = ""; return; }
    const p = PRIORIDADES[ass.prioridade] || {};
    const quem = dep && dep.modo === "designado" && (ass.responsaveis || []).length ? " · vai direto para o responsável do assunto" : "";
    $("ncInfo").textContent = (ass.descricao ? ass.descricao + " · " : "") + "Prioridade " + (p.nome || ass.prioridade)
      + (ass.prioridade === "planejada" ? ": escolha a data." : " · prazo de " + (ass.prazoHoras || p.prazo) + " h de atendimento.") + quem;
  }

  /* ---------- formulário do assunto (Etapa P1) ---------- */
  function montarCampos(ass) {
    const box = $("ncCampos");
    box.textContent = "";
    const campos = (ass && ass.campos) || [];
    box.hidden = !campos.length;
    const noTitulo = campos.some((f) => f.noTitulo);
    $("ncTitulo").placeholder = noTitulo ? "Opcional: o título é montado com as respostas marcadas" : "Resumo do problema em uma linha";
    campos.forEach((f) => {
      const id = "ncf_" + f.id;
      const rot = f.nome + (f.obrigatorio ? " *" : "");
      let entrada;
      if (f.tipo === "informativo") { box.appendChild(el("p", { class: "nc-info f-span", text: f.nome })); return; }
      if (f.tipo === "textoLongo") entrada = el("textarea", { id, rows: "3", maxlength: "3000" });
      else if (f.tipo === "simnao") {
        entrada = el("select", { id }, [el("option", { value: "", text: "Escolha" }), el("option", { value: "Sim", text: "Sim" }), el("option", { value: "Não", text: "Não" })]);
      } else if (f.tipo === "lista" || f.tipo === "unidade") {
        const ops = f.tipo === "unidade" ? unidadesParaAbrir().map((u) => u.nome) : (f.opcoes || []);
        entrada = el("select", { id }, [el("option", { value: "", text: "Escolha" })].concat(ops.map((o) => el("option", { value: o, text: o }))));
      } else if (f.tipo === "opcao") {
        entrada = el("div", { class: "nc-opcoes", id, role: "radiogroup", "aria-label": f.nome },
          (f.opcoes || []).map((o) => el("label", { class: "f-check" }, [el("input", { type: "radio", name: id, value: o }), " " + o])));
      } else {
        const tipos = { inteiro: "number", decimal: "number", monetario: "number", data: "date", hora: "time", dataHora: "datetime-local" };
        entrada = el("input", { id, type: tipos[f.tipo] || "text", maxlength: "300" });
        if (f.tipo === "inteiro") entrada.step = "1";
        if (f.tipo === "decimal") entrada.step = "any";
        if (f.tipo === "monetario") { entrada.step = "0.01"; entrada.min = "0"; entrada.placeholder = "0,00"; }
      }
      const larga = ["textoLongo", "opcao"].includes(f.tipo);
      box.appendChild(f.tipo === "opcao"
        ? el("div", { class: "f-field" + (larga ? " f-span" : "") }, [el("span", { text: rot }), entrada])
        : el("label", { class: "f-field" + (larga ? " f-span" : "") }, [el("span", { text: rot }), entrada]));
    });
  }
  /** Lê as respostas. Devolve { campos: [{ nome, valor }], erro, titulo } */
  function lerCampos(ass) {
    const out = [], partes = [];
    for (const f of (ass && ass.campos) || []) {
      if (f.tipo === "informativo") continue;
      const id = "ncf_" + f.id;
      let v = "";
      if (f.tipo === "opcao") { const r = document.querySelector('input[name="' + id + '"]:checked'); v = r ? r.value : ""; }
      else { const e = $(id); v = e ? String(e.value || "").trim() : ""; }
      if (f.obrigatorio && !v) return { erro: "Preencha \"" + f.nome + "\"." };
      if (v && f.tipo === "monetario") v = "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (v && f.tipo === "data") v = v.split("-").reverse().join("/");
      if (v && f.tipo === "dataHora") { const [d, h] = v.split("T"); v = d.split("-").reverse().join("/") + " " + h; }
      if (v) out.push({ nome: f.nome, valor: v });
      if (v && f.noTitulo) partes.push(v);
    }
    return { campos: out, titulo: partes.join(" - ") };
  }
  /** Responsável designado do assunto (só nos departamentos "responsável designado"). Revezamento pelo número. */
  function designado(dep, ass, numero) {
    if (!dep || dep.modo !== "designado" || !ass) return null;
    const recebem = quemRecebe(dep);
    const cand = (ass.responsaveis || []).filter((e) => recebem.includes(e));
    if (!cand.length) return null;
    const email = cand[numero % cand.length];
    const m = (dep.membros || []).find((x) => x.email === email);
    return { email, nome: (m && m.nome) || email };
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
    const resp = lerCampos(ass);
    if (resp.erro) return setMsg(msg, resp.erro, true);
    const tituloFinal = titulo || (resp.titulo ? ass.nome + " - " + resp.titulo : "");
    if (!tituloFinal) return setMsg(msg, "Escreva um título.", true);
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
      prazoEm = Timestamp.fromDate(somarHorasUteis(new Date(), h, st.horario, st.geral.feriados));
    }
    $("btnAbrirChamado").disabled = true;
    setMsg(msg, "Abrindo...");
    const numeros = [];
    try {
      const eu = { email: estado.email, nome: euNome() };
      for (const uid of alvos) {
        const unidade = unidadesParaAbrir().find((u) => u.id === uid);
        if (emMassa) setMsg(msg, "Abrindo " + (numeros.length + 1) + " de " + alvos.length + "...");
        const numero = await proximoNumero();
        const responsavel = designado(dep, ass, numero);
        const participantes = participantesDe({ solicitante: eu, responsavel }, dep);
        const ref = await addDoc(collection(db, "empresas", st.empresaId, "chamados"), {
          numero, titulo: tituloFinal, descricao, status: "novo", prioridade: ass.prioridade, prazoEm,
          departamentoId: dep.id, departamentoNome: dep.nome, categoria: cat.nome, assunto: ass.nome,
          unidadeId: uid || "", unidadeNome: unidade ? unidade.nome : "",
          solicitante: eu, responsavel, participantes, campos: resp.campos, etiquetas: [], apoios: [], apoioEmails: [], seguidores: [],
          tempoStatus: {}, statusDesde: serverTimestamp(),
          criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), ultimaMensagemEm: serverTimestamp(), ultimaMensagemPor: estado.email,
          qtdMensagens: 1, qtdAnexos: arquivos.length
        });
        let anexos = [];
        if (arquivos.length) {
          try { anexos = await enviarAnexos(ref.id, arquivos, msg); } catch (err) { setMsg(msg, "Chamado aberto, mas um anexo falhou: " + err.message, true); }
        }
        await addDoc(collection(db, "empresas", st.empresaId, "chamados", ref.id, "mensagens"), {
          autor: eu, tipo: "mensagem", texto: descricao || tituloFinal, anexos, quando: serverTimestamp()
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
    if ((c.apoios || []).length) linha("Apoio", c.apoios.map((a) => a.depNome + (a.nome ? " (" + a.nome + ")" : "")).join(", "));
    if (c.avaliacao) linha("Avaliação", AVALIACOES[c.avaliacao - 1] + " " + "★".repeat(c.avaliacao) + "☆".repeat(5 - c.avaliacao) + (c.avaliacaoComentario ? " · " + c.avaliacaoComentario : ""));
    const cps = $("cdCampos"); cps.textContent = "";
    (c.campos || []).forEach((f) => cps.appendChild(el("div", {}, [el("dt", { text: f.nome }), el("dd", { text: f.valor })])));
    cps.hidden = !(c.campos || []).length;
    renderEtiquetas();
    renderHistorico();
    renderAcoes();
    renderAvaliacao();
    google.render(c, st.empresaId, souAtendente(c));
    const fechado = c.status === "concluido";
    $("formResposta").hidden = fechado || !podeInteragir(c);
    $("cdSoLeitura").hidden = fechado || podeInteragir(c);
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

  /* ---------- etiquetas no chamado (Etapa P1) ---------- */
  function renderEtiquetas() {
    const c = st.aberto, box = $("cdEtiquetas");
    box.textContent = "";
    const lista = etiquetasCfg();
    const edita = souAtendente(c) && lista.length;
    box.hidden = !edita;
    if (!edita) return;
    box.appendChild(el("span", { class: "muted small", text: "Etiquetas:" }));
    lista.forEach((t) => {
      const on = (c.etiquetas || []).includes(t.id);
      const b = el("button", { type: "button", class: "etq etq-btn" + (on ? " on" : ""), style: "--etq:" + (t.cor || "#6f6e77"), "aria-pressed": on ? "true" : "false", text: t.nome });
      b.addEventListener("click", async () => {
        b.disabled = true;
        const nova = on ? (c.etiquetas || []).filter((x) => x !== t.id) : [...(c.etiquetas || []), t.id];
        try { await updateDoc(doc(db, "empresas", st.empresaId, "chamados", c.id), { etiquetas: nova, atualizadoEm: serverTimestamp() }); }
        catch (err) { alertaChamado("Não foi possível: " + (err.code || err.message)); b.disabled = false; }
      });
      box.appendChild(b);
    });
  }

  /* ---------- histórico de situação (tempo em cada situação) ---------- */
  function temposDe(c) {
    const t = Object.assign({}, c.tempoStatus || {});
    const desde = tsData(c.statusDesde) || tsData(c.criadoEm);
    if (desde && c.status !== "concluido") t[c.status] = (t[c.status] || 0) + Math.max(0, Date.now() - desde.getTime());
    return t;
  }
  function fmtDur(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return min + " min";
    const h = Math.floor(min / 60), m = min % 60;
    if (h < 24) return h + " h" + (m ? " " + m + " min" : "");
    const d = Math.floor(h / 24);
    return d + " d " + (h % 24) + " h";
  }
  function renderHistorico() {
    const c = st.aberto, box = $("cdHistorico");
    const t = temposDe(c);
    const linhas = Object.keys(STATUS).filter((k) => t[k]);
    box.hidden = !linhas.length;
    const corpo = $("cdHistoricoCorpo");
    corpo.textContent = "";
    const total = linhas.reduce((s2, k) => s2 + t[k], 0);
    linhas.forEach((k) => corpo.appendChild(el("tr", {}, [el("td", { text: STATUS[k] + (k === c.status ? " (agora)" : "") }), el("td", { text: fmtDur(t[k]) })])));
    corpo.appendChild(el("tr", { class: "tot" }, [el("td", { text: "Total" }), el("td", { text: fmtDur(total) })]));
  }

  /* ---------- PDF do chamado (impressão do navegador) ---------- */
  function gerarPdf() {
    const c = st.aberto;
    const esc = (x) => String(x == null ? "" : x).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
    const info = [["Situação", STATUS[c.status]], ["Prioridade", (PRIORIDADES[c.prioridade] || {}).nome], ["Departamento", c.departamentoNome],
      ["Assunto", [c.categoria, c.assunto].filter(Boolean).join(" › ")], ["Unidade", c.unidadeNome], ["Solicitante", c.solicitante && c.solicitante.nome],
      ["Responsável", c.responsavel ? c.responsavel.nome : "Na fila"], ["Aberto em", dataCurta(c.criadoEm)], ["Prazo", c.prazoEm ? dataCurta(c.prazoEm) : "Sem prazo"]]
      .concat((c.campos || []).map((f) => [f.nome, f.valor]));
    const msgs = st.mensagens.map((m) => m.tipo === "evento"
      ? '<p class="ev">' + esc(m.texto) + " · " + esc(dataCurta(m.quando)) + "</p>"
      : '<div class="m"><b>' + esc(m.autor && m.autor.nome) + "</b> <span>" + esc(dataCurta(m.quando)) + "</span><p>" + esc(m.texto) + "</p>"
        + ((m.anexos || []).length ? "<small>Anexos: " + m.anexos.map((a) => esc(a.nome)).join(", ") + "</small>" : "") + "</div>").join("");
    const w = window.open("", "_blank");
    if (!w) return alertaChamado("Libere as janelas (pop-ups) do navegador para gerar o PDF.");
    w.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Chamado #' + c.numero + "</title><style>"
      + "body{font:13px/1.45 Arial,sans-serif;color:#111;margin:28px}h1{font-size:18px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin:12px 0}"
      + "td{border:1px solid #ccc;padding:5px 8px;vertical-align:top}td:first-child{width:30%;background:#f4f4f4;font-weight:bold}"
      + ".m{border-left:3px solid #999;padding:4px 10px;margin:8px 0}.m span{color:#666;font-size:11px}.m p{margin:4px 0;white-space:pre-wrap}.ev{color:#666;font-size:11px;margin:4px 0}"
      + "</style></head><body><h1>Chamado #" + c.numero + " · " + esc(c.titulo) + "</h1><table>"
      + info.map(([k, v]) => "<tr><td>" + esc(k) + "</td><td>" + esc(v || "—") + "</td></tr>").join("") + "</table><h2 style=\"font-size:15px\">Conversa</h2>" + msgs
      + "<script>setTimeout(function(){window.print()},300)<\/script></body></html>");
    w.document.close();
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
    const rotulo = el("span", { class: "aval-rot muted small" });
    for (let i = 1; i <= 5; i++) {
      const b = el("button", { type: "button", "aria-label": AVALIACOES[i - 1], title: AVALIACOES[i - 1], text: "★" });
      b.addEventListener("click", () => {
        st.nota = i;
        rotulo.textContent = AVALIACOES[i - 1];
        [...estrelas.children].forEach((x, j) => { x.classList.toggle("on", j < i); x.setAttribute("aria-pressed", j < i ? "true" : "false"); });
      });
      estrelas.appendChild(b);
    }
    estrelas.appendChild(rotulo);
    const com = el("textarea", { rows: "2", maxlength: "1000", placeholder: "Conte o que achou do atendimento", "aria-label": "Comentário da avaliação" });
    const msg = el("p", { class: "msg", role: "status", "aria-live": "polite" });
    const enviar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Enviar avaliação" });
    enviar.addEventListener("click", async () => {
      if (!st.nota) return setMsg(msg, "Escolha uma nota.", true);
      if (!com.value.trim()) return setMsg(msg, "Escreva um comentário curto sobre o atendimento.", true);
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
    const reabre = st.geral.solicitanteReabre !== false;
    if (souSolic && c.status === "resolvido") {
      box.appendChild(botao("Confirmar e concluir", () => mudarStatus(c, "concluido"), "btn-primary"));
      if (reabre) box.appendChild(botao("Não resolveu, reabrir", () => mudarStatus(c, "andamento")));
    }
    if (ehGestor() && c.status === "resolvido" && !souSolic) {
      box.appendChild(botao("Concluir", () => mudarStatus(c, "concluido")));
    }
    if (c.status === "concluido" && ((souSolic && reabre) || ehGestor())) {
      box.appendChild(botao("Reabrir", () => mudarStatus(c, "andamento")));
    }
    // Acompanhar: quem participa pode seguir o chamado (aparece em "Acompanhando").
    const sigo = (c.seguidores || []).includes(estado.email);
    if (!souSolic && !souResp(c)) box.appendChild(botao(sigo ? "Deixar de acompanhar" : "Acompanhar", () => acompanhar(c, !sigo)));
    box.appendChild(botao("PDF", gerarPdf));
    if (atende && ab) box.appendChild(maisAcoes(c));
  }

  /** Ações de quem atende (Etapa P1): apoio, trocar responsável, mudar assunto e alterar prazo. */
  function maisAcoes(c) {
    const det = el("details", { class: "ch-mais" }, [el("summary", { class: "pill-btn btn-ghost", text: "Mais ações" })]);
    const corpo = el("div", { class: "ch-mais-corpo" });
    det.appendChild(corpo);
    const dep = depDe(c.departamentoId);
    const bloco = (titulo, filhos) => corpo.appendChild(el("div", { class: "ch-mais-b" }, [el("b", { class: "small", text: titulo })].concat(filhos)));
    const executar = (fn) => async (b) => { b.disabled = true; try { await fn(); det.open = false; } catch (err) { alertaChamado("Não foi possível: " + (err.code || err.message)); } finally { b.disabled = false; } };

    // Apoio: outro departamento (ou uma pessoa dele) passa a ver e falar no chamado.
    const depsApoio = st.deps.filter((d) => d.ativo !== false && d.id !== c.departamentoId && !(c.apoios || []).some((a) => a.depId === d.id && !a.email));
    if (depsApoio.length) {
      const sd = el("select", { "aria-label": "Departamento de apoio" }, [el("option", { value: "", text: "Departamento..." })].concat(depsApoio.map((d) => el("option", { value: d.id, text: d.nome + (d.tipo === "apoio" ? " (apoio)" : "") }))));
      const sp = el("select", { "aria-label": "Pessoa do apoio" }, [el("option", { value: "", text: "Quem recebe no departamento" })]);
      sd.addEventListener("change", () => {
        const d = depDe(sd.value);
        sp.textContent = "";
        sp.appendChild(el("option", { value: "", text: "Quem recebe no departamento" }));
        (d ? d.membros || (d.integrantes || []).map((e) => ({ email: e })) : []).forEach((m) => sp.appendChild(el("option", { value: m.email, text: m.nome || m.email })));
      });
      const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Adicionar apoio" });
      b.addEventListener("click", () => { if (!sd.value) return alertaChamado("Escolha o departamento de apoio."); executar(() => adicionarApoio(c, depDe(sd.value), sp.value))(b); });
      bloco("Pedir apoio", [sd, sp, b]);
    }
    // Trocar responsável (dentro do departamento)
    const membros = dep ? (dep.integrantes || []).filter((e) => { const f = flagsDe(dep, e); return f && (f.recebe || f.interage); }) : [];
    if ((ehGestor() || souResp(c) || (flagsDe(dep, estado.email) || {}).veTodos) && membros.length) {
      const sr = el("select", { "aria-label": "Novo responsável" }, [el("option", { value: "", text: "Pessoa..." })].concat(membros.filter((e) => !c.responsavel || e !== c.responsavel.email).map((e) => {
        const m = (dep.membros || []).find((x) => x.email === e);
        return el("option", { value: e, text: (m && m.nome) || e });
      })));
      const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Trocar responsável" });
      b.addEventListener("click", () => { if (!sr.value) return alertaChamado("Escolha a pessoa."); executar(() => trocarResponsavel(c, sr.value, sr.selectedOptions[0].textContent))(b); });
      bloco("Responsável", [sr, b]);
    }
    // Mudar assunto (mesmo departamento): prioridade e prazo seguem o assunto novo.
    if (dep && (dep.categorias || []).length) {
      const sa = el("select", { "aria-label": "Novo assunto" }, [el("option", { value: "", text: "Assunto..." })]);
      (dep.categorias || []).forEach((cat) => {
        const og = el("optgroup", { label: cat.nome });
        (cat.assuntos || []).forEach((a) => { if (a.nome !== c.assunto || cat.nome !== c.categoria) og.appendChild(el("option", { value: cat.id + "|" + a.id, text: a.nome })); });
        if (og.children.length) sa.appendChild(og);
      });
      const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Mudar assunto" });
      b.addEventListener("click", () => { if (!sa.value) return alertaChamado("Escolha o assunto."); executar(() => mudarAssunto(c, dep, sa.value))(b); });
      bloco("Assunto", [sa, b]);
    }
    // Alterar prazo com justificativa
    const dt = el("input", { type: "datetime-local", "aria-label": "Novo prazo" });
    const mot = el("input", { type: "text", maxlength: "200", placeholder: "Motivo", "aria-label": "Motivo da mudança de prazo" });
    const bp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Alterar prazo" });
    bp.addEventListener("click", () => {
      if (!dt.value) return alertaChamado("Escolha a nova data e hora.");
      if (!mot.value.trim()) return alertaChamado("Explique o motivo da mudança de prazo.");
      executar(() => alterarPrazo(c, new Date(dt.value + ":00-03:00"), mot.value.trim()))(bp);
    });
    bloco("Prazo", [dt, mot, bp]);
    return det;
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
    const status = c.status === "novo" ? "andamento" : c.status;
    await registrarEvento(c, euNome() + " assumiu o chamado.", Object.assign({
      responsavel: resp, status,
      participantes: participantesDe(Object.assign({}, c, { responsavel: resp }), depDe(c.departamentoId))
    }, trocaSituacao(c, status)));
    avisar("status", c.id);
  }

  /** Soma o tempo gasto na situação atual (histórico de situação) e recomeça a contagem. */
  function trocaSituacao(c, novo) {
    if (novo === c.status) return {};
    const desde = tsData(c.statusDesde) || tsData(c.criadoEm);
    const t = Object.assign({}, c.tempoStatus || {});
    if (desde) t[c.status] = (t[c.status] || 0) + Math.max(0, Date.now() - desde.getTime());
    return { tempoStatus: t, statusDesde: serverTimestamp() };
  }

  async function mudarStatus(c, novo) {
    const extra = Object.assign({ status: novo }, trocaSituacao(c, novo));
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
    // Quem transfere continua vendo, como quem acompanha.
    const seguidores = [...new Set([...(c.seguidores || []), estado.email])].filter((e) => e !== c.solicitante.email);
    const participantes = participantesDe(Object.assign({}, c, { responsavel: null, seguidores }), dep);
    await registrarEvento(c, euNome() + " transferiu de " + c.departamentoNome + " para " + dep.nome + ".", Object.assign({
      departamentoId: dep.id, departamentoNome: dep.nome, responsavel: null, status: "novo", participantes, seguidores
    }, trocaSituacao(c, "novo")));
    avisar("transferido", c.id);
  }

  async function acompanhar(c, sim) {
    const seguidores = sim ? [...new Set([...(c.seguidores || []), estado.email])] : (c.seguidores || []).filter((e) => e !== estado.email);
    const participantes = participantesDe(Object.assign({}, c, { seguidores }), depDe(c.departamentoId));
    await updateDoc(doc(db, "empresas", st.empresaId, "chamados", c.id), { seguidores, participantes, atualizadoEm: serverTimestamp() });
  }

  async function adicionarApoio(c, dep, email) {
    if (!dep) return;
    const m = email ? (dep.membros || []).find((x) => x.email === email) : null;
    const apoio = { depId: dep.id, depNome: dep.nome, email: email || "", nome: email ? ((m && m.nome) || email) : "" };
    const apoios = [...(c.apoios || []), apoio];
    const novos = email ? [email] : [...new Set([...quemRecebe(dep), ...quemVeTodos(dep)])];
    const apoioEmails = [...new Set([...(c.apoioEmails || []), ...novos])];
    const participantes = participantesDe(Object.assign({}, c, { apoioEmails }), depDe(c.departamentoId));
    await registrarEvento(c, euNome() + " pediu apoio a " + dep.nome + (apoio.nome ? " (" + apoio.nome + ")" : "") + ".", { apoios, apoioEmails, participantes });
    avisar("apoio", c.id);
  }

  async function trocarResponsavel(c, email, nome) {
    const resp = { email, nome };
    await registrarEvento(c, euNome() + " passou o chamado para " + nome + ".", {
      responsavel: resp,
      participantes: participantesDe(Object.assign({}, c, { responsavel: resp }), depDe(c.departamentoId))
    });
    avisar("transferido", c.id);
  }

  async function mudarAssunto(c, dep, valor) {
    const [catId, assId] = valor.split("|");
    const cat = (dep.categorias || []).find((x) => x.id === catId);
    const ass = cat && (cat.assuntos || []).find((a) => a.id === assId);
    if (!ass) return;
    const extra = { categoria: cat.nome, assunto: ass.nome, prioridade: ass.prioridade };
    if (ass.prioridade !== "planejada") {
      const h = Number(ass.prazoHoras) || (PRIORIDADES[ass.prioridade] || {}).prazo || 24;
      extra.prazoEm = Timestamp.fromDate(somarHorasUteis(tsData(c.criadoEm) || new Date(), h, st.horario, st.geral.feriados));
    }
    await registrarEvento(c, euNome() + " mudou o assunto de " + (c.assunto || "—") + " para " + ass.nome + ".", extra);
  }

  async function alterarPrazo(c, data, motivo) {
    if (isNaN(data.getTime())) throw new Error("Data inválida.");
    await registrarEvento(c, euNome() + " alterou o prazo para " + dataCurta(data) + ". Motivo: " + motivo, { prazoEm: Timestamp.fromDate(data) });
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
    ["chSituacao", "chDepartamento", "chEtiqueta"].forEach((id) => $(id).addEventListener("change", render));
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
  const cfgCh = { empresaId: "", deps: [], editando: null, usuarios: [], geral: {} };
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
      cfgCh.geral = geral && geral.exists() ? geral.data() : {};
      const hr = cfgCh.geral.horario || HORARIO_PADRAO;
      renderGerais();
      const dias = $("hrDias"); dias.textContent = "";
      DIAS.forEach((n, i) => dias.appendChild(el("label", {}, [el("input", { type: "checkbox", value: String(i), checked: hr.dias.includes(i) }), n])));
      $("hrInicio").value = hr.inicio; $("hrFim").value = hr.fim;
    } catch (err) {
      setMsg($("depMsg"), "Não foi possível carregar: " + (err.code || err.message), true);
      return;
    }
    getDocs(collection(db, "empresas", empresaId, "unidades")).catch(() => null)
      .then((us) => google.renderConfig(empresaId, cfgCh.deps, us ? us.docs.map((d) => d.data()).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : []));
    if (!cfgCh.deps.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "6", class: "muted", text: "Nenhum departamento ainda. Crie o primeiro, por exemplo \"01. TI - Suporte Técnico\"." })]));
    const ABERTO = { todos: "Matriz e unidades", unidades: "Só unidades", matriz: "Só matriz" };
    cfgCh.deps.forEach((d) => {
      const nAss = (d.categorias || []).reduce((s, c) => s + (c.assuntos || []).length, 0);
      const nomes = (d.integrantes || []).map((e) => (cfgCh.usuarios.find((u) => u.email === e) || { nome: e }).nome || e);
      const b = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
      b.addEventListener("click", () => abrirDep(d));
      tb.appendChild(el("tr", { class: d.ativo === false ? "off" : "" }, [
        el("td", {}, [el("b", { text: d.nome }), el("span", { class: "muted small", style: "display:block", text: TIPOS_DEP[d.tipo || "atendimento"] + " · " + MODOS_DEP[d.modo || "fila"] })]),
        el("td", { text: d.tipo === "apoio" ? "Só por apoio" : ABERTO[d.abertoPor || "todos"] }),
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
    const nCampos = (a.campos || []).length, nResp = (a.responsaveis || []).length;
    const mais = el("button", { type: "button", class: "lnk-btn dp-mais", text: "Formulário e responsáveis" + (nCampos || nResp ? " (" + nCampos + " campos, " + nResp + " resp.)" : "") });
    const extra = el("div", { class: "dp-ass-extra", hidden: true });
    const desc = el("input", { type: "text", maxlength: "200", placeholder: "Descrição (aparece para quem abre)", value: a.descricao || "", "aria-label": "Descrição do assunto", class: "dp-desc" });
    const resp = el("div", { class: "dp-resp chk-grid", "data-marcados": (a.responsaveis || []).join(",") });
    const campos = el("div", { class: "dp-campos" });
    (a.campos || []).forEach((f) => campos.appendChild(linhaCampo(f)));
    const addCampo = el("button", { type: "button", class: "lnk-btn", text: "+ Campo" });
    addCampo.addEventListener("click", () => campos.appendChild(linhaCampo({})));
    extra.append(desc,
      el("p", { class: "muted small", text: "Responsáveis designados (usados quando o departamento é \"Responsável designado\"; com mais de um, os chamados revezam entre eles):" }), resp,
      el("p", { class: "muted small", text: "Formulário: campos que quem abre o chamado preenche. \"No título\" monta o título com a resposta." }), campos, addCampo);
    const row = el("div", { class: "dp-ass", "data-id": a.id || novoId() }, [nome, pr, hz, rm, mais, extra]);
    mais.addEventListener("click", () => { preencherResp(resp); extra.hidden = !extra.hidden; });
    rm.addEventListener("click", () => row.remove());
    ajusta();
    return row;
  }
  /** Lista de responsáveis possíveis = integrantes marcados agora no diálogo. */
  function preencherResp(box) {
    const marcados = (box.dataset.marcados || "").split(",").filter(Boolean);
    const atuais = [...box.querySelectorAll("input")].filter((i) => i.checked).map((i) => i.value);
    const sel = new Set(box.childNodes.length ? atuais : marcados);
    box.textContent = "";
    const integ = lerMembros().map((m) => m.email);
    integ.forEach((e) => {
      const u = cfgCh.usuarios.find((x) => x.email === e);
      box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: e, checked: sel.has(e) }), " " + ((u && u.nome) || e)]));
    });
    if (!integ.length) box.appendChild(el("p", { class: "muted small", text: "Marque os integrantes do departamento primeiro." }));
  }
  function linhaCampo(f) {
    const nome = el("input", { type: "text", maxlength: "80", placeholder: "Nome do campo", value: f.nome || "", "aria-label": "Nome do campo" });
    const tipo = el("select", { "aria-label": "Tipo do campo" }, Object.entries(TIPOS_CAMPO).map(([k, v]) => el("option", { value: k, text: v })));
    tipo.value = f.tipo || "texto";
    const ops = el("input", { type: "text", maxlength: "500", placeholder: "Opções separadas por ;", value: (f.opcoes || []).join("; "), "aria-label": "Opções" });
    const obr = el("input", { type: "checkbox", checked: !!f.obrigatorio });
    const tit = el("input", { type: "checkbox", checked: !!f.noTitulo });
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover" });
    const ajusta = () => { ops.hidden = !["lista", "opcao"].includes(tipo.value); };
    tipo.addEventListener("change", ajusta);
    const row = el("div", { class: "dp-campo", "data-id": f.id || novoId() }, [nome, tipo, ops,
      el("label", { class: "f-check small" }, [obr, " Obrigatório"]), el("label", { class: "f-check small" }, [tit, " No título"]), rm]);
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
    $("dpTipo").value = d ? d.tipo || "atendimento" : "atendimento";
    $("dpModo").value = d ? d.modo || "fila" : "fila";
    const tb = $("dpMembros"); tb.textContent = "";
    cfgCh.usuarios.forEach((u) => {
      const f = d ? flagsDe(d, u.email) : null;
      const cb = (k, v, rot) => el("input", { type: "checkbox", "data-k": k, checked: v, "aria-label": rot + " · " + (u.nome || u.email) });
      const inte = cb("integrante", !!f, "Integrante");
      const linha = el("tr", { "data-email": u.email, "data-nome": u.nome || u.email }, [
        el("td", {}, [el("label", { class: "f-check" }, [inte, " " + (u.nome || u.email)])]),
        el("td", {}, [cb("recebe", f ? !!f.recebe : true, "Recebe chamados")]),
        el("td", {}, [cb("veTodos", f ? !!f.veTodos : false, "Vê todos os chamados")]),
        el("td", {}, [cb("interage", f ? !!f.interage : false, "Interage em todos")])
      ]);
      const sinc = () => linha.querySelectorAll('input:not([data-k="integrante"])').forEach((i) => { i.disabled = !inte.checked; });
      inte.addEventListener("change", sinc); sinc();
      tb.appendChild(linha);
    });
    if (!cfgCh.usuarios.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "4", class: "muted small", text: "Crie os acessos da empresa primeiro (aba Acessos)." })]));
    const cats = $("dpCategorias"); cats.textContent = "";
    (d && d.categorias && d.categorias.length ? d.categorias : [{}]).forEach((c) => cats.appendChild(blocoCategoria(c)));
    const mods = $("dpModelos"); mods.textContent = "";
    ((d && d.modelos) || []).forEach((m) => mods.appendChild(blocoModelo(m)));
    setMsg($("dlgDepMsg"), "");
    $("dlgDep").showModal();
  }

  function lerMembros() {
    return [...$("dpMembros").querySelectorAll("tr[data-email]")].filter((tr) => tr.querySelector('[data-k="integrante"]').checked).map((tr) => ({
      email: tr.dataset.email, nome: tr.dataset.nome,
      recebe: tr.querySelector('[data-k="recebe"]').checked,
      veTodos: tr.querySelector('[data-k="veTodos"]').checked,
      interage: tr.querySelector('[data-k="interage"]').checked
    }));
  }
  function lerCategorias() {
    const out = [];
    document.querySelectorAll("#dpCategorias .dp-cat").forEach((b) => {
      const nome = b.querySelector(".dp-cat-head input").value.trim();
      const assuntos = [];
      b.querySelectorAll(".dp-ass").forEach((r) => {
        const [n, p, h] = r.querySelectorAll(":scope > input, :scope > select");
        const an = n.value.trim();
        if (!an) return;
        const prazoHoras = p.value === "planejada" ? null : (Number(h.value) || PRIORIDADES[p.value].prazo);
        const respBox = r.querySelector(".dp-resp");
        const responsaveis = respBox.childNodes.length ? [...respBox.querySelectorAll("input:checked")].map((i) => i.value) : (respBox.dataset.marcados || "").split(",").filter(Boolean);
        const campos = [...r.querySelectorAll(".dp-campo")].map((cr) => {
          const [cn, ct, co, cobr, ctit] = cr.querySelectorAll("input,select");
          return { id: cr.dataset.id, nome: cn.value.trim(), tipo: ct.value, obrigatorio: cobr.checked, noTitulo: ctit.checked,
            opcoes: ["lista", "opcao"].includes(ct.value) ? co.value.split(";").map((x) => x.trim()).filter(Boolean) : [] };
        }).filter((f) => f.nome);
        assuntos.push({ id: r.getAttribute("data-id"), nome: an, descricao: r.querySelector(".dp-desc").value.trim(), prioridade: p.value, prazoHoras, responsaveis, campos });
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
    const membros = lerMembros();
    const integrantes = membros.map((m) => m.email);
    const tipo = $("dpTipo").value, modo = $("dpModo").value;
    if (!nome) return setMsg(msg, "Informe o nome do departamento.", true);
    if (!categorias.length && tipo !== "apoio") return setMsg(msg, "Cadastre pelo menos uma categoria com um assunto.", true);
    if (!integrantes.length) return setMsg(msg, "Marque pelo menos um integrante para atender.", true);
    if (!membros.some((m) => m.recebe)) return setMsg(msg, "Pelo menos um integrante precisa receber chamados.", true);
    if (modo === "designado" && categorias.some((c) => c.assuntos.some((a) => !a.responsaveis.length)))
      setMsg($("depMsg"), "Atenção: assuntos sem responsável designado caem na fila do departamento.");
    const modelos = lerModelos();
    const dados = { nome, tipo, modo, abertoPor: $("dpAberto").value, ativo: $("dpAtivo").checked, integrantes, membros, categorias, modelos, atualizadoEm: serverTimestamp() };
    $("btnSalvarDep").disabled = true;
    setMsg(msg, "Salvando...");
    try {
      const col = collection(db, "empresas", cfgCh.empresaId, "departamentos");
      let id;
      if (cfgCh.editando) {
        id = cfgCh.editando.id;
        await setDoc(doc(col, id), dados, { merge: true });
        await atualizarParticipantes(id, Object.assign({ id }, dados));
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
  async function atualizarParticipantes(depId, dep) {
    const snap = await getDocs(query(collection(db, "empresas", cfgCh.empresaId, "chamados"), where("departamentoId", "==", depId)));
    const batch = writeBatch(db);
    let n = 0;
    snap.docs.forEach((d) => {
      const c = d.data();
      if (!ABERTOS.includes(c.status) && c.status !== "resolvido") return;
      batch.update(d.ref, { participantes: participantesDe(c, dep) });
      n++;
    });
    if (n) await batch.commit();
  }

  /* ---------- etiquetas, feriados e regras gerais (Etapa P1) ---------- */
  function linhaEtiqueta(t) {
    const nome = el("input", { type: "text", maxlength: "40", placeholder: "Ex.: Crítica / Emergencial", value: t.nome || "", "aria-label": "Nome da etiqueta" });
    const cor = el("select", { "aria-label": "Cor da etiqueta" }, CORES_ETQ.map((c) => el("option", { value: c, text: "●", style: "color:" + c })));
    cor.value = t.cor || CORES_ETQ[0];
    const amostra = el("span", { class: "etq", style: "--etq:" + cor.value, text: t.nome || "Etiqueta" });
    const atual = () => { amostra.style.setProperty("--etq", cor.value); amostra.textContent = nome.value || "Etiqueta"; };
    cor.addEventListener("change", atual); nome.addEventListener("input", atual);
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Remover" });
    const row = el("div", { class: "dp-etq", "data-id": t.id || novoId() }, [nome, cor, amostra, rm]);
    rm.addEventListener("click", () => row.remove());
    return row;
  }
  function renderGerais() {
    const g = cfgCh.geral || {};
    const box = $("cgEtiquetas"); box.textContent = "";
    (g.etiquetas || []).forEach((t) => box.appendChild(linhaEtiqueta(t)));
    $("cgFeriados").value = (g.feriados || []).map((d) => d.split("-").reverse().join("/")).join("\n");
    $("cgReabre").checked = g.solicitanteReabre !== false;
    $("cgVeEtq").checked = g.unidadeVeEtiquetas !== false;
  }
  async function salvarGerais(e) {
    e.preventDefault();
    const etiquetas = [...$("cgEtiquetas").querySelectorAll(".dp-etq")].map((r) => ({ id: r.dataset.id, nome: r.querySelector("input").value.trim(), cor: r.querySelector("select").value })).filter((t) => t.nome);
    const feriados = [];
    for (const l of $("cgFeriados").value.split(/\n|,/).map((x) => x.trim()).filter(Boolean)) {
      const m = l.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (!m) return setMsg($("cgMsg"), "Data inválida: " + l + ". Use dd/mm/aaaa, uma por linha.", true);
      feriados.push(m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0"));
    }
    try {
      const dados = { etiquetas, feriados: feriados.sort(), solicitanteReabre: $("cgReabre").checked, unidadeVeEtiquetas: $("cgVeEtq").checked, atualizadoEm: serverTimestamp() };
      await setDoc(doc(db, "empresas", cfgCh.empresaId, "chamadosConfig", "geral"), dados, { merge: true });
      cfgCh.geral = Object.assign({}, cfgCh.geral, dados);
      setMsg($("cgMsg"), "Salvo.");
      if (st.iniciado && st.empresaId === cfgCh.empresaId) await carregarConfig(st.empresaId);
    } catch (err) {
      setMsg($("cgMsg"), "Não foi possível salvar: " + (err.code || err.message), true);
    }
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
    $("formGerais").addEventListener("submit", salvarGerais);
    $("btnAddEtq").addEventListener("click", () => $("cgEtiquetas").appendChild(linhaEtiqueta({})));
  }

  return { entrar, sair, abrirNovo, renderConfig };
}
