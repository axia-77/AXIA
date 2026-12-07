// Área do cliente Axia / APIS: módulo de Comunicados (Etapa 5; completo na Etapa P2).
//
// Firestore:
//   empresas/{e}/comunicados/{id} -> { titulo, texto, categoria, autor: { email, nome }, publicadoEm, atualizadoEm, criadoEm,
//                                       status: "rascunho" | "agendado" | "publicado" | "arquivado",
//                                       publico: "todos" | "unidades" (antigo) | "selecao",
//                                       unidades: [ids], unidadesNomes, departamentos: [ids], perfis: [ids], pessoas: [emails],
//                                       destinatarios: [emails] (calculado ao salvar), publicarEm (agendado), avisar,
//                                       exigeLeitura, fixado, anexos: [{ id, nome, tipo, tamanho }], avisadoEm? }
//   empresas/{e}/comunicadosModelos/{id} -> { nome, titulo, texto, categoria }
//   Agendado: o robô Axia Monitor publica na hora marcada (gatilho de 15 em 15 minutos) e avisa se "avisar".
//     /leituras/{email}            -> { email, nome, quando }
// Quem publica: master da empresa e administrador Axia. Quem lê: toda a empresa (publico "todos") ou as pessoas
// das unidades escolhidas (gravadas em "destinatarios" na hora de publicar; "Atualizar destinatários" refaz a lista).
// Anexos: arquivos privados no Google Drive, enviados e baixados pelo robô Axia Monitor (acao "anexo", alvo "comunicado").

const MAX_ANEXO = 10 * 1024 * 1024;

export function criarComunicados(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl, aoMudarNaoLidos } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, Timestamp, getCountFromServer } = fs;
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const SIT_ENV = { publicado: "Publicados", agendado: "Agendados", rascunho: "Rascunhos", arquivado: "Arquivados" };

  const st = {
    empresaId: "", empresas: [], lista: [], lidos: new Set(), iniciado: false, eventos: false,
    unsubs: [], aberto: null, editando: null, unidades: [], usuarios: null, previas: new Map(), abrirAoCarregar: "",
    conferidos: new Set(), anexosMantidos: [], leituras: null,
    aba: "recebidos", dia: "", mes: null, calendario: false, modelos: [], deps: null, perfis: null, relatorio: null
  };
  const ehGestor = () => estado.admin || estado.master;
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const colCom = () => collection(db, "empresas", st.empresaId, "comunicados");

  /* ---------- robô (anexos e e-mail) ---------- */
  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ idToken }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha ao falar com o robô.");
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
  async function enviarAnexos(comId, arquivos, msgEl) {
    const out = [];
    for (const original of arquivos) {
      setMsg(msgEl, "Enviando " + original.name + "...");
      const a = await reduzirImagem(original);
      if (a.size > MAX_ANEXO) throw new Error(a.name + " passa de 10 MB.");
      const j = await robo({ acao: "anexo", alvo: "comunicado", op: "enviar", empresaId: st.empresaId, comunicadoId: comId,
        nome: a.name, tipo: a.type || "application/octet-stream", dados: await lerBase64(a) });
      out.push(j.anexo);
    }
    return out;
  }
  async function obterArquivo(comId, anexo) {
    const j = await robo({ acao: "anexo", alvo: "comunicado", op: "baixar", empresaId: st.empresaId, comunicadoId: comId, arquivoId: anexo.id });
    const bin = atob(j.dados);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { blob: new Blob([bytes], { type: j.tipo || anexo.tipo || "" }), nome: j.nome || anexo.nome };
  }
  async function baixarAnexo(comId, anexo, botao) {
    const txt = botao.textContent;
    botao.disabled = true; botao.textContent = "Baixando...";
    try {
      const r = await obterArquivo(comId, anexo);
      const url = URL.createObjectURL(r.blob);
      const a = el("a", { href: url, download: r.nome });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setMsg($("cmMsg"), err.message, true);
    } finally {
      botao.disabled = false; botao.textContent = txt;
    }
  }
  const ehImagem = (a) => /^image\/(jpeg|png|webp|gif)$/i.test(a.tipo || "") || /\.(jpe?g|png|webp|gif)$/i.test(a.nome || "");
  function previa(comId, anexo) {
    if (!st.previas.has(anexo.id)) {
      st.previas.set(anexo.id, obterArquivo(comId, anexo).then((r) => URL.createObjectURL(r.blob)));
      st.previas.get(anexo.id).catch(() => st.previas.delete(anexo.id));
    }
    return st.previas.get(anexo.id);
  }
  function verImagem(url, anexo, comId) {
    let dlg = $("dlgImagem");
    if (!dlg) {
      dlg = el("dialog", { class: "p-dialog img-dlg", id: "dlgImagem", "aria-label": "Imagem do anexo" });
      document.body.appendChild(dlg);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.textContent = "";
    const baixar = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Baixar" });
    baixar.addEventListener("click", () => baixarAnexo(comId, anexo, baixar));
    const fechar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Fechar" });
    fechar.addEventListener("click", () => dlg.close());
    dlg.appendChild(el("img", { src: url, alt: anexo.nome }));
    dlg.appendChild(el("div", { class: "img-dlg-bar" }, [el("span", { class: "muted small", text: anexo.nome }), el("div", { class: "row-btns" }, [baixar, fechar])]));
    dlg.showModal();
  }
  function avisarPorEmail(comId) {
    if (!roboUrl) return Promise.resolve(null);
    return robo({ acao: "notificar", evento: "comunicado", empresaId: st.empresaId, comunicadoId: comId }).catch(() => null);
  }

  /* ---------- carga ---------- */
  /** Chamado logo depois do login: começa a ouvir os comunicados (para o número de não lidos no menu). */
  async function iniciar() {
    if (!st.eventos) { st.eventos = true; ligarEventos(); }
    if (!st.iniciado) {
      st.iniciado = true;
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
      }
      st.empresaId = estado.empresa.id;
    }
    escutar();
  }

  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.iniciado = false;
    st.lista = []; st.lidos = new Set(); st.conferidos = new Set(); st.usuarios = null;
    limparPrevias();
    aoMudarNaoLidos(0);
  }

  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.lista = [];
    st.usuarios = null;
    const parciais = {};
    const juntar = (chave, docs) => {
      parciais[chave] = docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      const mapa = new Map();
      Object.values(parciais).flat().forEach((c) => mapa.set(c.id, c));
      st.lista = [...mapa.values()];
      conferirLidos().then(() => { render(); abrirPendente(); });
    };
    const erro = (err) => setMsg($("coMsg"), "Não foi possível carregar os comunicados: " + (err.code || err.message), true);
    if (ehGestor()) {
      st.unsubs.push(onSnapshot(query(colCom(), orderBy("publicadoEm", "desc"), limit(200)), (s) => juntar("g", s.docs), erro));
      st.unsubs.push(onSnapshot(query(colCom(), where("status", "in", ["rascunho", "agendado"])), (s) => juntar("r", s.docs), erro));
    } else {
      st.unsubs.push(onSnapshot(query(colCom(), where("status", "==", "publicado"), where("publico", "==", "todos")), (s) => juntar("t", s.docs), erro));
      st.unsubs.push(onSnapshot(query(colCom(), where("status", "==", "publicado"), where("destinatarios", "array-contains", estado.email)), (s) => juntar("d", s.docs), erro));
    }
  }

  /** Confere quais comunicados eu já li (um documento por leitura). Só pergunta dos que ainda não sabe. */
  async function conferirLidos() {
    const falta = st.lista.filter((c) => c.status === "publicado" && ehParaMim(c) && !st.lidos.has(c.id) && !st.conferidos.has(c.id));
    await Promise.all(falta.slice(0, 120).map(async (c) => {
      st.conferidos.add(c.id);
      const s = await getDoc(doc(db, "empresas", st.empresaId, "comunicados", c.id, "leituras", estado.email)).catch(() => null);
      if (s && s.exists()) st.lidos.add(c.id);
    }));
    aoMudarNaoLidos(naoLidos().length);
  }
  const ehParaMim = (c) => c.publico === "todos" || (c.destinatarios || []).includes(estado.email);
  const naoLidos = () => st.lista.filter((c) => c.status === "publicado" && ehParaMim(c) && !st.lidos.has(c.id));

  /* ---------- tela ---------- */
  async function entrar(params) {
    params = params || {};
    if (!st.iniciado) await iniciar();
    if (params.id) st.abrirAoCarregar = String(params.id);
    if (estado.admin && params.e && params.e !== st.empresaId && st.empresas.some((x) => x.id === params.e)) trocarEmpresa(params.e);
    const selE = $("coEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    $("btnNovoCom").hidden = !ehGestor();
    document.querySelectorAll("#coAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && st.aba !== "recebidos") st.aba = "recebidos";
    render();
    abrirPendente();
  }

  function trocarEmpresa(id) {
    st.empresaId = id;
    st.lidos = new Set(); st.conferidos = new Set();
    st.unidades = []; st.usuarios = null; st.deps = null; st.perfis = null; st.modelos = [];
    limparPrevias();
    escutar();
  }

  function abrirPendente() {
    if (!st.abrirAoCarregar) return;
    const c = st.lista.find((x) => x.id === st.abrirAoCarregar);
    if (!c) return;
    st.abrirAoCarregar = "";
    history.replaceState(null, "", location.pathname + location.search + "#comunicados");
    abrirComunicado(c.id);
  }

  /** Início do período escolhido (Date) ou null = todo o período. */
  function inicioPeriodo() {
    const v = $("coPeriodo").value, d = new Date();
    if (v === "hoje") { d.setHours(0, 0, 0, 0); return d; }
    if (v === "7" || v === "30") return new Date(Date.now() - Number(v) * 86400000);
    return null;
  }
  const diaDe = (c) => { const d = tsData(c.publicadoEm) || tsData(c.publicarEm) || tsData(c.criadoEm); return d ? d.toLocaleDateString("sv-SE") : ""; };
  function filtrados(ignorarDia) {
    const sit = $("coSituacao").value, cat = $("coCategoria").value, busca = $("coBusca").value.trim().toLowerCase();
    const autor = $("coAutor").value, ini = inicioPeriodo();
    return st.lista.filter((c) => {
      if (st.aba === "recebidos") {
        if (c.status !== "publicado") return false;
        if (sit === "naolidos" && (st.lidos.has(c.id) || !ehParaMim(c))) return false;
      } else if (c.status !== (sit || "publicado")) return false;
      if (cat && c.categoria !== cat) return false;
      if (autor && (!c.autor || c.autor.email !== autor)) return false;
      if (ini && (tsData(c.publicadoEm) || tsData(c.publicarEm) || tsData(c.criadoEm) || new Date()) < ini) return false;
      if (!ignorarDia && st.dia && diaDe(c) !== st.dia) return false;
      if (busca && !(String(c.titulo) + " " + String(c.texto) + " " + String(c.categoria || "")).toLowerCase().includes(busca)) return false;
      return true;
    }).sort((a, b) => (b.fixado ? 1 : 0) - (a.fixado ? 1 : 0)
      || (tsData(b.publicadoEm) || tsData(b.publicarEm) || tsData(b.criadoEm) || 0) - (tsData(a.publicadoEm) || tsData(a.publicarEm) || tsData(a.criadoEm) || 0));
  }

  function publicoTexto(c) {
    if (c.publico === "todos") return "Toda a empresa";
    if (c.publico === "selecao") {
      const partes = [];
      const n = (k, um, varios) => { const q = (c[k] || []).length; if (q) partes.push(q + " " + (q === 1 ? um : varios)); };
      n("unidades", "unidade", "unidades"); n("departamentos", "departamento", "departamentos"); n("perfis", "perfil", "perfis"); n("pessoas", "pessoa", "pessoas");
      return partes.join(", ") + " · " + (c.destinatarios || []).length + " destinatário(s)";
    }
    const n = (c.unidadesNomes || []).length;
    return n === 1 ? c.unidadesNomes[0] : n + " unidades";
  }

  function render() {
    if (!$("coLista")) return;
    document.querySelectorAll("#coAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const lista_ = ["recebidos", "enviados"].includes(st.aba);
    $("coFiltros").hidden = !lista_;
    $("coLista").hidden = !lista_;
    $("coModelos").hidden = st.aba !== "modelos";
    $("coRelatorio").hidden = st.aba !== "relatorios";
    $("coCalendario").hidden = !(lista_ && st.calendario);
    if (st.aba === "modelos") { renderModelos(); return; }
    if (st.aba === "relatorios") { renderRelatorio(); return; }
    // Situação: na aba Recebidos, todos ou não lidos; em Enviados, publicados, agendados, rascunhos ou arquivados.
    const selS = $("coSituacao"), opSit = st.aba === "recebidos" ? { publicado: "Todos", naolidos: "Não lidos" } : SIT_ENV;
    const valS = selS.dataset.aba === st.aba ? selS.value : "";
    selS.dataset.aba = st.aba; selS.textContent = "";
    Object.entries(opSit).forEach(([k, v]) => selS.appendChild(el("option", { value: k, text: v + (st.aba === "enviados" ? " (" + st.lista.filter((c) => c.status === k).length + ")" : "") })));
    if (valS && opSit[valS]) selS.value = valS;
    const autores = new Map();
    st.lista.forEach((c) => { if (c.autor) autores.set(c.autor.email, c.autor.nome || c.autor.email); });
    const selA = $("coAutor"), atA = selA.value;
    selA.textContent = "";
    selA.appendChild(el("option", { value: "", text: "Todos os autores" }));
    [...autores].sort((a, b) => a[1].localeCompare(b[1])).forEach(([e, n]) => selA.appendChild(el("option", { value: e, text: n })));
    selA.value = autores.has(atA) ? atA : "";
    if (st.calendario) renderCalendario();
    const cats = [...new Set(st.lista.map((c) => c.categoria).filter(Boolean))].sort();
    const selC = $("coCategoria"), atual = selC.value;
    selC.textContent = "";
    selC.appendChild(el("option", { value: "", text: "Todas as categorias" }));
    cats.forEach((c) => selC.appendChild(el("option", { value: c, text: c })));
    selC.value = cats.includes(atual) ? atual : "";
    const box = $("coLista");
    box.textContent = "";
    const lista = filtrados();
    if (!lista.length) {
      box.appendChild(el("div", { class: "p-card ch-vazio", text: st.lista.length ? "Nenhum comunicado com esses filtros." : ehGestor() ? "Nenhum comunicado ainda. Use \"Novo comunicado\" para publicar o primeiro." : "Nenhum comunicado por enquanto." }));
      return;
    }
    lista.forEach((c) => {
      const lido = st.lidos.has(c.id) || !ehParaMim(c) || c.status !== "publicado";
      const tags = [];
      if (c.status === "rascunho") tags.push(el("span", { class: "tag tag-muted", text: "Rascunho" }));
      if (c.status === "agendado") tags.push(el("span", { class: "tag tag-fix", text: "Agendado para " + dataCurta(c.publicarEm) }));
      if (c.fixado) tags.push(el("span", { class: "tag tag-fix", text: "Fixado" }));
      if (c.categoria) tags.push(el("span", { class: "tag", text: c.categoria }));
      if (!lido) tags.push(el("span", { class: "tag tag-novo", text: c.exigeLeitura ? "Confirmar leitura" : "Não lido" }));
      if ((c.anexos || []).length) tags.push(el("span", { class: "tag", text: "📎 " + c.anexos.length }));
      const resumo = String(c.texto || "").replace(/\s+/g, " ").slice(0, 180);
      const card = el("button", { type: "button", class: "p-card co-item" + (lido ? "" : " nao-lido") }, [
        el("div", { class: "co-item-top" }, [el("div", { class: "tags" }, tags), el("span", { class: "muted small", text: c.publicadoEm ? dataCurta(c.publicadoEm) : "" })]),
        el("b", { class: "co-tit", text: c.titulo }),
        resumo ? el("span", { class: "co-res", text: resumo + (String(c.texto || "").length > 180 ? "…" : "") }) : null,
        el("span", { class: "muted small", text: (c.autor ? c.autor.nome : "—") + " · " + publicoTexto(c) })
      ]);
      card.addEventListener("click", () => abrirComunicado(c.id));
      box.appendChild(card);
    });
  }

  /* ---------- calendário dos comunicados (por dia de publicação) ---------- */
  function renderCalendario() {
    const box = $("coCalendario");
    box.textContent = "";
    const ref = st.mes || new Date();
    const ano = ref.getFullYear(), mes = ref.getMonth();
    const porDia = {};
    filtrados(true).forEach((c) => { const d = diaDe(c); if (d) porDia[d] = (porDia[d] || 0) + 1; });
    const ant = el("button", { type: "button", class: "lnk-btn", text: "‹ Anterior" });
    const prox = el("button", { type: "button", class: "lnk-btn", text: "Próximo ›" });
    const hoje = el("button", { type: "button", class: "lnk-btn", text: "Atual" });
    ant.addEventListener("click", () => { st.mes = new Date(ano, mes - 1, 1); render(); });
    prox.addEventListener("click", () => { st.mes = new Date(ano, mes + 1, 1); render(); });
    hoje.addEventListener("click", () => { st.mes = null; st.dia = ""; render(); });
    box.appendChild(el("div", { class: "cal-topo" }, [ant, el("b", { text: MESES[mes] + " " + ano }), prox, hoje,
      st.dia ? el("span", { class: "tag" }, ["Dia " + st.dia.split("-").reverse().join("/") + " ", (() => { const x = el("button", { type: "button", class: "lnk-btn", text: "limpar" }); x.addEventListener("click", () => { st.dia = ""; render(); }); return x; })()]) : null]));
    const grade = el("div", { class: "cal-grade" });
    ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].forEach((d) => grade.appendChild(el("span", { class: "cal-dsem", text: d })));
    const primeiro = new Date(ano, mes, 1).getDay(), dias = new Date(ano, mes + 1, 0).getDate();
    for (let i = 0; i < primeiro; i++) grade.appendChild(el("span", { class: "cal-vazio" }));
    for (let d = 1; d <= dias; d++) {
      const chave = ano + "-" + String(mes + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
      const q = porDia[chave] || 0;
      const b = el("button", { type: "button", class: "cal-dia" + (q ? " tem" : "") + (st.dia === chave ? " on" : ""), disabled: !q, "aria-label": d + (q ? ": " + q + " comunicado(s)" : "") }, [String(d), q ? el("span", { class: "cal-q", text: String(q) }) : null]);
      b.addEventListener("click", () => { st.dia = st.dia === chave ? "" : chave; render(); });
      grade.appendChild(b);
    }
    box.appendChild(grade);
  }

  /* ---------- modelos (gestão) ---------- */
  async function carregarModelos() {
    const s = await getDocs(collection(db, "empresas", st.empresaId, "comunicadosModelos"));
    st.modelos = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    return st.modelos;
  }
  async function renderModelos() {
    const box = $("coModelos");
    box.textContent = "";
    box.appendChild(el("p", { class: "muted", text: "Modelos guardam título, categoria e texto para comunicados que se repetem. Para criar, escreva um comunicado e use \"Salvar como modelo\"." }));
    try { await carregarModelos(); } catch (err) { box.appendChild(el("p", { class: "msg err", text: "Não foi possível carregar os modelos: " + (err.code || err.message) })); return; }
    if (!st.modelos.length) box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhum modelo ainda." }));
    st.modelos.forEach((m) => {
      const usar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Usar" });
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Excluir" });
      usar.addEventListener("click", () => abrirEditor(null, m));
      rm.addEventListener("click", async () => {
        rm.disabled = true;
        try { await deleteDoc(doc(db, "empresas", st.empresaId, "comunicadosModelos", m.id)); renderModelos(); }
        catch (err) { setMsg($("coMsg"), "Não foi possível excluir: " + (err.code || err.message), true); rm.disabled = false; }
      });
      box.appendChild(el("div", { class: "p-card co-modelo" }, [
        el("div", {}, [el("b", { text: m.nome }), el("span", { class: "muted small", style: "display:block", text: (m.categoria ? m.categoria + " · " : "") + (m.titulo || "") })]),
        el("div", { class: "row-btns" }, [usar, rm])
      ]));
    });
  }
  async function salvarComoModelo() {
    const titulo = $("ceNome").value.trim(), texto = $("ceTexto").value.trim();
    if (!titulo && !texto) return setMsg($("ceMsg"), "Escreva o título ou o texto antes de salvar o modelo.", true);
    const nome = titulo || texto.slice(0, 40);
    try {
      await addDoc(collection(db, "empresas", st.empresaId, "comunicadosModelos"), { nome, titulo, texto, categoria: $("ceCategoria").value.trim(), criadoEm: serverTimestamp(), autor: estado.email });
      setMsg($("ceMsg"), "Modelo \"" + nome + "\" salvo.");
    } catch (err) { setMsg($("ceMsg"), "Não foi possível salvar o modelo: " + (err.code || err.message), true); }
  }

  /* ---------- relatórios (gestão) ---------- */
  async function renderRelatorio() {
    const box = $("coRelatorio");
    box.textContent = "";
    const per = el("select", { "aria-label": "Período do relatório" }, [["30", "Últimos 30 dias"], ["90", "Últimos 90 dias"], ["365", "Últimos 12 meses"]].map(([v, t]) => el("option", { value: v, text: t })));
    per.value = st.relPer || "30";
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    box.appendChild(el("div", { class: "cfg-filtros" }, [per, csv]));
    per.addEventListener("change", () => { st.relPer = per.value; renderRelatorio(); });
    const corpo = el("div", {}, [el("p", { class: "muted", text: "Contando leituras..." })]);
    box.appendChild(corpo);
    const ini = Date.now() - Number(per.value) * 86400000;
    const lista = st.lista.filter((c) => c.status !== "rascunho" && c.status !== "agendado" && (tsData(c.publicadoEm) || new Date()).getTime() >= ini)
      .sort((a, b) => (tsData(b.publicadoEm) || 0) - (tsData(a.publicadoEm) || 0)).slice(0, 60);
    let usuarios = [];
    try { usuarios = await usuariosEmpresa(); } catch (e) {}
    const total = usuarios.filter((u) => u.papel !== "admin").length;
    const linhas = await Promise.all(lista.map(async (c) => {
      let leram = null;
      try { leram = (await getCountFromServer(collection(db, "empresas", st.empresaId, "comunicados", c.id, "leituras"))).data().count; } catch (e) {}
      const alvo = c.publico === "todos" ? total : (c.destinatarios || []).length;
      return { c, alvo, leram };
    }));
    st.relatorio = linhas;
    corpo.textContent = "";
    const somaAlvo = linhas.reduce((s2, l) => s2 + l.alvo, 0), somaLeram = linhas.reduce((s2, l) => s2 + (l.leram || 0), 0);
    corpo.appendChild(el("div", { class: "kpis" }, [
      el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: "COMUNICADOS" }), el("span", { class: "kpi-val", text: String(linhas.length) })]),
      el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: "LEITURAS" }), el("span", { class: "kpi-val", text: String(somaLeram) }), el("span", { class: "kpi-sub", text: "de " + somaAlvo + " esperadas" })]),
      el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: "TAXA DE LEITURA" }), el("span", { class: "kpi-val", text: somaAlvo ? Math.round((somaLeram * 100) / somaAlvo) + "%" : "—" })])
    ]));
    const tb = el("tbody");
    linhas.forEach(({ c, alvo, leram }) => {
      const pct = alvo && leram != null ? Math.round((Math.min(leram, alvo) * 100) / alvo) : null;
      const tr = el("tr", { class: "ch-tr" }, [el("td", {}, [el("b", { text: c.titulo })]), el("td", { text: c.categoria || "—" }), el("td", { text: dataCurta(c.publicadoEm) }),
        el("td", { text: c.autor ? c.autor.nome : "—" }), el("td", { text: String(alvo) }), el("td", { text: leram == null ? "—" : String(leram) }),
        el("td", {}, [pct == null ? "—" : el("span", { class: "co-pct" }, [el("span", { style: "width:" + pct + "%" }), pct + "%"])])]);
      tr.addEventListener("click", () => abrirComunicado(c.id));
      tb.appendChild(tr);
    });
    if (!linhas.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "7", class: "muted", text: "Nenhum comunicado no período." })]));
    corpo.appendChild(el("div", { class: "p-card tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Comunicado", "Categoria", "Publicado", "Autor", "Destinatários", "Leram", "Leitura"].map((h) => el("th", { text: h })))]), tb])]));
    csv.addEventListener("click", () => {
      const out = [["Comunicado", "Categoria", "Publicado em", "Autor", "Situação", "Destinatários", "Leram", "% leitura"]];
      linhas.forEach(({ c, alvo, leram }) => out.push([c.titulo, c.categoria || "", dataCurta(c.publicadoEm), c.autor ? c.autor.nome : "", c.status, alvo, leram == null ? "" : leram, alvo && leram != null ? Math.round((Math.min(leram, alvo) * 100) / alvo) + "%" : ""]));
      baixarCsv("comunicados-relatorio.csv", out);
    });
  }

  /* ---------- leitura ---------- */
  function limparPrevias() {
    st.previas.forEach((p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {}));
    st.previas.clear();
  }

  async function abrirComunicado(id) {
    const c = st.lista.find((x) => x.id === id);
    if (!c) return;
    st.aberto = c;
    renderDetalhe();
    setMsg($("cmMsg"), "");
    if (!$("dlgCom").open) $("dlgCom").showModal();
    // Sem pedido de confirmação, abrir já conta como lido.
    if (ehParaMim(c) && !c.exigeLeitura && !st.lidos.has(c.id) && c.status === "publicado") marcarLido(c).catch(() => {});
    if (ehGestor() && c.status !== "rascunho" && c.status !== "agendado") carregarLeituras(c);
    $("cmLeituras").hidden = !ehGestor() || c.status === "rascunho" || c.status === "agendado";
  }

  function renderDetalhe() {
    const c = st.aberto;
    $("cmMeta").textContent = "Comunicado" + (c.categoria ? " · " + c.categoria : "") + " · " + dataCurta(c.publicadoEm);
    $("cmTitulo").textContent = c.titulo;
    const tags = $("cmTags");
    tags.textContent = "";
    tags.appendChild(el("span", { class: "tag", text: publicoTexto(c) }));
    if (c.fixado) tags.appendChild(el("span", { class: "tag tag-fix", text: "Fixado" }));
    if (c.status === "arquivado") tags.appendChild(el("span", { class: "tag", text: "Arquivado" }));
    if (c.status === "rascunho") tags.appendChild(el("span", { class: "tag tag-muted", text: "Rascunho" }));
    if (c.status === "agendado") tags.appendChild(el("span", { class: "tag tag-fix", text: "Agendado para " + dataCurta(c.publicarEm) }));
    tags.appendChild(el("span", { class: "muted small", text: "por " + (c.autor ? c.autor.nome : "—") }));
    $("cmTexto").textContent = c.texto || "";
    const ax = $("cmAnexos");
    ax.textContent = "";
    (c.anexos || []).forEach((a) => {
      if (ehImagem(a) && (a.tamanho || 0) <= 6 * 1024 * 1024) {
        const fig = el("button", { type: "button", class: "anx-prev", "aria-label": "Ver imagem " + a.nome, title: a.nome }, [el("span", { class: "muted small", text: "Carregando imagem..." })]);
        previa(c.id, a).then((url) => {
          fig.textContent = "";
          fig.appendChild(el("img", { src: url, alt: a.nome }));
          fig.addEventListener("click", () => verImagem(url, a, c.id));
        }).catch(() => fig.replaceWith(botaoAnexo(c.id, a)));
        ax.appendChild(fig);
      } else {
        ax.appendChild(botaoAnexo(c.id, a));
      }
    });
    ax.hidden = !(c.anexos || []).length;
    const precisa = ehParaMim(c) && c.exigeLeitura && c.status === "publicado";
    const lido = st.lidos.has(c.id);
    $("cmCiente").hidden = !precisa;
    $("btnCiente").hidden = lido;
    $("cmCienteTxt").textContent = lido ? "Você confirmou a leitura deste comunicado." : "A empresa pede que você confirme que leu este comunicado.";
    $("cmGestao").hidden = !ehGestor();
    if (ehGestor()) {
      $("btnComFixar").textContent = c.fixado ? "Desafixar" : "Fixar no topo";
      $("btnComArquivar").textContent = c.status === "arquivado" ? "Publicar de novo" : "Arquivar";
      $("btnComDest").hidden = !["unidades", "selecao"].includes(c.publico) || c.status !== "publicado";
      const pend = c.status === "rascunho" || c.status === "agendado";
      $("btnComArquivar").hidden = pend; $("btnComFixar").hidden = pend; $("btnComCsv").hidden = pend;
      $("btnComEditar").textContent = pend ? "Editar e publicar" : "Editar";
    }
  }
  function botaoAnexo(comId, a) {
    const bt = el("button", { type: "button", text: "📎 " + a.nome + " (" + Math.max(1, Math.round((a.tamanho || 0) / 1024)) + " KB)" });
    bt.addEventListener("click", () => baixarAnexo(comId, a, bt));
    return bt;
  }

  async function marcarLido(c) {
    const ref = doc(db, "empresas", st.empresaId, "comunicados", c.id, "leituras", estado.email);
    try {
      await setDoc(ref, { email: estado.email, nome: euNome(), quando: serverTimestamp() });
    } catch (err) {
      // Já lido em outro aparelho: a leitura existe e não pode ser regravada.
      const s = await getDoc(ref).catch(() => null);
      if (!s || !s.exists()) throw err;
    }
    st.lidos.add(c.id);
    aoMudarNaoLidos(naoLidos().length);
    render();
  }

  async function confirmarLeitura() {
    const c = st.aberto;
    $("btnCiente").disabled = true;
    try {
      await marcarLido(c);
      renderDetalhe();
      if (ehGestor()) carregarLeituras(c);
    } catch (err) {
      setMsg($("cmMsg"), "Não foi possível confirmar: " + (err.code || err.message), true);
    } finally {
      $("btnCiente").disabled = false;
    }
  }

  /* ---------- gestão: leituras ---------- */
  async function usuariosEmpresa() {
    if (st.usuarios) return st.usuarios;
    const us = await getDocs(query(collection(db, "usuarios"), where("empresaId", "==", st.empresaId)));
    st.usuarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data())).filter((u) => u.ativo === true);
    return st.usuarios;
  }
  async function unidadesEmpresa() {
    if (st.unidades.length) return st.unidades;
    const us = await getDocs(collection(db, "empresas", st.empresaId, "unidades"));
    st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada")
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    return st.unidades;
  }
  /** Quem deve ler: toda a empresa ou quem tem alguma das unidades escolhidas. Gestores não entram na conta. */
  function publicoAlvo(c, usuarios) {
    return usuarios.filter((u) => u.papel !== "admin" && (c.publico === "todos" || (c.destinatarios || []).includes(u.email)));
  }

  async function carregarLeituras(c) {
    const tb = $("tbLeituras");
    tb.textContent = "";
    tb.appendChild(el("tr", {}, [el("td", { colspan: "3", class: "muted", text: "Carregando..." })]));
    try {
      const [ls, usuarios, unidades] = await Promise.all([
        getDocs(collection(db, "empresas", st.empresaId, "comunicados", c.id, "leituras")),
        usuariosEmpresa(), unidadesEmpresa()
      ]);
      if (!st.aberto || st.aberto.id !== c.id) return;
      const leit = new Map(ls.docs.map((d) => [d.id, d.data({ serverTimestamps: "estimate" })]));
      const alvo = publicoAlvo(c, usuarios);
      const nomeUni = (ids) => (ids || []).map((id) => (unidades.find((u) => u.id === id) || {}).nome).filter(Boolean).join(", ") || "—";
      const linhas = alvo.map((u) => ({ nome: u.nome || u.email, email: u.email, unidades: nomeUni(u.unidades), quando: leit.has(u.email) ? leit.get(u.email).quando : null }));
      // Quem leu sem estar na lista (ex.: master) também aparece.
      leit.forEach((l, email) => { if (!linhas.some((x) => x.email === email)) linhas.push({ nome: l.nome || email, email, unidades: "—", quando: l.quando }); });
      linhas.sort((a, b) => (a.quando ? 1 : 0) - (b.quando ? 1 : 0) || String(a.nome).localeCompare(String(b.nome)));
      st.leituras = linhas;
      const leram = alvo.filter((u) => leit.has(u.email)).length;
      $("cmLeitResumo").textContent = leram + " de " + alvo.length + " leram" + (alvo.length ? " (" + Math.round((leram * 100) / alvo.length) + "%)" : "");
      tb.textContent = "";
      if (!linhas.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "3", class: "muted", text: "Ninguém na lista deste comunicado." })]));
      linhas.forEach((l) => tb.appendChild(el("tr", {}, [
        el("td", {}, [el("b", { text: l.nome }), el("span", { class: "muted small", text: l.email })]),
        el("td", { text: l.unidades }),
        el("td", {}, [l.quando ? el("span", { text: dataCurta(l.quando) }) : el("span", { class: "tag tag-novo", text: "Pendente" })])
      ])));
    } catch (err) {
      tb.textContent = "";
      tb.appendChild(el("tr", {}, [el("td", { colspan: "3", class: "muted", text: "Não foi possível carregar as leituras: " + (err.code || err.message) })]));
    }
  }

  function exportarLeituras() {
    const c = st.aberto;
    if (!c || !st.leituras) return;
    const linhas = [["Comunicado", "Pessoa", "E-mail", "Unidades", "Leu em"]];
    st.leituras.forEach((l) => linhas.push([c.titulo, l.nome, l.email, l.unidades, l.quando ? dataCurta(l.quando) : "Pendente"]));
    baixarCsv("leituras-" + c.id + ".csv", linhas);
  }

  /* ---------- gestão: publicar, editar, fixar, arquivar ---------- */
  async function departamentosEmpresa() {
    if (st.deps) return st.deps;
    const s = await getDocs(collection(db, "empresas", st.empresaId, "departamentos")).catch(() => null);
    st.deps = s ? s.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((d) => d.ativo !== false).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
    return st.deps;
  }
  async function perfisEmpresa() {
    if (st.perfis) return st.perfis;
    const s = await getDocs(collection(db, "empresas", st.empresaId, "perfis")).catch(() => null);
    st.perfis = s ? s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
    return st.perfis;
  }
  const marcar = (box, itens, marcados, chave, rotulo) => {
    box.textContent = "";
    itens.forEach((x) => box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: x[chave], checked: (marcados || []).includes(x[chave]) }), " " + rotulo(x)])));
    if (!itens.length) box.appendChild(el("p", { class: "muted small", text: "Nada cadastrado." }));
  };
  const lerBox = (id) => [...$(id).querySelectorAll("input:checked")].map((i) => i.value);
  const isoLocal = (d) => { const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return x.toISOString().slice(0, 16); };

  async function abrirEditor(c, modelo) {
    st.editando = c || null;
    const base = c || modelo || {};
    $("ceTitulo").textContent = c ? (c.status === "rascunho" ? "Continuar rascunho" : "Editar comunicado") : "Novo comunicado";
    $("ceNome").value = base.titulo || "";
    $("ceCategoria").value = base.categoria || "";
    $("ceTexto").value = base.texto || "";
    $("cePublico").value = c ? (c.publico === "unidades" ? "selecao" : c.publico || "todos") : "todos";
    const pendente = !c || c.status === "rascunho" || c.status === "agendado";
    $("ceAgendaBox").hidden = !pendente;
    $("ceAgendar").checked = !!(c && c.status === "agendado");
    $("ceQuando").value = c && c.publicarEm ? isoLocal(tsData(c.publicarEm)) : "";
    $("ceQuando").hidden = !$("ceAgendar").checked;
    $("btnRascunhoCom").hidden = !pendente;
    // Modelos para começar
    const selM = $("ceModelo");
    $("ceModeloBox").hidden = !!c;
    if (!c) {
      selM.textContent = "";
      selM.appendChild(el("option", { value: "", text: "Começar de um modelo..." }));
      carregarModelos().then((ms) => ms.forEach((m) => selM.appendChild(el("option", { value: m.id, text: m.nome })))).catch(() => {});
    }
    $("ceLeitura").checked = c ? !!c.exigeLeitura : true;
    $("ceFixado").checked = c ? !!c.fixado : false;
    $("ceEmail").checked = !c || (c.status === "rascunho" || c.status === "agendado" ? c.avisar !== false : false);
    $("ceEmailBox").hidden = !pendente;
    $("ceAnexos").value = "";
    st.anexosMantidos = c ? (c.anexos || []).slice() : [];
    renderAnexosAtuais();
    const dl = $("ceCategorias");
    dl.textContent = "";
    [...new Set(st.lista.map((x) => x.categoria).filter(Boolean))].sort().forEach((cat) => dl.appendChild(el("option", { value: cat })));
    setMsg($("ceMsg"), "");
    atualizarBotaoPublicar();
    $("dlgComEd").showModal();
    try {
      const [unidades, deps, perfis, usuarios] = await Promise.all([unidadesEmpresa(), departamentosEmpresa(), perfisEmpresa(), usuariosEmpresa()]);
      marcar($("ceUnidades"), unidades, c ? c.unidades : [], "id", (u) => u.nome);
      marcar($("ceDeps"), deps, c ? c.departamentos : [], "id", (d) => d.nome);
      marcar($("cePerfis"), perfis, c ? c.perfis : [], "id", (p) => p.nome);
      marcar($("cePessoas"), usuarios.filter((u) => u.papel !== "admin"), c ? c.pessoas : [], "email", (u) => u.nome || u.email);
    } catch (err) {
      $("ceUnidades").textContent = "Não foi possível carregar as listas.";
    }
    alternarPublico();
  }
  function alternarPublico() { $("ceUnidadesBox").hidden = $("cePublico").value !== "selecao"; }
  function atualizarBotaoPublicar() {
    const c = st.editando, pendente = !c || c.status === "rascunho" || c.status === "agendado";
    $("btnPublicarCom").textContent = !pendente ? "Salvar" : $("ceAgendar").checked ? "Agendar" : "Publicar";
  }
  function renderAnexosAtuais() {
    const box = $("ceAnexosAtuais");
    box.textContent = "";
    st.anexosMantidos.forEach((a, i) => {
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Tirar" });
      rm.addEventListener("click", () => { st.anexosMantidos.splice(i, 1); renderAnexosAtuais(); });
      box.appendChild(el("span", { class: "tag" }, ["📎 " + a.nome + " ", rm]));
    });
    box.hidden = !st.anexosMantidos.length;
  }

  /**
   * E-mails de quem deve ler (feita na hora de salvar): pessoas ligadas às unidades, integrantes dos departamentos,
   * quem tem os perfis escolhidos e as pessoas marcadas uma a uma.
   */
  async function calcularDestinatarios(sel) {
    const usuarios = await usuariosEmpresa();
    const deps = (sel.departamentos || []).length ? await departamentosEmpresa() : [];
    const dosDeps = new Set(deps.filter((d) => (sel.departamentos || []).includes(d.id)).flatMap((d) => d.integrantes || []));
    return usuarios.filter((u) => (u.unidades || []).some((id) => (sel.unidades || []).includes(id))
      || dosDeps.has(u.email) || (u.perfilId && (sel.perfis || []).includes(u.perfilId)) || (sel.pessoas || []).includes(u.email)).map((u) => u.email);
  }

  async function salvar(e, comoRascunho) {
    if (e) e.preventDefault();
    const msg = $("ceMsg");
    const titulo = $("ceNome").value.trim(), texto = $("ceTexto").value.trim(), categoria = $("ceCategoria").value.trim();
    const publico = $("cePublico").value;
    const sel = { unidades: lerBox("ceUnidades"), departamentos: lerBox("ceDeps"), perfis: lerBox("cePerfis"), pessoas: lerBox("cePessoas") };
    const uniIds = sel.unidades;
    const arquivos = [...$("ceAnexos").files];
    const pendente = !st.editando || ["rascunho", "agendado"].includes(st.editando.status);
    const agendar = pendente && !comoRascunho && $("ceAgendar").checked;
    let publicarEm = null;
    if (!titulo) return setMsg(msg, "Escreva o título.", true);
    if (!comoRascunho) {
      if (!texto && !arquivos.length && !st.anexosMantidos.length) return setMsg(msg, "Escreva o texto ou anexe um arquivo.", true);
      if (publico === "selecao" && !Object.values(sel).some((l) => l.length)) return setMsg(msg, "Marque pelo menos uma unidade, departamento, perfil ou pessoa.", true);
      if (agendar) {
        if (!$("ceQuando").value) return setMsg(msg, "Escolha a data e a hora da publicação.", true);
        publicarEm = new Date($("ceQuando").value);
        if (publicarEm.getTime() < Date.now() + 5 * 60000) return setMsg(msg, "Agende para pelo menos 5 minutos a partir de agora (ou desmarque o agendamento para publicar já).", true);
      }
    }
    if (arquivos.some((a) => a.size > MAX_ANEXO && !/^image\//.test(a.type || ""))) return setMsg(msg, "Cada anexo pode ter até 10 MB.", true);
    $("btnPublicarCom").disabled = true;
    setMsg(msg, "Salvando...");
    try {
      const unidades = await unidadesEmpresa();
      const destinatarios = publico === "selecao" ? await calcularDestinatarios(sel) : [];
      const escolha = (l) => (publico === "selecao" ? l : []);
      const dados = {
        titulo, texto, categoria, publico,
        unidades: escolha(uniIds), departamentos: escolha(sel.departamentos), perfis: escolha(sel.perfis), pessoas: escolha(sel.pessoas),
        unidadesNomes: escolha(uniIds).map((id) => (unidades.find((u) => u.id === id) || {}).nome || id),
        destinatarios, exigeLeitura: $("ceLeitura").checked, fixado: $("ceFixado").checked,
        atualizadoEm: serverTimestamp()
      };
      const novoStatus = comoRascunho ? "rascunho" : agendar ? "agendado" : "publicado";
      if (pendente) {
        dados.avisar = $("ceEmail").checked;
        dados.publicarEm = publicarEm ? Timestamp.fromDate(publicarEm) : null;
        dados.status = novoStatus;
        if (novoStatus === "publicado") dados.publicadoEm = serverTimestamp();
        else dados.publicadoEm = null;
      }
      let id;
      if (st.editando) {
        id = st.editando.id;
        if (!pendente) dados.status = st.editando.status || "publicado";
        dados.anexos = st.anexosMantidos.slice();
        await updateDoc(doc(db, "empresas", st.empresaId, "comunicados", id), dados);
      } else {
        Object.assign(dados, { autor: { email: estado.email, nome: euNome() }, criadoEm: serverTimestamp(), anexos: [] });
        const ref = await addDoc(colCom(), dados);
        id = ref.id;
      }
      if (arquivos.length) {
        const novos = await enviarAnexos(id, arquivos, msg);
        await updateDoc(doc(db, "empresas", st.empresaId, "comunicados", id), { anexos: (dados.anexos || []).concat(novos), status: dados.status });
      }
      let aviso = "";
      if (pendente && dados.status === "publicado" && $("ceEmail").checked) {
        setMsg(msg, "Avisando por e-mail...");
        const r = await avisarPorEmail(id);
        aviso = r && r.enviados ? " " + r.enviados + " e-mail(s) enviado(s)." : "";
      }
      $("dlgComEd").close();
      const txt = { rascunho: "Rascunho salvo.", agendado: "Comunicado agendado para " + (publicarEm ? publicarEm.toLocaleString("pt-BR") : "") + ". O robô publica na hora marcada (com até 15 minutos de diferença).", publicado: pendente ? "Comunicado publicado." : "Comunicado atualizado." };
      setMsg($("coMsg"), txt[dados.status] + aviso
        + (publico === "selecao" && !destinatarios.length && !comoRascunho ? " Atenção: ninguém está nos grupos escolhidos." : ""));
      if (dados.status !== "publicado" && ehGestor()) { st.aba = "enviados"; render(); $("coSituacao").value = dados.status; render(); }
      if (st.aberto && st.aberto.id === id && $("dlgCom").open) {
        const c = st.lista.find((x) => x.id === id);
        if (c) { st.aberto = c; renderDetalhe(); carregarLeituras(c); }
      }
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally {
      $("btnPublicarCom").disabled = false;
    }
  }

  async function alterar(campos, okTxt) {
    const c = st.aberto;
    try {
      await updateDoc(doc(db, "empresas", st.empresaId, "comunicados", c.id), Object.assign({ status: c.status, publico: c.publico, atualizadoEm: serverTimestamp() }, campos));
      Object.assign(c, campos);
      renderDetalhe();
      render();
      setMsg($("cmMsg"), okTxt);
    } catch (err) {
      setMsg($("cmMsg"), "Não foi possível alterar: " + (err.code || err.message), true);
    }
  }
  async function atualizarDestinatarios() {
    const c = st.aberto;
    st.usuarios = null;
    const destinatarios = await calcularDestinatarios({ unidades: c.unidades || [], departamentos: c.departamentos || [], perfis: c.perfis || [], pessoas: c.pessoas || [] });
    await alterar({ destinatarios }, "Lista atualizada: " + destinatarios.length + " pessoa(s) nos grupos escolhidos.");
    carregarLeituras(c);
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    ["coBusca", "coCategoria", "coSituacao", "coPeriodo", "coAutor"].forEach((id) => $(id).addEventListener(id === "coBusca" ? "input" : "change", render));
    document.querySelectorAll("#coAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; st.dia = ""; render(); }));
    $("btnCoCal").addEventListener("click", () => { st.calendario = !st.calendario; $("btnCoCal").classList.toggle("on", st.calendario); if (!st.calendario) st.dia = ""; render(); });
    $("ceAgendar").addEventListener("change", () => { $("ceQuando").hidden = !$("ceAgendar").checked; atualizarBotaoPublicar(); });
    $("btnRascunhoCom").addEventListener("click", () => salvar(null, true));
    $("btnModeloCom").addEventListener("click", salvarComoModelo);
    $("ceModelo").addEventListener("change", () => {
      const m = st.modelos.find((x) => x.id === $("ceModelo").value);
      if (!m) return;
      $("ceNome").value = m.titulo || ""; $("ceCategoria").value = m.categoria || ""; $("ceTexto").value = m.texto || "";
    });
    $("coEmpresa").addEventListener("change", () => { trocarEmpresa($("coEmpresa").value); render(); });
    $("btnNovoCom").addEventListener("click", () => abrirEditor(null));
    $("cePublico").addEventListener("change", alternarPublico);
    $("ceTodas").addEventListener("click", () => $("ceUnidades").querySelectorAll("input").forEach((i) => { i.checked = true; }));
    $("ceNenhuma").addEventListener("click", () => $("ceUnidadesBox").querySelectorAll("input").forEach((i) => { i.checked = false; }));
    $("formCom").addEventListener("submit", salvar);
    $("btnCiente").addEventListener("click", confirmarLeitura);
    $("btnComEditar").addEventListener("click", () => abrirEditor(st.aberto));
    $("btnComFixar").addEventListener("click", () => alterar({ fixado: !st.aberto.fixado }, st.aberto.fixado ? "Desafixado." : "Fixado no topo."));
    $("btnComArquivar").addEventListener("click", () => {
      const arquivar = st.aberto.status !== "arquivado";
      alterar({ status: arquivar ? "arquivado" : "publicado" }, arquivar ? "Arquivado: ninguém além da gestão vê mais." : "Publicado de novo.");
    });
    $("btnComDest").addEventListener("click", () => atualizarDestinatarios().catch((err) => setMsg($("cmMsg"), err.message, true)));
    $("btnComCsv").addEventListener("click", exportarLeituras);
    $("dlgCom").addEventListener("close", () => { st.aberto = null; });
  }

  return { iniciar, entrar, sair };
}
