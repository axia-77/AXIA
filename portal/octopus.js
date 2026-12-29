// OCTOPUS: gestão da Axia Suporte PME (28/12/2026). Etapa O1: clientes, contatos, aniversários e catálogo.
//
// Só a conta dona da Axia abre (DONO). Quem garante são as regras do Firestore (octopus/axia/**), não a tela.
// Este arquivo é público: nenhum dado de cliente, valor ou chave entra aqui.
//
//   octopus/axia/clientes/{id} -> { tipo: "PJ" | "PF", nome, fantasia, documento (só letras e números), im, ie, email, telefone, site,
//                                   endereco: { cep, logradouro, numero, complemento, bairro, cidade, uf, ibge },
//                                   situacao: "Ativo" | "Prospecto" | "Inativo", clienteDesde (AAAA-MM-DD), observacoes,
//                                   contatos: [{ id, nome, cargo, email, telefone, aniversario: "MM-DD", financeiro, principal }],
//                                   criadoEm, atualizadoEm, atualizadoPor }
//   octopus/axia/catalogo/{id} -> { tipo: "servico" | "material", nome, descricao, categoria, cobranca: "hora" | "projeto" | "mensal" | "unidade",
//                                   unidade, preco, custo, codigoServico, ativo, criadoEm, atualizadoEm, atualizadoPor }
// Do aniversário guardamos só dia e mês. O orçamento (O2) vai copiar os dados do cliente e dos itens, como os termos do APIS.

export const DONO = "contato@axiasuporte.com.br";
export const SITUACOES_CLIENTE = ["Ativo", "Prospecto", "Inativo"];
export const COBRANCAS = { hora: "por hora", projeto: "por projeto", mensal: "por mês", unidade: "por unidade" };
const CLASSE_SIT = { Ativo: "b-ok", Prospecto: "b-lento", Inativo: "b-sem-dados" };

const semAcento = (t) => String(t === undefined || t === null ? "" : t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const limparDoc = (t) => String(t || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** CPF ou CNPJ válido? O CNPJ aceita letras nas 12 primeiras posições (formato novo, desde julho de 2026). */
export function documentoValido(doc, tipo) {
  const d = limparDoc(doc);
  if (tipo === "PF") {
    if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
    const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); return ((s * 10) % 11) % 10; };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
  }
  if (!/^[A-Z0-9]{12}\d{2}$/.test(d) || /^(.)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0, p = 2; for (let i = n - 1; i >= 0; i--) { s += (d.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
export function formatarDoc(doc) {
  const d = limparDoc(doc);
  if (d.length === 11) return d.replace(/(.{3})(.{3})(.{3})(.{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/, "$1.$2.$3/$4-$5");
  return d;
}
const digitos = (t) => String(t || "").replace(/\D+/g, "");
export function formatarTel(t) {
  let d = digitos(t);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return String(t || "").trim();
}
/** "5/3" ou "05/03" -> "03-05"; vazio -> ""; inválido -> null. */
export function lerAniversario(t) {
  const s = String(t || "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/);
  if (!m) return null;
  const d = Number(m[1]), mes = Number(m[2]);
  if (mes < 1 || mes > 12 || d < 1 || d > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1]) return null;
  return String(mes).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}
export const mostrarAniversario = (a) => (a ? a.slice(3) + "/" + a.slice(0, 2) : "");
/** Dias até o próximo aniversário (0 = hoje). 29/02 conta como 28/02 em ano comum. */
export function diasParaAniversario(a, hoje) {
  if (!a) return null;
  const h = hoje || new Date(), base = Date.UTC(h.getFullYear(), h.getMonth(), h.getDate());
  const em = (ano) => { const m = Number(a.slice(0, 2)), bis = new Date(Date.UTC(ano, 1, 29)).getUTCMonth() === 1; return Date.UTC(ano, m - 1, a === "02-29" && !bis ? 28 : Number(a.slice(3))); };
  let q = em(h.getFullYear());
  if (q < base) q = em(h.getFullYear() + 1);
  return Math.round((q - base) / 86400000);
}
/** "1.234,56", "1234,56" ou "1234.56" -> 1234.56; vazio -> 0; inválido -> null. */
export function lerValor(t) {
  let s = String(t === undefined || t === null ? "" : t).replace(/[R$\s]/g, "");
  if (!s) return 0;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100) / 100;
}
const emailOk = (e) => !e || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const siteSeguro = (u) => { const s = String(u || "").trim(); if (!s) return ""; try { const x = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch (e) { return ""; } };

export function criarOctopus(ctx) {
  const { db, fs, estado, el, $, setMsg, baixarCsv } = ctx;
  const { doc, setDoc, deleteDoc, collection, onSnapshot, serverTimestamp } = fs;
  const st = { iniciado: false, aba: "clientes", clientes: [], catalogo: [], carregou: {}, unsubs: [], busca: "", situacao: "", tipoCat: "", edCli: null, edCat: null, contatos: [], ibge: "", ibgeCidade: "" };
  const col = (n) => collection(db, "octopus", "axia", n);
  const moeda = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const valorCampo = (v) => (v ? Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "");
  const novoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const nomeCli = (c) => c.fantasia || c.nome || "";
  const whats = (t, texto) => { const d = digitos(t); return d.length < 10 ? "" : "https://wa.me/" + (d.length <= 11 ? "55" + d : d) + (texto ? "?text=" + encodeURIComponent(texto) : ""); };
  const link = (href, text) => el("a", { href, text, class: "lnk-btn", target: "_blank", rel: "noopener" });
  const kpi = (r, v, s) => el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: v }), s ? el("span", { class: "kpi-sub", text: s }) : null]);
  const botao = (text, classe, fn) => { const b = el("button", { type: "button", class: classe, text }); b.addEventListener("click", (e) => { e.stopPropagation(); fn(e); }); return b; };

  /* ---------- entrada ---------- */
  async function entrar() {
    if (!st.iniciado) { st.iniciado = true; ligarEventos(); escutar(); }
    render();
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    Object.assign(st, { unsubs: [], iniciado: false, clientes: [], catalogo: [], carregou: {}, busca: "", situacao: "", tipoCat: "" });
    const b = $("ocConteudo"); if (b) b.textContent = "";
  }
  function escutar() {
    const ouvir = (nome) => st.unsubs.push(onSnapshot(col(nome), (s) => {
      st[nome] = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(nome === "clientes" ? nomeCli(a) : a.nome).localeCompare(String(nome === "clientes" ? nomeCli(b) : b.nome), "pt-BR"));
      st.carregou[nome] = true;
      render();
    }, (err) => setMsg($("ocMsg"), "Não foi possível carregar: " + (err.code || err.message), true)));
    ouvir("clientes"); ouvir("catalogo");
  }
  const aniversarios = () => st.clientes.filter((c) => c.situacao !== "Inativo").flatMap((c) => (c.contatos || []).filter((k) => k.aniversario).map((k) => ({ c, k, dias: diasParaAniversario(k.aniversario) }))).sort((a, b) => a.dias - b.dias || String(a.k.nome).localeCompare(String(b.k.nome)));

  /* ---------- telas ---------- */
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#ocAbas .cfg-tab").forEach((b) => { b.classList.toggle("on", b.dataset.aba === st.aba); b.setAttribute("aria-selected", b.dataset.aba === st.aba ? "true" : "false"); });
    const hoje = aniversarios().filter((a) => a.dias === 0).length, cnt = $("ocCntAniv");
    cnt.hidden = !hoje; cnt.textContent = String(hoje);
    const box = $("ocConteudo"), foco = document.activeElement && document.activeElement.id === "ocBusca" ? document.activeElement.selectionStart : null;
    box.textContent = "";
    if (st.aba === "clientes") renderClientes(box); else if (st.aba === "aniversarios") renderAniversarios(box); else renderCatalogo(box);
    if (foco !== null && $("ocBusca")) { $("ocBusca").focus(); $("ocBusca").setSelectionRange(foco, foco); }
  }
  function campoBusca(rotulo) {
    const i = el("input", { type: "search", id: "ocBusca", placeholder: rotulo, "aria-label": rotulo, value: st.busca });
    let t = null;
    i.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.busca = i.value; render(); }, 220); });
    return i;
  }
  function seletor(rotulo, opcoes, valor, mudar) {
    const s = el("select", { "aria-label": rotulo });
    opcoes.forEach(([v, t]) => s.appendChild(el("option", { value: v, text: t })));
    s.value = valor;
    s.addEventListener("change", () => { mudar(s.value); render(); });
    return s;
  }
  const vazio = (titulo, texto) => el("div", { class: "p-card" }, [el("h2", { text: titulo }), el("p", { class: "muted", text: texto })]);
  function tabela(colunas, corpo, classe) {
    return el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table " + (classe || "") }, [el("thead", {}, [el("tr", {}, colunas.map((c) => el("th", { text: c })))]), corpo])]);
  }

  function renderClientes(box) {
    const n = (s) => st.clientes.filter((c) => (c.situacao || "Ativo") === s).length, prox = aniversarios().filter((a) => a.dias <= 30).length;
    box.appendChild(el("div", { class: "kpis" }, [kpi("CLIENTES ATIVOS", String(n("Ativo"))), kpi("PROSPECTOS", String(n("Prospecto")), "ainda não fecharam"), kpi("ANIVERSÁRIOS", String(prox), "nos próximos 30 dias")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Novo cliente", "pill-btn btn-primary sq-btn", () => abrirCliente(null)), botao("Exportar CSV", "pill-btn btn-ghost", exportarClientes)]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar por nome, documento, cidade ou contato..."),
      seletor("Situação", [["", "Todas as situações"]].concat(SITUACOES_CLIENTE.map((s) => [s, s])), st.situacao, (v) => { st.situacao = v; })]));
    if (!st.carregou.clientes) { box.appendChild(el("p", { class: "muted", text: "Carregando..." })); return; }
    if (!st.clientes.length) { box.appendChild(vazio("Nenhum cliente cadastrado", "Use + Novo cliente. Pelo CNPJ, a razão social e o endereço são preenchidos sozinhos.")); return; }
    const lista = clientesFiltrados();
    if (!lista.length) { box.appendChild(vazio("Nada encontrado", "Mude a busca ou a situação.")); return; }
    const tb = el("tbody");
    lista.forEach((c) => {
      const p = (c.contatos || []).find((k) => k.principal) || (c.contatos || [])[0], e = c.endereco || {};
      const wa = whats((p && p.telefone) || c.telefone);
      const tr = el("tr", { class: "iv-linha" + (c.situacao === "Inativo" ? " off" : "") }, [
        el("td", {}, [el("b", { text: nomeCli(c) }), el("span", { class: "muted small td-sub", text: [c.fantasia && c.nome !== c.fantasia ? c.nome : "", formatarDoc(c.documento)].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("span", { text: p ? p.nome : "—" }), el("span", { class: "muted small td-sub", text: p ? [p.cargo, formatarTel(p.telefone)].filter(Boolean).join(" · ") : formatarTel(c.telefone) })]),
        el("td", { text: [e.cidade, e.uf].filter(Boolean).join("/") || "—" }),
        el("td", {}, [el("span", { class: "badge " + (CLASSE_SIT[c.situacao] || "b-ok"), text: c.situacao || "Ativo" })]),
        el("td", { class: "oc-acoes" }, [botao("Editar", "lnk-btn", () => abrirCliente(c.id)), wa ? link(wa, "WhatsApp") : null])
      ]);
      tr.querySelectorAll("a").forEach((a) => a.addEventListener("click", (ev) => ev.stopPropagation()));
      tr.addEventListener("click", () => abrirCliente(c.id));
      tb.appendChild(tr);
    });
    box.appendChild(tabela(["Cliente", "Contato", "Cidade", "Situação", "Ações"], tb, "oc-tabela"));
  }
  function clientesFiltrados() {
    const b = semAcento(st.busca), d = limparDoc(st.busca);
    return st.clientes.filter((c) => (!st.situacao || (c.situacao || "Ativo") === st.situacao)
      && (!b || semAcento([c.nome, c.fantasia, c.email, (c.endereco || {}).cidade].concat((c.contatos || []).flatMap((k) => [k.nome, k.email, k.cargo])).join(" ")).includes(b) || (d.length > 2 && /\d/.test(d) && String(c.documento || "").includes(d))));
  }
  function exportarClientes() {
    const l = [["Cliente", "Nome fantasia", "CNPJ/CPF", "Situação", "E-mail", "Telefone", "Cidade", "UF", "Contato", "Cargo", "E-mail do contato", "Telefone do contato", "Aniversário"]];
    clientesFiltrados().forEach((c) => ((c.contatos || []).length ? c.contatos : [{}]).forEach((k) => l.push([c.nome, c.fantasia || "", formatarDoc(c.documento), c.situacao || "Ativo", c.email || "", formatarTel(c.telefone), (c.endereco || {}).cidade || "", (c.endereco || {}).uf || "", k.nome || "", k.cargo || "", k.email || "", formatarTel(k.telefone), mostrarAniversario(k.aniversario)])));
    baixarCsv("octopus-clientes-" + new Date().toISOString().slice(0, 10) + ".csv", l);
  }

  function renderAniversarios(box) {
    const l = aniversarios();
    if (!l.length) { box.appendChild(vazio("Nenhum aniversário cadastrado", "Preencha o dia e o mês no contato do cliente. Os próximos aparecem aqui, em ordem.")); return; }
    const tb = el("tbody");
    l.forEach(({ c, k, dias }) => {
      const texto = "Olá, " + String(k.nome || "").split(" ")[0] + "! A equipe da Axia Suporte PME deseja um feliz aniversário, com muita saúde e sucesso.";
      const wa = whats(k.telefone, texto);
      tb.appendChild(el("tr", {}, [
        el("td", {}, [el("b", { text: mostrarAniversario(k.aniversario) })]),
        el("td", {}, [el("b", { text: k.nome }), el("span", { class: "muted small td-sub", text: [k.cargo, nomeCli(c)].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("span", { class: "badge " + (dias === 0 ? "b-ok" : dias <= 7 ? "b-lento" : "b-sem-dados"), text: dias === 0 ? "Hoje" : dias === 1 ? "Amanhã" : "Em " + dias + " dias" })]),
        el("td", { class: "oc-acoes" }, [wa ? link(wa, "Parabéns por WhatsApp") : null, k.email ? link("mailto:" + k.email + "?subject=" + encodeURIComponent("Feliz aniversário!") + "&body=" + encodeURIComponent(texto), "E-mail") : null])
      ]));
    });
    box.appendChild(el("p", { class: "muted small", text: "A mensagem abre pronta para você revisar e enviar. Nada sai sozinho." }));
    box.appendChild(tabela(["Data", "Contato", "Quando", "Mensagem"], tb));
  }

  function renderCatalogo(box) {
    const ativos = st.catalogo.filter((i) => i.ativo !== false);
    box.appendChild(el("div", { class: "kpis" }, [kpi("SERVIÇOS", String(ativos.filter((i) => i.tipo === "servico").length), "ativos"), kpi("MATERIAIS", String(ativos.filter((i) => i.tipo === "material").length), "ativos")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Novo serviço", "pill-btn btn-primary sq-btn", () => abrirItem(null, "servico")), botao("+ Novo material", "pill-btn btn-ghost", () => abrirItem(null, "material"))]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar serviço ou material..."),
      seletor("Tipo", [["", "Serviços e materiais"], ["servico", "Só serviços"], ["material", "Só materiais"]], st.tipoCat, (v) => { st.tipoCat = v; })]));
    if (!st.carregou.catalogo) { box.appendChild(el("p", { class: "muted", text: "Carregando..." })); return; }
    if (!st.catalogo.length) { box.appendChild(vazio("Catálogo vazio", "Cadastre os serviços (por hora, projeto ou mês) e os materiais. Eles entram com um clique no orçamento.")); return; }
    const b = semAcento(st.busca);
    const lista = st.catalogo.filter((i) => (!st.tipoCat || i.tipo === st.tipoCat) && (!b || semAcento([i.nome, i.descricao, i.categoria].join(" ")).includes(b)));
    if (!lista.length) { box.appendChild(vazio("Nada encontrado", "Mude a busca ou o tipo.")); return; }
    const tb = el("tbody");
    lista.forEach((i) => {
      const tr = el("tr", { class: "iv-linha" + (i.ativo === false ? " off" : "") }, [
        el("td", {}, [el("b", { text: i.nome }), el("span", { class: "muted small td-sub", text: [i.categoria, i.ativo === false ? "inativo" : ""].filter(Boolean).join(" · ") })]),
        el("td", { text: i.tipo === "material" ? "Material" : "Serviço" }),
        el("td", { class: "num" }, [el("b", { text: moeda(i.preco) }), el("span", { class: "muted small td-sub", text: i.tipo === "material" ? "por " + (i.unidade || "un") : COBRANCAS[i.cobranca] || "" })]),
        el("td", { class: "num" }, [el("span", { text: i.custo ? moeda(i.custo) : "—" }), i.custo && i.preco ? el("span", { class: "muted small td-sub", text: "margem " + Math.round(((i.preco - i.custo) / i.preco) * 100) + "%" }) : null]),
        el("td", { class: "oc-acoes" }, [botao("Editar", "lnk-btn", () => abrirItem(i.id))])
      ]);
      tr.addEventListener("click", () => abrirItem(i.id));
      tb.appendChild(tr);
    });
    box.appendChild(tabela(["Nome", "Tipo", "Preço", "Custo", "Ações"], tb, "oc-tabela"));
  }

  /* ---------- cliente ---------- */
  const CAMPOS = ["nome", "fantasia", "documento", "im", "ie", "email", "telefone", "site", "clienteDesde", "observacoes"];
  const CAMPOS_END = ["cep", "logradouro", "numero", "complemento", "bairro", "cidade", "uf"];
  function abrirCliente(id) {
    const c = id ? st.clientes.find((x) => x.id === id) : null;
    st.edCli = c;
    $("ocCliTitulo").textContent = c ? "Editar cliente" : "Novo cliente";
    $("oc_tipo").value = (c && c.tipo) || "PJ";
    $("oc_situacao").value = (c && c.situacao) || "Ativo";
    CAMPOS.forEach((k) => { $("oc_" + k).value = (c && c[k]) || ""; });
    $("oc_documento").value = formatarDoc(c && c.documento);
    $("oc_telefone").value = formatarTel(c && c.telefone);
    const e = (c && c.endereco) || {};
    CAMPOS_END.forEach((k) => { $("oc_" + k).value = e[k] || ""; });
    st.ibge = e.ibge || ""; st.ibgeCidade = e.cidade || "";
    st.contatos = ((c && c.contatos) || []).map((k) => Object.assign({}, k, { aniversario: mostrarAniversario(k.aniversario), telefone: formatarTel(k.telefone) }));
    if (!c) st.contatos.push({ id: novoId("k"), principal: true });
    ajustarTipo(); renderContatos(); prepararExcluir($("btnOcCliExcluir"), !!c);
    setMsg($("ocCliMsg"), "");
    $("dlgOcCliente").showModal();
  }
  function ajustarTipo() {
    const pj = $("oc_tipo").value === "PJ";
    $("ocRotNome").textContent = pj ? "Razão social *" : "Nome completo *";
    $("ocRotDoc").textContent = pj ? "CNPJ" : "CPF";
    document.querySelectorAll("#dlgOcCliente [data-pj]").forEach((n) => { n.hidden = !pj; });
  }
  function renderContatos() {
    const box = $("ocContatos");
    box.textContent = "";
    st.contatos.forEach((k, i) => {
      const campo = (chave, rotulo, attrs) => {
        const inp = el("input", Object.assign({ type: "text", maxlength: "120", autocomplete: "off", value: k[chave] || "" }, attrs || {}));
        inp.addEventListener("input", () => { k[chave] = inp.value; });
        return el("label", { class: "f-field" }, [el("span", { text: rotulo }), inp]);
      };
      const marca = (chave, rotulo, tipo) => {
        const inp = el("input", { type: tipo, name: tipo === "radio" ? "ocPrincipal" : null });
        inp.checked = !!k[chave];
        inp.addEventListener("change", () => { if (tipo === "radio") st.contatos.forEach((x) => { x.principal = x === k; }); else k[chave] = inp.checked; });
        return el("label", { class: "f-check" }, [inp, " " + rotulo]);
      };
      const tirar = botao("Remover", "lnk-btn danger", () => { st.contatos.splice(i, 1); if (k.principal && st.contatos[0]) st.contatos[0].principal = true; renderContatos(); });
      box.appendChild(el("div", { class: "oc-contato", role: "group", "aria-label": "Contato " + (i + 1) }, [
        el("div", { class: "f-grid" }, [campo("nome", "Nome"), campo("cargo", "Cargo"), campo("email", "E-mail", { type: "email" }), campo("telefone", "WhatsApp / telefone", { type: "tel" }), campo("aniversario", "Aniversário (dia/mês)", { placeholder: "05/03", maxlength: "5", inputmode: "numeric" })]),
        el("div", { class: "oc-contato-pe" }, [marca("principal", "Contato principal", "radio"), marca("financeiro", "Recebe cobranças", "checkbox"), tirar])
      ]));
    });
    if (!st.contatos.length) box.appendChild(el("p", { class: "muted small", text: "Nenhum contato." }));
  }
  /** Dados públicos do CNPJ (BrasilAPI). Só preenche campo vazio; o número do CNPJ é o único dado enviado. */
  async function buscarCnpj() {
    const d = limparDoc($("oc_documento").value), msg = $("ocCliMsg"), btn = $("btnOcCnpj");
    if (!documentoValido(d, "PJ")) return setMsg(msg, "Confira o CNPJ.", true);
    btn.disabled = true; setMsg(msg, "Buscando os dados do CNPJ...");
    try {
      const r = await fetch("https://brasilapi.com.br/api/cnpj/v1/" + d, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok) throw new Error(r.status === 404 ? "CNPJ não encontrado" : "consulta indisponível agora");
      const j = await r.json();
      if (limparDoc($("oc_documento").value) !== d || !$("dlgOcCliente").open) return;
      const por = (k, v) => { const i = $("oc_" + k); if (!i.value.trim() && v) i.value = String(v).trim(); };
      por("nome", j.razao_social); por("fantasia", j.nome_fantasia); por("telefone", formatarTel(j.ddd_telefone_1)); por("email", String(j.email || "").toLowerCase());
      if (!$("oc_logradouro").value.trim() && !$("oc_cidade").value.trim()) {
        por("cep", String(j.cep || "").replace(/^(\d{5})(\d{3})$/, "$1-$2")); por("logradouro", [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(" ")); por("numero", j.numero);
        por("complemento", j.complemento); por("bairro", j.bairro); por("cidade", j.municipio); por("uf", j.uf);
        st.ibge = String(j.codigo_municipio_ibge || ""); st.ibgeCidade = $("oc_cidade").value.trim();
      }
      const sit = j.descricao_situacao_cadastral || "";
      setMsg(msg, "Dados preenchidos. Confira antes de salvar." + (sit && sit !== "ATIVA" ? " Atenção: situação na Receita é " + sit + "." : ""), !!(sit && sit !== "ATIVA"));
    } catch (err) { setMsg(msg, "Não foi possível buscar o CNPJ (" + (err.message || "sem conexão") + "). Preencha à mão.", true); }
    finally { btn.disabled = false; }
  }
  async function salvarCliente(ev) {
    ev.preventDefault();
    const msg = $("ocCliMsg"), btn = $("btnOcCliSalvar"), v = (k) => $("oc_" + k).value.trim();
    const d = { tipo: $("oc_tipo").value, situacao: $("oc_situacao").value };
    CAMPOS.forEach((k) => { d[k] = v(k); });
    if (!d.nome) return setMsg(msg, d.tipo === "PJ" ? "Informe a razão social." : "Informe o nome.", true);
    d.documento = limparDoc(d.documento);
    if (d.documento && !documentoValido(d.documento, d.tipo)) return setMsg(msg, (d.tipo === "PJ" ? "CNPJ" : "CPF") + " inválido.", true);
    const igual = d.documento && st.clientes.find((c) => c.documento === d.documento && (!st.edCli || c.id !== st.edCli.id));
    if (igual) return setMsg(msg, "Esse documento já está no cadastro de " + nomeCli(igual) + ".", true);
    d.email = d.email.toLowerCase(); d.telefone = digitos(d.telefone);
    if (!emailOk(d.email)) return setMsg(msg, "E-mail do cliente inválido.", true);
    if (d.site && !siteSeguro(d.site)) return setMsg(msg, "Endereço do site inválido.", true);
    if (d.tipo === "PF") { d.fantasia = ""; d.im = ""; d.ie = ""; }
    d.endereco = {};
    CAMPOS_END.forEach((k) => { d.endereco[k] = v(k); });
    d.endereco.uf = d.endereco.uf.toUpperCase();
    d.endereco.ibge = d.endereco.cidade === st.ibgeCidade ? st.ibge : ""; // o código do município só vale para a cidade em que veio
    d.contatos = [];
    for (const k of st.contatos) {
      const c = { id: k.id || novoId("k"), nome: String(k.nome || "").trim(), cargo: String(k.cargo || "").trim(), email: String(k.email || "").trim().toLowerCase(), telefone: digitos(k.telefone), aniversario: lerAniversario(k.aniversario), financeiro: !!k.financeiro, principal: !!k.principal };
      if (!c.nome && !c.email && !c.telefone && !c.cargo && !k.aniversario) continue;
      if (!c.nome) return setMsg(msg, "Há um contato sem nome.", true);
      if (!emailOk(c.email)) return setMsg(msg, "E-mail de " + c.nome + " inválido.", true);
      if (c.aniversario === null) return setMsg(msg, "Aniversário de " + c.nome + " inválido. Use dia/mês, como 05/03.", true);
      d.contatos.push(c);
    }
    if (d.contatos.length && !d.contatos.some((k) => k.principal)) d.contatos[0].principal = true;
    btn.disabled = true;
    try {
      await setDoc(doc(col("clientes"), st.edCli ? st.edCli.id : novoId("c")), Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, st.edCli ? {} : { criadoEm: serverTimestamp() }), { merge: true });
      $("dlgOcCliente").close();
      setMsg($("ocMsg"), nomeCli(d) + " salvo.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- serviço e material ---------- */
  function abrirItem(id, tipo) {
    const i = id ? st.catalogo.find((x) => x.id === id) : null;
    st.edCat = i;
    const t = i ? i.tipo : tipo;
    $("oi_tipo").value = t;
    $("ocItTitulo").textContent = (i ? "Editar " : "Novo ") + (t === "material" ? "material" : "serviço");
    ["nome", "descricao", "categoria", "codigoServico"].forEach((k) => { $("oi_" + k).value = (i && i[k]) || ""; });
    $("oi_cobranca").value = (i && i.cobranca) || (t === "material" ? "unidade" : "hora");
    $("oi_unidade").value = (i && i.unidade) || "un";
    $("oi_preco").value = valorCampo(i && i.preco); $("oi_custo").value = valorCampo(i && i.custo);
    $("oi_ativo").checked = !i || i.ativo !== false;
    const dl = $("oidlCategorias"); dl.textContent = "";
    [...new Set(st.catalogo.map((x) => x.categoria).filter(Boolean))].sort().forEach((c) => dl.appendChild(el("option", { value: c })));
    document.querySelectorAll("#dlgOcItem [data-so]").forEach((n) => { n.hidden = n.dataset.so !== t; });
    prepararExcluir($("btnOcItExcluir"), !!i);
    setMsg($("ocItMsg"), "");
    $("dlgOcItem").showModal();
  }
  async function salvarItem(ev) {
    ev.preventDefault();
    const msg = $("ocItMsg"), btn = $("btnOcItSalvar"), v = (k) => $("oi_" + k).value.trim(), tipo = $("oi_tipo").value;
    const d = { tipo, nome: v("nome"), descricao: v("descricao"), categoria: v("categoria"), cobranca: tipo === "material" ? "unidade" : v("cobranca"), unidade: tipo === "material" ? v("unidade") || "un" : "",
      codigoServico: tipo === "servico" ? v("codigoServico") : "", preco: lerValor(v("preco")), custo: lerValor(v("custo")), ativo: $("oi_ativo").checked };
    if (!d.nome) return setMsg(msg, "Informe o nome.", true);
    if (d.preco === null || d.custo === null) return setMsg(msg, "Valor inválido. Use, por exemplo, 1.250,00.", true);
    if (!d.preco) return setMsg(msg, "Informe o preço.", true);
    if (st.catalogo.some((x) => x.tipo === tipo && semAcento(x.nome) === semAcento(d.nome) && x.cobranca === d.cobranca && (!st.edCat || x.id !== st.edCat.id))) return setMsg(msg, "Já existe um item com esse nome e forma de cobrança.", true);
    btn.disabled = true;
    try {
      await setDoc(doc(col("catalogo"), st.edCat ? st.edCat.id : novoId("i")), Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, st.edCat ? {} : { criadoEm: serverTimestamp() }), { merge: true });
      $("dlgOcItem").close();
      setMsg($("ocMsg"), d.nome + " salvo." + (d.custo > d.preco ? " Atenção: o custo está maior que o preço." : ""), d.custo > d.preco);
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- excluir (dois cliques) ---------- */
  function prepararExcluir(btn, mostrar) { btn.hidden = !mostrar; btn.dataset.ok = ""; btn.textContent = "Excluir"; }
  async function excluir(btn, colecao, reg, dlg, msg) {
    if (!reg) return;
    if (btn.dataset.ok !== reg.id) { btn.dataset.ok = reg.id; btn.textContent = "Confirmar exclusão"; return setMsg(msg, "Não dá para desfazer. Para guardar o histórico, prefira deixar inativo.", true); }
    btn.disabled = true;
    try { await deleteDoc(doc(col(colecao), reg.id)); dlg.close(); setMsg($("ocMsg"), "Cadastro excluído."); }
    catch (err) { setMsg(msg, "Não foi possível excluir: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    document.querySelectorAll("#ocAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; st.busca = ""; setMsg($("ocMsg"), ""); render(); }));
    $("oc_tipo").addEventListener("change", ajustarTipo);
    $("btnOcCnpj").addEventListener("click", buscarCnpj);
    $("btnOcContato").addEventListener("click", () => { st.contatos.push({ id: novoId("k"), principal: !st.contatos.length }); renderContatos(); const g = $("ocContatos").lastElementChild; if (g) g.querySelector("input").focus(); });
    $("formOcCliente").addEventListener("submit", salvarCliente);
    $("formOcItem").addEventListener("submit", salvarItem);
    $("btnOcCliExcluir").addEventListener("click", () => excluir($("btnOcCliExcluir"), "clientes", st.edCli, $("dlgOcCliente"), $("ocCliMsg")));
    $("btnOcItExcluir").addEventListener("click", () => excluir($("btnOcItExcluir"), "catalogo", st.edCat, $("dlgOcItem"), $("ocItMsg")));
    ["dlgOcCliente", "dlgOcItem"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }
  return { entrar, sair };
}
