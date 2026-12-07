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
// Estados (do coletor): OK, DEGRADADO, DOWN, VERIFICANDO, FORA_HORARIO, SEM_DADOS.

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
  const { doc, getDocs, setDoc, deleteDoc, collection, onSnapshot, query, orderBy, limit, serverTimestamp, writeBatch } = fs;
  const st = {
    iniciado: false, empresaId: "", empresas: [], aba: "painel", unsubs: [], cadastro: [], estado: null, config: null, eventos: [],
    filtro: { loja: "", busca: "", estado: "" }, ed: null, relogio: null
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

  async function entrar() {
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-lx-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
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
    st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false;
    st.cadastro = []; st.estado = null; st.config = null; st.eventos = [];
    clearInterval(st.relogio);
  }
  function escutar() {
    st.unsubs.forEach((u) => u()); st.unsubs = [];
    st.cadastro = []; st.estado = null; st.config = null; st.eventos = [];
    const erro = (err) => setMsg($("lxMsg"), "Não foi possível carregar: " + (err.code || err.message), true);
    st.unsubs.push(onSnapshot(col("lynxAlvos"), (s) => { st.cadastro = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); render(); }, erro));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "estado"), (s) => { st.estado = s.exists() ? s.data() : null; render(); }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "lynx", "config"), (s) => { st.config = s.exists() ? s.data() : null; render(); }, () => {}));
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
      box.appendChild(el("div", { class: "p-card" }, [el("h2", { text: "LYNX ainda não ligado" }),
        el("p", { class: "muted", text: estado.admin ? "Abra a aba Configuração e informe a planilha do SigaTI que as sondas desta empresa usam." : "A Axia vai ligar as sondas da sua empresa. Assim que estiver pronto, o painel aparece aqui." })]));
      return;
    }
    if (st.aba === "painel") renderPainel(box);
    else if (st.aba === "alvos") renderAlvos(box);
    else if (st.aba === "eventos") renderEventos(box);
    else if (st.aba === "config") renderConfig(box);
    if (foco && $("lxBusca")) { const b = $("lxBusca"); b.focus(); b.setSelectionRange(b.value.length, b.value.length); }
  }

  /* ---------- Painel NOC ---------- */
  function renderPainel(box) {
    const alvos = montarAlvos(st.cadastro, st.estado);
    const c = contar(alvos);
    const sondas = (st.estado && st.estado.sondas) || [];
    const on = sondas.filter((s) => s.online).length;
    const atual = st.estado && st.estado.atualizadoEm && st.estado.atualizadoEm.toDate ? st.estado.atualizadoEm.toDate().toISOString() : "";
    const kpi = (n, t, cls) => el("div", { class: "lx-kpi " + (cls || "") }, [el("b", { text: String(n) }), el("span", { text: t })]);
    box.appendChild(el("div", { class: "lx-kpis" }, [
      kpi(c.OK, "no ar", "lx-ok"), kpi(c.DEGRADADO, "lentos", "lx-deg"), kpi(c.DOWN, "fora do ar", "lx-down"),
      kpi(c.SEM_DADOS + c.VERIFICANDO, "sem dados", "lx-sem"), kpi(c.FORA_HORARIO, "fora do horário", "lx-off"),
      kpi(on + "/" + sondas.length, "sondas online", on < sondas.length ? "lx-down" : "lx-ok")
    ]));
    box.appendChild(el("p", { class: "muted small lx-atual", text: atual ? "Atualizado " + haQuanto(atual) + " · as sondas testam a cada 2 min e o painel atualiza a cada 5 min." : "Aguardando a primeira leitura do robô (até 5 min)." }));

    // Problemas agora
    const pr = problemas(alvos);
    const cardPr = el("section", { class: "p-card lx-problemas" }, [el("h2", { text: pr.length ? "Problemas agora (" + pr.length + ")" : "Nenhum problema agora" })]);
    if (pr.length) {
      const ul = el("div", { class: "lx-lista" });
      pr.slice(0, 30).forEach((a) => {
        const e = ESTADOS[a.st.e] || ESTADOS.SEM_DADOS;
        const li = el("button", { type: "button", class: "lx-item" }, [
          el("span", { class: "lx-dot " + e.cls }),
          el("span", { class: "lx-item-t" }, [el("b", { text: a.nome }), el("span", { class: "muted small", text: [a.loja, nomeCat(a.categoria), a.st.det].filter(Boolean).join(" · ") })]),
          el("span", { class: "lx-item-d" }, [el("span", { class: "badge " + e.cls, text: e.nome }), el("span", { class: "muted small", text: haQuanto(a.st.desde) })])
        ]);
        li.addEventListener("click", () => abrir(a.id));
        ul.appendChild(li);
      });
      cardPr.appendChild(ul);
    } else cardPr.appendChild(el("p", { class: "muted", text: "Todos os alvos monitorados estão respondendo." }));
    box.appendChild(cardPr);

    // Lojas × categorias
    const ls = lojas();
    const cats = CATEGORIAS.filter((ct) => alvos.some((a) => a.categoria === ct.id));
    if (ls.length && cats.length) {
      const tb = el("tbody");
      ls.forEach((lj) => {
        const s = sondas.find((x) => x.loja === lj);
        const tr = el("tr", {}, [el("th", { scope: "row" }, [el("span", { class: "lx-dot " + (s ? (s.online ? "lx-ok" : "lx-down") : "lx-sem"), title: s ? (s.online ? "Sonda online" : "Sonda sem contato") : "Sem sonda" }), " " + lj])]);
        cats.forEach((ct) => {
          const l = alvos.filter((a) => a.loja === lj && a.categoria === ct.id);
          if (!l.length) { tr.appendChild(el("td", { class: "lx-cel vazio" })); return; }
          const p = piorEstado(l);
          const ok = l.filter((a) => a.st.e === "OK").length;
          const td = el("td", { class: "lx-cel " + (ESTADOS[p] || ESTADOS.SEM_DADOS).cls, title: l.map((a) => a.nome + ": " + (ESTADOS[a.st.e] || ESTADOS.SEM_DADOS).nome).join("\n") }, [ok + "/" + l.length]);
          td.addEventListener("click", () => { st.aba = "alvos"; st.filtro.loja = lj; st.filtro.busca = ""; st.filtro.estado = ""; render(); });
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      box.appendChild(el("section", { class: "p-card" }, [el("h2", { text: "Lojas × categorias" }),
        el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table lx-grade" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "Loja" })].concat(cats.map((ct) => el("th", { text: ct.nome }))))]), tb])])]));
    }

    // Sondas
    if (sondas.length) {
      const tb = el("tbody");
      sondas.slice().sort((a, b) => a.loja.localeCompare(b.loja, "pt-BR")).forEach((s) => tb.appendChild(el("tr", {}, [
        el("td", {}, [el("b", { text: s.loja }), el("span", { class: "muted small", text: s.host + (s.ip ? " · " + s.ip : "") })]),
        el("td", {}, [el("span", { class: "badge " + (s.online ? "lx-ok" : "lx-down"), text: s.online ? "Online" : "Sem contato" })]),
        el("td", { class: "small", text: haQuanto(s.ult) }), el("td", { class: "num", text: String(s.alvos) }), el("td", { class: "num", text: String(s.fora) }),
        el("td", { class: "small muted", text: s.versao })
      ])));
      box.appendChild(el("section", { class: "p-card" }, [el("h2", { text: "Sondas" }), el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
        el("thead", {}, [el("tr", {}, ["Loja / máquina", "Situação", "Último contato", "Alvos", "Sem resposta", "Versão"].map((t, i) => el("th", { class: i === 3 || i === 4 ? "num" : "", text: t })))]), tb])])]));
    }
    // Últimos eventos
    if (st.eventos.length) box.appendChild(el("section", { class: "p-card" }, [el("h2", { text: "Últimas quedas e voltas" }), tabelaEventos(st.eventos.slice(0, 8))]));
  }

  /* ---------- Alvos ---------- */
  function filtrados() {
    const b = st.filtro.busca.toLowerCase();
    return montarAlvos(st.cadastro.map((a) => Object.assign({}, a, { ativo: true })), st.estado)
      .map((a) => Object.assign(a, { ativoReal: (st.cadastro.find((x) => x.id === a.id) || {}).ativo !== false }))
      .filter((a) => (!st.filtro.loja || a.loja === st.filtro.loja) && (!st.filtro.estado || (st.filtro.estado === "INATIVO" ? !a.ativoReal : a.ativoReal && a.st.e === st.filtro.estado))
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
    }
    box.appendChild(barra);
    if (!importado()) box.appendChild(el("p", { class: "msg erro", text: "Antes de cadastrar, importe os alvos que o SigaTI já monitora (botão acima, gestão). Assim nada que as sondas testam hoje se perde." }));

    const busca = el("input", { type: "search", id: "lxBusca", placeholder: "Buscar nome, IP, loja...", "aria-label": "Buscar", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); }, 250); });
    const selL = el("select", { "aria-label": "Loja" }, [el("option", { value: "", text: "Todas as lojas" })].concat(lojas().map((l) => el("option", { value: l, text: l }))));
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
        el("td", { text: a.loja || "—" }),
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
    ["nome", "host", "porta", "limiteMs", "loja", "referencia", "obs"].forEach((k) => { $("lx_" + k).value = a && a[k] !== null && a[k] !== undefined ? a[k] : ""; });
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
    ["nome", "host", "porta", "limiteMs", "loja", "referencia", "obs", "categoria", "metodo", "criticidade", "horario"].forEach((k) => { bruto[k] = $("lx_" + k).value; });
    const v = validarAlvo(bruto);
    if (v.erro) return setMsg(msg, v.erro, true);
    const d = Object.assign(v.dados, { ativo: $("lx_ativo").checked, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
    d.referencia = String(d.referencia || "").trim(); d.obs = String(d.obs || "").trim();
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
  }

  function ligarEventos() {
    $("lxAbas").addEventListener("click", (e) => { const b = e.target.closest(".cfg-tab"); if (!b) return; st.aba = b.dataset.aba; render(); });
    $("formLynxAlvo").addEventListener("submit", salvar);
    $("lx_metodo").addEventListener("change", ajustarMetodo);
    $("lx_categoria").addEventListener("change", ajustarMetodo);
    $("btnLxExcluir").addEventListener("click", excluir);
    $("lxEmpresa").addEventListener("change", (e) => {
      st.empresaId = e.target.value;
      try { localStorage.setItem("axia-lx-empresa", st.empresaId); } catch (er) {}
      escutar(); render();
    });
  }
  return { entrar, sair };
}
