// APIS: LYNX — monitoramento (ajustes de 07/12/2026), etapa L1: painel NOC, alvos programáveis e eventos.
//
// As sondas das lojas (SigaTI Sonda) continuam enviando para o SigaTI_Coletor (planilha do SigaTI). O robô Axia Monitor,
// a cada 5 minutos, leva os alvos daqui para a planilha e traz o estado de volta:
//   empresas/{e}/lynx/config   -> { planilhaId (só a Axia), alvosVersao, alvosSincVersao, sincEm, erro, importadoEm, ... }
//   empresas/{e}/lynx/estado   -> { atualizadoEm, alvos: { [id]: { e, desde, ult, lat, perda, det, up1, up7, up30 } },
//                                   sondas: [{ id, loja, host, ip, versao, ult, alvos, fora, online }] }
//   empresas/{e}/lynxAlvos/{id} -> { nome, categoria, loja, host, metodo: PING|TCP|HTTP, porta, criticidade: ALTA|MEDIA|BAIXA,
//                                   horario: 24x7|COMERCIAL, limiteMs, ativo, referencia, obs, origem, atualizadoEm, atualizadoPor }
//   empresas/{e}/lynxEventos/{id} -> { quando, alvoId, nome, categoria, loja, criticidade, de, para, detalhe, duracaoMin }
//   empresas/{e}/lynx/velocidade -> { pedido: { id, por, em, status: aguardando|testando|concluido|erro|expirou|cancelado, loja },
//                                   ultimo: { down, up, ping, jitter, perda, ip, operadora, link, em, ... }, historico: [...] } (só o robô grava)
//   empresas/{e}/lynx/unifi -> { em, aparelhos: [{ n, ip, mac, mod, st, v, upd, host }], sites: [{ nome, contagens }] } (robô, via api.ui.com)
//   sondas[].rec -> recursos do servidor da sonda (Tatu 1.1+): { ramTotalMB, ramLivreMB, cpu, ligadoH, so, discos: [{ u, rot, totalGB, livreGB }] }
// Estados (do coletor): OK, DEGRADADO, DOWN, VERIFICANDO, FORA_HORARIO, SEM_DADOS.

import { ler } from "./unidade.js?v=20261228c";
export const CATEGORIAS = [
  { id: "LINK", nome: "Links de internet", dica: "IP público do link, testado pela sonda de OUTRA loja." },
  { id: "VPN", nome: "Túneis VPN", dica: "IP interno da outra loja, testado pela sonda desta loja através do túnel." },
  { id: "FIREWALL", nome: "Firewall", dica: "IP LAN do firewall. Use TCP 443 se o ping estiver bloqueado." },
  { id: "SERVIDOR", nome: "Servidores", dica: "" },
  { id: "WIFI", nome: "Wi-Fi", dica: "IP de cada AP ou da controladora (UniFi: TCP 8443)." },
  { id: "SWITCH", nome: "Switches", dica: "" },
  { id: "CFTV", nome: "CFTV (DVR / NVR)", dica: "" },
  { id: "IMPRESSORA", nome: "Impressoras", dica: "TCP 9100 costuma funcionar melhor que ping." },
  { id: "COLETOR", nome: "Coletores de dados", dica: "Precisa de IP fixo ou reserva de DHCP." },
  { id: "COMPUTADOR", nome: "Computadores", dica: "O firewall do Windows bloqueia ping: libere o ICMP ou use TCP 445/3389." },
  { id: "OUTRO", nome: "Outros", dica: "" }
];
export const ESTADOS = {
  OK: { nome: "No ar", cls: "lx-ok", peso: 1 }, DEGRADADO: { nome: "Lento", cls: "lx-deg", peso: 3 }, DOWN: { nome: "Fora do ar", cls: "lx-down", peso: 4 },
  VERIFICANDO: { nome: "Verificando", cls: "lx-ver", peso: 2 }, FORA_HORARIO: { nome: "Fora do horário", cls: "lx-off", peso: 0 },
  SEM_DADOS: { nome: "Sem dados", cls: "lx-sem", peso: 2 }
};
const CRIT = { ALTA: { nome: "Alta", peso: 3 }, MEDIA: { nome: "Média", peso: 2 }, BAIXA: { nome: "Baixa", peso: 1 } };
const nomeCat = (id) => (CATEGORIAS.find((c) => c.id === id) || { nome: id || "Outros" }).nome;

/* ---------- funções puras ---------- */
/** Junta cadastro + estado: lista de alvos com o estado atual (alvo sem leitura = SEM_DADOS; inativo fica de fora). */
export function montarAlvos(cadastro, estado) {
  const st = (estado && estado.alvos) || {};
  return cadastro.filter((a) => a.ativo !== false).map((a) => Object.assign({}, a, { st: st[a.id] || { e: "SEM_DADOS" } }));
}
/** Pior estado de uma lista (para a célula loja × categoria). */
export function piorEstado(lista) {
  let pior = null;
  lista.forEach((a) => { const e = a.st.e; if (!pior || (ESTADOS[e] || ESTADOS.SEM_DADOS).peso > (ESTADOS[pior] || ESTADOS.SEM_DADOS).peso) pior = e; });
  return pior;
}
/** Problemas agora: fora do ar, lentos e sem dados, do mais grave (criticidade, estado) e mais antigo para o mais novo. */
export function problemas(alvos) {
  return alvos.filter((a) => ["DOWN", "DEGRADADO", "SEM_DADOS"].includes(a.st.e))
    .sort((a, b) => (CRIT[b.criticidade] || CRIT.MEDIA).peso - (CRIT[a.criticidade] || CRIT.MEDIA).peso
      || ESTADOS[b.st.e].peso - ESTADOS[a.st.e].peso || String(a.st.desde).localeCompare(String(b.st.desde)));
}
export function contar(alvos) {
  const c = { total: alvos.length, OK: 0, DEGRADADO: 0, DOWN: 0, FORA_HORARIO: 0, SEM_DADOS: 0, VERIFICANDO: 0 };
  alvos.forEach((a) => { c[a.st.e] = (c[a.st.e] || 0) + 1; });
  return c;
}
/** "há 3 h 10 min" a partir de um ISO. */
export function haQuanto(iso, agora) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return "";
  let m = Math.max(0, Math.round(((agora || new Date()) - d) / 60000));
  if (m < 1) return "agora";
  if (m < 60) return "há " + m + " min";
  const h = Math.floor(m / 60); m %= 60;
  if (h < 24) return "há " + h + " h" + (m ? " " + m + " min" : "");
  return "há " + Math.floor(h / 24) + " d " + (h % 24) + " h";
}
/** Alertas dos recursos de um servidor de sonda: disco com pouco espaço, RAM ou CPU no limite. */
export function alertasRecursos(rec) {
  const a = [];
  if (!rec) return a;
  (rec.discos || []).forEach((d) => {
    const livre = d.totalGB ? d.livreGB / d.totalGB * 100 : 100;
    if (livre < 10) a.push({ nivel: "DOWN", texto: "Disco " + d.u + " com " + fmtGB(d.livreGB) + " livres (" + Math.round(livre) + "%)" });
    else if (livre < 20) a.push({ nivel: "DEGRADADO", texto: "Disco " + d.u + " com " + fmtGB(d.livreGB) + " livres (" + Math.round(livre) + "%)" });
  });
  if (rec.ramTotalMB) {
    const uso = (1 - rec.ramLivreMB / rec.ramTotalMB) * 100;
    if (uso >= 95) a.push({ nivel: "DOWN", texto: "Memória RAM em " + Math.round(uso) + "%" });
    else if (uso >= 90) a.push({ nivel: "DEGRADADO", texto: "Memória RAM em " + Math.round(uso) + "%" });
  }
  if (rec.cpu >= 95) a.push({ nivel: "DEGRADADO", texto: "CPU em " + Math.round(rec.cpu) + "%" });
  return a;
}
export function fmtGB(gb) {
  if (gb === null || gb === undefined) return "—";
  return gb >= 1000 ? (gb / 1024).toFixed(2).replace(".", ",") + " TB" : Math.round(gb).toLocaleString("pt-BR") + " GB";
}
/** "Tatu 1.1.0" -> true se for 1.1 ou mais novo (o que faz teste de velocidade e manda recursos). */
export function tatuNovo(versao) {
  const m = /(\d+)\.(\d+)/.exec(String(versao || ""));
  return !!m && /tatu/i.test(versao) && (Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 1));
}
/** Só as sondas Tatu, e de cada máquina só a instalação mais recente (reinstalar gera um ID novo). */
export function sondasAtivas(sondas) {
  const porHost = {};
  (sondas || []).filter((x) => /tatu/i.test(x.versao || "")).forEach((x) => {
    const k = (x.loja || "") + "|" + (x.host || x.id);
    const atual = porHost[k];
    if (!atual || (x.online === true) > (atual.online === true) || ((x.online === true) === (atual.online === true) && String(x.ult) > String(atual.ult))) porHost[k] = x;
  });
  return Object.values(porHost);
}
/** Operadora do link: campo "operadora" do alvo ou, se vazio, pelo nome (X1 Vivo, X2 Claro, X3 Algar; na Tantto o X2 é a NIP). */
export const OPERADORAS = {
  VIVO: { nome: "Vivo", cor: "#3B6FE0" }, CLARO: { nome: "Claro", cor: "#E0313B" }, ALGAR: { nome: "Algar", cor: "#1FA866" },
  NIP: { nome: "NIP", cor: "#8E5CD8" }, AZURE: { nome: "Azure", cor: "#0EA5C6" }, OUTRA: { nome: "Outra", cor: "#7A8899" }
};
export function operadoraDoLink(a) {
  const o = String((a && a.operadora) || "").toUpperCase();
  if (OPERADORAS[o]) return Object.assign({ id: o }, OPERADORAS[o]);
  const nome = String((a && a.nome) || "");
  const tantto = /tantto|rosa boni/i.test(nome + " " + ((a && a.lojaDona) || ""));
  const m = /X\s*-?\s*(\d)/i.exec(nome);
  const id = /azure/i.test(nome) ? "AZURE" : !m ? "OUTRA" : m[1] === "1" ? "VIVO" : m[1] === "2" ? (tantto ? "NIP" : "CLARO") : m[1] === "3" ? "ALGAR" : "OUTRA";
  return Object.assign({ id, x: m ? "X" + m[1] : "" }, OPERADORAS[id]);
}
const fmtMbps = (v) => (v === null || v === undefined ? "—" : (v >= 100 ? Math.round(v) : String(v).replace(".", ",")));

/** Valida o formulário do alvo. Devolve { dados } ou { erro }. */
export function validarAlvo(d) {
  const x = Object.assign({}, d);
  x.nome = String(x.nome || "").trim(); x.host = String(x.host || "").trim(); x.loja = String(x.loja || "").trim();
  if (!x.nome) return { erro: "Informe o nome." };
  if (!x.loja) return { erro: "Escolha a loja (sonda) que vai testar este alvo." };
  if (!["PING", "TCP", "HTTP"].includes(x.metodo)) return { erro: "Método inválido." };
  if (!x.host) return { erro: "Informe o IP, o nome do equipamento ou o endereço." };
  if (x.metodo === "HTTP" && !/^https?:\/\/\S+$/i.test(x.host)) return { erro: "Para HTTP, o endereço começa com http:// ou https://." };
  if (x.metodo !== "HTTP" && !/^[A-Za-z0-9.\-:_]+$/.test(x.host)) return { erro: "IP ou nome inválido (sem espaços, sem http://)." };
  x.porta = x.metodo === "TCP" ? Number(x.porta) : null;
  if (x.metodo === "TCP" && !(x.porta >= 1 && x.porta <= 65535)) return { erro: "Informe a porta TCP (1 a 65535)." };
  x.limiteMs = x.limiteMs === "" || x.limiteMs === null || x.limiteMs === undefined ? null : Number(x.limiteMs);
  if (x.limiteMs !== null && !(x.limiteMs >= 10 && x.limiteMs <= 10000)) return { erro: "Limite de latência entre 10 e 10000 ms (ou deixe em branco: 300 ms)." };
  if (!CRIT[x.criticidade]) x.criticidade = "MEDIA";
  if (x.horario !== "COMERCIAL") x.horario = "24x7";
  if (!CATEGORIAS.some((c) => c.id === x.categoria)) x.categoria = "OUTRO";
  return { dados: x };
}

/* ============================================================
 * Tela
 * ============================================================ */
export function criarLynx(ctx) {
  const { db, fs, estado, el, $, setMsg, baixarCsv, roboUrl } = ctx;
  const { doc, getDocs, setDoc, updateDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch } = fs;
  const st = {
    iniciado: false, empresaId: "", empresas: [], aba: "painel", unsubs: [], cadastro: [], estado: null, config: null, eventos: [],
    filtro: { loja: "", cat: "", busca: "", estado: "" }, ed: null, det: null, relogio: null,
    vel: null, unifi: null, tv: false, pedindo: false, somAberto: false
  };
  const gestor = () => estado.admin || estado.master;
  const col = (n) => collection(db, "empresas", st.empresaId, n);

  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "lynx", idToken, empresaId: st.empresaId }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha no robô.");
    return j;
  }

  async function entrar(opcoes) {
    st.tv = !!(opcoes && opcoes.tv);
    if (st.tv) st.aba = "painel";
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        // L4 (10/12): a empresa escolhida segue a pessoa em qualquer aparelho. Antes ficava só no navegador
        // (localStorage): em casa, na TV ou no celular o LYNX abria na empresa da própria Axia, sem dados.
        // Ordem: ?empresa= no endereço (TV) > a última escolhida (perfil no Firestore) > este navegador > a própria.
        const existe = (id) => !!id && st.empresas.some((e) => e.id === id);
        const daUrl = new URLSearchParams(location.search).get("empresa") || "";
        const doPerfil = (estado.perfil && estado.perfil.lynxEmpresa) || "";
        let salvo = ""; try { salvo = localStorage.getItem("axia-lx-empresa") || ""; } catch (e) {}
        st.empresaId = existe(daUrl) ? daUrl : existe(doPerfil) ? doPerfil : existe(salvo) ? salvo : estado.empresa.id;
      } else st.empresaId = estado.empresa.id;
      escutar();
    }
    const selE = $("lxEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin && !selE.options.length) st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
    if (estado.admin) selE.value = st.empresaId;
    document.querySelectorAll("#lxAbas [data-gestor]").forEach((b) => { b.hidden = !gestor(); });
    render();
    clearInterval(st.relogio);
    st.relogio = setInterval(() => { if (!$("lxConteudo").closest(".p-page").hidden) render(); else clearInterval(st.relogio); }, 60000);
  }
  function sair() {
    zerarAlarme();
    st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false; st.tokenGerado = null;
    st.cadastro = []; st.estado = null; st.config = null; st.eventos = []; st.vel = null; st.unifi = null;
    clearInterval(st.relogio);
  }
  function escutar() {
    zerarAlarme();
    st.unsubs.forEach((u) => u()); st.unsubs = [];
    st.cadastro = []; st.estado = null; st.config = null; st.eventos = []; st.vel = null; st.unifi = null;
    const erro = (err) => setMsg($("lxMsg"), "Não foi possível carregar: " + (err.code || err.message), true);
    st.unsubs.push(onSnapshot(col("lynxAlvos"), (s) => { st.cadastro = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); verificarAlarme(); render(); }, erro));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "estado"), (s) => { st.estado = s.exists() ? s.data() : null; verificarAlarme(); render(); }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "config"), (s) => { st.config = s.exists() ? s.data() : null; render(); }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "velocidade"), (s) => { st.vel = s.exists() ? s.data() : null; if (st.aba !== "alvos") render(); }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "unifi"), (s) => { st.unifi = s.exists() ? s.data() : null; if (st.aba === "painel") render(); }, () => {}));
    st.unsubs.push(onSnapshot(query(col("lynxEventos"), orderBy("quando", "desc"), limit(100)), (s) => {
      st.eventos = s.docs.map((d) => Object.assign({ id: d.id }, d.data()));
      if (st.aba === "eventos" || st.aba === "painel") render();
    }, () => {}));
  }
  const lojas = () => {
    const s = new Set();
    ((st.estado && st.estado.sondas) || []).forEach((x) => x.loja && s.add(x.loja));
    st.cadastro.forEach((a) => a.loja && s.add(a.loja));
    return [...s].sort((a, b) => a.localeCompare(b, "pt-BR"));
  };
  const ligado = () => !!(st.config && st.config.planilhaId);
  const importado = () => !!(st.config && st.config.importadoEm);

  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#lxAbas .cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const box = $("lxConteudo");
    const foco = document.activeElement && document.activeElement.id === "lxBusca";
    box.textContent = "";
    if (!ligado() && st.aba !== "config") {
      const cardA = el("div", { class: "p-card" }, [el("h2", { text: "LYNX ainda não ativado" }),
        el("p", { class: "muted", text: gestor() ? "Ative o LYNX para cadastrar os alvos e instalar as sondas Tatu nas lojas. A Axia cria a base de monitoramento da sua empresa (sem custo)." : "A gestão da sua empresa ainda não ativou o monitoramento." })]);
      if (gestor()) {
        const at = el("button", { type: "button", class: "pill-btn btn-primary", text: "Ativar o LYNX" });
        at.addEventListener("click", async () => {
          at.disabled = true; setMsg($("lxMsg"), "Ativando (cerca de 10 segundos)...");
          try { await robo({ op: "preparar" }); setMsg($("lxMsg"), "LYNX ativado. Cadastre os alvos (aba Alvos) e gere o token do Tatu (aba Configuração)."); }
          catch (err) { setMsg($("lxMsg"), "Não foi possível ativar: " + err.message, true); at.disabled = false; }
        });
        cardA.appendChild(el("div", { class: "row-btns" }, [at]));
        if (estado.admin) cardA.appendChild(el("p", { class: "muted small", text: "Axia: se o cliente já usa o SigaTI, ligue a planilha dele na aba Configuração em vez de ativar." }));
      }
      if (estado.admin && st.empresas.length > 1) {
        // Axia vendo uma empresa sem LYNX (normalmente a própria): troca aqui mesmo, também no modo TV (que esconde o seletor do topo).
        const nomeAtual = (st.empresas.find((e) => e.id === st.empresaId) || {}).nome || st.empresaId;
        const sel = el("select", { "aria-label": "Empresa do LYNX" }, st.empresas.map((e) => el("option", { value: e.id, text: e.nome || e.id })));
        sel.value = st.empresaId;
        sel.addEventListener("change", () => trocarEmpresa(sel.value));
        cardA.insertBefore(el("div", { class: "lx-emp-troca" }, [
          el("p", { text: "Você está vendo a empresa " + nomeAtual + ". Escolha a empresa do cliente:" }), sel]), cardA.children[1] || null);
      }
      box.appendChild(cardA);
      return;
    }
    if (st.aba === "painel") renderPainel(box);
    else if (st.aba === "alvos") renderAlvos(box);
    else if (st.aba === "eventos") renderEventos(box);
    else if (st.aba === "velocidade") renderVelocidade(box);
    else if (st.aba === "config") renderConfig(box);
    if (foco && $("lxBusca")) { const b = $("lxBusca"); b.focus(); b.setSelectionRange(b.value.length, b.value.length); }
  }

  /* ---------- Painel NOC (como o Monitoramento do SigaTI, no visual do APIS) ---------- */
  const corPct = (v) => (v === null || v === undefined ? "lx-sem" : v >= 99 ? "lx-ok" : v >= 95 ? "lx-deg" : "lx-down");
  // Anéis com degradê (mesmo desenho em todo o LYNX). corForcada: "lx-ok" | "lx-deg" | "lx-down" | "lx-sem".
  const DEGRADE = { "lx-ok": ["#3EE0D0", "#1E9E7A"], "lx-deg": ["#FFD86B", "#E0942A"], "lx-down": ["#FF8A8E", "#C62A35"], "lx-sem": ["#AAB6C2", "#7A8899"] };
  let gradSeq = 0;
  function anel(pct, tam, legenda, corForcada) {
    const r = 42, c = 2 * Math.PI * r, v = pct === null || pct === undefined ? 0 : Math.max(0, Math.min(100, pct));
    const cls = corForcada || corPct(pct);
    const g = "lxg" + (++gradSeq), cores = DEGRADE[cls] || DEGRADE["lx-sem"];
    const svg = '<svg viewBox="0 0 100 100" width="' + tam + '" height="' + tam + '" aria-hidden="true"><defs><linearGradient id="' + g + '" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="' + cores[0] + '"/><stop offset="1" stop-color="' + cores[1] + '"/></linearGradient></defs>' +
      '<circle cx="50" cy="50" r="' + r + '" class="lx-anel-fundo"/>' +
      (v > 0 ? '<circle cx="50" cy="50" r="' + r + '" class="lx-anel-valor ' + cls + '" style="stroke:url(#' + g + ')" stroke-dasharray="' + (c * v / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 50 50)"/>' : "") + '</svg>';
    const box = el("div", { class: "lx-anel", style: "width:" + tam + "px;height:" + tam + "px", role: "img", "aria-label": (legenda || "") + " " + (pct === null || pct === undefined ? "sem dados" : String(pct).replace(".", ",") + "%") });
    box.innerHTML = svg;
    box.appendChild(el("div", { class: "lx-anel-centro" }, [el("b", { text: pct === null || pct === undefined ? "—" : String(Math.round(pct * 10) / 10).replace(".", ",") + "%" }), legenda ? el("span", { text: legenda }) : null]));
    return box;
  }
  /** Latência dos últimos testes (-1 = sem resposta). */
  function spark(lh, larg, alt) {
    larg = larg || 110; alt = alt || 26;
    const box = el("span", { class: "lx-spark" });
    const v = (lh || []).slice(-30);
    if (!v.length) { box.textContent = "—"; return box; }
    const max = Math.max(50, ...v.filter((x) => x >= 0));
    const passo = v.length > 1 ? larg / (v.length - 1) : larg;
    let pts = "", falhas = "";
    v.forEach((x, i) => {
      const xx = (i * passo).toFixed(1);
      if (x < 0) falhas += '<line x1="' + xx + '" y1="2" x2="' + xx + '" y2="' + alt + '" class="lx-spark-falha"/>';
      else pts += xx + "," + (alt - 2 - (x / max) * (alt - 6)).toFixed(1) + " ";
    });
    box.innerHTML = '<svg viewBox="0 0 ' + larg + " " + alt + '" width="' + larg + '" height="' + alt + '" aria-hidden="true">' + falhas + (pts ? '<polyline points="' + pts.trim() + '" class="lx-spark-linha"/>' : "") + "</svg>";
    box.title = "Latência dos últimos " + v.length + " testes (máx. " + max + " ms; traço vermelho = sem resposta)";
    return box;
  }
  /** Uptime de cada um dos últimos 30 dias. */
  function barras30(h30) {
    const box = el("span", { class: "lx-barras" });
    (h30 || []).forEach((p, i) => {
      const d = new Date(Date.now() - (h30.length - 1 - i) * 86400000);
      box.appendChild(el("i", { class: corPct(p), title: d.toLocaleDateString("pt-BR") + ": " + (p === null ? "sem leitura" : String(p).replace(".", ",") + "%") }));
    });
    return box;
  }
  const pill = (e) => { const x = ESTADOS[e] || ESTADOS.SEM_DADOS; return el("span", { class: "badge " + x.cls, text: x.nome }); };
  function pctNoAr(lista) {
    const conta = lista.filter((a) => a.st.e !== "FORA_HORARIO");
    return conta.length ? Math.round(conta.filter((a) => a.st.e === "OK" || a.st.e === "DEGRADADO").length / conta.length * 1000) / 10 : null;
  }
  const lojaDe = (a) => a.lojaDona || a.loja || "—";
  function filtrarPainel(alvos) {
    const f = st.filtro, b = (f.busca || "").toLowerCase();
    return alvos.filter((a) => (!f.loja || lojaDe(a) === f.loja) && (!f.cat || a.categoria === f.cat)
      && (!f.estado || (f.estado === "PROBLEMA" ? ["DOWN", "DEGRADADO"].includes(a.st.e) : a.st.e === f.estado))
      && (!b || [a.nome, a.host, lojaDe(a), a.loja, nomeCat(a.categoria), a.obs].join(" ").toLowerCase().includes(b)));
  }
  function filtrosPainel(box, alvos) {
    const lojasDono = [...new Set(alvos.map(lojaDe))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const selL = el("select", { "aria-label": "Loja" }, [el("option", { value: "", text: "Todas as lojas" })].concat(lojasDono.map((l) => el("option", { value: l, text: l }))));
    selL.value = st.filtro.loja; selL.addEventListener("change", () => { st.filtro.loja = selL.value; render(); });
    const selC = el("select", { "aria-label": "Categoria" }, [el("option", { value: "", text: "Todas as categorias" })].concat(CATEGORIAS.filter((c) => alvos.some((a) => a.categoria === c.id)).map((c) => el("option", { value: c.id, text: c.nome }))));
    selC.value = st.filtro.cat; selC.addEventListener("change", () => { st.filtro.cat = selC.value; render(); });
    const selE = el("select", { "aria-label": "Estado" }, [["", "Todos os estados"], ["PROBLEMA", "Com problema"], ["DOWN", "Fora do ar"], ["DEGRADADO", "Lento"], ["OK", "No ar"], ["SEM_DADOS", "Sem dados"], ["FORA_HORARIO", "Fora do horário"]].map(([v, t]) => el("option", { value: v, text: t })));
    selE.value = st.filtro.estado; selE.addEventListener("change", () => { st.filtro.estado = selE.value; render(); });
    const busca = el("input", { type: "search", id: "lxBusca", placeholder: "Nome, IP, host...", "aria-label": "Buscar", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); }, 250); });
    const atual = st.estado && st.estado.atualizadoEm && st.estado.atualizadoEm.toDate ? st.estado.atualizadoEm.toDate().toISOString() : "";
    const limpar = el("button", { type: "button", class: "lnk-btn", text: "Limpar filtros" });
    limpar.hidden = !(st.filtro.loja || st.filtro.cat || st.filtro.estado || st.filtro.busca);
    limpar.addEventListener("click", () => { st.filtro = { loja: "", cat: "", estado: "", busca: "" }; render(); });
    const tv = el("button", { type: "button", class: "pill-btn btn-ghost lx-btn-tv", title: "Abre só o painel numa janela separada, para deixar numa TV" }, ["Modo TV"]);
    tv.addEventListener("click", () => { window.open("/apis/?tv=lynx" + (estado.admin ? "&empresa=" + encodeURIComponent(st.empresaId) : "") + "#lynx", "lynxTV", "popup,width=1600,height=900"); });
    box.appendChild(el("div", { class: "cfg-filtros ch-filtros lx-filtros" }, [selL, selC, selE, busca, limpar, tv, botaoSom(),
      el("span", { class: "lx-vivo" }, [el("i"), el("span", { text: atual ? "ao vivo · atualizado " + haQuanto(atual) : "aguardando a primeira leitura" })])]));
  }
  function titulo(n, t, sub) {
    return el("div", { class: "lx-cab" }, [el("span", { class: "lx-num", text: n }), el("div", {}, [el("h2", { text: t }), sub ? el("span", { class: "muted small", text: sub }) : null])]);
  }
  function renderPainel(box) {
    const todos = montarAlvos(st.cadastro, st.estado);
    const sondas = sondasAtivas((st.estado && st.estado.sondas) || []);
    if (st.tv) cabecalhoTv(box, todos);
    else filtrosPainel(box, todos);
    if (st.somAberto) box.appendChild(cartaoSom());
    const aviso = avisoAlarme();
    if (aviso) box.appendChild(aviso);
    const grade = el("div", { class: "lx-grade12" });
    box.appendChild(grade);

    // 01 Disponibilidade agora
    const c = contar(todos);
    const tot = (n, t, estadoF, cls) => {
      const b = el("button", { type: "button", class: "lx-total " + (cls || "") + (st.filtro.estado === estadoF && estadoF ? " on" : "") }, [el("b", { text: String(n) }), el("span", { text: t })]);
      if (estadoF) b.addEventListener("click", () => { st.filtro.estado = st.filtro.estado === estadoF ? "" : estadoF; render(); });
      else b.disabled = true;
      return b;
    };
    const on = sondas.filter((s) => s.online).length;
    grade.appendChild(el("section", { class: "p-card lx-s4" }, [titulo("01", "Disponibilidade agora", "Alvos que responderam no último ciclo"),
      el("div", { class: "lx-resumo" }, [anel(pctNoAr(todos), 120, "no ar"), el("div", { class: "lx-totais" }, [
        tot(c.OK, "No ar", "OK", "lx-t-ok"), tot(c.DOWN, "Fora", "DOWN", "lx-t-down"), tot(c.DEGRADADO, "Lento", "DEGRADADO", "lx-t-deg"),
        tot(c.SEM_DADOS + c.VERIFICANDO, "Sem dados", "SEM_DADOS"), tot(c.FORA_HORARIO, "Fora horário", "FORA_HORARIO", "lx-t-off"), tot(on + "/" + sondas.length, "Sondas", "", on < sondas.length ? "lx-t-down" : "lx-t-ok")])])]));

    // 02 Lojas × categorias
    const lojasDono = [...new Set(todos.map(lojaDe))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const cats = CATEGORIAS.filter((ct) => todos.some((a) => a.categoria === ct.id));
    // Mais de uma sonda na loja (ex.: a antiga parada e o Tatu): vale a online; senão, a de envio mais recente.
    const sondaDaLoja = (lj) => sondas.filter((s) => s.loja === lj).sort((a, b) => (b.online === true) - (a.online === true) || String(b.ult).localeCompare(String(a.ult)))[0];
    const tb = el("tbody");
    lojasDono.forEach((lj) => {
      const tr = el("tr", {}, [el("th", { scope: "row", text: lj })]);
      cats.forEach((ct) => {
        const l = todos.filter((a) => lojaDe(a) === lj && a.categoria === ct.id);
        if (!l.length) { tr.appendChild(el("td", { class: "lx-cel vazio", text: "–" })); return; }
        const down = l.filter((a) => a.st.e === "DOWN").length, deg = l.filter((a) => a.st.e === "DEGRADADO").length, ok = l.filter((a) => a.st.e === "OK").length;
        const cls = down ? "lx-down" : deg ? "lx-deg" : ok === l.length ? "lx-ok" : "lx-sem";
        const td = el("td", { class: "lx-cel " + cls + (st.filtro.loja === lj && st.filtro.cat === ct.id ? " on" : ""), title: l.map((a) => a.nome + ": " + (ESTADOS[a.st.e] || ESTADOS.SEM_DADOS).nome).join("\n") }, [ok + "/" + l.length + (down ? " · " + down + "↓" : "")]);
        td.addEventListener("click", () => { const mesmo = st.filtro.loja === lj && st.filtro.cat === ct.id; st.filtro.loja = mesmo ? "" : lj; st.filtro.cat = mesmo ? "" : ct.id; render(); });
        tr.appendChild(td);
      });
      const s = sondaDaLoja(lj);
      tr.appendChild(el("td", {}, [s ? el("span", { class: "badge " + (s.online ? "lx-ok" : "lx-down"), text: s.online ? "Online" : "Sem contato" }) : el("span", { class: "badge lx-vpn", title: "Testada pela sonda de outra loja, pela VPN", text: "via VPN" })]));
      tb.appendChild(tr);
    });
    grade.appendChild(el("section", { class: "p-card lx-s8" }, [titulo("02", "Lojas × categorias", "Clique numa célula para filtrar"),
      lojasDono.length ? el("div", { class: "tbl-wrap" }, [el("table", { class: "lx-matriz" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Loja" })].concat(cats.map((ct) => el("th", { text: ct.nome }))).concat([el("th", { text: "Sonda" })]))]), tb])])
        : el("p", { class: "muted", text: "Nenhum alvo cadastrado ainda." })]));

    // Lojas
    if (lojasDono.length) {
      const lj = el("div", { class: "lx-s12 lx-lojas" });
      lojasDono.forEach((nome) => {
        const l = todos.filter((a) => lojaDe(a) === nome);
        const cn = contar(l), s = sondaDaLoja(nome);
        const pior = cn.DOWN ? "DOWN" : cn.DEGRADADO ? "DEGRADADO" : cn.OK ? "OK" : "SEM_DADOS";
        const card = el("button", { type: "button", class: "p-card lx-loja" + (st.filtro.loja === nome ? " on" : "") }, [
          el("div", { class: "lx-loja-cab" }, [el("b", { text: nome }), pill(pior)]),
          el("div", { class: "lx-loja-corpo" }, [anel(pctNoAr(l), 86), el("div", { class: "small" }, [
            el("div", {}, [el("b", { class: "lx-c-ok", text: String(cn.OK) }), " no ar · ", el("b", { class: "lx-c-down", text: String(cn.DOWN) }), " fora · ", el("b", { class: "lx-c-deg", text: String(cn.DEGRADADO) }), " lentos"]),
            el("div", { class: "muted", text: (cn.SEM_DADOS + cn.VERIFICANDO) + " sem dados · " + cn.FORA_HORARIO + " fora do horário" })])]),
          el("div", { class: "lx-loja-sonda small muted" }, [s ? el("span", { class: "lx-dot " + (s.online ? "lx-ok" : "lx-down") }) : null,
            s ? " " + (s.host || "sonda") + " · último envio " + haQuanto(s.ult) : textoTestadaDe(l, sondas)])
        ]);
        card.addEventListener("click", () => { st.filtro.loja = st.filtro.loja === nome ? "" : nome; render(); });
        lj.appendChild(card);
      });
      grade.appendChild(lj);
    }

    const secL = secaoLinks(todos);
    if (secL) grade.appendChild(secL);

    // 04 Problemas | 05 Eventos
    const pr = problemas(todos).filter((a) => a.st.e !== "SEM_DADOS");
    const listaPr = el("div", { class: "lx-lista" });
    sondas.filter((s) => s.online && s.rec).forEach((s) => alertasRecursos(s.rec).forEach((al) => {
      listaPr.appendChild(el("div", { class: "lx-item" }, [el("span", { class: "lx-dot " + ESTADOS[al.nivel].cls }),
        el("span", { class: "lx-item-t" }, [el("span", {}, [el("b", { text: (s.host || "Servidor da sonda") + " · " + al.texto }), " ", el("span", { class: "badge " + ESTADOS[al.nivel].cls, text: al.nivel === "DOWN" ? "Crítico" : "Atenção" })]),
          el("span", { class: "muted small", text: s.loja + " · " + (s.ip || "") + " · recursos do servidor" })])]));
    }));
    const unifiFora = ((st.unifi && st.unifi.aparelhos) || []).filter((d) => d.st && d.st !== "online");
    unifiFora.forEach((d) => listaPr.appendChild(el("div", { class: "lx-item" }, [el("span", { class: "lx-dot lx-down" }),
      el("span", { class: "lx-item-t" }, [el("span", {}, [el("b", { text: "UniFi · " + d.n }), " ", el("span", { class: "badge lx-down", text: d.st })]),
        el("span", { class: "muted small", text: [d.mod, d.ip, "visto pela nuvem UniFi"].filter(Boolean).join(" · ") })])])));
    if (pr.length) pr.slice(0, 40).forEach((a) => {
      const chA = st.config && st.config.alertasAbertos && st.config.alertasAbertos[a.id];
      const li = el("button", { type: "button", class: "lx-item" }, [el("span", { class: "lx-dot " + (ESTADOS[a.st.e] || ESTADOS.SEM_DADOS).cls }),
        el("span", { class: "lx-item-t" }, [el("span", {}, [el("b", { text: a.nome }), " ", pill(a.st.e), chA ? el("span", { class: "badge lx-vpn lx-ch-link", title: "Abrir o chamado aberto pelo LYNX", text: "chamado #" + chA.numero }) : null]),
          el("span", { class: "muted small", text: [lojaDe(a), nomeCat(a.categoria), a.host, haQuanto(a.st.desde), a.st.det].filter(Boolean).join(" · ") })])]);
      li.addEventListener("click", (e) => {
        if (chA && e.target.closest(".lx-ch-link")) { location.hash = "#chamados?id=" + encodeURIComponent(chA.id); return; }
        detalhe(a.id);
      });
      listaPr.appendChild(li);
    });
    else if (!listaPr.children.length) listaPr.appendChild(el("p", { class: "muted", text: "Tudo no ar." }));
    grade.appendChild(el("section", { class: "p-card lx-s6" }, [titulo("04", "Problemas ativos", "Fora do ar e lentos"), listaPr]));
    const listaEv = el("div", { class: "lx-lista" });
    if (st.eventos.length) st.eventos.slice(0, 30).forEach((ev) => {
      const q = ev.quando && ev.quando.toDate ? ev.quando.toDate() : new Date(ev.quando);
      const li = el("button", { type: "button", class: "lx-item" }, [el("span", { class: "lx-dot " + (ESTADOS[ev.para] || ESTADOS.SEM_DADOS).cls }),
        el("span", { class: "lx-item-t" }, [el("span", {}, [el("b", { text: ev.nome }), " " + (ESTADOS[ev.de] || { nome: ev.de }).nome + " → " + (ESTADOS[ev.para] || { nome: ev.para }).nome]),
          el("span", { class: "muted small", text: [q.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), ev.loja, ev.duracaoMin ? "durou " + ev.duracaoMin + " min" : "", ev.detalhe].filter(Boolean).join(" · ") })])]);
      li.addEventListener("click", () => detalhe(ev.alvoId));
      listaEv.appendChild(li);
    });
    else listaEv.appendChild(el("p", { class: "muted", text: "Nenhum evento ainda." }));
    grade.appendChild(el("section", { class: "p-card lx-s6" }, [titulo("05", "Eventos recentes", "Quedas, voltas e lentidão"), listaEv]));

    // Servidores das sondas (disco, memória, CPU) | Velocidade da internet
    const comRec = sondas.filter((s) => s.rec && s.online);
    grade.appendChild(el("section", { class: "p-card lx-s6" }, [titulo("06", "Servidores das sondas", "Disco, memória e processador da máquina do Tatu"),
      comRec.length ? el("div", { class: "lx-recs" }, comRec.map(cartaoRecursos))
        : el("p", { class: "muted small", text: sondas.some((s) => s.online) ? "Aparece quando a sonda estiver no Tatu 1.1 ou mais novo (ele se atualiza sozinho depois da primeira instalação da 1.1)." : "Nenhuma sonda online." })]));
    grade.appendChild(el("section", { class: "p-card lx-s6" }, [titulo("07", "Velocidade da internet", textoVelAuto()),
      st.tv ? null : botaoTestarAgora(true), resumoVelocidade(true), graficoVel((st.vel && st.vel.historico) || [])]));
    if (st.unifi && (st.unifi.aparelhos || []).length) grade.appendChild(secaoUnifi());
    if (st.tv) return;

    // 05 Alvos monitorados
    const ordem = { DOWN: 0, DEGRADADO: 1, VERIFICANDO: 2, SEM_DADOS: 3, OK: 4, FORA_HORARIO: 5 };
    const lista = filtrarPainel(todos).sort((a, b) => (ordem[a.st.e] ?? 9) - (ordem[b.st.e] ?? 9) || lojaDe(a).localeCompare(lojaDe(b), "pt-BR") || String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    const tbA = el("tbody");
    lista.slice(0, 400).forEach((a) => {
      const ver = el("button", { type: "button", class: "lnk-btn", text: "Detalhes" });
      ver.addEventListener("click", (e) => { e.stopPropagation(); detalhe(a.id); });
      const tr = el("tr", { class: "iv-linha" }, [
        el("td", {}, [pill(a.st.e), el("span", { class: "muted small", text: a.st.e !== "SEM_DADOS" ? haQuanto(a.st.desde) : "" })]),
        el("td", {}, [el("b", {}, [a.categoria === "LINK" ? el("i", { class: "lx-op-dot", style: "background:" + operadoraDoLink(a).cor, title: operadoraDoLink(a).nome }) : null, a.nome]), el("span", { class: "muted small", text: nomeCat(a.categoria) + " · " + (CRIT[a.criticidade] || CRIT.MEDIA).nome.toLowerCase() + (a.horario === "COMERCIAL" ? " · comercial" : "") })]),
        el("td", {}, [el("span", { text: lojaDe(a) }), a.loja && a.loja !== lojaDe(a) ? el("span", { class: "muted small", text: "testado de " + a.loja }) : null]),
        el("td", { class: "mono small", text: a.metodo + " " + a.host + (a.metodo === "TCP" ? ":" + a.porta : "") }),
        el("td", {}, [spark(a.st.lh), el("span", { class: "muted small", text: (a.st.lat !== null && a.st.lat !== undefined && a.st.e !== "DOWN" ? a.st.lat + " ms" : "–") + (a.st.perda ? " · perda " + a.st.perda + "%" : "") })]),
        el("td", { class: "num", text: a.st.up1 === null || a.st.up1 === undefined ? "–" : String(a.st.up1).replace(".", ",") + "%" }),
        el("td", {}, [barras30(a.st.h30), el("span", { class: "muted small", text: a.st.up30 === null || a.st.up30 === undefined ? "" : String(a.st.up30).replace(".", ",") + "%" })]),
        el("td", {}, [ver])
      ]);
      tr.addEventListener("click", () => detalhe(a.id));
      tbA.appendChild(tr);
    });
    if (!lista.length) tbA.appendChild(el("tr", {}, [el("td", { colspan: "8", class: "muted", text: "Nenhum alvo com estes filtros." })]));
    grade.appendChild(el("section", { class: "p-card lx-s12" }, [titulo("09", "Alvos monitorados", lista.length + " de " + todos.length),
      el("div", { class: "tbl-wrap lx-tabela-alvos" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Estado", "Alvo", "Loja", "Teste", "Latência", "Hoje", "30 dias", ""].map((t, i) => el("th", { class: i === 5 ? "num" : "", text: t })))]), tbA])])]));

    // 06 Sondas
    if (sondas.length) {
      const tbS = el("tbody");
      sondas.slice().sort((a, b) => a.loja.localeCompare(b.loja, "pt-BR")).forEach((s) => tbS.appendChild(el("tr", {}, [
        el("td", {}, [el("b", { text: s.host || s.id }), el("span", { class: "muted small", text: s.ip || "" })]), el("td", { text: s.loja }),
        el("td", {}, [el("span", { class: "badge " + (s.online ? "lx-ok" : "lx-down"), text: s.online ? "Online" : "Sem contato" })]),
        el("td", { class: "small", text: haQuanto(s.ult) }), el("td", { class: "small", text: s.alvos + (s.fora ? " · " + s.fora + " sem resposta" : "") }),
        el("td", { class: "small", text: s.ciclo ? s.ciclo + " s" : "—" }), el("td", { class: "small muted", text: s.versao })])));
      grade.appendChild(el("section", { class: "p-card lx-s12" }, [titulo("10", "Sondas", "Tatu e sondas do SigaTI instaladas nas lojas"),
        el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Sonda", "Loja", "Situação", "Último envio", "Alvos", "Ciclo", "Versão"].map((t) => el("th", { text: t })))]), tbS])])]));
    }
  }

  /** "Testada via VPN pela sonda de Valpemec São José (ADSERVER1) · há 1 min" para lojas sem sonda própria. */
  function textoTestadaDe(lista, sondas) {
    const de = [...new Set(lista.map((a) => a.loja).filter(Boolean))];
    if (!de.length) return " Sem sonda";
    const partes = de.map((lj) => { const s = sondas.find((x) => x.loja === lj && x.online) || sondas.find((x) => x.loja === lj); return s ? lj + " (" + (s.host || "sonda") + (s.online ? ", último envio " + haQuanto(s.ult) : ", sem contato") + ")" : lj; });
    return " Testada via VPN pela sonda de " + partes.join(" e ");
  }

  /* ---------- Links de internet (cores das operadoras) ---------- */
  function secaoLinks(todos) {
    const links = todos.filter((a) => a.categoria === "LINK");
    if (!links.length) return null;
    const porLoja = {};
    links.forEach((a) => { (porLoja[lojaDe(a)] = porLoja[lojaDe(a)] || []).push(a); });
    const legenda = el("div", { class: "lx-op-legenda" }, ["VIVO", "CLARO", "ALGAR", "NIP"].map((k) => el("span", {}, [el("i", { style: "background:" + OPERADORAS[k].cor }), OPERADORAS[k].nome + (k === "VIVO" ? " · X1" : k === "CLARO" ? " · X2" : k === "ALGAR" ? " · X3" : " · X2 Tantto")])));
    const grupos = Object.keys(porLoja).sort((a, b) => a.localeCompare(b, "pt-BR")).map((lj) => el("div", { class: "lx-links-loja" }, [el("b", { class: "lx-links-tit", text: lj }),
      el("div", { class: "lx-links" }, porLoja[lj].sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR")).map((a) => {
        const op = operadoraDoLink(a), e = a.st.e, ok = e === "OK", x = ESTADOS[e] || ESTADOS.SEM_DADOS;
        const card = el("button", { type: "button", class: "lx-link" + (e === "DOWN" ? " fora" : ""), style: "--op:" + op.cor }, [
          el("div", { class: "lx-link-cab" }, [el("span", { class: "lx-link-op", text: op.nome }), el("b", { class: "lx-link-x", text: op.x || "" }), el("span", { class: "badge " + x.cls, text: x.nome })]),
          el("div", { class: "lx-link-meio" }, [el("b", { text: ok || e === "DEGRADADO" ? (a.st.lat !== null && a.st.lat !== undefined ? (a.st.lat < 1 ? "<1 ms" : a.st.lat + " ms") : "—") : "—" }),
            el("span", { class: "muted small", text: "hoje " + (a.st.up1 === null || a.st.up1 === undefined ? "—" : String(a.st.up1).replace(".", ",") + "%") + " · 30 d " + (a.st.up30 === null || a.st.up30 === undefined ? "—" : String(a.st.up30).replace(".", ",") + "%") })]),
          spark(a.st.lh, 160, 26),
          el("span", { class: "muted small lx-link-host", text: a.host + (e === "DOWN" && a.st.desde ? " · fora " + haQuanto(a.st.desde) : "") })]);
        card.addEventListener("click", () => detalhe(a.id));
        return card;
      }))]));
    return el("section", { class: "p-card lx-s12" }, [titulo("03", "Links de internet", "Cor da operadora · latência agora, uptime e histórico"), legenda, el("div", { class: "lx-links-grade" }, grupos)]);
  }

  /* ---------- Modo TV ---------- */
  function cabecalhoTv(box, todos) {
    const c = contar(todos);
    const agora = new Date();
    const atual = st.estado && st.estado.atualizadoEm && st.estado.atualizadoEm.toDate ? st.estado.atualizadoEm.toDate().toISOString() : "";
    const cheia = el("button", { type: "button", class: "pill-btn btn-ghost", text: document.fullscreenElement ? "Sair da tela cheia" : "Tela cheia" });
    cheia.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else document.documentElement.requestFullscreen().catch(() => {});
      setTimeout(render, 300);
    });
    const empresa = (st.empresas.find((e) => e.id === st.empresaId) || estado.empresa || {}).nome || "";
    box.appendChild(el("div", { class: "lx-tv-cab" }, [
      el("div", { class: "lx-tv-marca" }, [el("img", { src: "/assets/logos/lynx.png", alt: "", class: "lx-tv-logo" }), el("div", {}, [el("b", { text: "LYNX" }), el("span", { text: empresa })])]),
      el("div", { class: "lx-tv-num lx-c-down" }, [el("b", { text: String(c.DOWN) }), el("span", { text: "fora do ar" })]),
      el("div", { class: "lx-tv-num lx-c-deg" }, [el("b", { text: String(c.DEGRADADO) }), el("span", { text: "lentos" })]),
      el("div", { class: "lx-tv-num lx-c-ok" }, [el("b", { text: String(c.OK) }), el("span", { text: "no ar" })]),
      el("span", { class: "lx-vivo" }, [el("i"), el("span", { text: atual ? "ao vivo · atualizado " + haQuanto(atual) : "aguardando leitura" })]),
      el("div", { class: "lx-tv-hora" }, [el("b", { text: agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) }),
        el("span", { text: agora.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" }) })]),
      botaoSom(),
      botaoTema(),
      cheia
    ]));
  }
  /* ---------- Alarme sonoro por prioridade (L4, 10/12/2026) ----------
   * Toca quando um alvo CAI (passa a "Fora do ar") enquanto o painel está aberto, com um som por criticidade.
   * Alta: sirene que repete a cada 30 s até alguém tocar em "Silenciar" ou o alvo voltar. Média e baixa: uma vez.
   * O som é gerado pelo próprio navegador (Web Audio), sem arquivo e sem leitura a mais no Firestore.
   * A escolha fica em cada aparelho (localStorage "axia-lx-som"): a TV da sala pode ter sirene e o PC só bipe.
   * Navegadores só liberam som depois de um toque/clique na página: por isso o botão "Ativar som". */
  const SONS = {
    sirene: { nome: "Sirene (3 s)", tom: "sawtooth", vol: 0.22, seq: [[650, 1250, 0, 0.5], [1250, 650, 0.5, 0.5], [650, 1250, 1, 0.5], [1250, 650, 1.5, 0.5], [650, 1250, 2, 0.5], [1250, 650, 2.5, 0.5]] },
    bip3: { nome: "Três bipes", tom: "square", vol: 0.16, seq: [[1050, 1050, 0, 0.18], [1050, 1050, 0.3, 0.18], [1050, 1050, 0.6, 0.18]] },
    bip2: { nome: "Dois bipes", tom: "sine", vol: 0.3, seq: [[880, 880, 0, 0.2], [660, 660, 0.3, 0.32]] },
    bip1: { nome: "Um bipe", tom: "sine", vol: 0.3, seq: [[660, 660, 0, 0.35]] },
    nada: { nome: "Sem som", seq: [] }
  };
  const SOM_PADRAO = { ligado: true, ALTA: "sirene", MEDIA: "bip2", BAIXA: "nada", repetirAlta: true };
  const alarme = { base: null, pend: {}, timer: null };
  let audio = null;
  function somCfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem("axia-lx-som") || "{}") || {}; } catch (e) {}
    return Object.assign({}, SOM_PADRAO, c);
  }
  function salvarSom(c) { try { localStorage.setItem("axia-lx-som", JSON.stringify(c)); } catch (e) {} }
  const somPronto = () => !!(audio && audio.state === "running");
  /** Cria/retoma o áudio. Tem de ser chamado dentro de um clique (regra dos navegadores). */
  function liberarSom() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { setMsg($("lxMsg"), "Este navegador não toca som gerado pela página.", true); return Promise.resolve(false); }
    if (!audio) audio = new AC();
    return (audio.state === "running" ? Promise.resolve() : audio.resume()).then(() => somPronto()).catch(() => false);
  }
  function tocar(tipo) {
    const som = SONS[tipo];
    if (!som || !som.seq.length || !somPronto()) return;
    const t0 = audio.currentTime + 0.05;
    som.seq.forEach(([f1, f2, ini, dur]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = som.tom;
      o.frequency.setValueAtTime(f1, t0 + ini);
      if (f2 !== f1) o.frequency.linearRampToValueAtTime(f2, t0 + ini + dur);
      g.gain.setValueAtTime(0.0001, t0 + ini);
      g.gain.exponentialRampToValueAtTime(som.vol, t0 + ini + 0.02);
      g.gain.setValueAtTime(som.vol, t0 + ini + Math.max(0.03, dur - 0.04));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + ini + dur);
      o.connect(g); g.connect(audio.destination);
      o.start(t0 + ini); o.stop(t0 + ini + dur + 0.02);
    });
  }
  const critDe = (a) => (CRIT[a.criticidade] ? a.criticidade : "MEDIA");
  function zerarAlarme() { clearInterval(alarme.timer); alarme.timer = null; alarme.base = null; alarme.pend = {}; }
  /** Compara os alvos fora do ar agora com os de antes. O que já estava caído quando o painel abriu não toca. */
  function verificarAlarme() {
    if (!st.estado || !st.cadastro.length) return;
    const caidos = {};
    montarAlvos(st.cadastro, st.estado).forEach((a) => { if (a.st.e === "DOWN") caidos[a.id] = a; });
    if (alarme.base === null) { alarme.base = new Set(Object.keys(caidos)); return; }
    [...alarme.base].forEach((id) => { if (!caidos[id]) alarme.base.delete(id); });
    Object.keys(alarme.pend).forEach((id) => { if (!caidos[id]) delete alarme.pend[id]; });
    const novos = Object.values(caidos).filter((a) => !alarme.base.has(a.id));
    novos.forEach((a) => alarme.base.add(a.id));
    const cfg = somCfg();
    let pior = null;
    novos.forEach((a) => {
      const c = critDe(a);
      alarme.pend[a.id] = { c, nome: a.nome, loja: lojaDe(a), quando: new Date() };
      if (cfg[c] !== "nada" && (!pior || CRIT[c].peso > CRIT[pior].peso)) pior = c;
    });
    if (pior && cfg.ligado) tocar(cfg[pior]);
    repetirAlarme();
  }
  function repetirAlarme() {
    clearInterval(alarme.timer); alarme.timer = null;
    const cfg = somCfg();
    const temAlta = () => Object.values(alarme.pend).some((p) => p.c === "ALTA");
    if (!cfg.ligado || !cfg.repetirAlta || cfg.ALTA === "nada" || !temAlta()) return;
    alarme.timer = setInterval(() => { if (temAlta() && somCfg().ligado) tocar(somCfg().ALTA); else repetirAlarme(); }, 30000);
  }
  function silenciar() { alarme.pend = {}; repetirAlarme(); render(); }
  /** Botão do som na barra do painel e no cabeçalho da TV. */
  function botaoSom() {
    const cfg = somCfg();
    if (!somPronto()) {
      const b = el("button", { type: "button", class: "pill-btn btn-primary lx-btn-som", title: "O navegador só deixa a página tocar som depois de um toque. Toque uma vez ao abrir o painel." }, ["Ativar som"]);
      b.addEventListener("click", () => liberarSom().then((ok) => { if (ok) { tocar("bip1"); if (!cfg.ligado) salvarSom(Object.assign(cfg, { ligado: true })); repetirAlarme(); } render(); }));
      return b;
    }
    const b = el("button", { type: "button", class: "pill-btn btn-ghost lx-btn-som" + (cfg.ligado ? "" : " lx-som-off"), title: "Configurar o alarme sonoro deste aparelho" }, [cfg.ligado ? "Som ativo" : "Som desligado"]);
    b.addEventListener("click", () => { st.somAberto = !st.somAberto; render(); });
    return b;
  }
  /** Faixa vermelha das quedas novas (até silenciar ou o alvo voltar). */
  function avisoAlarme() {
    const lista = Object.values(alarme.pend).sort((a, b) => CRIT[b.c].peso - CRIT[a.c].peso);
    if (!lista.length) return null;
    const alta = lista.filter((p) => p.c === "ALTA").length;
    const nomes = lista.slice(0, 4).map((p) => p.nome + " (" + p.loja + ", " + CRIT[p.c].nome.toLowerCase() + ")").join(" · ") + (lista.length > 4 ? " · e mais " + (lista.length - 4) : "");
    const b = el("button", { type: "button", class: "pill-btn btn-primary", text: "Silenciar" });
    b.addEventListener("click", silenciar);
    return el("div", { class: "lx-alarme" + (alta ? " lx-alarme-alta" : ""), role: "alert" }, [
      el("div", {}, [el("b", { text: lista.length === 1 ? "1 queda nova" : lista.length + " quedas novas" + (alta ? " (" + alta + " de prioridade alta)" : "") }), el("span", { text: nomes })]),
      b
    ]);
  }
  /** Configuração do alarme neste aparelho. */
  function cartaoSom() {
    const cfg = somCfg();
    const card = el("section", { class: "p-card lx-som-card" }, [el("h2", { text: "Alarme sonoro neste aparelho" }),
      el("p", { class: "muted small", text: "Toca quando um alvo cai enquanto o painel está aberto. Cada aparelho guarda a sua escolha. O aviso chega junto com a atualização do painel (até 5 minutos depois da queda)." })]);
    const liga = el("input", { type: "checkbox" }); liga.checked = cfg.ligado;
    liga.addEventListener("change", () => { salvarSom(Object.assign(somCfg(), { ligado: liga.checked })); repetirAlarme(); render(); });
    card.appendChild(el("label", { class: "lx-som-linha" }, [liga, el("span", { text: "Alarme ligado" })]));
    ["ALTA", "MEDIA", "BAIXA"].forEach((c) => {
      const sel = el("select", { "aria-label": "Som da prioridade " + CRIT[c].nome }, Object.keys(SONS).map((k) => el("option", { value: k, text: SONS[k].nome })));
      sel.value = cfg[c];
      sel.addEventListener("change", () => { salvarSom(Object.assign(somCfg(), { [c]: sel.value })); tocar(sel.value); repetirAlarme(); });
      const teste = el("button", { type: "button", class: "lnk-btn", text: "Testar" });
      teste.addEventListener("click", () => liberarSom().then(() => tocar(somCfg()[c])));
      card.appendChild(el("div", { class: "lx-som-linha" }, [el("span", { class: "lx-som-rot", text: "Prioridade " + CRIT[c].nome.toLowerCase() }), sel, teste]));
    });
    const rep = el("input", { type: "checkbox" }); rep.checked = cfg.repetirAlta;
    rep.addEventListener("change", () => { salvarSom(Object.assign(somCfg(), { repetirAlta: rep.checked })); repetirAlarme(); });
    card.appendChild(el("label", { class: "lx-som-linha" }, [rep, el("span", { text: "Prioridade alta repete a cada 30 segundos até silenciar" })]));
    const fechar = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Fechar" });
    fechar.addEventListener("click", () => { st.somAberto = false; render(); });
    card.appendChild(el("div", { class: "row-btns" }, [fechar]));
    return card;
  }
  /** Claro/escuro no modo TV (o mesmo botão de tema do APIS, que fica escondido na TV). */
  function botaoTema() {
    const escuro = document.documentElement.getAttribute("data-theme") !== "light";
    const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: escuro ? "Tema claro" : "Tema escuro" });
    b.addEventListener("click", () => { const t = $("themeBtn"); if (t) t.click(); setTimeout(render, 50); });
    return b;
  }

  /* ---------- Recursos do servidor da sonda ---------- */
  function barra(pctUso, rotulo, detalheTxt) {
    const cls = pctUso >= 90 ? "lx-down" : pctUso >= 80 ? "lx-deg" : "lx-ok";
    const b = el("div", { class: "lx-barra" }, [el("i", { class: cls, style: "width:" + Math.max(2, Math.min(100, pctUso)).toFixed(1) + "%" })]);
    return el("div", { class: "lx-rec-linha" }, [el("div", { class: "lx-rec-top" }, [el("b", { text: rotulo }), el("span", { class: "muted small", text: detalheTxt })]), b]);
  }
  function cartaoRecursos(s) {
    const r = s.rec || {};
    const cor = (uso) => (uso >= 90 ? "lx-down" : uso >= 80 ? "lx-deg" : "lx-ok");
    const medidor = (uso, rotulo, det) => el("div", { class: "lx-rec-med" }, [anel(Math.round(uso * 10) / 10, 104, "usado", cor(uso)), el("b", { text: rotulo }), el("span", { class: "muted small", text: det })]);
    const meds = [];
    (r.discos || []).slice().sort((a, b) => (a.u === "D:" ? -1 : b.u === "D:" ? 1 : a.u.localeCompare(b.u))).forEach((d) => {
      const uso = d.totalGB ? (1 - d.livreGB / d.totalGB) * 100 : 0;
      meds.push(medidor(uso, "Disco " + d.u + (d.rot ? " " + d.rot : ""), fmtGB(d.livreGB) + " livres de " + fmtGB(d.totalGB)));
    });
    if (r.ramTotalMB) {
      const uso = (1 - r.ramLivreMB / r.ramTotalMB) * 100;
      meds.push(medidor(uso, "Memória RAM", ((r.ramTotalMB - r.ramLivreMB) / 1024).toFixed(1).replace(".", ",") + " de " + (r.ramTotalMB / 1024).toFixed(1).replace(".", ",") + " GB"));
    }
    if (r.cpu !== null && r.cpu !== undefined) meds.push(medidor(r.cpu, "Processador", "carga agora"));
    const lig = r.ligadoH ? (r.ligadoH >= 48 ? Math.floor(r.ligadoH / 24) + " dias" : r.ligadoH + " h") : "";
    return el("div", { class: "lx-rec" }, [
      el("div", { class: "lx-rec-cab" }, [el("b", { text: s.host || s.id }), el("span", { class: "muted small", text: [s.ip, s.loja, r.so, lig ? "ligado há " + lig : "", r.em ? "lido " + haQuanto(r.em) : ""].filter(Boolean).join(" · ") })]),
      el("div", { class: "lx-rec-meds" }, meds)]);
  }

  /* ---------- UniFi (nuvem da Ubiquiti) ---------- */
  const ICO_AP = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12.5a10 10 0 0114 0M8.5 16a5 5 0 017 0"/><circle cx="12" cy="19.5" r="1.2" fill="currentColor"/></svg>';
  const ICO_SW = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h.01M10 12h.01M13 12h.01M16 12h.01"/></svg>';
  const ICO_CLI = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0111 0M16 5.5a3 3 0 010 5.6M18 19a5 5 0 00-2.6-4.4"/></svg>';
  const ICO_CABO = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="3" width="16" height="12" rx="2"/><path d="M8 19h8M12 15v4"/></svg>';
  const ico = (svg, cls) => { const s = el("span", { class: "lx-uf-ico " + (cls || "") }); s.innerHTML = svg; return s; };
  /** Tipo do aparelho UniFi pelo modelo: switch (USW/USL/US-), antena (U6/U7/UAP/AC) ou outro. */
  const tipoUnifi = (d) => (/^(USW|USL|US-?\d|US\d)/i.test(d.mod || "") ? "sw" : /^(U\d|UAP|UK|UAL|UACC|AC|E7)/i.test(d.mod || "") || d.linha === "wifi" ? "ap" : "outro");
  const normU = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function secaoUnifi() {
    const u = st.unifi || {};
    const ap = u.aparelhos || [];
    const lojaPorIp = {};
    st.cadastro.forEach((a) => { if (a.host) lojaPorIp[a.host] = lojaDe(a); });
    const grupos = {};
    ap.filter((d) => !d.console).forEach((d) => { const l = lojaPorIp[d.ip] || "Outros"; (grupos[l] = grupos[l] || []).push(d); });
    const lojasU = Object.keys(grupos).sort((a, b) => a.localeCompare(b, "pt-BR"));
    // Site da UniFi de cada loja: pelo nome (Mogipemec, Jacareí, Rosa Boni); o "Default" fica com a loja da controladora.
    const sites = (u.sites || []).slice();
    const siteDe = {};
    lojasU.forEach((l) => {
      const nl = normU(l);
      const s = sites.find((x) => { const nx = normU(x.nome); return nx && nx !== "default" && (nl.includes(nx) || nx.includes(nl)); });
      if (s) siteDe[l] = s;
    });
    const consoleU = ap.find((d) => d.console);
    const lojaConsole = consoleU ? lojaPorIp[consoleU.ip] : "";
    const def = sites.find((x) => normU(x.nome) === "default");
    if (def) { const l = (lojaConsole && !siteDe[lojaConsole] && lojaConsole) || lojasU.find((x) => !siteDe[x]); if (l) siteDe[l] = def; }
    const somaC = (k) => sites.reduce((t, x) => t + ((x.contagens && x.contagens[k]) || 0), 0);
    const aps = ap.filter((d) => tipoUnifi(d) === "ap"), sws = ap.filter((d) => tipoUnifi(d) === "sw");
    const on = (l) => l.filter((d) => d.st === "online").length;
    const upd = ap.filter((d) => d.upd).length;
    const em = u.em && u.em.toDate ? u.em.toDate().toISOString() : "";
    const kpi = (svg, n, t, cls) => el("div", { class: "lx-uf-kpi " + (cls || "") }, [ico(svg), el("b", { text: n }), el("span", { text: t })]);
    const kpis = el("div", { class: "lx-uf-kpis" }, [
      kpi(ICO_AP, on(aps) + "/" + aps.length, "antenas online", on(aps) < aps.length ? "lx-c-down" : "lx-c-ok"),
      kpi(ICO_SW, on(sws) + "/" + sws.length, "switches online", on(sws) < sws.length ? "lx-c-down" : "lx-c-ok"),
      kpi(ICO_CLI, String(somaC("wifiClient")), "clientes no Wi-Fi"),
      kpi(ICO_CABO, String(somaC("wiredClient")), "clientes no cabo"),
      upd ? kpi(ICO_SW, String(upd), "com firmware novo", "lx-c-deg") : null]);
    const cards = lojasU.map((l) => {
      const lista = grupos[l].slice().sort((a, b) => (a.st === "online") - (b.st === "online") || tipoUnifi(a).localeCompare(tipoUnifi(b)) || a.n.localeCompare(b.n, "pt-BR"));
      const fora = lista.length - on(lista);
      const s = siteDe[l], c = (s && s.contagens) || {};
      const pct = lista.length ? Math.round(on(lista) / lista.length * 1000) / 10 : null;
      const la = lista.filter((d) => tipoUnifi(d) === "ap"), ls = lista.filter((d) => tipoUnifi(d) === "sw");
      const tiles = el("div", { class: "lx-uf-tiles" }, lista.map((d) => {
        const t = tipoUnifi(d), ok = d.st === "online";
        return el("div", { class: "lx-uf-tile " + (ok ? "ok" : "fora"), title: [d.n, d.mod, d.ip, "firmware " + (d.v || "?") + (d.upd ? " (atualização disponível)" : ""), ok ? "online" : d.st].join(" · ") }, [
          ico(t === "sw" ? ICO_SW : ICO_AP, ok ? "lx-c-ok" : "lx-c-down"),
          el("span", { class: "lx-uf-tile-t" }, [el("b", { text: d.n }), el("small", { text: [d.mod, d.ip].filter(Boolean).join(" · ") })]),
          d.upd ? el("i", { class: "lx-uf-upd", title: "Firmware novo disponível" }) : null]);
      }));
      return el("div", { class: "lx-uf-card" + (fora ? " alerta" : "") }, [
        el("div", { class: "lx-loja-cab" }, [el("b", { text: l }), el("span", { class: "badge " + (fora ? "lx-down" : "lx-ok"), text: fora ? fora + " offline" : "Tudo online" })]),
        el("div", { class: "lx-uf-topo" }, [anel(pct, 78), el("div", { class: "lx-uf-nums" }, [
          el("div", {}, [ico(ICO_AP), el("b", { text: on(la) + "/" + la.length }), el("span", { text: "antenas" })]),
          ls.length ? el("div", {}, [ico(ICO_SW), el("b", { text: on(ls) + "/" + ls.length }), el("span", { text: "switches" })]) : null,
          s ? el("div", {}, [ico(ICO_CLI), el("b", { text: String(c.wifiClient || 0) }), el("span", { text: "no Wi-Fi" })]) : null,
          s ? el("div", {}, [ico(ICO_CABO), el("b", { text: String(c.wiredClient || 0) }), el("span", { text: "no cabo" })]) : null])]),
        tiles]);
    });
    return el("section", { class: "p-card lx-s12" }, [titulo("08", "Wi-Fi e switches UniFi", "Pela nuvem da Ubiquiti" + (consoleU ? " · controladora " + consoleU.n : "") + (em ? " · atualizado " + haQuanto(em) : "")),
      kpis, el("div", { class: "lx-uf-grade" }, cards)]);
  }

  /* ---------- Velocidade da internet (botão: a sonda mede na próxima rodada) ---------- */
  const STATUS_VEL = {
    aguardando: "Pedido enviado. A sonda pega na próxima rodada (até 2 minutos)...",
    testando: "Medindo agora (uns 40 segundos)...",
    concluido: "", erro: "A sonda não conseguiu medir.", expirou: "Nenhuma sonda pegou o pedido. Confira se o Tatu da loja está online e na versão 1.1 ou mais nova.",
    cancelado: "Pedido cancelado."
  };
  function resumoVelocidade(compacto) {
    const v = st.vel || {};
    const u = v.ultimo;
    const p = v.pedido;
    const box = el("div", { class: "lx-vel" });
    if (p && (p.status === "aguardando" || p.status === "testando")) box.appendChild(el("p", { class: "msg lx-vel-status", text: (p.auto ? "Teste automático" + (p.loja ? " em " + p.loja : "") + ". " : "") + STATUS_VEL[p.status] + (p.fila && p.fila.length ? " Depois: " + p.fila.join(", ") + "." : "") }));
    else if (p && STATUS_VEL[p.status]) box.appendChild(el("p", { class: "msg erro", text: STATUS_VEL[p.status] }));
    if (!u) { box.appendChild(el("p", { class: "muted small", text: "Nenhum teste ainda." + (compacto && !st.tv && !gestor() ? " O primeiro sai no próximo horário automático." : "") })); return box; }
    const num = (n, unid, rot, cls) => el("div", { class: "lx-vel-num " + (cls || "") }, [el("b", { text: n }), el("span", { text: unid }), el("small", { text: rot })]);
    box.appendChild(el("div", { class: "lx-vel-nums" }, [
      num(fmtMbps(u.down), "Mbps", "download", "lx-vel-down"), num(fmtMbps(u.up), "Mbps", "upload", "lx-vel-up"),
      num(u.ping === null || u.ping === undefined ? "—" : String(u.ping), "ms", "ping"),
      compacto ? null : num(u.jitter === null || u.jitter === undefined ? "—" : String(u.jitter).replace(".", ","), "ms", "variação (jitter)"),
      compacto ? null : num(u.perda === null || u.perda === undefined ? "—" : String(u.perda), "%", "perda")]));
    if (u.link) { const op = operadoraDoLink({ nome: u.link }); box.appendChild(el("div", { class: "lx-vel-link", style: "--op:" + op.cor }, [el("span", { class: "lx-link-op", text: op.nome + (op.x ? " · " + op.x : "") }), el("b", { text: u.link })])); }
    box.appendChild(el("p", { class: "muted small", text: [u.link ? "" : "", u.operadora, u.ip, u.loja ? "medido em " + u.loja + (u.host ? " (" + u.host + ")" : "") : "", u.em ? haQuanto(u.em) : ""].filter(Boolean).join(" · ") }));
    if (u.erro) box.appendChild(el("p", { class: "msg erro", text: u.erro }));
    return box;
  }
  function graficoVel(hist) {
    const h = hist.slice(0, 20).reverse();
    if (h.length < 2) return null;
    const larg = 560, alt = 120, max = Math.max(10, ...h.map((x) => Math.max(x.down || 0, x.up || 0)));
    const passo = larg / (h.length - 1);
    const linha = (k) => h.map((x, i) => (i * passo).toFixed(1) + "," + (alt - 4 - ((x[k] || 0) / max) * (alt - 12)).toFixed(1)).join(" ");
    const g = el("div", { class: "lx-vel-graf" });
    g.innerHTML = '<svg viewBox="0 0 ' + larg + " " + alt + '" width="100%" height="' + alt + '" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + linha("down") + '" class="lx-vel-ld"/><polyline points="' + linha("up") + '" class="lx-vel-lu"/></svg>';
    g.appendChild(el("span", { class: "muted small", text: "Últimos " + h.length + " testes · máx. " + Math.round(max) + " Mbps · linha cheia = download, tracejada = upload" }));
    return g;
  }
  /* Ajustes S2 (14/12): teste automático (padrão 4 vezes ao dia) e botão "Testar agora" também no quadro 07 do Painel. */
  const VEL_AUTO_PADRAO = ["07:00", "11:00", "15:00", "19:00"];
  function velAuto() {
    const va = (st.config && st.config.velAuto) || null;
    return { ativo: !va || va.ativo !== false, horarios: (va && Array.isArray(va.horarios) && va.horarios.length ? va.horarios : VEL_AUTO_PADRAO).slice().sort() };
  }
  function listaHoras(hs) { return hs.length > 1 ? hs.slice(0, -1).join(", ") + " e " + hs[hs.length - 1] : hs.join(""); }
  function textoVelAuto() {
    const va = velAuto();
    return va.ativo ? "Automático às " + listaHoras(va.horarios) : "Teste automático desligado";
  }
  /** Linha com a sonda (se houver mais de uma) e o botão "Testar agora". Só a gestão do LYNX pede teste. */
  function botaoTestarAgora(compacto) {
    if (!gestor()) return null;
    const sondas = sondasAtivas((st.estado && st.estado.sondas) || []).filter((s) => s.online);
    const novas = sondas.filter((s) => tatuNovo(s.versao));
    const sel = el("select", { "aria-label": "Sonda que vai medir" }, novas.map((s) => el("option", { value: s.loja, text: s.loja + " · " + (s.host || "") })));
    const btn = el("button", { type: "button", class: "pill-btn btn-primary", text: "Testar agora" });
    const p = st.vel && st.vel.pedido;
    const andando = p && (p.status === "aguardando" || p.status === "testando");
    btn.disabled = !novas.length || andando || st.pedindo;
    btn.addEventListener("click", async () => {
      st.pedindo = true; btn.disabled = true; setMsg($("lxMsg"), "Enviando o pedido...");
      try { const j = await robo({ op: "velocidade", loja: sel.value || "" }); setMsg($("lxMsg"), j.jaPedido ? "Já tem um teste em andamento." : "Pedido enviado. O resultado aparece aqui sozinho."); }
      catch (err) { setMsg($("lxMsg"), "Não foi possível pedir: " + err.message, true); }
      finally { st.pedindo = false; render(); }
    });
    const linha = [compacto && novas.length < 2 ? null : sel, btn];
    if (andando) {
      const canc = el("button", { type: "button", class: "lnk-btn", text: "Cancelar pedido" });
      canc.addEventListener("click", async () => { try { await robo({ op: "velocidadeCancelar" }); } catch (err) { setMsg($("lxMsg"), err.message, true); } });
      linha.push(canc);
    }
    const box = el("div", {}, [el("div", { class: "row-btns lx-vel-acoes" }, linha.filter(Boolean))]);
    if (!novas.length) box.appendChild(el("p", { class: compacto ? "muted small" : "msg erro", text: sondas.length ? "A sonda online ainda não é o Tatu 1.1. Instale a versão nova (LYNX > Configuração > Sondas Tatu) uma vez; depois ele se atualiza sozinho." : "Nenhuma sonda online agora." }));
    return box;
  }
  function cardVelAuto(box) {
    const va = velAuto();
    const ult = st.config && st.config.velAutoUltimo;
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Teste automático" }),
      el("p", { class: "muted small", text: "O robô pede o teste sozinho nos horários abaixo, em cada loja com o Tatu 1.1 ou mais novo online, uma loja de cada vez. Cada teste usa a internet da loja por uns 30 segundos. Mínimo de 4 horários por dia." })]);
    if (ult && ult.horario) card.appendChild(el("p", { class: ult.erro ? "msg erro" : "muted small", text: "Última rodada: " + ult.horario.split(" ").reverse().join(" de ").replace(/(\d{4})-(\d{2})-(\d{2})/, "$3/$2") + (ult.erro ? " · " + ult.erro : " · " + ult.lojas + " loja(s)") }));
    if (!gestor()) { card.appendChild(el("p", { class: "small", text: textoVelAuto() + "." })); box.appendChild(card); return; }
    const ativo = el("input", { type: "checkbox" }); ativo.checked = va.ativo;
    const horas = el("input", { type: "text", value: va.horarios.join(", "), "aria-label": "Horários do teste automático", placeholder: "07:00, 11:00, 15:00, 19:00" });
    const salvar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar horários" });
    salvar.addEventListener("click", async () => {
      const lista = horas.value.split(/[,;\s]+/).map((h) => h.trim()).filter(Boolean).map((h) => (/^\d:\d\d$/.test(h) ? "0" + h : h));
      if (lista.some((h) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(h))) return setMsg($("lxMsg"), "Use horários no formato 07:00, separados por vírgula.", true);
      if (ativo.checked && new Set(lista).size < 4) return setMsg($("lxMsg"), "Informe pelo menos 4 horários diferentes.", true);
      salvar.disabled = true; setMsg($("lxMsg"), "Salvando...");
      try { await robo({ op: "velocidadeAuto", velAuto: { ativo: ativo.checked, horarios: lista } }); setMsg($("lxMsg"), ativo.checked ? "Teste automático salvo." : "Teste automático desligado."); }
      catch (err) { setMsg($("lxMsg"), "Não foi possível salvar: " + err.message, true); }
      finally { salvar.disabled = false; }
    });
    card.append(el("label", { class: "lx-chk" }, [ativo, el("span", { text: "Testar automaticamente" })]),
      el("label", { class: "f-field" }, [el("span", { text: "Horários (separados por vírgula)" }), horas]),
      el("div", { class: "row-btns" }, [salvar]));
    box.appendChild(card);
  }
  function renderVelocidade(box) {
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Velocidade da internet" }),
      el("p", { class: "muted small", text: "O teste roda no servidor onde está o Tatu: mede o download, o upload, o ping, a variação e a perda até os servidores da Cloudflare (com ponto de presença no Brasil). Ele usa a internet por uns 30 segundos. Roda sozinho nos horários do teste automático e quando alguém clica em Testar agora. O resultado mostra o IP público e a operadora, e qual link cadastrado (categoria Links de internet) foi usado." })]);
    card.appendChild(botaoTestarAgora(false));
    card.appendChild(resumoVelocidade(false));
    box.appendChild(card);
    cardVelAuto(box);
    const hist = (st.vel && st.vel.historico) || [];
    if (hist.length) {
      const tb = el("tbody");
      hist.forEach((x) => tb.appendChild(el("tr", {}, [
        el("td", { class: "small", text: x.em ? new Date(x.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "" }),
        el("td", { class: "num", text: fmtMbps(x.down) }), el("td", { class: "num", text: fmtMbps(x.up) }),
        el("td", { class: "num", text: x.ping === null || x.ping === undefined ? "—" : String(x.ping) }),
        el("td", { class: "num", text: x.jitter === null || x.jitter === undefined ? "—" : String(x.jitter).replace(".", ",") }),
        el("td", { class: "num", text: x.perda === null || x.perda === undefined ? "—" : x.perda + "%" }),
        el("td", { class: "small", text: [x.link, x.operadora, x.ip].filter(Boolean).join(" · ") || (x.erro ? "erro: " + x.erro : "—") }),
        el("td", { class: "small muted", text: [x.loja, x.por].filter(Boolean).join(" · ") })])));
      box.appendChild(el("section", { class: "p-card" }, [el("h2", { text: "Histórico" }), graficoVel(hist),
        el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Quando", "Download (Mbps)", "Upload (Mbps)", "Ping (ms)", "Jitter (ms)", "Perda", "Link / operadora / IP", "Loja · pedido por"].map((t, i) => el("th", { class: i >= 1 && i <= 5 ? "num" : "", text: t })))]), tb])])]));
    }
  }

  /* ---------- detalhe do alvo ---------- */
  function detalhe(id) {
    const a = montarAlvos(st.cadastro.map((x) => Object.assign({}, x, { ativo: true })), st.estado).find((x) => x.id === id);
    if (!a) return;
    st.det = a;
    $("lxDetTitulo").textContent = a.nome;
    const box = $("lxDetCorpo"); box.textContent = "";
    const s = a.st;
    const pct = (v) => (v === null || v === undefined ? "—" : String(v).replace(".", ",") + "%");
    box.append(
      el("div", { class: "lx-det-topo" }, [pill(s.e), el("span", { class: "muted small", text: (s.desde ? "desde " + new Date(s.desde).toLocaleString("pt-BR") + " (" + haQuanto(s.desde) + ")" : "") + (s.det ? " · " + s.det : "") })]),
      el("div", { class: "lx-det-grade" }, [
        el("div", {}, [el("span", { class: "muted small", text: "Loja" }), el("b", { text: lojaDe(a) + (a.loja && a.loja !== lojaDe(a) ? " (testado de " + a.loja + ")" : "") })]),
        el("div", {}, [el("span", { class: "muted small", text: "Teste" }), el("b", { class: "mono", text: a.metodo + " " + a.host + (a.metodo === "TCP" ? ":" + a.porta : "") })]),
        el("div", {}, [el("span", { class: "muted small", text: "Categoria" }), el("b", { text: nomeCat(a.categoria) + " · criticidade " + (CRIT[a.criticidade] || CRIT.MEDIA).nome.toLowerCase() })]),
        el("div", {}, [el("span", { class: "muted small", text: "Horário" }), el("b", { text: a.horario === "COMERCIAL" ? "Comercial" : "24x7" })]),
        el("div", {}, [el("span", { class: "muted small", text: "Último teste" }), el("b", { text: s.ult ? haQuanto(s.ult) : "—" })]),
        el("div", {}, [el("span", { class: "muted small", text: "Latência agora" }), el("b", { text: s.lat !== null && s.lat !== undefined && s.e !== "DOWN" ? s.lat + " ms" + (s.perda ? " · perda " + s.perda + "%" : "") : "—" })])
      ]),
      el("h3", { text: "Latência dos últimos testes" }), spark(s.lh, 520, 70),
      el("h3", { text: "Uptime: hoje " + pct(s.up1) + " · 7 dias " + pct(s.up7) + " · 30 dias " + pct(s.up30) }), barras30(s.h30));
    const evs = st.eventos.filter((e) => e.alvoId === id).slice(0, 10);
    if (evs.length) { box.appendChild(el("h3", { text: "Eventos deste alvo" })); box.appendChild(tabelaEventos(evs)); }
    if (a.obs) box.appendChild(el("p", { class: "muted small", text: a.obs }));
    $("btnLxDetEditar").hidden = !importado();
    $("dlgLynxDet").showModal();
  }

  /* ---------- Alvos ---------- */
  function filtrados() {
    const b = st.filtro.busca.toLowerCase();
    return montarAlvos(st.cadastro.map((a) => Object.assign({}, a, { ativo: true })), st.estado)
      .map((a) => Object.assign(a, { ativoReal: (st.cadastro.find((x) => x.id === a.id) || {}).ativo !== false }))
      .filter((a) => (!st.filtro.loja || lojaDe(a) === st.filtro.loja) && (!st.filtro.cat || a.categoria === st.filtro.cat) && (!st.filtro.estado || (st.filtro.estado === "INATIVO" ? !a.ativoReal : a.ativoReal && a.st.e === st.filtro.estado))
        && (!b || [a.nome, a.host, a.loja, nomeCat(a.categoria), a.referencia].join(" ").toLowerCase().includes(b)))
      .sort((a, b2) => String(a.loja).localeCompare(String(b2.loja), "pt-BR") || String(a.categoria).localeCompare(String(b2.categoria)) || String(a.nome).localeCompare(String(b2.nome), "pt-BR"));
  }
  function renderAlvos(box) {
    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo alvo" });
    novo.disabled = !importado();
    novo.addEventListener("click", () => abrir(""));
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", exportar);
    barra.append(novo, csv);
    if (gestor()) {
      const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: importado() ? "Importar de novo do SigaTI" : "Importar alvos do SigaTI" });
      imp.addEventListener("click", importar);
      barra.appendChild(imp);
      const inv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar do inventário" });
      inv.disabled = !importado();
      inv.addEventListener("click", importarInventario);
      barra.appendChild(inv);
    }
    box.appendChild(barra);
    if (!importado()) box.appendChild(el("p", { class: "msg erro", text: "Antes de cadastrar, importe os alvos que o SigaTI já monitora (botão acima, gestão). Assim nada que as sondas testam hoje se perde." }));

    const busca = el("input", { type: "search", id: "lxBusca", placeholder: "Buscar nome, IP, loja...", "aria-label": "Buscar", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); }, 250); });
    const lojasTodas = [...new Set(st.cadastro.map(lojaDe))].sort((x, y) => x.localeCompare(y, "pt-BR"));
    const selL = el("select", { "aria-label": "Loja" }, [el("option", { value: "", text: "Todas as lojas" })].concat(lojasTodas.map((l) => el("option", { value: l, text: l }))));
    selL.value = st.filtro.loja;
    selL.addEventListener("change", () => { st.filtro.loja = selL.value; render(); });
    const selE = el("select", { "aria-label": "Estado" }, [el("option", { value: "", text: "Todos os estados" })]
      .concat(Object.keys(ESTADOS).map((k) => el("option", { value: k, text: ESTADOS[k].nome }))).concat([el("option", { value: "INATIVO", text: "Desativados" })]));
    selE.value = st.filtro.estado;
    selE.addEventListener("change", () => { st.filtro.estado = selE.value; render(); });
    box.appendChild(el("div", { class: "cfg-filtros ch-filtros" }, [busca, selL, selE]));

    const lista = filtrados();
    if (!lista.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.cadastro.length ? "Nenhum alvo com esse filtro." : "Nenhum alvo cadastrado." })])); return; }
    const tb = el("tbody");
    lista.forEach((a) => {
      const e = a.ativoReal ? (ESTADOS[a.st.e] || ESTADOS.SEM_DADOS) : { nome: "Desativado", cls: "lx-off" };
      const tr = el("tr", { class: "iv-linha" + (a.ativoReal ? "" : " off") }, [
        el("td", {}, [el("b", { text: a.nome }), el("span", { class: "muted small", text: nomeCat(a.categoria) + " · criticidade " + (CRIT[a.criticidade] || CRIT.MEDIA).nome.toLowerCase() + (a.horario === "COMERCIAL" ? " · horário comercial" : "") })]),
        el("td", {}, [el("span", { text: lojaDe(a) }), a.loja && a.loja !== lojaDe(a) ? el("span", { class: "muted small", text: "testado de " + a.loja }) : null]),
        el("td", { class: "mono small", text: a.host + (a.metodo === "TCP" ? ":" + a.porta : "") + (a.metodo !== "PING" ? " (" + a.metodo + ")" : "") }),
        el("td", {}, [el("span", { class: "badge " + e.cls, text: e.nome })]),
        el("td", { class: "num small", text: a.st.lat !== null && a.st.lat !== undefined && a.st.e !== "DOWN" ? a.st.lat + " ms" : "—" }),
        el("td", { class: "num small", text: a.st.up7 !== null && a.st.up7 !== undefined ? String(a.st.up7).replace(".", ",") + "%" : "—" })
      ]);
      tr.addEventListener("click", () => abrir(a.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
      el("thead", {}, [el("tr", {}, ["Alvo", "Loja (sonda)", "Endereço", "Agora", "Latência", "Uptime 7 dias"].map((t2, i) => el("th", { class: i >= 4 ? "num" : "", text: t2 })))]), tb])]));
  }
  async function importar(ev) {
    const b = ev.currentTarget;
    b.disabled = true;
    setMsg($("lxMsg"), "Importando os alvos do SigaTI...");
    try {
      const j = await robo({ op: "importar" });
      setMsg($("lxMsg"), j.importados + " alvos importados. A partir de agora, cadastre e edite os alvos aqui no APIS.");
    } catch (err) { setMsg($("lxMsg"), "Não foi possível importar: " + err.message, true); }
    finally { b.disabled = false; }
  }

  /* ---------- cadastro do alvo ---------- */
  function abrir(id) {
    const a = id ? st.cadastro.find((x) => x.id === id) : null;
    st.ed = a;
    $("lxTitulo").textContent = a ? a.nome : "Novo alvo";
    const sc = $("lx_categoria"); sc.textContent = "";
    CATEGORIAS.forEach((c) => sc.appendChild(el("option", { value: c.id, text: c.nome })));
    const dl = $("lxLojas"); dl.textContent = "";
    lojas().forEach((l) => dl.appendChild(el("option", { value: l })));
    ["nome", "host", "porta", "limiteMs", "loja", "lojaDona", "referencia", "obs"].forEach((k) => { $("lx_" + k).value = a && a[k] !== null && a[k] !== undefined ? a[k] : ""; });
    $("lx_categoria").value = (a && a.categoria) || "OUTRO";
    $("lx_metodo").value = (a && a.metodo) || "PING";
    $("lx_criticidade").value = (a && a.criticidade) || "MEDIA";
    $("lx_horario").value = (a && a.horario) || "24x7";
    $("lx_ativo").checked = !a || a.ativo !== false;
    if (!a && st.filtro.loja) $("lx_loja").value = st.filtro.loja;
    ajustarMetodo();
    // estado atual
    const s = a && st.estado && st.estado.alvos && st.estado.alvos[a.id];
    const box = $("lxEstadoAlvo"); box.textContent = "";
    if (s) {
      const e = ESTADOS[s.e] || ESTADOS.SEM_DADOS;
      const pct = (v) => (v === null || v === undefined ? "—" : String(v).replace(".", ",") + "%");
      box.append(el("span", { class: "badge " + e.cls, text: e.nome }), el("span", { class: "muted small", text: " desde " + (s.desde ? new Date(s.desde).toLocaleString("pt-BR") : "—") + (s.det ? " · " + s.det : "") + (s.lat !== null && s.lat !== undefined && s.e !== "DOWN" ? " · " + s.lat + " ms" : "") }),
        el("span", { class: "muted small lx-up", text: "Uptime: hoje " + pct(s.up1) + " · 7 dias " + pct(s.up7) + " · 30 dias " + pct(s.up30) }));
    }
    box.hidden = !s;
    $("btnLxExcluir").hidden = !(a && gestor());
    $("btnLxSalvar").disabled = !importado();
    setMsg($("lxFormMsg"), importado() ? "" : "Importe os alvos do SigaTI antes de editar.", !importado());
    $("dlgLynxAlvo").showModal();
  }
  function ajustarMetodo() {
    const m = $("lx_metodo").value;
    $("lxPortaBox").hidden = m !== "TCP";
    $("lx_host").placeholder = m === "HTTP" ? "https://..." : "192.168.0.10 ou nome do equipamento";
    const cat = CATEGORIAS.find((c) => c.id === $("lx_categoria").value);
    $("lxDica").textContent = (cat && cat.dica) || "";
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("lxFormMsg");
    const bruto = {};
    ["nome", "host", "porta", "limiteMs", "loja", "lojaDona", "referencia", "obs", "categoria", "metodo", "criticidade", "horario"].forEach((k) => { bruto[k] = $("lx_" + k).value; });
    const v = validarAlvo(bruto);
    if (v.erro) return setMsg(msg, v.erro, true);
    const d = Object.assign(v.dados, { ativo: $("lx_ativo").checked, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
    d.referencia = String(d.referencia || "").trim(); d.obs = String(d.obs || "").trim(); d.lojaDona = String(d.lojaDona || "").trim();
    const id = st.ed ? st.ed.id : "LX-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
    if (!st.ed) { d.origem = "apis"; d.criadoEm = serverTimestamp(); }
    const btn = $("btnLxSalvar"); btn.disabled = true;
    try {
      const b = writeBatch(db);
      b.set(doc(col("lynxAlvos"), id), d, { merge: true });
      b.set(doc(db, "empresas", st.empresaId, "lynx", "config"), { alvosVersao: id + "-" + Date.now(), alvosVersaoPor: estado.email }, { merge: true });
      await b.commit();
      $("dlgLynxAlvo").close();
      setMsg($("lxMsg"), d.nome + " salvo. As sondas recebem a mudança em até 5 minutos.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }
  async function excluir() {
    const b = $("btnLxExcluir");
    if (b.dataset.confirmar !== "1") { b.dataset.confirmar = "1"; b.textContent = "Confirmar exclusão"; setTimeout(() => { b.dataset.confirmar = ""; b.textContent = "Excluir"; }, 4000); return; }
    try {
      await deleteDoc(doc(col("lynxAlvos"), st.ed.id));
      await setDoc(doc(db, "empresas", st.empresaId, "lynx", "config"), { alvosVersao: "del-" + Date.now(), alvosVersaoPor: estado.email }, { merge: true });
      $("dlgLynxAlvo").close();
      setMsg($("lxMsg"), st.ed.nome + " excluído. Para só pausar, desmarque \"Monitorar\".");
    } catch (err) { setMsg($("lxFormMsg"), "Não foi possível excluir: " + (err.code || err.message), true); }
    finally { b.dataset.confirmar = ""; b.textContent = "Excluir"; }
  }
  function exportar() {
    const linhas = [["ID", "Nome", "Categoria", "Loja", "Método", "Host", "Porta", "Criticidade", "Horário", "Limite ms", "Monitorar", "Estado", "Latência ms", "Uptime 7d %", "Uptime 30d %"]];
    filtrados().forEach((a) => linhas.push([a.id, a.nome, nomeCat(a.categoria), a.loja, a.metodo, a.host, a.porta || "", a.criticidade, a.horario, a.limiteMs || "", a.ativoReal ? "Sim" : "Não",
      (ESTADOS[a.st.e] || ESTADOS.SEM_DADOS).nome, a.st.lat ?? "", a.st.up7 ?? "", a.st.up30 ?? ""]));
    baixarCsv("lynx-alvos.csv", linhas);
  }

  /* ---------- importar do inventário (gestão) ---------- */
  function categoriaDoTipo(tipo) {
    const t = String(tipo || "").toLowerCase();
    if (/dvr|nvr|c[aâ]mera/.test(t)) return { categoria: "CFTV", metodo: "PING" };
    if (/impressora|printer|multifuncional/.test(t)) return { categoria: "IMPRESSORA", metodo: "TCP", porta: 9100 };
    if (/switch/.test(t)) return { categoria: "SWITCH", metodo: "PING" };
    if (/firewall|sonicwall|roteador|router|fortigate|mikrotik/.test(t)) return { categoria: "FIREWALL", metodo: "PING" };
    if (/access point|\bap\b|unifi|wi-?fi|wireless/.test(t)) return { categoria: "WIFI", metodo: "PING" };
    if (/servidor|server|nas|storage/.test(t)) return { categoria: "SERVIDOR", metodo: "PING" };
    if (/coletor/.test(t)) return { categoria: "COLETOR", metodo: "PING" };
    if (/computador|desktop|notebook|pc\b|all.?in.?one|esta[cç][aã]o/.test(t)) return { categoria: "COMPUTADOR", metodo: "TCP", porta: 445 };
    return { categoria: "OUTRO", metodo: "PING" };
  }
  async function importarInventario() {
    const box = $("lxInvLista"); box.textContent = "";
    setMsg($("lxInvMsg"), "Lendo o inventário...");
    $("dlgLynxInv").showModal();
    const sel = $("lxInvSonda"); sel.textContent = "";
    lojas().forEach((l) => sel.appendChild(el("option", { value: l, text: l })));
    try {
      const s = await ler(fs, estado, col("ativos"));
      const hosts = new Set(st.cadastro.map((a) => String(a.host).trim()));
      const ativos = s.docs.map((d) => Object.assign({ id: d.id }, d.data()))
        .filter((a) => a.enderecoIp && /^[0-9.]{7,15}$/.test(String(a.enderecoIp).trim()) && !/baixad|descart|inativ/i.test(String(a.status || "")) && !hosts.has(String(a.enderecoIp).trim()))
        .sort((a, b) => String(a.unidadeNome).localeCompare(String(b.unidadeNome), "pt-BR") || String(a.tipo).localeCompare(String(b.tipo)));
      st.invAtivos = ativos;
      if (!ativos.length) { setMsg($("lxInvMsg"), "Nenhum ativo com IP que ainda não seja monitorado."); return; }
      ativos.forEach((a, i) => {
        const c = categoriaDoTipo(a.tipo);
        box.appendChild(el("label", { class: "f-check lx-inv-item" }, [el("input", { type: "checkbox", value: String(i), checked: c.categoria !== "COMPUTADOR" }),
          el("span", {}, [el("b", { text: (a.nome || a.tipo || a.qr) + " · " + a.enderecoIp }), el("span", { class: "muted small", text: [a.qr, a.tipo, a.unidadeNome, nomeCat(c.categoria) + " (" + c.metodo + (c.porta ? " " + c.porta : "") + ")"].filter(Boolean).join(" · ") })])]));
      });
      setMsg($("lxInvMsg"), ativos.length + " ativos com IP. Computadores vêm desmarcados (o Windows costuma bloquear ping).");
    } catch (err) { setMsg($("lxInvMsg"), "Não foi possível ler o inventário: " + (err.code || err.message), true); }
  }
  async function confirmarInventario() {
    const marcados = [...$("lxInvLista").querySelectorAll("input:checked")].map((i) => st.invAtivos[Number(i.value)]);
    const sonda = $("lxInvSonda").value;
    if (!marcados.length) return setMsg($("lxInvMsg"), "Marque pelo menos um ativo.", true);
    if (!sonda) return setMsg($("lxInvMsg"), "Escolha a sonda (loja) que vai testar.", true);
    const btn = $("btnLxInvConfirmar"); btn.disabled = true;
    try {
      for (let i = 0; i < marcados.length; i += 400) {
        const b = writeBatch(db);
        marcados.slice(i, i + 400).forEach((a) => {
          const c = categoriaDoTipo(a.tipo);
          b.set(doc(col("lynxAlvos"), "LX-" + String(a.id).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60)), {
            nome: String(a.nome || a.tipo || a.qr).slice(0, 80) + (a.unidadeNome ? " · " + a.unidadeNome : ""), categoria: c.categoria, loja: sonda, lojaDona: a.unidadeNome || sonda,
            host: String(a.enderecoIp).trim(), metodo: c.metodo, porta: c.porta || null, criticidade: c.categoria === "COMPUTADOR" || c.categoria === "IMPRESSORA" ? "BAIXA" : "MEDIA",
            horario: c.categoria === "COMPUTADOR" || c.categoria === "IMPRESSORA" || c.categoria === "COLETOR" ? "COMERCIAL" : "24x7", limiteMs: null, ativo: true,
            referencia: a.qr || "", obs: "", origem: "inventario", criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email
          });
        });
        b.set(doc(db, "empresas", st.empresaId, "lynx", "config"), { alvosVersao: "inv-" + Date.now(), alvosVersaoPor: estado.email }, { merge: true });
        await b.commit();
      }
      $("dlgLynxInv").close();
      setMsg($("lxMsg"), marcados.length + " alvos criados a partir do inventário. As sondas recebem em até 5 minutos.");
    } catch (err) { setMsg($("lxInvMsg"), "Não foi possível criar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- Eventos ---------- */
  function tabelaEventos(lista) {
    const tb = el("tbody");
    lista.forEach((ev) => {
      const q = ev.quando && ev.quando.toDate ? ev.quando.toDate() : new Date(ev.quando);
      const e = ESTADOS[ev.para] || ESTADOS.SEM_DADOS;
      tb.appendChild(el("tr", {}, [
        el("td", { class: "small", text: q.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) }),
        el("td", {}, [el("b", { text: ev.nome }), el("span", { class: "muted small", text: [ev.loja, nomeCat(ev.categoria)].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("span", { class: "badge " + e.cls, text: ev.para === "DOWN" ? "Caiu" : ev.de === "DOWN" ? "Voltou" : e.nome })]),
        el("td", { class: "small muted", text: [ev.detalhe, ev.duracaoMin ? "ficou fora " + ev.duracaoMin + " min" : ""].filter(Boolean).join(" · ") })
      ]));
    });
    return el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Quando", "Alvo", "O que houve", "Detalhe"].map((t) => el("th", { text: t })))]), tb])]);
  }
  function renderEventos(box) {
    if (!st.eventos.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhuma queda ou volta registrada ainda." })])); return; }
    box.appendChild(el("p", { class: "muted small", text: "Os 100 eventos mais recentes." }));
    box.appendChild(tabelaEventos(st.eventos));
  }

  /* ---------- Sondas Tatu: tokens (gestão) ---------- */
  const TATU_ZIP = "/tatu/Tatu-sonda-Axia.zip";
  async function gerarToken(loja, descricao) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = "lnx_" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    await setDoc(doc(db, "lynxTokens", hash), { empresaId: st.empresaId, loja, descricao: descricao || "", prefixo: token.slice(0, 10), ativo: true, criadoEm: serverTimestamp(), criadoPor: estado.email });
    return token;
  }
  async function cardTokens(box) {
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Sondas Tatu" }),
      el("p", { class: "muted small", text: "Para instalar o Tatu num servidor ou PC sempre ligado de cada loja: gere o token da loja, baixe o Tatu e rode o comando no PowerShell (como administrador). O token aparece uma vez só." })]);
    const loja = el("input", { type: "text", list: "lxLojasTok", maxlength: "80", placeholder: "Loja onde a sonda vai ficar", "aria-label": "Loja" });
    const dl = el("datalist", { id: "lxLojasTok" }, lojas().map((l) => el("option", { value: l })));
    const desc = el("input", { type: "text", maxlength: "80", placeholder: "Descrição (ex.: servidor da matriz)", "aria-label": "Descrição" });
    const gerar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Gerar token" });
    const baixar = el("a", { class: "pill-btn btn-ghost", href: TATU_ZIP, download: "", text: "Baixar o Tatu (.zip)" });
    const saida = el("div", { class: "lx-token-saida" });
    gerar.addEventListener("click", async () => {
      const lj = loja.value.trim();
      if (!lj) return setMsg($("lxMsg"), "Informe a loja da sonda.", true);
      gerar.disabled = true;
      try {
        const tk = await gerarToken(lj, desc.value.trim());
        // Fica guardado só nesta tela (memória), para sobreviver às atualizações do painel; some ao sair do LYNX.
        st.tokenGerado = { loja: lj, cmd: 'powershell -ExecutionPolicy Bypass -File .\\Instalar-Tatu.ps1 -Token "' + tk + '"' };
        mostrarToken(saida);
        loja.value = ""; desc.value = "";
        listarTokens();
      } catch (err) { setMsg($("lxMsg"), "Não foi possível gerar: " + (err.code || err.message), true); }
      finally { gerar.disabled = false; }
    });
    mostrarToken(saida);
    card.append(el("div", { class: "lx-token-form" }, [loja, dl, desc, gerar, baixar]), saida, el("div", { id: "lxTokens" }));
    box.appendChild(card);
    listarTokens();
  }
  function mostrarToken(saida) {
    saida.textContent = "";
    const g = st.tokenGerado;
    if (!g) return;
    const copiar = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Copiar comando" });
    copiar.addEventListener("click", () => { navigator.clipboard.writeText(g.cmd).then(() => { copiar.textContent = "Copiado"; }).catch(() => {}); });
    const fechar = el("button", { type: "button", class: "lnk-btn", text: "Já copiei, esconder" });
    fechar.addEventListener("click", () => { st.tokenGerado = null; saida.textContent = ""; });
    saida.append(el("p", { class: "small", text: "Token da loja " + g.loja + " gerado. Copie agora: ele não aparece de novo. No servidor, rode o comando na pasta do Tatu (PowerShell como administrador)." }),
      el("pre", { class: "lx-token-cmd", text: g.cmd }), el("div", { class: "row-btns" }, [copiar, fechar]));
  }
  async function listarTokens() {
    const alvo = $("lxTokens");
    if (!alvo) return;
    try {
      const s = await getDocs(query(collection(db, "lynxTokens"), where("empresaId", "==", st.empresaId)));
      const lista = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.ativo === true) - (a.ativo === true) || String(a.loja).localeCompare(String(b.loja), "pt-BR"));
      alvo.textContent = "";
      if (!lista.length) { alvo.appendChild(el("p", { class: "muted small", text: "Nenhum token gerado ainda." })); return; }
      const sondas = (st.estado && st.estado.sondas) || [];
      const tb = el("tbody");
      lista.forEach((t) => {
        const s = sondas.filter((x) => x.loja === t.loja).sort((a, b) => (b.online === true) - (a.online === true))[0];
        const rev = el("button", { type: "button", class: "lnk-btn", text: "Revogar" });
        rev.hidden = t.ativo !== true;
        rev.addEventListener("click", async () => {
          if (rev.dataset.c !== "1") { rev.dataset.c = "1"; rev.textContent = "Confirmar"; setTimeout(() => { rev.dataset.c = ""; rev.textContent = "Revogar"; }, 4000); return; }
          try { await setDoc(doc(db, "lynxTokens", t.id), { ativo: false, revogadoEm: serverTimestamp(), revogadoPor: estado.email }, { merge: true }); listarTokens(); setMsg($("lxMsg"), "Token revogado. A sonda para de ser aceita em até 30 minutos."); }
          catch (err) { setMsg($("lxMsg"), "Não foi possível revogar: " + (err.code || err.message), true); }
        });
        tb.appendChild(el("tr", { class: t.ativo === true ? "" : "off" }, [
          el("td", {}, [el("b", { text: t.loja }), el("span", { class: "muted small", text: t.descricao || "" })]),
          el("td", { class: "mono small", text: (t.prefixo || "") + "…" }),
          el("td", {}, [el("span", { class: "badge " + (t.ativo !== true ? "lx-off" : s ? (s.online ? "lx-ok" : "lx-down") : "lx-sem"), text: t.ativo !== true ? "Revogado" : s ? (s.online ? "Sonda online" : "Sonda sem contato") : "Aguardando a sonda" })]),
          el("td", { class: "small muted", text: t.criadoEm && t.criadoEm.toDate ? t.criadoEm.toDate().toLocaleDateString("pt-BR") + " · " + (t.criadoPor || "") : "" }),
          el("td", {}, [rev])
        ]));
      });
      alvo.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Loja", "Token", "Situação", "Gerado", ""].map((x) => el("th", { text: x })))]), tb])]));
    } catch (err) { alvo.textContent = ""; alvo.appendChild(el("p", { class: "msg erro", text: "Não foi possível listar os tokens: " + (err.code || err.message) })); }
  }

  /* ---------- Configuração (gestão) ---------- */
  function renderConfig(box) {
    const c = st.config || {};
    const quando = (v) => (v && v.toDate ? v.toDate().toLocaleString("pt-BR") : "—");
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Ligação com as sondas" }),
      el("p", { class: "muted small", text: "As sondas das lojas continuam enviando para o SigaTI_Coletor, que grava na planilha do SigaTI. O robô da Axia leva os alvos para lá e traz o estado para cá a cada 5 minutos." })]);
    const inp = el("input", { type: "text", id: "lxPlanilha", value: c.planilhaId || "", placeholder: "ID da planilha (o trecho entre /d/ e /edit no endereço)", "aria-label": "ID da planilha" });
    inp.disabled = !estado.admin;
    card.appendChild(el("label", { class: "f-field" }, [el("span", { text: "Planilha do SigaTI (só a Axia altera)" }), inp]));
    if (estado.admin) {
      const salvarP = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar planilha" });
      salvarP.addEventListener("click", async () => {
        const v = inp.value.trim().replace(/^.*\/d\/([^/]+).*$/, "$1");
        if (!/^[A-Za-z0-9_-]{20,80}$/.test(v)) return setMsg($("lxMsg"), "ID da planilha inválido.", true);
        try { await setDoc(doc(db, "empresas", st.empresaId, "lynx", "config"), { planilhaId: v }, { merge: true }); setMsg($("lxMsg"), "Planilha ligada. Agora importe os alvos (aba Alvos)."); }
        catch (err) { setMsg($("lxMsg"), "Não foi possível salvar: " + (err.code || err.message), true); }
      });
      card.appendChild(el("div", { class: "row-btns" }, [salvarP]));
    }
    const sinc = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Sincronizar agora" });
    sinc.disabled = !ligado();
    sinc.addEventListener("click", async () => {
      sinc.disabled = true; setMsg($("lxMsg"), "Sincronizando...");
      try { await robo({ op: "sincronizar" }); setMsg($("lxMsg"), "Sincronizado."); } catch (err) { setMsg($("lxMsg"), "Falhou: " + err.message, true); }
      finally { sinc.disabled = false; }
    });
    card.appendChild(el("dl", { class: "lx-dl" }, [
      el("dt", { text: "Última sincronização" }), el("dd", { text: quando(c.sincEm) }),
      el("dt", { text: "Alvos levados às sondas" }), el("dd", { text: c.alvosVersao && c.alvosVersao === c.alvosSincVersao ? "em dia" + (c.alvosSincEm ? " (" + quando(c.alvosSincEm) + ")" : "") : c.alvosVersao ? "mudança aguardando o robô (até 5 min)" : "—" }),
      el("dt", { text: "Importação do SigaTI" }), el("dd", { text: c.importadoEm ? quando(c.importadoEm) + " por " + (c.importadoPor || "") : "ainda não" })
    ]));
    if (c.erro) card.appendChild(el("p", { class: "msg erro", text: "Último erro do robô: " + c.erro }));
    card.appendChild(el("div", { class: "row-btns" }, [sinc]));
    box.appendChild(card);
    if (ligado()) cardTokens(box);
    if (ligado()) cardAlertas(box);
    if (ligado()) cardUnifi(box);
  }
  /* ---------- Alertas (L3): chamado no APIS e avisos por e-mail/celular ---------- */
  async function cardAlertas(box) {
    const c = st.config || {};
    const a = c.alertas || { ativo: false, acoes: { ALTA: "chamado", MEDIA: "aviso", BAIXA: "nada" } };
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Alertas" }),
      el("p", { class: "muted small", text: "Quando um alvo fica fora do ar (2 testes seguidos, uns 4 minutos), o robô age conforme a criticidade do alvo. Chamado: abre um chamado de prioridade crítica no departamento escolhido, que avisa na hora por e-mail e no celular; se voltar, anota no chamado e marca como resolvido. Aviso: e-mail e celular para quem recebe chamados no departamento, respeitando a jornada. Se 5 ou mais caírem juntos na mesma loja (link, VPN ou energia), vira um chamado só da loja." })]);
    box.appendChild(card);
    if (c.alertasErro) card.appendChild(el("p", { class: "msg erro", text: "Último erro: " + c.alertasErro }));
    const ab = Object.keys(c.alertasAbertos || {}).filter((k) => k.indexOf("LOJA:") !== 0);
    if (ab.length) card.appendChild(el("p", { class: "msg", text: ab.length + " alvo(s) com chamado aberto pelo LYNX agora." }));
    if (!gestor()) { card.appendChild(el("p", { class: "muted small", text: a.ativo ? "Ligados · departamento " + (a.departamentoNome || "—") : "Desligados." })); return; }
    const ativo = el("input", { type: "checkbox" }); ativo.checked = !!a.ativo;
    const selD = el("select", { "aria-label": "Departamento" }, [el("option", { value: "", text: "Carregando departamentos..." })]);
    const OP = [["chamado", "Abrir chamado"], ["aviso", "Só avisar (e-mail e celular)"], ["nada", "Só no painel"]];
    const selA = {};
    const linhas = ["ALTA", "MEDIA", "BAIXA"].map((k) => {
      selA[k] = el("select", { "aria-label": "Criticidade " + k }, OP.map(([v, t]) => el("option", { value: v, text: t })));
      selA[k].value = (a.acoes && a.acoes[k]) || (k === "ALTA" ? "chamado" : k === "MEDIA" ? "aviso" : "nada");
      return el("label", { class: "f-field" }, [el("span", { text: "Criticidade " + (CRIT[k] || {}).nome.toLowerCase() }), selA[k]]);
    });
    const salvar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar alertas" });
    salvar.addEventListener("click", async () => {
      salvar.disabled = true; setMsg($("lxMsg"), "Salvando...");
      try {
        await robo({ op: "alertas", alertas: { ativo: ativo.checked, departamentoId: selD.value, acoes: { ALTA: selA.ALTA.value, MEDIA: selA.MEDIA.value, BAIXA: selA.BAIXA.value } } });
        setMsg($("lxMsg"), ativo.checked ? "Alertas ligados. Valem para as próximas quedas." : "Alertas desligados.");
      } catch (err) { setMsg($("lxMsg"), "Não foi possível salvar: " + err.message, true); }
      finally { salvar.disabled = false; }
    });
    card.append(el("label", { class: "lx-chk" }, [ativo, el("span", { text: "Ligar os alertas" })]),
      el("label", { class: "f-field" }, [el("span", { text: "Departamento que recebe" }), selD]),
      el("div", { class: "lx-al-grade" }, linhas), el("div", { class: "row-btns" }, [salvar]));
    try {
      const ds = await getDocs(col("departamentos"));
      selD.textContent = "";
      selD.appendChild(el("option", { value: "", text: "Escolha o departamento" }));
      ds.docs.map((d) => ({ id: d.id, nome: d.data().nome || d.id })).sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"))
        .forEach((d) => selD.appendChild(el("option", { value: d.id, text: d.nome })));
      selD.value = a.departamentoId || (ds.docs.find((d) => /^TI\b/i.test(d.data().nome || "")) || { id: "" }).id;
    } catch (err) { selD.textContent = ""; selD.appendChild(el("option", { value: a.departamentoId || "", text: a.departamentoNome || "Não foi possível listar" })); }
  }
  function cardUnifi(box) {
    const c = st.config || {};
    const quando = (v) => (v && v.toDate ? v.toDate().toLocaleString("pt-BR") : "—");
    const card = el("section", { class: "p-card" }, [el("h2", { text: "UniFi pela nuvem (sem depender do Tatu)" }),
      el("p", { class: "muted small", text: "O robô da Axia consulta a API oficial da Ubiquiti (Site Manager, api.ui.com) a cada 5 minutos e mostra no Painel as antenas e switches de todas as unidades: online/offline, modelo e firmware. A chave só lê; ela fica guardada no robô e não aparece para ninguém no APIS." }),
      el("p", { class: "muted small", text: "Para gerar: entre em unifi.ui.com com a conta dona da controladora > API (menu à esquerda) > Create API Key, copie a chave e cole aqui." })]);
    if (c.unifiLigado) card.appendChild(el("p", { class: "msg", text: "Ligado por " + (c.unifiPor || "") + " em " + quando(c.unifiLigadoEm) + "." }));
    if (c.unifiErro) card.appendChild(el("p", { class: "msg erro", text: "Último erro: " + c.unifiErro }));
    if (gestor()) {
      const inp = el("input", { type: "password", autocomplete: "off", placeholder: c.unifiLigado ? "Colar outra chave para trocar" : "Cole a chave da API da UniFi", "aria-label": "Chave da API da UniFi" });
      const lig = el("button", { type: "button", class: "pill-btn btn-primary", text: c.unifiLigado ? "Trocar chave" : "Ligar UniFi" });
      lig.addEventListener("click", async () => {
        if (!inp.value.trim()) return setMsg($("lxMsg"), "Cole a chave primeiro.", true);
        lig.disabled = true; setMsg($("lxMsg"), "Testando a chave na UniFi...");
        try { const j = await robo({ op: "unifiChave", chave: inp.value.trim() }); inp.value = ""; setMsg($("lxMsg"), "UniFi ligada: " + j.aparelhos + " equipamentos encontrados. Aparecem no Painel."); }
        catch (err) { setMsg($("lxMsg"), "Não foi possível ligar: " + err.message, true); }
        finally { lig.disabled = false; }
      });
      const btns = [inp, lig];
      if (c.unifiLigado) {
        const des = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Desligar" });
        des.addEventListener("click", async () => { try { await robo({ op: "unifiRemover" }); setMsg($("lxMsg"), "UniFi desligada e chave apagada do robô."); } catch (err) { setMsg($("lxMsg"), err.message, true); } });
        btns.push(des);
      }
      card.appendChild(el("div", { class: "row-btns lx-uf-form" }, btns));
    }
    box.appendChild(card);
  }

  function ligarEventos() {
    $("lxAbas").addEventListener("click", (e) => { const b = e.target.closest(".cfg-tab"); if (!b) return; st.aba = b.dataset.aba; render(); });
    $("formLynxAlvo").addEventListener("submit", salvar);
    $("lx_metodo").addEventListener("change", ajustarMetodo);
    $("lx_categoria").addEventListener("change", ajustarMetodo);
    $("btnLxExcluir").addEventListener("click", excluir);
    $("btnLxDetEditar").addEventListener("click", () => { const id = st.det && st.det.id; $("dlgLynxDet").close(); if (id) abrir(id); });
    $("btnLxInvConfirmar").addEventListener("click", confirmarInventario);
    $("lxEmpresa").addEventListener("change", (e) => trocarEmpresa(e.target.value));
  }
  /** Troca a empresa (só a Axia) e guarda a escolha neste navegador e no perfil (vale para casa, TV e celular). */
  function trocarEmpresa(id) {
    if (!id || id === st.empresaId) return;
    st.empresaId = id;
    try { localStorage.setItem("axia-lx-empresa", id); } catch (er) {}
    if (estado.perfil) estado.perfil.lynxEmpresa = id;
    if (estado.email) updateDoc(doc(db, "usuarios", estado.email), { lynxEmpresa: id }).catch(() => {});
    const selE = $("lxEmpresa"); if (selE) selE.value = id;
    escutar(); render();
  }
  return { entrar, sair };
}
