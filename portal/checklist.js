// Área do cliente Axia: módulo de Checklist (Etapa 6).
//
// Firestore:
//   empresas/{e}/checklists/{id}  -> modelo { nome, descricao, aplicaEm: "unidades" | "matriz" | "ambas", ativo,
//                                     secoes: [{ id, titulo, perguntas: [Pergunta] }], criadoEm, atualizadoEm }
//     Pergunta = { id, texto, ajuda, tipo, peso, obrigatoria, foto: "nao" | "opcional" | "obrigatoria",
//                  soCamera, permiteNA, zera, opcoes: [{ id, texto, nc }] }   (opcoes só na múltipla escolha)
//   empresas/{e}/aplicacoes/{id}  -> { modeloId, modelo: { nome, secoes } (cópia na hora de aplicar),
//                                     unidadeId, unidadeNome, aplicador: { email, nome }, participantes: [emails],
//                                     status: "rascunho" | "concluida", iniciadoEm, concluidoEm, atualizadoEm,
//                                     respostas: { [perguntaId]: { valor, obs, fotos: [anexo], acao: { oque, prazo, resp } } },
//                                     nota, pontos, pontosMax, ncs, zerada,
//                                     acoes: [{ id, perguntaId, pergunta, secao, oque, prazo, responsavel: { email, nome },
//                                               status: "aberta" | "andamento" | "concluida", comentario, concluidaEm }] }
// Pontuação: sim/conforme/opção sem não conformidade = peso; não/não conforme/opção marcada como não conformidade = 0;
// nota de 0 a 10 = peso × nota ÷ 10 (abaixo de 6 é não conformidade); "não se aplica" sai da conta;
// texto, número, data e foto não pontuam. Questão "zera a avaliação" em não conformidade deixa a nota final em 0.
// Fotos: arquivos privados no Google Drive, pelo robô Axia Monitor (acao "anexo", alvo "aplicacao").
// Etapa P3: empresas/{e}/checklistAgenda/{id} -> { modeloId, modeloNome, unidadeId, unidadeNome, responsavel: { email, nome },
//   frequencia: "diaria" | "semanal" | "quinzenal" | "mensal", inicio: "AAAA-MM-DD", ativo, ultimaEm, ultimaNota, ultimaAplicacaoId,
//   alertaCiclo (gravado pelo robô: data de vencimento já avisada) }. Vence em (ultimaEm ou inicio) + período.

const TIPOS = {
  simnao: "Sim / Não",
  conforme: "Conforme / Não conforme",
  nota: "Nota de 0 a 10",
  multipla: "Múltipla escolha",
  texto: "Texto",
  numero: "Número",
  data: "Data",
  foto: "Só foto"
};
const PONTUA = ["simnao", "conforme", "nota", "multipla"];
export const FREQUENCIAS = { diaria: { nome: "Diária", dias: 1 }, semanal: { nome: "Semanal", dias: 7 }, quinzenal: { nome: "Quinzenal", dias: 14 }, mensal: { nome: "Mensal", dias: 30 } };
/** Próximo vencimento de uma agenda (Date, fim do dia) e a situação: "emdia" | "hoje" | "atrasado". */
export function vencimentoAgenda(ag, agora) {
  const f = FREQUENCIAS[ag.frequencia] || FREQUENCIAS.semanal;
  const ult = ag.ultimaEm ? (ag.ultimaEm.toDate ? ag.ultimaEm.toDate() : new Date(ag.ultimaEm)) : null;
  let base = ult ? new Date(ult.getTime() + f.dias * 86400000) : new Date((ag.inicio || new Date().toISOString().slice(0, 10)) + "T12:00:00");
  const vence = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 59, 59);
  const hoje = agora || new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const sit = vence < ini ? "atrasado" : vence.getTime() - ini.getTime() < 86400000 ? "hoje" : "emdia";
  return { vence, sit };
}
const APLICA = { unidades: "Unidades (lojas)", matriz: "Matriz", ambas: "Matriz e unidades" };
const ACAO_STATUS = { aberta: "Aberta", andamento: "Em andamento", concluida: "Concluída" };
const NOTA_NC = 6;
const MAX_ANEXO = 10 * 1024 * 1024;

/* ============================================================
 * Cálculo da nota (puro, testável)
 * ============================================================ */
export function ehNC(p, r) {
  if (!r || r.valor === undefined || r.valor === null || r.valor === "" || r.valor === "na") return false;
  if (p.tipo === "simnao") return r.valor === "nao";
  if (p.tipo === "conforme") return r.valor === "nc";
  if (p.tipo === "nota") return Number(r.valor) < NOTA_NC;
  if (p.tipo === "multipla") return !!((p.opcoes || []).find((o) => o.id === r.valor) || {}).nc;
  return false;
}
export function calcularNota(secoes, respostas) {
  let pontos = 0, max = 0, ncs = 0, zerada = false, respondidas = 0, total = 0;
  const porSecao = [];
  (secoes || []).forEach((s) => {
    let sp = 0, sm = 0;
    (s.perguntas || []).forEach((p) => {
      total++;
      const r = (respostas || {})[p.id];
      const tem = r && r.valor !== undefined && r.valor !== null && r.valor !== "";
      if (tem || (p.tipo === "foto" && r && (r.fotos || []).length)) respondidas++;
      if (!PONTUA.includes(p.tipo)) return;
      const peso = Number(p.peso) || 0;
      if (!tem || r.valor === "na") return;
      sm += peso;
      if (ehNC(p, r)) { ncs++; if (p.zera) zerada = true; }
      if (p.tipo === "nota") sp += peso * Math.max(0, Math.min(10, Number(r.valor))) / 10;
      else if (!ehNC(p, r)) sp += peso;
    });
    pontos += sp; max += sm;
    porSecao.push({ id: s.id, titulo: s.titulo, pontos: sp, max: sm, nota: sm ? Math.round((sp * 1000) / sm) / 10 : null });
  });
  const nota = zerada ? 0 : max ? Math.round((pontos * 1000) / max) / 10 : null;
  return { nota, pontos: Math.round(pontos * 100) / 100, pontosMax: max, ncs, zerada, respondidas, total, porSecao };
}
const corNota = (n) => (n === null || n === undefined ? "" : n >= 85 ? "nota-boa" : n >= 70 ? "nota-media" : "nota-ruim");
const fmtNota = (n) => (n === null || n === undefined ? "—" : String(n).replace(".", ","));

/* ============================================================
 * Módulo
 * ============================================================ */
export function criarChecklist(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, baixarCsv, roboUrl } = ctx;
  const { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp } = fs;

  const st = {
    empresaId: "", empresas: [], iniciado: false, aba: "aplicar", modelos: [], aplicacoes: [], unsubs: [],
    unidades: [], usuarios: null, ap: null, salvarTimer: null, salvando: false, pendente: false,
    edModelo: null, previas: new Map(), agendas: [], painelPer: "90"
  };
  const ehGestor = () => estado.admin || estado.master;
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  const euNome = () => (estado.perfil && estado.perfil.nome) || estado.email;
  const novoId = () => Math.random().toString(36).slice(2, 10);
  const col = (nome) => collection(db, "empresas", st.empresaId, nome);

  /* ---------- robô (fotos) ---------- */
  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "anexo", alvo: "aplicacao", idToken, empresaId: st.empresaId }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "Falha ao processar a foto.");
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
  async function enviarFoto(apId, arquivo) {
    const a = await reduzirImagem(arquivo);
    if (a.size > MAX_ANEXO) throw new Error("Foto maior que 10 MB.");
    const nome = "foto-" + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "") + ".jpg";
    const j = await robo({ op: "enviar", aplicacaoId: apId, nome: a.name && !/^image\./i.test(a.name) ? a.name : nome, tipo: a.type || "image/jpeg", dados: await lerBase64(a) });
    return j.anexo;
  }
  function urlFoto(apId, anexo) {
    if (!st.previas.has(anexo.id)) {
      const p = robo({ op: "baixar", aplicacaoId: apId, arquivoId: anexo.id }).then((j) => {
        const bin = atob(j.dados);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: j.tipo || "image/jpeg" }));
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
  function miniatura(apId, anexo, aoRemover) {
    const fig = el("span", { class: "anx-item" }, [el("span", { class: "muted small", style: "padding:6px", text: "..." })]);
    urlFoto(apId, anexo).then((url) => {
      fig.textContent = "";
      const img = el("img", { src: url, alt: anexo.nome });
      img.addEventListener("click", () => verImagem(url, anexo.nome));
      fig.appendChild(img);
      if (aoRemover) {
        const rm = el("button", { type: "button", class: "anx-rm", "aria-label": "Tirar foto " + anexo.nome, text: "×" });
        rm.addEventListener("click", aoRemover);
        fig.appendChild(rm);
      }
    }).catch(() => { fig.textContent = "📷"; fig.title = "Não foi possível carregar a foto"; });
    return fig;
  }

  /* ---------- carga ---------- */
  async function entrar(params) {
    params = params || {};
    if (!st.iniciado) {
      st.iniciado = true;
      ligarEventos();
      if (estado.admin) {
        const es = await getDocs(collection(db, "empresas")).catch(() => null);
        st.empresas = es ? es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome))) : [];
        let salvo = ""; try { salvo = localStorage.getItem("axia-chk-empresa") || ""; } catch (e) {}
        st.empresaId = st.empresas.some((e) => e.id === salvo) ? salvo : estado.empresa.id;
      } else {
        st.empresaId = estado.empresa.id;
      }
      escutar();
    }
    const selE = $("ckEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    document.querySelectorAll("#ckAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor() && ["modelos", "agenda"].includes(st.aba)) st.aba = "aplicar";
    render();
  }

  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.iniciado = false;
    st.modelos = []; st.aplicacoes = []; st.unidades = []; st.usuarios = null;
    st.previas.forEach((p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {}));
    st.previas.clear();
  }

  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = [];
    st.unidades = []; st.usuarios = null;
    const erro = (err) => setMsg($("ckMsg"), "Não foi possível carregar o checklist: " + (err.code || err.message), true);
    st.unsubs.push(onSnapshot(col("checklists"), (s) => {
      st.modelos = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })))
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      render();
    }, erro));
    const q = ehGestor()
      ? query(col("aplicacoes"), orderBy("iniciadoEm", "desc"), limit(300))
      : query(col("aplicacoes"), where("participantes", "array-contains", estado.email));
    st.unsubs.push(onSnapshot(q, (s) => {
      st.aplicacoes = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })))
        .sort((a, b) => (tsData(b.iniciadoEm) || 0) - (tsData(a.iniciadoEm) || 0));
      if (st.ap && !st.salvando) {
        const novo = st.aplicacoes.find((x) => x.id === st.ap.id);
        if (novo && novo.status !== st.ap.status) st.ap = novo;
      }
      render();
    }, erro));
    st.unsubs.push(onSnapshot(col("checklistAgenda"), (s) => {
      st.agendas = s.docs.map((d) => Object.assign({ id: d.id }, d.data({ serverTimestamps: "estimate" })));
      render();
    }, () => { st.agendas = []; }));
    unidadesEmpresa().then(render).catch(() => {});
  }

  async function unidadesEmpresa() {
    if (st.unidades.length) return st.unidades;
    if (ehGestor()) {
      const us = await getDocs(col("unidades"));
      st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada")
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    } else {
      st.unidades = estado.unidades.filter((u) => u.situacao !== "desligada");
    }
    return st.unidades;
  }
  async function usuariosEmpresa() {
    if (st.usuarios) return st.usuarios;
    if (!ehGestor()) { st.usuarios = [{ email: estado.email, nome: euNome() }]; return st.usuarios; }
    const us = await getDocs(query(collection(db, "usuarios"), where("empresaId", "==", st.empresaId)));
    st.usuarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data())).filter((u) => u.ativo === true)
      .sort((a, b) => String(a.nome || a.email).localeCompare(String(b.nome || b.email)));
    return st.usuarios;
  }

  /* ---------- telas ---------- */
  function render() {
    if (!$("ckConteudo")) return;
    document.querySelectorAll("#ckAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.getAttribute("data-aba") === st.aba));
    $("ckFiltros").hidden = st.aba !== "historico";
    const box = $("ckConteudo");
    box.textContent = "";
    st.rv = (st.rv || 0) + 1;
    if (st.aba === "aplicar") renderAplicar(box);
    else if (st.aba === "historico") renderHistorico(box);
    else if (st.aba === "acoes") renderAcoes(box);
    else if (st.aba === "modelos") renderModelos(box);
    else if (st.aba === "agenda") renderAgenda(box);
    else if (st.aba === "painel") renderPainel(box);
    const abertas = minhasAcoesAbertas().length + minhasAgendasVencidas().length;
    const c = $("ckCntAcoes");
    c.hidden = !abertas; c.textContent = String(abertas);
  }

  function modelosQuePossoAplicar(unidade) {
    return st.modelos.filter((m) => m.ativo !== false && (m.secoes || []).some((s) => (s.perguntas || []).length)
      && (!unidade || m.aplicaEm === "ambas" || !m.aplicaEm
          || (m.aplicaEm === "matriz" ? unidade.tipo === "matriz" : unidade.tipo !== "matriz")));
  }

  const minhasAgendas = () => st.agendas.filter((g) => g.ativo !== false && g.responsavel && g.responsavel.email === estado.email);
  const minhasAgendasVencidas = () => minhasAgendas().filter((g) => vencimentoAgenda(g).sit !== "emdia");
  const SIT_AG = { atrasado: ["Atrasado", "tag-nc"], hoje: ["Vence hoje", "tag-novo"], emdia: ["Em dia", ""] };

  function renderAplicar(box) {
    const unidades = st.unidades;
    const minhas = minhasAgendas().map((g) => Object.assign({ v: vencimentoAgenda(g) }, g)).sort((a, b) => a.v.vence - b.v.vence);
    if (minhas.length) {
      const ag = el("section", { class: "p-card" }, [el("h2", { text: "Minha agenda de checklists" })]);
      minhas.forEach((g) => {
        const [txt, cls] = SIT_AG[g.v.sit];
        const bt = el("button", { type: "button", class: "pill-btn " + (g.v.sit === "emdia" ? "btn-ghost" : "btn-primary"), text: "Aplicar agora" });
        const msg = el("span", { class: "msg small" });
        bt.addEventListener("click", () => iniciarAplicacao(g.modeloId, g.unidadeId, bt, msg));
        ag.appendChild(el("div", { class: "ck-linha" }, [
          el("div", {}, [el("b", { text: g.modeloNome }), el("span", { class: "muted small", text: (g.unidadeNome || "Sem unidade") + " · " + (FREQUENCIAS[g.frequencia] || {}).nome + " · vence " + g.v.vence.toLocaleDateString("pt-BR") })]),
          el("div", { class: "row-btns" }, [el("span", { class: "tag " + cls, text: txt }), bt, msg])
        ]));
      });
      box.appendChild(ag);
    }
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Aplicar um checklist" })]);
    const selU = el("select", { id: "ckNovaUnidade", "aria-label": "Unidade" });
    selU.appendChild(el("option", { value: "", text: unidades.length ? "Escolha a unidade" : "Sem unidade" }));
    unidades.forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome })));
    if (unidades.length === 1) selU.value = unidades[0].id;
    const selM = el("select", { id: "ckNovoModelo", "aria-label": "Checklist" });
    const preencherModelos = () => {
      const u = unidades.find((x) => x.id === selU.value);
      selM.textContent = "";
      const ms = modelosQuePossoAplicar(u);
      selM.appendChild(el("option", { value: "", text: ms.length ? "Escolha o checklist" : "Nenhum checklist disponível" }));
      ms.forEach((m) => selM.appendChild(el("option", { value: m.id, text: m.nome })));
      if (ms.length === 1) selM.value = ms[0].id;
    };
    selU.addEventListener("change", preencherModelos);
    preencherModelos();
    const bt = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "Começar" });
    const msg = el("p", { class: "msg", role: "status" });
    bt.addEventListener("click", () => iniciarAplicacao(selM.value, selU.value, bt, msg));
    card.appendChild(el("div", { class: "ck-novo" }, [
      el("label", { class: "f-field" }, [el("span", { text: "Unidade" }), selU]),
      el("label", { class: "f-field" }, [el("span", { text: "Checklist" }), selM]),
      bt
    ]));
    card.appendChild(msg);
    if (!st.modelos.length) card.appendChild(el("p", { class: "muted small", text: ehGestor() ? "Crie o primeiro checklist na aba Modelos." : "A gestão ainda não criou checklists." }));
    box.appendChild(card);

    const rascunhos = st.aplicacoes.filter((a) => a.status === "rascunho" && a.aplicador && a.aplicador.email === estado.email);
    if (rascunhos.length) {
      const r = el("section", { class: "p-card" }, [el("h2", { text: "Continuar de onde parou" })]);
      rascunhos.forEach((a) => {
        const calc = calcularNota(a.modelo && a.modelo.secoes, a.respostas);
        const cont = el("button", { type: "button", class: "pill-btn btn-primary", text: "Continuar" });
        cont.addEventListener("click", () => abrirAplicacao(a.id));
        const del = el("button", { type: "button", class: "lnk-btn danger", text: "Descartar" });
        del.addEventListener("click", async () => {
          if (del.dataset.ok !== "1") { del.dataset.ok = "1"; del.textContent = "Confirmar descarte"; return; }
          await deleteDoc(doc(db, "empresas", st.empresaId, "aplicacoes", a.id)).catch((err) => setMsg($("ckMsg"), "Não foi possível descartar: " + (err.code || err.message), true));
        });
        r.appendChild(el("div", { class: "ck-linha" }, [
          el("div", {}, [el("b", { text: (a.modelo && a.modelo.nome) || "Checklist" }), el("span", { class: "muted small", text: (a.unidadeNome || "Sem unidade") + " · " + calc.respondidas + " de " + calc.total + " respondidas · " + dataCurta(a.iniciadoEm) })]),
          el("div", { class: "row-btns" }, [del, cont])
        ]));
      });
      box.appendChild(r);
    }
    const ultimas = st.aplicacoes.filter((a) => a.status === "concluida").slice(0, 5);
    if (ultimas.length) {
      const u = el("section", { class: "p-card" }, [el("h2", { text: "Últimos concluídos" })]);
      ultimas.forEach((a) => u.appendChild(linhaAplicacao(a)));
      box.appendChild(u);
    }
  }

  function linhaAplicacao(a) {
    const b = el("button", { type: "button", class: "ck-linha ck-linha-bt" }, [
      el("div", {}, [el("b", { text: (a.modelo && a.modelo.nome) || "Checklist" }),
        el("span", { class: "muted small", text: (a.unidadeNome || "Sem unidade") + " · " + (a.aplicador ? a.aplicador.nome : "—") + " · " + dataCurta(a.concluidoEm || a.iniciadoEm) })]),
      el("div", { class: "ck-dir" }, [
        a.ncs ? el("span", { class: "tag tag-nc", text: a.ncs + " não conformidade" + (a.ncs > 1 ? "s" : "") }) : null,
        el("span", { class: "ck-nota " + corNota(a.nota), text: fmtNota(a.nota) })
      ])
    ]);
    b.addEventListener("click", () => abrirResultado(a.id));
    return b;
  }

  function renderHistorico(box) {
    const selM = $("ckFModelo"), selU = $("ckFUnidade");
    const vm = selM.value, vu = selU.value;
    selM.textContent = ""; selU.textContent = "";
    selM.appendChild(el("option", { value: "", text: "Todos os checklists" }));
    [...new Set(st.aplicacoes.map((a) => a.modelo && a.modelo.nome).filter(Boolean))].sort().forEach((n) => selM.appendChild(el("option", { value: n, text: n })));
    selU.appendChild(el("option", { value: "", text: "Todas as unidades" }));
    [...new Set(st.aplicacoes.map((a) => a.unidadeNome).filter(Boolean))].sort().forEach((n) => selU.appendChild(el("option", { value: n, text: n })));
    selM.value = vm; selU.value = vu;
    const dias = Number($("ckFPeriodo").value || 0);
    const desde = dias ? Date.now() - dias * 86400000 : 0;
    const lista = st.aplicacoes.filter((a) => a.status === "concluida"
      && (!selM.value || (a.modelo && a.modelo.nome) === selM.value)
      && (!selU.value || a.unidadeNome === selU.value)
      && (!desde || (tsData(a.concluidoEm) || 0) >= desde));
    st.histFiltrado = lista;
    const notas = lista.map((a) => a.nota).filter((n) => n !== null && n !== undefined);
    const media = notas.length ? Math.round((notas.reduce((x, y) => x + y, 0) / notas.length) * 10) / 10 : null;
    const acoes = lista.flatMap((a) => a.acoes || []);
    box.appendChild(el("div", { class: "kpis" }, [
      kpi("APLICADOS", lista.length),
      kpi("NOTA MÉDIA", fmtNota(media)),
      kpi("NÃO CONFORMIDADES", lista.reduce((x, a) => x + (a.ncs || 0), 0)),
      kpi("AÇÕES EM ABERTO", acoes.filter((x) => x.status !== "concluida").length)
    ]));
    const card = el("section", { class: "p-card ck-lista" });
    if (!lista.length) card.appendChild(el("p", { class: "muted", text: "Nenhum checklist concluído com esses filtros." }));
    lista.forEach((a) => card.appendChild(linhaAplicacao(a)));
    box.appendChild(card);
  }
  function kpi(rotulo, valor) {
    return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: rotulo }), el("b", { class: "kpi-val", text: String(valor) })]);
  }
  function exportarHistorico() {
    const lista = st.histFiltrado || [];
    const linhas = [["Checklist", "Unidade", "Aplicado por", "Concluído em", "Nota", "Pontos", "Pontos possíveis", "Não conformidades", "Zerado"]];
    lista.forEach((a) => linhas.push([(a.modelo && a.modelo.nome) || "", a.unidadeNome || "", a.aplicador ? a.aplicador.nome : "", dataCurta(a.concluidoEm),
      a.nota === null || a.nota === undefined ? "" : String(a.nota).replace(".", ","), String(a.pontos || 0).replace(".", ","), a.pontosMax || 0, a.ncs || 0, a.zerada ? "Sim" : "Não"]));
    baixarCsv("checklists-" + st.empresaId + "-" + new Date().toISOString().slice(0, 10) + ".csv", linhas);
  }

  /* ---------- agenda de aplicação (Etapa P3, gestão) ---------- */
  async function renderAgenda(box) {
    const vez = st.rv;
    const unidades = await unidadesEmpresa().catch(() => []);
    const usuarios = await usuariosEmpresa().catch(() => []);
    if (vez !== st.rv) return; // a tela já foi redesenhada enquanto carregava
    const card = el("section", { class: "p-card" }, [el("h2", { text: "Programar checklist" }),
      el("p", { class: "muted small", text: "Defina quem aplica qual checklist em cada unidade e com que frequência. O responsável vê a agenda na aba Aplicar e recebe aviso por e-mail e no celular quando vence." })]);
    const selM = el("select", { "aria-label": "Checklist" }, [el("option", { value: "", text: "Checklist..." })].concat(st.modelos.filter((m) => m.ativo !== false).map((m) => el("option", { value: m.id, text: m.nome }))));
    const selU = el("select", { "aria-label": "Unidade", multiple: true, size: "4" }, unidades.map((u) => el("option", { value: u.id, text: u.nome })));
    const selR = el("select", { "aria-label": "Responsável" }, [el("option", { value: "", text: "Responsável..." })].concat(usuarios.map((u) => el("option", { value: u.email, text: u.nome || u.email }))));
    const selF = el("select", { "aria-label": "Frequência" }, Object.entries(FREQUENCIAS).map(([k, v]) => el("option", { value: k, text: v.nome })));
    selF.value = "semanal";
    const ini = el("input", { type: "date", "aria-label": "Primeira data", value: new Date().toLocaleDateString("sv-SE") });
    const bt = el("button", { type: "button", class: "pill-btn btn-primary", text: "Programar" });
    const msg = el("p", { class: "msg", role: "status" });
    bt.addEventListener("click", async () => {
      const m = st.modelos.find((x) => x.id === selM.value);
      const us = [...selU.selectedOptions].map((o) => o.value);
      const r = usuarios.find((x) => x.email === selR.value);
      if (!m) return setMsg(msg, "Escolha o checklist.", true);
      if (!us.length && unidades.length) return setMsg(msg, "Escolha uma ou mais unidades (Ctrl ou toque longo para várias).", true);
      if (!r) return setMsg(msg, "Escolha o responsável.", true);
      bt.disabled = true;
      try {
        for (const uid of us.length ? us : [""]) {
          const u = unidades.find((x) => x.id === uid);
          await addDoc(col("checklistAgenda"), { modeloId: m.id, modeloNome: m.nome, unidadeId: uid, unidadeNome: u ? u.nome : "", responsavel: { email: r.email, nome: r.nome || r.email },
            frequencia: selF.value, inicio: ini.value || new Date().toLocaleDateString("sv-SE"), ativo: true, criadoEm: serverTimestamp(), ultimaEm: null });
        }
        setMsg($("ckMsg"), "Programado" + (us.length > 1 ? " para " + us.length + " unidades." : "."));
      } catch (err) { setMsg(msg, "Não foi possível programar: " + (err.code || err.message), true); }
      bt.disabled = false;
    });
    card.appendChild(el("div", { class: "ck-agenda-form" }, [
      el("label", { class: "f-field" }, [el("span", { text: "Checklist" }), selM]),
      el("label", { class: "f-field" }, [el("span", { text: "Unidades" }), selU]),
      el("label", { class: "f-field" }, [el("span", { text: "Responsável" }), selR]),
      el("label", { class: "f-field" }, [el("span", { text: "Frequência" }), selF]),
      el("label", { class: "f-field" }, [el("span", { text: "A partir de" }), ini]), bt]));
    card.appendChild(msg);
    box.appendChild(card);
    const lista = st.agendas.map((g) => Object.assign({ v: vencimentoAgenda(g) }, g)).sort((a, b) => (a.ativo === false) - (b.ativo === false) || a.v.vence - b.v.vence);
    const atras = lista.filter((g) => g.ativo !== false && g.v.sit === "atrasado").length;
    box.appendChild(el("div", { class: "kpis" }, [kpi("PROGRAMADOS", lista.filter((g) => g.ativo !== false).length), kpi("ATRASADOS", atras), kpi("VENCEM HOJE", lista.filter((g) => g.ativo !== false && g.v.sit === "hoje").length)]));
    const tb = el("tbody");
    lista.forEach((g) => {
      const [txt, cls] = g.ativo === false ? ["Pausado", ""] : SIT_AG[g.v.sit];
      const pausa = el("button", { type: "button", class: "lnk-btn", text: g.ativo === false ? "Retomar" : "Pausar" });
      pausa.addEventListener("click", () => updateDoc(doc(db, "empresas", st.empresaId, "checklistAgenda", g.id), { ativo: g.ativo === false }).catch((err) => setMsg($("ckMsg"), err.code || err.message, true)));
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Excluir" });
      rm.addEventListener("click", () => {
        if (rm.dataset.ok !== "1") { rm.dataset.ok = "1"; rm.textContent = "Confirmar"; return; }
        deleteDoc(doc(db, "empresas", st.empresaId, "checklistAgenda", g.id)).catch((err) => setMsg($("ckMsg"), err.code || err.message, true));
      });
      tb.appendChild(el("tr", { class: g.ativo === false ? "off" : "" }, [el("td", {}, [el("b", { text: g.modeloNome })]), el("td", { text: g.unidadeNome || "—" }),
        el("td", { text: g.responsavel ? g.responsavel.nome : "—" }), el("td", { text: (FREQUENCIAS[g.frequencia] || {}).nome || g.frequencia }),
        el("td", { text: g.ultimaEm ? dataCurta(g.ultimaEm) + (g.ultimaNota != null ? " · nota " + fmtNota(g.ultimaNota) : "") : "Nunca" }),
        el("td", { text: g.v.vence.toLocaleDateString("pt-BR") }), el("td", {}, [el("span", { class: "tag " + cls, text: txt })]), el("td", { class: "td-acoes" }, [pausa, rm])]));
    });
    if (!lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "8", class: "muted", text: "Nada programado ainda." })]));
    box.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, ["Checklist", "Unidade", "Responsável", "Frequência", "Última aplicação", "Vence", "Situação", ""].map((h) => el("th", { text: h })))]), tb])]));
  }

  /* ---------- painel (Etapa P3) ---------- */
  function renderPainel(box) {
    const per = el("select", { "aria-label": "Período do painel" }, [["30", "Últimos 30 dias"], ["90", "Últimos 90 dias"], ["180", "Últimos 6 meses"], ["365", "Últimos 12 meses"]].map(([v, t]) => el("option", { value: v, text: t })));
    per.value = st.painelPer;
    per.addEventListener("change", () => { st.painelPer = per.value; render(); });
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar ações (CSV)" });
    csv.addEventListener("click", () => {
      const linhas = [["Checklist", "Unidade", "Seção", "Pergunta", "O que fazer", "Responsável", "Prazo", "Situação", "Concluída em"]];
      todasAcoes().forEach((x) => linhas.push([(x.ap.modelo && x.ap.modelo.nome) || "", x.ap.unidadeNome || "", x.secao || "", x.pergunta || "", x.oque || "", x.responsavel ? x.responsavel.nome : "", x.prazo || "", ACAO_STATUS[x.status] || x.status, x.concluidaEm ? dataCurta(x.concluidaEm) : ""]));
      baixarCsv("checklist-acoes-" + new Date().toISOString().slice(0, 10) + ".csv", linhas);
    });
    box.appendChild(el("div", { class: "cfg-filtros" }, [per, csv]));
    const desde = Date.now() - Number(st.painelPer) * 86400000;
    const lista = st.aplicacoes.filter((a) => a.status === "concluida" && (tsData(a.concluidoEm) || 0) >= desde);
    const notas = lista.map((a) => a.nota).filter((n) => n != null);
    const media = notas.length ? Math.round((notas.reduce((x, y) => x + y, 0) / notas.length) * 10) / 10 : null;
    const atras = st.agendas.filter((g) => g.ativo !== false && vencimentoAgenda(g).sit === "atrasado").length;
    box.appendChild(el("div", { class: "kpis" }, [kpi("APLICADOS", lista.length), kpi("NOTA MÉDIA", fmtNota(media)),
      kpi("NÃO CONFORMIDADES", lista.reduce((x, a) => x + (a.ncs || 0), 0)), kpi("AGENDA ATRASADA", atras)]));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhum checklist concluído no período." })); return; }
    const grade = el("div", { class: "ck-painel" });
    // Ranking das unidades (nota média)
    const porU = new Map();
    lista.forEach((a) => { const k = a.unidadeNome || "Sem unidade"; const o = porU.get(k) || { n: 0, soma: 0, cont: 0, ult: null }; o.n++; if (a.nota != null) { o.soma += a.nota; o.cont++; } if (!o.ult || (tsData(a.concluidoEm) || 0) > (tsData(o.ult.concluidoEm) || 0)) o.ult = a; porU.set(k, o); });
    const rank = [...porU].map(([k, o]) => ({ k, media: o.cont ? Math.round((o.soma / o.cont) * 10) / 10 : null, n: o.n, ult: o.ult })).sort((a, b) => (b.media ?? -1) - (a.media ?? -1));
    grade.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Ranking das unidades" }), el("ol", { class: "ck-rank" }, rank.map((r) => el("li", {}, [
      el("span", { text: r.k }), el("span", { class: "ck-barra" }, [el("span", { class: corNota(r.media), style: "width:" + Math.max(2, r.media || 0) + "%" })]),
      el("b", { class: "ck-nota " + corNota(r.media), text: fmtNota(r.media) }), el("span", { class: "muted small", text: r.n + "×" })])))]));
    // Evolução por mês
    const meses = new Map();
    lista.forEach((a) => { const d = tsData(a.concluidoEm); if (!d || a.nota == null) return; const k = d.toISOString().slice(0, 7); const o = meses.get(k) || { soma: 0, n: 0 }; o.soma += a.nota; o.n++; meses.set(k, o); });
    const ev = [...meses].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
    grade.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Nota média por mês" }), el("div", { class: "ck-evol" }, ev.map(([k, o]) => {
      const m = Math.round((o.soma / o.n) * 10) / 10;
      return el("div", { class: "ck-evol-col", title: k + ": " + fmtNota(m) + " (" + o.n + ")" }, [el("span", { class: "ck-evol-v", text: fmtNota(m) }), el("span", { class: "ck-evol-b " + corNota(m), style: "height:" + Math.max(4, m) + "%" }), el("span", { class: "muted small", text: k.slice(5) + "/" + k.slice(2, 4) })]);
    }))]));
    // Não conformidades mais frequentes
    const ncs = new Map();
    lista.forEach((a) => (a.acoes || []).forEach((x) => { const k = x.pergunta || "—"; const o = ncs.get(k) || { n: 0, secao: x.secao, chk: (a.modelo && a.modelo.nome) || "" }; o.n++; ncs.set(k, o); }));
    const top = [...ncs].sort((a, b) => b[1].n - a[1].n).slice(0, 10);
    grade.appendChild(el("section", { class: "p-card" }, [el("h3", { text: "Não conformidades mais frequentes" }),
      top.length ? el("ol", { class: "ck-rank" }, top.map(([k, o]) => el("li", {}, [el("span", {}, [k, el("span", { class: "muted small", style: "display:block", text: o.chk + (o.secao ? " · " + o.secao : "") })]), el("b", { text: o.n + "×" })]))) : el("p", { class: "muted", text: "Nenhuma no período." })]));
    // Por checklist
    const porM = new Map();
    lista.forEach((a) => { const k = (a.modelo && a.modelo.nome) || "—"; const o = porM.get(k) || { soma: 0, cont: 0, n: 0, ncs: 0 }; o.n++; o.ncs += a.ncs || 0; if (a.nota != null) { o.soma += a.nota; o.cont++; } porM.set(k, o); });
    grade.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("h3", { text: "Por checklist" }), el("table", { class: "u-table" }, [
      el("thead", {}, [el("tr", {}, ["Checklist", "Aplicados", "Nota média", "Não conformidades"].map((h) => el("th", { text: h })))]),
      el("tbody", {}, [...porM].map(([k, o]) => el("tr", {}, [el("td", { text: k }), el("td", { text: String(o.n) }), el("td", {}, [el("span", { class: "ck-nota " + corNota(o.cont ? o.soma / o.cont : null), text: fmtNota(o.cont ? Math.round((o.soma / o.cont) * 10) / 10 : null) })]), el("td", { text: String(o.ncs) })])))])]));
    box.appendChild(grade);
  }

  /* ---------- plano de ação ---------- */
  function todasAcoes() {
    return st.aplicacoes.filter((a) => a.status === "concluida")
      .flatMap((a) => (a.acoes || []).map((x) => Object.assign({ ap: a }, x)));
  }
  const minhasAcoesAbertas = () => todasAcoes().filter((x) => x.status !== "concluida" && x.responsavel && x.responsavel.email === estado.email);
  const acaoAtrasada = (x) => x.status !== "concluida" && x.prazo && new Date(x.prazo + "T23:59:59") < new Date();

  function renderAcoes(box) {
    const filtro = st.filtroAcoes || (ehGestor() ? "abertas" : "minhas");
    const barra = el("div", { class: "cfg-filtros" });
    const sel = el("select", { "aria-label": "Quais ações" });
    [["minhas", "Minhas ações em aberto"], ["abertas", "Todas em aberto"], ["atrasadas", "Atrasadas"], ["todas", "Todas, inclusive concluídas"]]
      .forEach(([v, t]) => sel.appendChild(el("option", { value: v, text: t })));
    sel.value = filtro;
    sel.addEventListener("change", () => { st.filtroAcoes = sel.value; render(); });
    barra.appendChild(sel);
    box.appendChild(barra);
    let lista = todasAcoes();
    if (filtro === "minhas") lista = lista.filter((x) => x.status !== "concluida" && x.responsavel && x.responsavel.email === estado.email);
    if (filtro === "abertas") lista = lista.filter((x) => x.status !== "concluida");
    if (filtro === "atrasadas") lista = lista.filter(acaoAtrasada);
    lista.sort((a, b) => (a.status === "concluida" ? 1 : 0) - (b.status === "concluida" ? 1 : 0) || String(a.prazo || "9").localeCompare(String(b.prazo || "9")));
    const card = el("section", { class: "p-card ck-lista" });
    if (!lista.length) card.appendChild(el("p", { class: "muted", text: "Nenhuma ação com esse filtro." }));
    lista.forEach((x) => card.appendChild(cardAcao(x)));
    box.appendChild(card);
  }

  function cardAcao(x) {
    const podeMexer = ehGestor() || (x.responsavel && x.responsavel.email === estado.email) || (x.ap.aplicador && x.ap.aplicador.email === estado.email);
    const sel = el("select", { "aria-label": "Situação da ação", disabled: !podeMexer });
    Object.entries(ACAO_STATUS).forEach(([v, t]) => sel.appendChild(el("option", { value: v, text: t })));
    sel.value = x.status || "aberta";
    const com = el("textarea", { rows: "2", maxlength: "1000", placeholder: "O que foi feito (opcional)", disabled: !podeMexer });
    com.value = x.comentario || "";
    const salvar = el("button", { type: "button", class: "pill-btn btn-primary", text: "Salvar", hidden: !podeMexer });
    const msg = el("span", { class: "msg small" });
    salvar.addEventListener("click", async () => {
      salvar.disabled = true;
      try {
        const acoes = (x.ap.acoes || []).map((a) => a.id !== x.id ? a : Object.assign({}, a, {
          status: sel.value, comentario: com.value.trim(),
          concluidaEm: sel.value === "concluida" ? (a.concluidaEm || new Date().toISOString()) : null
        }));
        await updateDoc(doc(db, "empresas", st.empresaId, "aplicacoes", x.ap.id), { acoes, atualizadoEm: serverTimestamp() });
        setMsg(msg, "Salvo.");
      } catch (err) {
        setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
      } finally {
        salvar.disabled = false;
      }
    });
    return el("div", { class: "ck-acao" + (acaoAtrasada(x) ? " atrasada" : "") + (x.status === "concluida" ? " feita" : "") }, [
      el("div", { class: "ck-acao-top" }, [
        el("b", { text: x.oque || "Corrigir a não conformidade" }),
        el("span", { class: "tag" + (acaoAtrasada(x) ? " tag-nc" : ""), text: x.prazo ? "Prazo " + x.prazo.split("-").reverse().join("/") + (acaoAtrasada(x) ? " · atrasada" : "") : "Sem prazo" })
      ]),
      el("span", { class: "muted small", text: x.pergunta + " · " + (x.ap.modelo ? x.ap.modelo.nome : "") + " · " + (x.ap.unidadeNome || "") }),
      el("span", { class: "muted small", text: "Responsável: " + (x.responsavel ? x.responsavel.nome : "—") }),
      el("div", { class: "ck-acao-form" }, [sel, com, el("div", { class: "row-btns" }, [salvar, msg])])
    ]);
  }

  /* ---------- aplicar ---------- */
  async function iniciarAplicacao(modeloId, unidadeId, bt, msg) {
    const m = st.modelos.find((x) => x.id === modeloId);
    if (!m) return setMsg(msg, "Escolha o checklist.", true);
    if (st.unidades.length && !unidadeId) return setMsg(msg, "Escolha a unidade.", true);
    const u = st.unidades.find((x) => x.id === unidadeId);
    bt.disabled = true;
    setMsg(msg, "Preparando...");
    try {
      const ref = await addDoc(col("aplicacoes"), {
        modeloId: m.id, modelo: { nome: m.nome, secoes: m.secoes || [] },
        unidadeId: unidadeId || "", unidadeNome: u ? u.nome : "",
        aplicador: { email: estado.email, nome: euNome() }, participantes: [estado.email],
        status: "rascunho", respostas: {}, iniciadoEm: serverTimestamp(), atualizadoEm: serverTimestamp()
      });
      setMsg(msg, "");
      st.ap = { id: ref.id, modeloId: m.id, modelo: { nome: m.nome, secoes: m.secoes || [] }, unidadeId, unidadeNome: u ? u.nome : "",
        aplicador: { email: estado.email, nome: euNome() }, participantes: [estado.email], status: "rascunho", respostas: {} };
      abrirTelaAplicacao();
    } catch (err) {
      setMsg(msg, "Não foi possível começar: " + (err.code || err.message), true);
    } finally {
      bt.disabled = false;
    }
  }
  function abrirAplicacao(id) {
    const a = st.aplicacoes.find((x) => x.id === id);
    if (!a) return;
    st.ap = JSON.parse(JSON.stringify(Object.assign({}, a, { iniciadoEm: null, concluidoEm: null, atualizadoEm: null })));
    st.ap.respostas = st.ap.respostas || {};
    abrirTelaAplicacao();
  }

  function abrirTelaAplicacao() {
    const a = st.ap;
    $("apTitulo").textContent = a.modelo.nome;
    $("apSub").textContent = (a.unidadeNome || "Sem unidade") + " · " + a.aplicador.nome;
    setMsg($("apMsg"), "");
    renderFormulario();
    atualizarProgresso();
    if (!$("dlgAplicar").open) $("dlgAplicar").showModal();
    usuariosEmpresa().then(() => renderFormulario()).catch(() => {});
  }

  function renderFormulario() {
    const a = st.ap, box = $("apCorpo");
    const rolagem = box.scrollTop;
    box.textContent = "";
    const totalPeso = (a.modelo.secoes || []).reduce((x, s) => x + (s.perguntas || []).reduce((y, p) => y + (PONTUA.includes(p.tipo) ? Number(p.peso) || 0 : 0), 0), 0);
    (a.modelo.secoes || []).forEach((s, si) => {
      const sec = el("section", { class: "ap-secao" }, [el("h3", { text: (si + 1) + ". " + s.titulo })]);
      (s.perguntas || []).forEach((p, pi) => sec.appendChild(cardPergunta(p, (si + 1) + "." + (pi + 1), totalPeso)));
      box.appendChild(sec);
    });
    box.scrollTop = rolagem;
  }

  function resposta(pid) {
    st.ap.respostas[pid] = st.ap.respostas[pid] || {};
    return st.ap.respostas[pid];
  }

  function cardPergunta(p, num, totalPeso) {
    const r = st.ap.respostas[p.id] || {};
    const card = el("div", { class: "ap-perg" + (ehNC(p, r) ? " nc" : ""), id: "perg-" + p.id });
    const marcas = [];
    if (p.obrigatoria) marcas.push(el("span", { class: "tag", text: "Obrigatória" }));
    if (p.zera) marcas.push(el("span", { class: "tag tag-nc", text: "Zera a avaliação" }));
    if (PONTUA.includes(p.tipo) && totalPeso) marcas.push(el("span", { class: "muted small", text: (Number(p.peso) || 0) + " pts (" + Math.round(((Number(p.peso) || 0) * 1000) / totalPeso) / 10 + "%)" }));
    card.appendChild(el("div", { class: "ap-perg-top" }, [el("b", { text: num + " " + p.texto }), el("div", { class: "tags" }, marcas)]));
    if (p.ajuda) card.appendChild(el("span", { class: "muted small", text: p.ajuda }));

    const escolhas = (opcoes) => {
      const g = el("div", { class: "ap-opcoes", role: "group", "aria-label": p.texto });
      opcoes.forEach(([v, t, tipo]) => {
        const b = el("button", { type: "button", class: "ap-op " + (tipo || "") + (r.valor === v ? " on" : ""), "aria-pressed": r.valor === v ? "true" : "false", text: t });
        b.addEventListener("click", () => { resposta(p.id).valor = r.valor === v ? "" : v; mudou(true); });
        g.appendChild(b);
      });
      return g;
    };
    const na = p.permiteNA ? [["na", "Não se aplica", "neutro"]] : [];
    if (p.tipo === "simnao") card.appendChild(escolhas([["sim", "Sim", "ok"], ["nao", "Não", "ruim"]].concat(na)));
    else if (p.tipo === "conforme") card.appendChild(escolhas([["c", "Conforme", "ok"], ["nc", "Não conforme", "ruim"]].concat(na)));
    else if (p.tipo === "multipla") card.appendChild(escolhas((p.opcoes || []).map((o) => [o.id, o.texto, o.nc ? "ruim" : "ok"]).concat(na)));
    else if (p.tipo === "nota") card.appendChild(escolhas([...Array(11).keys()].map((n) => [String(n), String(n), n < NOTA_NC ? "ruim" : "ok"]).concat(na)));
    else if (p.tipo === "texto" || p.tipo === "numero" || p.tipo === "data") {
      const inp = p.tipo === "texto" ? el("textarea", { rows: "2", maxlength: "2000", "aria-label": p.texto }) : el("input", { type: p.tipo === "numero" ? "number" : "date", step: "any", "aria-label": p.texto });
      inp.value = r.valor || "";
      inp.addEventListener("input", () => { resposta(p.id).valor = inp.value; mudou(false); });
      card.appendChild(inp);
    }

    // Fotos
    if (p.foto && p.foto !== "nao" || p.tipo === "foto") {
      const lista = el("div", { class: "anx-lista" });
      (r.fotos || []).forEach((f, i) => lista.appendChild(miniatura(st.ap.id, f, () => { resposta(p.id).fotos.splice(i, 1); mudou(true); })));
      const inp = el("input", { type: "file", accept: "image/*", class: "sr-only" });
      if (p.soCamera) inp.setAttribute("capture", "environment");
      const lbl = el("label", { class: "pill-btn btn-ghost foto-btn" }, ["📷 " + (p.soCamera ? "Tirar foto" : "Foto"), inp]);
      const status = el("span", { class: "muted small" });
      inp.addEventListener("change", async () => {
        const f = inp.files && inp.files[0];
        inp.value = "";
        if (!f) return;
        status.textContent = "Enviando foto...";
        try {
          const anexo = await enviarFoto(st.ap.id, f);
          const rr = resposta(p.id);
          rr.fotos = (rr.fotos || []).concat([anexo]);
          status.textContent = "";
          mudou(true);
        } catch (err) {
          status.textContent = err.message;
        }
      });
      card.appendChild(el("div", { class: "anx-bar" }, [lbl, status, (p.foto === "obrigatoria" || p.tipo === "foto") ? el("span", { class: "muted small", text: "Foto obrigatória" }) : null]));
      card.appendChild(lista);
    }

    // Comentário
    const obs = el("textarea", { rows: "2", maxlength: "1000", placeholder: "Comentário (opcional)", "aria-label": "Comentário" });
    obs.value = r.obs || "";
    obs.addEventListener("input", () => { resposta(p.id).obs = obs.value; mudou(false); });
    const abrirObs = el("button", { type: "button", class: "lnk-btn", text: r.obs ? "Comentário" : "+ Comentário" });
    obs.hidden = !r.obs;
    abrirObs.addEventListener("click", () => { obs.hidden = false; obs.focus(); abrirObs.hidden = true; });
    if (!r.obs) card.appendChild(abrirObs);
    card.appendChild(obs);

    // Plano de ação para a não conformidade
    if (ehNC(p, r)) {
      const ac = r.acao || {};
      const oque = el("textarea", { rows: "2", maxlength: "500", placeholder: "O que fazer para corrigir", "aria-label": "O que fazer" });
      oque.value = ac.oque || "";
      oque.addEventListener("input", () => { resposta(p.id).acao = Object.assign({}, resposta(p.id).acao, { oque: oque.value }); mudou(false); });
      const prazo = el("input", { type: "date", "aria-label": "Prazo da ação" });
      prazo.value = ac.prazo || "";
      prazo.addEventListener("change", () => { resposta(p.id).acao = Object.assign({}, resposta(p.id).acao, { prazo: prazo.value }); mudou(false); });
      const selR = el("select", { "aria-label": "Responsável pela ação" });
      (st.usuarios || [{ email: estado.email, nome: euNome() }]).forEach((u) => selR.appendChild(el("option", { value: u.email, text: u.nome || u.email })));
      selR.value = ac.resp || estado.email;
      selR.addEventListener("change", () => { resposta(p.id).acao = Object.assign({}, resposta(p.id).acao, { resp: selR.value }); mudou(false); });
      card.appendChild(el("div", { class: "ap-acao" }, [
        el("b", { class: "small", text: "Plano de ação" }), oque,
        el("div", { class: "ap-acao-linha" }, [
          el("label", { class: "f-field" }, [el("span", { text: "Prazo" }), prazo]),
          el("label", { class: "f-field" }, [el("span", { text: "Responsável" }), selR])
        ])
      ]));
    }
    return card;
  }

  /** Cada mudança salva sozinha em 1,5 s (rascunho). "redesenhar" refaz o formulário (botões, fotos, plano de ação). */
  function mudou(redesenhar) {
    if (redesenhar) renderFormulario();
    atualizarProgresso();
    st.pendente = true;
    $("apSalvo").textContent = "Salvando...";
    clearTimeout(st.salvarTimer);
    st.salvarTimer = setTimeout(salvarRascunho, 1500);
  }
  async function salvarRascunho() {
    if (!st.ap || st.ap.status !== "rascunho") return;
    if (st.salvando) { st.salvarTimer = setTimeout(salvarRascunho, 800); return; }
    st.salvando = true; st.pendente = false;
    try {
      await updateDoc(doc(db, "empresas", st.empresaId, "aplicacoes", st.ap.id), { respostas: st.ap.respostas, atualizadoEm: serverTimestamp() });
      $("apSalvo").textContent = st.pendente ? "Salvando..." : "Salvo";
    } catch (err) {
      $("apSalvo").textContent = "Não salvou (" + (err.code || err.message) + ")";
      st.pendente = true;
    } finally {
      st.salvando = false;
    }
  }
  function atualizarProgresso() {
    const c = calcularNota(st.ap.modelo.secoes, st.ap.respostas);
    $("apProgresso").textContent = c.respondidas + " de " + c.total + " respondidas";
    $("apBarra").style.width = (c.total ? Math.round((c.respondidas * 100) / c.total) : 0) + "%";
    $("apNotaParcial").textContent = "Nota parcial " + fmtNota(c.nota) + (c.ncs ? " · " + c.ncs + " NC" : "");
  }

  function faltando() {
    const out = [];
    (st.ap.modelo.secoes || []).forEach((s) => (s.perguntas || []).forEach((p) => {
      const r = st.ap.respostas[p.id] || {};
      const temValor = r.valor !== undefined && r.valor !== null && r.valor !== "";
      const fotos = (r.fotos || []).length;
      if (p.tipo === "foto") { if ((p.obrigatoria || p.foto === "obrigatoria") && !fotos) out.push(p); return; }
      if (p.obrigatoria && !temValor) { out.push(p); return; }
      if (p.foto === "obrigatoria" && temValor && r.valor !== "na" && !fotos) out.push(p);
    }));
    return out;
  }

  async function concluir() {
    const msg = $("apMsg");
    const falta = faltando();
    if (falta.length) {
      setMsg(msg, "Faltam " + falta.length + " questão(ões) obrigatória(s) ou com foto obrigatória. Indo para a primeira.", true);
      const alvo = $("perg-" + falta[0].id);
      if (alvo) { alvo.scrollIntoView({ behavior: "smooth", block: "center" }); alvo.classList.add("falta"); setTimeout(() => alvo.classList.remove("falta"), 2500); }
      return;
    }
    if ($("btnConcluirAp").dataset.ok !== "1") {
      $("btnConcluirAp").dataset.ok = "1";
      $("btnConcluirAp").textContent = "Confirmar conclusão";
      setMsg(msg, "Depois de concluir, as respostas não mudam mais. Confira e toque de novo.");
      setTimeout(() => { $("btnConcluirAp").dataset.ok = ""; $("btnConcluirAp").textContent = "Concluir"; }, 6000);
      return;
    }
    clearTimeout(st.salvarTimer);
    $("btnConcluirAp").disabled = true;
    setMsg(msg, "Concluindo...");
    try {
      const calc = calcularNota(st.ap.modelo.secoes, st.ap.respostas);
      const pessoas = st.usuarios || [];
      const nomeDe = (email) => ((pessoas.find((u) => u.email === email) || {}).nome) || (email === estado.email ? euNome() : email);
      const acoes = [];
      (st.ap.modelo.secoes || []).forEach((s) => (s.perguntas || []).forEach((p) => {
        const r = st.ap.respostas[p.id];
        if (!ehNC(p, r)) return;
        const ac = r.acao || {};
        const resp = ac.resp || estado.email;
        acoes.push({ id: novoId(), perguntaId: p.id, pergunta: p.texto, secao: s.titulo, oque: (ac.oque || "").trim() || "Corrigir: " + p.texto,
          prazo: ac.prazo || "", responsavel: { email: resp, nome: nomeDe(resp) }, status: "aberta", comentario: "", concluidaEm: null });
      }));
      const participantes = [...new Set([estado.email].concat(acoes.map((x) => x.responsavel.email)))];
      await updateDoc(doc(db, "empresas", st.empresaId, "aplicacoes", st.ap.id), {
        respostas: st.ap.respostas, status: "concluida", concluidoEm: serverTimestamp(), atualizadoEm: serverTimestamp(),
        nota: calc.nota, pontos: calc.pontos, pontosMax: calc.pontosMax, ncs: calc.ncs, zerada: calc.zerada, acoes, participantes
      });
      const id = st.ap.id;
      // Agenda (Etapa P3): este checklist nesta unidade conta como feito.
      const ags = st.agendas.filter((g) => g.modeloId === st.ap.modeloId && (g.unidadeId || "") === (st.ap.unidadeId || ""));
      await Promise.all(ags.map((g) => updateDoc(doc(db, "empresas", st.empresaId, "checklistAgenda", g.id), {
        ultimaEm: serverTimestamp(), ultimaNota: calc.nota, ultimaAplicacaoId: id
      }).catch(() => {})));
      $("dlgAplicar").close();
      st.ap = null;
      setTimeout(() => abrirResultado(id), 300);
    } catch (err) {
      setMsg(msg, "Não foi possível concluir: " + (err.code || err.message), true);
    } finally {
      $("btnConcluirAp").disabled = false;
      $("btnConcluirAp").dataset.ok = "";
      $("btnConcluirAp").textContent = "Concluir";
    }
  }

  /* ---------- resultado e PDF ---------- */
  function abrirResultado(id) {
    const a = st.aplicacoes.find((x) => x.id === id);
    if (!a) return;
    st.resultado = a;
    const box = $("rsCorpo");
    box.textContent = "";
    box.appendChild(relatorio(a, false));
    $("rsTitulo").textContent = (a.modelo && a.modelo.nome) || "Checklist";
    setMsg($("rsMsg"), "");
    if (!$("dlgResultado").open) $("dlgResultado").showModal();
  }

  /** Relatório do checklist aplicado. paraImpressao = versão para o PDF (fotos já carregadas). */
  function relatorio(a, paraImpressao, fotosUrl) {
    const calc = calcularNota(a.modelo && a.modelo.secoes, a.respostas);
    const wrap = el("div", { class: "ck-rel" + (paraImpressao ? " imp" : "") });
    wrap.appendChild(el("div", { class: "ck-rel-head" }, [
      el("div", {}, [
        paraImpressao ? el("h1", { text: (a.modelo && a.modelo.nome) || "Checklist" }) : null,
        el("p", { text: "Unidade: " + (a.unidadeNome || "—") }),
        el("p", { text: "Aplicado por " + (a.aplicador ? a.aplicador.nome : "—") + " em " + dataCurta(a.concluidoEm || a.iniciadoEm) }),
        a.zerada ? el("p", { class: "ck-zerada", text: "Avaliação zerada: houve não conformidade numa questão que zera a nota." }) : null
      ]),
      el("div", { class: "ck-nota-grande " + corNota(a.nota) }, [el("b", { text: fmtNota(a.nota) }), el("span", { text: "de 100 · " + String(a.pontos || 0).replace(".", ",") + " de " + (a.pontosMax || 0) + " pts" })])
    ]));
    const tabSec = el("table", { class: "u-table ck-sec" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Seção" }), el("th", { class: "n", text: "Pontos" }), el("th", { class: "n", text: "Nota" })])]),
      el("tbody", {}, calc.porSecao.map((s) => el("tr", {}, [el("td", { text: s.titulo }), el("td", { class: "n", text: String(Math.round(s.pontos * 10) / 10).replace(".", ",") + " / " + s.max }), el("td", { class: "n", text: fmtNota(s.nota) })])))
    ]);
    wrap.appendChild(el("div", { class: "tbl-wrap" }, [tabSec]));
    (a.modelo.secoes || []).forEach((s) => {
      const sec = el("section", { class: "ck-rel-sec" }, [el("h3", { text: s.titulo })]);
      (s.perguntas || []).forEach((p) => {
        const r = (a.respostas || {})[p.id] || {};
        const nc = ehNC(p, r);
        const linha = el("div", { class: "ck-rel-perg" + (nc ? " nc" : "") }, [
          el("div", { class: "ck-rel-perg-top" }, [el("span", { text: p.texto }), el("b", { text: textoResposta(p, r) })])
        ]);
        if (r.obs) linha.appendChild(el("span", { class: "muted small", text: "Comentário: " + r.obs }));
        if ((r.fotos || []).length) {
          const fl = el("div", { class: "anx-lista" });
          r.fotos.forEach((f) => {
            if (paraImpressao) { const u = fotosUrl && fotosUrl[f.id]; if (u) fl.appendChild(el("img", { class: "ck-foto-imp", src: u, alt: f.nome })); }
            else fl.appendChild(miniatura(a.id, f));
          });
          linha.appendChild(fl);
        }
        sec.appendChild(linha);
      });
      wrap.appendChild(sec);
    });
    const acoes = a.acoes || [];
    const secA = el("section", { class: "ck-rel-sec" }, [el("h3", { text: "Plano de ação (" + acoes.length + ")" })]);
    if (!acoes.length) secA.appendChild(el("p", { class: "muted small", text: "Nenhuma não conformidade." }));
    acoes.forEach((x) => secA.appendChild(el("div", { class: "ck-rel-perg" + (x.status === "concluida" ? "" : " nc") }, [
      el("div", { class: "ck-rel-perg-top" }, [el("span", { text: x.oque }), el("b", { text: ACAO_STATUS[x.status] || x.status })]),
      el("span", { class: "muted small", text: x.pergunta + " · Responsável: " + (x.responsavel ? x.responsavel.nome : "—") + (x.prazo ? " · Prazo " + x.prazo.split("-").reverse().join("/") : "") + (x.comentario ? " · " + x.comentario : "") })
    ])));
    wrap.appendChild(secA);
    return wrap;
  }
  function textoResposta(p, r) {
    const v = r && r.valor;
    if (v === undefined || v === null || v === "") return p.tipo === "foto" ? ((r && r.fotos || []).length ? "Foto" : "—") : "—";
    if (v === "na") return "Não se aplica";
    if (p.tipo === "simnao") return v === "sim" ? "Sim" : "Não";
    if (p.tipo === "conforme") return v === "c" ? "Conforme" : "Não conforme";
    if (p.tipo === "multipla") return ((p.opcoes || []).find((o) => o.id === v) || {}).texto || v;
    if (p.tipo === "nota") return "Nota " + v;
    if (p.tipo === "data") return String(v).split("-").reverse().join("/");
    return String(v);
  }

  async function gerarPdf() {
    const a = st.resultado;
    if (!a) return;
    const msg = $("rsMsg");
    const fotos = Object.values(a.respostas || {}).flatMap((r) => r.fotos || []);
    setMsg(msg, fotos.length ? "Preparando as fotos para o PDF..." : "Abrindo a impressão...");
    const urls = {};
    await Promise.all(fotos.map((f) => urlFoto(a.id, f).then((u) => { urls[f.id] = u; }).catch(() => {})));
    let area = $("areaImpressao");
    if (!area) { area = el("div", { id: "areaImpressao" }); document.body.appendChild(area); }
    area.textContent = "";
    area.appendChild(relatorio(a, true, urls));
    const imgs = [...area.querySelectorAll("img")];
    await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((ok) => { i.onload = ok; i.onerror = ok; }))));
    setMsg(msg, "Na janela de impressão, escolha \"Salvar como PDF\".");
    document.body.classList.add("imprimindo");
    const tituloAntes = document.title;
    document.title = ((a.modelo && a.modelo.nome) || "Checklist") + " - " + (a.unidadeNome || "") + " - " + new Date().toISOString().slice(0, 10);
    const fim = () => { document.body.classList.remove("imprimindo"); document.title = tituloAntes; window.removeEventListener("afterprint", fim); };
    window.addEventListener("afterprint", fim);
    setTimeout(() => { window.print(); setTimeout(fim, 1500); }, 100);
  }

  /* ---------- modelos (gestão) ---------- */
  function renderModelos(box) {
    const barra = el("div", { class: "row-btns" });
    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo checklist" });
    novo.addEventListener("click", () => abrirEditorModelo(null));
    barra.appendChild(novo);
    box.appendChild(barra);
    const tb = el("tbody");
    if (!st.modelos.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "5", class: "muted", text: "Nenhum checklist criado." })]));
    st.modelos.forEach((m) => {
      const nq = (m.secoes || []).reduce((x, s) => x + (s.perguntas || []).length, 0);
      const ed = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
      ed.addEventListener("click", () => abrirEditorModelo(m));
      const dup = el("button", { type: "button", class: "lnk-btn", text: "Duplicar" });
      dup.addEventListener("click", () => abrirEditorModelo(Object.assign({}, m, { id: null, nome: m.nome + " (cópia)" })));
      const usos = st.aplicacoes.filter((a) => a.modeloId === m.id).length;
      tb.appendChild(el("tr", { class: m.ativo === false ? "off" : "" }, [
        el("td", {}, [el("b", { text: m.nome }), el("span", { class: "muted small", text: m.descricao || "" })]),
        el("td", { text: APLICA[m.aplicaEm] || APLICA.ambas }),
        el("td", { text: (m.secoes || []).length + " seções · " + nq + " questões" }),
        el("td", { text: m.ativo === false ? "Inativo" : usos + " aplicação(ões)" }),
        el("td", { class: "td-acoes" }, [ed, dup])
      ]));
    });
    box.appendChild(el("section", { class: "p-card" }, [el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table" }, [
      el("thead", {}, [el("tr", {}, ["Checklist", "Vale para", "Conteúdo", "Situação", ""].map((t) => el("th", { text: t })))]), tb
    ])])]));
  }

  function abrirEditorModelo(m) {
    st.edModelo = JSON.parse(JSON.stringify(m || { nome: "", descricao: "", aplicaEm: "unidades", ativo: true, secoes: [] }));
    if (!st.edModelo.secoes.length) st.edModelo.secoes.push({ id: novoId(), titulo: "Seção 1", perguntas: [] });
    $("emTitulo").textContent = m && m.id ? "Editar checklist" : "Novo checklist";
    $("emNome").value = st.edModelo.nome || "";
    $("emDescricao").value = st.edModelo.descricao || "";
    $("emAplica").value = st.edModelo.aplicaEm || "unidades";
    $("emAtivo").checked = st.edModelo.ativo !== false;
    setMsg($("emMsg"), "");
    renderEditorSecoes();
    $("dlgModelo").showModal();
  }

  function renderEditorSecoes() {
    const box = $("emSecoes");
    box.textContent = "";
    const m = st.edModelo;
    const total = m.secoes.reduce((x, s) => x + s.perguntas.reduce((y, p) => y + (PONTUA.includes(p.tipo) ? Number(p.peso) || 0 : 0), 0), 0);
    $("emTotal").textContent = total + " pontos no total";
    m.secoes.forEach((s, si) => {
      const tit = el("input", { type: "text", maxlength: "80", value: s.titulo, "aria-label": "Título da seção" });
      tit.addEventListener("input", () => { s.titulo = tit.value; });
      const sobe = botaoMini("↑", "Subir seção", () => mover(m.secoes, si, -1));
      const desce = botaoMini("↓", "Descer seção", () => mover(m.secoes, si, 1));
      const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Tirar seção" });
      rm.addEventListener("click", () => { if (m.secoes.length > 1) { m.secoes.splice(si, 1); renderEditorSecoes(); } });
      const pesoSec = s.perguntas.reduce((y, p) => y + (PONTUA.includes(p.tipo) ? Number(p.peso) || 0 : 0), 0);
      const bloco = el("div", { class: "em-secao" }, [
        el("div", { class: "em-secao-head" }, [el("b", { text: (si + 1) + "." }), tit, el("span", { class: "muted small", text: pesoSec + " pts" + (total ? " (" + Math.round((pesoSec * 1000) / total) / 10 + "%)" : "") }), sobe, desce, rm])
      ]);
      s.perguntas.forEach((p, pi) => bloco.appendChild(editorPergunta(s, p, pi, pesoSec, total)));
      const add = el("button", { type: "button", class: "pill-btn btn-ghost", text: "+ Questão" });
      add.addEventListener("click", () => {
        s.perguntas.push({ id: novoId(), texto: "", tipo: "conforme", peso: 1, obrigatoria: true, foto: "nao", soCamera: false, permiteNA: true, zera: false, opcoes: [] });
        renderEditorSecoes();
        const ultimo = box.querySelectorAll(".em-perg");
        const alvo = [...ultimo].find((x) => x.dataset.id === s.perguntas[s.perguntas.length - 1].id);
        if (alvo) { alvo.querySelector("input").focus(); }
      });
      bloco.appendChild(add);
      box.appendChild(bloco);
    });
  }
  function botaoMini(t, rotulo, fn) {
    const b = el("button", { type: "button", class: "em-mini", "aria-label": rotulo, title: rotulo, text: t });
    b.addEventListener("click", fn);
    return b;
  }
  function mover(lista, i, d) {
    const j = i + d;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    renderEditorSecoes();
  }

  function editorPergunta(s, p, pi, pesoSec, total) {
    const card = el("div", { class: "em-perg", "data-id": p.id });
    const texto = el("input", { type: "text", maxlength: "300", value: p.texto, placeholder: "Texto da questão", "aria-label": "Texto da questão" });
    texto.addEventListener("input", () => { p.texto = texto.value; });
    const tipo = el("select", { "aria-label": "Tipo de resposta" });
    Object.entries(TIPOS).forEach(([v, t]) => tipo.appendChild(el("option", { value: v, text: t })));
    tipo.value = p.tipo;
    tipo.addEventListener("change", () => {
      p.tipo = tipo.value;
      if (p.tipo === "multipla" && !(p.opcoes || []).length) p.opcoes = [{ id: novoId(), texto: "Ótimo", nc: false }, { id: novoId(), texto: "Regular", nc: false }, { id: novoId(), texto: "Ruim", nc: true }];
      if (p.tipo === "foto") p.foto = "obrigatoria";
      renderEditorSecoes();
    });
    const pontua = PONTUA.includes(p.tipo);
    const peso = el("input", { type: "number", min: "0", max: "1000", step: "0.5", value: String(p.peso ?? 1), "aria-label": "Pontos", disabled: !pontua });
    peso.addEventListener("change", () => { p.peso = Math.max(0, Number(peso.value) || 0); renderEditorSecoes(); });
    const pct = pontua && total ? Math.round(((Number(p.peso) || 0) * 1000) / total) / 10 + "% do total" + (pesoSec ? " · " + Math.round(((Number(p.peso) || 0) * 1000) / pesoSec) / 10 + "% da seção" : "") : "não pontua";
    const sobe = botaoMini("↑", "Subir questão", () => mover(s.perguntas, pi, -1));
    const desce = botaoMini("↓", "Descer questão", () => mover(s.perguntas, pi, 1));
    const rm = el("button", { type: "button", class: "lnk-btn danger", text: "Tirar" });
    rm.addEventListener("click", () => { s.perguntas.splice(pi, 1); renderEditorSecoes(); });
    const marca = (rotulo, chave, desab) => {
      const cb = el("input", { type: "checkbox", checked: !!p[chave], disabled: !!desab });
      cb.addEventListener("change", () => { p[chave] = cb.checked; });
      return el("label", { class: "f-check" }, [cb, " " + rotulo]);
    };
    const foto = el("select", { "aria-label": "Foto" });
    [["nao", "Sem foto"], ["opcional", "Foto opcional"], ["obrigatoria", "Foto obrigatória"]].forEach(([v, t]) => foto.appendChild(el("option", { value: v, text: t })));
    foto.value = p.tipo === "foto" ? "obrigatoria" : p.foto || "nao";
    foto.disabled = p.tipo === "foto";
    foto.addEventListener("change", () => { p.foto = foto.value; });
    card.appendChild(el("div", { class: "em-perg-l1" }, [el("span", { class: "muted small", text: (pi + 1) + "" }), texto, sobe, desce, rm]));
    card.appendChild(el("div", { class: "em-perg-l2" }, [
      tipo, el("label", { class: "em-peso" }, [peso, " pts"]), el("span", { class: "muted small", text: pct }), foto
    ]));
    card.appendChild(el("div", { class: "em-perg-l3" }, [
      marca("Obrigatória", "obrigatoria"), marca("Só pela câmera", "soCamera"),
      marca("Permite \"não se aplica\"", "permiteNA", !pontua), marca("Zera a avaliação se não conforme", "zera", !pontua)
    ]));
    if (p.tipo === "multipla") {
      const ops = el("div", { class: "em-opcoes" });
      (p.opcoes || []).forEach((o, oi) => {
        const t = el("input", { type: "text", maxlength: "80", value: o.texto, "aria-label": "Opção" });
        t.addEventListener("input", () => { o.texto = t.value; });
        const nc = el("input", { type: "checkbox", checked: !!o.nc });
        nc.addEventListener("change", () => { o.nc = nc.checked; });
        const r = el("button", { type: "button", class: "lnk-btn danger", text: "×", "aria-label": "Tirar opção" });
        r.addEventListener("click", () => { p.opcoes.splice(oi, 1); renderEditorSecoes(); });
        ops.appendChild(el("div", { class: "em-opcao" }, [t, el("label", { class: "f-check" }, [nc, " não conformidade"]), r]));
      });
      const add = el("button", { type: "button", class: "lnk-btn", text: "+ Opção" });
      add.addEventListener("click", () => { p.opcoes.push({ id: novoId(), texto: "", nc: false }); renderEditorSecoes(); });
      ops.appendChild(add);
      card.appendChild(ops);
    }
    const ajuda = el("input", { type: "text", maxlength: "200", value: p.ajuda || "", placeholder: "Orientação para quem aplica (opcional)", "aria-label": "Orientação" });
    ajuda.addEventListener("input", () => { p.ajuda = ajuda.value; });
    card.appendChild(ajuda);
    return card;
  }

  async function salvarModelo(e) {
    e.preventDefault();
    const m = st.edModelo, msg = $("emMsg");
    m.nome = $("emNome").value.trim();
    m.descricao = $("emDescricao").value.trim();
    m.aplicaEm = $("emAplica").value;
    m.ativo = $("emAtivo").checked;
    if (!m.nome) return setMsg(msg, "Dê um nome ao checklist.", true);
    m.secoes = m.secoes.map((s) => Object.assign(s, { titulo: (s.titulo || "").trim() || "Seção", perguntas: s.perguntas.filter((p) => (p.texto || "").trim()) }));
    const nq = m.secoes.reduce((x, s) => x + s.perguntas.length, 0);
    if (!nq) return setMsg(msg, "Inclua pelo menos uma questão com texto.", true);
    const semOpcao = m.secoes.flatMap((s) => s.perguntas).find((p) => p.tipo === "multipla" && (p.opcoes || []).filter((o) => (o.texto || "").trim()).length < 2);
    if (semOpcao) return setMsg(msg, "A questão \"" + semOpcao.texto + "\" precisa de pelo menos duas opções.", true);
    m.secoes.forEach((s) => s.perguntas.forEach((p) => {
      p.texto = p.texto.trim();
      if (p.tipo === "multipla") p.opcoes = p.opcoes.filter((o) => (o.texto || "").trim());
      else p.opcoes = [];
      if (!PONTUA.includes(p.tipo)) { p.peso = 0; p.zera = false; p.permiteNA = false; }
    }));
    $("btnSalvarModelo").disabled = true;
    try {
      const dados = { nome: m.nome, descricao: m.descricao, aplicaEm: m.aplicaEm, ativo: m.ativo, secoes: m.secoes, atualizadoEm: serverTimestamp() };
      if (m.id) await setDoc(doc(db, "empresas", st.empresaId, "checklists", m.id), dados, { merge: true });
      else await addDoc(col("checklists"), Object.assign(dados, { criadoEm: serverTimestamp(), criadoPor: estado.email }));
      $("dlgModelo").close();
      setMsg($("ckMsg"), "Checklist \"" + m.nome + "\" salvo. Aplicações já feitas não mudam.");
    } catch (err) {
      setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
    } finally {
      $("btnSalvarModelo").disabled = false;
    }
  }

  /* ---------- eventos ---------- */
  function ligarEventos() {
    document.querySelectorAll("#ckAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.aba = b.getAttribute("data-aba"); render(); }));
    $("ckEmpresa").addEventListener("change", () => {
      st.empresaId = $("ckEmpresa").value;
      try { localStorage.setItem("axia-chk-empresa", st.empresaId); } catch (e) {}
      escutar(); render();
    });
    ["ckFModelo", "ckFUnidade", "ckFPeriodo"].forEach((id) => $(id).addEventListener("change", render));
    $("btnCkCsv").addEventListener("click", exportarHistorico);
    $("btnConcluirAp").addEventListener("click", concluir);
    $("btnFecharAp").addEventListener("click", async () => {
      clearTimeout(st.salvarTimer);
      if (st.pendente && st.ap && st.ap.status === "rascunho") { $("apSalvo").textContent = "Salvando..."; await salvarRascunho(); }
      $("dlgAplicar").close();
    });
    $("dlgAplicar").addEventListener("cancel", (e) => { e.preventDefault(); $("btnFecharAp").click(); });
    $("dlgAplicar").addEventListener("close", () => { st.ap = null; render(); });
    $("btnPdf").addEventListener("click", gerarPdf);
    $("formModelo").addEventListener("submit", salvarModelo);
    $("btnAddSecao").addEventListener("click", () => {
      st.edModelo.secoes.push({ id: novoId(), titulo: "Seção " + (st.edModelo.secoes.length + 1), perguntas: [] });
      renderEditorSecoes();
    });
    window.addEventListener("beforeunload", (e) => { if (st.pendente) { salvarRascunho(); e.preventDefault(); e.returnValue = ""; } });
  }

  return { entrar, sair };
}
