// APIS: Colaboradores e jornada (ajustes de 07/12/2026).
//
// Cadastro central das pessoas da empresa, usado pelos Termos (Gestão de TI), pelos avisos do robô e, no futuro, pelo RH (STRIX).
// Mesma coleção dos Termos (não duplica):
//   empresas/{e}/colaboradores/{id} -> { nome, cpf, rg, email, telefone (WhatsApp), ramal, matricula, setor, cargo,
//                                       unidadeId, unidadeNome, status: "Ativo" | "Inativo",
//                                       jornada: { "0".."6": { e, s, ai, af, ci, cf } }  (0 = domingo; dia ausente = folga;
//                                                 e/s = entrada/saída, ai/af = almoço, ci/cf = café, "HH:MM"),
//                                       origem, criadoEm, atualizadoEm, atualizadoPor }
// Avisos: fora da jornada ou na pausa o robô guarda e-mail e alerta no celular (comunicados, tarefas, checklist e chamados,
// menos os de prioridade crítica) em empresas/{e}/avisosRetidos e entrega quando a pessoa fica disponível.
// Quem não tem cadastro, não tem jornada ou está inativo recebe sempre, como antes.

import { ouvir, podeUnidade, erroUnidade } from "./unidade.js?v=20261228c";
import { normalizar } from "./inventario.js?v=20261206d";
import { soDigitos, formatarCpf, mascararCpf, idColaborador } from "./termos.js?v=20261206d";

export const DIAS = [
  { k: "1", nome: "Segunda", curto: "Seg" }, { k: "2", nome: "Terça", curto: "Ter" }, { k: "3", nome: "Quarta", curto: "Qua" },
  { k: "4", nome: "Quinta", curto: "Qui" }, { k: "5", nome: "Sexta", curto: "Sex" }, { k: "6", nome: "Sábado", curto: "Sáb" },
  { k: "0", nome: "Domingo", curto: "Dom" }
];
export const JORNADA_PADRAO = (() => {
  const j = {};
  ["1", "2", "3", "4", "5"].forEach((k) => { j[k] = { e: "08:00", s: "18:00", ai: "12:00", af: "13:00", ci: "", cf: "" }; });
  return j;
})();
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/* ---------- funções puras (o robô repete a mesma regra) ---------- */
/** Dia da semana ("0".."6") e hora "HH:MM" no fuso de Brasília. */
export function agoraBrasilia(data) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(data || new Date());
  const v = (t) => (p.find((x) => x.type === t) || {}).value;
  const dia = String(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(v("weekday")));
  return { dia, hora: v("hour") + ":" + v("minute") };
}
const dentro = (h, ini, fim) => !!ini && !!fim && (ini <= fim ? h >= ini && h < fim : h >= ini || h < fim);
/** Tem jornada preenchida? (sem jornada = sempre disponível) */
export function temJornada(j) {
  return !!j && Object.keys(j).some((k) => j[k] && j[k].e && j[k].s);
}
/**
 * Situação agora: { disponivel, motivo: "livre" | "turno" | "almoco" | "cafe" | "fora" | "folga" }.
 * Turno que passa da meia-noite (saída menor que a entrada) vale no próprio dia.
 */
export function situacaoJornada(c, data) {
  const j = c && c.jornada;
  if (!c || c.status === "Inativo" || !temJornada(j)) return { disponivel: true, motivo: "livre" };
  const { dia, hora } = agoraBrasilia(data);
  const d = j[dia];
  if (!d || !d.e || !d.s) return { disponivel: false, motivo: "folga" };
  if (!dentro(hora, d.e, d.s)) return { disponivel: false, motivo: "fora" };
  if (dentro(hora, d.ai, d.af)) return { disponivel: false, motivo: "almoco" };
  if (dentro(hora, d.ci, d.cf)) return { disponivel: false, motivo: "cafe" };
  return { disponivel: true, motivo: "turno" };
}
const ROTULO_SIT = {
  livre: ["Sem jornada", "b-sem-dados"], turno: ["No horário", "b-ok"], almoco: ["Almoço", "b-lento"],
  cafe: ["Café", "b-lento"], fora: ["Fora do horário", "b-fora"], folga: ["Folga hoje", "b-fora"]
};
/** Resumo curto: "Seg–Sex 08:00–18:00 · Sáb 08:00–12:00". */
export function resumoJornada(j) {
  if (!temJornada(j)) return "Sem jornada (recebe avisos a qualquer hora)";
  const grupos = [];
  DIAS.forEach((d) => {
    const x = j[d.k];
    const h = x && x.e && x.s ? x.e + "–" + x.s : "";
    const ult = grupos[grupos.length - 1];
    if (h && ult && ult.h === h && ult.ate === DIAS[DIAS.indexOf(d) - 1].curto) ult.ate = d.curto;
    else if (h) grupos.push({ de: d.curto, ate: d.curto, h });
  });
  return grupos.map((g) => (g.de === g.ate ? g.de : g.de + "–" + g.ate) + " " + g.h).join(" · ");
}
/** Valida e limpa a jornada do formulário. Devolve { jornada } ou { erro }. */
export function limparJornada(bruta) {
  const out = {};
  for (const d of DIAS) {
    const x = bruta[d.k];
    if (!x || !x.trabalha) continue;
    const v = {};
    for (const c of ["e", "s", "ai", "af", "ci", "cf"]) {
      v[c] = String(x[c] || "").trim();
      if (v[c] && !HORA.test(v[c])) return { erro: d.nome + ": horário inválido (" + v[c] + ")." };
    }
    if (!v.e || !v.s) return { erro: d.nome + ": informe entrada e saída (ou desmarque o dia)." };
    if (v.e === v.s) return { erro: d.nome + ": entrada e saída iguais." };
    if (!!v.ai !== !!v.af) return { erro: d.nome + ": informe início e fim do almoço." };
    if (!!v.ci !== !!v.cf) return { erro: d.nome + ": informe início e fim do café." };
    out[d.k] = v;
  }
  return { jornada: out };
}
const soWhats = (t) => { const d = soDigitos(t); return d.length >= 10 ? (d.length <= 11 ? "55" + d : d) : ""; };

/* ============================================================
 * Tela
 * ============================================================ */
export function criarColaboradores(ctx) {
  const { db, fs, estado, el, $, setMsg, baixarCsv } = ctx;
  const { doc, getDocs, setDoc, collection, onSnapshot, serverTimestamp } = fs;

  const st = { empresaId: "", empresas: [], iniciado: false, lista: [], unidades: [], unsubs: [], filtro: { busca: "", unidade: "", status: "Ativo" }, ed: null, relogio: null };
  const col = (nome) => collection(db, "empresas", st.empresaId, nome);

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
    const selE = $("cbEmpresa");
    selE.hidden = !estado.admin;
    if (estado.admin) {
      selE.textContent = "";
      st.empresas.forEach((e) => selE.appendChild(el("option", { value: e.id, text: e.nome })));
      selE.value = st.empresaId;
    }
    render();
    // "Agora" muda com o relógio: redesenha a cada minuto com a tela aberta.
    clearInterval(st.relogio);
    st.relogio = setInterval(() => { if (!$("cbConteudo").closest(".p-page").hidden) render(); else clearInterval(st.relogio); }, 60000);
  }
  function sair() {
    st.unsubs.forEach((u) => u());
    st.unsubs = []; st.iniciado = false; st.lista = []; st.unidades = [];
    clearInterval(st.relogio);
  }
  function escutar() {
    st.unsubs.forEach((u) => u());
    st.unsubs = []; st.lista = [];
    st.unsubs.push(ouvir(fs, estado, col("colaboradores"), (s) => {
      st.lista = s.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      render();
    }, (err) => setMsg($("cbMsg"), "Não foi possível carregar: " + (err.code || err.message), true)));
    getDocs(col("unidades")).then((us) => {
      st.unidades = us.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((u) => u.situacao !== "desligada" && podeUnidade(estado, u.id)).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
      render();
    }).catch(() => {});
  }

  function filtrados() {
    const b = normalizar(st.filtro.busca);
    return st.lista.filter((c) => (!st.filtro.status || (c.status || "Ativo") === st.filtro.status)
      && (!st.filtro.unidade || c.unidadeId === st.filtro.unidade)
      && (!b || normalizar([c.nome, c.cargo, c.setor, c.email, c.unidadeNome, c.matricula, c.telefone].join(" ")).includes(b)));
  }
  function render() {
    if (!st.iniciado) return;
    const box = $("cbConteudo");
    const foco = document.activeElement && document.activeElement.id === "cbBusca";
    box.textContent = "";

    const novo = el("button", { type: "button", class: "pill-btn btn-primary sq-btn", text: "+ Novo colaborador" });
    novo.addEventListener("click", () => abrir(""));
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    csv.addEventListener("click", exportar);
    box.appendChild(el("div", { class: "row-btns iv-barra" }, [novo, csv]));

    const busca = el("input", { type: "search", id: "cbBusca", placeholder: "Buscar nome, cargo, setor, e-mail, WhatsApp...", "aria-label": "Buscar", value: st.filtro.busca });
    let t = null;
    busca.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { st.filtro.busca = busca.value; render(); }, 250); });
    const selU = el("select", { "aria-label": "Unidade" }, [el("option", { value: "", text: "Todas as unidades" })]);
    st.unidades.forEach((u) => selU.appendChild(el("option", { value: u.id, text: u.nome })));
    selU.value = st.filtro.unidade;
    selU.addEventListener("change", () => { st.filtro.unidade = selU.value; render(); });
    const selS = el("select", { "aria-label": "Situação" }, [el("option", { value: "Ativo", text: "Ativos" }), el("option", { value: "Inativo", text: "Inativos" }), el("option", { value: "", text: "Todos" })]);
    selS.value = st.filtro.status;
    selS.addEventListener("change", () => { st.filtro.status = selS.value; render(); });
    box.appendChild(el("div", { class: "cfg-filtros ch-filtros" }, [busca, selU, selS]));
    if (foco) { busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); }

    const lista = filtrados();
    const ativos = st.lista.filter((c) => (c.status || "Ativo") === "Ativo");
    const agora = ativos.map((c) => situacaoJornada(c));
    box.appendChild(el("div", { class: "cb-resumo" }, [
      el("span", {}, [el("b", { text: String(ativos.length) }), " ativos"]),
      el("span", {}, [el("b", { text: String(agora.filter((s) => s.motivo === "turno").length) }), " no horário agora"]),
      el("span", {}, [el("b", { text: String(agora.filter((s) => ["almoco", "cafe"].includes(s.motivo)).length) }), " em pausa"]),
      el("span", {}, [el("b", { text: String(ativos.filter((c) => !temJornada(c.jornada)).length) }), " sem jornada"])
    ]));

    if (!lista.length) {
      box.appendChild(el("div", { class: "p-card" }, [el("p", { class: "muted", text: st.lista.length ? "Ninguém com esse filtro." : "Nenhum colaborador cadastrado ainda. Cadastre aqui ou importe pela aba Colaboradores dos Termos (planilha do SigaTI)." })]));
      return;
    }
    const tb = el("tbody");
    lista.forEach((c) => {
      const sit = situacaoJornada(c);
      const [rot, cls] = ROTULO_SIT[sit.motivo];
      const w = soWhats(c.telefone);
      const contato = el("td", { class: "small" }, [
        c.email ? el("span", { text: c.email }) : null,
        w ? el("a", { href: "https://wa.me/" + w, target: "_blank", rel: "noopener", class: "lnk-btn", text: "WhatsApp " + c.telefone }) : (c.telefone ? el("span", { class: "muted", text: c.telefone }) : null),
        !c.email && !c.telefone ? el("span", { class: "muted", text: "—" }) : null
      ]);
      contato.querySelectorAll("a").forEach((a) => a.addEventListener("click", (e) => e.stopPropagation()));
      const tr = el("tr", { class: "iv-linha" + (c.status === "Inativo" ? " off" : "") }, [
        el("td", {}, [el("b", { text: c.nome }), el("span", { class: "muted small", text: [c.cargo, c.setor].filter(Boolean).join(" · ") })]),
        el("td", { text: c.unidadeNome || "—" }),
        contato,
        el("td", { class: "small", text: resumoJornada(c.jornada) }),
        el("td", {}, [el("span", { class: "badge " + cls, text: rot })])
      ]);
      tr.addEventListener("click", () => abrir(c.id));
      tb.appendChild(tr);
    });
    box.appendChild(el("div", { class: "tbl-wrap" }, [el("table", { class: "u-table cb-tabela" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Colaborador" }), el("th", { text: "Unidade" }), el("th", { text: "Contato" }), el("th", { text: "Jornada" }), el("th", { text: "Agora" })])]), tb
    ])]));
  }

  /* ---------- cadastro ---------- */
  function montarJornada(j) {
    const tb = $("cbJornada");
    tb.textContent = "";
    DIAS.forEach((d) => {
      const x = j[d.k] || null;
      const chk = el("input", { type: "checkbox", "data-dia": d.k, "data-c": "trabalha", "aria-label": "Trabalha " + d.nome });
      chk.checked = !!x;
      const campo = (c, rotulo) => {
        const i = el("input", { type: "time", "data-dia": d.k, "data-c": c, "aria-label": rotulo + " " + d.nome, value: (x && x[c]) || "" });
        i.disabled = !x;
        return el("td", {}, [i]);
      };
      const tr = el("tr", { class: x ? "" : "folga" }, [
        el("th", { scope: "row" }, [el("label", { class: "cb-dia" }, [chk, el("span", { text: d.nome })])]),
        campo("e", "Entrada"), campo("s", "Saída"), campo("ai", "Início do almoço"), campo("af", "Fim do almoço"), campo("ci", "Início do café"), campo("cf", "Fim do café")
      ]);
      chk.addEventListener("change", () => {
        tr.classList.toggle("folga", !chk.checked);
        tr.querySelectorAll('input[type="time"]').forEach((i) => { i.disabled = !chk.checked; });
        if (chk.checked && !tr.querySelector('[data-c="e"]').value) {
          const base = JORNADA_PADRAO["1"];
          ["e", "s", "ai", "af"].forEach((c) => { tr.querySelector('[data-c="' + c + '"]').value = base[c]; });
        }
      });
      tb.appendChild(tr);
    });
  }
  function lerJornada() {
    const bruta = {};
    $("cbJornada").querySelectorAll("input[data-dia]").forEach((i) => {
      const d = (bruta[i.dataset.dia] = bruta[i.dataset.dia] || {});
      d[i.dataset.c] = i.type === "checkbox" ? i.checked : i.value;
    });
    return limparJornada(bruta);
  }
  function copiarSegunda() {
    const seg = {};
    $("cbJornada").querySelectorAll('input[data-dia="1"]').forEach((i) => { seg[i.dataset.c] = i.type === "checkbox" ? i.checked : i.value; });
    ["2", "3", "4", "5"].forEach((k) => {
      $("cbJornada").querySelectorAll('input[data-dia="' + k + '"]').forEach((i) => {
        if (i.type === "checkbox") { i.checked = seg.trabalha; i.closest("tr").classList.toggle("folga", !seg.trabalha); }
        else { i.value = seg[i.dataset.c] || ""; i.disabled = !seg.trabalha; }
      });
    });
  }
  function abrir(id) {
    const c = id ? st.lista.find((x) => x.id === id) : null;
    st.ed = c;
    $("cbTitulo").textContent = c ? "Editar colaborador" : "Novo colaborador";
    const su = $("cb_unidadeId");
    su.textContent = "";
    su.appendChild(el("option", { value: "", text: "Selecione" }));
    st.unidades.forEach((u) => su.appendChild(el("option", { value: u.id, text: u.nome })));
    ["nome", "cpf", "rg", "email", "telefone", "ramal", "matricula", "setor", "cargo"].forEach((k) => { $("cb_" + k).value = (c && c[k]) || ""; });
    su.value = (c && c.unidadeId) || "";
    $("cb_status").value = (c && c.status) || "Ativo";
    montarJornada(c ? (c.jornada || {}) : JORNADA_PADRAO);
    setMsg($("cbFormMsg"), "");
    $("dlgColabJornada").showModal();
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("cbFormMsg");
    const d = {};
    ["nome", "cpf", "rg", "email", "telefone", "ramal", "matricula", "setor", "cargo", "status"].forEach((k) => { d[k] = $("cb_" + k).value.trim(); });
    if (!d.nome) return setMsg(msg, "Informe o nome.", true);
    const cpfD = soDigitos(d.cpf);
    if (cpfD && cpfD.length !== 11) return setMsg(msg, "CPF deve ter 11 dígitos.", true);
    d.cpf = formatarCpf(d.cpf);
    d.email = d.email.toLowerCase();
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return setMsg(msg, "E-mail inválido.", true);
    const outro = d.email && st.lista.find((x) => x.email === d.email && (!st.ed || x.id !== st.ed.id));
    if (outro) return setMsg(msg, "Esse e-mail já está no cadastro de " + outro.nome + ".", true);
    const jr = lerJornada();
    if (jr.erro) return setMsg(msg, jr.erro, true);
    d.jornada = jr.jornada;
    d.unidadeId = $("cb_unidadeId").value;
    if (erroUnidade(estado, d.unidadeId)) return setMsg(msg, erroUnidade(estado, d.unidadeId), true);
    const u = st.unidades.find((x) => x.id === d.unidadeId);
    d.unidadeNome = u ? u.nome : (st.ed && st.ed.unidadeNome) || "";
    const id = st.ed ? st.ed.id : idColaborador(d);
    if (!st.ed && st.lista.some((x) => x.id === id)) return setMsg(msg, "Já existe um colaborador com esse CPF (ou nome).", true);
    const btn = $("formColabJornada").querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      // merge: campos que só os Termos usam continuam como estão.
      await setDoc(doc(col("colaboradores"), id), Object.assign(d, { atualizadoEm: serverTimestamp(), atualizadoPor: estado.email }, st.ed ? {} : { origem: "apis", criadoEm: serverTimestamp() }), { merge: true });
      $("dlgColabJornada").close();
      setMsg($("cbMsg"), d.nome + " salvo.");
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
    finally { btn.disabled = false; }
  }
  function exportar() {
    const linhas = [["Nome", "CPF", "Cargo", "Setor", "Unidade", "Matrícula", "E-mail", "WhatsApp", "Ramal", "Situação", "Jornada"]];
    filtrados().forEach((c) => linhas.push([c.nome, mascararCpf(c.cpf), c.cargo || "", c.setor || "", c.unidadeNome || "", c.matricula || "", c.email || "", c.telefone || "", c.ramal || "", c.status || "Ativo", resumoJornada(c.jornada)]));
    baixarCsv("colaboradores.csv", linhas);
  }

  function ligarEventos() {
    $("formColabJornada").addEventListener("submit", salvar);
    $("btnCbCopiar").addEventListener("click", copiarSegunda);
    $("cbEmpresa").addEventListener("change", (e) => {
      st.empresaId = e.target.value;
      try { localStorage.setItem("axia-inv-empresa", st.empresaId); } catch (er) {}
      escutar();
    });
  }

  return { entrar, sair };
}
