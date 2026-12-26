// Avaliações do Google dentro dos Chamados (APIS).
// Nota até 3 ou reclamação vira chamado (robô Axia Monitor), já com a resposta sugerida em c.google.
// Quem atende ajusta o texto; só a gestão aprova. A publicação no Google é feita pelo leitor "Axia Avaliações".
// Configuração: empresas/{e}/chamadosConfig/avaliacoes. A ligação com o perfil do Google fica só no robô (Axia).

const NOVO_LOCAL = () => ({ id: Math.random().toString(36).slice(2, 10), nome: "", canal: "", unidadeNome: "", autoElogios: false });

export function criarAvaliacoes(ctx) {
  const { db, fs, estado, el, $, setMsg, dataCurta, roboUrl } = ctx;
  const { doc, getDoc, setDoc, serverTimestamp } = fs;
  const gestor = () => estado.admin || estado.master;
  const cfg = { empresaId: "", dados: {}, deps: [], unidades: [], perfis: [], vinculos: {}, ligado: false };
  const reg = { empresaId: "", locais: [], ligado: false };

  async function robo(dados) {
    const idToken = await estado.user.getIdToken();
    const r = await fetch(roboUrl, { method: "POST", body: JSON.stringify(Object.assign({ acao: "avaliacoes", idToken }, dados)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.erro || "O robô não respondeu.");
    return j;
  }
  const estrelas = (n) => el("span", { class: "gav-est", role: "img", "aria-label": n + " de 5 estrelas", text: "★".repeat(n) + "☆".repeat(5 - n) });
  async function copiar(texto, b) {
    const antes = b.textContent;
    try { await navigator.clipboard.writeText(texto); b.textContent = "Copiado"; } catch (e) { b.textContent = "Selecione e copie o texto"; }
    setTimeout(() => { b.textContent = antes; }, 1800);
  }

  /* ---------- cartão no chamado ---------- */
  function render(c, empresaId, atende) {
    const box = $("cdGoogle"), g = c.google;
    box.hidden = !g;
    if (!g) { box.dataset.chave = ""; return; }
    const pub = c.googlePub || "";
    const chave = [c.id, pub, g.resposta, g.texto, g.erro, atende].join("|");
    if (box.dataset.chave === chave) return; // não apaga o que a pessoa está digitando
    box.dataset.chave = chave;
    box.textContent = "";
    const ta = el("textarea", { rows: "5", maxlength: "1500", "aria-label": "Resposta para o Google" });
    ta.value = g.resposta || g.sugestao || "";
    const msg = el("p", { class: "msg", role: "status", "aria-live": "polite" });
    const cab = el("div", { class: "gav-cab" }, [el("b", { text: "Avaliação no Google" }), estrelas(g.nota), el("span", { class: "muted small", text: [g.autor, g.loja, g.criadaEm ? dataCurta(g.criadaEm) : ""].filter(Boolean).join(" · ") })]);
    box.appendChild(cab);
    if (pub === "publicada" || pub === "fila" || !atende) {
      box.appendChild(el("span", { class: "muted small", text: pub === "publicada" ? "Respondida no Google" + (g.por ? " (aprovada por " + g.por + ")" : "") + (g.publicadaEm ? " em " + dataCurta(g.publicadaEm) : "") : pub === "fila" ? "Aprovada por " + g.por + ". Vai para o Google em até 15 minutos." : "Resposta sugerida, aguardando aprovação" }));
      box.appendChild(el("p", { class: "gav-resp", text: ta.value }));
      return;
    }
    if (pub === "erro") box.appendChild(el("p", { class: "msg err", text: "O Google não aceitou a última tentativa: " + g.erro }));
    const f = el("label", { class: "f-field" }, [el("span", { text: g.resposta ? "Resposta ajustada" : "Resposta sugerida (confira e ajuste antes de aprovar)" }), ta]);
    const bts = [];
    const acao = (texto, op, classe, ok, confirma) => {
      const b = el("button", { type: "button", class: "pill-btn " + classe, text: texto });
      b.addEventListener("click", async () => {
        if (confirma && !confirm(confirma)) return;
        bts.forEach((x) => { x.disabled = true; });
        setMsg(msg, "Enviando...");
        try { await robo({ op, empresaId, chamadoId: c.id, texto: ta.value }); setMsg(msg, ok); }
        catch (err) { setMsg(msg, err.message, true); }
        finally { bts.forEach((x) => { x.disabled = false; }); }
      });
      bts.push(b);
      return b;
    };
    const linha = el("div", { class: "row-btns" });
    if (gestor() && g.vinculado) linha.appendChild(acao("Aprovar e publicar no Google", "publicar", "btn-primary", "Aprovada.", "Publicar esta resposta no Google? Ela fica visível para todos."));
    linha.appendChild(acao("Salvar texto", "salvar", "btn-ghost", "Texto salvo."));
    const cp = el("button", { type: "button", class: "pill-btn btn-ghost", text: "Copiar resposta" });
    cp.addEventListener("click", () => copiar(ta.value, cp));
    linha.appendChild(cp);
    if (gestor() && !g.vinculado) {
      linha.appendChild(el("a", { class: "pill-btn btn-ghost", href: "https://business.google.com/reviews?hl=pt-BR", target: "_blank", rel: "noopener", text: "Abrir no Google" }));
      linha.appendChild(acao("Já respondi no Google", "respondida", "btn-ghost", "Registrado.", "Confirma que esta resposta já está no Google?"));
    }
    [f, linha, msg].forEach((x) => box.appendChild(x));
    if (!gestor()) box.appendChild(el("span", { class: "muted small", text: "A gestão aprova a resposta antes de ir para o Google." }));
  }

  /* ---------- registrar à mão ---------- */
  async function preparar(empresaId) {
    const b = $("btnGavNova");
    b.hidden = true;
    if (!gestor() || !empresaId) return;
    const s = await getDoc(doc(db, "empresas", empresaId, "chamadosConfig", "avaliacoes")).catch(() => null);
    const d = s && s.exists() ? s.data() : {};
    reg.empresaId = empresaId; reg.locais = d.locais || [];
    b.hidden = !(d.ativo && reg.locais.length);
    if (reg.ligado) return;
    reg.ligado = true;
    b.addEventListener("click", () => {
      $("formGav").reset(); setMsg($("gavMsg"), ""); $("gavElogio").hidden = true;
      const s1 = $("gavLocal"); s1.textContent = "";
      reg.locais.forEach((l) => s1.appendChild(el("option", { value: l.id, text: l.nome })));
      $("dlgGav").showModal();
    });
    $("formGav").addEventListener("submit", async (e) => {
      e.preventDefault();
      const bt = $("btnGavSalvar"); bt.disabled = true;
      setMsg($("gavMsg"), "Enviando..."); $("gavElogio").hidden = true;
      try {
        const r = await robo({ op: "registrar", empresaId: reg.empresaId, localId: $("gavLocal").value, autor: $("gavAutor").value, nota: Number($("gavNota").value), texto: $("gavTexto").value, data: $("gavData").value });
        if (r.elogio) {
          setMsg($("gavMsg"), "É um elogio, então não abre chamado. Copie o agradecimento:");
          $("gavElogio").hidden = false; $("gavSug").value = r.sugestao;
        } else setMsg($("gavMsg"), r.jaExistia ? "Esta avaliação já tem chamado." : "Chamado #" + r.numero + " aberto, com a resposta sugerida.");
      } catch (err) { setMsg($("gavMsg"), err.message, true); }
      bt.disabled = false;
    });
    $("btnGavCopiar").addEventListener("click", () => copiar($("gavSug").value, $("btnGavCopiar")));
  }

  /* ---------- configuração ---------- */
  function blocoLocal(l) {
    const un = el("select", { "aria-label": "Unidade" }, [el("option", { value: "", text: "Unidade (opcional)" })].concat(cfg.unidades.map((u) => el("option", { value: u.nome, text: u.nome }))));
    un.value = l.unidadeNome || "";
    const nome = el("input", { type: "text", maxlength: "60", placeholder: "Ex.: Mogipemec Autopeças" }); nome.value = l.nome || "";
    const canal = el("input", { type: "text", maxlength: "160", placeholder: "Ex.: (11) 4795-6060, ramal 0166" }); canal.value = l.canal || "";
    const auto = el("input", { type: "checkbox" }); auto.checked = !!l.autoElogios;
    const x = el("button", { type: "button", class: "lnk-btn", text: "Remover loja" });
    const campo = (t, i) => el("label", { class: "f-field" }, [el("span", { text: t }), i]);
    const filhos = [campo("Nome que assina a resposta", nome), campo("Canal oficial para reclamações", canal), campo("Unidade", un)];
    let gp = null;
    if (estado.admin) {
      gp = el("select", { "aria-label": "Perfil do Google" }, [el("option", { value: "", text: cfg.perfis.length ? "Não ligado" : "Aguardando liberação do Google" })].concat(cfg.perfis.map((p) => el("option", { value: p.id, text: p.nome }))));
      gp.value = cfg.vinculos[l.id] || "";
      filhos.push(campo("Perfil do Google (só a Axia vê)", gp));
    }
    const b = el("div", { class: "dp-cat gav-loja" }, [el("div", { class: "gav-grade" }, filhos),
      el("label", { class: "f-check" }, [auto, "Agradecer elogios (4 e 5 estrelas) automaticamente"]), x]);
    x.addEventListener("click", () => b.remove());
    b.ler = () => ({ local: { id: l.id, nome: nome.value.trim(), canal: canal.value.trim(), unidadeNome: un.value, autoElogios: auto.checked }, google: gp ? gp.value : null });
    return b;
  }

  async function renderConfig(empresaId, deps, unidades) {
    cfg.empresaId = empresaId; cfg.deps = deps || []; cfg.unidades = unidades || [];
    if (!cfg.ligado) {
      cfg.ligado = true;
      $("btnGavLoja").addEventListener("click", () => $("gavLojas").appendChild(blocoLocal(NOVO_LOCAL())));
      $("formGavCfg").addEventListener("submit", salvar);
    }
    if (!empresaId) return;
    setMsg($("gavCfgMsg"), "");
    const s = await getDoc(doc(db, "empresas", empresaId, "chamadosConfig", "avaliacoes")).catch(() => null);
    if (cfg.empresaId !== empresaId) return;
    cfg.dados = s && s.exists() ? s.data() : {};
    cfg.perfis = []; cfg.vinculos = {};
    desenhar();
    if (estado.admin) {
      try {
        const r = await robo({ op: "perfis", empresaId });
        if (cfg.empresaId !== empresaId) return;
        cfg.perfis = r.perfis; cfg.vinculos = r.vinculos;
        $("gavEstado").textContent = r.ultimaLeitura ? "Última leitura do Google: " + dataCurta(r.ultimaLeitura) + "." : "O Google ainda não liberou a leitura automática. Até lá, use \"Registrar avaliação\" na tela de Chamados.";
        if (cfg.perfis.length) desenhar();
      } catch (err) { $("gavEstado").textContent = "Não consegui falar com o robô: " + err.message; }
    }
  }
  function desenhar() {
    const d = cfg.dados;
    $("gavAtivo").checked = !!d.ativo; $("gavAutorizado").checked = !!d.autorizado;
    const sel = $("gavDep"); sel.textContent = "";
    sel.appendChild(el("option", { value: "", text: "Escolha o departamento" }));
    cfg.deps.filter((x) => x.ativo !== false).forEach((x) => sel.appendChild(el("option", { value: x.id, text: x.nome })));
    sel.value = d.departamentoId || "";
    const box = $("gavLojas"); box.textContent = "";
    ((d.locais || []).length ? d.locais : [NOVO_LOCAL()]).forEach((l) => box.appendChild(blocoLocal(l)));
  }
  async function salvar(e) {
    e.preventDefault();
    const msg = $("gavCfgMsg"), empresaId = cfg.empresaId;
    const lidos = [...$("gavLojas").children].map((b) => b.ler()).filter((x) => x.local.nome || x.local.canal);
    const ativo = $("gavAtivo").checked, dep = cfg.deps.find((x) => x.id === $("gavDep").value);
    if (ativo && !dep) return setMsg(msg, "Escolha o departamento que recebe os chamados.", true);
    if (ativo && !lidos.length) return setMsg(msg, "Cadastre pelo menos uma loja.", true);
    if (lidos.some((x) => !x.local.nome || !x.local.canal)) return setMsg(msg, "Cada loja precisa do nome e do canal oficial.", true);
    setMsg(msg, "Salvando...");
    try {
      const dados = {
        ativo, autorizado: $("gavAutorizado").checked, departamentoId: dep ? dep.id : "", departamentoNome: dep ? dep.nome : "",
        locais: lidos.map((x) => x.local), desde: cfg.dados.ativo && cfg.dados.desde ? cfg.dados.desde : ativo ? new Date().toISOString() : "",
        autorizadoPor: $("gavAutorizado").checked ? cfg.dados.autorizadoPor || estado.email : "", por: estado.email, atualizadoEm: serverTimestamp()
      };
      await setDoc(doc(db, "empresas", empresaId, "chamadosConfig", "avaliacoes"), dados);
      cfg.dados = dados;
      await robo({ op: "cfgMudou", empresaId });
      if (estado.admin && cfg.perfis.length) {
        for (const x of lidos) if ((cfg.vinculos[x.local.id] || "") !== x.google) {
          cfg.vinculos = (await robo({ op: "vincular", empresaId, localId: x.local.id, google: x.google })).vinculos;
        }
      }
      setMsg(msg, "Salvo.");
      if (reg.empresaId === empresaId) preparar(empresaId);
    } catch (err) { setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true); }
  }

  return { render, preparar, renderConfig };
}
