// Gestão do site da Axia (só administrador): recados, jornal, textos, contato e redes, publicação e histórico.
//
// Fluxo: tudo o que muda fica no rascunho (site/rascunho) -> "Publicar" -> robô Axia Monitor (acao "site") confere e grava
// no GitHub -> o GitHub gera as páginas em português, inglês e espanhol -> /assets/gestao/versao.json confirma que está no ar.
//
// Firestore:
//   site/rascunho     -> { conteudo: JSON | "", resumo, em, por }
//   site/publicado    -> { id, conteudo: JSON, em, por }          (robô)
//   siteVersoes/{id}  -> { conteudo: JSON, resumo, em, por }      (robô)
//   siteImagens/{id}  -> { dados: base64, tipo, em, por, publicada? }
// Site: /assets/gestao/conteudo.json -> { versao, inicio, blocos, blocosOcultos, recados, jornal, textos, contato, catalogo, base }

const LINGUAS = [["pt", "Português"], ["en", "Inglês"], ["es", "Espanhol"]];
const TIPOS_TEXTO = { texto: "Texto", aba: "Título da aba e do Google", google: "Descrição no Google", compartilhar: "Ao compartilhar o link", campo: "Dica do campo", leitor: "Leitor de tela", whatsapp: "Mensagem do WhatsApp" };
const CORES = [["dourado", "Dourado"], ["azul", "Azul-petróleo"], ["claro", "Neutro"]];
const AREAS = { inicio: "Página inicial", recados: "Recados", jornal: "Jornal", textos: "Textos", contato: "Contato e redes" };
const BLOCOS = {
  recados: ["Recados", "Os pequenos banners de avisos e promoções"], software: ["Serviços", "Software, suporte de TI, redes, fibra, telefonia e CFTV"], cases: ["Cases", "Sistemas que a Axia já desenvolveu"],
  jornal: ["Jornal", "As publicações mais recentes das redes sociais"], sobre: ["Como trabalhamos", "As quatro etapas, do diagnóstico à evolução"], regioes: ["Onde atendemos", "Cidades com atendimento presencial e remoto"], faq: ["Perguntas frequentes", "As cinco perguntas da página inicial"]
};
const NO_MENU = { software: "Infraestrutura", sobre: "Sobre" }; // itens do menu do site que somem junto com o bloco
const semBotao = () => ({ tipo: "padrao", link: "", msg: { pt: "", en: "", es: "" }, oculto: false });
const inicioPadrao = () => ({ ordem: Object.keys(BLOCOS), ocultos: [], botoes: { principal: semBotao(), segundo: semBotao() } });
const copia = (o) => JSON.parse(JSON.stringify(o));
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const legivel = (t) => { const d = new DOMParser().parseFromString("<p>" + t + "</p>", "text/html"); return d.body.textContent; };

export function criarGestaoSite(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, roboUrl } = ctx;
  const { doc, getDoc, getDocs, setDoc, collection, query, orderBy, limit, serverTimestamp } = fs;
  const novo = () => ({ pronto: false, aba: "recados", site: null, noAr: null, atual: null, versaoNoAr: "", imgs: new Map(), versoes: null, conectado: null, filtro: { grupo: "comum", busca: "", mudados: false, bloco: "" }, timer: null });
  let st = novo();
  let dlg = null;

  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "site", idToken }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro === "chave" ? "O robô ainda não foi atualizado para a Gestão do site." : j.erro || "Falha no robô.");
    return j;
  }
  const btn = (texto, aoClicar, classe) => { const b = el("button", { type: "button", class: classe || "lnk-btn", text: texto }); b.addEventListener("click", aoClicar); return b; };
  const grande = (texto, aoClicar, primario) => btn(texto, aoClicar, "pill-btn sq-btn " + (primario ? "btn-primary" : "btn-ghost"));
  const mudou = (area) => JSON.stringify(st.atual[area]) !== JSON.stringify(st.noAr[area]);
  const areasMudadas = () => Object.keys(AREAS).filter(mudou);
  const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
  const partes = (c) => ({ inicio: c.inicio || inicioPadrao(), recados: c.recados || [], jornal: c.jornal || [], textos: c.textos || [], contato: c.contato || {} });

  /* ---------- entrada e rascunho ---------- */
  async function entrar() {
    if (!estado.admin) return;
    if (!st.ligado) {
      st.ligado = true;
      if (!$("sgAbas").dataset.ligado) {
        $("sgAbas").dataset.ligado = "1";
        $("sgAbas").addEventListener("click", (e) => { const b = e.target.closest("[data-aba]"); if (b) { st.aba = b.dataset.aba; setMsg($("sgMsg"), ""); desenhar(); } });
      }
    }
    if (st.pronto) return desenhar();
    $("sgConteudo").textContent = "";
    $("sgConteudo").appendChild(el("p", { class: "muted", text: "Carregando o conteúdo do site..." }));
    const [r, ras, pub] = await Promise.all([
      fetch("/assets/gestao/conteudo.json?t=" + Date.now()), getDoc(doc(db, "site", "rascunho")), getDoc(doc(db, "site", "publicado"))
    ]);
    if (!r.ok) throw new Error("o conteúdo do site não respondeu");
    st.site = await r.json();
    st.versaoNoAr = st.site.versao.id;
    const p = pub.exists() ? pub.data() : null;
    // Publicação recente que ainda não chegou ao ar: vale o que foi publicado.
    const pendente = p && p.conteudo && p.id > st.versaoNoAr && st.versaoNoAr !== p.id && Date.now() - quando(p.em) < 3600e3;
    st.noAr = partes(pendente ? JSON.parse(p.conteudo) : st.site);
    const d = ras.exists() ? ras.data() : null;
    st.atual = d && d.conteudo ? partes(JSON.parse(d.conteudo)) : copia(st.noAr);
    st.pronto = true;
    if (pendente) acompanhar(p.id);
    desenhar();
    robo({ op: "situacao" }).then((j) => { st.conectado = j.conectado; desenharBarra(); if (st.aba === "historico") desenhar(); }).catch(() => {});
  }
  const quando = (v) => (v && v.toDate ? v.toDate().getTime() : v ? new Date(v).getTime() : 0);
  function sair() { clearTimeout(st.timer); st = novo(); if (dlg) { dlg.remove(); dlg = null; } }

  async function gravar(msg) {
    const areas = areasMudadas();
    await setDoc(doc(db, "site", "rascunho"), { conteudo: areas.length ? JSON.stringify(st.atual) : "", resumo: areas.map((a) => AREAS[a]).join(", "),
      em: serverTimestamp(), por: (estado.perfil && estado.perfil.nome) || "Axia" });
    desenhar();
    setMsg($("sgMsg"), msg || "Salvo no rascunho. Clique em Publicar para ir ao site.");
  }
  /** Aplica a mudança no rascunho; se não der para gravar, volta ao que era. */
  async function mudar(fn, msg) {
    const antes = copia(st.atual);
    fn();
    try { await gravar(msg); } catch (err) { st.atual = antes; desenhar(); throw new Error("Não foi possível salvar: " + (err.code || err.message)); }
  }
  const avisoErro = (err) => setMsg($("sgMsg"), err.message, true);

  /* ---------- publicar ---------- */
  async function publicar(b) {
    b.disabled = true; b.textContent = "Publicando...";
    setMsg($("sgMsg"), "");
    try {
      const j = await robo({ op: "publicar" });
      st.noAr = copia(st.atual); st.versoes = null;
      acompanhar(j.versao);
    } catch (err) { avisoErro(err); }
    desenhar();
  }
  function acompanhar(id) {
    st.publicando = { id, desde: Date.now() };
    const meu = st;
    const ver = async () => {
      if (st !== meu) return;
      try { const v = await (await fetch("/assets/gestao/versao.json?t=" + Date.now(), { cache: "no-store" })).json(); if (v.id === id) { st.versaoNoAr = id; st.publicando = null; desenharBarra(); return setMsg($("sgMsg"), "Pronto: a publicação está no ar."); } } catch (e) {}
      if (Date.now() - st.publicando.desde > 8 * 60e3) { st.publicando.demorou = true; return desenharBarra(); }
      st.timer = setTimeout(ver, 10000);
    };
    st.timer = setTimeout(ver, 15000);
  }

  /* ---------- telas ---------- */
  function desenhar() {
    if (!st.pronto || $("sgConteudo").closest(".p-page").hidden) return;
    $("sgAbas").querySelectorAll("[data-aba]").forEach((b) => { const on = b.dataset.aba === st.aba; b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false"); b.classList.toggle("sg-mudou", !!AREAS[b.dataset.aba] && mudou(b.dataset.aba)); });
    desenharBarra();
    const box = $("sgConteudo"); box.textContent = "";
    ({ inicio: telaInicio, recados: telaRecados, jornal: telaJornal, textos: telaTextos, contato: telaContato, historico: telaHistorico, ajuda: telaAjuda })[st.aba](box);
  }
  function desenharBarra() {
    const b = $("sgBarra"); b.textContent = "";
    const areas = areasMudadas();
    let txt = "Tudo publicado. O site está igual ao que você vê aqui.", cls = "";
    if (areas.length) { txt = "Alterações ainda não publicadas: " + areas.map((a) => AREAS[a]).join(", ") + "."; cls = " sg-pend"; }
    else if (st.publicando) { txt = st.publicando.demorou ? "A publicação está demorando mais que o normal. Confira o site em alguns minutos." : "Publicando: o site fica pronto em 2 a 3 minutos. Você pode sair desta tela."; cls = " sg-indo"; }
    b.className = "sg-barra" + cls;
    b.appendChild(el("span", { class: "sg-estado", text: txt }));
    const ac = el("div", { class: "row-btns" });
    if (areas.length) {
      const desc = grande("Descartar", () => {
        if (!desc.dataset.ok) { desc.dataset.ok = "1"; desc.textContent = "Confirmar: descartar tudo"; return; }
        mudar(() => { st.atual = copia(st.noAr); }, "Alterações descartadas.").catch(avisoErro);
      });
      const pub = grande("Publicar no site", () => publicar(pub), true);
      if (st.conectado === false) { pub.disabled = true; pub.title = "Falta conectar o GitHub em Publicação e histórico"; }
      ac.appendChild(desc); ac.appendChild(pub);
    } else ac.appendChild(el("a", { class: "pill-btn sq-btn btn-ghost", href: "/", target: "_blank", rel: "noopener", text: "Abrir o site" }));
    b.appendChild(ac);
    if (areas.length && st.conectado === false) b.appendChild(el("p", { class: "small sg-larg", text: "Para publicar, conecte o GitHub uma vez na aba Publicação e histórico." }));
  }

  const selo = (texto, cls) => el("span", { class: "badge " + cls, text: texto });
  function situacaoRecado(r) {
    const h = hoje();
    if (r.oculto) return selo("Oculto", "b-sem-dados");
    if (r.fim && h > r.fim) return selo("Encerrado", "b-sem-dados");
    if (r.inicio && h < r.inicio) return selo("Entra em " + dataBr(r.inicio), "b-lento");
    return selo(r.fim ? "No ar até " + dataBr(r.fim) : "No ar, sem data final", "b-ok");
  }
  /** Imagem do site; se ainda não foi publicada, usa a cópia guardada no rascunho. */
  function imagem(url, classe) {
    const im = el("img", { class: classe || "", alt: "", loading: "lazy" });
    const m = /^\/assets\/site\/([a-z0-9-]+)\./.exec(url || "");
    if (m && st.imgs.has(m[1])) { im.src = st.imgs.get(m[1]); return im; }
    if (m) im.addEventListener("error", () => getDoc(doc(db, "siteImagens", m[1])).then((s) => { if (s.exists()) { const u = "data:" + s.data().tipo + ";base64," + s.data().dados; st.imgs.set(m[1], u); im.src = u; } }).catch(() => {}), { once: true });
    im.src = url || "/assets/jornal/sem-capa.svg";
    return im;
  }
  function cartaoRecado(r, l) {
    const t = (c) => (r[c] && (r[c][l || "pt"] || r[c].pt)) || "";
    return el("div", { class: "rec rec-" + r.cor }, [
      el("span", { class: "rec-tx" }, [el("span", { class: "rec-tipo", text: t("tipo") }), el("strong", { text: t("titulo") }), el("span", { text: t("texto") }), el("em", { text: t("botao") })]),
      r.imagem ? imagem(r.imagem) : null
    ]);
  }
  /** Botões de remover em dois cliques, sem janela do navegador. */
  function excluir(aoConfirmar) {
    const b = btn("Excluir", () => { if (b.dataset.ok) return aoConfirmar(); b.dataset.ok = "1"; b.textContent = "Confirmar exclusão"; }, "lnk-btn danger");
    return b;
  }

  function telaRecados(box) {
    box.appendChild(el("div", { class: "sg-topo" }, [el("p", { class: "muted", text: "Pequenos banners logo abaixo do topo da página inicial, na ordem desta lista. Use para avisos, promoções e publicações." }), grande("+ Novo recado", () => editarRecado(null), true)]));
    if (!st.atual.recados.length) box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhum recado. Crie o primeiro em Novo recado." })]));
    st.atual.recados.forEach((r, i) => {
      const mover = (d) => mudar(() => { const l = st.atual.recados; l.splice(i + d, 0, l.splice(i, 1)[0]); }).catch(avisoErro);
      const sobe = btn("Subir", () => mover(-1)), desce = btn("Descer", () => mover(1));
      sobe.disabled = i === 0; desce.disabled = i === st.atual.recados.length - 1;
      box.appendChild(el("article", { class: "p-card sg-item" }, [cartaoRecado(r), el("div", { class: "sg-acoes" }, [situacaoRecado(r),
        el("div", { class: "row-btns" }, [btn("Editar", () => editarRecado(r)), sobe, desce,
          btn(r.oculto ? "Mostrar" : "Ocultar", () => mudar(() => { r.oculto = !r.oculto; }).catch(avisoErro)),
          excluir(() => mudar(() => { st.atual.recados = st.atual.recados.filter((x) => x !== r); }).catch(avisoErro))])])]));
    });
  }

  function telaJornal(box) {
    box.appendChild(el("div", { class: "sg-topo" }, [el("p", { class: "muted", text: "Publicações das redes sociais, com capa, resumo e link. A mais recente vira a manchete; as três seguintes aparecem na página inicial." }), grande("+ Nova publicação", () => editarNoticia(null), true)]));
    const lista = [...st.atual.jornal].sort((a, b) => b.data.localeCompare(a.data));
    if (!lista.length) box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: "Nenhuma publicação. Crie a primeira em Nova publicação." })]));
    lista.forEach((n) => box.appendChild(el("article", { class: "p-card sg-item sg-not" }, [imagem(n.imagem, "sg-capa"),
      el("div", { class: "sg-acoes" }, [
        el("p", { class: "muted small", text: n.editoria.pt + " · " + dataBr(n.data) }), el("h3", { text: n.titulo.pt }), el("p", { class: "small", text: n.resumo.pt }),
        el("div", { class: "row-btns" }, [n.oculto ? selo("Oculta", "b-sem-dados") : selo("No site", "b-ok"), btn("Editar", () => editarNoticia(n)),
          btn(n.oculto ? "Mostrar" : "Ocultar", () => mudar(() => { n.oculto = !n.oculto; }).catch(avisoErro)),
          excluir(() => mudar(() => { st.atual.jornal = st.atual.jornal.filter((x) => x !== n); }).catch(avisoErro))])])])));
  }

  /* ---------- página inicial por blocos ---------- */
  function telaInicio(box) {
    const ini = st.atual.inicio;
    const previa = grande("Ver prévia da página", () => { st.filtro.grupo = "inicio"; verPrevia(); });
    box.appendChild(el("div", { class: "sg-topo" }, [el("p", { class: "muted", text: "A ordem e os blocos da página inicial, nos três idiomas. Ocultar não apaga nada: o bloco volta como estava." }), previa]));
    const textos = (id) => btn("Editar textos", () => { Object.assign(st.filtro, { grupo: "inicio", busca: "", mudados: false, bloco: id }); st.aba = "textos"; desenhar(); });
    const nomeBotao = (b, original) => (b.oculto ? "oculto" : b.tipo === "link" ? "abre " + b.link : b.tipo === "whatsapp" ? "abre o WhatsApp com a sua mensagem" : original);
    const lista = el("ol", { class: "sg-blocos" });
    lista.appendChild(el("li", { class: "sg-bloco sg-fixo" }, [el("span", { class: "sg-n", text: "" }), el("div", {}, [el("h3", { text: "Topo da página" }), el("p", { text: "Botão principal: " + nomeBotao(ini.botoes.principal, "abre o WhatsApp") + ". Segundo botão: " + nomeBotao(ini.botoes.segundo, "abre Cases") + "." })]),
      el("div", { class: "row-btns" }, [selo("Sempre primeiro", "b-sem-dados"), btn("Editar botões", editarBotoes)])]));
    ini.ordem.forEach((id, i) => {
      const off = ini.ocultos.includes(id), [nome, desc] = BLOCOS[id];
      const mover = (d) => mudar(() => { const l = st.atual.inicio.ordem; l.splice(i + d, 0, l.splice(i, 1)[0]); }).then(() => { const b = $("sgConteudo").querySelector('[data-mv="' + id + (d < 0 ? "-s" : "-d") + '"]'); if (b) b.focus(); }).catch(avisoErro);
      const sobe = btn("Subir", () => mover(-1)), desce = btn("Descer", () => mover(1));
      sobe.dataset.mv = id + "-s"; desce.dataset.mv = id + "-d"; sobe.setAttribute("aria-label", "Subir " + nome); desce.setAttribute("aria-label", "Descer " + nome);
      sobe.disabled = i === 0; desce.disabled = i === ini.ordem.length - 1;
      const alterna = btn(off ? "Mostrar" : "Ocultar", () => mudar(() => { const o = st.atual.inicio; o.ocultos = off ? o.ocultos.filter((x) => x !== id) : o.ocultos.concat(id); }, off || !NO_MENU[id] ? null : "Salvo no rascunho. O item " + NO_MENU[id] + " também sai do menu do site. Clique em Publicar para ir ao site.").catch(avisoErro));
      alterna.setAttribute("aria-label", (off ? "Mostrar " : "Ocultar ") + nome);
      const edita = id === "recados" || id === "jornal" ? btn("Abrir " + nome, () => { st.aba = id; desenhar(); }) : textos(id);
      lista.appendChild(el("li", { class: "sg-bloco" + (off ? " sg-off" : "") }, [el("span", { class: "sg-n", text: String(i + 1) }), el("div", {}, [el("h3", { text: nome }), el("p", { text: desc })]),
        el("div", { class: "row-btns" }, [off ? selo("Oculto", "b-sem-dados") : selo("No site", "b-ok"), sobe, desce, alterna, edita])]));
    });
    lista.appendChild(el("li", { class: "sg-bloco sg-fixo" }, [el("span", { class: "sg-n", text: "" }), el("div", {}, [el("h3", { text: "Contato" }), el("p", { text: "WhatsApp, e-mail e formulário. Os botões Fale conosco do site levam até aqui." })]), el("div", { class: "row-btns" }, [selo("Sempre por último", "b-sem-dados")])]));
    box.appendChild(lista);
    if (JSON.stringify(ini) !== JSON.stringify(inicioPadrao())) {
      const volta = btn("Voltar à página original", () => { if (!volta.dataset.ok) { volta.dataset.ok = "1"; volta.textContent = "Confirmar: ordem, blocos e botões originais"; return; } mudar(() => { st.atual.inicio = inicioPadrao(); }).catch(avisoErro); });
      box.appendChild(el("div", { class: "row-btns" }, [volta]));
    }
  }
  function editarBotoes() {
    const d = copia(st.atual.inicio.botoes);
    const paginas = st.site.catalogo.filter((g) => g.id !== "comum").map((g) => [g.url, g.nome]).concat([["/#contato", "Contato (fim da página inicial)"], ["/portal/", "Portal do cliente"]]);
    const campo = (chave, nome, original) => {
      const b = d[chave], naLista = b.tipo === "link" && paginas.some(([u]) => u === b.link);
      const onde = el("select", {}, [["padrao", original], ["pagina", "Uma página do site"], ["whatsapp", "WhatsApp com outra mensagem"], ["externo", "Outro endereço"]].map(([v, t]) => el("option", { value: v, text: t })));
      onde.value = b.tipo === "link" ? (naLista ? "pagina" : "externo") : b.tipo;
      const pag = el("select", {}, paginas.map(([u, t]) => el("option", { value: u, text: t }))); if (naLista) pag.value = b.link;
      const [ext, cExt] = entrada("Endereço", { type: "text", maxlength: "600", placeholder: "https://...", value: b.tipo === "link" && !naLista ? b.link : "" }, " f-span");
      const msg = camposIdioma([["m", "Mensagem que já vem escrita no WhatsApp", 300, 2]], { m: b.msg });
      const cPag = el("label", { class: "f-field" }, [el("span", { text: "Página" }), pag]);
      const some = el("input", { type: "checkbox" }); some.checked = b.oculto;
      const cOnde = el("label", { class: "f-field" }, [el("span", { text: "Ao clicar, abre" }), onde]);
      const ver = () => { const x = some.checked; cOnde.hidden = x; cPag.hidden = x || onde.value !== "pagina"; cExt.hidden = x || onde.value !== "externo"; msg.caixa.hidden = x || onde.value !== "whatsapp"; };
      onde.addEventListener("change", ver); some.addEventListener("change", ver);
      const k = st.site.blocos ? textoBotao(chave) : "";
      const caixa = el("fieldset", { class: "f-span sg-bot" }, [el("legend", { text: nome + (k ? ": " + valor(k, "pt") : "") }), el("div", { class: "f-grid" }, [cOnde, cPag, cExt, msg.caixa, chave === "segundo" ? el("label", { class: "f-check f-span" }, [some, " Não mostrar este botão"]) : null])]);
      ver();
      return { caixa, ler: () => {
        const o = semBotao(); o.oculto = chave === "segundo" && some.checked;
        if (o.oculto || onde.value === "padrao") return o;
        if (onde.value === "whatsapp") { o.tipo = "whatsapp"; o.msg = msg.ler().m; if (!o.msg.pt) throw new Error("Escreva a mensagem do WhatsApp em português."); return o; }
        o.tipo = "link"; o.link = onde.value === "pagina" ? pag.value : ext.value.trim();
        if (!linkOk(o.link)) throw new Error("Informe o endereço completo, começando com https://");
        return o;
      } };
    };
    const a = campo("principal", "Botão principal", "WhatsApp (como hoje)"), b = campo("segundo", "Segundo botão", "Página Cases (como hoje)");
    janela("Botões do topo", [el("p", { class: "muted small", text: "Aqui você escolhe para onde cada botão leva. O que está escrito neles fica em Textos do site, na página Início." }), el("div", { class: "f-grid" }, [a.caixa, b.caixa])],
      async () => { const v = { principal: a.ler(), segundo: b.ler() }; await mudar(() => { st.atual.inicio.botoes = v; }); });
  }
  const textoBotao = (c) => ({ principal: "Quero um sistema para minha empresa", segundo: "Ver cases" })[c];
  /** Aplica no documento da prévia a ordem, os blocos ocultos e os botões do rascunho. */
  function aplicarInicio(d, l) {
    const ini = st.atual.inicio, contato = d.getElementById("contato"), topo = d.getElementById("inicio");
    if (!contato || !topo) return;
    const mexeu = JSON.stringify([ini.ordem, ini.ocultos]) !== JSON.stringify([st.noAr.inicio.ordem, st.noAr.inicio.ocultos]);
    if (mexeu) {
      let escuro = false;
      ini.ordem.forEach((id) => {
        let sec = d.getElementById(id);
        if (!sec && st.site.blocosOcultos && st.site.blocosOcultos[id]) sec = new DOMParser().parseFromString(st.site.blocosOcultos[id][l], "text/html").body.firstElementChild;
        if (!sec) return;
        if (ini.ocultos.includes(id)) return sec.remove();
        if (id !== "recados") { escuro = !escuro; sec.style.background = escuro ? "var(--alt)" : "var(--bg)"; }
        contato.before(sec);
      });
      const pre = l === "pt" ? "" : "/" + l;
      [["software", "/#infraestrutura"], ["sobre", "/#sobre"]].forEach(([id, u]) => { if (ini.ocultos.includes(id)) d.querySelectorAll('.mainnav a[href="' + pre + u + '"]').forEach((a) => a.remove()); });
    }
    const seg = topo.querySelector(".hero-ctas .btn-ghost"); if (seg && ini.botoes.segundo.oculto) seg.remove();
  }

  /* ---------- textos ---------- */
  const troca = (k) => st.atual.textos.find((t) => t.k === k);
  const original = (k, l) => legivel(l === "pt" ? k : (st.site.base[l][k] || k));
  const valor = (k, l) => { const t = troca(k); return (t && t[l]) || original(k, l); };
  function telaTextos(box) {
    const f = st.filtro, sel = el("select", { "aria-label": "Página" }, st.site.catalogo.map((g) => el("option", { value: g.id, text: g.nome })));
    sel.value = f.grupo;
    const busca = el("input", { type: "search", placeholder: "Buscar em todos os textos", "aria-label": "Buscar em todos os textos", value: f.busca });
    const so = el("input", { type: "checkbox" }); so.checked = f.mudados;
    const lista = el("div", { class: "sg-textos" });
    const previa = grande("Ver prévia da página", () => verPrevia());
    const bl = f.bloco && st.site.blocos ? st.site.blocos.find((b) => b.id === f.bloco) : null;
    sel.addEventListener("change", () => { f.grupo = sel.value; f.bloco = ""; desenhar(); });
    busca.addEventListener("input", () => { f.busca = busca.value; listar(); });
    so.addEventListener("change", () => { f.mudados = so.checked; listar(); });
    box.appendChild(el("p", { class: "muted", text: "Todos os textos do site, por página, nos três idiomas. Títulos e descrições que aparecem no Google também estão aqui." }));
    box.appendChild(el("div", { class: "sg-filtros" }, [sel, busca, el("label", { class: "f-check" }, [so, " Só os que mudei"]), previa]));
    if (bl) box.appendChild(el("p", { class: "small" }, ["Mostrando só o bloco " + bl.nome + " da página inicial. ", btn("Ver todos os textos da página", () => { f.bloco = ""; desenhar(); })]));
    box.appendChild(lista);
    function listar() {
      const q = semAcento(f.busca.trim());
      sel.disabled = !!q || f.mudados;
      lista.textContent = "";
      let n = 0;
      st.site.catalogo.forEach((g) => {
        if (!q && !f.mudados && g.id !== f.grupo) return;
        g.itens.forEach(([k, tipo]) => {
          const t = troca(k);
          if (bl && !q && !f.mudados && !bl.textos.includes(k)) return;
          if (f.mudados && !t) return;
          if (q && !semAcento(valor(k, "pt")).includes(q)) return;
          if (++n > 200) return;
          lista.appendChild(el("div", { class: "sg-texto" + (t ? " sg-alt" : "") }, [
            el("div", {}, [el("span", { class: "muted small", text: TIPOS_TEXTO[tipo] + (q || f.mudados ? " · " + g.nome : "") + (t ? " · alterado" : "") }), el("p", { text: valor(k, "pt") })]),
            btn("Editar", () => editarTexto(k, tipo))]));
        });
      });
      if (!n) lista.appendChild(el("p", { class: "muted", text: f.mudados ? "Nenhum texto alterado." : "Nenhum texto encontrado." }));
    }
    listar();
  }
  /** Abre a página publicada com os textos do rascunho aplicados (sem scripts). */
  async function verPrevia() {
    const g = st.site.catalogo.find((x) => x.id === st.filtro.grupo) || st.site.catalogo[0];
    const quadro = el("iframe", { class: "sg-quadro", title: "Prévia da página", sandbox: "" });
    const sel = el("select", { "aria-label": "Idioma da prévia" }, LINGUAS.map(([l, n]) => el("option", { value: l, text: n })));
    const carregar = async () => {
      const l = sel.value, url = (l === "pt" ? "" : "/" + l) + g.url;
      const d = new DOMParser().parseFromString(await (await fetch(url)).text(), "text/html");
      const mapa = new Map();
      st.atual.textos.forEach((t) => { if (t[l]) { const antes = st.noAr.textos.find((x) => x.k === t.k); mapa.set(((antes && antes[l]) || original(t.k, l)).replace(/\s+/g, " ").trim(), t[l]); } });
      const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const v = w.currentNode.nodeValue, k = v.replace(/\s+/g, " ").trim(); if (mapa.has(k)) w.currentNode.nodeValue = v.replace(v.trim(), mapa.get(k)); }
      if (g.id === "inicio") aplicarInicio(d, l);
      d.querySelectorAll("script").forEach((s) => s.remove());
      const base = d.createElement("base"); base.href = location.origin + url; d.head.prepend(base);
      quadro.srcdoc = "<!doctype html>" + d.documentElement.outerHTML;
    };
    sel.addEventListener("change", () => carregar().catch(() => {}));
    janela("Prévia: " + g.nome, [sel, quadro], null, true);
    carregar().catch(() => setMsg($("sgDlgMsg"), "Não foi possível montar a prévia.", true));
  }

  /* ---------- contato, histórico e ajuda ---------- */
  function telaContato(box) {
    const c = st.atual.contato;
    const campos = [["telefone", "Telefone e WhatsApp", "(11) 90000-0000", "tel"], ["instagram", "Instagram", "https://www.instagram.com/...", "url"], ["facebook", "Facebook", "https://www.facebook.com/...", "url"], ["linkedin", "LinkedIn", "https://www.linkedin.com/company/...", "url"]];
    const ins = {};
    const form = el("form", { class: "p-card sg-form", novalidate: true }, [el("p", { class: "muted", text: "Vale para o site inteiro, nos três idiomas: rodapé, botões do WhatsApp, página de cada serviço e dados que o Google lê. O horário de atendimento fica em Textos do site." }),
      el("div", { class: "f-grid" }, campos.map(([id, nome, dica, tipo]) => { ins[id] = el("input", { type: tipo, placeholder: dica, value: c[id] || "", maxlength: "200" }); return el("label", { class: "f-field" }, [el("span", { text: nome }), ins[id]]); })),
      el("div", { class: "row-btns" }, [el("button", { type: "submit", class: "pill-btn sq-btn btn-primary", text: "Salvar no rascunho" })])]);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = {}; Object.keys(ins).forEach((k) => { v[k] = ins[k].value.trim(); });
      const n = v.telefone.replace(/\D/g, "");
      if (n.length !== 10 && n.length !== 11) return setMsg($("sgMsg"), "Confira o telefone: DDD e número, como (11) 90000-0000.", true);
      for (const k of ["instagram", "facebook", "linkedin"]) if (!/^https:\/\/\S+$/.test(v[k])) return setMsg($("sgMsg"), "Cole o endereço completo de cada rede, começando com https://", true);
      v.telefone = "(" + n.slice(0, 2) + ") " + n.slice(2, -4) + "-" + n.slice(-4);
      mudar(() => { st.atual.contato = v; }).catch(avisoErro);
    });
    box.appendChild(form);
  }
  function telaHistorico(box) {
    const chave = el("input", { type: "password", autocomplete: "off", placeholder: "github_pat_...", "aria-label": "Chave do GitHub" });
    const con = el("section", { class: "p-card" }, [el("h2", { text: "Conexão com o GitHub" })]);
    if (st.conectado) con.appendChild(el("p", { text: "Conectado. A chave fica guardada só no robô da Axia." }));
    else {
      con.appendChild(el("p", { class: "muted", text: "Feita uma vez. No GitHub, crie uma chave do tipo Fine-grained só para o repositório AXIA, com a permissão Contents: Read and write, e cole aqui." }));
      con.appendChild(el("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener", text: "Criar a chave no GitHub" }));
      const ok = grande("Conectar", async () => {
        ok.disabled = true;
        try { await robo({ op: "conectar", chave: chave.value.trim() }); st.conectado = true; desenhar(); setMsg($("sgMsg"), "GitHub conectado. Já dá para publicar."); } catch (err) { ok.disabled = false; avisoErro(err); }
      }, true);
      con.appendChild(el("div", { class: "sg-filtros" }, [chave, ok]));
    }
    box.appendChild(con);
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Publicações anteriores" })]);
    box.appendChild(card);
    const mostrar = () => {
      if (!st.versoes.length) return card.appendChild(el("p", { class: "muted", text: "A primeira publicação por aqui aparece nesta lista." }));
      st.versoes.forEach((v) => {
        const b = btn("Restaurar", () => {
          if (!b.dataset.ok) { b.dataset.ok = "1"; b.textContent = "Confirmar: trazer para o rascunho"; return; }
          mudar(() => { st.atual = partes(JSON.parse(v.conteudo)); }, "Versão trazida para o rascunho. Confira e clique em Publicar.").catch(avisoErro);
        });
        card.appendChild(el("div", { class: "sg-texto" }, [el("div", {}, [el("p", { text: dataCurta(v.em) + " · " + v.por }), el("span", { class: "muted small", text: "Mudou: " + (v.resumo || "—") + (v.id === st.versaoNoAr ? " · no ar agora" : "") })]), v.id === st.versaoNoAr ? null : b]));
      });
    };
    if (st.versoes) return mostrar();
    getDocs(query(collection(db, "siteVersoes"), orderBy("em", "desc"), limit(15))).then((s) => { st.versoes = s.docs.map((d) => Object.assign({ id: d.id }, d.data())); mostrar(); })
      .catch((err) => card.appendChild(el("p", { class: "msg err", text: "Não foi possível abrir o histórico: " + (err.code || err.message) })));
  }
  function telaAjuda(box) {
    [["Como publicar", "Tudo o que você muda fica salvo num rascunho que só a equipe Axia vê. Quando terminar, clique em Publicar no site. Em 2 a 3 minutos as páginas em português, inglês e espanhol estão atualizadas."],
      ["Montar a página inicial", "Em Página inicial, use Subir e Descer para mudar a ordem e Ocultar para tirar um bloco sem apagar. Em Editar botões, escolha para onde vão os dois botões do topo. Confira em Ver prévia da página antes de publicar."],
      ["Promoção ou aviso com data", "Em Recados, preencha Entra em e Sai em. O recado aparece e some sozinho, sem publicar de novo. No último dia ele ainda aparece."],
      ["Publicação das redes no jornal", "No Instagram, Facebook ou LinkedIn, copie o link da publicação. Em Jornal, crie a publicação, cole o link, envie a capa e escreva o resumo. Se for notícia, informe a fonte."],
      ["Imagens", "A imagem é cortada no formato em pé, 4 por 5, o mesmo dos posts (1080 x 1350), e reduzida sozinha. Se o corte pegar o lugar errado, troque o enquadramento."],
      ["Idiomas", "Escreva em português e clique em Traduzir do português. Leia a tradução antes de salvar: nomes de produtos e termos técnicos às vezes precisam de ajuste. Campo vazio aparece em português."],
      ["Desfazer", "Antes de publicar, Descartar volta tudo ao que está no ar. Depois de publicar, use Restaurar em Publicação e histórico."]
    ].forEach(([t, x]) => box.appendChild(el("section", { class: "p-card" }, [el("h2", { text: t }), el("p", { text: x })])));
  }

  /* ---------- janela de edição ---------- */
  function janela(titulo, corpo, aoSalvar, larga) {
    if (!dlg) { dlg = el("dialog", { class: "p-dialog p-dialog-lg sg-dlg", "aria-labelledby": "sgDlgTit" }); document.body.appendChild(dlg); }
    dlg.textContent = "";
    const salvar = aoSalvar ? el("button", { type: "submit", class: "pill-btn btn-primary", text: "Salvar no rascunho" }) : null;
    const form = el("form", { novalidate: true }, [el("h2", { id: "sgDlgTit", text: titulo }), ...corpo, el("p", { class: "msg", id: "sgDlgMsg", role: "status", "aria-live": "polite" }),
      el("div", { class: "row-btns dlg-btns" }, [btn(aoSalvar ? "Cancelar" : "Fechar", () => dlg.close(), "pill-btn btn-ghost"), salvar])]);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!aoSalvar) return dlg.close();
      salvar.disabled = true;
      try { await aoSalvar(); dlg.close(); } catch (err) { setMsg($("sgDlgMsg"), err.message, true); }
      salvar.disabled = false;
    });
    dlg.classList.toggle("sg-larga", !!larga);
    dlg.appendChild(form);
    dlg.showModal();
  }
  /** Campos em três idiomas, com abas e tradução automática. defs: [chave, nome, máximo, linhas, lista?] */
  function camposIdioma(defs, dados, aoMudar) {
    const ins = {}, paineis = {};
    const abas = el("div", { class: "seg", role: "tablist", "aria-label": "Idioma" });
    const caixa = el("div", { class: "f-span sg-idiomas" }, [abas]);
    const ir = (l) => { LINGUAS.forEach(([x]) => { paineis[x].hidden = x !== l; }); [...abas.children].forEach((b) => { b.classList.toggle("on", b.dataset.l === l); b.setAttribute("aria-selected", b.dataset.l === l ? "true" : "false"); }); };
    LINGUAS.forEach(([l, nome]) => {
      const b = btn(nome, () => ir(l), "seg-b"); b.dataset.l = l; b.setAttribute("role", "tab"); abas.appendChild(b);
      ins[l] = {};
      paineis[l] = el("div", { class: "f-grid" }, defs.map(([c, rot, max, linhas, lista]) => {
        const v = (dados[c] && dados[c][l]) || "";
        const i = linhas ? el("textarea", { rows: String(linhas), maxlength: String(max), text: v }) : el("input", { type: "text", maxlength: String(max), value: v, list: lista && l === "pt" ? lista : null });
        i.addEventListener("input", aoMudar || (() => {}));
        ins[l][c] = i;
        return el("label", { class: "f-field" + (linhas || max > 60 ? " f-span" : "") }, [el("span", { text: rot }), i]);
      }));
      caixa.appendChild(paineis[l]);
    });
    const tr = btn("Traduzir do português", async () => {
      tr.disabled = true; tr.textContent = "Traduzindo...";
      try {
        const j = await robo({ op: "traduzir", textos: defs.map(([c]) => ins.pt[c].value) });
        ["en", "es"].forEach((l) => defs.forEach(([c], i) => { ins[l][c].value = j[l][i] || ""; }));
        setMsg($("sgDlgMsg"), "Traduzido. Confira o inglês e o espanhol antes de salvar.");
        if (aoMudar) aoMudar();
      } catch (err) { setMsg($("sgDlgMsg"), err.message, true); }
      tr.disabled = false; tr.textContent = "Traduzir do português";
    });
    caixa.insertBefore(el("div", { class: "row-btns sg-abas-l" }, [abas, tr]), caixa.firstChild);
    ir("pt");
    const ler = () => { const o = {}; defs.forEach(([c]) => { o[c] = {}; LINGUAS.forEach(([l]) => { o[c][l] = ins[l][c].value.replace(/\s+/g, " ").trim(); }); }); return o; };
    return { caixa, ler, idioma: () => LINGUAS.map(([l]) => l).find((l) => !paineis[l].hidden) };
  }
  /** Escolha da imagem: corta em 4:5, reduz e guarda no rascunho só ao salvar. */
  function campoImagem(url, larg, aoMudar) {
    const alt = Math.round(larg * 1.25);
    let atual = url || "", nova = null, foto = null;
    const arq = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp" });
    const pos = el("select", { "aria-label": "Enquadramento" }, [["0.5", "Centro"], ["0", "Topo ou esquerda"], ["1", "Base ou direita"]].map(([v, t]) => el("option", { value: v, text: t })));
    const quadro = el("div", { class: "sg-img" });
    const tirar = btn("Tirar imagem", () => { atual = ""; nova = null; foto = null; arq.value = ""; ver(); }, "lnk-btn");
    const boxPos = el("label", { class: "f-field" }, [el("span", { text: "Enquadramento" }), pos]);
    const ver = () => { quadro.textContent = ""; if (nova) quadro.appendChild(el("img", { src: nova, alt: "" })); else if (atual) quadro.appendChild(imagem(atual)); else quadro.appendChild(el("span", { class: "muted small", text: "Sem imagem" })); tirar.hidden = !nova && !atual; boxPos.hidden = !foto; if (aoMudar) aoMudar(); };
    const cortar = () => {
      const c = document.createElement("canvas"); c.width = larg; c.height = alt;
      const esc = Math.max(larg / foto.naturalWidth, alt / foto.naturalHeight), w = foto.naturalWidth * esc, h = foto.naturalHeight * esc, p = Number(pos.value);
      const g = c.getContext("2d"); g.fillStyle = "#FFFFFF"; g.fillRect(0, 0, larg, alt); g.imageSmoothingQuality = "high";
      g.drawImage(foto, (larg - w) * p, (alt - h) * p, w, h);
      nova = c.toDataURL("image/webp", 0.86);
      if (!nova.startsWith("data:image/webp")) nova = c.toDataURL("image/jpeg", 0.86);
      ver();
    };
    pos.addEventListener("change", cortar);
    arq.addEventListener("change", () => {
      const f = arq.files[0]; if (!f) return;
      const im = new Image();
      im.onload = () => { foto = im; URL.revokeObjectURL(im.src); if (im.naturalWidth < larg * 0.6) setMsg($("sgDlgMsg"), "A imagem é pequena e pode ficar borrada. O ideal é 1080 x 1350."); cortar(); };
      im.onerror = () => setMsg($("sgDlgMsg"), "Não foi possível abrir esta imagem. Use JPG, PNG ou WebP.", true);
      im.src = URL.createObjectURL(f);
    });
    const caixa = el("div", { class: "f-span sg-campo-img" }, [quadro, el("div", {}, [el("label", { class: "f-field" }, [el("span", { text: "Imagem (JPG, PNG ou WebP)" }), arq]), boxPos, tirar])]);
    const guardar = async () => {
      if (!nova) return atual;
      const [, tipo, dados] = /^data:(image\/\w+);base64,(.*)$/.exec(nova);
      const id = "img-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await setDoc(doc(db, "siteImagens", id), { dados, tipo, em: serverTimestamp(), por: (estado.perfil && estado.perfil.nome) || "Axia" });
      st.imgs.set(id, nova);
      return "/assets/site/" + id + (tipo === "image/webp" ? ".webp" : ".jpg");
    };
    setTimeout(ver, 0);
    return { caixa, guardar, url: () => nova || atual };
  }
  const linkOk = (u) => /^(https?:\/\/|mailto:|tel:|\/(?!\/))[^\s<>"]*$/.test(u);
  const entrada = (nome, attrs, cls) => { const i = el("input", attrs); return [i, el("label", { class: "f-field" + (cls || "") }, [el("span", { text: nome }), i])]; };

  function editarRecado(r) {
    const d = r ? copia(r) : { id: "rec-" + Date.now().toString(36), cor: "azul", tipo: { pt: "Recado", en: "Notice", es: "Aviso" }, titulo: {}, texto: {}, botao: { pt: "Saiba mais", en: "Learn more", es: "Más información" }, link: "", imagem: "", inicio: hoje(), fim: "", oculto: false };
    const prev = el("div", { class: "f-span sg-prev" });
    const cor = el("select", {}, CORES.map(([v, t]) => el("option", { value: v, text: t }))); cor.value = d.cor;
    const [link, cLink] = entrada("Link ao clicar *", { type: "text", value: d.link, maxlength: "600", placeholder: "https://... ou /status-sefaz/ ou /#contato" }, " f-span");
    const [ini, cIni] = entrada("Entra em", { type: "date", value: d.inicio || "" });
    const [fim, cFim] = entrada("Sai em (último dia no ar)", { type: "date", value: d.fim || "" });
    let idi, img;
    const ver = () => { if (!idi || !img) return; prev.textContent = ""; const x = Object.assign({ cor: cor.value, imagem: "" }, idi.ler()); const c = cartaoRecado(x, idi.idioma()); if (img.url()) c.appendChild(img.url().startsWith("data:") ? el("img", { src: img.url(), alt: "" }) : imagem(img.url())); prev.appendChild(c); };
    idi = camposIdioma([["tipo", "Etiqueta (Recado, Promoção...)", 30], ["botao", "Texto do link", 40], ["titulo", "Título *", 90], ["texto", "Texto", 220, 2]], d, ver);
    img = campoImagem(d.imagem, 480, ver);
    cor.addEventListener("change", ver);
    idi.caixa.addEventListener("click", ver);
    janela(r ? "Editar recado" : "Novo recado", [el("div", { class: "f-grid" }, [prev, idi.caixa, cLink, el("label", { class: "f-field" }, [el("span", { text: "Cor" }), cor]), el("span"), cIni, cFim, img.caixa])], async () => {
      const t = idi.ler();
      if (!t.titulo.pt) throw new Error("Preencha o título em português.");
      if (!linkOk(link.value.trim())) throw new Error("Informe um link completo (https://...) ou uma página do site, como /jornal/.");
      if (ini.value && fim.value && fim.value < ini.value) throw new Error("A data de saída é anterior à de entrada.");
      const final = Object.assign(d, t, { cor: cor.value, link: link.value.trim(), inicio: ini.value, fim: fim.value, imagem: await img.guardar() });
      await mudar(() => { const i = st.atual.recados.findIndex((x) => x.id === d.id); if (i >= 0) st.atual.recados[i] = final; else st.atual.recados.unshift(final); });
    });
  }

  function editarNoticia(n) {
    const d = n ? copia(n) : { id: "", data: hoje(), editoria: {}, titulo: {}, resumo: {}, imagem: "", video: false, links: {}, fontes: [], oculto: false };
    const lista = el("datalist", { id: "sgEditorias" }, [...new Set(st.atual.jornal.map((x) => x.editoria.pt).concat(["Servidores e nuvem", "Redes", "Máquina do tempo", "Internet", "Móveis e telecom", "Gadgets", "Games", "Energia limpa", "Curiosidades", "Axia para PMEs", "Segurança"]))].map((x) => el("option", { value: x })));
    const [data, cData] = entrada("Data *", { type: "date", value: d.data });
    const idi = camposIdioma([["editoria", "Editoria *", 40, 0, "sgEditorias"], ["titulo", "Título *", 140], ["resumo", "Resumo *", 500, 3]], d);
    const redes = {}; const cRedes = [["instagram", "Link no Instagram"], ["facebook", "Link no Facebook"], ["linkedin", "Link no LinkedIn"]].map(([k, t]) => { const [i, c] = entrada(t, { type: "url", value: d.links[k] || "", maxlength: "600", placeholder: "https://" }, " f-span"); redes[k] = i; return c; });
    const video = el("input", { type: "checkbox" }); video.checked = !!d.video;
    const img = campoImagem(d.imagem, 720);
    const fontes = el("div", { class: "sg-fontes" });
    const linhaFonte = (f) => { const a = el("input", { type: "text", value: f.nome || "", maxlength: "80", placeholder: "Veículo", "aria-label": "Nome da fonte" }), b = el("input", { type: "url", value: f.url || "", maxlength: "600", placeholder: "https://", "aria-label": "Link da fonte" }); const l = el("div", { class: "sg-fonte" }, [a, b, btn("Tirar", () => l.remove())]); fontes.appendChild(l); };
    (d.fontes.length ? d.fontes : [{}]).forEach(linhaFonte);
    janela(n ? "Editar publicação" : "Nova publicação", [lista, el("div", { class: "f-grid" }, [cData, el("label", { class: "f-check" }, [video, " É vídeo (mostra o botão de play na capa)"]), idi.caixa, ...cRedes, img.caixa,
      el("div", { class: "f-span f-field" }, [el("span", { text: "Fontes da notícia" }), fontes, btn("+ Outra fonte", () => linhaFonte({}))])])], async () => {
      const t = idi.ler(), links = {};
      if (!data.value || !t.editoria.pt || !t.titulo.pt || !t.resumo.pt) throw new Error("Preencha data, editoria, título e resumo em português.");
      for (const k of Object.keys(redes)) { const v = redes[k].value.trim(); if (v && !/^https:\/\/\S+$/.test(v)) throw new Error("Cole o link completo da publicação, começando com https://"); if (v) links[k] = v; }
      if (!Object.keys(links).length) throw new Error("Informe o link da publicação em pelo menos uma rede.");
      const fs2 = [...fontes.children].map((l) => ({ nome: l.children[0].value.trim(), url: l.children[1].value.trim() })).filter((f) => f.nome || f.url);
      if (fs2.some((f) => !f.nome || !/^https?:\/\/\S+$/.test(f.url))) throw new Error("Cada fonte precisa do nome do veículo e do link completo.");
      const id = d.id || semAcento(t.titulo.pt).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) + "-" + data.value.replace(/-/g, "");
      const final = Object.assign(d, t, { id, data: data.value, links, fontes: fs2, video: video.checked, imagem: await img.guardar() });
      await mudar(() => { const i = st.atual.jornal.findIndex((x) => x.id === id); if (i >= 0) st.atual.jornal[i] = final; else st.atual.jornal.unshift(final); });
    });
  }

  function editarTexto(k, tipo) {
    const dados = { t: {} }; LINGUAS.forEach(([l]) => { dados.t[l] = valor(k, l); });
    const longo = original(k, "pt").length > 60;
    const idi = camposIdioma([["t", TIPOS_TEXTO[tipo], 1500, longo ? 4 : 2]], dados);
    const corpo = [el("p", { class: "muted small", text: "Original: " + original(k, "pt") }), el("div", { class: "f-grid" }, [idi.caixa])];
    if (tipo === "aba") corpo.push(el("p", { class: "muted small", text: "O Google mostra cerca de 60 caracteres do título." }));
    if (tipo === "google") corpo.push(el("p", { class: "muted small", text: "O Google mostra cerca de 155 caracteres da descrição." }));
    if (troca(k)) corpo.push(btn("Voltar ao texto original", () => mudar(() => { st.atual.textos = st.atual.textos.filter((x) => x.k !== k); }).then(() => dlg.close()).catch((e) => setMsg($("sgDlgMsg"), e.message, true))));
    janela("Editar texto", corpo, async () => {
      const v = idi.ler().t, t = { k };
      if (!v.pt) throw new Error("O texto em português não pode ficar vazio.");
      const ptMudou = v.pt !== dados.t.pt;
      if (ptMudou && v.en === dados.t.en && v.es === dados.t.es && !dlg.dataset.avisado) { dlg.dataset.avisado = "1"; throw new Error("O inglês e o espanhol continuam com o texto antigo. Clique em Traduzir do português, ou salve de novo para manter assim."); }
      delete dlg.dataset.avisado;
      LINGUAS.forEach(([l]) => { t[l] = v[l] && v[l] !== original(k, l).replace(/\s+/g, " ").trim() ? v[l] : ""; });
      await mudar(() => { st.atual.textos = st.atual.textos.filter((x) => x.k !== k); if (t.pt || t.en || t.es) st.atual.textos.push(t); });
    });
    delete dlg.dataset.avisado;
  }

  return { entrar, sair };
}
