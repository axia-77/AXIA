// Área do cliente Axia: módulo de Comunicados (Etapa 5).
//
// Firestore:
//   empresas/{e}/comunicados/{id} -> { titulo, texto, categoria, autor: { email, nome }, publicadoEm, atualizadoEm,
//                                       status: "publicado" | "arquivado", publico: "todos" | "unidades",
//                                       unidades: [ids], unidadesNomes: [nomes], destinatarios: [emails],
//                                       exigeLeitura, fixado, anexos: [{ id, nome, tipo, tamanho }], avisadoEm? }
//     /leituras/{email}            -> { email, nome, quando }
// Quem publica: master da empresa e administrador Axia. Quem lê: toda a empresa (publico "todos") ou as pessoas
// das unidades escolhidas (gravadas em "destinatarios" na hora de publicar; "Atualizar destinatários" refaz a lista).
// Anexos: arquivos privados no Google Drive, enviados e baixados pelo robô Axia Monitor (acao "anexo", alvo "comunicado").

const MAX_ANEXO = 10 * 1024 * 1024;

export function criarComunicados(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl, aoMudarNaoLidos } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp } = fs;

  const st = {
    empresaId: "", empresas: [], lista: [], lidos: new Set(), iniciado: false, eventos: false,
    unsubs: [], aberto: null, editando: null, unidades: [], usuarios: null, previas: new Map(), abrirAoCarregar: "",
    conferidos: new Set(), anexosMantidos: [], leituras: null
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
    document.querySelectorAll("#coSituacao [data-gestor]").forEach((o) => { o.hidden = !ehGestor(); o.disabled = !ehGestor(); });
    render();
    abrirPendente();
  }

  function trocarEmpresa(id) {
    st.empresaId = id;
    st.lidos = new Set(); st.conferidos = new Set();
    st.unidades = []; st.usuarios = null;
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

  function filtrados() {
    const sit = $("coSituacao").value, cat = $("coCategoria").value, busca = $("coBusca").value.trim().toLowerCase();
    return st.lista.filter((c) => {
      if (sit === "arquivado") { if (c.status !== "arquivado") return false; }
      else if (c.status !== "publicado") return false;
      if (sit === "naolidos" && (st.lidos.has(c.id) || !ehParaMim(c))) return false;
      if (cat && c.categoria !== cat) return false;
      if (busca && !(String(c.titulo) + " " + String(c.texto) + " " + String(c.categoria || "")).toLowerCase().includes(busca)) return false;
      return true;
    }).sort((a, b) => (b.fixado ? 1 : 0) - (a.fixado ? 1 : 0) || (tsData(b.publicadoEm) || 0) - (tsData(a.publicadoEm) || 0));
  }

  function publicoTexto(c) {
    if (c.publico === "todos") return "Toda a empresa";
    const n = (c.unidadesNomes || []).length;
    return n === 1 ? c.unidadesNomes[0] : n + " unidades";
  }

  function render() {
    if (!$("coLista")) return;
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
      const lido = st.lidos.has(c.id) || !ehParaMim(c);
      const tags = [];
      if (c.fixado) tags.push(el("span", { class: "tag tag-fix", text: "Fixado" }));
      if (c.categoria) tags.push(el("span", { class: "tag", text: c.categoria }));
      if (!lido) tags.push(el("span", { class: "tag tag-novo", text: c.exigeLeitura ? "Confirmar leitura" : "Não lido" }));
      if ((c.anexos || []).length) tags.push(el("span", { class: "tag", text: "📎 " + c.anexos.length }));
      const resumo = String(c.texto || "").replace(/\s+/g, " ").slice(0, 180);
      const card = el("button", { type: "button", class: "p-card co-item" + (lido ? "" : " nao-lido") }, [
        el("div", { class: "co-item-top" }, [el("div", { class: "tags" }, tags), el("span", { class: "muted small", text: dataCurta(c.publicadoEm) })]),
        el("b", { class: "co-tit", text: c.titulo }),
        resumo ? el("span", { class: "co-res", text: resumo + (String(c.texto || "").length > 180 ? "…" : "") }) : null,
        el("span", { class: "muted small", text: (c.autor ? c.autor.nome : "—") + " · " + publicoTexto(c) })
      ]);
      card.addEventListener("click", () => abrirComunicado(c.id));
      box.appendChild(card);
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
    if (ehGestor()) carregarLeituras(c);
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
      $("btnComDest").hidden = c.publico !== "unidades" || c.status !== "publicado";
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
  async function abrirEditor(c) {
    st.editando = c || null;
    $("ceTitulo").textContent = c ? "Editar comunicado" : "Novo comunicado";
    $("ceNome").value = c ? c.titulo || "" : "";
    $("ceCategoria").value = c ? c.categoria || "" : "";
    $("ceTexto").value = c ? c.texto || "" : "";
    $("cePublico").value = c ? c.publico || "todos" : "todos";
    $("ceLeitura").checked = c ? !!c.exigeLeitura : true;
    $("ceFixado").checked = c ? !!c.fixado : false;
    $("ceEmail").checked = !c;
    $("ceEmailBox").hidden = !!c;
    $("ceAnexos").value = "";
    st.anexosMantidos = c ? (c.anexos || []).slice() : [];
    renderAnexosAtuais();
    const dl = $("ceCategorias");
    dl.textContent = "";
    [...new Set(st.lista.map((x) => x.categoria).filter(Boolean))].sort().forEach((cat) => dl.appendChild(el("option", { value: cat })));
    setMsg($("ceMsg"), "");
    $("btnPublicarCom").textContent = c ? "Salvar" : "Publicar";
    const box = $("ceUnidades");
    box.textContent = "";
    $("dlgComEd").showModal();
    try {
      const unidades = await unidadesEmpresa();
      const marcadas = c ? c.unidades || [] : [];
      unidades.forEach((u) => box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: u.id, checked: marcadas.includes(u.id) }), " " + u.nome])));
      if (!unidades.length) box.appendChild(el("p", { class: "muted small", text: "Esta empresa ainda não tem unidades cadastradas (Configurações → Unidades)." }));
    } catch (err) {
      box.appendChild(el("p", { class: "muted small", text: "Não foi possível carregar as unidades." }));
    }
    alternarPublico();
  }
  function alternarPublico() { $("ceUnidadesBox").hidden = $("cePublico").value !== "unidades"; }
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

  /** Lista de e-mails de quem tem alguma das unidades escolhidas (feita na hora de publicar). */
  async function calcularDestinatarios(unidadesIds) {
    const usuarios = await usuariosEmpresa();
    return usuarios.filter((u) => (u.unidades || []).some((id) => unidadesIds.includes(id))).map((u) => u.email);
  }

  async function salvar(e) {
    e.preventDefault();
    const msg = $("ceMsg");
    const titulo = $("ceNome").value.trim(), texto = $("ceTexto").value.trim(), categoria = $("ceCategoria").value.trim();
    const publico = $("cePublico").value;
    const uniIds = [...$("ceUnidades").querySelectorAll("input:checked")].map((i) => i.value);
    const arquivos = [...$("ceAnexos").files];
    if (!titulo) return setMsg(msg, "Escreva o título.", true);
    if (!texto && !arquivos.length && !st.anexosMantidos.length) return setMsg(msg, "Escreva o texto ou anexe um arquivo.", true);
    if (publico === "unidades" && !uniIds.length) return setMsg(msg, "Marque pelo menos uma unidade.", true);
    if (arquivos.some((a) => a.size > MAX_ANEXO && !/^image\//.test(a.type || ""))) return setMsg(msg, "Cada anexo pode ter até 10 MB.", true);
    $("btnPublicarCom").disabled = true;
    setMsg(msg, "Salvando...");
    try {
      const unidades = await unidadesEmpresa();
      const destinatarios = publico === "unidades" ? await calcularDestinatarios(uniIds) : [];
      const dados = {
        titulo, texto, categoria, publico,
        unidades: publico === "unidades" ? uniIds : [],
        unidadesNomes: publico === "unidades" ? uniIds.map((id) => (unidades.find((u) => u.id === id) || {}).nome || id) : [],
        destinatarios, exigeLeitura: $("ceLeitura").checked, fixado: $("ceFixado").checked,
        atualizadoEm: serverTimestamp()
      };
      let id;
      if (st.editando) {
        id = st.editando.id;
        dados.status = st.editando.status || "publicado";
        dados.anexos = st.anexosMantidos.slice();
        await updateDoc(doc(db, "empresas", st.empresaId, "comunicados", id), dados);
      } else {
        Object.assign(dados, { status: "publicado", autor: { email: estado.email, nome: euNome() }, publicadoEm: serverTimestamp(), anexos: [] });
        const ref = await addDoc(colCom(), dados);
        id = ref.id;
      }
      if (arquivos.length) {
        const novos = await enviarAnexos(id, arquivos, msg);
        await updateDoc(doc(db, "empresas", st.empresaId, "comunicados", id), { anexos: (dados.anexos || []).concat(novos), status: dados.status });
      }
      let aviso = "";
      if (!st.editando && $("ceEmail").checked) {
        setMsg(msg, "Avisando por e-mail...");
        const r = await avisarPorEmail(id);
        aviso = r && r.enviados ? " " + r.enviados + " e-mail(s) enviado(s)." : "";
      }
      $("dlgComEd").close();
      setMsg($("coMsg"), (st.editando ? "Comunicado atualizado." : "Comunicado publicado.") + aviso
        + (publico === "unidades" && !destinatarios.length ? " Atenção: ninguém está ligado às unidades escolhidas." : ""));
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
    const destinatarios = await calcularDestinatarios(c.unidades || []);
    await alterar({ destinatarios }, "Lista atualizada: " + destinatarios.length + " pessoa(s) das unidades escolhidas.");
    carregarLeituras(c);
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    ["coBusca", "coCategoria", "coSituacao"].forEach((id) => $(id).addEventListener(id === "coBusca" ? "input" : "change", render));
    $("coEmpresa").addEventListener("change", () => { trocarEmpresa($("coEmpresa").value); render(); });
    $("btnNovoCom").addEventListener("click", () => abrirEditor(null));
    $("cePublico").addEventListener("change", alternarPublico);
    $("ceTodas").addEventListener("click", () => $("ceUnidades").querySelectorAll("input").forEach((i) => { i.checked = true; }));
    $("ceNenhuma").addEventListener("click", () => $("ceUnidades").querySelectorAll("input").forEach((i) => { i.checked = false; }));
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
