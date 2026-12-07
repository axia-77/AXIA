// Portal Axia: Acessos de terceiros (ajustes de 07/12/2026), junto com "Meus sistemas".
//
// Links para sistemas de fornecedores (Field Control, UniFi, Microsoft Admin, Hik-Connect...) e contatos de suporte,
// organizados por divisão (TI primeiro). Cada empresa cadastra os seus; a liberação é por usuário, como os sistemas.
//   empresas/{e}/terceiros/{id} -> { nome, divisao, url, descricao, whatsapp, email, criadoEm, atualizadoEm, atualizadoPor }
//   usuarios/{email}.terceiros -> [ids]  (master e Axia veem todos os da empresa)
// Senhas não ficam aqui: o login é feito no próprio site do fornecedor.

export const SUGESTOES_VALPEMEC = [
  { nome: "ALL TI · Suporte técnico (Field Control)", divisao: "TI", url: "https://alltiservice.fieldcontrol.app/v2/#/entrar", descricao: "Chamados de suporte técnico com a ALL TI." },
  { nome: "NET ART · Suporte de rede e internet", divisao: "TI", url: "", descricao: "Atendimento por WhatsApp ou e-mail.", whatsapp: "+55 19 3833-3033", email: "suporte@netart.com.br" },
  { nome: "UniFi OS", divisao: "TI", url: "https://192.168.0.10/login?redirect=%2Fnetwork%2Fdefault%2Fdashboard", descricao: "Controladora da rede (abre só dentro da rede da empresa)." },
  { nome: "Microsoft Admin Center", divisao: "TI", url: "https://admin.microsoft.com/", descricao: "Licenças e contas do Microsoft 365." },
  { nome: "Brasil Banda Larga", divisao: "TI", url: "https://www.brasilbandalarga.com.br/", descricao: "Medição de velocidade do link de internet." },
  { nome: "Hik-Connect", divisao: "TI", url: "https://www.hik-connect.com/views/login/index.html#/main/overview", descricao: "Câmeras e gravadores Hikvision." },
  { nome: "Cloud4Mobile", divisao: "TI", url: "https://console.cloud4mobile.com.br/Account/LogOn?ReturnUrl=%2FDevices%2F399712#summary", descricao: "Controle kiosk dos celulares e tablets." },
  { nome: "TUPI · Gestão de eletroposto", divisao: "TI", url: "https://admin.tupimob.com/", descricao: "Painel dos carregadores de veículos elétricos." }
];
const DIVISAO_PADRAO = "TI";
/** TI sempre primeiro; as demais divisões em ordem alfabética. */
export function ordemDivisoes(nomes) {
  return [...new Set(nomes)].sort((a, b) => (a === DIVISAO_PADRAO ? -1 : b === DIVISAO_PADRAO ? 1 : a.localeCompare(b, "pt-BR")));
}
const soDig = (t) => String(t || "").replace(/\D+/g, "");
const linkWhats = (t) => { const d = soDig(t); return d.length >= 10 ? "https://wa.me/" + (d.length <= 11 ? "55" + d : d) : ""; };
function hostDe(url) { try { return new URL(url).host; } catch (e) { return ""; } }

export function criarTerceiros(ctx) {
  const { db, fs, estado, el, $, setMsg } = ctx;
  const { doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, onSnapshot, serverTimestamp } = fs;
  const st = { iniciado: false, empresaId: "", empresas: [], lista: [], unsub: null, ed: null };
  const gestor = () => estado.admin || estado.master;
  const podeEditar = () => estado.admin || (estado.master && estado.modulos.has("configuracoes"));
  const col = () => collection(db, "empresas", st.empresaId, "terceiros");

  async function entrar() {
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-ac-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else st.empresaId = estado.empresa.id;
      await carregar();
    }
    render();
  }
  function sair() {
    if (st.unsub) st.unsub();
    st.unsub = null; st.iniciado = false; st.lista = [];
  }
  /** Gestão escuta a coleção toda; o usuário lê só os acessos liberados para ele (até 30). */
  async function carregar() {
    if (st.unsub) { st.unsub(); st.unsub = null; }
    st.lista = [];
    if (gestor()) {
      await new Promise((ok) => {
        st.unsub = onSnapshot(col(), (s) => {
          st.lista = s.docs.map((d) => Object.assign({ id: d.id }, d.data()));
          render(); ok();
        }, (err) => { setMsg($("acMsg"), "Não foi possível carregar os acessos: " + (err.code || err.message), true); ok(); });
      });
    } else {
      const ids = Array.isArray(estado.perfil.terceiros) ? estado.perfil.terceiros.slice(0, 30) : [];
      const lidos = await Promise.all(ids.map((id) => getDoc(doc(col(), id)).then((s) => (s.exists() ? Object.assign({ id: s.id }, s.data()) : null)).catch(() => null)));
      st.lista = lidos.filter(Boolean);
    }
  }

  function render() {
    if (!st.iniciado) return;
    const sec = $("acSecao"), box = $("acGrade");
    const selE = $("acEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin && !selE.options.length) {
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
    }
    if (estado.admin) selE.value = st.empresaId;
    $("btnNovoAcessoTerc").hidden = !podeEditar();
    $("btnSugestoesTerc").hidden = !estado.admin;
    sec.hidden = !st.lista.length && !podeEditar();
    box.textContent = "";
    if (!st.lista.length) {
      box.appendChild(el("p", { class: "muted small", text: podeEditar() ? "Nenhum acesso cadastrado. Use \"+ Novo acesso\" para centralizar os links e contatos dos fornecedores." : "" }));
      return;
    }
    const porDiv = {};
    st.lista.forEach((a) => { (porDiv[a.divisao || DIVISAO_PADRAO] = porDiv[a.divisao || DIVISAO_PADRAO] || []).push(a); });
    ordemDivisoes(Object.keys(porDiv)).forEach((dv) => {
      const itens = porDiv[dv].sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
      const grade = el("div", { class: "ac-grade" });
      itens.forEach((a) => grade.appendChild(cartao(a)));
      box.appendChild(el("div", { class: "ac-divisao" }, [el("h3", { text: dv }), grade]));
    });
  }
  function cartao(a) {
    const acoes = [];
    if (a.url) {
      const abrir = el("a", { class: "pill-btn btn-ghost ac-btn", href: a.url, target: "_blank", rel: "noopener noreferrer", text: "Abrir ↗" });
      acoes.push(abrir);
    }
    const w = linkWhats(a.whatsapp);
    if (w) acoes.push(el("a", { class: "pill-btn btn-ghost ac-btn", href: w, target: "_blank", rel: "noopener", text: "WhatsApp" }));
    if (a.email) acoes.push(el("a", { class: "pill-btn btn-ghost ac-btn", href: "mailto:" + a.email, text: "E-mail" }));
    const topo = [el("span", { class: "ac-ini", text: String(a.nome || "?").trim().charAt(0).toUpperCase() }),
      el("span", { class: "ac-nome" }, [el("b", { text: a.nome }), el("span", { class: "muted small", text: a.descricao || hostDe(a.url) || "" })])];
    if (podeEditar()) {
      const ed = el("button", { type: "button", class: "lnk-btn ac-editar", title: "Editar", "aria-label": "Editar " + a.nome, text: "Editar" });
      ed.addEventListener("click", () => abrir(a.id));
      topo.push(ed);
    }
    const info = [a.whatsapp ? "WhatsApp " + a.whatsapp : "", a.email || ""].filter(Boolean).join(" · ");
    return el("div", { class: "ac-card" }, [
      el("div", { class: "ac-topo" }, topo),
      info ? el("span", { class: "muted small ac-info", text: info }) : null,
      a.url && !info ? el("span", { class: "mono muted small ac-info", text: hostDe(a.url) }) : null,
      el("div", { class: "row-btns ac-acoes" }, acoes)
    ]);
  }

  /* ---------- cadastro ---------- */
  function abrir(id) {
    const a = id ? st.lista.find((x) => x.id === id) : null;
    st.ed = a;
    $("acTitulo").textContent = a ? "Editar acesso" : "Novo acesso de terceiro";
    ["nome", "url", "descricao", "whatsapp", "email"].forEach((k) => { $("ac_" + k).value = (a && a[k]) || ""; });
    $("ac_divisao").value = (a && a.divisao) || DIVISAO_PADRAO;
    const dl = $("acDivisoes");
    dl.textContent = "";
    ordemDivisoes([DIVISAO_PADRAO].concat(st.lista.map((x) => x.divisao || DIVISAO_PADRAO))).forEach((d) => dl.appendChild(el("option", { value: d })));
    $("btnExcluirAcessoTerc").hidden = !a;
    setMsg($("acFormMsg"), "");
    $("dlgAcessoTerc").showModal();
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("acFormMsg");
    const d = {};
    ["nome", "divisao", "url", "descricao", "whatsapp", "email"].forEach((k) => { d[k] = $("ac_" + k).value.trim(); });
    d.divisao = d.divisao || DIVISAO_PADRAO;
    d.email = d.email.toLowerCase();
    if (!d.nome) return setMsg(msg, "Informe o nome.", true);
    if (d.url && !/^https?:\/\/\S+$/i.test(d.url)) return setMsg(msg, "O endereço precisa começar com https:// (ou http://).", true);
    if (!d.url && !d.whatsapp && !d.email) return setMsg(msg, "Informe o endereço ou um contato (WhatsApp ou e-mail).", true);
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return setMsg(msg, "E-mail inválido.", true);
    Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
    try {
      if (st.ed) await setDoc(doc(col(), st.ed.id), d, { merge: true });
      else await addDoc(col(), Object.assign(d, { criadoEm: serverTimestamp() }));
      $("dlgAcessoTerc").close();
      setMsg($("acMsg"), d.nome + " salvo." + (st.ed ? "" : " Libere para as pessoas em Configurações > Acessos (editar usuário)."));
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
  }
  async function excluir() {
    if (!st.ed) return;
    const b = $("btnExcluirAcessoTerc");
    if (b.dataset.confirmar !== "1") { b.dataset.confirmar = "1"; b.textContent = "Confirmar exclusão"; setTimeout(() => { b.dataset.confirmar = ""; b.textContent = "Excluir"; }, 4000); return; }
    try {
      await deleteDoc(doc(col(), st.ed.id));
      $("dlgAcessoTerc").close();
      setMsg($("acMsg"), st.ed.nome + " excluído.");
    } catch (err) { setMsg($("acFormMsg"), "Não foi possível excluir: " + (err.code || err.message), true); }
    finally { b.dataset.confirmar = ""; b.textContent = "Excluir"; }
  }
  /** Axia: carrega a lista de TI da Valpemec na empresa escolhida (pula o que já existe com o mesmo nome). */
  async function carregarSugestoes() {
    const existentes = new Set(st.lista.map((a) => String(a.nome).toLowerCase()));
    const novos = SUGESTOES_VALPEMEC.filter((s) => !existentes.has(s.nome.toLowerCase()));
    if (!novos.length) return setMsg($("acMsg"), "A lista sugerida já está cadastrada nesta empresa.");
    try {
      for (const s of novos) await addDoc(col(), Object.assign({ whatsapp: "", email: "" }, s, { criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }));
      setMsg($("acMsg"), novos.length + " acessos de TI adicionados.");
    } catch (err) { setMsg($("acMsg"), "Não foi possível adicionar: " + (err.code || err.message), true); }
  }

  /** Para o diálogo de usuário em Configurações: acessos da empresa (lidos na hora). */
  async function listaDaEmpresa(empresaId) {
    if (!empresaId) return [];
    const s = await getDocs(collection(db, "empresas", empresaId, "terceiros")).catch(() => null);
    return s ? s.docs.map((d) => Object.assign({ id: d.id }, d.data())) : [];
  }

  function ligarEventos() {
    $("formAcessoTerc").addEventListener("submit", salvar);
    $("btnNovoAcessoTerc").addEventListener("click", () => abrir(""));
    $("btnExcluirAcessoTerc").addEventListener("click", excluir);
    $("btnSugestoesTerc").addEventListener("click", carregarSugestoes);
    $("acEmpresa").addEventListener("change", async (e) => {
      st.empresaId = e.target.value;
      try { localStorage.setItem("axia-ac-empresa", st.empresaId); } catch (er) {}
      await carregar(); render();
    });
  }

  return { entrar, sair, listaDaEmpresa };
}
