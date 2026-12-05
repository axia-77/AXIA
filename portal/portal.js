// Área do cliente Axia: login (e-mail e senha ou Google), painel de monitoramento, sistemas, chamados,
// configurações de acesso (administrador) e conta.
//
// Firestore:
//   usuarios/{email}  -> { nome, empresaId, papel: "admin" | "master" | "usuario", ativo, sistemas: [ids],
//                         trocarSenha, ultimoAcesso, criadoEm, atualizadoEm }
//   empresas/{id}     -> { nome, chamadosUrl? }
//   sistemas/{id}     -> catálogo { nome, descricao, url, cor, icone, plataforma, ordem, ativo, monitorar, auth }
//   status/{id}       -> última verificação do robô Axia Monitor
//   metricas/{id}_{AAAAMMDD} -> contagens por hora (robô + telemetria)
// O administrador vê tudo. O cliente vê só os sistemas listados em usuarios/{email}.sistemas.

import { firebaseConfig, WHATSAPP, ROBO_URL } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const VIEWS = ["view-loading", "view-login", "view-novasenha", "view-noaccess", "view-app"];
const PAGES = ["painel", "sistemas", "chamados", "configuracoes", "conta"];
const TITULOS = {
  painel: "Painel de monitoramento", sistemas: "Meus sistemas", chamados: "Chamados",
  configuracoes: "Configurações", conta: "Minha conta"
};
const PAPEIS = { admin: "Administrador Axia", master: "Master do cliente", usuario: "Usuário" };
const FUSO = "America/Sao_Paulo";
const DEFAULT_ICON = "M4 5h16v14H4zM4 9h16";

// Catálogo inicial (levantado no Google Drive e nas implantações em 04/12/2026)
const CATALOGO = [
  { id: "sigati", ordem: 1, nome: "SigaTI", descricao: "Chamados, inventário e melhorias", cor: "#2BC4C4", plataforma: "Apps Script", icone: "M4 5h16v10H8l-4 4z", url: "https://script.google.com/macros/s/AKfycbxX4g_HiCtALOzd8pVoN6ZSkdbGegEmfuRfYeWSV6Y27qqZaD5q368DyjgkUc-szZJW4g/exec" },
  { id: "octopus", ordem: 2, nome: "Octopus", descricao: "Painel de marketplaces (Mercado Livre e Shopee)", cor: "#5FD0D0", plataforma: "Apps Script", icone: "M4 20V10M10 20V4M16 20v-7M22 20H2", url: "https://script.google.com/macros/s/AKfycbwz7Ny74qM3RtHG-SSxJ25DWVXa-GRNsTxaOicmACHVfY5Yfup14niXlIgr0Fp6fF8XYA/exec" },
  { id: "monitor-sefaz", ordem: 3, nome: "Monitor SEFAZ", descricao: "Serviços da SEFAZ e certificados A1", cor: "#E5C76B", plataforma: "Apps Script", icone: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z", url: "https://script.google.com/macros/s/AKfycbzmQySTS9UowJguoY6QfNIN63Hg7pSgsNOqcxkN09cDzcrFH8TNeQn1Cvy11MKpLBH2/exec" },
  { id: "nchaves", ordem: 4, nome: "NChaves", descricao: "Clientes, processos e documentos", cor: "#7FD1C9", plataforma: "Apps Script", icone: "M4 4h12l4 4v12H4zM8 12h8M8 16h6", url: "https://script.google.com/macros/s/AKfycbxDOHyT2j_vfmlkDrc7denX0DkxFPAIyOJJnvjXkqtI-qea2PfnaNEnk-TK1WX0uXuXdA/exec" },
  { id: "koa", ordem: 5, nome: "KOA Validade", descricao: "Controle de validade", cor: "#9FE3D8", plataforma: "Apps Script", icone: "M7 2h10v20H7zM11 18h2", url: "https://script.google.com/macros/s/AKfycbyb4q6M0MBgpabMvALUJeomrTe62-LFy9ALS_fXC-fQmPx_dRZXiMHQetp-aImwfqVT/exec" },
  { id: "harpia", ordem: 6, nome: "HARPIA", descricao: "Precificação e inteligência de mercado", cor: "#D4AF37", plataforma: "Apps Script", icone: "M3 3v18h18M7 15l4-4 3 3 6-6", url: "https://script.google.com/macros/s/AKfycbxsFJ8VousWk8_k4x-d0HOKwajNen1LPba42D3YecZwLoTiU-VtwQbOIfTdtTorvYacNw/exec" },
  { id: "rh-valpemec", ordem: 7, nome: "RH Valpemec", descricao: "Gestão de RH", cor: "#F0A868", plataforma: "Apps Script", icone: "M16 11a4 4 0 10-8 0M4 21a8 8 0 0116 0", url: "https://script.google.com/macros/s/AKfycbxKjAnquxI_MnYFSatBhc5armSANd_FyIYXkPvbXMr1MgjLHuqRLdOldnYESuROASIn/exec" },
  { id: "catalogo-mecar", ordem: 8, nome: "Catálogo MECAR", descricao: "Catálogo de produtos", cor: "#C9D6E2", plataforma: "Apps Script", icone: "M4 6h16M4 12h16M4 18h10", url: "https://script.google.com/macros/s/AKfycbwt_VABTwvwXX4qLnb7Ccte3onC43dt9BQZzZ_Gv6r2j2dM6yZ35TZ2IFKOaUEFVgfsfQ/exec" },
  { id: "drive-analyzer", ordem: 9, nome: "Drive Enterprise Analyzer", descricao: "Análise do Google Drive", cor: "#A9BCCD", plataforma: "Apps Script", icone: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4", url: "https://script.google.com/macros/s/AKfycbyErhCbi5fIwwth3H_uIbq16HEaiKHlCyVqDYrTBFrJWLTmDJhGhCygGgCdfplD8t3P/exec" },
  { id: "tantto-qr", ordem: 10, nome: "Tantto QR", descricao: "Etiquetas QR multilíngue", cor: "#F3B27A", plataforma: "cPanel", icone: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z", url: "https://qr.tanttoautomotive.com/" }
];

/* ============================================================
 * Utilitários
 * ============================================================ */
function show(view) { VIEWS.forEach((v) => { $(v).hidden = v !== view; }); }
function waLink(msg) { return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(msg); }
function setMsg(elm, text, isError) { elm.textContent = text || ""; elm.classList.toggle("err", !!isError); }
function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  } catch (e) { return null; }
  return null;
}
function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k === "text") n.textContent = v; else if (k === "style") n.setAttribute("style", v); else n.setAttribute(k, v === true ? "" : v);
  });
  (kids || []).forEach((c) => c && n.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return n;
}
function svgIcon(d, size) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const s = String(size || 22);
  svg.setAttribute("width", s); svg.setAttribute("height", s); svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "#0A1C2E"); svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path"); p.setAttribute("d", d || DEFAULT_ICON); svg.appendChild(p);
  return svg;
}
function slug(t) {
  return String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
function gerarSenha() {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
  const nums = "23456789";
  const todos = letras + nums + "@#$%";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  let s = letras[arr[0] % letras.length] + nums[arr[1] % nums.length];
  for (let i = 2; i < 12; i++) s += todos[arr[i] % todos.length];
  return s;
}
function dataCurta(v) {
  if (!v) return "—";
  const d = v.toDate ? v.toDate() : new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Sistemas Apps Script da conta axiasuporte.com.br abrem pelo endereço do domínio.
// Isso evita o erro "Não foi possível abrir o arquivo" quando o navegador tem várias contas Google abertas.
function urlAbrir(url) {
  return String(url || "").replace("https://script.google.com/macros/s/", "https://script.google.com/a/macros/axiasuporte.com.br/s/");
}

function friendlyError(err) {
  const code = (err && err.code) || "";
  if (code.includes("popup-closed")) return "A janela de login foi fechada antes de concluir.";
  if (code.includes("popup-blocked")) return "O navegador bloqueou a janela de login. Permita pop-ups para este site.";
  if (code.includes("invalid-email")) return "Esse e-mail não parece válido.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return "E-mail ou senha incorretos.";
  if (code.includes("user-disabled")) return "Este acesso está desativado. Fale com a Axia.";
  if (code.includes("unauthorized-domain")) return "Este endereço ainda não está autorizado no login. Avise a Axia.";
  if (code.includes("too-many-requests")) return "Muitas tentativas. Aguarde alguns minutos.";
  if (code.includes("requires-recent-login")) return "Por segurança, saia e entre de novo antes de trocar a senha.";
  if (code.includes("weak-password")) return "Senha fraca: use pelo menos 8 caracteres.";
  if (code.includes("operation-not-allowed")) return "O login por e-mail e senha ainda não está ativado. Avise a Axia.";
  return "Não foi possível concluir agora. Tente de novo ou fale com a Axia.";
}

/* ---------- WhatsApp, tema, ano ---------- */
document.querySelectorAll("[data-wa]").forEach((a) => { a.href = waLink(a.getAttribute("data-wa")); });
$("ano").textContent = new Date().getFullYear();
const root = document.documentElement;
$("themeBtn").addEventListener("click", () => {
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  store("axia-portal-theme", next);
});

/* ============================================================
 * Firebase
 * ============================================================ */
const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
let fbApp, fbAuth, fbStore;
try {
  [fbApp, fbAuth, fbStore] = await Promise.all([
    import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
  ]);
} catch (err) {
  show("view-login");
  $("btnGoogle").disabled = true; $("btnEntrar").disabled = true;
  setMsg($("loginMsg"), "Não foi possível carregar o login. Verifique a conexão e recarregue a página.", true);
  throw err;
}
const { initializeApp } = fbApp;
const {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut, signInWithEmailAndPassword,
  sendPasswordResetEmail, updatePassword, setPersistence, browserLocalPersistence
} = fbAuth;
const {
  getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, onSnapshot, query, where,
  writeBatch, serverTimestamp
} = fbStore;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "pt";
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

/* ---------- login ---------- */
$("formLogin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  const senha = $("senha").value;
  if (!email || !senha) { setMsg($("loginMsg"), "Preencha e-mail e senha.", true); return; }
  $("btnEntrar").disabled = true;
  setMsg($("loginMsg"), "Entrando...");
  try {
    await signInWithEmailAndPassword(auth, email, senha);
    setMsg($("loginMsg"), "");
  } catch (err) {
    setMsg($("loginMsg"), friendlyError(err), true);
  } finally {
    $("btnEntrar").disabled = false;
  }
});

$("btnGoogle").addEventListener("click", async () => {
  setMsg($("loginMsg"), "");
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  } catch (err) {
    setMsg($("loginMsg"), friendlyError(err), true);
  }
});

$("lnkEsqueci").addEventListener("click", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  if (!email) { setMsg($("loginMsg"), "Digite o seu e-mail acima e clique de novo em \"Esqueci minha senha\".", true); return; }
  try {
    await sendPasswordResetEmail(auth, email, { url: location.origin + "/portal/" });
  } catch (err) { /* não revela se o e-mail existe */ }
  setMsg($("loginMsg"), "Se o e-mail tiver acesso, você vai receber um link para criar uma nova senha.");
});

document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", () => {
  signOut(auth).then(() => { history.replaceState(null, "", "/portal/"); });
}));

/* ---------- primeiro acesso: nova senha ---------- */
$("formNovaSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("ns1").value, b = $("ns2").value;
  if (a.length < 8) { setMsg($("novaSenhaMsg"), "A senha precisa ter pelo menos 8 caracteres.", true); return; }
  if (a !== b) { setMsg($("novaSenhaMsg"), "As duas senhas não são iguais.", true); return; }
  try {
    await updatePassword(auth.currentUser, a);
    await updateDoc(doc(db, "usuarios", estado.email), { trocarSenha: false });
    estado.perfil.trocarSenha = false;
    setMsg($("novaSenhaMsg"), "");
    entrarNoPortal();
  } catch (err) {
    setMsg($("novaSenhaMsg"), friendlyError(err), true);
  }
});

/* ============================================================
 * Navegação
 * ============================================================ */
function paginaAtual() {
  const h = (location.hash || "").replace("#", "");
  if (!PAGES.includes(h)) return "painel";
  if (h === "configuracoes" && !estado.admin) return "painel";
  return h;
}
function mostrarPagina() {
  const p = paginaAtual();
  document.querySelectorAll(".p-page").forEach((s) => { s.hidden = s.getAttribute("data-page") !== p; });
  document.querySelectorAll(".p-nav").forEach((a) => a.classList.toggle("on", a.getAttribute("data-nav") === p));
  $("pageTitle").textContent = TITULOS[p];
  document.title = TITULOS[p] + " | Axia";
  if (p === "configuracoes") carregarConfiguracoes();
}
window.addEventListener("hashchange", () => { if (!$("view-app").hidden) mostrarPagina(); });

/* ============================================================
 * Estado da sessão
 * ============================================================ */
const estado = { user: null, email: "", perfil: null, empresa: null, admin: false, sistemas: [], status: {}, metricas: {} };
let unsubs = [];
let timerMetricas = null;

function limparSessao() {
  unsubs.forEach((u) => { try { u(); } catch (e) {} });
  unsubs = [];
  if (timerMetricas) clearInterval(timerMetricas);
  timerMetricas = null;
  estado.sistemas = []; estado.status = {}; estado.metricas = {};
}

onAuthStateChanged(auth, async (user) => {
  limparSessao();
  if (!user) { estado.user = null; show("view-login"); return; }
  show("view-loading");
  const email = (user.email || "").toLowerCase();
  estado.user = user; estado.email = email;
  try {
    const uSnap = await getDoc(doc(db, "usuarios", email));
    const u = uSnap.exists() ? uSnap.data() : null;
    if (!u || !u.empresaId) {
      $("noAccessTitle").textContent = "Seu e-mail ainda não está cadastrado";
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    if (u.ativo === false) {
      $("noAccessTitle").textContent = "Este acesso está desativado";
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    estado.perfil = u;
    estado.admin = u.papel === "admin";
    const eSnap = await getDoc(doc(db, "empresas", u.empresaId)).catch(() => null);
    estado.empresa = eSnap && eSnap.exists() ? Object.assign({ id: u.empresaId }, eSnap.data()) : { id: u.empresaId, nome: u.empresaId };
    updateDoc(doc(db, "usuarios", email), { ultimoAcesso: serverTimestamp() }).catch(() => {});

    if (u.trocarSenha && (user.providerData || []).some((p) => p.providerId === "password")) {
      show("view-novasenha");
      return;
    }
    entrarNoPortal();
  } catch (err) {
    $("noAccessEmail").textContent = email;
    show("view-noaccess");
  }
});

function entrarNoPortal() {
  const u = estado.perfil, user = estado.user, email = estado.email, emp = estado.empresa;
  const nome = u.nome || user.displayName || email;
  $("userName").textContent = nome.split(" ")[0];
  $("companyName").textContent = (emp.nome || "sua empresa") + (estado.admin ? " · administrador" : "");
  $("acctName").textContent = nome;
  $("acctEmail").textContent = email;
  $("acctCompany").textContent = emp.nome || "—";
  $("acctPerfil").textContent = PAPEIS[u.papel] || "Usuário";
  $("navConfig").hidden = !estado.admin;

  const ticketUrl = emp.chamadosUrl || waLink("Olá, quero abrir um chamado. Empresa: " + (emp.nome || "") + ". Usuário: " + email);
  ["btnTicket", "btnTicket2"].forEach((id) => { $(id).href = ticketUrl; });
  if (emp.chamadosUrl) $("ticketsText").textContent = "Abra e acompanhe seus chamados no SigaTI.";

  show("view-app");
  mostrarPagina();
  iniciarDados();
}

/* ============================================================
 * Dados: catálogo, status e métricas
 * ============================================================ */
function ordenar(lista) {
  return lista.sort((a, b) => (a.ordem || 99) - (b.ordem || 99) || String(a.nome).localeCompare(String(b.nome)));
}

async function iniciarDados() {
  if (estado.admin) {
    unsubs.push(onSnapshot(collection(db, "sistemas"), (snap) => {
      estado.sistemas = ordenar(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((s) => s.ativo !== false));
      renderTudo();
    }, () => renderTudo()));
    unsubs.push(onSnapshot(collection(db, "status"), (snap) => {
      estado.status = {}; snap.docs.forEach((d) => { estado.status[d.id] = d.data(); });
      renderPainel();
    }, () => {}));
  } else {
    const ids = Array.isArray(estado.perfil.sistemas) ? estado.perfil.sistemas.slice(0, 30) : [];
    const lidos = await Promise.all(ids.map((id) => getDoc(doc(db, "sistemas", id)).then((s) => (s.exists() ? Object.assign({ id: s.id }, s.data()) : null)).catch(() => null)));
    estado.sistemas = ordenar(lidos.filter((s) => s && s.ativo !== false));
    renderTudo();
    estado.sistemas.forEach((s) => {
      unsubs.push(onSnapshot(doc(db, "status", s.id), (d) => {
        if (d.exists()) estado.status[s.id] = d.data(); else delete estado.status[s.id];
        renderPainel();
      }, () => {}));
    });
  }
  await carregarMetricas().catch(() => {});
  timerMetricas = setInterval(() => carregarMetricas().catch(() => {}), 60000);
}

async function carregarMetricas() {
  const dias = [...new Set(ultimas24h().map((x) => x.dia))];
  const novo = {};
  if (estado.admin) {
    const snap = await getDocs(query(collection(db, "metricas"), where("dia", "in", dias)));
    snap.docs.forEach((d) => { novo[d.id] = d.data(); });
  } else {
    const ids = [];
    estado.sistemas.forEach((s) => dias.forEach((d) => ids.push(s.id + "_" + d)));
    const docs = await Promise.all(ids.map((id) => getDoc(doc(db, "metricas", id)).catch(() => null)));
    docs.forEach((d) => { if (d && d.exists()) novo[d.id] = d.data(); });
  }
  estado.metricas = novo;
  renderPainel();
}

function renderTudo() { renderPainel(); renderApps(); }

/* ---------- datas ---------- */
function diaHora(d) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: p.year + p.month + p.day, hora: String(p.hour === "24" ? "00" : p.hour).padStart(2, "0") };
}
function ultimas24h() {
  const out = [], agora = Date.now();
  for (let i = 23; i >= 0; i--) out.push(diaHora(new Date(agora - i * 3600000)));
  return out;
}
function relativo(iso) {
  if (!iso) return "nunca";
  const t = iso.toDate ? iso.toDate().getTime() : new Date(iso).getTime();
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return "há " + min + " min";
  return "há " + Math.round(min / 60) + " h";
}
function soma(obj) { return Object.values(obj || {}).reduce((a, b) => a + (Number(b) || 0), 0); }

/* ============================================================
 * Painel de monitoramento
 * ============================================================ */
function renderPainel() {
  const sistemas = estado.sistemas, status = estado.status, metricas = estado.metricas;
  const horas = ultimas24h();
  const hoje = diaHora(new Date()).dia;
  const grid = $("grid");
  grid.textContent = "";
  $("avisoSemSistemas").hidden = sistemas.length > 0;

  let noAr = 0, comStatus = 0, onlineTot = 0, acessosTot = 0, uptimeSoma = 0, uptimeN = 0;
  const usuariosHoje = new Set();

  sistemas.forEach((s) => {
    const st = status[s.id];
    const mHoje = metricas[s.id + "_" + hoje] || {};
    // Telemetria instalada: marcada no catálogo (telemetria: true/false), ou sistema Apps Script sem marcação
    // (padrão da Axia), ou uso registrado nas últimas 24 h. Sem uso hoje mostra 0, não "sem telemetria".
    const uso24h = Object.keys(metricas).some((k) => k.startsWith(s.id + "_") && (Object.keys(metricas[k].usuarios || {}).length > 0 || soma(metricas[k].acessos) > 0));
    const temTelemetria = s.telemetria === true || (s.telemetria !== false && s.plataforma === "Apps Script") || uso24h || (st && st.online > 0);

    let checks = 0, ups = 0;
    const barras = horas.map(({ dia, hora }) => {
      const m = metricas[s.id + "_" + dia] || {};
      const c = (m.checks || {})["h" + hora] || 0;
      const u = (m.ups || {})["h" + hora] || 0;
      checks += c; ups += u;
      return c ? u / c : null;
    });
    const uptime = checks ? ups / checks : null;
    if (uptime !== null) { uptimeSoma += uptime; uptimeN++; }

    const est = st ? st.estado : "sem-dados";
    if (st) { comStatus++; if (st.up) noAr++; }
    onlineTot += st ? (st.online || 0) : 0;
    acessosTot += soma(mHoje.acessos);
    Object.keys(mHoje.usuarios || {}).forEach((u) => usuariosHoje.add(u));

    const rotulo = { ok: "No ar", lento: "Lento", fora: "Fora do ar", "sem-dados": "Aguardando" }[est] || est;
    const icon = el("span", { class: "app-icon", style: "background:" + (s.cor || "#2BC4C4") }, [svgIcon(s.icone, 20)]);

    const bars = el("div", { class: "bars24", role: "img", "aria-label": "Disponibilidade por hora nas últimas 24 horas" });
    barras.forEach((v, i) => {
      const cls = v === null ? "nd" : v >= 0.999 ? "ok" : v >= 0.5 ? "warn" : "down";
      bars.appendChild(el("i", { class: cls, title: horas[i].hora + "h: " + (v === null ? "sem verificação" : Math.round(v * 100) + "%") }));
    });

    const stat = (label, valor, sub) => el("div", { class: "mstat" }, [el("span", { class: "mstat-l", text: label }), el("b", { text: valor }), sub ? el("span", { class: "mstat-s", text: sub }) : null]);

    const card = el("article", { class: "mon-card st-" + est }, [
      el("div", { class: "mon-head" }, [
        icon,
        el("div", { class: "mon-name" }, [el("b", { text: s.nome }), el("span", { class: "muted", text: s.plataforma ? s.plataforma + " · " + (s.descricao || "") : (s.descricao || "") })]),
        el("span", { class: "badge b-" + est, text: rotulo })
      ]),
      el("div", { class: "mon-stats" }, [
        stat("Resposta", st && st.ms ? (st.ms / 1000).toFixed(1) + " s" : "–", st ? relativo(st.verificadoEm) : ""),
        stat("Disp. 24 h", uptime === null ? "–" : (uptime * 100).toFixed(uptime >= 0.999 ? 0 : 1) + "%", checks ? checks + " verificações" : ""),
        stat("Online", temTelemetria ? String(st ? st.online || 0 : 0) : "–", temTelemetria ? "agora" : "sem telemetria"),
        stat("Hoje", temTelemetria ? String(Object.keys(mHoje.usuarios || {}).length) : "–", temTelemetria ? soma(mHoje.acessos) + " acessos" : "usuários")
      ]),
      bars,
      el("div", { class: "mon-foot" }, [
        el("span", { class: "muted small", text: st && st.detalhe ? st.detalhe : "Aguardando a primeira verificação" }),
        el("a", { href: urlAbrir(s.url), target: "_blank", rel: "noopener", class: "small", text: "Abrir ↗" })
      ])
    ]);
    if (st && st.usuariosOnline && st.usuariosOnline.length) {
      card.insertBefore(el("p", { class: "online-list small", text: "Online: " + st.usuariosOnline.join(", ") }), card.lastChild);
    }
    grid.appendChild(card);
  });

  const n = sistemas.length;
  $("kNoAr").textContent = comStatus ? noAr + "/" + n : "–";
  $("kNoArSub").textContent = comStatus ? (n - noAr ? (n - noAr) + " com problema ou sem dados" : "todos respondendo") : (n ? "aguardando o robô" : " ");
  $("kOnline").textContent = comStatus ? onlineTot : "–";
  $("kUsuarios").textContent = usuariosHoje.size || (comStatus ? 0 : "–");
  $("kAcessos").textContent = comStatus ? acessosTot : "–";
  $("kUptime").textContent = uptimeN ? ((uptimeSoma / uptimeN) * 100).toFixed(1) + "%" : "–";
  $("atualizado").textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/* ============================================================
 * Meus sistemas
 * ============================================================ */
async function openSystem(sys) {
  // Equipe Axia (contas do domínio, várias contas Google no navegador): sempre pelo link do domínio,
  // que evita o erro "Página não encontrada" do /u/1/. Clientes com login do portal: link normal,
  // porque o sistema é publicado para "Qualquer pessoa" e eles não têm conta no domínio da Axia.
  let url = sys.auth && !estado.admin ? String(sys.url || "") : urlAbrir(sys.url);
  if (sys.auth) {
    const token = await estado.user.getIdToken(true);
    url += (url.includes("?") ? "&" : "?") + "axia_token=" + encodeURIComponent(token);
  }
  window.open(url, "_blank", "noopener");
}

function renderApps() {
  const wrap = $("apps");
  wrap.textContent = "";
  $("appsEmpty").hidden = estado.sistemas.length > 0;
  estado.sistemas.forEach((s) => {
    let host = "";
    try { host = new URL(s.url).host; } catch (e) { host = ""; }
    const btn = el("button", { type: "button", class: "app-open", text: "Acessar sistema ↗" });
    btn.addEventListener("click", () => openSystem(s).catch(() => { btn.textContent = "Tente de novo ↗"; }));
    const head = el("div", { class: "app-head" }, [
      el("span", { class: "app-icon", style: "background:" + (s.cor || "#2BC4C4") }, [svgIcon(s.icone)]),
      el("span", { class: "app-name" }, [el("b", { text: s.nome || "Sistema" }), el("span", { class: "muted", text: s.descricao || "" })])
    ]);
    wrap.appendChild(el("div", { class: "app-card" }, [head, el("span", { class: "mono muted app-url", text: host }), btn]));
  });
}

/* ============================================================
 * Minha conta: trocar senha
 * ============================================================ */
$("formTrocaSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("ts1").value, b = $("ts2").value;
  if (a.length < 8) { setMsg($("trocaMsg"), "A senha precisa ter pelo menos 8 caracteres.", true); return; }
  if (a !== b) { setMsg($("trocaMsg"), "As duas senhas não são iguais.", true); return; }
  try {
    await updatePassword(auth.currentUser, a);
    $("ts1").value = ""; $("ts2").value = "";
    setMsg($("trocaMsg"), "Senha alterada.");
  } catch (err) {
    setMsg($("trocaMsg"), friendlyError(err), true);
  }
});

/* ============================================================
 * Configurações (administrador)
 * ============================================================ */
const cfg = { usuarios: [], empresas: [], carregado: false, editando: null, senhaDe: null };

async function chamarRobo(dados) {
  if (!ROBO_URL) throw new Error("Endereço do robô não configurado.");
  const idToken = await estado.user.getIdToken(true);
  const r = await fetch(ROBO_URL, { method: "POST", body: JSON.stringify(Object.assign({ acao: "admin", idToken }, dados)) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.erro || "Falha no robô.");
  return j;
}

async function carregarConfiguracoes() {
  if (!estado.admin) return;
  try {
    const [us, es] = await Promise.all([getDocs(collection(db, "usuarios")), getDocs(collection(db, "empresas"))]);
    cfg.usuarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data()));
    cfg.empresas = es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    cfg.carregado = true;
    renderConfiguracoes();
  } catch (err) {
    setMsg($("cfgMsg"), "Não foi possível carregar os acessos: " + (err.code || err.message), true);
  }
}

function nomeEmpresa(id) {
  const e = cfg.empresas.find((x) => x.id === id);
  return e ? e.nome : (id || "—");
}

function renderConfiguracoes() {
  // filtro de empresas
  const fEmp = $("fEmpresa"), atual = fEmp.value;
  fEmp.textContent = "";
  fEmp.appendChild(el("option", { value: "", text: "Todas as empresas" }));
  cfg.empresas.forEach((e) => fEmp.appendChild(el("option", { value: e.id, text: e.nome })));
  fEmp.value = atual;

  // tabela de usuários
  const busca = $("fBusca").value.trim().toLowerCase();
  const tb = $("tbUsuarios");
  tb.textContent = "";
  const lista = cfg.usuarios
    .filter((u) => !fEmp.value || u.empresaId === fEmp.value)
    .filter((u) => !busca || (u.email + " " + (u.nome || "")).toLowerCase().includes(busca))
    .sort((a, b) => nomeEmpresa(a.empresaId).localeCompare(nomeEmpresa(b.empresaId)) || String(a.nome || a.email).localeCompare(String(b.nome || b.email)));
  if (!lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "7", class: "muted", text: "Nenhum acesso encontrado." })]));
  lista.forEach((u) => {
    const nSis = u.papel === "admin" ? "Todos" : String((u.sistemas || []).length);
    const ativo = u.ativo !== false;
    const bEditar = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
    const bSenha = el("button", { type: "button", class: "lnk-btn", text: "Senha" });
    const bAtivo = el("button", { type: "button", class: "lnk-btn" + (ativo ? " danger" : ""), text: ativo ? "Desativar" : "Ativar" });
    bEditar.addEventListener("click", () => abrirUsuario(u));
    bSenha.addEventListener("click", () => abrirSenha(u));
    bAtivo.addEventListener("click", () => alternarAtivo(u, bAtivo));
    tb.appendChild(el("tr", { class: ativo ? "" : "off" }, [
      el("td", {}, [el("b", { text: u.nome || "—" }), el("span", { class: "muted small td-sub", text: u.email })]),
      el("td", { text: nomeEmpresa(u.empresaId) }),
      el("td", { text: PAPEIS[u.papel] || "Usuário" }),
      el("td", { text: nSis }),
      el("td", { class: "small", text: dataCurta(u.ultimoAcesso) }),
      el("td", {}, [el("span", { class: "badge " + (ativo ? "b-ok" : "b-fora"), text: ativo ? "Ativo" : "Desativado" })]),
      el("td", { class: "td-acoes" }, [bEditar, bSenha, bAtivo])
    ]));
  });

  // empresas
  const le = $("listaEmpresas");
  le.textContent = "";
  cfg.empresas.forEach((e) => {
    const qtd = cfg.usuarios.filter((u) => u.empresaId === e.id).length;
    le.appendChild(el("li", {}, [el("b", { text: e.nome }), el("span", { class: "muted small", text: e.id + " · " + qtd + (qtd === 1 ? " acesso" : " acessos") })]));
  });

  // catálogo
  const lc = $("listaCatalogo");
  lc.textContent = "";
  estado.sistemas.forEach((s) => {
    const info = el("div", { class: "cat-info" }, [el("b", { text: s.nome }), el("span", { class: "muted small", text: (s.plataforma || "") + (s.descricao ? " · " + s.descricao : "") })]);
    const kids = [info];
    if (s.plataforma === "Apps Script") {
      const btn = el("button", {
        type: "button",
        class: "auth-toggle" + (s.auth ? " on" : ""),
        title: s.auth
          ? "Ligado: o portal abre o sistema com o login do usuário (requer AxiaAuth v2 no sistema)."
          : "Desligado: o portal abre o sistema pelo link normal.",
        text: s.auth ? "Login do portal: ligado" : "Login do portal: desligado"
      });
      btn.addEventListener("click", () => alternarAuth(s, btn));
      kids.push(btn);
    }
    lc.appendChild(el("li", {}, kids));
  });
  $("seedBox").hidden = estado.sistemas.length > 0;
}

/* ---------- login do portal por sistema (AxiaAuth) ---------- */
async function alternarAuth(s, botao) {
  const ligar = !s.auth;
  botao.disabled = true;
  try {
    await updateDoc(doc(db, "sistemas", s.id), { auth: ligar });
    s.auth = ligar;
    setMsg($("seedMsg"), "Login do portal " + (ligar ? "ligado" : "desligado") + " em " + s.nome + ".");
    renderConfiguracoes();
  } catch (err) {
    setMsg($("seedMsg"), "Não foi possível alterar: " + (err.code || err.message), true);
    botao.disabled = false;
  }
}

$("fBusca").addEventListener("input", () => cfg.carregado && renderConfiguracoes());
$("fEmpresa").addEventListener("change", () => cfg.carregado && renderConfiguracoes());

/* ---------- diálogo de usuário ---------- */
document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

function preencherEmpresas(sel, valor) {
  sel.textContent = "";
  sel.appendChild(el("option", { value: "", text: "Escolha a empresa" }));
  cfg.empresas.forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
  sel.value = valor || "";
}

function preencherSistemas(marcados, papel) {
  const box = $("uSistemas");
  box.textContent = "";
  const todos = papel === "admin";
  estado.sistemas.forEach((s) => {
    const cb = el("input", { type: "checkbox", value: s.id, checked: todos || (marcados || []).includes(s.id), disabled: todos });
    box.appendChild(el("label", { class: "f-check" }, [cb, " " + s.nome]));
  });
  if (todos) box.appendChild(el("p", { class: "muted small f-span", text: "Administradores da Axia veem todos os sistemas." }));
}

$("uPapel").addEventListener("change", () => {
  const marcados = [...$("uSistemas").querySelectorAll("input:checked")].map((i) => i.value);
  preencherSistemas(marcados, $("uPapel").value);
});
$("btnGerar").addEventListener("click", () => { $("uSenha").value = gerarSenha(); });
$("btnGerar2").addEventListener("click", () => { $("sNova").value = gerarSenha(); });

function abrirUsuario(u) {
  cfg.editando = u || null;
  $("dlgUsuarioTitulo").textContent = u ? "Editar acesso" : "Novo acesso";
  $("uNome").value = u ? (u.nome || "") : "";
  $("uEmail").value = u ? u.email : "";
  $("uEmail").readOnly = !!u;
  preencherEmpresas($("uEmpresa"), u ? u.empresaId : ($("fEmpresa").value || ""));
  $("uPapel").value = u ? (u.papel || "usuario") : "master";
  $("boxSenhaInicial").hidden = !!u;
  $("uSenha").value = u ? "" : gerarSenha();
  $("uTrocar").checked = u ? !!u.trocarSenha : true;
  $("uAtivo").checked = u ? u.ativo !== false : true;
  preencherSistemas(u ? u.sistemas : [], $("uPapel").value);
  setMsg($("dlgUsuarioMsg"), "");
  $("dlgUsuario").showModal();
}
$("btnNovoAcesso").addEventListener("click", () => abrirUsuario(null));

$("formUsuario").addEventListener("submit", async (e) => {
  e.preventDefault();
  const editando = cfg.editando;
  const nome = $("uNome").value.trim();
  const email = $("uEmail").value.trim().toLowerCase();
  const empresaId = $("uEmpresa").value;
  const papel = $("uPapel").value;
  const senha = $("uSenha").value.trim();
  const sistemas = papel === "admin" ? [] : [...$("uSistemas").querySelectorAll("input:checked")].map((i) => i.value);
  const msg = $("dlgUsuarioMsg");
  if (!nome) return setMsg(msg, "Informe o nome do usuário.", true);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg(msg, "Informe um e-mail válido.", true);
  if (!empresaId) return setMsg(msg, "Escolha a empresa.", true);
  if (!editando && senha.length < 8) return setMsg(msg, "A senha inicial precisa ter pelo menos 8 caracteres.", true);
  if (!editando && cfg.usuarios.some((u) => u.email === email)) return setMsg(msg, "Já existe um acesso com esse e-mail. Use Editar.", true);
  if (editando && editando.email === estado.email && (papel !== "admin" || !$("uAtivo").checked)) {
    return setMsg(msg, "Você não pode tirar o seu próprio perfil de administrador nem se desativar.", true);
  }

  $("btnSalvarUsuario").disabled = true;
  setMsg(msg, "Salvando...");
  try {
    const ativo = $("uAtivo").checked;
    if (!editando) {
      await chamarRobo({ op: "criar", email, senha, nome });
    } else if ((editando.ativo !== false) !== ativo) {
      await chamarRobo({ op: "ativo", email, ativo });
    }
    const dados = { nome, empresaId, papel, sistemas, ativo, trocarSenha: $("uTrocar").checked, atualizadoEm: serverTimestamp() };
    if (!editando) dados.criadoEm = serverTimestamp();
    await setDoc(doc(db, "usuarios", email), dados, { merge: true });
    $("dlgUsuario").close();
    if (!editando) {
      setMsg($("cfgMsg"), "Acesso criado para " + email + ". Senha inicial: " + senha + " (envie ao cliente; ele troca no primeiro acesso).");
    } else {
      setMsg($("cfgMsg"), "Acesso de " + email + " atualizado.");
    }
    await carregarConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível salvar: " + (err.message || err.code), true);
  } finally {
    $("btnSalvarUsuario").disabled = false;
  }
});

/* ---------- diálogo de senha ---------- */
function abrirSenha(u) {
  cfg.senhaDe = u;
  $("sEmail").textContent = u.email;
  $("sNova").value = gerarSenha();
  $("sTrocar").checked = true;
  setMsg($("dlgSenhaMsg"), "");
  $("dlgSenha").showModal();
}

$("formSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const u = cfg.senhaDe, nova = $("sNova").value.trim(), msg = $("dlgSenhaMsg");
  if (nova.length < 8) return setMsg(msg, "A senha precisa ter pelo menos 8 caracteres.", true);
  setMsg(msg, "Salvando...");
  try {
    await chamarRobo({ op: "senha", email: u.email, senha: nova });
    await setDoc(doc(db, "usuarios", u.email), { trocarSenha: $("sTrocar").checked, atualizadoEm: serverTimestamp() }, { merge: true });
    setMsg(msg, "Senha definida: " + nova + " (envie ao usuário).");
    carregarConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível definir a senha: " + (err.message || err.code), true);
  }
});

$("btnEnviarReset").addEventListener("click", async () => {
  const u = cfg.senhaDe, msg = $("dlgSenhaMsg");
  try {
    await sendPasswordResetEmail(auth, u.email, { url: location.origin + "/portal/" });
    setMsg(msg, "E-mail de redefinição enviado para " + u.email + ".");
  } catch (err) {
    setMsg(msg, "Não foi possível enviar: " + friendlyError(err), true);
  }
});

/* ---------- ativar / desativar ---------- */
async function alternarAtivo(u, botao) {
  if (u.email === estado.email) { setMsg($("cfgMsg"), "Você não pode desativar o próprio acesso.", true); return; }
  const ativar = u.ativo === false;
  botao.disabled = true;
  setMsg($("cfgMsg"), (ativar ? "Ativando " : "Desativando ") + u.email + "...");
  try {
    await chamarRobo({ op: "ativo", email: u.email, ativo: ativar });
    await setDoc(doc(db, "usuarios", u.email), { ativo: ativar, atualizadoEm: serverTimestamp() }, { merge: true });
    setMsg($("cfgMsg"), "Acesso de " + u.email + (ativar ? " ativado." : " desativado."));
    await carregarConfiguracoes();
  } catch (err) {
    setMsg($("cfgMsg"), "Não foi possível alterar: " + (err.message || err.code), true);
    botao.disabled = false;
  }
}

/* ---------- empresas ---------- */
$("formEmpresa").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = $("empNome").value.trim();
  const id = slug(nome);
  if (!nome || !id) return setMsg($("empMsg"), "Informe o nome da empresa.", true);
  if (cfg.empresas.some((x) => x.id === id)) return setMsg($("empMsg"), "Essa empresa já existe.", true);
  try {
    await setDoc(doc(db, "empresas", id), { nome, criadoEm: serverTimestamp() });
    $("empNome").value = "";
    setMsg($("empMsg"), "Empresa " + nome + " adicionada.");
    await carregarConfiguracoes();
  } catch (err) {
    setMsg($("empMsg"), "Não foi possível adicionar: " + (err.code || err.message), true);
  }
});

/* ---------- catálogo inicial ---------- */
$("btnSeed").addEventListener("click", async () => {
  $("btnSeed").disabled = true;
  setMsg($("seedMsg"), "Gravando...");
  try {
    const batch = writeBatch(db);
    CATALOGO.forEach((s) => {
      const { id, ...dados } = s;
      batch.set(doc(db, "sistemas", id), Object.assign({ monitorar: true, ativo: true, auth: false }, dados));
    });
    await batch.commit();
    setMsg($("seedMsg"), "Catálogo carregado com " + CATALOGO.length + " sistemas.");
  } catch (e) {
    setMsg($("seedMsg"), "Não foi possível gravar: " + (e.code || e.message), true);
    $("btnSeed").disabled = false;
  }
});
