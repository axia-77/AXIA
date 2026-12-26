// Visitantes do site no Painel de monitoramento (só administrador da Axia).
// Os números vêm do Google Analytics pelo robô Axia Monitor (acao "visitas"): "agora" a cada minuto, com a tela aberta e
// visível, e "periodo" ao escolher as datas. Duas fontes: o contador próprio do site (todas as visitas, sem cookies, na hora)
// e o Google Analytics (só quem aceitou os cookies; traz visitantes e cidades).

const PERIODOS = [["dia", "Dia", 1, "Hoje"], ["semana", "Semana", 7, "Últimos 7 dias"], ["mes", "Mês", 30, "Últimos 30 dias"], ["ano", "Ano", 365, "Últimos 12 meses"], ["datas", "Escolher datas", 0, ""]];
const ORIGENS = { "Organic Search": "Busca do Google e outros", "Direct": "Direto (digitou ou salvou)", "Organic Social": "Redes sociais", "Referral": "Link em outro site", "Paid Search": "Anúncio na busca", "Paid Social": "Anúncio nas redes", "Email": "E-mail", "Unassigned": "Não identificado", "Organic Video": "Vídeo", "Display": "Banner", "Organic Shopping": "Compras", "AI Assistant": "Assistente de IA" };
const ORIGENS_SITE = { busca: "Google e outras buscas", perfil: "Perfil da Empresa no Google", direto: "Direto (digitou ou salvou)", redes: "Redes sociais", whatsapp: "WhatsApp", email: "E-mail", ia: "Assistente de IA", outro: "Link em outro site" };
const APARELHOS = { celular: "Celular", computador: "Computador", desktop: "Computador", mobile: "Celular", tablet: "Tablet", "smart tv": "TV" };
const PAGINAS = { "/": "Início", "/software/": "Software", "/suporte-de-ti/": "Suporte de TI", "/redes-e-cabeamento/": "Redes e cabeamento", "/fibra-optica/": "Fibra óptica", "/telefonia-voip/": "Telefonia VoIP", "/cftv/": "CFTV", "/cases/": "Cases", "/jornal/": "Jornal", "/status-sefaz/": "Status SEFAZ", "/sao-jose-dos-campos/": "São José dos Campos", "/vale-do-paraiba/": "Vale do Paraíba", "/litoral-norte/": "Litoral Norte", "/sao-paulo/": "São Paulo", "/privacidade.html": "Privacidade" };
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const num = (n) => Number(n || 0).toLocaleString("pt-BR");
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const soma = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
const br = (s) => s.split("-").reverse().join("/");
const nomePagina = (p) => { const m = /^\/(en|es)(\/.*)$/.exec(p); return m ? (PAGINAS[m[2]] || m[2]) + (m[1] === "en" ? " (inglês)" : " (espanhol)") : PAGINAS[p] || p; };
const vazio = (n) => (!n || n === "(not set)" ? "Não identificado" : n);

export function criarVisitas(ctx) {
  const { estado, el, $, setMsg, roboUrl } = ctx;
  const NS = "http://www.w3.org/2000/svg";
  let st = novo();
  function novo() { return { ligado: false, fonte: "site", periodo: "semana", de: "", ate: "", pedido: 0, dados: null, tabela: false, timer: null, agoraEm: 0, periodoEm: 0, configurado: null }; }
  const s = (tag, attrs, texto) => { const n = document.createElementNS(NS, tag); Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v)); if (texto !== undefined) n.textContent = texto; return n; };

  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const j = await (await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "visitas", idToken, fonte: st.fonte }, dados)) })).json();
    if (!j.ok) throw new Error(j.erro === "chave" ? "O robô ainda não foi atualizado para mostrar os visitantes." : j.erro || "O robô não respondeu.");
    return j;
  }
  const naTela = () => st.ligado && !document.hidden && !$("viArea").hidden && !$("viArea").closest(".p-page").hidden;

  function entrar() {
    $("viArea").hidden = !estado.admin;
    if (!estado.admin) return;
    if (!st.ligado) {
      st.ligado = true;
      montarFonte();
      montarFiltro();
      st.timer = setInterval(() => { if (naTela()) { agora(); if (Date.now() - st.periodoEm > 5 * 60e3 && !$("viFiltro").contains(document.activeElement)) periodo(); } }, 60000);
    }
    if (Date.now() - st.agoraEm > 50000) agora();
    if (Date.now() - st.periodoEm > 5 * 60e3) periodo();
  }
  function sair() { clearInterval(st.timer); st = novo(); $("viArea").hidden = true; ["viAgora", "viFonte", "viFiltro", "viCorpo"].forEach((i) => { $(i).textContent = ""; }); }

  /* ---------- fonte dos números e aparelho da equipe ---------- */
  const NOTAS = { site: "Contador próprio: soma todas as visitas, sem cookies, e atualiza na hora. Uma visita começa quando alguém chega ao site vindo de fora.",
    ga: "Google Analytics: conta só quem aceitou os cookies, então o movimento real é maior. O dia de hoje pode levar algumas horas para ficar completo." };
  function guardar(v) { try { if (v !== undefined) localStorage.setItem("axia-nao-contar", v); return localStorage.getItem("axia-nao-contar"); } catch (e) { return null; } }
  function montarFonte() {
    if (guardar() === null) guardar("1"); // quem administra o site não entra na contagem, a menos que desmarque
    const seg = el("div", { class: "seg", role: "group", "aria-label": "Fonte dos números" });
    [["site", "Contador do site"], ["ga", "Google Analytics"]].forEach(([id, nome]) => {
      const b = el("button", { type: "button", class: "seg-b" + (id === st.fonte ? " on" : ""), "aria-pressed": id === st.fonte ? "true" : "false", text: nome });
      b.addEventListener("click", () => {
        if (st.fonte === id) return;
        st.fonte = id; st.dados = null; st.pedido++; setMsg($("viMsg"), ""); $("viAgora").textContent = ""; $("viFiltro").hidden = false; $("viNota").textContent = NOTAS[id];
        [...seg.children].forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        agora(); periodo();
      });
      seg.appendChild(b);
    });
    const c = el("input", { type: "checkbox" }); c.checked = guardar() === "1";
    c.addEventListener("change", () => guardar(c.checked ? "1" : "0"));
    $("viFonte").appendChild(seg); $("viFonte").appendChild(el("label", { class: "small vi-eu" }, [c, "Não contar as visitas deste aparelho"]));
    $("viNota").textContent = NOTAS[st.fonte];
  }

  /* ---------- agora ---------- */
  async function agora() {
    const meu = st, fonte = st.fonte; st.agoraEm = Date.now();
    try {
      const j = await robo({ op: "agora" });
      if (st !== meu || fonte !== st.fonte) return;
      st.configurado = j.configurado;
      if (!j.configurado) return configurar();
      setMsg($("viMsg"), "");
      const box = $("viAgora"); box.textContent = "";
      box.appendChild(el("div", { class: "vi-vivo" }, [el("span", { class: "kpi-label", text: fonte === "site" ? "PÁGINAS ABERTAS" : "NO SITE AGORA" }), el("b", { class: "vi-num", text: num(j.cinco) }), el("span", { class: "kpi-sub", text: "últimos 5 minutos" })]));
      box.appendChild(el("div", { class: "vi-meia" }, [el("b", { class: "kpi-val", text: num(j.trinta) }), el("span", { class: "kpi-sub", text: "últimos 30 minutos" })]));
      const vendo = el("div", { class: "vi-vendo" }, [el("span", { class: "kpi-sub", text: "Páginas abertas nos últimos 30 minutos" })]);
      if (!j.paginas.length) vendo.appendChild(el("p", { class: "small", text: "Ninguém no site neste momento." }));
      j.paginas.slice(0, 3).forEach((p) => vendo.appendChild(el("p", { class: "small vi-pag" }, [el("span", { text: fonte === "site" ? nomePagina(p.nome) : vazio(p.nome).replace(/\s*\|\s*Axia.*$/, "") }), el("b", { text: num(p.n) })])));
      box.appendChild(vendo);
    } catch (err) { if (st === meu && fonte === st.fonte) setMsg($("viMsg"), "Visitantes do site: " + err.message, true); }
  }
  function configurar() {
    $("viAgora").textContent = ""; $("viCorpo").textContent = ""; $("viFiltro").hidden = true;
    const i = el("input", { type: "text", inputmode: "numeric", maxlength: "15", placeholder: "123456789", "aria-label": "Número da propriedade" });
    const b = el("button", { type: "submit", class: "pill-btn sq-btn btn-primary", text: "Conectar" });
    const f = el("form", { class: "sg-filtros" }, [i, b]);
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); b.disabled = true;
      try { await robo({ op: "configurar", propriedade: i.value.trim() }); setMsg($("viMsg"), ""); $("viFiltro").hidden = false; $("viCorpo").textContent = ""; st.periodoEm = 0; agora(); periodo(); } catch (err) { setMsg($("viMsg"), err.message, true); }
      b.disabled = false;
    });
    $("viCorpo").appendChild(el("p", { class: "muted small", text: "Falta conectar o Google Analytics. O número da propriedade fica em Administrador > Detalhes da propriedade." }));
    $("viCorpo").appendChild(f);
  }

  /* ---------- período ---------- */
  function faixa() {
    const hoje = iso(new Date()), p = PERIODOS.find((x) => x[0] === st.periodo);
    return st.periodo === "datas" ? { de: st.de, ate: st.ate } : { de: soma(hoje, 1 - p[2]), ate: hoje };
  }
  function montarFiltro() {
    const seg = el("div", { class: "seg", role: "group", "aria-label": "Período" });
    const hoje = iso(new Date());
    const de = el("input", { type: "date", max: hoje, "aria-label": "Data inicial" }), ate = el("input", { type: "date", max: hoje, "aria-label": "Data final" });
    const ver = el("button", { type: "submit", class: "pill-btn sq-btn btn-ghost", text: "Ver período" });
    const datas = el("form", { class: "vi-datas", hidden: true }, [el("label", { class: "small" }, ["De ", de]), el("label", { class: "small" }, ["até ", ate]), ver]);
    PERIODOS.forEach(([id, nome]) => {
      const b = el("button", { type: "button", class: "seg-b" + (id === st.periodo ? " on" : ""), "aria-pressed": id === st.periodo ? "true" : "false", text: nome });
      b.addEventListener("click", () => {
        const f = faixa();
        st.periodo = id;
        [...seg.children].forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        datas.hidden = id !== "datas";
        if (id === "datas") { if (!st.de) { st.de = f.de; st.ate = f.ate; } de.value = st.de; ate.value = st.ate; de.focus(); }
        periodo();
      });
      seg.appendChild(b);
    });
    datas.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!de.value || !ate.value || de.value > ate.value) return setMsg($("viMsg"), "Confira as datas: a inicial precisa vir antes da final.", true);
      setMsg($("viMsg"), ""); st.de = de.value; st.ate = ate.value; periodo();
    });
    $("viFiltro").appendChild(seg); $("viFiltro").appendChild(datas);
  }
  async function periodo() {
    const meu = st, id = ++st.pedido; st.periodoEm = Date.now();
    $("viCorpo").classList.add("vi-espera"); $("viCorpo").setAttribute("aria-busy", "true");
    if (!st.dados) { $("viCorpo").textContent = ""; $("viCorpo").appendChild(el("p", { class: "muted small", text: st.fonte === "site" ? "Buscando os números do contador..." : "Buscando os números no Google Analytics..." })); }
    try {
      const j = await robo(Object.assign({ op: "periodo" }, faixa()));
      if (st !== meu || id !== st.pedido) return;
      if (j.configurado) { st.dados = j; desenhar(); }
    } catch (err) { if (st === meu && id === st.pedido) { setMsg($("viMsg"), "Visitantes do site: " + err.message, true); if (!st.dados) $("viCorpo").textContent = ""; } }
    if (st === meu && id === st.pedido) { $("viCorpo").classList.remove("vi-espera"); $("viCorpo").removeAttribute("aria-busy"); }
  }

  /** Comparação com o período anterior de mesmo tamanho. Hoje ainda não acabou: mostra o total de ontem, sem porcentagem. */
  function comparar(campo) {
    const d = st.dados, a = d.total[campo], b = d.antes[campo];
    if (d.parcial && d.de === d.ate) return el("span", { class: "kpi-sub", text: "ontem, o dia inteiro: " + num(b) });
    if (!b) return el("span", { class: "kpi-sub", text: a ? "sem visitas no período anterior" : "sem visitas" });
    const p = Math.round(((a - b) / b) * 100);
    return el("span", { class: "kpi-sub", text: (p > 0 ? "▲ " + num(p) + "% a mais" : p < 0 ? "▼ " + num(-p) + "% a menos" : "igual") + " que antes (" + num(b) + ")" });
  }
  const titulo = () => { const p = PERIODOS.find((x) => x[0] === st.periodo), d = st.dados; return p[3] || (d.de === d.ate ? br(d.de) : br(d.de) + " a " + br(d.ate)); };
  const rotulo = (k, longo) => {
    const g = st.dados.grao;
    if (g === "dateHour") return Number(k.slice(11)) + "h";
    if (g === "yearMonth") return MESES[Number(k.slice(5)) - 1] + (longo ? " de " + k.slice(0, 4) : "/" + k.slice(2, 4));
    return longo ? br(k) : k.slice(8) + "/" + k.slice(5, 7);
  };
  const coisa = (n) => (st.dados.fonte === "site" ? "Visita" : "Visitante") + (n === 1 ? "" : "s");
  const UNID = { dateHour: "por hora", date: "por dia", yearMonth: "por mês" };

  function desenhar() {
    const d = st.dados, box = $("viCorpo"); box.textContent = "";
    const kpi = (rot, campo, dica) => el("div", { class: "vi-kpi" }, [el("span", { class: "kpi-label", text: rot }), el("b", { class: "kpi-val", text: num(d.total[campo]) }), comparar(campo), dica ? el("span", { class: "kpi-sub", text: dica }) : null]);
    const c = d.contatos, tot = c.formulario + c.whatsapp + c.telefone + c.email;
    box.appendChild(el("div", { class: "vi-kpis" }, [d.fonte === "site" ? null : kpi("VISITANTES", "visitantes"), kpi("VISITAS", "visitas"), kpi("PÁGINAS VISTAS", "paginas"),
      el("div", { class: "vi-kpi" }, [el("span", { class: "kpi-label", text: "CONTATOS" }), el("b", { class: "kpi-val", text: num(tot) }), el("span", { class: "kpi-sub", text: "WhatsApp " + num(c.whatsapp) + " · formulário " + num(c.formulario) + " · telefone " + num(c.telefone) + " · e-mail " + num(c.email) })])]));
    const tab = el("button", { type: "button", class: "lnk-btn", "aria-pressed": st.tabela ? "true" : "false", text: st.tabela ? "Ver gráfico" : "Ver em tabela" });
    tab.addEventListener("click", () => { st.tabela = !st.tabela; desenhar(); $("viCorpo").querySelector(".vi-gtop .lnk-btn").focus(); });
    const area = el("div", { class: "vi-graf" });
    box.appendChild(el("div", { class: "vi-gbloco" }, [el("div", { class: "vi-gtop" }, [el("h3", { text: (d.fonte === "site" ? "Visitas " : "Visitantes ") + UNID[d.grao] + " · " + titulo() }), tab]), area]));
    if (!d.total.visitas) area.appendChild(el("p", { class: "muted small vi-nada", text: "Nenhuma visita registrada neste período." }));
    else if (st.tabela) area.appendChild(tabela(d.serie)); else grafico(area, d.serie);
    const listas = el("div", { class: "vi-listas" });
    [["Páginas mais vistas", d.paginas, nomePagina], ["De onde vieram", d.origens, (n) => (d.fonte === "site" ? ORIGENS_SITE : ORIGENS)[n] || vazio(n)], ...(d.fonte === "site" ? [] : [["Cidades", d.cidades, vazio]]), ["Aparelhos", d.aparelhos, (n) => APARELHOS[n] || vazio(n)]].forEach(([t, l, nome]) => listas.appendChild(lista(t, l, nome)));
    if (d.total.visitas) box.appendChild(listas);
  }
  function lista(t, itens, nome) {
    const max = Math.max(1, ...itens.map((x) => x.n));
    return el("section", { class: "vi-lista" }, [el("h3", { text: t }), ...(itens.length ? itens.slice(0, 5).map((x) => el("div", { class: "vi-li" }, [
      el("span", { class: "vi-nome", text: nome(x.nome), title: x.nome }), el("b", { text: num(x.n) }), el("i", { style: "width:" + Math.max(2, (x.n / max) * 100) + "%" })])) : [el("p", { class: "muted small", text: "Sem dados neste período." })])]);
  }
  function tabela(serie) {
    return el("div", { class: "vi-tab", tabindex: "0", role: "region", "aria-label": coisa(2) + " em tabela" }, [el("table", { class: "u-table" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: { dateHour: "Hora", date: "Dia", yearMonth: "Mês" }[st.dados.grao] }), el("th", { text: coisa(2) })])]),
      el("tbody", {}, serie.map(([k, v]) => el("tr", {}, [el("td", { text: rotulo(k, true) }), el("td", { text: num(v) })])))])]);
  }
  function grafico(area, serie) {
    const L = Math.max(280, area.clientWidth || 640), A = 210, e = 38, d = 10, t = 12, b = 28;
    const max = Math.max(...serie.map((x) => x[1])), bruto = Math.max(1, max / 4), pot = Math.pow(10, Math.floor(Math.log10(bruto)));
    const passo = Math.max(1, [1, 2, 5, 10].map((x) => x * pot).find((x) => x >= bruto)), topo = Math.max(passo, Math.ceil(max / passo) * passo);
    const larg = (L - e - d) / serie.length, y = (v) => t + (A - t - b) * (1 - v / topo);
    const g = s("svg", { width: L, height: A, viewBox: "0 0 " + L + " " + A, role: "img", tabindex: "0", "aria-label": "Gráfico de " + coisa(2).toLowerCase() + " " + UNID[st.dados.grao] + ". Maior valor: " + num(max) + ". Use as setas para percorrer." });
    for (let v = 0; v <= topo; v += passo) { g.appendChild(s("line", { x1: e, x2: L - d, y1: y(v), y2: y(v), class: "vi-eixo" })); g.appendChild(s("text", { x: e - 8, y: y(v) + 4, "text-anchor": "end", class: "vi-tick" }, num(v))); }
    const cada = Math.max(1, Math.ceil((st.dados.grao === "dateHour" ? 34 : 48) / larg));
    const barras = serie.map(([k, v], i) => {
      const w = Math.min(24, Math.max(1.5, larg - 2)), x = e + larg * i + (larg - w) / 2, h = y(0) - y(v), r = Math.min(4, w / 2, h);
      const p = s("path", { class: "vi-barra", d: v ? "M" + x + " " + y(0) + "v" + -(h - r) + "q0 " + -r + " " + r + " " + -r + "h" + (w - 2 * r) + "q" + r + " 0 " + r + " " + r + "v" + (h - r) + "z" : "M0 0" });
      g.appendChild(p);
      if (i % cada === 0) g.appendChild(s("text", { x: x + w / 2, y: A - 8, "text-anchor": "middle", class: "vi-tick" }, rotulo(k)));
      return p;
    });
    const dica = el("div", { class: "vi-dica", hidden: true });
    let sel = -1;
    const mostrar = (i) => {
      barras.forEach((p, j) => p.classList.toggle("on", j === i)); sel = i;
      dica.hidden = i < 0; if (i < 0) return;
      dica.textContent = ""; dica.appendChild(el("b", { text: num(serie[i][1]) + " " + coisa(serie[i][1]).toLowerCase() })); dica.appendChild(el("span", { text: rotulo(serie[i][0], true) }));
      const cx = e + larg * (i + 0.5); dica.style.left = Math.min(L - 70, Math.max(70, cx)) + "px"; dica.style.top = Math.max(0, y(serie[i][1]) - 58) + "px";
    };
    g.addEventListener("pointermove", (ev) => { const i = Math.floor((ev.clientX - g.getBoundingClientRect().left - e) / larg); mostrar(i >= 0 && i < serie.length ? i : -1); });
    g.addEventListener("pointerleave", () => mostrar(-1));
    g.addEventListener("blur", () => mostrar(-1));
    g.addEventListener("keydown", (ev) => { const n = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!n) return; ev.preventDefault(); mostrar(Math.min(serie.length - 1, Math.max(0, sel + n))); });
    area.appendChild(g); area.appendChild(dica);
  }
  let ajuste = null;
  window.addEventListener("resize", () => { clearTimeout(ajuste); ajuste = setTimeout(() => { if (st.dados && naTela() && !st.tabela) desenhar(); }, 200); });
  document.addEventListener("visibilitychange", () => { if (naTela()) entrar(); });

  return { entrar, sair };
}
