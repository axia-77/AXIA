// APIS: módulo de Inventário de ativos de TI (Fase 1 da migração do SigaTI para o APIS).
//
// Firestore:
//   empresas/{e}/ativos/{id}  -> { qr, nome, tipo, marca, modelo, numSerie, unidadeId, unidadeNome, setor, responsavel,
//                                 localFisico, fornecedor, dataCompra (AAAA-MM-DD), valorCompra, garantiaAte, status,
//                                 imei1, imei2, processador, memoriaRam, armazenamentoTipo, armazenamentoCapacidade,
//                                 outrosDispositivos, so, producao, macAddress, enderecoIp, portaExterna, portaInterna,
//                                 firmware, qtdCameras, observacoes, fotos: [anexo], nf: anexo | null,
//                                 legado: { fotos: [url], nf: url, temCredenciais } (vindo do SigaTI),
//                                 origem: "apis" | "sigati", criadoEm, criadoPor, atualizadoEm, atualizadoPor }
//     /eventos/{id}           -> { tipo: "criado" | "editado" | "status" | "foto" | "importado", texto, por, nome, quando }
//   empresas/{e}/inventarioConfig/listas      -> { tipos, marcas, fornecedores, setores, responsaveis, sos, producao, prefixoQr }
//   empresas/{e}/inventarioConfig/depreciacao -> { regras: { [tipoNormalizado]: { tipo, vidaUtil, residualPct, residualFixo, aplica } } }
// Fotos e nota fiscal: arquivos privados no Google Drive, pelo robô Axia Monitor (acao "anexo", alvo "ativo").
// O id do documento é o QR code com "/" e caracteres estranhos trocados por "_" (o QR original fica em "qr").

import { ouvir, podeUnidade, erroUnidade } from "./unidade.js?v=20261228c";
const STATUS = ["Ativo", "Disponível", "Em manutenção", "Inativo", "Descartado"];
const STATUS_CLASSE = { "Ativo": "b-ok", "Disponível": "b-sem-dados", "Em manutenção": "b-lento", "Inativo": "b-sem-dados", "Descartado": "b-fora" };
const LISTAS = { tipos: "Tipos", marcas: "Marcas", fornecedores: "Fornecedores", setores: "Setores", responsaveis: "Responsáveis", sos: "Sistemas operacionais", producao: "Softwares" };
const VIDA_PADRAO = 5;
const MAX_ANEXO = 10 * 1024 * 1024;
const BASE_LINK = "https://www.axiasuporte.com.br/apis/#inventario?qr=";
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";

/* ============================================================
 * Funções puras (testáveis)
 * ============================================================ */
export function normalizar(t) {
  return String(t || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}
/** Grupo de campos técnicos pelo tipo do ativo (mesma regra do SigaTI). */
export function classeTipo(tipo) {
  const t = normalizar(tipo);
  if (t === "celular" || t.includes("smartphone") || t.includes("tablet")) return "celular";
  if (["cpu", "desktop", "notebook", "servidor", "computador", "all in one"].includes(t) || t.includes("notebook") || t.includes("servidor")) return "computador";
  if (t.includes("dvr") || t.includes("nvr") || (t.includes("camera") && t.includes("ip"))) return "cftv";
  return "outro";
}
export function idDoQr(qr) {
  return String(qr || "").trim().replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "";
}
/** Status do SigaTI ("Em Manutenção") → status do APIS ("Em manutenção"). */
export function status(v) {
  const n = normalizar(v);
  return STATUS.find((s) => normalizar(s) === n) || (n ? "Ativo" : "Ativo");
}
export function numero(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return isFinite(v) ? v : 0;
  let s = String(v).replace(/[R$\s]/g, "");
  if (s.includes(",") && s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return isFinite(n) ? n : 0;
}
/** Data em AAAA-MM-DD a partir de Date, número de série do Excel, "dd/mm/aaaa" ou "aaaa-mm-dd". */
export function dataIso(v) {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof Date) {
    if (isNaN(v)) return "";
    const t = new Date(v.getTime());
    if (t.getHours() >= 12) t.setDate(t.getDate() + 1); // datas lidas como meia-noite local, às vezes com segundos a menos
    return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
  }
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date((Math.round(v) - 25569) * 86400000).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const ano = m[3].length === 2 ? "20" + m[3] : m[3];
    return ano + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
  }
  const d = new Date(s);
  return isNaN(d) ? "" : d.toISOString().slice(0, 10);
}
/** Depreciação linear com valor residual (mesma conta do SigaTI). */
export function calcularDepreciacao(ativo, regra, hoje) {
  const valor = numero(ativo.valorCompra);
  const vida = regra && Number(regra.vidaUtil) > 0 ? Number(regra.vidaUtil) : VIDA_PADRAO;
  const aplica = !regra || regra.aplica !== false;
  const ini = ativo.dataCompra ? new Date(ativo.dataCompra + "T12:00:00") : null;
  const ref = hoje || new Date();
  const idade = ini && !isNaN(ini) ? Math.max(0, (ref - ini) / (365.25 * 86400000)) : null;
  let dep = 0, atual = valor, pct = 0;
  if (valor > 0 && idade !== null) {
    pct = idade / vida;
    if (aplica) {
      const residual = Math.min(valor, Math.max(Number(regra && regra.residualFixo) || 0, valor * ((Number(regra && regra.residualPct) || 0) / 100)));
      dep = (valor - residual) * Math.min(1, pct);
    }
    atual = Math.max(0, valor - dep);
  }
  return {
    valorCompra: valor, idadeAnos: idade, vidaUtil: vida, depreciacao: dep, valorAtual: atual, percentualVida: pct,
    renovar: pct >= 1 && valor > 0, quaseRenovar: pct >= 0.8 && pct < 1 && valor > 0
  };
}
/** Colunas da planilha (as mesmas do SigaTI, para importar a exportação de lá ou a aba DB_Ativos). */
export const COLUNAS = [
  ["QR_CODE", "qr"], ["NOME", "nome"], ["TIPO", "tipo"], ["MARCA", "marca"], ["MODELO", "modelo"], ["NUM_SERIE", "numSerie"],
  ["UNIDADE", "unidadeNome"], ["SETOR", "setor"], ["RESPONSAVEL", "responsavel"], ["LOCAL_FISICO", "localFisico"],
  ["FORNECEDOR", "fornecedor"], ["DATA_COMPRA", "dataCompra"], ["VALOR_COMPRA", "valorCompra"], ["GARANTIA_ATE", "garantiaAte"],
  ["STATUS", "status"], ["IMEI_1", "imei1"], ["IMEI_2", "imei2"], ["PROCESSADOR", "processador"], ["MEMORIA_RAM", "memoriaRam"],
  ["ARMAZENAMENTO_TIPO", "armazenamentoTipo"], ["ARMAZENAMENTO_CAPACIDADE", "armazenamentoCapacidade"],
  ["OUTROS_DISPOSITIVOS", "outrosDispositivos"], ["SO", "so"], ["PRODUCAO", "producao"], ["MAC_ADDRESS", "macAddress"],
  ["OBSERVACOES", "observacoes"], ["ENDERECO_IP", "enderecoIp"], ["PORTA_EXTERNA", "portaExterna"], ["PORTA_INTERNA", "portaInterna"],
  ["FIRMWARE", "firmware"], ["QTD_DE_CAMERAS", "qtdCameras"]
];
const COLUNAS_LEGADO = { FOTO_1_URL: 0, FOTO_2_URL: 1, FOTO_3_URL: 2 };
const cabNorm = (c) => normalizar(c).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").toUpperCase();

/**
 * Converte as linhas da planilha (objetos { CABEÇALHO: valor }) em ativos.
 * Devolve { ativos, erros: [{ linha, erro }] }. Linhas sem QR e sem nome são ignoradas.
 */
/** Unidade de destino com as mesmas palavras do nome antigo ("Valpemec São José" = "Valpemec | São José"). Só vale se for uma só. */
export function acharUnidade(nome, unidades) {
  const palavras = (t) => normalizar(t).split(/[^a-z0-9]+/).filter(Boolean);
  const p = palavras(nome);
  if (!p.length) return null;
  const achadas = (unidades || []).filter((u) => { const d = new Set(palavras(u.nome)); return p.every((x) => d.has(x)); });
  return achadas.length === 1 ? achadas[0] : null;
}
export function lerLinhasPlanilha(linhas, unidades) {
  const porNome = new Map((unidades || []).map((u) => [normalizar(u.nome), u]));
  const ativos = [], erros = [], vistos = new Set();
  (linhas || []).forEach((bruta, i) => {
    const l = {};
    Object.keys(bruta).forEach((k) => { l[cabNorm(k)] = bruta[k]; });
    const qr = String(l.QR_CODE === undefined || l.QR_CODE === null ? "" : l.QR_CODE).trim();
    const nome = String(l.NOME || "").trim();
    if (!qr && !nome) return;
    const n = i + 2;
    if (!qr) { erros.push({ linha: n, erro: "Sem QR code (" + nome + ")" }); return; }
    const id = idDoQr(qr);
    if (vistos.has(id)) { erros.push({ linha: n, erro: "QR repetido na planilha: " + qr }); return; }
    vistos.add(id);
    const a = { qr };
    COLUNAS.forEach(([cab, campo]) => {
      if (campo === "qr") return;
      const v = l[cab];
      if (campo === "dataCompra" || campo === "garantiaAte") a[campo] = dataIso(v);
      else if (campo === "valorCompra") a[campo] = numero(v);
      else if (campo === "qtdCameras") a[campo] = v === "" || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v);
      else if (campo === "status") a[campo] = status(v);
      else a[campo] = v === null || v === undefined ? "" : String(v).trim();
    });
    const u = porNome.get(normalizar(a.unidadeNome));
    a.unidadeId = u ? u.id : "";
    if (u) a.unidadeNome = u.nome;
    const fotos = [];
    Object.keys(COLUNAS_LEGADO).forEach((c) => { if (l[c] && /^https?:\/\//i.test(String(l[c]))) fotos.push(String(l[c]).trim()); });
    const nf = l.NF_URL && /^https?:\/\//i.test(String(l.NF_URL)) ? String(l.NF_URL).trim() : "";
    const cred = String(l.CREDENCIAIS_ACESSO || "").trim();
    if (fotos.length || nf || cred) a.legado = { fotos, nf, temCredenciais: !!cred };
    // Credencial cifrada do SigaTI (aba DB_Ativos): vai como está e o robô converte na migração das senhas.
    if (/^(AES1|CRIPTO)::/.test(cred)) a.segredosSigati = { CREDENCIAIS_ACESSO: cred };
    ativos.push(a);
  });
  return { ativos, erros };
}

/* ============================================================
 * Módulo
 * ============================================================ */
export function criarInventario(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch } = fs;

  const st = {
    empresaId: "", empresas: [], iniciado: false, aba: "ativos", ativos: [], unsubs: [], unidades: [],
    listas: {}, regras: {}, filtro: { busca: "", unidade: "", tipo: "", status: "" }, selecionados: new Set(),
    edicao: null, novasFotos: [], novaNf: null, detalhe: null, importacao: null, previas: new Map(), pendenteQr: ""
  };
  const ehGestor = () => estado.admin || estado.master;
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const col = (nome) => collection(db, "empresas", st.empresaId, nome);
  const moeda = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
  const regraDo = (tipo) => st.regras[normalizar(tipo)] || null;

  /* ---------- robô (fotos e nota fiscal) ---------- */
  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "anexo", alvo: "ativo", idToken, empresaId: st.empresaId }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha ao processar o arquivo.");
    return j;
  }
  function lerBase64(arquivo) {
    return new Promise((ok, erro) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result).split(",")[1] || "");
      fr.onerror = () => erro(new Error("Não foi possível ler " + arquivo.name));
      fr.readAsDataURL(arquivo);
    });
  }
  async function reduzirImagem(arq) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(arq.type || "") || arq.size < 0.8 * 1024 * 1024) return arq;
    try {
      const bmp = await createImageBitmap(arq);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.8));
      if (!blob || blob.size >= arq.size) return arq;
      return new File([blob], arq.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch (e) {
      return arq;
    }
  }
  async function enviarArquivo(ativoId, arquivo) {
    const a = await reduzirImagem(arquivo);
    if (a.size > MAX_ANEXO) throw new Error(a.name + " é maior que 10 MB.");
    const j = await robo({ op: "enviar", ativoId, nome: a.name || "arquivo", tipo: a.type || "application/octet-stream", dados: await lerBase64(a) });
    return j.anexo;
  }
  function urlArquivo(ativoId, anexo) {
    if (!st.previas.has(anexo.id)) {
      const p = robo({ op: "baixar", ativoId, arquivoId: anexo.id }).then((j) => {
        const bin = atob(j.dados);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: j.tipo || anexo.tipo || "application/octet-stream" }));
      });
      p.catch(() => st.previas.delete(anexo.id));
      st.previas.set(anexo.id, p);
    }
    return st.previas.get(anexo.id);
  }
  function verImagem(url, nome) {
    let dlg = $("dlgImagem");
    if (!dlg) {
      dlg = el("dialog", { class: "p-dialog img-dlg", id: "dlgImagem", "aria-label": "Imagem" });
      document.body.appendChild(dlg);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg.textContent = "";
    const fechar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Fechar" });
    fechar.addEventListener("click", () => dlg.close());
    dlg.appendChild(el("img", { src: url, alt: nome || "Foto" }));
    dlg.appendChild(el("div", { class: "img-dlg-bar" }, [el("span", { class: "muted small", text: nome || "" }), el("div", { class: "row-btns" }, [fechar])]));
    dlg.showModal();
  }
  function miniatura(ativoId, anexo, aoRemover) {
    const fig = el("span", { class: "anx-item" }, [el("span", { class: "muted small", style: "padding:6px", text: "..." })]);
    urlArquivo(ativoId, anexo).then((url) => {
      fig.textContent = "";
      if (/^image\//i.test(anexo.tipo || "")) {
        const img = el("img", { src: url, alt: anexo.nome });
        img.addEventListener("click", () => verImagem(url, anexo.nome));
        fig.appendChild(img);
      } else {
        fig.appendChild(el("a", { href: url, download: anexo.nome, class: "lnk-btn", style: "padding:6px", text: "📄 " + anexo.nome }));
      }
      if (aoRemover) {
        const rm = el("button", { type: "button", class: "anx-rm", "aria-label": "Tirar " + anexo.nome, text: "×" });
        rm.addEventListener("click", aoRemover);
        fig.appendChild(rm);
      }
    }).catch(() => { fig.textContent = "📎"; fig.title = "Não foi possível carregar o arquivo"; });
    return fig;
  }

  /* ---------- entrada e saída ---------- */
  async function entrar(params) {
    params = params || {};
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-inv-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else {
        st.empresaId = estado.empresa.id;
      }
      escutar();
    }
    const selE = $("ivEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    document.querySelectorAll("#ivAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && st.aba === "regras") st.aba = "ativos";
    if (params.qr) st.pendenteQr = idDoQr(params.qr);
    render();
    abrirPendente();
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.iniciado = false;
    st.ativos = []; st.unidades = []; st.listas = {}; st.regras = {};
    st.selecionados.clear();
    st.previas.forEach((p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {}));
    st.previas.clear();
  }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.ativos = []; st.unidades = []; st.selecionados.clear();
    const erro = (err) => setMsg($("ivMsg"), "Não foi possível carregar o inventário: " + (err.code || err.message), true);
    setMsg($("ivMsg"), "Carregando...");
    st.unsubs.push(ouvir(fs, estado, col("ativos"), (snap) => {
      st.ativos = snap.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })))
        .sort((a, b) => String(a.qr).localeCompare(String(b.qr), "pt-BR", { numeric: true }));
      if ($("ivMsg").textContent === "Carregando...") setMsg($("ivMsg"), "");
      render();
      abrirPendente();
    }, erro));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "inventarioConfig", "listas"), (s) => {
      st.listas = s.exists() ? s.data() : {};
      render();
    }, () => {}));
    st.unsubs.push(onSnapshot(doc(db, "empresas", st.empresaId, "inventarioConfig", "depreciacao"), (s) => {
      st.regras = (s.exists() && s.data().regras) || {};
      render();
    }, () => {}));
    getDocs(col("unidades")).then((us) => {
      st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada" && podeUnidade(estado, u.id))
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      render();
    }).catch(() => {});
  }
  function abrirPendente() {
    if (!st.pendenteQr || !st.ativos.length) return;
    const a = st.ativos.find((x) => x.id === st.pendenteQr);
    if (a) { st.pendenteQr = ""; abrirDetalhe(a.id); }
  }

  /* ---------- tela ---------- */
  function render() {
    if (!st.iniciado) return;
    document.querySelectorAll("#ivAbas .cfg-tab").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    $("ivFiltros").hidden = st.aba !== "ativos";
    const box = $("ivConteudo");
    box.textContent = "";
    if (st.aba === "ativos") renderAtivos(box);
    else if (st.aba === "painel") renderPainel(box);
    else if (st.aba === "regras") renderRegras(box);
  }
  function preencherFiltros() {
    const sel = (id, itens, rotulo) => {
      const s = $(id), atual = s.value;
      s.textContent = "";
      s.appendChild(el("option", { value: "", text: rotulo }));
      itens.forEach((v) => s.appendChild(el("option", { value: v.v, text: v.t })));
      s.value = itens.some((v) => v.v === atual) ? atual : "";
    };
    const unidades = new Map();
    st.ativos.forEach((a) => { const k = a.unidadeId || "nome:" + (a.unidadeNome || ""); if (!unidades.has(k)) unidades.set(k, a.unidadeNome || "Sem unidade"); });
    sel("ivFUnidade", [...unidades].map(([v, t]) => ({ v, t })).sort((a, b) => a.t.localeCompare(b.t)), "Todas as unidades");
    const tipos = [...new Set(st.ativos.map((a) => a.tipo).filter(Boolean))].sort();
    sel("ivFTipo", tipos.map((t) => ({ v: t, t })), "Todos os tipos");
    sel("ivFStatus", STATUS.map((s) => ({ v: s, t: s })), "Todos os status");
  }
  function filtrados() {
    const f = st.filtro, b = normalizar(f.busca);
    return st.ativos.filter((a) => {
      if (f.unidade && (a.unidadeId || "nome:" + (a.unidadeNome || "")) !== f.unidade) return false;
      if (f.tipo && a.tipo !== f.tipo) return false;
      if (f.status && a.status !== f.status) return false;
      if (b) {
        const txt = normalizar([a.qr, a.nome, a.tipo, a.marca, a.modelo, a.numSerie, a.unidadeNome, a.setor, a.responsavel, a.localFisico,
          a.fornecedor, a.macAddress, a.enderecoIp, a.imei1, a.imei2, a.processador, a.so, a.observacoes].join(" "));
        if (!txt.includes(b)) return false;
      }
      return true;
    });
  }
  function kpi(rotulo, valor, sub) {
    return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: rotulo }), el("span", { class: "kpi-val", text: valor }), sub ? el("span", { class: "kpi-sub", text: sub }) : null]);
  }
  function renderAtivos(box) {
    preencherFiltros();
    const lista = filtrados();
    let compra = 0, atual = 0, renovar = 0;
    lista.forEach((a) => { const d = calcularDepreciacao(a, regraDo(a.tipo)); compra += d.valorCompra; atual += d.valorAtual; if (d.renovar) renovar++; });
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("ATIVOS", String(lista.length), lista.length === st.ativos.length ? "no inventário" : "de " + st.ativos.length + " no inventário"),
      kpi("EM MANUTENÇÃO", String(lista.filter((a) => a.status === "Em manutenção").length)),
      kpi("VALOR DE COMPRA", moeda(compra)),
      kpi("VALOR ATUAL", moeda(atual), renovar ? renovar + " para renovar" : "depreciação linear")
    ]));

    const barra = el("div", { class: "row-btns iv-barra" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo ativo" });
    novo.addEventListener("click", () => abrirEditor(null));
    const imp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Importar planilha" });
    imp.addEventListener("click", abrirImportacao);
    imp.hidden = !!estado.tiUnidades; // importação em massa só para quem vê todas as unidades
    const exp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar Excel" });
    exp.addEventListener("click", () => exportar(lista));
    const etq = el("button", { type: "button", class: "pill-btn btn-ghost", text: st.selecionados.size ? "Etiquetas (" + st.selecionados.size + ")" : "Etiquetas QR" });
    etq.addEventListener("click", () => imprimirEtiquetas(st.selecionados.size ? st.ativos.filter((a) => st.selecionados.has(a.id)) : lista));
    barra.append(novo, imp, exp, etq);
    if (estado.admin && st.empresas.length > 1 && lista.length) {
      const alvo = st.selecionados.size ? st.ativos.filter((a) => st.selecionados.has(a.id)) : lista;
      const mv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Mover para outra empresa (" + alvo.length + ")" });
      mv.addEventListener("click", () => abrirMover(alvo));
      barra.appendChild(mv);
    }
    box.appendChild(barra);

    if (!st.ativos.length) {
      box.appendChild(el("div", { class: "p-card" }, [
        el("h2", { text: "Nenhum ativo cadastrado" }),
        el("p", { class: "muted", text: "Cadastre o primeiro ativo ou importe a planilha do SigaTI (Exportar inventário, ou a aba DB_Ativos baixada como Excel)." })
      ]));
      return;
    }
    const todos = el("input", { type: "checkbox", "aria-label": "Marcar todos" });
    todos.checked = lista.length > 0 && lista.every((a) => st.selecionados.has(a.id));
    todos.addEventListener("change", () => { lista.forEach((a) => (todos.checked ? st.selecionados.add(a.id) : st.selecionados.delete(a.id))); render(); });
    const tb = el("tbody");
    lista.slice(0, 500).forEach((a) => {
      const d = calcularDepreciacao(a, regraDo(a.tipo));
      const ck = el("input", { type: "checkbox", "aria-label": "Marcar " + a.qr });
      ck.checked = st.selecionados.has(a.id);
      ck.addEventListener("click", (e) => e.stopPropagation());
      ck.addEventListener("change", () => { ck.checked ? st.selecionados.add(a.id) : st.selecionados.delete(a.id); render(); });
      const tr = el("tr", { class: "iv-linha" + (a.status === "Descartado" || a.status === "Inativo" ? " off" : "") }, [
        el("td", {}, [ck]),
        el("td", {}, [el("b", { text: a.qr }), el("span", { class: "muted small", text: a.nome || "" })]),
        el("td", { text: [a.tipo, a.marca, a.modelo].filter(Boolean).join(" · ") || "—" }),
        el("td", {}, [el("b", { text: a.unidadeNome || "—" }), el("span", { class: "muted small", text: [a.setor, a.responsavel].filter(Boolean).join(" · ") })]),
        el("td", {}, [el("span", { class: "badge " + (STATUS_CLASSE[a.status] || "b-sem-dados"), text: a.status || "Ativo" })]),
        el("td", { class: "num" }, [el("b", { text: d.valorCompra ? moeda(d.valorAtual) : "—" }),
          d.renovar ? el("span", { class: "muted small", text: "renovar" }) : d.quaseRenovar ? el("span", { class: "muted small", text: "renovar em breve" }) : null])
      ]);
      tr.addEventListener("click", () => abrirDetalhe(a.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table iv-tabela" }, [
      el("thead", {}, [el("tr", {}, [el("th", {}, [todos]), el("th", { text: "QR / nome" }), el("th", { text: "Tipo" }), el("th", { text: "Unidade" }), el("th", { text: "Status" }), el("th", { class: "num", text: "Valor atual" })])]),
      tb
    ])]));
    if (lista.length > 500) box.appendChild(el("p", { class: "muted small", text: "Mostrando 500 de " + lista.length + ". Use a busca ou os filtros para achar os demais." }));
  }

  function renderPainel(box) {
    const porTipo = new Map(), porUnidade = new Map();
    let compra = 0, atual = 0;
    const renovar = [];
    st.ativos.filter((a) => a.status !== "Descartado").forEach((a) => {
      const d = calcularDepreciacao(a, regraDo(a.tipo));
      compra += d.valorCompra; atual += d.valorAtual;
      const t = a.tipo || "Sem tipo", u = a.unidadeNome || "Sem unidade";
      const pt = porTipo.get(t) || { n: 0, compra: 0, atual: 0 }; pt.n++; pt.compra += d.valorCompra; pt.atual += d.valorAtual; porTipo.set(t, pt);
      const pu = porUnidade.get(u) || { n: 0, compra: 0, atual: 0 }; pu.n++; pu.compra += d.valorCompra; pu.atual += d.valorAtual; porUnidade.set(u, pu);
      if (d.renovar || d.quaseRenovar) renovar.push({ a, d });
    });
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("ATIVOS EM USO", String(st.ativos.filter((a) => a.status !== "Descartado").length), "sem os descartados"),
      kpi("VALOR DE COMPRA", moeda(compra)),
      kpi("VALOR ATUAL", moeda(atual), compra ? Math.round((atual / compra) * 100) + "% do valor de compra" : ""),
      kpi("PARA RENOVAR", String(renovar.filter((r) => r.d.renovar).length), renovar.filter((r) => r.d.quaseRenovar).length + " em breve (80% da vida útil)")
    ]));
    const tabela = (titulo, mapa) => {
      const tb = el("tbody");
      [...mapa].sort((a, b) => b[1].n - a[1].n).forEach(([k, v]) => tb.appendChild(el("tr", {}, [
        el("td", { text: k }), el("td", { class: "num", text: String(v.n) }), el("td", { class: "num", text: moeda(v.compra) }), el("td", { class: "num", text: moeda(v.atual) })
      ])));
      return el("section", { class: "p-card" }, [el("h2", { text: titulo }), el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: titulo.replace("Por ", "") }), el("th", { class: "num", text: "Qtd." }), el("th", { class: "num", text: "Compra" }), el("th", { class: "num", text: "Atual" })])]), tb
      ])])]);
    };
    box.appendChild(el("div", { class: "rel-2" }, [tabela("Por tipo", porTipo), tabela("Por unidade", porUnidade)]));
    const tb = el("tbody");
    renovar.sort((x, y) => y.d.percentualVida - x.d.percentualVida).slice(0, 100).forEach(({ a, d }) => {
      const tr = el("tr", { class: "iv-linha" }, [
        el("td", {}, [el("b", { text: a.qr }), el("span", { class: "muted small", text: a.nome || "" })]),
        el("td", { text: a.tipo || "—" }), el("td", { text: a.unidadeNome || "—" }),
        el("td", { text: dataBr(a.dataCompra) }), el("td", { class: "num", text: Math.round(d.percentualVida * 100) + "%" })
      ]);
      tr.addEventListener("click", () => abrirDetalhe(a.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("section", { class: "p-card" }, [
      el("h2", { text: "Renovação" }),
      el("p", { class: "muted small", text: "Ativos que passaram de 80% da vida útil do tipo (aba Depreciação)." }),
      renovar.length ? el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Ativo" }), el("th", { text: "Tipo" }), el("th", { text: "Unidade" }), el("th", { text: "Compra" }), el("th", { class: "num", text: "Vida usada" })])]), tb
      ])]) : el("p", { class: "muted", text: "Nenhum ativo perto do fim da vida útil." })
    ]));
  }

  function renderRegras(box) {
    const tipos = [...new Set([...(st.listas.tipos || []), ...st.ativos.map((a) => a.tipo).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
    const tb = el("tbody");
    tipos.forEach((tipo) => {
      const r = regraDo(tipo) || {};
      const vida = el("input", { type: "number", min: "1", max: "50", step: "1", value: r.vidaUtil || VIDA_PADRAO, "aria-label": "Vida útil de " + tipo });
      const pct = el("input", { type: "number", min: "0", max: "100", step: "1", value: r.residualPct || 0, "aria-label": "Residual % de " + tipo });
      const fixo = el("input", { type: "number", min: "0", step: "0.01", value: r.residualFixo || 0, "aria-label": "Residual fixo de " + tipo });
      const aplica = el("input", { type: "checkbox", "aria-label": "Aplica depreciação em " + tipo });
      aplica.checked = r.aplica !== false;
      const tr = el("tr", {}, [el("td", { text: tipo }), el("td", {}, [vida]), el("td", {}, [pct]), el("td", {}, [fixo]), el("td", {}, [aplica])]);
      tr.dataset.tipo = tipo;
      tb.appendChild(tr);
    });
    const salvar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar regras" });
    const msg = el("p", { class: "msg", role: "status" });
    salvar.addEventListener("click", async () => {
      const regras = {};
      tb.querySelectorAll("tr").forEach((tr) => {
        const [vida, pct, fixo, aplica] = tr.querySelectorAll("input");
        regras[normalizar(tr.dataset.tipo)] = { tipo: tr.dataset.tipo, vidaUtil: Math.max(1, Number(vida.value) || VIDA_PADRAO),
          residualPct: Math.min(100, Math.max(0, Number(pct.value) || 0)), residualFixo: Math.max(0, Number(fixo.value) || 0), aplica: aplica.checked };
      });
      salvar.disabled = true;
      try {
        await setDoc(doc(db, "empresas", st.empresaId, "inventarioConfig", "depreciacao"), { regras, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
        setMsg(msg, "Regras salvas.");
      } catch (err) {
        setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
      } finally { salvar.disabled = false; }
    });
    box.appendChild(el("section", { class: "p-card" }, [
      el("h2", { text: "Depreciação por tipo" }),
      el("p", { class: "muted small", text: "Linear: (valor de compra − residual) × idade ÷ vida útil. O residual é o maior entre o % e o valor fixo. Tipos sem regra usam " + VIDA_PADRAO + " anos." }),
      tipos.length ? el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table iv-regras" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Tipo" }), el("th", { text: "Vida útil (anos)" }), el("th", { text: "Residual %" }), el("th", { text: "Residual fixo (R$)" }), el("th", { text: "Deprecia" })])]), tb
      ])]) : el("p", { class: "muted", text: "Cadastre ativos para os tipos aparecerem aqui." }),
      msg, el("div", { class: "row-btns" }, [salvar])
    ]));
  }

  /* ---------- cadastro ---------- */
  const CAMPOS = [
    { g: "Identificação", c: [
      { id: "qr", r: "QR code", req: true, ajuda: "Código da etiqueta. Não muda depois de salvo." },
      { id: "nome", r: "Nome do dispositivo", req: true },
      { id: "tipo", r: "Tipo", lista: "tipos", req: true },
      { id: "marca", r: "Marca", lista: "marcas" },
      { id: "modelo", r: "Modelo" },
      { id: "numSerie", r: "Número de série" },
      { id: "status", r: "Status", opcoes: STATUS }
    ] },
    { g: "Localização", c: [
      { id: "unidadeId", r: "Unidade", unidade: true },
      { id: "setor", r: "Setor", lista: "setores" },
      { id: "responsavel", r: "Responsável", lista: "responsaveis" },
      { id: "localFisico", r: "Local físico" }
    ] },
    { g: "Compra", c: [
      { id: "fornecedor", r: "Fornecedor", lista: "fornecedores" },
      { id: "dataCompra", r: "Data de compra", tipo: "date" },
      { id: "valorCompra", r: "Valor de compra (R$)", tipo: "number" },
      { id: "garantiaAte", r: "Garantia até", tipo: "date" }
    ] },
    { g: "Celular", classe: "celular", c: [{ id: "imei1", r: "IMEI 1" }, { id: "imei2", r: "IMEI 2" }] },
    { g: "Computador", classe: "computador", c: [
      { id: "processador", r: "Processador" }, { id: "memoriaRam", r: "Memória RAM" },
      { id: "armazenamentoTipo", r: "Armazenamento (tipo)", opcoes: ["", "SSD", "HD", "NVMe", "eMMC"] },
      { id: "armazenamentoCapacidade", r: "Armazenamento (capacidade)" },
      { id: "so", r: "Sistema operacional", lista: "sos" }, { id: "producao", r: "Softwares (separe com |)", lista: "producao", span: true },
      { id: "outrosDispositivos", r: "Outros dispositivos", span: true }
    ] },
    { g: "Rede e CFTV", classe: "rede", c: [
      { id: "macAddress", r: "MAC address" }, { id: "enderecoIp", r: "Endereço IP" },
      { id: "portaExterna", r: "Porta externa", cftv: true }, { id: "portaInterna", r: "Porta interna", cftv: true },
      { id: "firmware", r: "Firmware", cftv: true }, { id: "qtdCameras", r: "Quantidade de câmeras", tipo: "number", cftv: true }
    ] },
    { g: "Observações", c: [{ id: "observacoes", r: "Observações", area: true, span: true }] },
    { g: "Credenciais de acesso", c: [{ id: "credencial", r: "Usuário e senha de acesso (guardados cifrados; deixe vazio para manter)", senha: true, span: true }] }
  ];
  function montarFormulario(a) {
    const box = $("ivCampos");
    box.textContent = "";
    CAMPOS.forEach((g) => {
      const sec = el("fieldset", { class: "iv-grupo", "data-classe": g.classe || "" }, [el("legend", { text: g.g })]);
      const grid = el("div", { class: "f-grid" });
      g.c.forEach((c) => {
        let inp;
        if (c.unidade) {
          inp = el("select", { id: "iv_" + c.id });
          inp.appendChild(el("option", { value: "", text: "Selecione" }));
          st.unidades.forEach((u) => inp.appendChild(el("option", { value: u.id, text: u.nome })));
          if (a && a.unidadeNome && !a.unidadeId) inp.appendChild(el("option", { value: "nome:" + a.unidadeNome, text: a.unidadeNome + " (do SigaTI)" }));
        } else if (c.opcoes) {
          inp = el("select", { id: "iv_" + c.id });
          c.opcoes.forEach((o) => inp.appendChild(el("option", { value: o, text: o || "—" })));
        } else if (c.senha) {
          inp = el("textarea", { id: "iv_" + c.id, rows: "2", maxlength: "1000", autocomplete: "off", spellcheck: "false", class: "iv-cred" });
        } else if (c.area) {
          inp = el("textarea", { id: "iv_" + c.id, rows: "3", maxlength: "2000" });
        } else {
          inp = el("input", { id: "iv_" + c.id, type: c.tipo || "text", maxlength: c.tipo ? null : "200", step: c.tipo === "number" ? "0.01" : null, min: c.tipo === "number" ? "0" : null });
          if (c.lista) {
            const dl = el("datalist", { id: "ivdl_" + c.id });
            (st.listas[c.lista] || []).forEach((v) => dl.appendChild(el("option", { value: v })));
            sec.appendChild(dl);
            inp.setAttribute("list", "ivdl_" + c.id);
            inp.setAttribute("autocomplete", "off");
          }
        }
        if (c.req) inp.required = true;
        const lab = el("label", { class: "f-field" + (c.span ? " f-span" : ""), "data-cftv": c.cftv ? "1" : null }, [el("span", { text: c.r + (c.req ? " *" : "") }), inp, c.ajuda ? el("small", { class: "muted", text: c.ajuda }) : null]);
        grid.appendChild(lab);
      });
      sec.appendChild(grid);
      box.appendChild(sec);
    });
    const v = (id, x) => { const i = $("iv_" + id); if (i) i.value = x === undefined || x === null ? "" : x; };
    const dados = a || { status: "Ativo" };
    CAMPOS.forEach((g) => g.c.forEach((c) => { if (!c.senha) v(c.id, dados[c.id]); }));
    if (a && !a.unidadeId && a.unidadeNome) v("unidadeId", "nome:" + a.unidadeNome);
    if (!a) v("qr", sugerirQr());
    if (!a && estado.tiUnidades && st.unidades.length === 1) v("unidadeId", st.unidades[0].id);
    $("iv_qr").readOnly = !!a;
    $("iv_tipo").addEventListener("input", ajustarGrupos);
    $("iv_dataCompra").addEventListener("change", () => {
      if ($("iv_dataCompra").value && !$("iv_garantiaAte").value) {
        const d = new Date($("iv_dataCompra").value + "T12:00:00"); d.setFullYear(d.getFullYear() + 1);
        $("iv_garantiaAte").value = d.toISOString().slice(0, 10);
      }
    });
    ajustarGrupos();
  }
  function ajustarGrupos() {
    const classe = classeTipo($("iv_tipo").value);
    const todos = $("ivTodosCampos").checked;
    document.querySelectorAll("#ivCampos .iv-grupo").forEach((g) => {
      const c = g.dataset.classe;
      if (!c) return;
      const temValor = [...g.querySelectorAll("input,select,textarea")].some((i) => i.value);
      g.hidden = !(todos || temValor || c === classe || (c === "rede" && (classe === "computador" || classe === "cftv")));
    });
    document.querySelectorAll("#ivCampos [data-cftv]").forEach((l) => { l.hidden = !(todos || classe === "cftv" || l.querySelector("input").value); });
  }
  function sugerirQr() {
    // Prefixo: o configurado, senão o mais usado nos QR codes que já existem (ex.: "VP-"), senão "TI-".
    let pref = (st.listas.prefixoQr || "").trim();
    if (!pref) {
      const cont = new Map();
      st.ativos.forEach((a) => { const m = String(a.qr).match(/^(\D*?)\d+$/); if (m) cont.set(m[1], (cont.get(m[1]) || 0) + 1); });
      pref = [...cont].sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || "TI-";
    }
    let max = 0;
    st.ativos.forEach((a) => { if (String(a.qr).startsWith(pref)) { const n = parseInt(String(a.qr).slice(pref.length), 10); if (n > max) max = n; } });
    return pref + String(max + 1).padStart(4, "0");
  }
  function abrirEditor(id) {
    const a = id ? st.ativos.find((x) => x.id === id) : null;
    st.edicao = a;
    st.novasFotos = []; st.novaNf = null;
    $("ivEdTitulo").textContent = a ? "Editar ativo " + a.qr : "Novo ativo";
    $("ivTodosCampos").checked = false;
    montarFormulario(a);
    renderAnexosEditor();
    setMsg($("ivEdMsg"), "");
    $("dlgAtivo").showModal();
  }
  function renderAnexosEditor() {
    const box = $("ivAnexos");
    box.textContent = "";
    const a = st.edicao;
    (a && a.fotos || []).forEach((f) => box.appendChild(miniatura(a.id, f, () => removerAnexo("foto", f))));
    if (a && a.nf) box.appendChild(miniatura(a.id, a.nf, () => removerAnexo("nf", a.nf)));
    st.novasFotos.forEach((f, i) => {
      const fig = el("span", { class: "anx-item" }, [el("img", { src: URL.createObjectURL(f), alt: f.name })]);
      const rm = el("button", { type: "button", class: "anx-rm", "aria-label": "Tirar " + f.name, text: "×" });
      rm.addEventListener("click", () => { st.novasFotos.splice(i, 1); renderAnexosEditor(); });
      fig.appendChild(rm);
      box.appendChild(fig);
    });
    if (st.novaNf) box.appendChild(el("span", { class: "anx-item", style: "padding:6px" }, ["📄 " + st.novaNf.name]));
    const total = ((a && a.fotos) || []).length + st.novasFotos.length;
    $("btnIvFoto").disabled = total >= 3;
    $("btnIvCamera").disabled = total >= 3;
  }
  async function removerAnexo(tipo, anexo) {
    const a = st.edicao;
    if (!a) return;
    try {
      if (tipo === "foto") await updateDoc(doc(col("ativos"), a.id), { fotos: (a.fotos || []).filter((f) => f.id !== anexo.id), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      else await updateDoc(doc(col("ativos"), a.id), { nf: null, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      a.fotos = tipo === "foto" ? (a.fotos || []).filter((f) => f.id !== anexo.id) : a.fotos;
      if (tipo === "nf") a.nf = null;
      renderAnexosEditor();
    } catch (err) {
      setMsg($("ivEdMsg"), "Não foi possível tirar o arquivo: " + (err.code || err.message), true);
    }
  }
  function lerFormulario() {
    const d = {};
    CAMPOS.forEach((g) => g.c.forEach((c) => {
      if (c.senha) return;
      const i = $("iv_" + c.id);
      let v = i ? String(i.value || "").trim() : "";
      if (c.tipo === "number") v = v === "" ? (c.id === "qtdCameras" ? null : 0) : Number(v);
      d[c.id] = v;
    }));
    if (String(d.unidadeId).startsWith("nome:")) { d.unidadeNome = d.unidadeId.slice(5); d.unidadeId = ""; }
    else { const u = st.unidades.find((x) => x.id === d.unidadeId); d.unidadeNome = u ? u.nome : ""; }
    return d;
  }
  async function salvarListas(d) {
    const novas = {};
    let mudou = false;
    const add = (lista, valor) => {
      valor = String(valor || "").trim();
      if (!valor) return;
      const atual = novas[lista] || (st.listas[lista] || []).slice();
      if (!atual.some((x) => normalizar(x) === normalizar(valor))) { atual.push(valor); atual.sort((a, b) => a.localeCompare(b)); mudou = true; }
      novas[lista] = atual;
    };
    add("tipos", d.tipo); add("marcas", d.marca); add("fornecedores", d.fornecedor); add("setores", d.setor);
    add("responsaveis", d.responsavel); add("sos", d.so);
    String(d.producao || "").split("|").forEach((p) => add("producao", p));
    if (mudou) await setDoc(doc(db, "empresas", st.empresaId, "inventarioConfig", "listas"), novas, { merge: true });
  }
  async function salvarAtivo(e) {
    e.preventDefault();
    const msg = $("ivEdMsg");
    const d = lerFormulario();
    if (!d.qr || !d.nome || !d.tipo) { setMsg(msg, "Preencha o QR code, o nome e o tipo.", true); return; }
    if (erroUnidade(estado, d.unidadeId)) { setMsg(msg, erroUnidade(estado, d.unidadeId), true); return; }
    const id = st.edicao ? st.edicao.id : idDoQr(d.qr);
    if (!id) { setMsg(msg, "QR code inválido.", true); return; }
    const btn = $("btnSalvarAtivo");
    btn.disabled = true;
    try {
      const ref = doc(col("ativos"), id);
      const antes = st.edicao;
      if (!antes) {
        const existe = await getDoc(ref).catch((err) => { if (estado.tiUnidades && err.code === "permission-denied") return { exists: () => true }; throw err; });
        if (existe.exists()) { setMsg(msg, "Já existe um ativo com o QR " + d.qr + ".", true); return; }
      }
      const dados = Object.assign({}, d, { qr: antes ? antes.qr : d.qr, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email });
      if (!antes) Object.assign(dados, { origem: "apis", criadoEm: serverTimestamp(), criadoPor: estado.email, fotos: [], nf: null });
      await setDoc(ref, dados, { merge: true });
      let texto = antes ? "Cadastro editado" : "Ativo cadastrado";
      if (antes && antes.status !== d.status) texto = "Status: " + (antes.status || "—") + " → " + d.status;
      await addDoc(collection(ref, "eventos"), { tipo: antes ? (antes.status !== d.status ? "status" : "editado") : "criado", texto, por: estado.email, nome: euNome(), quando: serverTimestamp() });
      if (st.novasFotos.length || st.novaNf) {
        setMsg(msg, "Enviando arquivos...");
        const fotos = ((antes && antes.fotos) || []).slice();
        for (const f of st.novasFotos) fotos.push(await enviarArquivo(id, f));
        const extra = { fotos };
        if (st.novaNf) extra.nf = await enviarArquivo(id, st.novaNf);
        await updateDoc(ref, extra);
        await addDoc(collection(ref, "eventos"), { tipo: "foto", texto: (st.novasFotos.length ? st.novasFotos.length + " foto(s)" : "") + (st.novaNf ? (st.novasFotos.length ? " e " : "") + "nota fiscal" : "") + " anexada(s)", por: estado.email, nome: euNome(), quando: serverTimestamp() });
      }
      const cred = $("iv_credencial") ? $("iv_credencial").value : "";
      if (cred.trim()) { setMsg(msg, "Guardando a credencial cifrada..."); await segredo({ op: "gravar", docId: id, valor: cred }); }
      salvarListas(d).catch(() => {});
      $("dlgAtivo").close();
      setMsg($("ivMsg"), "Ativo " + dados.qr + " salvo.");
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- detalhe ---------- */
  async function abrirDetalhe(id) {
    const a = st.ativos.find((x) => x.id === id);
    if (!a) return;
    st.detalhe = a;
    $("ivDetTitulo").textContent = a.qr + (a.nome ? " · " + a.nome : "");
    $("btnIvExcluir").hidden = !ehGestor();
    const box = $("ivDetCorpo");
    box.textContent = "";
    setMsg($("ivDetMsg"), "");
    const d = calcularDepreciacao(a, regraDo(a.tipo));
    const linha = (r, v) => (v === undefined || v === null || v === "" ? null : [el("dt", { text: r }), el("dd", { text: String(v) })]);
    const dl = (pares) => el("dl", { class: "acct iv-dl" }, pares.filter(Boolean).flat());
    box.appendChild(el("div", { class: "iv-det-topo" }, [
      el("span", { class: "badge " + (STATUS_CLASSE[a.status] || "b-sem-dados"), text: a.status || "Ativo" }),
      el("span", { class: "muted small", text: "Atualizado em " + dataCurta(a.atualizadoEm) + (a.origem === "sigati" ? " · importado do SigaTI" : "") })
    ]));
    box.appendChild(el("div", { class: "iv-det-grid" }, [
      el("section", { class: "p-card" }, [el("h3", { text: "Identificação" }), dl([
        linha("Tipo", a.tipo), linha("Marca", a.marca), linha("Modelo", a.modelo), linha("Nº de série", a.numSerie),
        linha("Unidade", a.unidadeNome), linha("Setor", a.setor), linha("Responsável", a.responsavel), linha("Local físico", a.localFisico)
      ])]),
      el("section", { class: "p-card" }, [el("h3", { text: "Compra e depreciação" }), dl([
        linha("Fornecedor", a.fornecedor), linha("Data de compra", a.dataCompra ? dataBr(a.dataCompra) : ""),
        linha("Garantia até", a.garantiaAte ? dataBr(a.garantiaAte) + (a.garantiaAte < new Date().toISOString().slice(0, 10) ? " (vencida)" : "") : ""),
        linha("Valor de compra", d.valorCompra ? moeda(d.valorCompra) : ""),
        linha("Valor atual", d.valorCompra ? moeda(d.valorAtual) : ""),
        linha("Vida útil", d.valorCompra && d.idadeAnos !== null ? Math.round(d.percentualVida * 100) + "% de " + d.vidaUtil + " anos" + (d.renovar ? " (renovar)" : "") : "")
      ])]),
      el("section", { class: "p-card" }, [el("h3", { text: "Técnico" }), dl([
        linha("IMEI 1", a.imei1), linha("IMEI 2", a.imei2), linha("Processador", a.processador), linha("Memória RAM", a.memoriaRam),
        linha("Armazenamento", [a.armazenamentoTipo, a.armazenamentoCapacidade].filter(Boolean).join(" ")), linha("Sistema operacional", a.so),
        linha("Softwares", a.producao), linha("Outros dispositivos", a.outrosDispositivos), linha("MAC", a.macAddress), linha("IP", a.enderecoIp),
        linha("Porta externa", a.portaExterna), linha("Porta interna", a.portaInterna), linha("Firmware", a.firmware),
        linha("Câmeras", a.qtdCameras)
      ]), credenciais(a), el("p", { class: "muted small", text: a.observacoes || "" })])
    ]));
    const anx = el("div", { class: "anx-lista" });
    (a.fotos || []).forEach((f) => anx.appendChild(miniatura(a.id, f)));
    if (a.nf) anx.appendChild(miniatura(a.id, a.nf));
    const leg = a.legado || {};
    (leg.fotos || []).forEach((u, i) => anx.appendChild(el("a", { href: u, target: "_blank", rel: "noopener", class: "pill-btn btn-ghost", text: "Foto " + (i + 1) + " (SigaTI)" })));
    if (leg.nf) anx.appendChild(el("a", { href: leg.nf, target: "_blank", rel: "noopener", class: "pill-btn btn-ghost", text: "Nota fiscal (SigaTI)" }));
    box.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Fotos e nota fiscal" }), anx.childNodes.length ? anx : el("p", { class: "muted", text: "Nenhum arquivo." })]));
    const osBox = el("div", { class: "iv-hist" }, [el("p", { class: "muted small", text: "Carregando..." })]);
    const novaOs = el("a", { href: "#ordens?ativo=" + encodeURIComponent(a.id), class: "pill-btn btn-ghost", text: "+ Abrir OS" });
    novaOs.addEventListener("click", () => $("dlgAtivoDet").close());
    // Etapa P0: ordens de serviço é um módulo próprio; sem ele, a ficha do ativo não mostra as OS.
    const temOs = estado.admin || estado.modulos.has("ordens");
    if (temOs) box.appendChild(el("section", { class: "p-card" }, [el("div", { class: "iv-sec-head" }, [el("h3", { text: "Ordens de serviço" }), novaOs]), osBox]));
    const hist = el("div", { class: "iv-hist" }, [el("p", { class: "muted small", text: "Carregando histórico..." })]);
    box.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Histórico" }), hist]));
    if (!$("dlgAtivoDet").open) $("dlgAtivoDet").showModal();
    if (temOs) getDocs(estado.tiUnidades ? query(col("ordens"), where("ativoId", "==", a.id), where("unidadeId", "==", a.unidadeId || "")) : query(col("ordens"), where("ativoId", "==", a.id))).then((s) => {
      osBox.textContent = "";
      const ords = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((x, y) => (y.numero || 0) - (x.numero || 0));
      if (!ords.length) osBox.appendChild(el("p", { class: "muted small", text: "Nenhuma OS para este ativo." }));
      ords.forEach((o) => {
        const lk = el("a", { href: "#ordens?id=" + o.id, class: "iv-ev lnk-os" }, [el("span", { class: "muted small", text: dataCurta(o.abertaEm) + " · " + (o.status || "") }), el("span", { text: "#" + o.numero + " " + (o.titulo || "") })]);
        lk.addEventListener("click", () => $("dlgAtivoDet").close());
        osBox.appendChild(lk);
      });
    }).catch(() => { osBox.textContent = ""; osBox.appendChild(el("p", { class: "muted small", text: "Ordens indisponíveis." })); });
    try {
      const evs = await getDocs(query(collection(doc(col("ativos"), a.id), "eventos"), orderBy("quando", "desc"), limit(50)));
      hist.textContent = "";
      if (evs.empty) hist.appendChild(el("p", { class: "muted small", text: "Sem eventos." }));
      evs.docs.forEach((e) => {
        const v = e.data({ serverTimestamps: "estimate" });
        hist.appendChild(el("div", { class: "iv-ev" }, [el("span", { class: "muted small", text: dataCurta(v.quando) + " · " + (v.nome || v.por || "") }), el("span", { text: v.texto || "" })]));
      });
    } catch (err) {
      hist.textContent = "";
      hist.appendChild(el("p", { class: "muted small", text: "Histórico indisponível." }));
    }
  }
  /** Credenciais de acesso do ativo: guardadas cifradas pelo robô; revelar exige o módulo "senhas". */
  function credenciais(a) {
    const tem = a.segredos && a.segredos.CREDENCIAIS_ACESSO;
    const pend = a.segredosSigati && a.segredosSigati.CREDENCIAIS_ACESSO;
    if (!tem && !pend && !(a.legado && a.legado.temCredenciais)) return null;
    const mostra = el("code", { class: "sv-senha", text: tem ? "••••••••" : pend ? "no SigaTI (falta migrar em Serviços de TI)" : "no SigaTI (importe a aba DB_Ativos para trazer)" });
    const box = el("div", { class: "sv-seg" }, [el("span", { class: "sv-seg-r", text: "Credenciais" }), mostra]);
    if (tem && (estado.admin || estado.modulos.has("senhas"))) {
      const ver = el("button", { type: "button", class: "lnk-btn", text: "Revelar" });
      ver.addEventListener("click", async () => {
        ver.disabled = true;
        try { const j = await segredo({ op: "revelar", docId: a.id }); mostra.textContent = j.valor; setTimeout(() => { mostra.textContent = "••••••••"; }, 30000); }
        catch (err) { setMsg($("ivDetMsg"), err.message, true); ver.disabled = false; }
      });
      box.appendChild(ver);
    }
    return box;
  }
  async function segredo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "segredo", idToken, empresaId: st.empresaId, colecao: "ativos", campo: "CREDENCIAIS_ACESSO" }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha no robô.");
    return j;
  }

  async function excluirAtivo() {
    const a = st.detalhe;
    if (!a || !ehGestor()) return;
    const btn = $("btnIvExcluir");
    if (btn.dataset.confirmar !== "1") {
      btn.dataset.confirmar = "1";
      btn.textContent = "Confirmar exclusão";
      setMsg($("ivDetMsg"), "Excluir apaga o ativo " + a.qr + " do inventário. Para tirar de uso sem apagar, mude o status para Descartado.", true);
      setTimeout(() => { btn.dataset.confirmar = ""; btn.textContent = "Excluir"; }, 6000);
      return;
    }
    btn.disabled = true;
    try {
      await deleteDoc(doc(col("ativos"), a.id));
      $("dlgAtivoDet").close();
      setMsg($("ivMsg"), "Ativo " + a.qr + " excluído.");
    } catch (err) {
      setMsg($("ivDetMsg"), "Não foi possível excluir: " + (err.code || err.message), true);
    } finally {
      btn.disabled = false; btn.dataset.confirmar = ""; btn.textContent = "Excluir";
    }
  }

  /* ---------- planilha ---------- */
  function carregarXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((ok, erro) => {
      const s = document.createElement("script");
      s.src = XLSX_URL;
      s.onload = () => (window.XLSX ? ok(window.XLSX) : erro(new Error("Leitor de planilha indisponível.")));
      s.onerror = () => erro(new Error("Não foi possível carregar o leitor de planilha."));
      document.head.appendChild(s);
    });
  }
  function abrirImportacao() {
    st.importacao = null;
    $("ivImpArquivo").value = "";
    $("ivImpResumo").textContent = "";
    $("btnIvImpConfirmar").disabled = true;
    setMsg($("ivImpMsg"), "");
    $("dlgIvImportar").showModal();
  }
  async function lerArquivoImportacao() {
    const arq = $("ivImpArquivo").files[0];
    const msg = $("ivImpMsg");
    st.importacao = null;
    $("btnIvImpConfirmar").disabled = true;
    $("ivImpResumo").textContent = "";
    if (!arq) return;
    setMsg(msg, "Lendo a planilha...");
    try {
      const XLSX = await carregarXlsx();
      const wb = XLSX.read(await arq.arrayBuffer(), { type: "array" });
      const nomeAba = wb.SheetNames.find((n) => /ativo/i.test(n)) || wb.SheetNames[0];
      const linhas = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { defval: "", raw: true });
      const { ativos, erros } = lerLinhasPlanilha(linhas, st.unidades);
      const existentes = new Set(st.ativos.map((a) => a.id));
      const novos = ativos.filter((a) => !existentes.has(idDoQr(a.qr))).length;
      const semUnidade = [...new Set(ativos.filter((a) => a.unidadeNome && !a.unidadeId).map((a) => a.unidadeNome))];
      st.importacao = ativos;
      const r = $("ivImpResumo");
      r.appendChild(el("p", {}, [el("b", { text: ativos.length + " ativos" }), " na aba \"" + nomeAba + "\": " + novos + " novos e " + (ativos.length - novos) + " que já existem (serão atualizados)."]));
      if (semUnidade.length) r.appendChild(el("p", { class: "muted small", text: "Unidades que não existem no APIS (o nome fica guardado no ativo; cadastre a unidade em Configurações e edite depois): " + semUnidade.slice(0, 15).join(", ") + (semUnidade.length > 15 ? "..." : "") }));
      if (erros.length) r.appendChild(el("p", { class: "msg err", text: erros.length + " linha(s) ignorada(s): " + erros.slice(0, 8).map((e) => "linha " + e.linha + ": " + e.erro).join("; ") }));
      setMsg(msg, "");
      $("btnIvImpConfirmar").disabled = !ativos.length;
    } catch (err) {
      setMsg(msg, "Não foi possível ler a planilha: " + err.message, true);
    }
  }
  async function confirmarImportacao() {
    const ativos = st.importacao || [];
    if (!ativos.length) return;
    const msg = $("ivImpMsg"), btn = $("btnIvImpConfirmar");
    btn.disabled = true;
    const existentes = new Map(st.ativos.map((a) => [a.id, a]));
    try {
      for (let i = 0; i < ativos.length; i += 400) {
        const lote = writeBatch(db);
        ativos.slice(i, i + 400).forEach((a) => {
          const id = idDoQr(a.qr);
          const antes = existentes.get(id);
          const dados = Object.assign({}, a, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email, importadoEm: serverTimestamp() });
          if (!antes) Object.assign(dados, { origem: "sigati", criadoEm: serverTimestamp(), criadoPor: estado.email, fotos: [], nf: null });
          lote.set(doc(col("ativos"), id), dados, { merge: true });
        });
        await lote.commit();
        setMsg(msg, "Gravados " + Math.min(i + 400, ativos.length) + " de " + ativos.length + "...");
      }
      const listas = {};
      ["tipos:tipo", "marcas:marca", "fornecedores:fornecedor", "setores:setor", "responsaveis:responsavel", "sos:so"].forEach((par) => {
        const [lista, campo] = par.split(":");
        const set = new Map((st.listas[lista] || []).map((v) => [normalizar(v), v]));
        ativos.forEach((a) => { if (a[campo] && !set.has(normalizar(a[campo]))) set.set(normalizar(a[campo]), a[campo]); });
        listas[lista] = [...set.values()].sort((a, b) => a.localeCompare(b));
      });
      const prod = new Map((st.listas.producao || []).map((v) => [normalizar(v), v]));
      ativos.forEach((a) => String(a.producao || "").split("|").map((p) => p.trim()).filter(Boolean).forEach((p) => { if (!prod.has(normalizar(p))) prod.set(normalizar(p), p); }));
      listas.producao = [...prod.values()].sort((a, b) => a.localeCompare(b));
      await setDoc(doc(db, "empresas", st.empresaId, "inventarioConfig", "listas"), listas, { merge: true });
      $("dlgIvImportar").close();
      setMsg($("ivMsg"), ativos.length + " ativos importados.");
    } catch (err) {
      setMsg(msg, "A importação parou: " + (err.code || err.message) + ". O que já foi gravado fica; rode de novo para completar.", true);
      btn.disabled = false;
    }
  }
  /* ---------- mover para outra empresa (só a Axia) ---------- */
  function abrirMover(ativos) {
    st.mover = { ativos: ativos.slice(), origem: st.empresaId, unidades: [] };
    const sel = $("ivMvEmpresa");
    sel.textContent = "";
    sel.appendChild(el("option", { value: "", text: "Escolha a empresa" }));
    st.empresas.filter((e) => e.id !== st.empresaId).forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
    const nome = (st.empresas.find((e) => e.id === st.empresaId) || {}).nome || "";
    $("ivMvTexto").textContent = ativos.length + " ativo(s) saem de " + nome + " com o histórico, os links das fotos do SigaTI e as credenciais que ainda faltam migrar.";
    $("ivMvUnidades").textContent = "";
    $("btnIvMover").disabled = true;
    setMsg($("ivMvMsg"), "");
    $("dlgIvMover").showModal();
  }
  async function unidadesDoDestino() {
    const mv = st.mover, destino = $("ivMvEmpresa").value, box = $("ivMvUnidades"), msg = $("ivMvMsg");
    box.textContent = ""; $("btnIvMover").disabled = true;
    if (!destino) return;
    setMsg(msg, "Lendo as unidades...");
    try {
      const us = await getDocs(collection(db, "empresas", destino, "unidades"));
      if ($("ivMvEmpresa").value !== destino) return;
      mv.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada").sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      const grupos = new Map();
      mv.ativos.forEach((a) => { const k = String(a.unidadeNome || "").trim(); grupos.set(k, (grupos.get(k) || 0) + 1); });
      const tb = el("tbody");
      [...grupos].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => {
        const s = el("select", { "aria-label": "Unidade de destino de " + (k || "sem unidade") });
        s.dataset.unidade = k;
        s.appendChild(el("option", { value: "", text: "Escolha" }));
        mv.unidades.forEach((u) => s.appendChild(el("option", { value: u.id, text: u.nome })));
        s.appendChild(el("option", { value: "-", text: "Deixar sem unidade" }));
        const u = acharUnidade(k, mv.unidades);
        s.value = u ? u.id : "";
        s.addEventListener("change", conferirMover);
        tb.appendChild(el("tr", {}, [el("td", { text: k && k !== "-" ? k : "Sem unidade" }), el("td", { class: "num", text: String(n) }), el("td", {}, [s])]));
      });
      box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Unidade hoje" }), el("th", { class: "num", text: "Ativos" }), el("th", { text: "Unidade no destino" })])]), tb])]));
      setMsg(msg, "");
      conferirMover();
    } catch (err) { setMsg(msg, "Não foi possível ler as unidades: " + (err.code || err.message), true); }
  }
  function conferirMover() {
    const s = [...$("ivMvUnidades").querySelectorAll("select")];
    $("btnIvMover").disabled = !s.length || s.some((x) => !x.value);
  }
  async function confirmarMover() {
    const mv = st.mover, destino = $("ivMvEmpresa").value, btn = $("btnIvMover"), msg = $("ivMvMsg");
    if (!mv || !destino) return;
    if (mv.origem !== st.empresaId) return setMsg(msg, "A empresa da tela mudou. Feche e comece de novo.", true);
    const para = new Map([...$("ivMvUnidades").querySelectorAll("select")].map((s) => [s.dataset.unidade, mv.unidades.find((u) => u.id === s.value) || null]));
    const na = (emp, nome) => collection(db, "empresas", emp, nome);
    btn.disabled = true; $("ivMvEmpresa").disabled = true;
    let feitos = 0;
    try {
      setMsg(msg, "Conferindo...");
      const [la, os, tm] = await Promise.all([getDocs(na(destino, "ativos")), getDocs(na(mv.origem, "ordens")), getDocs(na(mv.origem, "termos"))]);
      const jaExiste = new Set(la.docs.map((d) => d.id)), emUso = new Set();
      os.docs.forEach((d) => { if (d.data().ativoId) emUso.add(d.data().ativoId); });
      tm.docs.forEach((d) => (d.data().ativoIds || []).forEach((i) => emUso.add(i)));
      const cheio = (o) => !!(o && Object.keys(o).length);
      // Ficam na origem: QR que já existe no destino, arquivo no Drive ou senha já cifrada (só o robô grava) e ativo com OS ou termo.
      const motivo = (a) => jaExiste.has(a.id) ? "já existe no destino" : (a.fotos || []).length || a.nf ? "tem arquivo guardado no APIS" : cheio(a.segredos) ? "tem senha já migrada" : emUso.has(a.id) ? "tem OS ou termo" : "";
      const ficam = mv.ativos.filter(motivo), itens = mv.ativos.filter((a) => !motivo(a));
      await levarListas(mv.origem, destino);
      const ms = (t) => (t && t.toMillis ? t.toMillis() : 0);
      let lote = writeBatch(db), ops = 0, noLote = 0;
      const enviar = async () => { if (!ops) return; await lote.commit(); feitos += noLote; setMsg(msg, "Movidos " + feitos + " de " + itens.length + "..."); lote = writeBatch(db); ops = 0; noLote = 0; };
      for (const a of itens) {
        // Só importado e nunca mexido não tem histórico: evita uma leitura por ativo.
        const intocado = ms(a.importadoEm) && ms(a.importadoEm) === ms(a.atualizadoEm);
        const evs = intocado ? [] : (await getDocs(collection(doc(na(mv.origem, "ativos"), a.id), "eventos"))).docs.map((d) => ({ id: d.id, d: d.data() }));
        if (evs.length > 440) { ficam.push(a); continue; }
        if (ops + evs.length + 2 > 450) await enviar();
        const u = para.get(String(a.unidadeNome || "").trim());
        const { id, segredos, ...dados } = a;
        const ref = doc(na(destino, "ativos"), id);
        lote.set(ref, Object.assign(dados, { unidadeId: u ? u.id : "", unidadeNome: u ? u.nome : "", movidoDe: mv.origem, atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }));
        // As regras só aceitam evento com o próprio e-mail: o autor original fica em porOriginal.
        evs.forEach((ev) => lote.set(doc(collection(ref, "eventos"), ev.id), Object.assign({}, ev.d, { por: estado.email, porOriginal: ev.d.por || "" })));
        lote.delete(doc(na(mv.origem, "ativos"), id)); // copia e apaga juntos: ou vão os dois, ou nenhum
        ops += evs.length + 2; noLote++;
      }
      await enviar();
      st.selecionados.clear();
      $("dlgIvMover").close();
      st.empresaId = destino; $("ivEmpresa").value = destino;
      try { localStorage.setItem("axia-inv-empresa", destino); } catch (e) {}
      escutar(); render();
      const nome = (st.empresas.find((e) => e.id === destino) || {}).nome || destino;
      setMsg($("ivMsg"), feitos + " ativo(s) movidos para " + nome + "." + (ficam.length ? " " + ficam.length + " ficaram na origem: " + ficam.slice(0, 5).map((a) => a.qr + " (" + (motivo(a) || "histórico muito longo") + ")").join(", ") + (ficam.length > 5 ? "..." : "") : ""), !!ficam.length);
    } catch (err) {
      setMsg(msg, "Parou depois de mover " + feitos + ": " + (err.code || err.message) + ". Nada se perdeu; feche e repita para mover o resto.", true);
    } finally { btn.disabled = false; $("ivMvEmpresa").disabled = false; }
  }
  /** Leva as listas de apoio e as regras de depreciação sem apagar nem trocar o que o destino já tem. */
  async function levarListas(origem, destino) {
    const cfg = (emp, id) => doc(db, "empresas", emp, "inventarioConfig", id);
    const [lo, ld, ro, rd] = await Promise.all([getDoc(cfg(origem, "listas")), getDoc(cfg(destino, "listas")), getDoc(cfg(origem, "depreciacao")), getDoc(cfg(destino, "depreciacao"))]);
    if (lo.exists()) {
      const o = lo.data(), d = ld.exists() ? ld.data() : {}, novo = {};
      Object.keys(o).filter((k) => Array.isArray(o[k])).forEach((k) => {
        const m = new Map((d[k] || []).map((v) => [normalizar(v), v]));
        o[k].forEach((v) => { if (!m.has(normalizar(v))) m.set(normalizar(v), v); });
        novo[k] = [...m.values()].sort((a, b) => String(a).localeCompare(String(b)));
      });
      if (o.prefixoQr && !d.prefixoQr) novo.prefixoQr = o.prefixoQr;
      if (Object.keys(novo).length) await setDoc(cfg(destino, "listas"), novo, { merge: true });
    }
    if (ro.exists()) await setDoc(cfg(destino, "depreciacao"), { regras: Object.assign({}, ro.data().regras || {}, (rd.exists() && rd.data().regras) || {}), atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, { merge: true });
  }
  async function exportar(lista) {
    const cab = COLUNAS.map((c) => c[0]).concat(["VALOR_ATUAL"]);
    const linhas = lista.map((a) => COLUNAS.map(([, campo]) => {
      const v = a[campo];
      if (campo === "qtdCameras") return v === null || v === undefined ? "" : v;
      return v === undefined || v === null ? "" : v;
    }).concat([Math.round(calcularDepreciacao(a, regraDo(a.tipo)).valorAtual * 100) / 100]));
    const nome = "inventario-" + new Date().toISOString().slice(0, 10);
    try {
      const XLSX = await carregarXlsx();
      const ws = XLSX.utils.aoa_to_sheet([cab].concat(linhas));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "ATIVOS");
      XLSX.writeFile(wb, nome + ".xlsx");
    } catch (e) {
      baixarCsv(nome + ".csv", [cab].concat(linhas));
    }
  }

  /* ---------- etiquetas QR ---------- */
  function carregarQr() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    return new Promise((ok, erro) => {
      const s = document.createElement("script");
      s.src = "/portal/vendor/qrcode.js";
      s.onload = () => (window.qrcode ? ok(window.qrcode) : erro(new Error("Gerador de QR indisponível.")));
      s.onerror = () => erro(new Error("Não foi possível carregar o gerador de QR."));
      document.head.appendChild(s);
    });
  }
  async function imprimirEtiquetas(lista) {
    if (!lista.length) { setMsg($("ivMsg"), "Nenhum ativo para etiquetar.", true); return; }
    try {
      const qrcode = await carregarQr();
      let area = $("areaImpressao");
      if (!area) { area = el("div", { id: "areaImpressao" }); document.body.appendChild(area); }
      area.textContent = "";
      const folha = el("div", { class: "iv-etiquetas" });
      lista.forEach((a) => {
        const q = qrcode(0, "M");
        q.addData(BASE_LINK + encodeURIComponent(a.qr));
        q.make();
        const img = el("img", { src: q.createDataURL(4, 0), alt: "QR " + a.qr });
        folha.appendChild(el("div", { class: "iv-etq" }, [img, el("div", { class: "iv-etq-txt" }, [
          el("span", { class: "iv-etq-rot", text: "PATRIMÔNIO" }), el("b", { text: a.qr }),
          el("span", { text: a.nome || "" }), el("span", { text: [a.tipo, a.unidadeNome].filter(Boolean).join(" · ") })
        ])]));
      });
      area.appendChild(folha);
      document.body.classList.add("imprimindo");
      const tituloAntes = document.title;
      document.title = "Etiquetas " + new Date().toISOString().slice(0, 10);
      const fim = () => { document.body.classList.remove("imprimindo"); document.title = tituloAntes; window.removeEventListener("afterprint", fim); };
      window.addEventListener("afterprint", fim);
      setTimeout(() => { window.print(); setTimeout(fim, 1500); }, 150);
    } catch (err) {
      setMsg($("ivMsg"), err.message, true);
    }
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    if (ligarEventos.feito) return;
    ligarEventos.feito = true;
    document.querySelectorAll("#ivAbas .cfg-tab").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; render(); }));
    $("ivEmpresa").addEventListener("change", () => {
      st.empresaId = $("ivEmpresa").value;
      try { localStorage.setItem("axia-inv-empresa", st.empresaId); } catch (e) {}
      escutar();
      render();
    });
    let t = null;
    $("ivBusca").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = $("ivBusca").value; render(); }, 200); });
    $("ivFUnidade").addEventListener("change", () => { st.filtro.unidade = $("ivFUnidade").value; render(); });
    $("ivFTipo").addEventListener("change", () => { st.filtro.tipo = $("ivFTipo").value; render(); });
    $("ivFStatus").addEventListener("change", () => { st.filtro.status = $("ivFStatus").value; render(); });
    $("formAtivo").addEventListener("submit", salvarAtivo);
    $("ivTodosCampos").addEventListener("change", ajustarGrupos);
    const addFotos = (files) => {
      const livres = 3 - (((st.edicao && st.edicao.fotos) || []).length + st.novasFotos.length);
      [...files].filter((f) => /^image\//i.test(f.type)).slice(0, Math.max(0, livres)).forEach((f) => st.novasFotos.push(f));
      renderAnexosEditor();
    };
    $("ivFotoInput").addEventListener("change", (e) => { addFotos(e.target.files); e.target.value = ""; });
    $("ivCameraInput").addEventListener("change", (e) => { addFotos(e.target.files); e.target.value = ""; });
    $("ivNfInput").addEventListener("change", (e) => { st.novaNf = e.target.files[0] || null; e.target.value = ""; renderAnexosEditor(); });
    $("btnIvFoto").addEventListener("click", () => $("ivFotoInput").click());
    $("btnIvCamera").addEventListener("click", () => $("ivCameraInput").click());
    $("btnIvNf").addEventListener("click", () => $("ivNfInput").click());
    $("btnIvEditar").addEventListener("click", () => { const a = st.detalhe; $("dlgAtivoDet").close(); if (a) abrirEditor(a.id); });
    $("btnIvEtiqueta").addEventListener("click", () => { if (st.detalhe) imprimirEtiquetas([st.detalhe]); });
    $("btnIvExcluir").addEventListener("click", excluirAtivo);
    $("ivImpArquivo").addEventListener("change", lerArquivoImportacao);
    $("btnIvImpConfirmar").addEventListener("click", confirmarImportacao);
    $("ivMvEmpresa").addEventListener("change", unidadesDoDestino);
    $("btnIvMover").addEventListener("click", confirmarMover);
    ["dlgAtivo", "dlgAtivoDet", "dlgIvImportar", "dlgIvMover"].forEach((id) => {
      $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => $(id).close()));
    });
  }

  return { entrar, sair };
}
