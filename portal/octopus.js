// OCTOPUS: gestão da Axia Suporte PME (28/12/2026). Cadastros e avisos; orçamentos, contratos e financeiro ficam em arquivos próprios.
//
// Só a conta dona da Axia abre (DONO). Quem garante são as regras do Firestore (octopus/axia/**), não a tela.
// Este arquivo é público: nenhum dado de cliente, valor ou chave entra aqui.
//
//   octopus/axia/entidades/{id} -> cadastro único de empresas e pessoas, que podem ser cliente, fornecedor ou os dois:
//       { tipo: "PJ" | "PF", cliente, fornecedor, nome, fantasia, documento (só letras e números), im, ie, email, telefone, site,
//         endereco: { cep, logradouro, numero, complemento, bairro, cidade, uf, ibge }, situacao: "Ativo" | "Prospecto" | "Inativo",
//         clienteDesde, fundacao (AAAA-MM-DD, só PJ), aniversario ("MM-DD"), naoEnviar, observacoes,
//         contatos: [{ id, nome, cargo, email, telefone, aniversario, financeiro, principal, naoEnviar }],
//         parabens: { [id do contato ou "empresa"]: ano em que a mensagem foi enviada }, criadoEm, atualizadoEm, atualizadoPor }
//   octopus/axia/servicos/{id}  -> { nome, descricao, categoria, cobranca: "hora" | "projeto" | "mensal" | "unidade", preco, custo, codigoServico, ativo, ... }
//   octopus/axia/produtos/{id}  -> { finalidade: "revenda" | "ativo", nome, descricao, categoria, marca, modelo, codigo, fornecedorId,
//         revenda: { unidade, preco, custo, ncm }, patrimonio: { quantidade, numSerie, dataCompra, valorCompra, garantiaAte, situacao, local }, ativo, ... }
// Dos contatos guardamos só dia e mês do aniversário. O orçamento (O2) vai copiar os dados do cliente e dos itens, como os termos do APIS.

import { criarOrcamentos } from "./octopus-orcamentos.js?v=20261229b";
import { criarCobranca } from "./octopus-cobranca.js?v=20261229b";
import { criarNotas } from "./octopus-notas.js?v=20261229b";
import { criarFinanceiro } from "./octopus-financeiro.js?v=20261229b";

export const DONO = "contato@axiasuporte.com.br";
export const SITUACOES_CLIENTE = ["Ativo", "Prospecto", "Inativo"];
export const COBRANCAS = { hora: "por hora", projeto: "por projeto", mensal: "por mês", unidade: "por unidade" };
export const FINALIDADES = { revenda: "Revenda", ativo: "Ativo da Axia" };
const DIAS_ALERTA = 7; // avisa dos próximos 7 dias e cobra o que passou nos últimos 7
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
/** Aniversário mais perto de hoje: { dias, ano }. Negativo = passou há pouco (até "atras" dias); senão, o próximo. 29/02 vira 28/02 em ano comum. */
export function ocorrencia(a, hoje, atras) {
  if (!a) return null;
  const h = hoje || new Date(), base = Date.UTC(h.getFullYear(), h.getMonth(), h.getDate()), limite = -(atras === undefined ? DIAS_ALERTA : atras);
  for (let ano = h.getFullYear() - 1; ano <= h.getFullYear() + 1; ano++) {
    const bis = new Date(Date.UTC(ano, 1, 29)).getUTCMonth() === 1;
    const dias = Math.round((Date.UTC(ano, Number(a.slice(0, 2)) - 1, a === "02-29" && !bis ? 28 : Number(a.slice(3))) - base) / 86400000);
    if (dias >= limite) return { dias, ano };
  }
  return null;
}
/** Aniversários de uma entidade (a empresa e os contatos) que podem receber mensagem. */
export function aniversariosDe(e) {
  const l = [];
  if (!e || e.situacao === "Inativo") return l;
  if (e.aniversario && !e.naoEnviar) l.push({ chave: "empresa", empresa: e.tipo !== "PF", nome: e.fantasia || e.nome, aniversario: e.aniversario, fundacao: e.fundacao || "", telefone: e.telefone, email: e.email });
  (e.contatos || []).forEach((k) => { if (k.aniversario && !k.naoEnviar) l.push({ chave: k.id, empresa: false, nome: k.nome, cargo: k.cargo, aniversario: k.aniversario, telefone: k.telefone, email: k.email }); });
  return l;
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
  const { doc, setDoc, updateDoc, deleteDoc, collection, onSnapshot, serverTimestamp } = fs;
  const COLECOES = ["entidades", "servicos", "produtos", "orcamentos", "config"]; // contratos e financeiro: octopus-financeiro.js
  const FIN = () => ({ contratos: [], recorrentes: [], abertos: [], pagos: [], anoPagos: "", mesFin: "", sitCtr: "", visaoFin: "contas", tipoFin: "", sitFin: "", sitNf: "" });
  const st = { ...FIN(), iniciado: false, aba: "orcamentos", entidades: [], servicos: [], produtos: [], orcamentos: [], config: [], sitOrc: "", carregou: {}, unsubs: {}, busca: "", papel: "", situacao: "", mes: "", finalidade: "",
    edEnt: null, edSer: null, edPro: null, contatos: [], ibge: "", ibgeCidade: "" };
  const col = (n) => collection(db, "octopus", "axia", n);
  const moeda = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const valorCampo = (v) => (v ? Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "");
  const novoId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const nomeEnt = (c) => (c && (c.fantasia || c.nome)) || "";
  const whats = (t, texto) => { const d = digitos(t); return d.length < 10 ? "" : "https://wa.me/" + (d.length <= 11 ? "55" + d : d) + (texto ? "?text=" + encodeURIComponent(texto) : ""); };
  const link = (href, text) => { const a = el("a", { href, text, class: "lnk-btn", target: "_blank", rel: "noopener" }); a.addEventListener("click", (e) => e.stopPropagation()); return a; };
  const kpi = (r, v, s) => el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: v }), s ? el("span", { class: "kpi-sub", text: s }) : null]);
  const botao = (text, classe, fn) => { const b = el("button", { type: "button", class: classe, text }); b.addEventListener("click", (e) => { e.stopPropagation(); fn(e); }); return b; };
  const carimbo = (novo) => Object.assign({ atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, novo ? { criadoEm: serverTimestamp() } : {});
  const falha = (o, err) => "Não foi possível " + o + ": " + (err.code || err.message);

  /* ---------- entrada ---------- */
  const parar = (nome) => { if (st.unsubs[nome]) st.unsubs[nome](); delete st.unsubs[nome]; st.carregou[nome] = false; };
  function ouvir(nome, consulta) {
    if (st.unsubs[nome]) return;
    const chave = nome === "entidades" ? nomeEnt : (x) => x.nome || "";
    st.unsubs[nome] = onSnapshot(consulta || col(nome), (s) => {
      st[nome] = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(chave(a)).localeCompare(String(chave(b)), "pt-BR"));
      st.carregou[nome] = true;
      contador(); render();
      if (st.iniciado) fin.gerar();
    }, (err) => { delete st.unsubs[nome]; if (st.iniciado) setMsg($("ocMsg"), falha("carregar", err), true); });
  }
  /** Chamado no login do dono: mantém o número de avisos no menu, mesmo sem abrir o Octopus. */
  function vigiar() { ouvir("entidades"); fin.escutarBase(); ouvir("config"); }
  async function entrar() {
    if (!st.iniciado) { st.iniciado = true; ligarEventos(); }
    COLECOES.forEach((n) => ouvir(n));
    fin.escutarTudo();
    render();
    fin.gerar();
  }
  function sair() {
    Object.values(st.unsubs).forEach((u) => u());
    Object.assign(st, FIN(), { unsubs: {}, iniciado: false, entidades: [], servicos: [], produtos: [], orcamentos: [], config: [], carregou: {}, busca: "", sitOrc: "", papel: "", situacao: "", mes: "", finalidade: "", edEnt: null, edSer: null, edPro: null, contatos: [] });
    ["ocConteudo", "ocAlerta"].forEach((i) => { if ($(i)) $(i).textContent = ""; });
    contador();
  }

  /* ---------- alerta de aniversários ---------- */
  function alertas() {
    return st.entidades.flatMap((e) => aniversariosDe(e).map((a) => Object.assign({ e }, a, ocorrencia(a.aniversario))))
      .filter((a) => a.dias <= DIAS_ALERTA && ((a.e.parabens || {})[a.chave] || 0) < a.ano).sort((x, y) => x.dias - y.dias || String(x.nome).localeCompare(String(y.nome)));
  }
  function contador() {
    const b = $("cntOctopus"); if (!b) return;
    const n = alertas().filter((a) => a.dias <= 0).length + fin.avisos().reduce((s, a) => s + a.n, 0);
    b.hidden = !n; b.textContent = String(n); b.title = n + " aviso(s) no Octopus";
  }
  function mensagem(a) {
    if (!a.empresa) return "Olá, " + String(a.nome || "").split(" ")[0] + "! A equipe da Axia Suporte PME deseja um feliz aniversário, com muita saúde e sucesso.";
    const anos = a.fundacao ? a.ano - Number(a.fundacao.slice(0, 4)) : 0;
    return "Parabéns, " + a.nome + ", " + (anos > 0 ? (anos === 1 ? "por 1 ano" : "pelos " + anos + " anos") + " de história!" : "por mais um ano de história!") + " É uma satisfação para a Axia Suporte PME fazer parte dessa caminhada.";
  }
  const quando = (d) => (d === 0 ? "Hoje" : d === 1 ? "Amanhã" : d > 1 ? "Em " + d + " dias" : d === -1 ? "Ontem" : "Há " + -d + " dias");
  function renderAlerta() {
    const box = $("ocAlerta"), l = alertas();
    box.textContent = "";
    const av = fin.avisos();
    if (av.length) box.appendChild(el("section", { class: "p-card oc-alerta", "aria-label": "Avisos do financeiro" }, [el("h2", { text: "Atenção" }), el("ul", { class: "oc-aniv" }, av.map((a) => el("li", {}, [etiqueta(a.etiqueta, a.classe), el("span", { class: "oc-aniv-n", text: a.texto }), el("span", { class: "oc-acoes" }, [botao(a.acao[0], "lnk-btn", a.acao[1])])])))]));
    if (!l.length) return;
    const ul = el("ul", { class: "oc-aniv" });
    l.forEach((a) => {
      const texto = mensagem(a), wa = whats(a.telefone, texto);
      const feito = botao("Já enviei", "lnk-btn", async () => {
        feito.disabled = true;
        try { await updateDoc(doc(col("entidades"), a.e.id), Object.assign({ ["parabens." + a.chave]: a.ano }, carimbo())); }
        catch (err) { setMsg($("ocMsg"), falha("marcar", err), true); feito.disabled = false; }
      });
      ul.appendChild(el("li", {}, [
        el("span", { class: "badge " + (a.dias === 0 ? "b-ok" : a.dias < 0 ? "b-fora" : "b-lento"), text: quando(a.dias) }),
        el("span", { class: "oc-aniv-n" }, [el("b", { text: a.nome }), el("span", { class: "muted small", text: " " + mostrarAniversario(a.aniversario) + " · " + (a.empresa ? "aniversário da empresa" : a.chave === "empresa" ? "aniversário" : [a.cargo, nomeEnt(a.e)].filter(Boolean).join(" · ")) })]),
        el("span", { class: "oc-acoes" }, [wa ? link(wa, "WhatsApp") : null, a.email ? link("mailto:" + encodeURIComponent(a.email) + "?subject=" + encodeURIComponent("Parabéns!") + "&body=" + encodeURIComponent(texto), "E-mail") : null, feito])
      ]));
    });
    box.appendChild(el("section", { class: "p-card oc-alerta", "aria-label": "Aniversários" }, [el("h2", { text: "Aniversários" }), ul, el("p", { class: "muted small", text: "A mensagem abre pronta para você revisar e enviar. O aviso some quando você marca \"Já enviei\"." })]));
  }

  const cob = criarCobranca({ db, fs, el, $, setMsg, st, col, moeda, nomeEnt, whats, botao, carimbo, falha, documentoValido, formatarDoc, formatarTel,
    etiqueta: (...a) => etiqueta(...a), dupla: (...a) => dupla(...a), vazio: (...a) => vazio(...a), render: () => render() });
  const notas = criarNotas({ db, fs, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, kpi, botao, link, carimbo, falha, baixarCsv, formatarDoc, formatarTel,
    dupla: (...a) => dupla(...a), etiqueta: (...a) => etiqueta(...a), vazio: (...a) => vazio(...a), seletor: (...a) => seletor(...a), render: () => render() });
  const fin = criarFinanceiro({ cob, notas, db, fs, estado, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, whats, link, kpi, botao, carimbo, falha, semAcento, baixarCsv, ouvir, parar,
    etiqueta: (...a) => etiqueta(...a), campoBusca: (...a) => campoBusca(...a), seletor: (...a) => seletor(...a), lista: (...a) => lista(...a), dupla: (...a) => dupla(...a), vazio: (...a) => vazio(...a), prepararExcluir: (...a) => prepararExcluir(...a), render: () => render() });
  const orc = criarOrcamentos({ fin, db, fs, estado, el, $, setMsg, st, col, moeda, lerValor, valorCampo, novoId, nomeEnt, whats, link, kpi, botao, carimbo, falha, semAcento, formatarDoc, formatarTel, limparDoc, documentoValido,
    etiqueta: (...a) => etiqueta(...a), campoBusca: (...a) => campoBusca(...a), seletor: (...a) => seletor(...a), lista: (...a) => lista(...a), dupla: (...a) => dupla(...a), render: () => render() });

  /* ---------- telas ---------- */
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#ocAbas .cfg-tab").forEach((b) => { b.classList.toggle("on", b.dataset.aba === st.aba); b.setAttribute("aria-selected", b.dataset.aba === st.aba ? "true" : "false"); });
    renderAlerta();
    if (st.aba === "config" && $("ocConteudo").querySelector("form") && $("ocConteudo").contains(document.activeElement)) return; // não apaga o que está sendo digitado
    const box = $("ocConteudo"), foco = document.activeElement && document.activeElement.id === "ocBusca" ? document.activeElement.selectionStart : null;
    box.textContent = "";
    ({ orcamentos: orc.renderLista, config: (b) => { orc.renderConfig(b); cob.renderConfig(b); notas.renderConfig(b); }, entidades: renderEntidades, servicos: renderServicos, produtos: renderProdutos, contratos: fin.renderContratos, financeiro: fin.renderFinanceiro })[st.aba](box);
    if (foco !== null && $("ocBusca")) { $("ocBusca").focus(); $("ocBusca").setSelectionRange(foco, foco); }
  }
  function campoBusca(rotulo) {
    const i = el("input", { type: "search", id: "ocBusca", placeholder: rotulo, "aria-label": rotulo, value: st.busca });
    let t = null;
    i.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.busca = i.value; render(); }, 220); });
    return i;
  }
  function seletor(rotulo, chave, opcoes) {
    const s = el("select", { "aria-label": rotulo });
    opcoes.forEach(([v, t]) => s.appendChild(el("option", { value: v, text: t })));
    s.value = st[chave];
    s.addEventListener("change", () => { st[chave] = s.value; render(); });
    return s;
  }
  const vazio = (titulo, texto) => el("div", { class: "p-card" }, [el("h2", { text: titulo }), el("p", { class: "muted", text: texto })]);
  const dupla = (a, b, classe) => el("td", { class: classe || null }, [el("b", { text: a || "—" }), el("span", { class: "muted small td-sub", text: b || "" })]);
  const etiqueta = (texto, classe) => el("span", { class: "badge " + classe, text: texto });
  function lista(box, nome, itens, semNada, colunas, linha, abrir, inativo) {
    if (!st.carregou[nome]) { box.appendChild(el("p", { class: "muted", text: "Carregando..." })); return; }
    if (!st[nome].length) { box.appendChild(vazio(semNada[0], semNada[1])); return; }
    if (!itens.length) { box.appendChild(vazio("Nada encontrado", "Mude a busca ou os filtros.")); return; }
    const tb = el("tbody");
    itens.forEach((i) => { const tr = el("tr", { class: "iv-linha" + (inativo(i) ? " off" : "") }, linha(i)); tr.addEventListener("click", () => abrir(i.id)); tb.appendChild(tr); });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table oc-tabela" }, [el("thead", {}, [el("tr", {}, colunas.map((c) => el("th", { text: c })))]), tb])]));
  }

  function renderEntidades(box) {
    const ok = st.entidades.filter((e) => e.situacao !== "Inativo");
    box.appendChild(el("div", { class: "kpis" }, [kpi("CLIENTES", String(ok.filter((e) => e.cliente && e.situacao !== "Prospecto").length), "ativos"), kpi("PROSPECTOS", String(ok.filter((e) => e.cliente && e.situacao === "Prospecto").length), "ainda não fecharam"), kpi("FORNECEDORES", String(ok.filter((e) => e.fornecedor).length), "ativos")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Novo cliente", "pill-btn btn-primary sq-btn", () => abrirEntidade(null, "cliente")), botao("+ Novo fornecedor", "pill-btn btn-ghost", () => abrirEntidade(null, "fornecedor")), botao("Exportar CSV", "pill-btn btn-ghost", exportarEntidades)]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar por nome, documento, cidade ou contato..."),
      seletor("Tipo de cadastro", "papel", [["", "Clientes e fornecedores"], ["cliente", "Só clientes"], ["fornecedor", "Só fornecedores"]]),
      seletor("Situação", "situacao", [["", "Todas as situações"]].concat(SITUACOES_CLIENTE.map((s) => [s, s]))),
      seletor("Aniversário", "mes", [["", "Aniversário: qualquer mês"], ["0", "Aniversariantes deste mês"], ["1", "Aniversariantes do próximo mês"]])]));
    lista(box, "entidades", entidadesFiltradas(), ["Nenhum cadastro ainda", "Cadastre clientes e fornecedores no mesmo lugar. Pelo CNPJ, a razão social, o endereço e a data de fundação são preenchidos sozinhos."],
      ["Nome", "Contato", "Cidade", "Cadastro", "Ações"], (c) => {
        const p = (c.contatos || []).find((k) => k.principal) || (c.contatos || [])[0], e = c.endereco || {}, wa = whats((p && p.telefone) || c.telefone);
        return [dupla(nomeEnt(c), [c.fantasia && c.nome !== c.fantasia ? c.nome : "", formatarDoc(c.documento)].filter(Boolean).join(" · ")),
          el("td", {}, [el("span", { text: p ? p.nome : "—" }), el("span", { class: "muted small td-sub", text: p ? [p.cargo, formatarTel(p.telefone)].filter(Boolean).join(" · ") : formatarTel(c.telefone) })]),
          el("td", { text: [e.cidade, e.uf].filter(Boolean).join("/") || "—" }),
          el("td", {}, [el("div", { class: "oc-etqs" }, [c.cliente ? etiqueta("Cliente", "b-ok") : null, c.fornecedor ? etiqueta("Fornecedor", "b-lento") : null, c.situacao && c.situacao !== "Ativo" ? etiqueta(c.situacao, CLASSE_SIT[c.situacao] || "b-sem-dados") : null])]),
          el("td", { class: "oc-acoes" }, [botao("Editar", "lnk-btn", () => abrirEntidade(c.id)), wa ? link(wa, "WhatsApp") : null])];
      }, abrirEntidade, (c) => c.situacao === "Inativo");
  }
  function entidadesFiltradas() {
    const b = semAcento(st.busca), d = limparDoc(st.busca), mes = st.mes === "" ? "" : String(((new Date().getMonth() + Number(st.mes)) % 12) + 1).padStart(2, "0");
    return st.entidades.filter((c) => (!st.papel || c[st.papel]) && (!st.situacao || (c.situacao || "Ativo") === st.situacao)
      && (!mes || aniversariosDe(c).some((a) => a.aniversario.startsWith(mes)))
      && (!b || semAcento([c.nome, c.fantasia, c.email, (c.endereco || {}).cidade].concat((c.contatos || []).flatMap((k) => [k.nome, k.email, k.cargo])).join(" ")).includes(b) || (d.length > 2 && /\d/.test(d) && String(c.documento || "").includes(d))));
  }
  function exportarEntidades() {
    const l = [["Nome", "Nome fantasia", "CNPJ/CPF", "Cliente", "Fornecedor", "Situação", "E-mail", "Telefone", "Cidade", "UF", "Aniversário", "Aceita mensagens", "Contato", "Cargo", "E-mail do contato", "Telefone do contato", "Aniversário do contato", "Contato aceita mensagens"]];
    const sn = (v) => (v ? "Sim" : "Não");
    entidadesFiltradas().forEach((c) => ((c.contatos || []).length ? c.contatos : [null]).forEach((k) => l.push([c.nome, c.fantasia || "", formatarDoc(c.documento), sn(c.cliente), sn(c.fornecedor), c.situacao || "Ativo", c.email || "", formatarTel(c.telefone), (c.endereco || {}).cidade || "", (c.endereco || {}).uf || "", mostrarAniversario(c.aniversario), sn(!c.naoEnviar)]
      .concat(k ? [k.nome || "", k.cargo || "", k.email || "", formatarTel(k.telefone), mostrarAniversario(k.aniversario), sn(!k.naoEnviar)] : ["", "", "", "", "", ""]))));
    baixarCsv("octopus-cadastros-" + new Date().toISOString().slice(0, 10) + ".csv", l);
  }

  const busca = (campos) => { const b = semAcento(st.busca); return (i) => !b || semAcento(campos(i).join(" ")).includes(b); };
  const margem = (preco, custo) => (custo && preco ? "margem " + Math.round(((preco - custo) / preco) * 100) + "%" : "");
  function renderServicos(box) {
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Novo serviço", "pill-btn btn-primary sq-btn", () => abrirServico(null))]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar serviço...")]));
    lista(box, "servicos", st.servicos.filter(busca((i) => [i.nome, i.descricao, i.categoria])), ["Nenhum serviço cadastrado", "Cadastre o que você vende por hora, projeto ou mês. No orçamento, o serviço entra com um clique."],
      ["Serviço", "Cobrança", "Preço", "Custo", "Ações"], (i) => [dupla(i.nome, [i.categoria, i.ativo === false ? "inativo" : ""].filter(Boolean).join(" · ")), el("td", { text: COBRANCAS[i.cobranca] || "—" }), el("td", { class: "num" }, [el("b", { text: moeda(i.preco) })]),
        el("td", { class: "num" }, [el("span", { text: i.custo ? moeda(i.custo) : "—" }), el("span", { class: "muted small td-sub", text: margem(i.preco, i.custo) })]), el("td", { class: "oc-acoes" }, [botao("Editar", "lnk-btn", () => abrirServico(i.id))])], abrirServico, (i) => i.ativo === false);
  }
  function renderProdutos(box) {
    const ok = st.produtos.filter((p) => p.ativo !== false), pat = ok.filter((p) => p.finalidade === "ativo" && (p.patrimonio || {}).situacao !== "Baixado");
    box.appendChild(el("div", { class: "kpis" }, [kpi("PARA REVENDA", String(ok.filter((p) => p.finalidade === "revenda").length), "produtos"), kpi("ATIVOS DA AXIA", String(pat.reduce((s, p) => s + ((p.patrimonio || {}).quantidade || 1), 0)), "itens próprios"),
      kpi("VALOR DOS ATIVOS", moeda(pat.reduce((s, p) => s + ((p.patrimonio || {}).valorCompra || 0) * ((p.patrimonio || {}).quantidade || 1), 0)), "pelo valor de compra")]));
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [botao("+ Produto para revenda", "pill-btn btn-primary sq-btn", () => abrirProduto(null, "revenda")), botao("+ Ativo da Axia", "pill-btn btn-ghost", () => abrirProduto(null, "ativo"))]));
    box.appendChild(el("div", { class: "cfg-filtros" }, [campoBusca("Buscar por nome, marca, código ou número de série..."), seletor("Finalidade", "finalidade", [["", "Revenda e ativos"], ["revenda", "Só revenda"], ["ativo", "Só ativos da Axia"]])]));
    lista(box, "produtos", st.produtos.filter((p) => !st.finalidade || p.finalidade === st.finalidade).filter(busca((p) => [p.nome, p.descricao, p.categoria, p.marca, p.modelo, p.codigo, (p.patrimonio || {}).numSerie])),
      ["Nenhum produto cadastrado", "Cadastre os materiais que você revende e os equipamentos da própria Axia."], ["Produto", "Finalidade", "Fornecedor", "Valor", "Ações"], (p) => {
        const rv = p.revenda || {}, pt = p.patrimonio || {}, rev = p.finalidade === "revenda";
        return [dupla(p.nome, [p.marca, p.modelo, p.codigo, p.ativo === false ? "inativo" : ""].filter(Boolean).join(" · ")),
          el("td", {}, [etiqueta(FINALIDADES[p.finalidade], rev ? "b-ok" : "b-lento"), rev ? null : el("span", { class: "muted small td-sub", text: [pt.situacao, pt.local].filter(Boolean).join(" · ") })]),
          el("td", { text: nomeEnt(st.entidades.find((e) => e.id === p.fornecedorId)) || "—" }),
          rev ? dupla(moeda(rv.preco), ["por " + (rv.unidade || "un"), margem(rv.preco, rv.custo)].filter(Boolean).join(" · "), "num") : dupla(pt.valorCompra ? moeda(pt.valorCompra) : "—", (pt.quantidade || 1) > 1 ? pt.quantidade + " unidades" : "", "num"),
          el("td", { class: "oc-acoes" }, [botao("Editar", "lnk-btn", () => abrirProduto(p.id))])];
      }, abrirProduto, (p) => p.ativo === false || (p.patrimonio || {}).situacao === "Baixado");
  }

  /* ---------- cliente e fornecedor ---------- */
  const CAMPOS = ["nome", "fantasia", "documento", "im", "ie", "email", "telefone", "site", "clienteDesde", "fundacao", "observacoes"];
  const CAMPOS_END = ["cep", "logradouro", "numero", "complemento", "bairro", "cidade", "uf"];
  function abrirEntidade(id, papel) {
    const c = id ? st.entidades.find((x) => x.id === id) : null;
    st.edEnt = c;
    $("ocCliTitulo").textContent = c ? "Editar cadastro" : papel === "fornecedor" ? "Novo fornecedor" : "Novo cliente";
    $("oc_tipo").value = (c && c.tipo) || "PJ";
    $("oc_cliente").checked = c ? !!c.cliente : papel !== "fornecedor";
    $("oc_fornecedor").checked = c ? !!c.fornecedor : papel === "fornecedor";
    $("oc_naoEnviar").checked = !!(c && c.naoEnviar);
    $("oc_situacao").value = (c && c.situacao) || "Ativo";
    CAMPOS.forEach((k) => { $("oc_" + k).value = (c && c[k]) || ""; });
    $("oc_documento").value = formatarDoc(c && c.documento);
    $("oc_telefone").value = formatarTel(c && c.telefone);
    $("oc_nascimento").value = c && c.tipo === "PF" ? mostrarAniversario(c.aniversario) : "";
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
    document.querySelectorAll("#dlgOcCliente [data-pf]").forEach((n) => { n.hidden = pj; });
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
        el("div", { class: "oc-contato-pe" }, [marca("principal", "Contato principal", "radio"), marca("financeiro", "Recebe cobranças", "checkbox"), marca("naoEnviar", "Não enviar mensagens", "checkbox"), tirar])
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
      if (/^\d{4}-\d{2}-\d{2}$/.test(j.data_inicio_atividade || "")) por("fundacao", j.data_inicio_atividade);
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
  async function salvarEntidade(ev) {
    ev.preventDefault();
    const msg = $("ocCliMsg"), btn = $("btnOcCliSalvar"), v = (k) => $("oc_" + k).value.trim();
    const d = { tipo: $("oc_tipo").value, situacao: $("oc_situacao").value, cliente: $("oc_cliente").checked, fornecedor: $("oc_fornecedor").checked, naoEnviar: $("oc_naoEnviar").checked };
    CAMPOS.forEach((k) => { d[k] = v(k); });
    if (!d.nome) return setMsg(msg, d.tipo === "PJ" ? "Informe a razão social." : "Informe o nome.", true);
    if (!d.cliente && !d.fornecedor) return setMsg(msg, "Marque se é cliente, fornecedor ou os dois.", true);
    d.documento = limparDoc(d.documento);
    if (d.documento && !documentoValido(d.documento, d.tipo)) return setMsg(msg, (d.tipo === "PJ" ? "CNPJ" : "CPF") + " inválido.", true);
    const igual = d.documento && st.entidades.find((c) => c.documento === d.documento && (!st.edEnt || c.id !== st.edEnt.id));
    if (igual) return setMsg(msg, "Esse documento já está no cadastro de " + nomeEnt(igual) + ". Abra esse cadastro e marque cliente e fornecedor.", true);
    d.email = d.email.toLowerCase(); d.telefone = digitos(d.telefone);
    if (!emailOk(d.email)) return setMsg(msg, "E-mail do cadastro inválido.", true);
    if (d.site && !siteSeguro(d.site)) return setMsg(msg, "Endereço do site inválido.", true);
    if (d.tipo === "PF") {
      d.fantasia = ""; d.im = ""; d.ie = ""; d.fundacao = "";
      d.aniversario = lerAniversario($("oc_nascimento").value);
      if (d.aniversario === null) return setMsg(msg, "Aniversário inválido. Use dia/mês, como 05/03.", true);
    } else d.aniversario = d.fundacao ? d.fundacao.slice(5) : "";
    d.endereco = {};
    CAMPOS_END.forEach((k) => { d.endereco[k] = v(k); });
    d.endereco.uf = d.endereco.uf.toUpperCase();
    d.endereco.ibge = d.endereco.cidade === st.ibgeCidade ? st.ibge : ""; // o código do município só vale para a cidade em que veio
    d.contatos = [];
    for (const k of st.contatos) {
      const c = { id: k.id || novoId("k"), nome: String(k.nome || "").trim(), cargo: String(k.cargo || "").trim(), email: String(k.email || "").trim().toLowerCase(), telefone: digitos(k.telefone), aniversario: lerAniversario(k.aniversario), financeiro: !!k.financeiro, principal: !!k.principal, naoEnviar: !!k.naoEnviar };
      if (!c.nome && !c.email && !c.telefone && !c.cargo && !k.aniversario) continue;
      if (!c.nome) return setMsg(msg, "Há um contato sem nome.", true);
      if (!emailOk(c.email)) return setMsg(msg, "E-mail de " + c.nome + " inválido.", true);
      if (c.aniversario === null) return setMsg(msg, "Aniversário de " + c.nome + " inválido. Use dia/mês, como 05/03.", true);
      d.contatos.push(c);
    }
    if (d.contatos.length && !d.contatos.some((k) => k.principal)) d.contatos[0].principal = true;
    btn.disabled = true;
    try {
      await setDoc(doc(col("entidades"), st.edEnt ? st.edEnt.id : novoId("e")), Object.assign(d, carimbo(!st.edEnt)), { merge: true });
      $("dlgOcCliente").close();
      setMsg($("ocMsg"), nomeEnt(d) + " salvo.");
    } catch (err) { setMsg(msg, falha("salvar", err), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- serviço ---------- */
  const categorias = (dl, itens) => { dl.textContent = ""; [...new Set(itens.map((x) => x.categoria).filter(Boolean))].sort().forEach((c) => dl.appendChild(el("option", { value: c }))); };
  function abrirServico(id) {
    const i = id ? st.servicos.find((x) => x.id === id) : null;
    st.edSer = i;
    $("ocSerTitulo").textContent = i ? "Editar serviço" : "Novo serviço";
    ["nome", "descricao", "categoria", "codigoServico", "nbs"].forEach((k) => { $("os2_" + k).value = (i && i[k]) || ""; });
    $("os2_cobranca").value = (i && i.cobranca) || "hora";
    $("os2_preco").value = valorCampo(i && i.preco); $("os2_custo").value = valorCampo(i && i.custo);
    $("os2_ativo").checked = !i || i.ativo !== false;
    categorias($("os2dlCategorias"), st.servicos);
    prepararExcluir($("btnOcSerExcluir"), !!i); setMsg($("ocSerMsg"), "");
    $("dlgOcServico").showModal();
  }
  async function salvarServico(ev) {
    ev.preventDefault();
    const msg = $("ocSerMsg"), btn = $("btnOcSerSalvar"), v = (k) => $("os2_" + k).value.trim();
    const d = { nome: v("nome"), descricao: v("descricao"), categoria: v("categoria"), cobranca: v("cobranca"), codigoServico: v("codigoServico").replace(/\D/g, ""), nbs: v("nbs").replace(/\D/g, ""), preco: lerValor(v("preco")), custo: lerValor(v("custo")), ativo: $("os2_ativo").checked };
    if (!d.nome) return setMsg(msg, "Informe o nome do serviço.", true);
    if (d.preco === null || d.custo === null) return setMsg(msg, "Valor inválido. Use, por exemplo, 1.250,00.", true);
    if (!d.preco) return setMsg(msg, "Informe o preço.", true);
    if (d.codigoServico && d.codigoServico.length !== 6) return setMsg(msg, "O código de tributação nacional tem 6 números.", true);
    if (d.nbs && d.nbs.length !== 9) return setMsg(msg, "O código NBS tem 9 números.", true);
    if (st.servicos.some((x) => semAcento(x.nome) === semAcento(d.nome) && x.cobranca === d.cobranca && (!st.edSer || x.id !== st.edSer.id))) return setMsg(msg, "Já existe um serviço com esse nome e forma de cobrança.", true);
    btn.disabled = true;
    try {
      await setDoc(doc(col("servicos"), st.edSer ? st.edSer.id : novoId("s")), Object.assign(d, carimbo(!st.edSer)), { merge: true });
      $("dlgOcServico").close();
      setMsg($("ocMsg"), d.nome + " salvo." + (d.custo > d.preco ? " Atenção: o custo está maior que o preço." : ""), d.custo > d.preco);
    } catch (err) { setMsg(msg, falha("salvar", err), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- produto (revenda ou ativo da Axia) ---------- */
  const P_GERAL = ["nome", "descricao", "categoria", "marca", "modelo", "codigo"], P_PAT = ["numSerie", "dataCompra", "garantiaAte", "situacao", "local"];
  function ajustarFinalidade() {
    const f = $("op_finalidade").value;
    document.querySelectorAll("#dlgOcProduto [data-so]").forEach((n) => { n.hidden = n.dataset.so !== f; });
  }
  function abrirProduto(id, finalidade) {
    const p = id ? st.produtos.find((x) => x.id === id) : null, rv = (p && p.revenda) || {}, pt = (p && p.patrimonio) || {};
    st.edPro = p;
    $("ocProTitulo").textContent = p ? "Editar produto" : "Novo produto";
    $("op_finalidade").value = p ? p.finalidade : finalidade;
    P_GERAL.forEach((k) => { $("op_" + k).value = (p && p[k]) || ""; });
    const sf = $("op_fornecedorId"); sf.textContent = "";
    sf.appendChild(el("option", { value: "", text: "Sem fornecedor" }));
    st.entidades.filter((e) => (e.fornecedor && e.situacao !== "Inativo") || (p && e.id === p.fornecedorId)).forEach((e) => sf.appendChild(el("option", { value: e.id, text: nomeEnt(e) })));
    sf.value = (p && p.fornecedorId) || ""; if (sf.selectedIndex < 0) sf.value = "";
    $("op_unidade").value = rv.unidade || "un"; $("op_ncm").value = rv.ncm || ""; $("op_preco").value = valorCampo(rv.preco); $("op_custo").value = valorCampo(rv.custo);
    P_PAT.forEach((k) => { $("op_" + k).value = pt[k] || (k === "situacao" ? "Em uso" : ""); });
    $("op_quantidade").value = pt.quantidade || 1; $("op_valorCompra").value = valorCampo(pt.valorCompra);
    $("op_ativo").checked = !p || p.ativo !== false;
    categorias($("opdlCategorias"), st.produtos);
    ajustarFinalidade(); prepararExcluir($("btnOcProExcluir"), !!p); setMsg($("ocProMsg"), "");
    $("dlgOcProduto").showModal();
  }
  async function salvarProduto(ev) {
    ev.preventDefault();
    const msg = $("ocProMsg"), btn = $("btnOcProSalvar"), v = (k) => $("op_" + k).value.trim(), f = v("finalidade");
    const d = { finalidade: f, fornecedorId: v("fornecedorId"), ativo: $("op_ativo").checked };
    P_GERAL.forEach((k) => { d[k] = v(k); });
    if (!d.nome) return setMsg(msg, "Informe o nome do produto.", true);
    if (f === "revenda") {
      d.revenda = { unidade: v("unidade") || "un", ncm: digitos(v("ncm")), preco: lerValor(v("preco")), custo: lerValor(v("custo")) };
      if (d.revenda.preco === null || d.revenda.custo === null) return setMsg(msg, "Valor inválido. Use, por exemplo, 1.250,00.", true);
      if (!d.revenda.preco) return setMsg(msg, "Informe o preço de venda.", true);
      if (d.revenda.ncm && d.revenda.ncm.length !== 8) return setMsg(msg, "O NCM tem 8 números.", true);
    } else {
      d.patrimonio = { quantidade: Math.round(Number(v("quantidade"))), valorCompra: lerValor(v("valorCompra")) };
      P_PAT.forEach((k) => { d.patrimonio[k] = v(k); });
      if (!(d.patrimonio.quantidade >= 1)) return setMsg(msg, "Informe a quantidade.", true);
      if (d.patrimonio.valorCompra === null) return setMsg(msg, "Valor de compra inválido.", true);
    }
    btn.disabled = true;
    try {
      await setDoc(doc(col("produtos"), st.edPro ? st.edPro.id : novoId("p")), Object.assign(d, carimbo(!st.edPro)), { merge: true });
      $("dlgOcProduto").close();
      const caro = f === "revenda" && d.revenda.custo > d.revenda.preco;
      setMsg($("ocMsg"), d.nome + " salvo." + (caro ? " Atenção: o custo está maior que o preço." : ""), caro);
    } catch (err) { setMsg(msg, falha("salvar", err), true); }
    finally { btn.disabled = false; }
  }

  /* ---------- excluir (dois cliques) ---------- */
  function prepararExcluir(btn, mostrar) { btn.hidden = !mostrar; btn.dataset.ok = ""; btn.textContent = "Excluir"; }
  async function excluir(btn, colecao, reg, dlg, msg) {
    if (!reg) return;
    const usado = colecao === "entidades" && st.produtos.filter((p) => p.fornecedorId === reg.id).length;
    if (colecao === "entidades" && st.orcamentos.some((o) => o.clienteId === reg.id)) return setMsg(msg, "Este cadastro tem orçamentos. Mude a situação para Inativo.", true);
    if (colecao === "entidades" && (st.contratos.some((c) => c.clienteId === reg.id) || st.abertos.concat(st.pagos).some((l) => l.entidadeId === reg.id) || st.recorrentes.some((l) => l.entidadeId === reg.id))) return setMsg(msg, "Este cadastro tem contrato ou contas no financeiro. Mude a situação para Inativo.", true);
    if (usado) return setMsg(msg, "É fornecedor de " + usado + " produto(s). Mude a situação para Inativo ou troque o fornecedor antes.", true);
    if (btn.dataset.ok !== reg.id) { btn.dataset.ok = reg.id; btn.textContent = "Confirmar exclusão"; return setMsg(msg, "Não dá para desfazer. Para guardar o histórico, prefira deixar inativo.", true); }
    btn.disabled = true;
    try { await deleteDoc(doc(col(colecao), reg.id)); dlg.close(); setMsg($("ocMsg"), "Cadastro excluído."); }
    catch (err) { setMsg(msg, "Não foi possível excluir: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }

  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    orc.ligarEventos(); fin.ligarEventos(); cob.ligarEventos(); notas.ligarEventos();
    document.querySelectorAll("#ocAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { b.focus(); st.aba = b.dataset.aba; st.busca = ""; setMsg($("ocMsg"), ""); render(); }));
    $("oc_tipo").addEventListener("change", ajustarTipo);
    $("btnOcCnpj").addEventListener("click", buscarCnpj);
    $("btnOcContato").addEventListener("click", () => { st.contatos.push({ id: novoId("k"), principal: !st.contatos.length }); renderContatos(); const g = $("ocContatos").lastElementChild; if (g) g.querySelector("input").focus(); });
    $("op_finalidade").addEventListener("change", ajustarFinalidade);
    $("formOcCliente").addEventListener("submit", salvarEntidade);
    $("formOcServico").addEventListener("submit", salvarServico);
    $("formOcProduto").addEventListener("submit", salvarProduto);
    $("btnOcCliExcluir").addEventListener("click", () => excluir($("btnOcCliExcluir"), "entidades", st.edEnt, $("dlgOcCliente"), $("ocCliMsg")));
    $("btnOcSerExcluir").addEventListener("click", () => excluir($("btnOcSerExcluir"), "servicos", st.edSer, $("dlgOcServico"), $("ocSerMsg")));
    $("btnOcProExcluir").addEventListener("click", () => excluir($("btnOcProExcluir"), "produtos", st.edPro, $("dlgOcProduto"), $("ocProMsg")));
    ["dlgOcCliente", "dlgOcServico", "dlgOcProduto"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }
  return { entrar, sair, vigiar };
}
