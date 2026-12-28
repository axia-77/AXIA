// APIS: Serviços de TI (Fase 4 da migração do SigaTI para o APIS).
//
// Firestore:
//   empresas/{e}/servicos/{id} -> { tipo, dados: { CAMPO_DO_SIGATI: valor }, arquivos: { CAMPO_URL: [anexo] },
//                                   legadoArquivos: { CAMPO_URL: "links do SigaTI" }, segredos: { CAMPO: "APIS1::..." },
//                                   segredosSigati: { CAMPO: "AES1::..." } (até migrar), status, origem, codigoSigati,
//                                   atualizadoEm, atualizadoPor }
//   empresas/{e}/auditoria/{id} -> gravado só pelo robô (quem revelou ou alterou qual senha, e quando)
// Senhas: o navegador nunca cifra nem guarda a chave. Grava e revela pelo robô Axia Monitor (acao "segredo").
// Arquivos (NF, configuração, certificado A1): Drive privado, pelo robô (acao "anexo", alvo "servico").

import { normalizar, numero, dataIso } from "./inventario.js?v=20261206d";

export const TIPOS = [
  { id: "dominios", aba: "DB_Servicos_Dominios", titulo: "Domínios", principal: "DOMINIO", prazo: "DATA_PROXIMA_RENOVACAO", prazoNome: "renovação",
    campos: ["DOMINIO", "PROVEDOR", "USUARIO_PROVEDOR", "DATA_CONTRATACAO", "DATA_ULTIMA_RENOVACAO", "DATA_PROXIMA_RENOVACAO", "VALOR_ULTIMA_RENOVACAO", "NF_SERVICO_URL", "ARQUIVOS_CONFIG_URLS", "STATUS", "OBSERVACOES"] },
  { id: "emails", aba: "DB_Servicos_Emails", titulo: "E-mails", principal: "ENDERECO_EMAIL",
    campos: ["ENDERECO_EMAIL", "USUARIO_NOME", "DOMINIO", "EMPRESA", "TIPO_CONTA", "SENHA_CRIPTO", "STATUS", "OBSERVACOES"] },
  { id: "certificados_a1", aba: "DB_Servicos_Certificados_A1", titulo: "Certificados A1", principal: "RAZAO_SOCIAL", prazo: "DATA_VALIDADE", prazoNome: "validade",
    campos: ["RAZAO_SOCIAL", "CNPJ", "EMISSOR", "DATA_CONTRATACAO", "DATA_VALIDADE", "SENHA_CRIPTO", "CERTIFICADO_URL", "STATUS", "OBSERVACOES"] },
  { id: "celulares", aba: "DB_Servicos_Celulares", titulo: "Celulares", principal: "NUMERO",
    campos: ["NUMERO", "OPERADORA", "PLANO", "USUARIO_NOME", "USUARIO_EMAIL", "EMAIL_CONFIGURACAO", "SENHA_EMAIL_CRIPTO", "ATIVO_QR_CODE", "APARELHO_DESCRICAO", "STATUS", "OBSERVACOES"] },
  { id: "impressoras", aba: "DB_Servicos_Impressoras", titulo: "Impressoras", principal: "NOME",
    campos: ["NOME", "TIPO_PATRIMONIO", "MARCA", "MODELO", "MAC", "IP", "SETOR", "RESPONSAVEL_SETOR", "SUPRIMENTOS", "ATIVO_QR_CODE", "STATUS", "OBSERVACOES"] },
  { id: "coletores", aba: "DB_Servicos_Coletores", titulo: "Coletores", principal: "NUMERO_LINHA",
    campos: ["NUMERO_LINHA", "OPERADORA", "USUARIO_NOME", "USUARIO_EMAIL", "EMAIL_CONFIGURACAO", "SENHA_EMAIL_CRIPTO", "ATIVO_QR_CODE", "EQUIPAMENTO_DESCRICAO", "STATUS", "OBSERVACOES"] },
  { id: "ar_condicionado", aba: "DB_Servicos_ArCondicionado", titulo: "Ar-condicionado", principal: "IDENTIFICACAO", prazoAr: true,
    campos: ["IDENTIFICACAO", "UNIDADE", "SETOR", "RESPONSAVEL", "TIPO_EQUIPAMENTO", "CAPACIDADE", "PATRIMONIO", "DATA_INICIO_CICLO",
      "PREVENTIVA_1_PREVISTA", "PREVENTIVA_1_REALIZADA", "PREVENTIVA_2_PREVISTA", "PREVENTIVA_2_REALIZADA", "PREVENTIVA_3_PREVISTA", "PREVENTIVA_3_REALIZADA",
      "PREVENTIVA_4_PREVISTA", "PREVENTIVA_4_REALIZADA", "ULTIMA_CORRETIVA", "STATUS", "OBSERVACOES"] }
];
const ROTULOS = {
  DOMINIO: "Domínio", PROVEDOR: "Provedor", USUARIO_PROVEDOR: "Usuário no provedor", DATA_CONTRATACAO: "Contratação", DATA_ULTIMA_RENOVACAO: "Última renovação",
  DATA_PROXIMA_RENOVACAO: "Próxima renovação", VALOR_ULTIMA_RENOVACAO: "Valor da última renovação (R$)", NF_SERVICO_URL: "Nota fiscal", ARQUIVOS_CONFIG_URLS: "Arquivos de configuração",
  STATUS: "Situação", OBSERVACOES: "Observações", ENDERECO_EMAIL: "Endereço de e-mail", USUARIO_NOME: "Usuário", EMPRESA: "Empresa", TIPO_CONTA: "Tipo de conta",
  SENHA_CRIPTO: "Senha", RAZAO_SOCIAL: "Razão social", CNPJ: "CNPJ", EMISSOR: "Emissor", DATA_VALIDADE: "Validade", CERTIFICADO_URL: "Arquivo do certificado",
  NUMERO: "Número", OPERADORA: "Operadora", PLANO: "Plano", USUARIO_EMAIL: "E-mail do usuário", EMAIL_CONFIGURACAO: "E-mail configurado no aparelho",
  SENHA_EMAIL_CRIPTO: "Senha do e-mail", ATIVO_QR_CODE: "Ativo (QR)", APARELHO_DESCRICAO: "Aparelho", NOME: "Nome", TIPO_PATRIMONIO: "Tipo", MARCA: "Marca",
  MODELO: "Modelo", MAC: "MAC", IP: "IP", SETOR: "Setor", RESPONSAVEL_SETOR: "Responsável do setor", SUPRIMENTOS: "Suprimentos", NUMERO_LINHA: "Linha",
  EQUIPAMENTO_DESCRICAO: "Equipamento", IDENTIFICACAO: "Identificação", UNIDADE: "Unidade", RESPONSAVEL: "Responsável", TIPO_EQUIPAMENTO: "Tipo de equipamento",
  CAPACIDADE: "Capacidade", PATRIMONIO: "Patrimônio", DATA_INICIO_CICLO: "Início do ciclo", ULTIMA_CORRETIVA: "Última corretiva"
};
export const ehSegredo = (c) => /_CRIPTO$/.test(c);
export const ehArquivo = (c) => /_URLS?$/.test(c);
export const ehData = (c) => /^DATA_|_PREVISTA$|_REALIZADA$|^ULTIMA_CORRETIVA$/.test(c);
const ehNumero = (c) => /^VALOR_/.test(c);
const rotulo = (c) => ROTULOS[c] || (c.match(/^PREVENTIVA_(\d)_(PREVISTA|REALIZADA)$/) ? "Preventiva " + c[11] + " " + (c.endsWith("PREVISTA") ? "prevista" : "realizada") : c);
export const tipoDe = (id) => TIPOS.find((t) => t.id === id);

/** Dias até a data (AAAA-MM-DD); negativo = vencido. */
export function diasAte(iso, hoje) {
  if (!iso) return null;
  const h = hoje || new Date();
  const a = Date.UTC(h.getFullYear(), h.getMonth(), h.getDate());
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - a) / 86400000);
}
/** Situação do prazo do serviço: { dias, texto, classe } ou null. */
export function prazoDe(s, hoje) {
  const t = tipoDe(s.tipo);
  if (!t || (s.dados && normalizar(s.dados.STATUS) === "inativo")) return null;
  if (t.prazo) {
    const dias = diasAte(s.dados && s.dados[t.prazo], hoje);
    if (dias === null) return null;
    return { dias, texto: dias < 0 ? t.prazoNome + " vencida há " + -dias + " d" : dias === 0 ? t.prazoNome + " vence hoje" : t.prazoNome + " em " + dias + " d", classe: dias < 0 ? "b-fora" : dias <= 30 ? "b-lento" : "" };
  }
  if (t.prazoAr) {
    for (let i = 1; i <= 4; i++) {
      const prev = s.dados && s.dados["PREVENTIVA_" + i + "_PREVISTA"], feita = s.dados && s.dados["PREVENTIVA_" + i + "_REALIZADA"];
      if (prev && !feita) {
        const dias = diasAte(prev, hoje);
        return { dias, texto: "preventiva " + i + (dias < 0 ? " atrasada " + -dias + " d" : " em " + dias + " d"), classe: dias < 0 ? "b-fora" : dias <= 15 ? "b-lento" : "" };
      }
    }
  }
  return null;
}
/** Uma aba DB_Servicos_* do SigaTI → serviços. */
export function lerAbaServicos(tipo, linhas) {
  const t = tipoDe(tipo);
  const out = [];
  (linhas || []).forEach((bruta) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[String(k).trim().toUpperCase()] = bruta[k]; });
    const cod = String(l[Object.keys(l)[0]] || "").trim();
    const dados = {}, segredosSigati = {}, legadoArquivos = {};
    t.campos.forEach((c) => {
      const v = l[c];
      if (v === undefined || v === null || v === "") return;
      if (ehSegredo(c)) { const s = String(v).trim(); if (s) segredosSigati[c] = s; }
      else if (ehArquivo(c)) legadoArquivos[c] = String(v).trim();
      else if (ehData(c)) dados[c] = dataIso(v);
      else if (ehNumero(c)) dados[c] = numero(v);
      else dados[c] = String(v).trim();
    });
    if (!dados[t.principal] && !cod) return;
    dados.STATUS = normalizar(dados.STATUS) === "inativo" ? "Inativo" : "Ativo";
    const id = (tipo + "-" + (cod || dados[t.principal])).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
    out.push({ id, tipo, codigoSigati: cod, dados, segredosSigati, legadoArquivos });
  });
  return out;
}

/** Pede ao robô para gravar, revelar ou migrar senha. */
export async function pedirSegredo(estado, roboUrl, dados) {
  const idToken = await estado.user.getIdToken();
  const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "segredo", idToken }, dados)) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.erro || "Falha no robô.");
  return j;
}

export function criarServicos(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl } = ctx;
  const { doc, getDocs, setDoc, deleteDoc, collection, onSnapshot, serverTimestamp, writeBatch } = fs;
  const st = { empresaId: "", empresas: [], iniciado: false, aba: "dominios", servicos: [], ativos: [], unsubs: [], busca: "", ed: null, novos: {}, importar: null, sel: new Set() };
  const ehGestor = () => estado.admin || estado.master;
  const podeSenha = () => estado.admin || estado.modulos.has("senhas");
  const col = (n) => collection(db, "empresas", st.empresaId, n);
  const nomeEmpresa = (id) => { const e = st.empresas.find((x) => x.id === id); return (e && e.nome) || (estado.empresa && estado.empresa.id === id && estado.empresa.nome) || id; };
  const tem = (o) => !!(o && Object.keys(o).length);
  const nomeDe = (s) => { const t = tipoDe(s.tipo); return (t && s.dados && s.dados[t.principal]) || s.codigoSigati || s.id; };
  const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

  /* ---------- robô (arquivos) ---------- */
  async function anexo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "anexo", alvo: "servico", idToken, empresaId: st.empresaId }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha no arquivo.");
    return j;
  }
  const lerBase64 = (a) => new Promise((ok, erro) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = () => erro(new Error("Não foi possível ler " + a.name)); fr.readAsDataURL(a); });
  async function baixar(servicoId, a) {
    const j = await anexo({ op: "baixar", servicoId, arquivoId: a.id });
    const bin = atob(j.dados), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: j.tipo || "application/octet-stream" }));
    const lk = el("a", { href: url, download: j.nome || a.nome || "arquivo" });
    document.body.appendChild(lk); lk.click(); lk.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ---------- entrada ---------- */
  async function entrar() {
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-inv-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else st.empresaId = estado.empresa.id;
      escutar();
    }
    const selE = $("svEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) { selE.textContent = ""; st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome }))); selE.value = st.empresaId; }
    render();
  }
  function sair() { st.unsubs.forEach((u) => u()); st.unsubs = []; st.iniciado = false; st.servicos = []; st.ativos = []; }
  function escutar() {
    st.unsubs.forEach((u) => u()); st.unsubs = []; st.servicos = []; st.ativos = []; st.sel.clear();
    st.unsubs.push(onSnapshot(col("servicos"), (s) => {
      st.servicos = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      const alerta = st.servicos.filter((x) => { const p = prazoDe(x); return p && p.dias <= 30; }).length;
      const b = $("svCntAlerta"); if (b) { b.hidden = !alerta; b.textContent = String(alerta); }
      render();
      if (st.ed && $("dlgServico").open) { const n = st.servicos.find((x) => x.id === st.ed.id); if (n) { st.ed = n; renderSegredosEArquivos(); } }
    }, (err) => setMsg($("svMsg"), "Não foi possível carregar os serviços: " + (err.code || err.message), true)));
    st.unsubs.push(onSnapshot(col("ativos"), (s) => { st.ativos = s.docs.map((d) => ({ id: d.id, qr: d.data().qr, nome: d.data().nome, segredosSigati: d.data().segredosSigati })); }, () => {}));
  }

  /* ---------- lista ---------- */
  function kpi(r, v, s) { return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: v }), s ? el("span", { class: "kpi-sub", text: s }) : null]); }
  function render() {
    if (!st.iniciado) return;
    const abas = $("svAbas");
    if (!abas.childNodes.length) TIPOS.forEach((t) => { const b = el("button", { type: "button", role: "tab", class: "cfg-tab", "data-aba": t.id, text: t.titulo }); b.addEventListener("click", () => { st.aba = t.id; st.busca = ""; st.sel.clear(); render(); }); abas.appendChild(b); });
    abas.querySelectorAll(".cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    const t = tipoDe(st.aba), box = $("svConteudo");
    box.textContent = "";
    const lista = st.servicos.filter((s) => s.tipo === t.id);
    const ativos = lista.filter((s) => normalizar(s.dados && s.dados.STATUS) !== "inativo");
    const prazos = ativos.map((s) => prazoDe(s)).filter(Boolean);
    const cards = [kpi(t.titulo.toUpperCase(), String(ativos.length), lista.length > ativos.length ? (lista.length - ativos.length) + " inativos" : "ativos")];
    if (t.prazo || t.prazoAr) cards.push(kpi("VENCIDOS / ATRASADOS", String(prazos.filter((p) => p.dias < 0).length)), kpi("PRÓXIMOS 30 DIAS", String(prazos.filter((p) => p.dias >= 0 && p.dias <= 30).length)));
    const comSenha = lista.filter((s) => s.segredos && Object.keys(s.segredos).length).length;
    if (t.campos.some(ehSegredo)) cards.push(kpi("COM SENHA GUARDADA", String(comSenha), "cifrada"));
    box.appendChild(el("div", { class: "kpis" }, cards));
    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo" });
    novo.addEventListener("click", () => abrir(null));
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", () => {
      const cs = t.campos.filter((c) => !ehSegredo(c) && !ehArquivo(c));
      baixarCsv("servicos-" + t.id + "-" + new Date().toISOString().slice(0, 10) + ".csv", [cs.concat(["TEM_SENHA"])].concat(lista.map((s) => cs.map((c) => (s.dados || {})[c] ?? "").concat([s.segredos && Object.keys(s.segredos).length ? "Sim" : ""]))));
    });
    barra.append(novo, csv);
    if (ehGestor()) {
      const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar do SigaTI" });
      imp.addEventListener("click", abrirImportacao);
      barra.appendChild(imp);
      const pend = st.servicos.filter((s) => s.segredosSigati && Object.keys(s.segredosSigati).length).length + st.ativos.filter((a) => a.segredosSigati && Object.keys(a.segredosSigati).length).length;
      if (pend) { const mg = el("button", { type: "button", class: "pill-btn btn-primary", text: "Migrar senhas do SigaTI (" + pend + ")" }); mg.addEventListener("click", migrar); barra.appendChild(mg); }
    }
    // Selecionados (só gestão): mudar de empresa (só a Axia) ou excluir de uma vez.
    [...st.sel].forEach((id) => { if (!lista.some((s) => s.id === id)) st.sel.delete(id); });
    if (ehGestor() && st.sel.size) {
      if (estado.admin && st.empresas.length > 1) {
        const mv = el("button", { type: "button", class: "pill-btn btn-primary", text: "Mover para outra empresa (" + st.sel.size + ")" });
        mv.addEventListener("click", () => abrirAcao("mover", [...st.sel]));
        barra.appendChild(mv);
      }
      const ex = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Excluir (" + st.sel.size + ")" });
      ex.addEventListener("click", () => abrirAcao("excluir", [...st.sel]));
      barra.appendChild(ex);
    }
    box.appendChild(barra);
    const busca = el("input", { type: "search", placeholder: "Buscar em " + t.titulo.toLowerCase() + "...", "aria-label": "Buscar", value: st.busca });
    let tm = null;
    busca.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => { st.busca = busca.value; render(); const n = $("svConteudo").querySelector("input[type=search]"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); });
    box.appendChild(el("div", { class: "cfg-filtros ch-filtros" }, [busca]));
    const b = normalizar(st.busca);
    const vis = lista.filter((s) => !b || normalizar(Object.values(s.dados || {}).join(" ")).includes(b))
      .sort((x, y) => { const px = prazoDe(x), py = prazoDe(y); return (px ? px.dias : 99999) - (py ? py.dias : 99999) || String((x.dados || {})[t.principal]).localeCompare(String((y.dados || {})[t.principal])); });
    if (!vis.length) { box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: lista.length ? "Nada com essa busca." : "Nenhum cadastro. Use + Novo ou importe do SigaTI." })])); return; }
    const cols = t.campos.filter((c) => !ehSegredo(c) && !ehArquivo(c) && c !== "OBSERVACOES" && !/^PREVENTIVA_/.test(c)).slice(0, 4);
    const gestor = ehGestor();
    const todos = el("input", { type: "checkbox", "aria-label": "Selecionar todos" });
    todos.checked = vis.every((s) => st.sel.has(s.id));
    todos.addEventListener("change", () => { vis.forEach((s) => (todos.checked ? st.sel.add(s.id) : st.sel.delete(s.id))); render(); });
    const tb = el("tbody");
    vis.forEach((s) => {
      const p = prazoDe(s), d = s.dados || {};
      const tr = el("tr", { class: "iv-linha" + (normalizar(d.STATUS) === "inativo" ? " off" : "") }, (gestor ? [celSel(s)] : []).concat(cols.map((c, i) => el("td", {}, [i === 0 ? el("b", { text: d[c] || "—" }) : (ehData(c) ? dataBr(d[c]) : String(d[c] ?? ""))]))
        .concat([el("td", {}, [p && p.classe ? el("span", { class: "badge " + p.classe, text: p.texto }) : el("span", { class: "muted small", text: p ? p.texto : "" }),
          (s.segredos && Object.keys(s.segredos).length) ? el("span", { class: "muted small", text: " 🔒" }) : null]), celAcoes(s, gestor)])));
      tr.addEventListener("click", () => abrir(s.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table sv-tabela" + (gestor ? " sv-comsel" : "") }, [el("thead", {}, [el("tr", {}, (gestor ? [el("th", { class: "sv-ck" }, [todos])] : []).concat(cols.map((c) => el("th", { text: rotulo(c) })), [el("th", { text: "Situação" }), el("th", { text: "Ações" })]))]), tb])]));
  }

  function celSel(s) {
    const ck = el("input", { type: "checkbox", "aria-label": "Selecionar " + nomeDe(s) });
    ck.checked = st.sel.has(s.id);
    ck.addEventListener("change", () => { ck.checked ? st.sel.add(s.id) : st.sel.delete(s.id); render(); });
    const td = el("td", { class: "sv-ck" }, [ck]);
    td.addEventListener("click", (e) => e.stopPropagation());
    return td;
  }
  function celAcoes(s, gestor) {
    const ed = el("button", { type: "button", class: "lnk-btn", text: "Editar", "aria-label": "Editar " + nomeDe(s) });
    ed.addEventListener("click", (e) => { e.stopPropagation(); abrir(s.id); });
    const ex = gestor ? el("button", { type: "button", class: "lnk-btn danger", text: "Excluir", "aria-label": "Excluir " + nomeDe(s) }) : null;
    if (ex) ex.addEventListener("click", (e) => { e.stopPropagation(); abrirAcao("excluir", [s.id]); });
    return el("td", { class: "sv-acoes" }, [ed, ex]);
  }

  /* ---------- mover de empresa e excluir ---------- */
  function abrirAcao(acao, ids) {
    const itens = st.servicos.filter((s) => ids.includes(s.id));
    if (!itens.length) return;
    st.acao = { acao, itens, origem: st.empresaId };
    const mover = acao === "mover", n = itens.length;
    $("svAcTitulo").textContent = mover ? "Mover para outra empresa" : "Excluir " + (n === 1 ? "cadastro" : n + " cadastros");
    $("svAcTexto").textContent = mover
      ? n + (n === 1 ? " cadastro sai de " : " cadastros saem de ") + nomeEmpresa(st.empresaId) + " e " + (n === 1 ? "vai" : "vão") + " para a empresa escolhida, com as senhas do SigaTI que ainda faltam migrar."
      : "Apaga de " + nomeEmpresa(st.empresaId) + (n === 1 ? " o cadastro e a senha guardada." : " os cadastros e as senhas guardadas.") + " Não dá para desfazer. Para guardar o histórico, edite e mude a situação para Inativo.";
    const ul = $("svAcLista"); ul.textContent = "";
    itens.slice(0, 8).forEach((s) => ul.appendChild(el("li", { text: nomeDe(s) })));
    if (n > 8) ul.appendChild(el("li", { class: "muted", text: "e mais " + (n - 8) }));
    $("svAcDestinoBox").hidden = !mover;
    const sel = $("svAcDestino"); sel.textContent = "";
    if (mover) {
      sel.appendChild(el("option", { value: "", text: "Escolha a empresa" }));
      st.empresas.filter((e) => e.id !== st.empresaId).forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
    }
    const ok = $("btnSvAc"); ok.textContent = mover ? "Mover" : "Excluir"; ok.disabled = mover;
    setMsg($("svAcMsg"), "");
    $("dlgSvAcao").showModal();
  }
  async function confirmarAcao() {
    const a = st.acao, ok = $("btnSvAc"), msg = $("svAcMsg");
    if (!a) return;
    if (a.origem !== st.empresaId) return setMsg(msg, "A empresa da tela mudou. Feche e selecione de novo.", true);
    const de = collection(db, "empresas", a.origem, "servicos");
    ok.disabled = true;
    let feitos = 0;
    try {
      let itens = a.itens, pulados = [];
      let para = null, destino = "";
      if (a.acao === "mover") {
        destino = $("svAcDestino").value;
        if (!destino) return setMsg(msg, "Escolha a empresa.", true);
        para = collection(db, "empresas", destino, "servicos");
        // Senha já cifrada e arquivo no Drive pertencem à empresa de origem (só o robô grava): esses ficam.
        // Código que já existe no destino também fica, para não sobrescrever nada.
        const la = new Set((await getDocs(para)).docs.map((d) => d.id));
        const preso = (s) => tem(s.segredos) || Object.values(s.arquivos || {}).some((x) => x && x.length) || la.has(s.id);
        pulados = itens.filter(preso); itens = itens.filter((s) => !preso(s));
      }
      for (let i = 0; i < itens.length; i += 200) {
        const parte = itens.slice(i, i + 200), lote = writeBatch(db);
        parte.forEach((s) => {
          if (para) {
            const { id, segredos, arquivos, ...d } = s;
            lote.set(doc(para, id), Object.assign(d, { movidoDe: a.origem, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }));
          }
          lote.delete(doc(de, s.id));
        });
        await lote.commit(); // copia e apaga juntos: ou vão os dois, ou nenhum
        feitos += parte.length;
      }
      st.sel.clear();
      $("dlgSvAcao").close();
      render();
      setMsg($("svMsg"), (para ? feitos + " movido(s) para " + nomeEmpresa(destino) + "." : feitos + " excluído(s).")
        + (pulados.length ? " " + pulados.length + " não foram movidos (já existem no destino, ou têm senha ou arquivo guardado no APIS): " + pulados.slice(0, 3).map(nomeDe).join(", ") + (pulados.length > 3 ? "..." : "") : ""), !!pulados.length);
    } catch (err) { setMsg(msg, (feitos ? feitos + " concluído(s) e depois parou: " : "Não foi possível concluir: ") + (err.code || err.message), true); }
    finally { ok.disabled = false; }
  }

  /* ---------- cadastro ---------- */
  function abrir(id) {
    const s = id ? st.servicos.find((x) => x.id === id) : null;
    const t = tipoDe(s ? s.tipo : st.aba);
    st.ed = s; st.tipoEd = t.id; st.novos = {}; st.novosArq = {};
    $("svEdTitulo").textContent = (s ? "Editar " : "Novo ") + "· " + t.titulo;
    const box = $("svCampos");
    box.textContent = "";
    const dlAt = el("datalist", { id: "svdlAtivos" });
    st.ativos.forEach((a) => dlAt.appendChild(el("option", { value: a.qr, label: a.nome || "" })));
    box.appendChild(dlAt);
    const grid = el("div", { class: "f-grid" });
    t.campos.filter((c) => !ehSegredo(c) && !ehArquivo(c)).forEach((c) => {
      let inp;
      if (c === "STATUS") { inp = el("select", { id: "sv_" + c }); ["Ativo", "Inativo"].forEach((o) => inp.appendChild(el("option", { value: o, text: o }))); }
      else if (c === "OBSERVACOES" || c === "SUPRIMENTOS") inp = el("textarea", { id: "sv_" + c, rows: "2", maxlength: "2000" });
      else inp = el("input", { id: "sv_" + c, type: ehData(c) ? "date" : ehNumero(c) ? "number" : "text", step: ehNumero(c) ? "0.01" : null, maxlength: "200", list: c === "ATIVO_QR_CODE" ? "svdlAtivos" : null, autocomplete: "off" });
      const v = s && s.dados ? s.dados[c] : "";
      inp.value = v === undefined || v === null ? (c === "STATUS" ? "Ativo" : "") : v;
      if (c === t.principal) inp.required = true;
      grid.appendChild(el("label", { class: "f-field" + (c === "OBSERVACOES" || c === "SUPRIMENTOS" ? " f-span" : "") }, [el("span", { text: rotulo(c) + (c === t.principal ? " *" : "") }), inp]));
    });
    box.appendChild(grid);
    renderSegredosEArquivos();
    setMsg($("svEdMsg"), "");
    $("btnSvExcluir").hidden = !(s && ehGestor());
    $("dlgServico").showModal();
  }
  function renderSegredosEArquivos() {
    const t = tipoDe(st.tipoEd), s = st.ed, box = $("svExtras");
    box.textContent = "";
    t.campos.filter(ehSegredo).forEach((c) => {
      const tem = !!(s && s.segredos && s.segredos[c]);
      const pendente = !!(s && s.segredosSigati && s.segredosSigati[c]);
      const mostra = el("code", { class: "sv-senha", text: tem ? "••••••••" : pendente ? "(no SigaTI, falta migrar)" : "(não cadastrada)" });
      const linha = el("div", { class: "sv-seg" }, [el("span", { class: "sv-seg-r", text: rotulo(c) }), mostra]);
      if (tem && podeSenha()) {
        const ver = el("button", { type: "button", class: "lnk-btn", text: "Revelar" });
        ver.addEventListener("click", async () => {
          ver.disabled = true;
          try {
            const j = await pedirSegredo(estado, roboUrl, { op: "revelar", empresaId: st.empresaId, colecao: "servicos", docId: s.id, campo: c });
            mostra.textContent = j.valor;
            const cp = el("button", { type: "button", class: "lnk-btn", text: "Copiar" });
            cp.addEventListener("click", () => navigator.clipboard && navigator.clipboard.writeText(j.valor));
            ver.replaceWith(cp);
            setTimeout(() => { mostra.textContent = "••••••••"; }, 30000);
          } catch (err) { setMsg($("svEdMsg"), err.message, true); ver.disabled = false; }
        });
        linha.appendChild(ver);
      }
      const nova = el("input", { type: "password", autocomplete: "new-password", placeholder: tem ? "Nova senha (deixe vazio para manter)" : "Senha", "aria-label": "Nova " + rotulo(c), class: "sv-nova" });
      nova.addEventListener("input", () => { st.novos[c] = nova.value; });
      linha.appendChild(nova);
      box.appendChild(linha);
    });
    t.campos.filter(ehArquivo).forEach((c) => {
      const lista = el("div", { class: "anx-lista" });
      ((s && s.arquivos && s.arquivos[c]) || []).forEach((a) => {
        const b = el("button", { type: "button", class: "pill-btn btn-ghost", text: "📄 " + a.nome });
        b.addEventListener("click", () => baixar(s.id, a).catch((err) => setMsg($("svEdMsg"), err.message, true)));
        lista.appendChild(b);
      });
      const leg = s && s.legadoArquivos && s.legadoArquivos[c];
      if (leg) String(leg).split(/[\s,;|]+/).filter((u) => /^https?:\/\//.test(u)).forEach((u, i) => lista.appendChild(el("a", { href: u, target: "_blank", rel: "noopener", class: "pill-btn btn-ghost", text: "SigaTI " + (i + 1) })));
      const inp = el("input", { type: "file", multiple: c === "ARQUIVOS_CONFIG_URLS" ? true : null, "aria-label": "Anexar " + rotulo(c) });
      inp.addEventListener("change", () => { st.novosArq = st.novosArq || {}; st.novosArq[c] = [...inp.files]; });
      box.appendChild(el("div", { class: "sv-arq" }, [el("span", { class: "sv-seg-r", text: rotulo(c) }), lista, inp]));
    });
  }
  async function salvar(e) {
    e.preventDefault();
    const t = tipoDe(st.tipoEd), msg = $("svEdMsg"), btn = $("btnSvSalvar");
    const dados = {};
    t.campos.filter((c) => !ehSegredo(c) && !ehArquivo(c)).forEach((c) => { const v = $("sv_" + c).value.trim(); dados[c] = ehNumero(c) ? (v === "" ? null : Number(v)) : v; });
    if (!dados[t.principal]) return setMsg(msg, "Preencha " + rotulo(t.principal) + ".", true);
    const id = st.ed ? st.ed.id : (t.id + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    btn.disabled = true;
    try {
      await setDoc(doc(col("servicos"), id), Object.assign({ tipo: t.id, dados, status: dados.STATUS || "Ativo", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, st.ed ? {} : { origem: "apis", criadoEm: serverTimestamp() }), { merge: true });
      const senhas = Object.entries(st.novos || {}).filter(([, v]) => v);
      for (const [c, v] of senhas) { setMsg(msg, "Guardando a senha cifrada..."); await pedirSegredo(estado, roboUrl, { op: "gravar", empresaId: st.empresaId, colecao: "servicos", docId: id, campo: c, valor: v }); }
      const arqs = Object.entries(st.novosArq || {});
      if (arqs.length) {
        const atual = Object.assign({}, (st.ed && st.ed.arquivos) || {});
        for (const [c, files] of arqs) {
          for (const f of files) {
            if (f.size > 10 * 1024 * 1024) throw new Error(f.name + " é maior que 10 MB.");
            setMsg(msg, "Enviando " + f.name + "...");
            const j = await anexo({ op: "enviar", servicoId: id, nome: f.name, tipo: f.type || "application/octet-stream", dados: await lerBase64(f) });
            atual[c] = (c === "ARQUIVOS_CONFIG_URLS" ? (atual[c] || []) : []).concat([j.anexo]);
          }
        }
        await setDoc(doc(col("servicos"), id), { arquivos: atual, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, { merge: true });
      }
      st.novos = {}; st.novosArq = {};
      $("dlgServico").close();
      setMsg($("svMsg"), dados[t.principal] + " salvo.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }
  async function excluir() {
    const s = st.ed, btn = $("btnSvExcluir");
    if (!s) return;
    if (btn.dataset.confirmar !== "1") { btn.dataset.confirmar = "1"; btn.textContent = "Confirmar exclusão"; setMsg($("svEdMsg"), "Excluir apaga o cadastro e a senha guardada. Para guardar o histórico, mude a situação para Inativo.", true); setTimeout(() => { btn.dataset.confirmar = ""; btn.textContent = "Excluir"; }, 6000); return; }
    try { await deleteDoc(doc(col("servicos"), s.id)); $("dlgServico").close(); setMsg($("svMsg"), "Cadastro excluído."); }
    catch (err) { setMsg($("svEdMsg"), "Não foi possível excluir: " + (err.code || err.message), true); }
  }

  /* ---------- importação e migração ---------- */
  function carregarXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((ok, erro) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"; s.onload = () => (window.XLSX ? ok(window.XLSX) : erro(new Error("Leitor indisponível."))); s.onerror = () => erro(new Error("Não foi possível carregar o leitor de planilha.")); document.head.appendChild(s); });
  }
  function abrirImportacao() { st.importar = null; $("svImpArquivo").value = ""; $("svImpResumo").textContent = ""; $("btnSvImp").disabled = true; setMsg($("svImpMsg"), "");
    const sel = $("svImpEmpresa"); sel.textContent = "";
    if (estado.admin) { sel.appendChild(el("option", { value: "", text: "Escolha a empresa" })); st.empresas.forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome }))); }
    else sel.appendChild(el("option", { value: st.empresaId, text: nomeEmpresa(st.empresaId) }));
    $("dlgSvImportar").showModal(); }
  async function lerImportacao() {
    const arq = $("svImpArquivo").files[0], msg = $("svImpMsg");
    st.importar = null; $("btnSvImp").disabled = true; $("svImpResumo").textContent = "";
    if (!arq) return;
    try {
      const XLSX = await carregarXlsx();
      const wb = XLSX.read(await arq.arrayBuffer(), { type: "array" });
      const todos = [];
      TIPOS.forEach((t) => {
        const nome = wb.SheetNames.find((n) => normalizar(n) === normalizar(t.aba));
        if (!nome) return;
        const itens = lerAbaServicos(t.id, XLSX.utils.sheet_to_json(wb.Sheets[nome], { defval: "", raw: true }));
        todos.push(...itens);
        $("svImpResumo").appendChild(el("p", {}, [el("b", { text: t.titulo + ": " }), itens.length + " (" + itens.filter((i) => Object.keys(i.segredosSigati).length).length + " com senha)"]));
      });
      if (!todos.length) throw new Error("Nenhuma aba DB_Servicos_* encontrada no arquivo.");
      st.importar = todos;
      $("btnSvImp").disabled = !$("svImpEmpresa").value;
      setMsg(msg, "As senhas chegam cifradas do jeito do SigaTI; depois use \"Migrar senhas do SigaTI\".");
    } catch (err) { setMsg(msg, err.message, true); }
  }
  async function confirmarImportacao() {
    const itens = st.importar || [], destino = $("svImpEmpresa").value;
    if (!destino) return setMsg($("svImpMsg"), "Escolha a empresa que vai receber os serviços.", true);
    $("btnSvImp").disabled = true;
    try {
      for (let i = 0; i < itens.length; i += 400) {
        const lote = writeBatch(db);
        itens.slice(i, i + 400).forEach((it) => {
          const d = { tipo: it.tipo, dados: it.dados, status: it.dados.STATUS, codigoSigati: it.codigoSigati, origem: "sigati", atualizadoEm: serverTimestamp(), atualizadoPor: estado.email, importadoEm: serverTimestamp() };
          if (Object.keys(it.segredosSigati).length) d.segredosSigati = it.segredosSigati;
          if (Object.keys(it.legadoArquivos).length) d.legadoArquivos = it.legadoArquivos;
          lote.set(doc(collection(db, "empresas", destino, "servicos"), it.id), d, { merge: true });
        });
        await lote.commit();
      }
      $("dlgSvImportar").close();
      if (destino !== st.empresaId) trocarEmpresa(destino);
      setMsg($("svMsg"), itens.length + " serviços importados em " + nomeEmpresa(destino) + ".");
    } catch (err) { setMsg($("svImpMsg"), "A importação parou: " + (err.code || err.message), true); $("btnSvImp").disabled = false; }
  }
  async function migrar() {
    const grupos = [["servicos", st.servicos.filter((s) => s.segredosSigati && Object.keys(s.segredosSigati).length).map((s) => s.id)],
      ["ativos", st.ativos.filter((a) => a.segredosSigati && Object.keys(a.segredosSigati).length).map((a) => a.id)]];
    let ok = 0; const falhas = [];
    try {
      for (const [colecao, ids] of grupos) {
        for (let i = 0; i < ids.length; i += 40) {
          setMsg($("svMsg"), "Migrando senhas (" + colecao + ")...");
          const j = await pedirSegredo(estado, roboUrl, { op: "migrar", empresaId: st.empresaId, colecao, ids: ids.slice(i, i + 40) });
          ok += j.migrados || 0; falhas.push(...(j.falhas || []));
        }
      }
      setMsg($("svMsg"), ok + " senhas migradas e cifradas com a chave do APIS." + (falhas.length ? " Falharam " + falhas.length + ": " + falhas.slice(0, 3).join("; ") : ""), !!falhas.length);
    } catch (err) { setMsg($("svMsg"), "A migração parou: " + err.message, true); }
  }

  function trocarEmpresa(id) {
    st.empresaId = id; $("svEmpresa").value = id;
    try { localStorage.setItem("axia-inv-empresa", id); } catch (e) {}
    setMsg($("svMsg"), "");
    escutar(); render();
  }
  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    $("svEmpresa").addEventListener("change", () => trocarEmpresa($("svEmpresa").value));
    $("svImpEmpresa").addEventListener("change", () => { $("btnSvImp").disabled = !(st.importar && $("svImpEmpresa").value); });
    $("svAcDestino").addEventListener("change", () => { $("btnSvAc").disabled = !$("svAcDestino").value; });
    $("btnSvAc").addEventListener("click", confirmarAcao);
    $("formServico").addEventListener("submit", salvar);
    $("btnSvExcluir").addEventListener("click", excluir);
    $("svImpArquivo").addEventListener("change", lerImportacao);
    $("btnSvImp").addEventListener("click", confirmarImportacao);
    ["dlgServico", "dlgSvImportar", "dlgSvAcao"].forEach((id) => $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close())));
  }
  return { entrar, sair };
}
