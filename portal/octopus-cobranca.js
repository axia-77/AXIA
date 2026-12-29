// OCTOPUS, etapa O5a (29/12/2026): régua de cobrança e Pix copia e cola. Não usa banco nem envia nada sozinho.
//
//   octopus/axia/config/cobranca -> { pixTipo, pixChave (normalizada), pixNome, pixCidade, antes: dias, depois: [dias], textoAntes, textoDia, textoDepois }
//   lancamentos/{id}.cobrancas -> [{ passo (dias em relação ao vencimento: -3, 0, 7), venc, em, como: "enviada" | "dispensada" }]
// O passo guarda o vencimento: se a data da conta mudar, a régua recomeça sozinha.
// O Pix é o estático do Banco Central, com o valor da conta. O pagamento não dá baixa sozinho: isso depende da API do banco (O5b).
// Este arquivo é público: a chave Pix fica só no banco de dados.

export const PADRAO = {
  pixTipo: "cnpj", pixChave: "", pixNome: "", pixCidade: "", antes: 3, depois: [1, 7, 15],
  textoAntes: "Olá, {nome}! Passando para lembrar que {descricao}, no valor de {valor}, vence em {vencimento}.\n\nPix copia e cola:\n{pix}\n\nQualquer dúvida, estou à disposição.\nAxia Suporte PME",
  textoDia: "Olá, {nome}! Hoje é o vencimento de {descricao}, no valor de {valor}.\n\nPix copia e cola:\n{pix}\n\nSe já pagou, por favor desconsidere.\nAxia Suporte PME",
  textoDepois: "Olá, {nome}! Ainda não identifiquei o pagamento de {descricao}, no valor de {valor}, que venceu em {vencimento}.\n\nPix copia e cola:\n{pix}\n\nSe já pagou, por favor me envie o comprovante. Se precisar combinar outra data, me avise.\nAxia Suporte PME"
};
export const TIPOS_PIX = { cnpj: "CNPJ", cpf: "CPF", email: "E-mail", telefone: "Celular", aleatoria: "Chave aleatória" };

/* ---------- Pix (funções puras) ---------- */
export function crc16(t) { let c = 0xFFFF; for (let i = 0; i < t.length; i++) { c ^= t.charCodeAt(i) << 8; for (let b = 0; b < 8; b++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; } return c.toString(16).toUpperCase().padStart(4, "0"); }
const ascii = (t, n) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .-]/g, " ").replace(/\s+/g, " ").trim().slice(0, n).trim();
/** Código "copia e cola" estático. valor 0 = o pagador digita. */
export function codigoPix({ chave, nome, cidade, valor, txid }) {
  const f = (id, v) => id + String(v.length).padStart(2, "0") + v;
  const s = f("00", "01") + f("26", f("00", "br.gov.bcb.pix") + f("01", chave)) + f("52", "0000") + f("53", "986") + (valor ? f("54", Number(valor).toFixed(2)) : "") + f("58", "BR") + f("59", ascii(nome, 25)) + f("60", ascii(cidade, 15)) + f("62", f("05", String(txid || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***")) + "6304";
  return s + crc16(s);
}
/** Chave no formato do Banco Central, ou null se inválida. */
export function normalizarChave(tipo, t, documentoValido) {
  const s = String(t || "").trim();
  if (tipo === "cnpj" || tipo === "cpf") { const d = s.toUpperCase().replace(/[^A-Z0-9]/g, ""); return documentoValido(d, tipo === "cnpj" ? "PJ" : "PF") ? d : null; }
  if (tipo === "email") return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) && s.length <= 77 ? s.toLowerCase() : null;
  if (tipo === "telefone") { let d = s.replace(/\D/g, ""); if (d.length > 11 && d.startsWith("55")) d = d.slice(2); return /^[1-9]\d9\d{8}$/.test(d) ? "+55" + d : null; }
  return /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s) ? s.toLowerCase() : null;
}

/* ---------- régua (funções puras) ---------- */
export const diasEntre = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
export function lerDias(t) { const l = String(t || "").split(/[,;\s]+/).filter(Boolean).map(Number); return l.every((n) => Number.isInteger(n) && n >= 1 && n <= 365) ? [...new Set(l)].sort((a, b) => a - b) : null; }
/** Passo da régua que vale hoje, ou null: ainda não chegou a hora, ou este passo já foi enviado ou dispensado. */
export function passoPendente(l, c, hoje) {
  if (l.tipo !== "receber" || l.situacao !== "aberto") return null;
  const d = diasEntre(l.vencimento, hoje), passos = (c.antes ? [-c.antes] : []).concat(0, c.depois || []), p = passos.filter((x) => x <= d).pop();
  return p === undefined || (l.cobrancas || []).some((x) => x.venc === l.vencimento && x.passo >= p) ? null : p;
}
/** Troca as variáveis; sem Pix configurado, tira a linha do código e o título dela. */
export function montarTexto(modelo, v) {
  let t = String(modelo || "");
  if (!v.pix) t = t.replace(/^.*pix.*:\s*\n(?=.*\{pix\})/gim, "").replace(/^.*\{pix\}.*\n?/gm, "");
  if (!v.nome) t = t.replace(/,? *\{nome\}/g, "");
  return t.replace(/\{(\w+)\}/g, (m, k) => (v[k] === undefined ? m : v[k])).replace(/\n{3,}/g, "\n\n").trim();
}

export function criarCobranca(h) {
  const { db, fs, el, $, setMsg, st, col, moeda, nomeEnt, whats, botao, carimbo, falha, etiqueta, dupla, vazio, documentoValido, formatarDoc, formatarTel, render } = h;
  const { doc, setDoc, runTransaction } = fs;
  const hoje = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const br = (i) => (i ? i.split("-").reverse().join("/") : "");
  const cfg = () => Object.assign({}, PADRAO, st.config.find((c) => c.id === "cobranca") || {});
  const rotulo = (p) => (p < 0 ? "Lembrete" : p === 0 ? "Vencimento" : "Cobrança de " + p + (p === 1 ? " dia" : " dias"));
  let atual = null; // { l, passo }

  const fila = () => { if (!st.carregou.config) return []; const c = cfg(), h0 = hoje(); return st.abertos.map((l) => ({ l, passo: passoPendente(l, c, h0) })).filter((x) => x.passo !== null).sort((a, b) => (a.l.vencimento < b.l.vencimento ? -1 : 1)); };
  function contato(l) { const e = st.entidades.find((x) => x.id === l.entidadeId) || {}, ks = e.contatos || [], k = ks.find((x) => x.financeiro) || ks.find((x) => x.principal) || {}; return { nome: String(k.nome || "").split(" ")[0], empresa: nomeEnt(e) || l.entidadeNome || "", telefone: k.telefone || e.telefone || "", email: k.email || e.email || "" }; }
  function pixDe(l) { const c = cfg(); return c.pixChave && c.pixNome && c.pixCidade ? codigoPix({ chave: c.pixChave, nome: c.pixNome, cidade: c.pixCidade, valor: l.valor, txid: "AXIA" + String(l.id).replace(/[^A-Za-z0-9]/g, "").slice(-21) }) : ""; }

  function renderFila(box) {
    const itens = fila(), c = cfg();
    if (!c.pixChave && st.carregou.config) box.appendChild(el("p", { class: "msg err", text: "Cadastre a chave Pix em Dados da Axia para o código ir junto na mensagem." }));
    if (!itens.length) return box.appendChild(vazio("Nenhuma cobrança para enviar hoje", "Os lembretes aparecem aqui " + (c.antes ? c.antes + " dia(s) antes, " : "") + "no vencimento" + (c.depois.length ? " e " + c.depois.join(", ") + " dia(s) depois." : ".")));
    const tb = el("tbody");
    itens.forEach(({ l, passo }) => { const tr = el("tr", { class: "iv-linha" }, [dupla(contato(l).empresa || "Sem cadastro", l.descricao), dupla(br(l.vencimento), ""), el("td", { class: "num" }, [el("b", { text: moeda(l.valor) })]), el("td", {}, [etiqueta(rotulo(passo), passo > 0 ? "b-fora" : "b-lento")]), el("td", { class: "oc-acoes" }, [botao("Enviar", "lnk-btn", () => abrir(l)), botao("Dispensar", "lnk-btn", () => marcar(l, passo, "dispensada"))])]); tr.addEventListener("click", () => abrir(l)); tb.appendChild(tr); });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table oc-tabela" }, [el("thead", {}, [el("tr", {}, ["Cliente", "Vencimento", "Valor", "Etapa", "Ações"].map((t) => el("th", { text: t })))]), tb])]));
    box.appendChild(el("p", { class: "muted small", text: "Nada é enviado sozinho: você revisa, envia e marca como enviada. Cada etapa aparece uma vez." }));
  }

  /** Abre a cobrança de uma conta, mesmo fora da régua. */
  function abrir(l) {
    const c = cfg(), h0 = hoje(), d = diasEntre(l.vencimento, h0), k = contato(l), p = passoPendente(l, c, h0), pix = pixDe(l);
    atual = { l, k, passo: p === null ? d : p };
    $("fkTitulo").textContent = d > 0 ? "Cobrar " + (k.empresa || "cliente") : "Lembrar " + (k.empresa || "cliente");
    $("fkDesc").textContent = l.descricao + " · " + moeda(l.valor) + " · " + (d > 0 ? "venceu" : "vence") + " em " + br(l.vencimento);
    $("fk_texto").value = montarTexto(d > 0 ? c.textoDepois : d === 0 ? c.textoDia : c.textoAntes, { nome: k.nome, empresa: k.empresa, descricao: l.descricao, valor: moeda(l.valor), vencimento: br(l.vencimento), dias: String(Math.abs(d)), pix });
    $("fkBoxPix").hidden = !pix; $("fk_pix").value = pix; $("fkQr").textContent = "";
    if (pix) desenharQr(pix, l.id);
    const hist = $("fkHist"); hist.textContent = ""; (l.cobrancas || []).slice().reverse().forEach((x) => hist.appendChild(el("li", { text: br(x.em) + ": " + rotulo(x.passo).toLowerCase() + " " + x.como })));
    $("fkBoxHist").hidden = !(l.cobrancas || []).length;
    links(); setMsg($("fkMsg"), k.telefone || k.email ? "" : "Este cliente não tem telefone nem e-mail no cadastro.", true);
    $("dlgOcCobranca").showModal();
  }
  function links() {
    const { l, k } = atual, t = $("fk_texto").value, w = whats(k.telefone, t), a = $("fkWhats"), m = $("fkMail");
    a.hidden = !w; if (w) a.href = w; else a.removeAttribute("href");
    m.hidden = !k.email; if (k.email) m.href = "mailto:" + encodeURIComponent(k.email) + "?subject=" + encodeURIComponent("Axia Suporte PME: " + l.descricao) + "&body=" + encodeURIComponent(t); else m.removeAttribute("href");
  }
  function desenharQr(texto, id) {
    const pronto = window.qrcode ? Promise.resolve() : new Promise((ok, erro) => { const s = document.createElement("script"); s.src = "/portal/vendor/qrcode.js"; s.onload = ok; s.onerror = () => erro(new Error("sem gerador")); document.head.appendChild(s); });
    pronto.then(() => {
      if (!atual || atual.l.id !== id) return;
      const q = window.qrcode(0, "M"); q.addData(texto); q.make();
      const n = q.getModuleCount(), e = 5, cv = el("canvas", { width: String((n + 8) * e), height: String((n + 8) * e), role: "img", "aria-label": "QR code do Pix" }), x = cv.getContext("2d");
      x.fillStyle = "#FFF"; x.fillRect(0, 0, cv.width, cv.height); x.fillStyle = "#000";
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (q.isDark(i, j)) x.fillRect((j + 4) * e, (i + 4) * e, e, e);
      $("fkQr").textContent = ""; $("fkQr").appendChild(cv);
    }).catch(() => { $("fkQr").textContent = "QR indisponível agora. Use o código."; });
  }
  async function marcar(l, passo, como) {
    try {
      await runTransaction(db, async (tx) => { const r = doc(col("lancamentos"), l.id), s = await tx.get(r); if (!s.exists()) throw new Error("a conta não existe mais"); tx.set(r, Object.assign({ cobrancas: (s.data().cobrancas || []).concat({ passo, venc: l.vencimento, em: hoje(), como }) }, carimbo(false)), { merge: true }); });
      if ($("dlgOcCobranca").open) $("dlgOcCobranca").close();
      setMsg($("ocMsg"), "Cobrança de " + l.descricao + " " + como + ".");
    } catch (err) { setMsg($("dlgOcCobranca").open ? $("fkMsg") : $("ocMsg"), falha("registrar", err), true); }
  }
  async function copiar(campo) { const i = $(campo); try { await navigator.clipboard.writeText(i.value); setMsg($("fkMsg"), "Copiado."); } catch (e) { i.focus(); i.select(); setMsg($("fkMsg"), "Selecionei o texto: use Ctrl+C para copiar."); } }

  /* ---------- configuração ---------- */
  function renderConfig(box) {
    if (!st.carregou.config) return;
    const c = cfg(), emp = st.config.find((x) => x.id === "empresa") || {}, v = {}, msg = el("p", { class: "msg", role: "status" }), f = el("form", { class: "p-card", id: "formCobranca", novalidate: true });
    const campo = (k, rot, n, val, cls) => { n.value = val === undefined || val === null ? "" : val; v[k] = n; return el("label", { class: "f-field" + (cls || "") }, [el("span", { text: rot }), n]); };
    const inp = (a) => el("input", Object.assign({ type: "text", maxlength: "80", autocomplete: "off" }, a || {})), txt = () => el("textarea", { rows: "7", maxlength: "1500" });
    const mostra = c.pixTipo === "cnpj" || c.pixTipo === "cpf" ? formatarDoc(c.pixChave) : c.pixTipo === "telefone" ? formatarTel(c.pixChave) : c.pixChave;
    f.append(el("h2", { text: "Cobrança e Pix" }), el("p", { class: "muted small", text: "A chave fica só no seu banco de dados. O código Pix sai com o valor da conta, mas a baixa continua manual." }),
      el("div", { class: "f-grid" }, [campo("pixTipo", "Tipo da chave Pix", el("select", {}, Object.entries(TIPOS_PIX).map(([a, t]) => el("option", { value: a, text: t }))), c.pixTipo), campo("pixChave", "Chave Pix (vazio = sem Pix)", inp(), mostra), campo("pixNome", "Nome do recebedor (até 25 letras)", inp({ maxlength: "25" }), c.pixNome || ascii(emp.razao, 25)), campo("pixCidade", "Cidade do recebedor (até 15 letras)", inp({ maxlength: "15" }), c.pixCidade),
        campo("antes", "Lembrar antes do vencimento (dias, 0 = não)", inp({ type: "number", min: "0", max: "60" }), c.antes), campo("depois", "Cobrar depois do vencimento (dias)", inp({ placeholder: "1, 7, 15" }), c.depois.join(", ")),
        campo("textoAntes", "Mensagem antes do vencimento", txt(), c.textoAntes, " f-span"), campo("textoDia", "Mensagem no dia", txt(), c.textoDia, " f-span"), campo("textoDepois", "Mensagem de atraso", txt(), c.textoDepois, " f-span")]),
      el("p", { class: "muted small", text: "Nas mensagens: {nome}, {empresa}, {descricao}, {valor}, {vencimento}, {dias} e {pix}." }),
      el("div", { class: "row-btns" }, [el("button", { type: "submit", class: "pill-btn btn-primary", text: "Salvar cobrança" })]), msg);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const g = (k) => v[k].value.trim(), d = { pixTipo: g("pixTipo"), pixChave: "", pixNome: ascii(g("pixNome"), 25), pixCidade: ascii(g("pixCidade"), 15), antes: Number(g("antes") || 0), depois: lerDias(g("depois")), textoAntes: g("textoAntes") || PADRAO.textoAntes, textoDia: g("textoDia") || PADRAO.textoDia, textoDepois: g("textoDepois") || PADRAO.textoDepois };
      if (g("pixChave")) {
        d.pixChave = normalizarChave(d.pixTipo, g("pixChave"), documentoValido);
        if (!d.pixChave) return setMsg(msg, "A chave não confere com o tipo " + TIPOS_PIX[d.pixTipo] + ".", true);
        if (!d.pixNome || !d.pixCidade) return setMsg(msg, "Informe o nome e a cidade do recebedor.", true);
      }
      if (!Number.isInteger(d.antes) || d.antes < 0 || d.antes > 60) return setMsg(msg, "Os dias antes vão de 0 a 60.", true);
      if (!d.depois) return setMsg(msg, "Nos dias depois, use números separados por vírgula, como 1, 7, 15.", true);
      try { await setDoc(doc(col("config"), "cobranca"), Object.assign(d, carimbo(false)), { merge: true }); setMsg(msg, ""); setMsg($("ocMsg"), "Cobrança salva."); if (document.activeElement) document.activeElement.blur(); render(); }
      catch (err) { setMsg(msg, falha("salvar", err), true); }
    });
    box.appendChild(f);
  }

  function ligarEventos() {
    $("fk_texto").addEventListener("input", links);
    $("formOcCobranca").addEventListener("submit", (e) => { e.preventDefault(); if (atual) marcar(atual.l, atual.passo, "enviada"); });
    $("btnFkCopiar").addEventListener("click", () => copiar("fk_texto")); $("btnFkPix").addEventListener("click", () => copiar("fk_pix"));
    ["fkWhats", "fkMail"].forEach((i) => $(i).addEventListener("click", () => setMsg($("fkMsg"), "Depois de enviar, clique em Marcar como enviada.")));
    $("dlgOcCobranca").querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $("dlgOcCobranca").close()));
  }
  return { fila, renderFila, renderConfig, abrir, ligarEventos };
}
