// Portal Axia (Etapa A3): Suporte Axia (chamados dos clientes para a equipe Axia), Avisos da Axia e contatos do site.
//
// Firestore (na raiz, porque cruzam empresas):
//   suporte/{id}            -> { numero, empresaId, empresaNome, sistemaId, sistemaNome, tipo, impacto, titulo, descricao,
//                                status: "novo" | "andamento" | "aguard_cliente" | "resolvido" | "concluido",
//                                solicitante: { email, nome }, responsavel: { email, nome } | null,
//                                criadoEm, atualizadoEm, ultimaMsgEm, ultimaMsgDe: "cliente" | "axia" }
//     /mensagens/{id}       -> { autor: { email, nome }, axia: bool, texto, anexos: [anexo], quando }
//   suporteContador/geral   -> { valor }
//   avisosAxia/{id}         -> { titulo, texto, categoria, alvo: "todas" | "empresas", empresas: [ids], empresasNomes, autor, publicadoEm }
//   leads/{id}              -> contatos do formulário do site (gravados pelo robô; só a Axia lê)
// Avisos por e-mail e celular: robô Axia Monitor (acao "suporte"). Anexos: robô (acao "anexo", alvo "suporte").

const STATUS = { novo: "Novo", andamento: "Em andamento", aguard_cliente: "Aguardando você", resolvido: "Resolvido", concluido: "Concluído" };
const STATUS_AXIA = { novo: "Novo", andamento: "Em andamento", aguard_cliente: "Aguardando cliente", resolvido: "Resolvido", concluido: "Concluído" };
const CLASSE = { novo: "b-lento", andamento: "b-ok", aguard_cliente: "b-impl", resolvido: "b-sem-dados", concluido: "b-sem-dados" };
const TIPOS = ["Erro / correção", "Melhoria", "Dúvida", "Acesso / senha", "Outro"];
const IMPACTOS = ["Baixo", "Médio", "Alto: parou a operação"];
const CATEGORIAS = ["Novidade", "Manutenção programada", "Importante"];
const LEAD_STATUS = { novo: "Novo", contato: "Em contato", convertido: "Virou cliente", descartado: "Descartado" };
const MAX_ANEXO = 10 * 1024 * 1024;
const abertos = (c) => !["resolvido", "concluido"].includes(c.status);

export function criarSuporte(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, roboUrl } = ctx;
  const { doc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy, serverTimestamp, runTransaction } = fs;
  const st = { iniciado: false, aba: "chamados", lista: [], leads: [], unsubs: [], unsubMsg: null, aberto: null, msgs: [], filtro: { status: "abertos", empresa: "" }, novosArq: [], respArq: [], empresas: [] };
  const admin = () => estado.admin;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;

  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ idToken }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha no robô.");
    return j;
  }
  const avisar = (id, evento, trecho) => robo({ acao: "suporte", suporteId: id, evento, trecho: trecho || "" }).catch(() => {});
  const lerBase64 = (a) => new Promise((ok, erro) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = () => erro(new Error("Não foi possível ler " + a.name)); fr.readAsDataURL(a); });
  async function enviarArquivos(id, arquivos) {
    const out = [];
    for (const a of arquivos) {
      if (a.size > MAX_ANEXO) throw new Error(a.name + " é maior que 10 MB.");
      const j = await robo({ acao: "anexo", alvo: "suporte", op: "enviar", suporteId: id, empresaId: estado.empresa.id, nome: a.name, tipo: a.type || "application/octet-stream", dados: await lerBase64(a) });
      out.push(j.anexo);
    }
    return out;
  }
  async function baixar(id, a) {
    const c = st.lista.find((x) => x.id === id);
    const j = await robo({ acao: "anexo", alvo: "suporte", op: "baixar", suporteId: id, empresaId: (c && c.empresaId) || estado.empresa.id, arquivoId: a.id });
    const bin = atob(j.dados), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: j.tipo || "application/octet-stream" }));
    const lk = el("a", { href: url, download: j.nome || a.nome, target: "_blank" });
    document.body.appendChild(lk); lk.click(); lk.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  }

  /* ---------- entrada ---------- */
  async function entrar(params) {
    params = params || {};
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      const q = admin() ? collection(db, "suporte") : query(collection(db, "suporte"), where("empresaId", "==", estado.empresa.id));
      st.unsubs.push(onSnapshot(q, (s) => {
        st.lista = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" }))).sort((a, b) => (b.numero || 0) - (a.numero || 0));
        contar(); render();
        if (st.aberto) { const n = st.lista.find((x) => x.id === st.aberto.id); if (n) { st.aberto = n; renderDetalhe(); } }
        if (st.pendente) { const p = st.lista.find((x) => x.id === st.pendente); if (p) { st.pendente = null; abrir(p.id); } }
      }, (err) => setMsg($("spMsg"), "Não foi possível carregar o suporte: " + (err.code || err.message), true)));
      if (admin()) {
        st.unsubs.push(onSnapshot(query(collection(db, "leads"), orderBy("recebidoEm", "desc")), (s) => {
          st.leads = s.docs.map((d) => Object.assign({ id: d.id }, d.data()));
          contar(); if (st.aba === "leads") render();
        }, () => {}));
        getDocs(collection(db, "empresas")).then((es) => { st.empresas = es.docs.map((d) => ({ id: d.id, nome: d.data().nome || d.id })).sort((a, b) => a.nome.localeCompare(b.nome)); render(); }).catch(() => {});
      }
    }
    document.querySelectorAll("#spAbas [data-admin]").forEach((b) => { b.hidden = !admin(); });
    if (params.id) st.pendente = params.id;
    render();
  }
  function sair() { st.unsubs.forEach((u) => u()); st.unsubs = []; if (st.unsubMsg) st.unsubMsg(); st.unsubMsg = null; st.iniciado = false; st.lista = []; st.leads = []; }
  /** Número no menu: para o cliente, chamados aguardando ele; para a Axia, chamados novos ou com mensagem do cliente + contatos novos. */
  function contar() {
    const n = admin()
      ? st.lista.filter((c) => c.status === "novo" || (abertos(c) && c.ultimaMsgDe === "cliente")).length + st.leads.filter((l) => l.status === "novo").length
      : st.lista.filter((c) => c.status === "aguard_cliente" || c.status === "resolvido").length;
    const b = $("cntSuporte"); if (b) { b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); }
  }

  /* ---------- lista ---------- */
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#spAbas .cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const box = $("spConteudo");
    box.textContent = "";
    if (st.aba === "leads") return renderLeads(box);
    const barra = el("div", { class: "row-btns iv-barra" });
    if (!admin()) { const n = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Abrir chamado para a Axia" }); n.addEventListener("click", abrirNovo); barra.appendChild(n); }
    const sel = el("select", { "aria-label": "Situação" });
    [["abertos", "Em aberto"], ["todos", "Todos"]].concat(Object.entries(admin() ? STATUS_AXIA : STATUS)).forEach(([v, t]) => sel.appendChild(el("option", { value: v, text: t })));
    sel.value = st.filtro.status;
    sel.addEventListener("change", () => { st.filtro.status = sel.value; render(); });
    barra.appendChild(sel);
    if (admin() && st.empresas.length) {
      const se = el("select", { "aria-label": "Cliente" });
      se.appendChild(el("option", { value: "", text: "Todos os clientes" }));
      st.empresas.forEach((e) => se.appendChild(el("option", { value: e.id, text: e.nome })));
      se.value = st.filtro.empresa;
      se.addEventListener("change", () => { st.filtro.empresa = se.value; render(); });
      barra.appendChild(se);
    }
    box.appendChild(barra);
    const f = st.filtro;
    // Para o cliente, "Em aberto" inclui o que a Axia resolveu e espera a confirmação dele.
    const emAberto = (c) => (admin() ? abertos(c) : c.status !== "concluido");
    const lista = st.lista.filter((c) => (f.status === "todos" || (f.status === "abertos" ? emAberto(c) : c.status === f.status)) && (!f.empresa || c.empresaId === f.empresa));
    if (!lista.length) {
      box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.lista.length ? "Nenhum chamado com esse filtro." : admin() ? "Nenhum chamado de cliente ainda." : "Precisa de ajuda com algum sistema da Axia? Abra um chamado: correções, melhorias, dúvidas ou acessos." })]));
      return;
    }
    const tb = el("tbody");
    lista.forEach((c) => {
      const novaMsg = admin() ? abertos(c) && c.ultimaMsgDe === "cliente" : c.ultimaMsgDe === "axia" && abertos(c);
      const tr = el("tr", { class: "iv-linha" + (abertos(c) ? "" : " off") }, [
        el("td", {}, [el("b", { text: "#" + c.numero }), el("span", { class: "muted small", text: dataCurta(c.criadoEm) })]),
        el("td", {}, [el("b", { text: c.titulo }), el("span", { class: "muted small", text: [admin() ? c.empresaNome : "", c.sistemaNome, c.tipo].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("span", { class: "badge " + (CLASSE[c.status] || "b-sem-dados"), text: (admin() ? STATUS_AXIA : STATUS)[c.status] || c.status }),
          novaMsg ? el("span", { class: "badge b-ok", style: "margin-left:4px", text: "nova mensagem" }) : null])
      ]);
      tr.addEventListener("click", () => abrir(c.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table sp-tabela" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Chamado" }), el("th", { text: "Assunto" }), el("th", { text: "Situação" })])]), tb])]));
  }
  function renderLeads(box) {
    if (!st.leads.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhum contato pelo formulário do site ainda." })])); return; }
    const tb = el("tbody");
    st.leads.forEach((l) => {
      const sel = el("select", { "aria-label": "Situação do contato" });
      Object.entries(LEAD_STATUS).forEach(([v, t]) => sel.appendChild(el("option", { value: v, text: t })));
      sel.value = l.status || "novo";
      sel.addEventListener("change", () => updateDoc(doc(db, "leads", l.id), { status: sel.value, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }).catch((err) => setMsg($("spMsg"), err.message, true)));
      const wa = String(l.telefone || "").replace(/\D/g, "");
      tb.appendChild(el("tr", { class: l.status === "descartado" ? "off" : "" }, [
        el("td", {}, [el("b", { text: l.nome }), el("span", { class: "muted small", text: dataCurta(l.recebidoEm) + (l.empresa ? " · " + l.empresa : "") + (l.cidade ? " · " + l.cidade : "") })]),
        el("td", {}, [el("b", { text: l.interesse || "" }), el("p", { class: "pre small", text: l.mensagem || "" })]),
        el("td", {}, [el("a", { href: "mailto:" + l.email, class: "lnk-btn", text: l.email }), wa ? el("a", { href: "https://wa.me/" + (wa.length <= 11 ? "55" + wa : wa), target: "_blank", rel: "noopener", class: "lnk-btn", style: "display:block", text: "WhatsApp " + l.telefone }) : null]),
        el("td", {}, [sel])
      ]));
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Contato" }), el("th", { text: "Mensagem" }), el("th", { text: "Responder" }), el("th", { text: "Situação" })])]), tb])]));
  }

  /* ---------- novo chamado ---------- */
  function abrirNovo() {
    const ss = $("sp_sistema");
    ss.textContent = "";
    ss.appendChild(el("option", { value: "", text: "Geral / portal" }));
    (estado.sistemas || []).forEach((s) => ss.appendChild(el("option", { value: s.id, text: s.nome })));
    const opc = (id, itens) => { const s = $(id); s.textContent = ""; itens.forEach((i) => s.appendChild(el("option", { value: i, text: i }))); };
    opc("sp_tipo", TIPOS); opc("sp_impacto", IMPACTOS);
    $("sp_impacto").value = "Médio";
    $("sp_titulo").value = ""; $("sp_descricao").value = ""; $("sp_anexos").value = "";
    setMsg($("spNovoMsg"), "");
    $("dlgSuporteNovo").showModal();
  }
  async function criar(e) {
    e.preventDefault();
    const msg = $("spNovoMsg"), btn = $("btnSpCriar");
    const titulo = $("sp_titulo").value.trim(), descricao = $("sp_descricao").value.trim();
    if (!titulo || !descricao) return setMsg(msg, "Preencha o título e a descrição.", true);
    const sis = (estado.sistemas || []).find((s) => s.id === $("sp_sistema").value);
    btn.disabled = true;
    try {
      const ref = doc(db, "suporteContador", "geral");
      const numero = await runTransaction(db, async (tx) => { const s = await tx.get(ref); const v = s.exists() ? (s.data().valor || 0) + 1 : 1; tx.set(ref, { valor: v }); return v; });
      const id = "sup-" + String(numero).padStart(6, "0");
      const agora = serverTimestamp();
      await setDoc(doc(db, "suporte", id), {
        numero, empresaId: estado.empresa.id, empresaNome: estado.empresa.nome || estado.empresa.id, sistemaId: sis ? sis.id : "", sistemaNome: sis ? sis.nome : "Geral / portal",
        tipo: $("sp_tipo").value, impacto: $("sp_impacto").value, titulo: titulo.slice(0, 150), descricao: descricao.slice(0, 5000), status: "novo",
        solicitante: { email: estado.email, nome: euNome() }, responsavel: null, criadoEm: agora, atualizadoEm: agora, ultimaMsgEm: agora, ultimaMsgDe: "cliente"
      });
      const arqs = [...$("sp_anexos").files];
      if (arqs.length) {
        setMsg(msg, "Enviando anexos...");
        const anexos = await enviarArquivos(id, arqs);
        await addDoc(collection(db, "suporte", id, "mensagens"), { autor: { email: estado.email, nome: euNome() }, axia: false, texto: "Anexos do chamado", anexos, quando: serverTimestamp() });
      }
      avisar(id, "novo", descricao);
      $("dlgSuporteNovo").close();
      setMsg($("spMsg"), "Chamado #" + numero + " aberto. A equipe Axia foi avisada.");
      st.pendente = id;
    } catch (err) { setMsg(msg, "Não foi possível abrir: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- detalhe ---------- */
  function abrir(id) {
    const c = st.lista.find((x) => x.id === id);
    if (!c) { st.pendente = id; return; }
    st.aberto = c;
    if (st.unsubMsg) st.unsubMsg();
    st.unsubMsg = onSnapshot(query(collection(db, "suporte", id, "mensagens"), orderBy("quando", "asc")), (s) => { st.msgs = s.docs.map((d) => d.data({ serverTimestamps: "estimate" })); renderConversa(); },
      (err) => setMsg($("spDetMsg"), "Conversa indisponível: " + (err.code || err.message), true));
    $("sp_resp").value = ""; $("sp_respAnexos").value = "";
    setMsg($("spDetMsg"), "");
    renderDetalhe();
    if (!$("dlgSuporte").open) $("dlgSuporte").showModal();
  }
  function renderDetalhe() {
    const c = st.aberto;
    $("spDetNum").textContent = "Suporte Axia #" + c.numero;
    $("spDetTitulo").textContent = c.titulo;
    const info = $("spDetInfo");
    info.textContent = "";
    const l = (t, v) => v && info.appendChild(el("div", {}, [el("dt", { text: t }), el("dd", { text: v })]));
    if (admin()) l("Cliente", c.empresaNome);
    l("Sistema", c.sistemaNome); l("Tipo", c.tipo); l("Impacto", c.impacto); l("Aberto por", c.solicitante && c.solicitante.nome);
    l("Aberto em", dataCurta(c.criadoEm)); l("Situação", (admin() ? STATUS_AXIA : STATUS)[c.status]); l("Com", c.responsavel ? c.responsavel.nome : "Fila da Axia");
    $("spDetDesc").textContent = c.descricao || "";
    const acoes = $("spDetAcoes");
    acoes.textContent = "";
    if (admin()) {
      if (!c.responsavel || c.responsavel.email !== estado.email) {
        const a = el("button", { type: "button", class: "pill-btn btn-primary", text: "Assumir" });
        a.addEventListener("click", () => mudar({ responsavel: { email: estado.email, nome: euNome() }, status: c.status === "novo" ? "andamento" : c.status }, "Chamado assumido por " + euNome()));
        acoes.appendChild(a);
      }
      const s = el("select", { "aria-label": "Mudar situação" });
      s.appendChild(el("option", { value: "", text: "Mudar situação..." }));
      Object.entries(STATUS_AXIA).filter(([v]) => v !== c.status && v !== "novo").forEach(([v, t]) => s.appendChild(el("option", { value: v, text: t })));
      s.addEventListener("change", () => s.value && mudar({ status: s.value }, "Situação: " + STATUS_AXIA[s.value], true));
      acoes.appendChild(s);
    } else if (abertos(c) || c.status === "resolvido") {
      if (c.status === "resolvido") {
        const ok = el("button", { type: "button", class: "pill-btn btn-primary", text: "Confirmar que foi resolvido" });
        ok.addEventListener("click", () => mudar({ status: "concluido" }, "Cliente confirmou a solução"));
        acoes.appendChild(ok);
      } else {
        const fim = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Não preciso mais" });
        fim.addEventListener("click", () => mudar({ status: "concluido" }, "Cliente encerrou o chamado"));
        acoes.appendChild(fim);
      }
    }
    $("formSpResp").hidden = c.status === "concluido";
  }
  async function mudar(campos, texto, avisarCliente) {
    const c = st.aberto;
    try {
      await updateDoc(doc(db, "suporte", c.id), Object.assign({}, campos, { atualizadoEm: serverTimestamp() }));
      await addDoc(collection(db, "suporte", c.id, "mensagens"), { tipo: "evento", autor: { email: estado.email, nome: euNome() }, axia: admin(), texto, quando: serverTimestamp() });
      if (admin() && avisarCliente) avisar(c.id, "status");
    } catch (err) { setMsg($("spDetMsg"), "Não foi possível: " + (err.code || err.message), true); }
  }
  function renderConversa() {
    const box = $("spConversa");
    box.textContent = "";
    st.msgs.forEach((m) => {
      if (m.tipo === "evento") { box.appendChild(el("div", { class: "msg-ev", text: m.texto + " · " + dataCurta(m.quando) })); return; }
      const eu = m.autor && m.autor.email === estado.email;
      const b = el("div", { class: "msg-b" + (eu ? " eu" : "") }, [
        el("span", { class: "quem" }, [(m.autor ? m.autor.nome : "—") + (m.axia ? " · Axia" : ""), el("span", { class: "quando", text: dataCurta(m.quando) })]),
        m.texto ? el("p", { text: m.texto }) : null
      ]);
      if (m.anexos && m.anexos.length) {
        const ax = el("div", { class: "anx" });
        m.anexos.forEach((a) => { const bt = el("button", { type: "button", class: "pill-btn btn-ghost", text: "📎 " + a.nome }); bt.addEventListener("click", () => baixar(st.aberto.id, a).catch((err) => setMsg($("spDetMsg"), err.message, true))); ax.appendChild(bt); });
        b.appendChild(ax);
      }
      box.appendChild(b);
    });
    box.scrollTop = box.scrollHeight;
  }
  async function responder(e) {
    e.preventDefault();
    const c = st.aberto, texto = $("sp_resp").value.trim(), arqs = [...$("sp_respAnexos").files];
    if (!texto && !arqs.length) return;
    const btn = $("btnSpResp");
    btn.disabled = true;
    try {
      const anexos = arqs.length ? await enviarArquivos(c.id, arqs) : [];
      await addDoc(collection(db, "suporte", c.id, "mensagens"), { autor: { email: estado.email, nome: euNome() }, axia: admin(), texto: texto.slice(0, 5000), anexos, quando: serverTimestamp() });
      const campos = { ultimaMsgEm: serverTimestamp(), ultimaMsgDe: admin() ? "axia" : "cliente", atualizadoEm: serverTimestamp() };
      if (!admin() && ["aguard_cliente", "resolvido"].includes(c.status)) campos.status = "andamento";
      await updateDoc(doc(db, "suporte", c.id), campos);
      avisar(c.id, "mensagem", texto);
      $("sp_resp").value = ""; $("sp_respAnexos").value = "";
    } catch (err) { setMsg($("spDetMsg"), "Não foi possível enviar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    document.querySelectorAll("#spAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; render(); }));
    $("formSpNovo").addEventListener("submit", criar);
    $("formSpResp").addEventListener("submit", responder);
    ["dlgSuporteNovo", "dlgSuporte"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
    $("dlgSuporte").addEventListener("close", () => { if (st.unsubMsg) st.unsubMsg(); st.unsubMsg = null; st.aberto = null; });
  }
  return { entrar, sair };
}

/* ============================================================
 * Avisos da Axia (novidades e manutenções para os clientes)
 * ============================================================ */
export function criarAvisos(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, roboUrl } = ctx;
  const { doc, getDocs, setDoc, deleteDoc, collection, onSnapshot, query, where, serverTimestamp } = fs;
  const st = { iniciado: false, avisos: new Map(), unsubs: [], empresas: [] };
  const CHAVE = "axia-avisos-vistos";
  const vistoEm = () => { try { return Number(localStorage.getItem(CHAVE) || 0); } catch (e) { return 0; } };
  const tsMs = (v) => (v && v.toDate ? v.toDate().getTime() : v ? new Date(v).getTime() : 0);

  /** Começa a ouvir logo após o login (para o número de novos no menu). */
  function iniciar() {
    if (st.iniciado) return;
    st.iniciado = true;
    const juntar = (s) => { s.docs.forEach((d) => st.avisos.set(d.id, Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })))); s.docChanges().filter((x) => x.type === "removed").forEach((x) => st.avisos.delete(x.doc.id)); contar(); render(); };
    const erro = () => {};
    if (estado.admin) st.unsubs.push(onSnapshot(collection(db, "avisosAxia"), juntar, erro));
    else {
      st.unsubs.push(onSnapshot(query(collection(db, "avisosAxia"), where("alvo", "==", "todas")), juntar, erro));
      st.unsubs.push(onSnapshot(query(collection(db, "avisosAxia"), where("empresas", "array-contains", estado.empresa.id)), juntar, erro));
    }
  }
  function contar() {
    const v = vistoEm();
    const n = [...st.avisos.values()].filter((a) => tsMs(a.publicadoEm) > v).length;
    const b = $("cntAvisos"); if (b) { b.hidden = !n || estado.admin; b.textContent = String(n); }
  }
  async function entrar() {
    iniciar();
    if (!st.ligado) {
      st.ligado = true;
      $("formAviso").addEventListener("submit", publicar);
      $("av_alvo").addEventListener("change", () => { $("avEmpresasBox").hidden = $("av_alvo").value !== "empresas"; });
      $("dlgAviso").querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("dlgAviso").close()));
    }
    if (estado.admin && !st.empresas.length) {
      const es = await getDocs(collection(db, "empresas")).catch(() => null);
      st.empresas = es ? es.docs.map((d) => ({ id: d.id, nome: d.data().nome || d.id })).sort((a, b) => a.nome.localeCompare(b.nome)) : [];
    }
    try { localStorage.setItem(CHAVE, String(Date.now())); } catch (e) {}
    contar();
    render();
  }
  function sair() { st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false; st.avisos.clear(); }
  function render() {
    const box = $("avConteudo");
    if (!box || $("avConteudo").closest(".p-page").hidden) return;
    box.textContent = "";
    if (estado.admin) {
      const n = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo aviso para clientes" });
      n.addEventListener("click", abrirNovo);
      box.appendChild(el("div", { class: "row-btns" }, [n]));
    }
    const lista = [...st.avisos.values()].sort((a, b) => tsMs(b.publicadoEm) - tsMs(a.publicadoEm));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhum aviso da Axia por enquanto." })])); return; }
    lista.forEach((a) => {
      const card = el("article", { class: "p-card av-card" + (a.categoria === "Importante" ? " av-imp" : a.categoria === "Manutenção programada" ? " av-man" : "") }, [
        el("div", { class: "av-topo" }, [el("span", { class: "badge " + (a.categoria === "Importante" ? "b-fora" : a.categoria === "Manutenção programada" ? "b-lento" : "b-ok"), text: a.categoria || "Novidade" }),
          el("span", { class: "muted small", text: dataCurta(a.publicadoEm) + (estado.admin ? " · " + (a.alvo === "todas" ? "todos os clientes" : (a.empresasNomes || []).join(", ")) : "") })]),
        el("h3", { text: a.titulo }), el("p", { class: "pre", text: a.texto })
      ]);
      if (estado.admin) {
        const rm = el("button", { type: "button", class: "lnk-btn", text: "Excluir" });
        rm.addEventListener("click", () => { if (rm.dataset.ok) deleteDoc(doc(db, "avisosAxia", a.id)).catch((err) => setMsg($("avMsg"), err.message, true)); else { rm.dataset.ok = "1"; rm.textContent = "Confirmar exclusão"; } });
        card.appendChild(rm);
      }
      box.appendChild(card);
    });
  }
  function abrirNovo() {
    $("av_titulo").value = ""; $("av_texto").value = ""; $("av_categoria").value = "Novidade"; $("av_alvo").value = "todas";
    const box = $("avEmpresas"); box.textContent = "";
    st.empresas.forEach((e) => box.appendChild(el("label", { class: "f-check" }, [el("input", { type: "checkbox", value: e.id, "data-nome": e.nome }), " " + e.nome])));
    $("avEmpresasBox").hidden = true;
    setMsg($("avEdMsg"), "");
    $("dlgAviso").showModal();
  }
  async function publicar(e) {
    e.preventDefault();
    const titulo = $("av_titulo").value.trim(), texto = $("av_texto").value.trim(), alvo = $("av_alvo").value;
    const marcadas = [...$("avEmpresas").querySelectorAll("input:checked")];
    if (!titulo || !texto) return setMsg($("avEdMsg"), "Preencha título e texto.", true);
    if (alvo === "empresas" && !marcadas.length) return setMsg($("avEdMsg"), "Escolha pelo menos um cliente.", true);
    const id = "av-" + Date.now().toString(36);
    try {
      await setDoc(doc(db, "avisosAxia", id), { titulo: titulo.slice(0, 150), texto: texto.slice(0, 5000), categoria: $("av_categoria").value, alvo,
        empresas: alvo === "empresas" ? marcadas.map((i) => i.value) : [], empresasNomes: alvo === "empresas" ? marcadas.map((i) => i.dataset.nome) : [],
        autor: { email: estado.email, nome: (estado.perfil && estado.perfil.nome) || estado.email }, publicadoEm: serverTimestamp() });
      const idToken = await estado.user.getIdToken();
      fetch(roboUrl, { method: "POST", body: JSON.stringify({ acao: "suporte", evento: "aviso", avisoId: id, idToken }) }).catch(() => {});
      $("dlgAviso").close();
      setMsg($("avMsg"), "Aviso publicado. Quem ativou alertas recebe no celular.");
    } catch (err) { setMsg($("avEdMsg"), "Não foi possível publicar: " + (err.code || err.message), true); }
  }
  return { iniciar, entrar, sair };
}
