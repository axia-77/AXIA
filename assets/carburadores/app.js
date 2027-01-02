/* Catálogo de Carburadores · Axia
 * Roda dentro do Web App (Google Apps Script). Público: catListar e catFotos.
 * Vendas, configurações e edição usam axiaRestrito(sid, ação, dados), que confere o login do portal no servidor. */
(function () {
  "use strict";
  var ATIVOS = window.ATIVOS || "https://www.axiasuporte.com.br/assets/carburadores/";
  var PORTAL = "https://www.axiasuporte.com.br/portal/#sistemas";
  var eu = null, produtos = [], aba = "catalogo", placa = "Fusca", termo = "", fMarca = "", fComb = "", opcoesVendas = null;
  var MARCAS = { VW: "Volkswagen", FORD: "Ford", GM: "Chevrolet", FIAT: "Fiat" };
  // Botões por carro: [nome, o que procurar nos veículos]
  var CARROS = [["Fusca", /fusca|bras[ií]lia|kombi/i, "Brasília e Kombi"], ["Opala", /opala/i], ["Chevette", /chevette|maraj/i, "e Marajó"], ["Corcel", /corcel/i],
    ["Fiat 147", /\b147\b/i, "e Panorama"], ["Willys", /willys/i], ["Gol", /\bgol\b/i], ["Monza", /monza/i], ["Escort", /escort/i], ["Del Rey", /del rey/i, "e Belina"],
    ["Uno", /\buno\b/i, "Prêmio e Elba"], ["C10", /\bc10\b/i]];
  var PARES = [["Gigle", "GIGLE_1", "GIGLE_2"], ["Flauta", "FLAUTA_1", "FLAUTA_2"], ["Respiro", "RESPIRO_1", "RESPIRO_2"], ["ML", "ML_1", "ML_2"],
    ["Respiro ML", "RESPIRO_ML_1", "RESPIRO_ML_2"], ["Injetor", "INJETOR_1", "INJETOR_2"], ["Difusor", "DIFUSOR_1", "DIFUSOR_2"]];

  /* ---------- utilitários ---------- */
  function $(id) { return document.getElementById(id); }
  function h(tag, at, filhos) {
    var n = document.createElement(tag);
    Object.keys(at || {}).forEach(function (k) {
      var v = at[k];
      if (v === undefined || v === null || v === false) return;
      if (k === "text") n.textContent = v; else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    });
    [].concat(filhos || []).forEach(function (f) { if (f) n.appendChild(typeof f === "string" ? document.createTextNode(f) : f); });
    return n;
  }
  function icone(d) { var s = document.createElement("span"); s.style.display = "flex"; s.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'; return s; }
  function norm(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  function guardar(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }
  function servidor(nome) {
    var args = [].slice.call(arguments, 1);
    return new Promise(function (ok, ruim) {
      var r = google.script.run.withSuccessHandler(ok).withFailureHandler(ruim);
      r[nome].apply(r, args);
    });
  }
  function restrito(acao, dados) { return servidor("axiaRestrito", eu ? eu.sid : "", acao, dados || {}).then(function (t) { return JSON.parse(t); }); }
  function erro(e) { return String((e && e.message) || e || "Falha na conexão.").replace(/^(Exception|Error|ScriptError): /, ""); }
  function moeda(v) { return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); }
  function num(v) { return Number(v || 0).toLocaleString("pt-BR"); }
  function carros(p) { return String(p.VEICULOS || "").replace(/\s*\|\s*/g, ", ").replace(/\[/g, "").replace(/\s{2,}/g, " "); }
  function modelo(p) {
    var m = String(p.MODELO || "").replace(/^Modelo\s+/i, "");
    if (!m) m = String(p.OBSERVACOES || "").split("|")[0].replace(/^Modelo\s+/i, "").trim();
    return m.length > 70 ? m.slice(0, 68).replace(/\s\S*$/, "") + "..." : m;
  }
  function foto(id, larg) { return "https://drive.google.com/thumbnail?id=" + encodeURIComponent(id) + "&sz=w" + (larg || 900); }
  function plural(n) { return n === 1 ? "1 carburador" : n + " carburadores"; }

  /* ---------- estrutura ---------- */
  function montar() {
    var app = $("app"); app.textContent = "";
    app.appendChild(h("header", { class: "topo" }, h("div", { class: "w" }, [
      h("button", { type: "button", class: "marca", text: "Catálogo de Carburadores", onclick: function () { termo = ""; irPara("catalogo"); } }),
      h("button", { type: "button", class: "nav", id: "n-catalogo", text: "Catálogo", onclick: function () { irPara("catalogo"); } }),
      eu ? h("button", { type: "button", class: "nav", id: "n-vendas", text: "Vendas", onclick: function () { irPara("vendas"); } }) : null,
      eu ? h("button", { type: "button", class: "nav", id: "n-config", text: "Configurações", onclick: function () { irPara("config"); } }) : null,
      h("a", { class: "quem", href: PORTAL, target: "_top", title: eu ? "Voltar ao portal" : "Entrar pelo portal da Axia", text: eu ? String(eu.nome || "Portal").split(" ")[0] : "Login" }),
      h("button", { type: "button", class: "tema", id: "tema", "aria-label": "Trocar entre tema claro e escuro", onclick: trocarTema })
    ])));
    app.appendChild(h("main", { id: "tela" }));
    app.appendChild(h("footer", { class: "rod" }, h("div", { class: "w" }, [
      h("a", { href: "https://www.axiasuporte.com.br/?utm_source=catalogo-mecar&utm_medium=sistema&utm_campaign=assinatura", target: "_blank", rel: "noopener", text: "© " + new Date().getFullYear() + " Axia Suporte PME · Todos os direitos reservados · axiasuporte.com.br" }),
      h("span", {}, ["Desenvolvido por ", h("strong", { text: "Axia" })])
    ])));
    app.appendChild(h("dialog", { id: "ficha", "aria-label": "Ficha do carburador" }));
    $("ficha").addEventListener("click", function (e) { if (e.target === this) this.close(); });
    pintarTema();
  }
  function pintarTema() {
    var claro = document.documentElement.getAttribute("data-theme") === "light", b = $("tema");
    b.textContent = ""; b.appendChild(icone(claro ? "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" : "M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5M16 12a4 4 0 11-8 0 4 4 0 018 0z"));
  }
  function trocarTema() {
    var t = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", t); guardar("carb-tema", t); pintarTema();
  }
  function irPara(a) {
    aba = eu ? a : "catalogo";
    ["catalogo", "vendas", "config"].forEach(function (x) { var n = $("n-" + x); if (n) { n.classList.toggle("on", x === aba); if (x === aba) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current"); } });
    var t = $("tela"); t.textContent = "";
    ({ catalogo: telaCatalogo, vendas: telaVendas, config: telaConfig })[aba](t);
  }

  /* ---------- catálogo ---------- */
  function telaCatalogo(t) {
    t.appendChild(h("section", { class: "capa" }, h("div", { class: "w" }, [
      h("div", { class: "txt" }, [
        h("h1", { text: "O carburador certo para o seu clássico" }), h("div", { class: "fio" }),
        h("p", { text: "Procure pelo carro, pelo motor ou pelo código gravado na peça." }),
        h("form", { class: "busca", role: "search", onsubmit: function (e) { e.preventDefault(); termo = $("q").value.trim(); pintarLista(true); } }, [
          h("input", { id: "q", type: "search", "aria-label": "Carro, motor ou código", placeholder: "Fusca 1500, Opala 4.1, 460.026.02", autocomplete: "off", value: termo, oninput: function () { termo = this.value.trim(); pintarLista(false); } }),
          h("button", { type: "submit", text: "Buscar" })
        ])
      ]),
      h("img", { src: ATIVOS + "carburador.webp", alt: "" })
    ])));
    t.appendChild(h("section", { class: "corpo" }, h("div", { class: "w", id: "cat" })));
    pintarCatalogo();
  }
  function pintarCatalogo() {
    var c = $("cat"); if (!c) return;
    c.textContent = "";
    if (!produtos.length) { c.appendChild(h("p", { class: "vazio", text: "Carregando os carburadores..." })); return; }
    c.appendChild(h("h2", { text: "Escolha pelo carro" }));
    c.appendChild(h("div", { class: "placas" }, CARROS.map(function (k) {
      var n = produtos.filter(function (p) { return k[1].test(p.VEICULOS || ""); }).length;
      if (!n) return null;
      return h("button", { type: "button", class: "placa", "data-placa": k[0], onclick: function () { placa = k[0]; termo = ""; $("q").value = ""; pintarLista(false); } }, [
        h("b", { text: k[0] }), h("span", { text: k[2] ? k[2] : " " }), h("span", { text: plural(n) })]);
    })));
    c.appendChild(h("div", { class: "linhas", style: "justify-content:space-between;align-items:end" }, [
      h("h3", { id: "titulo", "aria-live": "polite" }),
      h("div", { class: "filtros" }, [
        seletor("Montadora", [["", "Todas"]].concat(Object.keys(MARCAS).map(function (m) { return [m, MARCAS[m]]; })), fMarca, function (v) { fMarca = v; if (v) placa = ""; else if (!placa) placa = "Fusca"; pintarLista(false); }),
        seletor("Combustível", [["", "Todos"], ["Gasolina", "Gasolina"], ["Álcool", "Álcool"]], fComb, function (v) { fComb = v; pintarLista(false); })
      ])
    ]));
    c.appendChild(h("div", { class: "duas" }, [h("div", { class: "lista", id: "lista" }), h("div", { class: "card dest", id: "dest", hidden: true })]));
    pintarLista(false); pintarDestaque();
  }
  function seletor(rotulo, ops, valor, aoMudar, id) {
    var s = h("select", { id: id, onchange: function () { aoMudar(this.value); } }, ops.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
    s.value = valor; return h("label", { class: "campo" }, [rotulo, s]);
  }
  function filtrar() {
    var carro = CARROS.filter(function (k) { return k[0] === placa; })[0], partes = norm(termo).split(/[\s,]+/).filter(Boolean);
    return produtos.filter(function (p) {
      if (fMarca && p.MONTADORA !== fMarca) return false;
      if (fComb && p.COMBUSTIVEL !== fComb) return false;
      if (partes.length) return partes.every(function (x) { return p._b.indexOf(x) !== -1 || (/\d/.test(x) && x.replace(/[^a-z0-9]/g, "").length > 3 && p._n.indexOf(x.replace(/[^a-z0-9]/g, "")) !== -1); });
      return fMarca && !placa ? true : carro ? carro[1].test(p.VEICULOS || "") : true;
    });
  }
  function pintarLista(rolar) {
    var l = $("lista"); if (!l) return;
    var r = filtrar();
    document.querySelectorAll(".placa").forEach(function (b) { var on = !termo && b.getAttribute("data-placa") === placa; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
    $("titulo").textContent = plural(r.length) + (termo ? " para “" + termo + "”" : placa ? " para " + placa : "");
    l.textContent = "";
    if (!r.length) l.appendChild(h("p", { class: "vazio", text: "Nenhum carburador encontrado. Tente só o nome do carro ou parte do código, e confira os filtros." }));
    r.forEach(function (p) {
      l.appendChild(h("button", { type: "button", class: "peca", onclick: function () { abrirFicha(p); } }, [
        h("span", { class: "c", text: p.CODIGO_FABRICA }),
        h("span", { class: "d" }, [carros(p), h("small", { text: [modelo(p), p.ANO].filter(Boolean).join(" · ") })]),
        h("span", { class: "comb", text: p.COMBUSTIVEL || "" })]));
    });
    if (rolar) $("titulo").scrollIntoView({ block: "center" });
  }
  function pintarDestaque() {
    var p = produtos.filter(function (x) { return x.fotos; })[0], d = $("dest");
    if (!p) return;
    servidor("catFotos", p._l).then(function (ids) {
      if (!ids || !ids.length || !$("dest")) return;
      p._f = ids; d = $("dest"); d.textContent = ""; d.hidden = false;
      var abrir = function () { abrirFicha(p); };
      d.appendChild(h("button", { type: "button", class: "f", "aria-label": "Abrir a ficha do " + p.CODIGO_FABRICA, onclick: abrir }, h("img", { src: foto(ids[Math.min(5, ids.length - 1)], 700), alt: "Carburador " + p.CODIGO_FABRICA })));
      d.appendChild(h("div", { class: "i" }, [h("span", { class: "mu sm", text: "Em destaque" }), h("span", { class: "cod", text: p.CODIGO_FABRICA }),
        h("b", { text: carros(p) }), h("span", { class: "mu", text: [modelo(p), p.COMBUSTIVEL, p.ANO].filter(Boolean).join(" · ") }),
        h("button", { type: "button", class: "b", text: "Ver giglagem", onclick: abrir })]));
    }).catch(function () {});
  }

  /* ---------- ficha ---------- */
  function abrirFicha(p) {
    var d = $("ficha"); d.textContent = "";
    d.appendChild(h("div", { class: "fx" }, [h("span", { class: "cod", text: p.CODIGO_FABRICA }), h("button", { type: "button", class: "tema", "aria-label": "Fechar a ficha", onclick: function () { d.close(); } }, icone("M6 6l12 12M18 6L6 18"))]));
    var palco = h("div", { class: "palco" }), minis = h("div", { class: "minis" });
    var dir = h("div", { class: "fd" });
    d.appendChild(h("div", { class: "fc" }, [h("div", { class: "fe" }, [palco, minis]), dir]));
    semFoto(palco, p.fotos ? "Buscando as fotos..." : "Ainda sem fotos");
    if (p.fotos) (p._f ? Promise.resolve(p._f) : servidor("catFotos", p._l)).then(function (ids) {
      p._f = ids || [];
      if (!p._f.length) return semFoto(palco, "Ainda sem fotos");
      var mostrar = function (i) {
        palco.textContent = ""; palco.appendChild(h("img", { src: foto(p._f[i], 1200), alt: p.CODIGO_FABRICA + ", foto " + (i + 1) + " de " + p._f.length }));
        [].forEach.call(minis.children, function (b, j) { b.classList.toggle("on", i === j); });
      };
      p._f.forEach(function (id, i) { minis.appendChild(h("button", { type: "button", "aria-label": "Foto " + (i + 1), onclick: function () { mostrar(i); } }, h("img", { src: foto(id, 160), alt: "", loading: "lazy" }))); });
      mostrar(0);
    }).catch(function () { semFoto(palco, "Não foi possível carregar as fotos"); });
    verFicha(dir, p);
    d.showModal(); d.scrollTop = 0;
  }
  function semFoto(palco, txt) { palco.textContent = ""; palco.appendChild(h("img", { class: "sem", src: ATIVOS + "carburador.webp", alt: "" })); palco.appendChild(h("span", { class: "mu sm", text: txt })); }
  function verFicha(dir, p) {
    dir.textContent = "";
    dir.appendChild(h("div", {}, [h("h3", { text: carros(p) || "Aplicação não informada" }), h("p", { class: "mu", style: "margin-top:6px", text: [modelo(p), p.COMBUSTIVEL, p.ANO].filter(Boolean).join(" · ") })]));
    var linhas = PARES.filter(function (x) { return p[x[1]] || p[x[2]]; });
    if (linhas.length) dir.appendChild(h("table", { class: "gig" }, [
      h("thead", {}, h("tr", {}, [h("th", { scope: "col", text: "Giglagem" }), h("th", { scope: "col", text: "1" }), h("th", { scope: "col", text: "2" })])),
      h("tbody", {}, linhas.map(function (x) { return h("tr", {}, [h("th", { scope: "row", text: x[0] }), h("td", { text: p[x[1]] || "–" }), h("td", { text: p[x[2]] || "–" })]); }))]));
    else dir.appendChild(h("p", { class: "mu", text: "Giglagem ainda não cadastrada." }));
    var dados = [["Válvula da boia", p.VALVULA_BOIA], ["Alvo do jato", p.ALVO_JATO], ["Código original", String(p.CODIGO_ORIGINAL || "").replace(/\s*\|\s*/g, ", ")], ["Marca", p.MARCA], ["SKU", p.SKU], ["Peso", p.PESO], ["Código de barras", p.CODIGO_BARRAS], ["NCM", p.NCM]].filter(function (x) { return x[1]; });
    dir.appendChild(h("div", { class: "dados" }, dados.map(function (x) { return h("div", {}, [h("span", { text: x[0] }), h("b", { text: x[1] })]); })));
    if (p.OBSERVACOES) dir.appendChild(h("div", { class: "dados" }, h("div", {}, [h("span", { text: "Observações" }), h("b", { text: p.OBSERVACOES.replace(/\s*\|\s*/g, " · ") })])));
    dir.appendChild(h("div", { class: "linhas acoes" }, [
      h("button", { type: "button", class: "b p", text: "Imprimir ficha", onclick: function () { window.print(); } }),
      eu ? h("button", { type: "button", class: "b", text: "Editar", onclick: function () { editarFicha(dir, p); } }) : null]));
  }
  function editarFicha(dir, p) {
    dir.textContent = "";
    var campos = [["CODIGO_FABRICA", "Código do fabricante"], ["CODIGO_ORIGINAL", "Código original"], ["VEICULOS", "Veículos (separe com |)", 1], ["COMBUSTIVEL", "Combustível"], ["ANO", "Ano"], ["MODELO", "Modelo", 1]];
    PARES.forEach(function (x) { campos.push([x[1], x[0] + " 1"], [x[2], x[0] + " 2"]); });
    campos.push(["VALVULA_BOIA", "Válvula da boia"], ["ALVO_JATO", "Alvo do jato"], ["OBSERVACOES", "Observações", 2], ["IMAGENS", "Pasta de fotos no Drive (preencha só para trocar)", 1]);
    var msg = h("p", { class: "msg", role: "status" }), salvar = h("button", { type: "submit", class: "b p", text: "Salvar" }), ent = {};
    dir.appendChild(h("h3", { text: "Editar " + p.CODIGO_FABRICA }));
    dir.appendChild(h("form", { class: "form", onsubmit: function (e) {
      e.preventDefault();
      var mud = {}; Object.keys(ent).forEach(function (k) { var v = ent[k].value.trim(); if (v !== String(p[k] || "")) mud[k] = v; });
      if (!Object.keys(mud).length) { msg.className = "msg e"; msg.textContent = "Nada foi alterado."; return; }
      salvar.disabled = true; msg.className = "msg"; msg.textContent = "Salvando...";
      restrito("salvarProduto", { linha: p._l, codigo: p.CODIGO_FABRICA, campos: mud }).then(function (r) {
        if (!r.sucesso) throw new Error(r.mensagem);
        return carregar().then(function () { var novo = produtos.filter(function (x) { return x._l === p._l; })[0]; pintarCatalogo(); if (novo) abrirDeNovo(novo); });
      }).catch(function (x) { salvar.disabled = false; msg.className = "msg e"; msg.textContent = erro(x); });
    } }, campos.map(function (c) {
      var i = h(c[2] === 2 ? "textarea" : "input", { autocomplete: "off" }); i.value = p[c[0]] || ""; ent[c[0]] = i;
      return h("label", { class: "campo" + (c[2] ? " g" : "") }, [c[1], i]);
    }).concat([h("div", { class: "g linhas" }, [salvar, h("button", { type: "button", class: "b", text: "Cancelar", onclick: function () { verFicha(dir, p); } }), msg])])));
  }
  function abrirDeNovo(p) { $("ficha").close(); abrirFicha(p); }

  /* ---------- vendas ---------- */
  function telaVendas(t) {
    var w = h("div", { class: "w" }); t.appendChild(h("section", { class: "corpo" }, w));
    w.appendChild(h("div", {}, [h("h2", { text: "Vendas no Mercado Livre" }), h("div", { class: "fio", style: "margin-top:10px" })]));
    w.appendChild(h("div", { class: "filtros", id: "vf" }));
    w.appendChild(h("p", { class: "msg", id: "vmsg", role: "status" }));
    w.appendChild(h("div", { id: "vd", style: "display:flex;flex-direction:column;gap:16px" }));
    w.appendChild(blocoImportar());
    carregarVendas({});
  }
  function carregarVendas(f) {
    $("vmsg").className = "msg"; $("vmsg").textContent = "Carregando as vendas...";
    restrito("vendas", f).then(function (d) {
      if (!$("vd")) return;
      $("vmsg").textContent = ""; opcoesVendas = d.opcoes || {};
      var vf = $("vf"); vf.textContent = "";
      [["ano", "Ano", "anos"], ["mes", "Mês", "meses"], ["sku", "SKU", "skus"], ["estado", "Estado", "estados"], ["regiao", "Região", "regioes"]].forEach(function (x) {
        vf.appendChild(seletor(x[1], [["", "Todos"]].concat((opcoesVendas[x[2]] || []).map(function (v) { return [v, v]; })), f[x[0]] || "", function (v) { f[x[0]] = v; carregarVendas(f); }));
      });
      var b = $("vd"); b.textContent = "";
      if (!d.totalRegistros) { b.appendChild(h("div", { class: "card" }, [h("h3", { text: "Nenhuma venda para mostrar" }), h("p", { class: "mu", style: "margin-top:6px", text: "Importe abaixo o CSV de vendas do Mercado Livre, ou confira os SKUs e palavras em Configurações." })])); return; }
      b.appendChild(h("div", { class: "nums" }, [["Faturamento", moeda(d.cards.faturamento)], ["Vendas", num(d.cards.vendas)], ["Unidades", num(d.cards.unidades)], ["Ticket médio", moeda(d.cards.ticketMedio)]].map(function (x) { return h("div", { class: "card" }, [h("span", { class: "mu sm", text: x[0] }), h("b", { text: x[1] })]); })));
      b.appendChild(h("div", { class: "grade" }, [barras("Faturamento por mês", d.evolucaoMensal, "faturamento", moeda), barras("Vendas por mês", d.evolucaoMensal, "vendas", num),
        tabela("SKUs que mais vendem", d.topSkus), tabela("Estados", d.topEstados), tabela("Cidades", d.topCidades), tabela("Regiões", d.regioes),
        tabela("Projeção dos próximos 3 meses (média dos 3 últimos)", (d.projecao || []).map(function (x) { return { nome: x.periodo, faturamento: x.faturamentoProjetado, vendas: x.vendasProjetadas, unidades: x.unidadesProjetadas }; }))]));
    }).catch(function (e) { if ($("vmsg")) { $("vmsg").className = "msg e"; $("vmsg").textContent = erro(e); } });
  }
  function barras(titulo, dados, campo, fmt) {
    dados = dados || []; var max = Math.max.apply(null, dados.map(function (x) { return Number(x[campo] || 0); }).concat([1]));
    return h("div", { class: "card" }, [h("h3", { text: titulo }), h("div", { class: "barras" }, dados.map(function (x) {
      var v = Number(x[campo] || 0);
      return h("div", { title: x.periodo + ": " + fmt(v) }, [h("span", { text: campo === "vendas" ? num(v) : num(Math.round(v)) }), h("i", { style: "height:" + Math.round(v / max * 130) + "px" }), h("span", { text: x.periodo })]);
    }))]);
  }
  function tabela(titulo, linhas) {
    return h("div", { class: "card" }, [h("h3", { text: titulo }), h("div", { class: "rol" }, h("table", { class: "tb" }, [
      h("thead", {}, h("tr", {}, ["Nome", "Faturamento", "Vendas", "Unidades"].map(function (x) { return h("th", { scope: "col", text: x }); }))),
      h("tbody", {}, (linhas || []).map(function (r) { return h("tr", {}, [h("td", { text: r.nome }), h("td", { text: moeda(r.faturamento) }), h("td", { text: num(r.vendas) }), h("td", { text: num(r.unidades) })]); }))]))]);
  }
  function blocoImportar() {
    var hoje = new Date(), mes = h("input", { type: "number", min: 1, max: 12, value: hoje.getMonth() + 1, required: true }), ano = h("input", { type: "number", min: 2015, max: 2100, value: hoje.getFullYear(), required: true });
    var arq = h("input", { type: "file", accept: ".csv", required: true, style: "padding-top:10px" }), sub = h("input", { type: "checkbox", style: "width:20px;height:20px" });
    var msg = h("p", { class: "msg g", role: "status" }), bt = h("button", { type: "submit", class: "b p", text: "Importar CSV" });
    return h("form", { class: "card form", onsubmit: function (e) {
      e.preventDefault(); var f = arq.files[0]; if (!f) return;
      var l = new FileReader(); bt.disabled = true; msg.className = "msg g"; msg.textContent = "Importando...";
      l.onerror = function () { bt.disabled = false; msg.className = "msg e g"; msg.textContent = "Não foi possível ler o arquivo."; };
      l.onload = function () {
        restrito("importar", { mes: mes.value, ano: ano.value, nomeArquivo: f.name, base64: String(l.result).split(",")[1] || "", substituir: sub.checked }).then(function (r) {
          bt.disabled = false;
          if (!r.sucesso) throw new Error(r.mensagem);
          msg.textContent = "Importado: " + num(r.totalLinhas) + " linhas, " + num(r.carburadores) + " de carburadores, " + num(r.duplicadas) + " repetidas."; carregarVendas({});
        }).catch(function (x) { bt.disabled = false; msg.className = "msg e g"; msg.textContent = erro(x); });
      };
      l.readAsDataURL(f);
    } }, [h("h3", { class: "g", text: "Importar vendas" }), h("label", { class: "campo" }, ["Mês", mes]), h("label", { class: "campo" }, ["Ano", ano]), h("label", { class: "campo g" }, ["Arquivo CSV do Mercado Livre", arq]),
      h("label", { class: "linhas g" }, [sub, "Substituir o que já foi importado nesse mês"]), h("div", { class: "g" }, bt), msg]);
  }

  /* ---------- configurações ---------- */
  function telaConfig(t) {
    var w = h("div", { class: "w" }); t.appendChild(h("section", { class: "corpo" }, w));
    w.appendChild(h("div", {}, [h("h2", { text: "Configurações" }), h("div", { class: "fio", style: "margin-top:10px" }), h("p", { class: "mu", style: "margin-top:12px", text: "O que estiver aqui define quais vendas importadas contam como carburador." })]));
    var g = h("div", { class: "grade" }); w.appendChild(g); g.appendChild(h("p", { class: "mu", text: "Carregando..." }));
    var pintar = function () {
      restrito("config").then(function (d) {
        g.textContent = "";
        g.appendChild(cadastro("SKUs", ["SKU", "Descrição"], d.skus, ["SKU", "DESCRICAO"], function (a, b) { return restrito("salvarSku", { sku: a, descricao: b, ativo: "SIM" }); }, pintar));
        g.appendChild(cadastro("Palavras-chave", ["Palavra", "Peso"], d.palavras, ["PALAVRA", "PESO"], function (a, b) { return restrito("salvarPalavra", { palavra: a, peso: b || 70, ativo: "SIM" }); }, pintar));
      }).catch(function (e) { g.textContent = ""; g.appendChild(h("p", { class: "msg e", text: erro(e) })); });
    };
    pintar();
  }
  function cadastro(titulo, rot, linhas, cols, salvar, depois) {
    var a = h("input", { required: true }), b = h("input", {}), msg = h("p", { class: "msg g", role: "status" }), bt = h("button", { type: "submit", class: "b p", text: "Adicionar" });
    return h("div", { class: "card" }, [h("h3", { text: titulo }), h("form", { class: "form", style: "margin-top:12px", onsubmit: function (e) {
      e.preventDefault(); bt.disabled = true; msg.className = "msg g"; msg.textContent = "Salvando...";
      salvar(a.value.trim(), b.value.trim()).then(function (r) { if (!r.sucesso) throw new Error(r.mensagem); depois(); }).catch(function (x) { bt.disabled = false; msg.className = "msg e g"; msg.textContent = erro(x); });
    } }, [h("label", { class: "campo" }, [rot[0], a]), h("label", { class: "campo" }, [rot[1], b]), h("div", { class: "g" }, bt), msg]),
      h("div", { class: "rol" }, h("table", { class: "tb" }, [h("thead", {}, h("tr", {}, rot.map(function (x) { return h("th", { scope: "col", text: x }); }))),
        h("tbody", {}, (linhas || []).map(function (r) { return h("tr", {}, [h("td", { text: String(r[cols[0]]) }), h("td", { text: String(r[cols[1]] == null ? "" : r[cols[1]]) })]); }))]))]);
  }

  /* ---------- início ---------- */
  function carregar() {
    return servidor("catListar").then(function (txt) {
      produtos = JSON.parse(txt);
      produtos.forEach(function (p) {
        p._b = norm([p.CODIGO_FABRICA, p.CODIGO_ORIGINAL, p.SKU, p.CODIGO_BARRAS, p.MARCA, MARCAS[p.MONTADORA], p.MONTADORA, p.VEICULOS, p.COMBUSTIVEL, p.ANO, p.MODELO, p.OBSERVACOES].join(" "));
        p._n = norm([p.CODIGO_FABRICA, p.CODIGO_ORIGINAL, p.SKU, p.CODIGO_BARRAS].join(" ")).replace(/[^a-z0-9 ]/g, "");
      });
    });
  }
  function iniciar() {
    eu = window.AXIA && window.AXIA.sid ? window.AXIA : null;
    if (guardar("carb-tema") === "light") document.documentElement.setAttribute("data-theme", "light");
    montar(); irPara(window.ABA_INICIAL || "catalogo");
    carregar().then(function () { if (aba === "catalogo") pintarCatalogo(); }).catch(function (e) {
      var c = $("cat"); if (c) { c.textContent = ""; c.appendChild(h("p", { class: "vazio", text: "Não foi possível abrir o catálogo: " + erro(e) })); }
    });
    // Sinal de uso para o painel de monitoramento da Axia
    var s = "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), primeiro = true;
    var ping = function () { if (document.hidden) return; google.script.run.withFailureHandler(function () {}).axiaPing(s, primeiro, eu ? eu.sid : ""); primeiro = false; };
    ping(); setInterval(ping, 60000); document.addEventListener("visibilitychange", function () { if (!document.hidden) ping(); });
  }
  if (document.readyState === "complete") iniciar(); else window.addEventListener("load", iniciar);
})();
