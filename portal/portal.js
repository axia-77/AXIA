// Área do cliente Axia: login único (Google ou link por e-mail) + lista de sistemas por empresa.
// Dados no Firestore:
//   usuarios/{email em minúsculas} -> { nome, empresaId, papel: "cliente" | "admin", ativo: true }
//   empresas/{empresaId}           -> { nome, chamadosUrl?, sistemas: [ { id, nome, descricao, url, cor, icone, auth } ] }
//     auth: true  = o sistema usa a biblioteca AxiaAuth (Apps Script) e recebe o token de login
//     icone       = atributo "d" de um caminho SVG 24x24 (opcional)

import { firebaseConfig, WHATSAPP } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const VIEWS = ["view-loading", "view-login", "view-sent", "view-confirm", "view-noaccess", "view-app"];
const EMAIL_KEY = "axia-portal-email";
const DEFAULT_ICON = "M4 5h16v14H4zM4 9h16";

function show(view) {
  VIEWS.forEach((v) => { $(v).hidden = v !== view; });
}

function waLink(msg) {
  return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(msg);
}

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (e) { return null; }
  return null;
}

function setMsg(el, text, isError) {
  el.textContent = text || "";
  el.classList.toggle("err", !!isError);
}

function friendlyError(err) {
  const code = (err && err.code) || "";
  if (code.includes("popup-closed")) return "A janela de login foi fechada antes de concluir.";
  if (code.includes("popup-blocked")) return "O navegador bloqueou a janela de login. Permita pop-ups para este site.";
  if (code.includes("invalid-email")) return "Esse e-mail não parece válido.";
  if (code.includes("unauthorized-domain")) return "Este endereço ainda não está autorizado no login. Avise a Axia.";
  if (code.includes("invalid-action-code") || code.includes("expired-action-code")) return "Esse link já foi usado ou expirou. Peça um novo.";
  if (code.includes("too-many-requests")) return "Muitas tentativas. Aguarde alguns minutos.";
  return "Não foi possível entrar agora. Tente de novo ou fale com a Axia.";
}

/* ---------- links de WhatsApp ---------- */
document.querySelectorAll("[data-wa]").forEach((a) => { a.href = waLink(a.getAttribute("data-wa")); });

/* ---------- tema ---------- */
const root = document.documentElement;
$("themeBtn").addEventListener("click", () => {
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  store("axia-portal-theme", next);
});

/* ---------- configuração pendente ---------- */
if (!firebaseConfig.apiKey) {
  show("view-login");
  $("btnGoogle").disabled = true;
  $("btnEmail").disabled = true;
  setMsg($("loginMsg"), "A Área do cliente está sendo configurada. Enquanto isso, fale com a Axia pelo WhatsApp.", false);
  throw new Error("firebase-config.js sem apiKey");
}

const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
let fbApp, fbAuth, fbStore;
try {
  [fbApp, fbAuth, fbStore] = await Promise.all([
    import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
  ]);
} catch (err) {
  show("view-login");
  $("btnGoogle").disabled = true;
  $("btnEmail").disabled = true;
  setMsg($("loginMsg"), "Não foi possível carregar o login. Verifique a conexão e recarregue a página.", true);
  throw err;
}
const { initializeApp } = fbApp;
const {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut,
  sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink, setPersistence, browserLocalPersistence
} = fbAuth;
const { getFirestore, doc, getDoc, collection, getDocs } = fbStore;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "pt";
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

/* ---------- login com Google ---------- */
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

/* ---------- login por link no e-mail ---------- */
$("formEmail").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    setMsg($("loginMsg"), "Digite um e-mail válido.", true);
    return;
  }
  $("btnEmail").disabled = true;
  setMsg($("loginMsg"), "Enviando...");
  try {
    await sendSignInLinkToEmail(auth, email, {
      url: location.origin + "/portal/",
      handleCodeInApp: true
    });
    store(EMAIL_KEY, email);
    $("sentTo").textContent = email;
    show("view-sent");
  } catch (err) {
    setMsg($("loginMsg"), friendlyError(err), true);
  } finally {
    $("btnEmail").disabled = false;
  }
});

$("backToLogin").addEventListener("click", (e) => { e.preventDefault(); show("view-login"); });

async function completeEmailLink(email) {
  try {
    await signInWithEmailLink(auth, email, location.href);
    store(EMAIL_KEY, null);
    history.replaceState(null, "", "/portal/");
  } catch (err) {
    show("view-confirm");
    setMsg($("confirmMsg"), friendlyError(err), true);
  }
}

let handlingLink = false;
if (isSignInWithEmailLink(auth, location.href)) {
  handlingLink = true;
  const saved = store(EMAIL_KEY);
  if (saved) {
    completeEmailLink(saved);
  } else {
    show("view-confirm");
    $("formConfirm").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = $("emailConfirm").value.trim().toLowerCase();
      if (email) completeEmailLink(email);
    });
  }
}

/* ---------- sair ---------- */
document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", () => signOut(auth)));

/* ---------- navegação lateral ---------- */
document.querySelectorAll(".p-nav").forEach((a) => {
  a.addEventListener("click", () => {
    document.querySelectorAll(".p-nav").forEach((x) => x.classList.toggle("on", x === a));
  });
});

/* ---------- portal ---------- */
function el(tag, attrs, children) {
  const n = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (k === "text") n.textContent = v;
    else if (k === "style") n.setAttribute("style", v);
    else n.setAttribute(k, v);
  });
  (children || []).forEach((c) => n.appendChild(c));
  return n;
}

function svgIcon(d) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "22"); svg.setAttribute("height", "22"); svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "#0A1C2E"); svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", d || DEFAULT_ICON);
  svg.appendChild(p);
  return svg;
}

async function openSystem(sys, user) {
  let url = sys.url;
  if (sys.auth) {
    const token = await user.getIdToken(true);
    url += (url.includes("?") ? "&" : "?") + "axia_token=" + encodeURIComponent(token);
  }
  window.open(url, "_blank", "noopener");
}

function renderApps(sistemas, user) {
  const wrap = $("apps");
  wrap.textContent = "";
  $("appsEmpty").hidden = sistemas.length > 0;
  sistemas.forEach((s) => {
    let host = "";
    try { host = new URL(s.url).host; } catch (e) { host = ""; }
    const btn = el("button", { type: "button", class: "app-open" }, []);
    btn.textContent = "Acessar sistema ↗";
    btn.addEventListener("click", () => openSystem(s, user).catch(() => alertBox("Não foi possível abrir o sistema. Tente de novo.")));
    const icon = el("span", { class: "app-icon", style: "background:" + (s.cor || "#2BC4C4") }, [svgIcon(s.icone)]);
    const head = el("div", { class: "app-head" }, [
      icon,
      el("span", { class: "app-name" }, [el("b", { text: s.nome || "Sistema" }), el("span", { class: "muted", text: s.descricao || "" })])
    ]);
    wrap.appendChild(el("div", { class: "app-card" }, [head, el("span", { class: "mono muted app-url", text: host }), btn]));
  });
}

function alertBox(text) {
  const m = $("ticketsText");
  m.textContent = text;
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    // Durante o login por link, a tela é controlada por completeEmailLink / view-confirm.
    if (!handlingLink) show("view-login");
    return;
  }
  handlingLink = false;
  show("view-loading");
  const email = (user.email || "").toLowerCase();
  try {
    const uSnap = await getDoc(doc(db, "usuarios", email));
    const u = uSnap.exists() ? uSnap.data() : null;
    if (!u || u.ativo === false || !u.empresaId) {
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    const eSnap = await getDoc(doc(db, "empresas", u.empresaId));
    const emp = eSnap.exists() ? eSnap.data() : { nome: u.empresaId, sistemas: [] };
    const nome = u.nome || user.displayName || email;

    $("userName").textContent = nome.split(" ")[0];
    $("companyName").textContent = emp.nome || "sua empresa";
    $("acctName").textContent = nome;
    $("acctEmail").textContent = email;
    $("acctCompany").textContent = emp.nome || "—";

    const ticketUrl = emp.chamadosUrl || waLink("Olá, quero abrir um chamado. Empresa: " + (emp.nome || "") + ". Usuário: " + email);
    ["btnTicket", "btnTicket2"].forEach((id) => { $(id).href = ticketUrl; });
    if (emp.chamadosUrl) $("ticketsText").textContent = "Abra e acompanhe seus chamados no SigaTI.";

    let sistemas = Array.isArray(emp.sistemas) ? emp.sistemas : [];
    if (u.papel === "admin") {
      // Administrador da Axia vê o catálogo completo de sistemas
      try {
        const snap = await getDocs(collection(db, "sistemas"));
        const cat = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((x) => x.ativo !== false);
        cat.sort((a, b) => (a.ordem || 99) - (b.ordem || 99) || String(a.nome).localeCompare(String(b.nome)));
        if (cat.length) sistemas = cat;
      } catch (e) { /* mantém a lista da empresa */ }
      $("navPainel").hidden = false;
      $("companyName").textContent = (emp.nome || "Axia") + " · administrador";
    }
    renderApps(sistemas, user);
    show("view-app");
  } catch (err) {
    $("noAccessEmail").textContent = email;
    show("view-noaccess");
  }
});
