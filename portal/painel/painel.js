// Painel de monitoramento da Axia (somente administradores).
// Lê do Firestore: sistemas (catálogo), status (última verificação do robô) e metricas (por dia e hora).

import { firebaseConfig } from "../firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
const [{ initializeApp }, fbAuth, fbStore] = await Promise.all([
  import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
]);
const { getAuth, onAuthStateChanged, signOut } = fbAuth;
const { getFirestore, doc, getDoc, collection, onSnapshot, query, where, getDocs, writeBatch } = fbStore;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const FUSO = "America/Sao_Paulo";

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

/* ---------- tema e sair ---------- */
$("themeBtn").addEventListener("click", () => {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  try { localStorage.setItem("axia-painel-theme", next); } catch (e) {}
});
$("btnSair").addEventListener("click", () => signOut(auth).then(() => { location.href = "/portal/"; }));

function show(id) {
  ["view-loading", "view-denied", "view-app"].forEach((v) => { $(v).hidden = v !== id; });
}

/* ---------- datas ---------- */
function diaHora(d) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: p.year + p.month + p.day, hora: String(p.hour === "24" ? "00" : p.hour).padStart(2, "0") };
}
function ultimas24h() {
  const out = [];
  const agora = Date.now();
  for (let i = 23; i >= 0; i--) out.push(diaHora(new Date(agora - i * 3600000)));
  return out;
}
function relativo(iso) {
  if (!iso) return "nunca";
  const t = iso.toDate ? iso.toDate().getTime() : new Date(iso).getTime();
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return "há " + min + " min";
  const h = Math.round(min / 60);
  return "há " + h + " h";
}

/* ---------- estado ---------- */
let sistemas = [];
let status = {};
let metricas = {};

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (k === "text") n.textContent = v; else if (k === "style") n.setAttribute("style", v); else n.setAttribute(k, v);
  });
  (kids || []).forEach((c) => c && n.appendChild(c));
  return n;
}

function soma(obj) { return Object.values(obj || {}).reduce((a, b) => a + (Number(b) || 0), 0); }

function render() {
  const horas = ultimas24h();
  const hoje = diaHora(new Date()).dia;
  const grid = $("grid");
  grid.textContent = "";

  let noAr = 0, comStatus = 0, onlineTot = 0, acessosTot = 0, uptimeSoma = 0, uptimeN = 0;
  const usuariosHoje = new Set();

  sistemas.forEach((s) => {
    const st = status[s.id];
    const mHoje = metricas[s.id + "_" + hoje] || {};
    const temTelemetria = Object.keys(mHoje.usuarios || {}).length > 0 || soma(mHoje.acessos) > 0 || (st && st.online > 0);

    // barras de disponibilidade por hora (24 h)
    let checks = 0, ups = 0, msSoma = 0;
    const barras = horas.map(({ dia, hora }) => {
      const m = metricas[s.id + "_" + dia] || {};
      const c = (m.checks || {})["h" + hora] || 0;
      const u = (m.ups || {})["h" + hora] || 0;
      checks += c; ups += u; msSoma += (m.msSoma || {})["h" + hora] || 0;
      return c ? u / c : null;
    });
    const uptime = checks ? (ups / checks) : null;
    if (uptime !== null) { uptimeSoma += uptime; uptimeN++; }

    const estado = st ? st.estado : "sem-dados";
    if (st) { comStatus++; if (st.up) noAr++; }
    onlineTot += st ? (st.online || 0) : 0;
    acessosTot += soma(mHoje.acessos);
    Object.keys(mHoje.usuarios || {}).forEach((u) => usuariosHoje.add(u));

    const rotulo = { ok: "No ar", lento: "Lento", fora: "Fora do ar", "sem-dados": "Aguardando" }[estado] || estado;
    const icon = el("span", { class: "app-icon", style: "background:" + (s.cor || "#2BC4C4") });
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "20"); svg.setAttribute("height", "20"); svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "#0A1C2E"); svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS(ns, "path"); path.setAttribute("d", s.icone || "M4 5h16v14H4z"); svg.appendChild(path);
    icon.appendChild(svg);

    const bars = el("div", { class: "bars24", role: "img", "aria-label": "Disponibilidade por hora nas últimas 24 horas" });
    barras.forEach((v, i) => {
      const cls = v === null ? "nd" : v >= 0.999 ? "ok" : v >= 0.5 ? "warn" : "down";
      bars.appendChild(el("i", { class: cls, title: horas[i].hora + "h: " + (v === null ? "sem verificação" : Math.round(v * 100) + "%") }));
    });

    const stat = (label, valor, sub) => el("div", { class: "mstat" }, [el("span", { class: "mstat-l", text: label }), el("b", { text: valor }), sub ? el("span", { class: "mstat-s", text: sub }) : null]);

    const card = el("article", { class: "mon-card st-" + estado }, [
      el("div", { class: "mon-head" }, [
        icon,
        el("div", { class: "mon-name" }, [el("b", { text: s.nome }), el("span", { class: "muted", text: s.plataforma ? s.plataforma + " · " + (s.descricao || "") : (s.descricao || "") })]),
        el("span", { class: "badge b-" + estado, text: rotulo })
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
        el("a", { href: s.url, target: "_blank", rel: "noopener", class: "small", text: "Abrir ↗" })
      ])
    ]);
    if (st && st.usuariosOnline && st.usuariosOnline.length) {
      card.insertBefore(el("p", { class: "online-list small", text: "Online: " + st.usuariosOnline.join(", ") }), card.lastChild);
    }
    grid.appendChild(card);
  });

  $("kNoAr").textContent = comStatus ? noAr + "/" + sistemas.length : "–";
  $("kNoArSub").textContent = comStatus ? (sistemas.length - noAr ? (sistemas.length - noAr) + " com problema ou sem dados" : "todos respondendo") : "aguardando o robô";
  $("kOnline").textContent = comStatus ? onlineTot : "–";
  $("kUsuarios").textContent = usuariosHoje.size || (comStatus ? 0 : "–");
  $("kAcessos").textContent = comStatus ? acessosTot : "–";
  $("kUptime").textContent = uptimeN ? ((uptimeSoma / uptimeN) * 100).toFixed(1) + "%" : "–";
  $("avisoRobo").hidden = comStatus > 0 || sistemas.length === 0;
  $("atualizado").textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/* ---------- catálogo inicial ---------- */
$("btnSeed").addEventListener("click", async () => {
  $("btnSeed").disabled = true;
  $("seedMsg").textContent = "Gravando...";
  try {
    const batch = writeBatch(db);
    CATALOGO.forEach((s) => {
      const { id, ...dados } = s;
      batch.set(doc(db, "sistemas", id), Object.assign({ monitorar: true, ativo: true, auth: false }, dados));
    });
    await batch.commit();
    $("seedMsg").textContent = "Catálogo carregado com " + CATALOGO.length + " sistemas.";
  } catch (e) {
    $("seedMsg").textContent = "Não foi possível gravar: " + (e.code || e.message);
    $("btnSeed").disabled = false;
  }
});

/* ---------- início ---------- */
let unsubs = [];
onAuthStateChanged(auth, async (user) => {
  unsubs.forEach((u) => u()); unsubs = [];
  if (!user) { $("deniedText").textContent = "Entre na Área do cliente com uma conta de administrador."; show("view-denied"); return; }
  const email = (user.email || "").toLowerCase();
  const u = await getDoc(doc(db, "usuarios", email)).catch(() => null);
  if (!u || !u.exists() || u.data().papel !== "admin") {
    $("deniedText").textContent = "A conta " + email + " não é administradora.";
    show("view-denied");
    return;
  }
  show("view-app");

  unsubs.push(onSnapshot(collection(db, "sistemas"), (snap) => {
    sistemas = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((s) => s.ativo !== false);
    sistemas.sort((a, b) => (a.ordem || 99) - (b.ordem || 99) || String(a.nome).localeCompare(String(b.nome)));
    $("avisoCatalogo").hidden = sistemas.length > 0;
    render();
  }));
  unsubs.push(onSnapshot(collection(db, "status"), (snap) => {
    status = {}; snap.docs.forEach((d) => { status[d.id] = d.data(); });
    render();
  }));

  async function carregarMetricas() {
    const dias = [...new Set(ultimas24h().map((x) => x.dia))];
    const snap = await getDocs(query(collection(db, "metricas"), where("dia", "in", dias)));
    metricas = {}; snap.docs.forEach((d) => { metricas[d.id] = d.data(); });
    render();
  }
  await carregarMetricas().catch(() => {});
  const timer = setInterval(() => carregarMetricas().catch(() => {}), 60000);
  unsubs.push(() => clearInterval(timer));
});
