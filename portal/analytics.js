// APIS · Gestão de Processos: Unidades e analytics (Etapa P6).
// Unidades: ficha completa de cada unidade, agrupada por estado e cidade, com link para o mapa.
// Analytics (gestão): por unidade e período, cruza chamados, checklists, projetos/implantações e NPS/clima das pesquisas.
// Só lê o que já existe nos outros módulos; não grava nada.

const SIT_UNI = { ativa: "Ativa", implantacao: "Em implantação", desligada: "Desligada" };
const ABERTOS = ["novo", "andamento", "aguard_solicitante", "aguard_responsavel"];
const HOJE = () => new Date().toLocaleDateString("sv-SE");

export function criarAnalytics(ctx) {
  const { db, fs, estado, el, $, setMsg, baixarCsv, Timestamp } = ctx;
  const { getDocs, collection, query, where } = fs;
  const st = { empresaId: "", aba: "unidades", per: "30", unidades: [], eventos: false, ultimo: null };
  const ehGestor = () => estado.admin || estado.master;
  const col = (n) => collection(db, "empresas", st.empresaId, n);
  const tsData = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);
  function kpi(r, v, s) { return el("div", { class: "kpi-card" }, [el("span", { class: "kpi-label", text: r }), el("span", { class: "kpi-val", text: String(v) }), s ? el("span", { class: "kpi-sub", text: s }) : null]); }

  async function entrar() {
    st.empresaId = estado.empresa.id;
    if (!st.eventos) {
      st.eventos = true;
      document.querySelectorAll("#anAbas [data-aba]").forEach((b) => b.addEventListener("click", () => { st.aba = b.dataset.aba; render(); }));
      $("anBusca").addEventListener("input", render);
    }
    document.querySelectorAll("#anAbas [data-gestor]").forEach((b) => { b.hidden = !ehGestor(); });
    if (!ehGestor()) st.aba = "unidades";
    if (ehGestor()) {
      const s = await getDocs(col("unidades")).catch(() => null);
      st.unidades = s ? s.docs.map((d) => Object.assign({ id: d.id }, d.data())) : [];
    } else st.unidades = (estado.unidades || []).slice();
    st.unidades.sort((a, b) => String(a.uf || "").localeCompare(String(b.uf || "")) || String(a.cidade || "").localeCompare(String(b.cidade || "")) || String(a.nome).localeCompare(String(b.nome)));
    render();
  }
  function render() {
    document.querySelectorAll("#anAbas [data-aba]").forEach((b) => b.classList.toggle("on", b.dataset.aba === st.aba));
    $("anBusca").hidden = st.aba !== "unidades";
    const box = $("anConteudo");
    box.textContent = "";
    if (st.aba === "painel") return renderPainel(box);
    renderUnidades(box);
  }

  /* ---------- unidades ---------- */
  function renderUnidades(box) {
    const busca = $("anBusca").value.trim().toLowerCase();
    const lista = st.unidades.filter((u) => !busca || [u.nome, u.cidade, u.uf, u.responsavel, u.razaoSocial].join(" ").toLowerCase().includes(busca));
    box.appendChild(el("div", { class: "kpis" }, [kpi("UNIDADES", lista.length), kpi("ATIVAS", lista.filter((u) => (u.situacao || "ativa") === "ativa").length),
      kpi("EM IMPLANTAÇÃO", lista.filter((u) => u.situacao === "implantacao").length), kpi("ESTADOS", new Set(lista.map((u) => u.uf).filter(Boolean)).size)]));
    if (!lista.length) { box.appendChild(el("div", { class: "p-card ch-vazio", text: "Nenhuma unidade. O master cadastra em Configurações → Unidades." })); return; }
    // Mapa resumido: estados e cidades
    const porUf = new Map();
    lista.forEach((u) => { const k = u.uf || "—"; porUf.set(k, (porUf.get(k) || 0) + 1); });
    box.appendChild(el("section", { class: "p-card an-mapa" }, [el("h3", { text: "Onde estão as unidades" }),
      el("div", { class: "an-ufs" }, [...porUf].sort((a, b) => b[1] - a[1]).map(([uf, n]) => el("span", { class: "an-uf" }, [el("b", { text: uf }), el("span", { text: n + (n === 1 ? " unidade" : " unidades") })])))]));
    let grupo = "";
    const grade = el("div", { class: "an-grade" });
    lista.forEach((u) => {
      const g = (u.uf || "Sem UF") + " · " + (u.cidade || "Sem cidade");
      if (g !== grupo) { grupo = g; grade.appendChild(el("h3", { class: "an-grupo", text: g })); }
      const end = [u.endereco, u.cidade, u.uf, u.cep].filter(Boolean).join(", ");
      const mapa = end ? el("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(end), target: "_blank", rel: "noopener", class: "lnk-btn", text: "Ver no mapa" }) : null;
      const linha = (t, v) => (v ? el("div", {}, [el("dt", { text: t }), el("dd", { text: v })]) : null);
      grade.appendChild(el("article", { class: "p-card an-uni" }, [
        el("div", { class: "tags" }, [el("span", { class: "tag pj-sit pj-" + ({ ativa: "concluido", implantacao: "andamento", desligada: "cancelado" }[u.situacao || "ativa"]), text: SIT_UNI[u.situacao || "ativa"] }), el("span", { class: "tag", text: u.tipo === "matriz" ? "Matriz" : "Loja" })]),
        el("b", { class: "pj-nome", text: u.nome }),
        el("dl", { class: "ch-info an-info" }, [linha("Razão social", u.razaoSocial), linha("CNPJ", u.cnpj), linha("Endereço", end), linha("Responsável", u.responsavel),
          linha("Telefone", u.telefone), linha("E-mail", u.email), linha("Horário", u.horario), linha("Inauguração", u.inauguracao ? u.inauguracao.split("-").reverse().join("/") : ""), linha("Observações", u.obs)]),
        mapa
      ]));
    });
    box.appendChild(grade);
  }

  /* ---------- painel (gestão) ---------- */
  async function renderPainel(box) {
    const per = el("select", { "aria-label": "Período" }, [["30", "Últimos 30 dias"], ["90", "Últimos 90 dias"], ["180", "Últimos 6 meses"], ["365", "Últimos 12 meses"]].map(([v, t]) => el("option", { value: v, text: t })));
    per.value = st.per;
    per.addEventListener("change", () => { st.per = per.value; render(); });
    const csv = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Exportar CSV" });
    box.appendChild(el("div", { class: "cfg-filtros" }, [per, csv]));
    const corpo = el("div", {}, [el("p", { class: "muted", text: "Juntando os dados dos módulos..." })]);
    box.appendChild(corpo);
    const ini = new Date(Date.now() - Number(st.per) * 86400000);
    const tsIni = Timestamp.fromDate(ini);
    const ler = async (nome, campo) => { try { const s = await getDocs(query(col(nome), where(campo, ">=", tsIni))); return s.docs.map((d) => d.data()); } catch (e) { return null; } };
    const [chamados, aplic, projetos, pesqs, abertosAgora] = await Promise.all([
      ler("chamados", "criadoEm"), ler("aplicacoes", "concluidoEm"),
      getDocs(col("projetos")).then((s) => s.docs.map((d) => d.data())).catch(() => null),
      getDocs(col("pesquisas")).then((s) => s.docs.map((d) => Object.assign({ id: d.id }, d.data()))).catch(() => null),
      getDocs(query(col("chamados"), where("status", "in", ABERTOS))).then((s) => s.docs.map((d) => d.data())).catch(() => null)
    ]);
    // NPS e clima: respostas das pesquisas que tocam o período
    const respostas = [];
    for (const p of (pesqs || []).filter((x) => x.status !== "rascunho" && (!x.fim || x.fim >= ini.toLocaleDateString("sv-SE"))).slice(0, 8)) {
      const q = (p.perguntas || []).find((x) => x.tipo === "nps" || x.tipo === "humor");
      if (!q) continue;
      const rs = await getDocs(collection(db, "empresas", st.empresaId, "pesquisas", p.id, "respostas")).catch(() => null);
      (rs ? rs.docs : []).forEach((d) => { const r = d.data(); if (r.respostas && r.respostas[q.id] != null) respostas.push({ tipo: q.tipo, v: r.respostas[q.id], uni: r.unidadeId || "", nomeUni: r.unidadeNome || "" }); });
    }
    corpo.textContent = "";
    const porU = new Map();
    const lin = (id, nome) => { if (!porU.has(id)) porU.set(id, { nome, chamados: 0, atrasados: 0, abertos: 0, notas: [], ncs: 0, proj: 0, projAtras: 0, nps: [], humor: [] }); return porU.get(id); };
    st.unidades.forEach((u) => lin(u.id, u.nome));
    const atrasado = (c) => ABERTOS.includes(c.status) && c.prazoEm && tsData(c.prazoEm) < new Date();
    (chamados || []).forEach((c) => { lin(c.unidadeId || "", c.unidadeNome || "Sem unidade").chamados++; });
    (abertosAgora || []).forEach((c) => { const l = lin(c.unidadeId || "", c.unidadeNome || "Sem unidade"); l.abertos++; if (atrasado(c)) l.atrasados++; });
    (aplic || []).filter((a) => a.status === "concluida").forEach((a) => { const l = lin(a.unidadeId || "", a.unidadeNome || "Sem unidade"); if (a.nota != null) l.notas.push(a.nota); l.ncs += a.ncs || 0; });
    (projetos || []).filter((p) => p.unidadeId && !["concluido", "cancelado"].includes(p.situacao)).forEach((p) => { const l = lin(p.unidadeId, p.unidadeNome); l.proj++; if (p.fimPlanejado && p.fimPlanejado < HOJE()) l.projAtras++; });
    respostas.forEach((r) => { const l = lin(r.uni, r.nomeUni || "Sem unidade"); (r.tipo === "nps" ? l.nps : l.humor).push(r.v); });
    const npsDe = (vs) => (vs.length ? Math.round(((vs.filter((v) => v >= 9).length - vs.filter((v) => v <= 6).length) * 100) / vs.length) : null);
    const media = (vs) => (vs.length ? Math.round((vs.reduce((a, b) => a + b, 0) / vs.length) * 10) / 10 : null);
    const linhas = [...porU.values()].filter((l) => l.chamados || l.abertos || l.notas.length || l.proj || l.nps.length || l.humor.length || st.unidades.some((u) => u.nome === l.nome));
    const todasNps = respostas.filter((r) => r.tipo === "nps").map((r) => r.v), todasHumor = respostas.filter((r) => r.tipo === "humor").map((r) => r.v);
    const notas = (aplic || []).filter((a) => a.nota != null).map((a) => a.nota);
    corpo.appendChild(el("div", { class: "kpis" }, [
      kpi("CHAMADOS NO PERÍODO", chamados ? chamados.length : "—"), kpi("EM ABERTO AGORA", abertosAgora ? abertosAgora.length : "—", abertosAgora ? abertosAgora.filter(atrasado).length + " atrasados" : ""),
      kpi("NOTA MÉDIA DOS CHECKLISTS", media(notas) ?? "—"), kpi("NPS", npsDe(todasNps) ?? "—", todasNps.length + " respostas"),
      kpi("CLIMA", todasHumor.length ? Math.round((todasHumor.filter((v) => v >= 4).length * 100) / todasHumor.length) + "%" : "—", "bem ou muito bem")
    ]));
    if (chamados === null || aplic === null) corpo.appendChild(el("p", { class: "muted small", text: "Alguns módulos não estão liberados para você ou não foram contratados; os números deles aparecem como —." }));
    const tb = el("tbody");
    linhas.sort((a, b) => b.atrasados - a.atrasados || b.abertos - a.abertos || a.nome.localeCompare(b.nome)).forEach((l) => {
      const m = media(l.notas);
      tb.appendChild(el("tr", {}, [el("td", {}, [el("b", { text: l.nome })]), el("td", { text: String(l.chamados) }), el("td", { text: String(l.abertos) }),
        el("td", { class: l.atrasados ? "atraso-txt" : "", text: String(l.atrasados) }),
        el("td", {}, [m == null ? "—" : el("span", { class: "ck-nota " + (m >= 85 ? "nota-boa" : m >= 70 ? "nota-media" : "nota-ruim"), text: String(m).replace(".", ",") })]),
        el("td", { text: String(l.ncs) }), el("td", { text: l.proj + (l.projAtras ? " (" + l.projAtras + " atrasados)" : "") }),
        el("td", { text: npsDe(l.nps) == null ? "—" : String(npsDe(l.nps)) }), el("td", { text: l.humor.length ? Math.round((l.humor.filter((v) => v >= 4).length * 100) / l.humor.length) + "%" : "—" })]));
    });
    const cab = ["Unidade", "Chamados no período", "Em aberto", "Atrasados", "Nota checklist", "Não conformidades", "Projetos abertos", "NPS", "Clima"];
    corpo.appendChild(el("section", { class: "p-card tbl-wrap" }, [el("h3", { text: "Por unidade" }), el("table", { class: "u-table" }, [el("thead", {}, [el("tr", {}, cab.map((h) => el("th", { text: h })))]), tb])]));
    csv.addEventListener("click", () => baixarCsv("analytics-unidades-" + HOJE() + ".csv", [cab].concat(linhas.map((l) => [l.nome, l.chamados, l.abertos, l.atrasados, media(l.notas) ?? "", l.ncs, l.proj, npsDe(l.nps) ?? "", l.humor.length ? Math.round((l.humor.filter((v) => v >= 4).length * 100) / l.humor.length) + "%" : ""]))));
  }
  return { entrar };
}
