// Área do cliente Axia: login (e-mail e senha ou Google), painel de monitoramento, sistemas, chamados,
// configurações de acesso (administrador) e conta.
//
// Firestore:
//   usuarios/{email}  -> { nome, empresaId, papel: "admin" | "master" | "usuario", ativo, sistemas: [ids],
//                         unidades: [ids], perfilId, trocarSenha, ultimoAcesso, criadoEm, atualizadoEm }
//   empresas/{id}     -> { nome, chamadosUrl? }
//     /unidades/{id}  -> { nome, tipo: "matriz" | "loja", cnpj, cidade, uf, situacao, email, telefone }
//     /perfis/{id}    -> { nome, tipo: "matriz" | "unidade", modulos: [ids] }
//     /acessos/{id}   -> { email, nome, evento: "login" | "sistema", sistemaId?, quando, dispositivo }
//   sistemas/{id}     -> catálogo { nome, descricao, url, cor, icone, plataforma, ordem, ativo, monitorar, auth }
//   status/{id}       -> última verificação do robô Axia Monitor
//   metricas/{id}_{AAAAMMDD} -> contagens por hora (robô + telemetria)
// O administrador vê tudo. O master gerencia a própria empresa. O usuário vê os módulos do perfil de acesso
// e só os sistemas listados em usuarios/{email}.sistemas.

import { firebaseConfig, WHATSAPP, ROBO_URL } from "./firebase-config.js";
import { criarChamados } from "./chamados.js?v=20261226e";
import { criarComunicados } from "./comunicados.js?v=20261207c";
import { criarChecklist } from "./checklist.js?v=20261207d";
import { criarInventario } from "./inventario.js?v=20261228d";
import { criarOrdens } from "./ordens.js?v=20261228c";
import { criarTermos } from "./termos.js?v=20261228c";
import { criarAlmox } from "./almox.js?v=20261228c";
import { criarServicos } from "./servicos.js?v=20261228b";
import { criarSuporte, criarAvisos } from "./suporte.js?v=20261206e";
import { criarProjetos } from "./projetos.js?v=20261207f";
import { criarPesquisas } from "./pesquisas.js?v=20261207g";
import { criarAnalytics } from "./analytics.js?v=20261207g";
import { criarColaboradores } from "./colaboradores.js?v=20261228c";
import { criarTerceiros, ordemDivisoes } from "./terceiros.js?v=20261207a";
import { criarLynx } from "./lynx.js?v=20261228c";
import { unidadesTi } from "./unidade.js?v=20261228c";
import { criarOctopus, DONO } from "./octopus.js?v=20261229b";
import { criarGestaoSite } from "./gestao-site.js?v=20261226c";
import { criarVisitas } from "./visitas.js?v=20261226d";

const $ = (id) => document.getElementById(id);
// O mesmo código serve dois aplicativos: o portal da Axia (/portal/) e o APIS (/apis/), produto de gestão de redes.
const MODO = location.pathname.startsWith("/apis") ? "apis" : "portal";
const RAIZ = MODO === "apis" ? "/apis/" : "/portal/";
// Modo TV (08/12): /apis/?tv=lynx abre só o painel do LYNX, sem menu, sem os outros módulos (economiza leituras).
const TV = MODO === "apis" && new URLSearchParams(location.search).get("tv") === "lynx";
if (TV) document.documentElement.classList.add("modo-tv");
const PAGINAS_APIS = ["chamados", "comunicados", "checklist", "processos", "tarefas", "projetos", "implantacao", "analytics", "pesquisas", "colaboradores", "inventario", "ordens", "termos", "almoxarifado", "servicos", "lynx", "configuracoes", "conta"];
const SO_APIS = ["inventario", "ordens", "termos", "almoxarifado", "servicos", "lynx"];
// Etapa A3: o portal da Axia fica só com a relação Axia ↔ cliente. Chamados, comunicados e checklist da rede moram no APIS.
const PAGINAS_PORTAL = ["painel", "sistemas", "suporte", "avisos", "octopus", "site", "configuracoes", "conta"];
const DA_REDE = ["chamados", "comunicados", "checklist", "processos", "tarefas", "projetos", "implantacao", "analytics", "pesquisas", "colaboradores"].concat(SO_APIS); // módulos que só existem no APIS (não aparecem no portal da Axia)
const SISTEMA_APIS = { id: "apis", ordem: 0, nome: "APIS", descricao: "Gestão de processos: chamados, comunicados, checklist e gestão de TI", cor: "#D4AF37",
  plataforma: "Portal Axia", icone: "M12 3l7 4v8l-7 4-7-4V7z", url: "https://www.axiasuporte.com.br/apis/", auth: false, monitorar: true, ativo: true };
const VIEWS = ["view-loading", "view-login", "view-novasenha", "view-noaccess", "view-app"];
const PAGES = ["painel", "sistemas", "chamados", "comunicados", "checklist", "processos", "tarefas", "projetos", "implantacao", "analytics", "pesquisas", "colaboradores", "inventario", "ordens", "termos", "almoxarifado", "servicos", "lynx", "suporte", "avisos", "octopus", "site", "configuracoes", "conta"];
const TITULOS = {
  painel: "Painel de monitoramento", sistemas: "Meus sistemas", chamados: "Chamados", comunicados: "Comunicados", checklist: "Checklist", processos: "Painel de processos", tarefas: "Tarefas", projetos: "Projetos", implantacao: "Implantação de unidades", analytics: "Unidades e analytics", pesquisas: "Pesquisas", colaboradores: "Colaboradores e jornada",
  inventario: "Inventário", ordens: "Ordens de serviço", termos: "Termos e colaboradores", almoxarifado: "Almoxarifado", servicos: "Serviços de TI", lynx: "LYNX · Monitoramento", suporte: "Suporte Axia", avisos: "Avisos da Axia", octopus: "Octopus · Gestão da Axia", site: "Gestão do site", configuracoes: "Configurações", conta: "Minha conta"
};
const PAPEIS = { admin: "Administrador Axia", master: "Master do cliente", usuario: "Usuário" };
// Etapa P0: tudo é módulo. A Axia marca o que cada empresa contratou (empresas/{id}.modulos); o perfil de acesso
// (ou a liberação individual) diz o que cada pessoa vê e, dentro do módulo, quais menus ficam ocultos.
// "pronto: false" = já aparece na contratação, mas a tela chega numa etapa seguinte.
// "menus" = abas da tela que o perfil pode ocultar (id = data-aba / data-visao da aba).
const GRUPOS = [
  { id: "portal", nome: "Portal Axia" },
  { id: "atendimento", nome: "Atendimento" },
  { id: "processos", nome: "Gestão de Processos" },
  { id: "ti", nome: "Gestão de TI" },
  { id: "admin", nome: "Administração" }
];
const MODULOS = [
  { id: "painel", grupo: "portal", nome: "Painel de monitoramento", pronto: true },
  { id: "sistemas", grupo: "portal", nome: "Meus sistemas", pronto: true },
  { id: "chamados", grupo: "atendimento", nome: "Chamados", pronto: true,
    menus: [{ id: "recebidos", nome: "Recebidos" }, { id: "fila", nome: "Fila" }, { id: "comigo", nome: "Comigo" }, { id: "meus", nome: "Enviados" },
      { id: "apoio", nome: "Apoio" }, { id: "acompanhando", nome: "Acompanhando" }, { id: "todos", nome: "Todos (master)" }, { id: "relatorios", nome: "Relatórios (master)" }] },
  { id: "comunicados", grupo: "atendimento", nome: "Comunicados", pronto: true,
    menus: [{ id: "recebidos", nome: "Recebidos" }, { id: "enviados", nome: "Enviados (master)" }, { id: "modelos", nome: "Modelos (master)" }, { id: "relatorios", nome: "Relatórios (master)" }] },
  { id: "checklist", grupo: "atendimento", nome: "Checklist", pronto: true,
    menus: [{ id: "aplicar", nome: "Aplicar" }, { id: "historico", nome: "Histórico" }, { id: "acoes", nome: "Plano de ação" }, { id: "painel", nome: "Painel" },
      { id: "agenda", nome: "Agenda (master)" }, { id: "modelos", nome: "Modelos (master)" }] },
  { id: "tarefas", grupo: "processos", nome: "Tarefas", pronto: true,
    menus: [{ id: "minhas", nome: "Minhas tarefas" }, { id: "criadas", nome: "Criadas por mim" }, { id: "equipe", nome: "Da equipe" }, { id: "todas", nome: "Todas (master)" }] },
  { id: "projetos", grupo: "processos", nome: "Projetos", pronto: true,
    menus: [{ id: "projetos", nome: "Projetos" }, { id: "marcos", nome: "Marcos" }, { id: "modelos", nome: "Modelos (master)" }] },
  { id: "implantacao", grupo: "processos", nome: "Implantação de unidades", pronto: true,
    menus: [{ id: "projetos", nome: "Implantações" }, { id: "marcos", nome: "Marcos" }, { id: "modelos", nome: "Modelos (master)" }] },
  { id: "analytics", grupo: "processos", nome: "Unidades e analytics", pronto: true, menus: [{ id: "unidades", nome: "Unidades" }, { id: "painel", nome: "Analytics (master)" }] },
  { id: "pesquisas", grupo: "processos", nome: "Pesquisas (NPS, clima e enquetes)", pronto: true, menus: [{ id: "responder", nome: "Para responder" }, { id: "gerenciar", nome: "Gerenciar (master)" }] },
  { id: "colaboradores", grupo: "processos", nome: "Colaboradores e jornada", pronto: true },
  { id: "disco", grupo: "processos", nome: "Disco virtual", pronto: false },
  { id: "universidade", grupo: "processos", nome: "Universidade corporativa", pronto: false },
  { id: "social", grupo: "processos", nome: "Rede social", pronto: false },
  { id: "expansao", grupo: "processos", nome: "Expansão e jornada", pronto: false },
  { id: "compras", grupo: "processos", nome: "Compras", pronto: false },
  { id: "marketing", grupo: "processos", nome: "Marketing", pronto: false },
  { id: "lgpd", grupo: "processos", nome: "Termos LGPD", pronto: false },
  { id: "links", grupo: "processos", nome: "Links rápidos", pronto: false },
  { id: "inventario", grupo: "ti", nome: "Inventário", pronto: true,
    menus: [{ id: "ativos", nome: "Ativos" }, { id: "painel", nome: "Painel" }, { id: "regras", nome: "Depreciação" }] },
  { id: "ordens", grupo: "ti", nome: "Ordens de serviço", pronto: true },
  { id: "termos", grupo: "ti", nome: "Termos e colaboradores", pronto: true,
    menus: [{ id: "termos", nome: "Termos" }, { id: "colaboradores", nome: "Colaboradores" }, { id: "clausulas", nome: "Cláusulas" }] },
  { id: "almoxarifado", grupo: "ti", nome: "Almoxarifado", pronto: true,
    menus: [{ id: "itens", nome: "Estoque" }, { id: "movs", nome: "Movimentações" }] },
  { id: "servicos", grupo: "ti", nome: "Serviços de TI", pronto: true,
    menus: [{ id: "dominios", nome: "Domínios" }, { id: "emails", nome: "E-mails" }, { id: "certificados_a1", nome: "Certificados A1" }, { id: "celulares", nome: "Celulares" },
      { id: "impressoras", nome: "Impressoras" }, { id: "coletores", nome: "Coletores" }, { id: "ar_condicionado", nome: "Ar-condicionado" }] },
  { id: "senhas", grupo: "ti", nome: "Ver senhas de serviços e ativos", pronto: true, semTela: true },
  { id: "lynx", grupo: "ti", nome: "LYNX (monitoramento)", pronto: true, menus: [{ id: "painel", nome: "Painel" }, { id: "alvos", nome: "Alvos" }, { id: "eventos", nome: "Eventos" }, { id: "velocidade", nome: "Velocidade" }] },
  { id: "carcara", grupo: "ti", nome: "CARCARA (celulares e dispositivos móveis)", pronto: false },
  { id: "configuracoes", grupo: "admin", nome: "Configurações (só master)", pronto: true, gestor: true }
];
const MOD_PRONTOS = MODULOS.filter((m) => m.pronto).map((m) => m.id);
// Antes da P0, ordens, termos, almoxarifado e serviços usavam a permissão do inventário. Lista antiga com "inventario"
// e sem nenhum deles = libera os quatro (mesma regra no Firestore e no robô).
const TI_EXTRA = ["ordens", "termos", "almoxarifado", "servicos"];
function expandirLegado(lista) {
  const l = Array.from(lista || []);
  if (l.includes("inventario") && !l.some((m) => TI_EXTRA.includes(m))) return l.concat(TI_EXTRA);
  return l;
}
/** Módulos contratados por uma empresa. Sem a lista gravada (empresas de antes da P0): todos os módulos prontos. */
function contratadosDe(emp) {
  return emp && Array.isArray(emp.modulos) ? emp.modulos : MOD_PRONTOS;
}
const nomeModulo = (id) => (MODULOS.find((x) => x.id === id) || { nome: id }).nome;
const SUBTITULOS = {
  painel: "Disponibilidade e uso dos sistemas", sistemas: "Os sistemas liberados para você",
  chamados: "Abra, acompanhe e atenda chamados", comunicados: "Avisos da empresa para as equipes",
  checklist: "Inspeções, notas e planos de ação", processos: "Atalhos para os módulos de gestão de processos", tarefas: "O que cada um tem para fazer, com prazo e responsável",
  projetos: "Fases, tarefas, marcos e prazos planejados x projetados",
  implantacao: "Abertura de unidades por fases, com checkpoints e prazos",
  analytics: "Ficha das unidades e indicadores de cada uma", pesquisas: "NPS, clima da equipe e enquetes", colaboradores: "Cadastro central das pessoas, com contato e jornada de trabalho", inventario: "Ativos de TI, etiquetas QR e depreciação",
  ordens: "Manutenção dos ativos, do chamado à solução", termos: "Quem está com cada equipamento, com termo assinado",
  almoxarifado: "Estoque de insumos de TI, entradas e saídas", servicos: "Domínios, e-mails, certificados, linhas e manutenções, com senhas cifradas",
  lynx: "Disponibilidade dos equipamentos e links das lojas, testados pelas sondas",
  suporte: "Chamados para a equipe Axia: correções, melhorias e dúvidas", avisos: "Novidades e manutenções dos sistemas da Axia", octopus: "Orçamentos, contratos, financeiro e cadastros da Axia", site: "Recados, jornal, textos e contato do site da Axia",
  configuracoes: "Acessos, unidades, perfis e chamados",
  conta: "Seus dados, senha e alertas"
};
// Chave pública de notificações (Firebase Cloud Messaging > Certificados push da Web). Pode ficar no site.
const VAPID = "BJmmMbcjvjtDh0E9jg8UPRvEP7CGQeuEYkF41SU9wdNmnsBqWkix9S20vlEG7rNaAyiRd_iTDyYwLL1vJ_qOd9M";
const MODULOS_PADRAO = ["painel", "sistemas", "chamados", "comunicados", "checklist"]; // usuário sem perfil de acesso
const TIPOS_UNIDADE = { matriz: "Matriz", loja: "Loja / filial" };
const SITUACOES = { ativa: "Ativa", implantacao: "Em implantação", desligada: "Desligada" };
const TIPOS_PERFIL = { matriz: "Equipe da matriz", unidade: "Equipe das unidades" };
const FUSO = "America/Sao_Paulo";
const DEFAULT_ICON = "M4 5h16v14H4zM4 9h16";

// Catálogo inicial (levantado no Google Drive e nas implantações em 04/12/2026)
const CATALOGO = [
  { id: "sigati", ordem: 1, nome: "SigaTI", descricao: "Chamados, inventário e melhorias", cor: "#2BC4C4", plataforma: "Apps Script", icone: "M4 5h16v10H8l-4 4z", url: "https://script.google.com/macros/s/AKfycbxX4g_HiCtALOzd8pVoN6ZSkdbGegEmfuRfYeWSV6Y27qqZaD5q368DyjgkUc-szZJW4g/exec" },
  { id: "octopus", ordem: 2, nome: "Octopus", descricao: "Painel de marketplaces (Mercado Livre e Shopee)", cor: "#5FD0D0", plataforma: "Apps Script", icone: "M4 20V10M10 20V4M16 20v-7M22 20H2", url: "https://script.google.com/macros/s/AKfycbwz7Ny74qM3RtHG-SSxJ25DWVXa-GRNsTxaOicmACHVfY5Yfup14niXlIgr0Fp6fF8XYA/exec" },
  { id: "monitor-sefaz", ordem: 3, nome: "Monitor SEFAZ", descricao: "Serviços da SEFAZ e certificados A1", cor: "#E5C76B", plataforma: "Apps Script", icone: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z", url: "https://script.google.com/macros/s/AKfycbzmQySTS9UowJguoY6QfNIN63Hg7pSgsNOqcxkN09cDzcrFH8TNeQn1Cvy11MKpLBH2/exec" },
  { id: "nchaves", ordem: 4, nome: "NChaves", descricao: "Clientes, processos e documentos", cor: "#7FD1C9", plataforma: "Apps Script", icone: "M4 4h12l4 4v12H4zM8 12h8M8 16h6", url: "https://script.google.com/macros/s/AKfycbxDOHyT2j_vfmlkDrc7denX0DkxFPAIyOJJnvjXkqtI-qea2PfnaNEnk-TK1WX0uXuXdA/exec" },
  { id: "koa", ordem: 5, nome: "KOA Validade", descricao: "Controle de validade", cor: "#9FE3D8", plataforma: "Apps Script", icone: "M7 2h10v20H7zM11 18h2", url: "https://script.google.com/macros/s/AKfycbyb4q6M0MBgpabMvALUJeomrTe62-LFy9ALS_fXC-fQmPx_dRZXiMHQetp-aImwfqVT/exec" },
  { id: "harpia", ordem: 6, nome: "HARPIA", descricao: "Precificação e inteligência de mercado", cor: "#D4AF37", plataforma: "Apps Script", icone: "M3 3v18h18M7 15l4-4 3 3 6-6", url: "https://script.google.com/macros/s/AKfycbxsFJ8VousWk8_k4x-d0HOKwajNen1LPba42D3YecZwLoTiU-VtwQbOIfTdtTorvYacNw/exec" },
  { id: "rh-valpemec", ordem: 7, nome: "STRIX", descricao: "Gestão de RH", cor: "#F0A868", plataforma: "Apps Script", icone: "M16 11a4 4 0 10-8 0M4 21a8 8 0 0116 0", url: "https://script.google.com/macros/s/AKfycbxKjAnquxI_MnYFSatBhc5armSANd_FyIYXkPvbXMr1MgjLHuqRLdOldnYESuROASIn/exec" },
  { id: "catalogo-mecar", ordem: 8, nome: "Catálogo de carburadores", descricao: "Catálogo de produtos", cor: "#C9D6E2", plataforma: "Apps Script", icone: "M4 6h16M4 12h16M4 18h10", url: "https://script.google.com/macros/s/AKfycbwt_VABTwvwXX4qLnb7Ccte3onC43dt9BQZzZ_Gv6r2j2dM6yZ35TZ2IFKOaUEFVgfsfQ/exec" },
  { id: "drive-analyzer", ordem: 9, nome: "Drive Enterprise Analyzer", descricao: "Análise do Google Drive", cor: "#A9BCCD", plataforma: "Apps Script", icone: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4", url: "https://script.google.com/macros/s/AKfycbyErhCbi5fIwwth3H_uIbq16HEaiKHlCyVqDYrTBFrJWLTmDJhGhCygGgCdfplD8t3P/exec" },
  { id: "tantto-qr", ordem: 10, nome: "Tantto QR", descricao: "Etiquetas QR multilíngue", cor: "#F3B27A", plataforma: "cPanel", icone: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z", url: "https://qr.tanttoautomotive.com/" },
  { id: "cururu", ordem: 11, nome: "CURURU", descricao: "Gestão de aquários e terrários", cor: "#005824", plataforma: "Web", telemetria: false, icone: "M12 3s6 7 6 11a6 6 0 01-12 0c0-4 6-11 6-11z", url: "https://www.axiasuporte.com.br/cururu/" },
  // Futuros sistemas: sem endereço (url) o quadro aparece como "Em breve" e fica fora das contas do painel.
  { id: "guara", ordem: 12, nome: "GUARÁ", descricao: "Futuro sistema", cor: "#F0A868", plataforma: "", telemetria: false, icone: "M4 5h16v14H4zM4 9h16", url: "" },
  { id: "ururau", ordem: 13, nome: "URURAU", descricao: "Futuro sistema", cor: "#2BC4C4", plataforma: "", telemetria: false, icone: "M4 5h16v14H4zM4 9h16", url: "" }
];

/* ============================================================
 * Utilitários
 * ============================================================ */
function show(view) { VIEWS.forEach((v) => { $(v).hidden = v !== view; }); }
function waLink(msg) { return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(msg); }
function setMsg(elm, text, isError) { elm.textContent = text || ""; elm.classList.toggle("err", !!isError); }
function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  } catch (e) { return null; }
  return null;
}
function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k === "text") n.textContent = v; else if (k === "style") n.setAttribute("style", v); else n.setAttribute(k, v === true ? "" : v);
  });
  (kids || []).forEach((c) => c && n.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
  return n;
}
// Logos dos sistemas (07/12): quem tem logo mostra a imagem; os demais seguem com o ícone e a cor do catálogo.
const LOGOS = { apis: "apis", "monitor-sefaz": "monitor-sefaz", octopus: "octopus", sigati: "sigati", "rh-valpemec": "strix", harpia: "harpia", cururu: "cururu",
  koa: "koa", nchaves: "nchaves", "catalogo-mecar": "catalogo-carburadores", "tantto-qr": "tantto-qr", "drive-analyzer": "drive-analyzer", guara: "guara", ururau: "ururau" };
function iconeSistema(s, tamanhoSvg) {
  const arq = LOGOS[s.id];
  if (arq) return el("span", { class: "app-icon app-logo" }, [el("img", { src: "/assets/logos/" + arq + ".png?v=2", alt: "", width: "44", height: "44", loading: "lazy" })]);
  return el("span", { class: "app-icon", style: "background:" + (s.cor || "#2BC4C4") }, [svgIcon(s.icone, tamanhoSvg)]);
}
function svgIcon(d, size) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const s = String(size || 22);
  svg.setAttribute("width", s); svg.setAttribute("height", s); svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "#0A1C2E"); svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path"); p.setAttribute("d", d || DEFAULT_ICON); svg.appendChild(p);
  return svg;
}
function slug(t) {
  return String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
function gerarSenha() {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
  const nums = "23456789";
  const todos = letras + nums + "@#$%";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  let s = letras[arr[0] % letras.length] + nums[arr[1] % nums.length];
  for (let i = 2; i < 12; i++) s += todos[arr[i] % todos.length];
  return s;
}
function dataCurta(v) {
  if (!v) return "—";
  const d = v.toDate ? v.toDate() : new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Sistemas Apps Script da conta axiasuporte.com.br abrem pelo endereço do domínio.
// Isso evita o erro "Não foi possível abrir o arquivo" quando o navegador tem várias contas Google abertas.
function urlAbrir(url) {
  return String(url || "").replace("https://script.google.com/macros/s/", "https://script.google.com/a/macros/axiasuporte.com.br/s/");
}

function friendlyError(err) {
  const code = (err && err.code) || "";
  if (code.includes("popup-closed")) return "A janela de login foi fechada antes de concluir.";
  if (code.includes("popup-blocked")) return "O navegador bloqueou a janela de login. Permita pop-ups para este site.";
  if (code.includes("invalid-email")) return "Esse e-mail não parece válido.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return "E-mail ou senha incorretos.";
  if (code.includes("user-disabled")) return "Este acesso está desativado. Fale com a Axia.";
  if (code.includes("unauthorized-domain")) return "Este endereço ainda não está autorizado no login. Avise a Axia.";
  if (code.includes("too-many-requests")) return "Muitas tentativas. Aguarde alguns minutos.";
  if (code.includes("requires-recent-login")) return "Por segurança, saia e entre de novo antes de trocar a senha.";
  if (code.includes("weak-password")) return "Senha fraca: use pelo menos 8 caracteres.";
  if (code.includes("operation-not-allowed")) return "O login por e-mail e senha ainda não está ativado. Avise a Axia.";
  return "Não foi possível concluir agora. Tente de novo ou fale com a Axia.";
}

/* ---------- WhatsApp, tema, ano ---------- */
$("btnTicket").addEventListener("click", () => {
  if (!location.hash.startsWith("#chamados")) location.hash = "chamados";
  chamados.abrirNovo().catch((err) => setMsg($("chMsg"), "Não foi possível abrir: " + (err.code || err.message), true));
});
document.querySelectorAll("[data-wa]").forEach((a) => { a.href = waLink(a.getAttribute("data-wa")); });
$("ano").textContent = new Date().getFullYear();
const root = document.documentElement;
$("themeBtn").addEventListener("click", () => {
  const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
  root.setAttribute("data-theme", next);
  store("axia-portal-theme", next);
});

/* ============================================================
 * Firebase
 * ============================================================ */
const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
let fbApp, fbAuth, fbStore;
try {
  [fbApp, fbAuth, fbStore] = await Promise.all([
    import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
  ]);
} catch (err) {
  show("view-login");
  $("btnGoogle").disabled = true; $("btnEntrar").disabled = true;
  setMsg($("loginMsg"), "Não foi possível carregar o login. Verifique a conexão e recarregue a página.", true);
  throw err;
}
const { initializeApp } = fbApp;
const {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut, signInWithEmailAndPassword,
  sendPasswordResetEmail, updatePassword, setPersistence, browserLocalPersistence
} = fbAuth;
const {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, onSnapshot, query, where,
  orderBy, limit, writeBatch, serverTimestamp, Timestamp, runTransaction, getCountFromServer, deleteField
} = fbStore;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "pt";
const db = getFirestore(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});

/* ---------- login ---------- */
$("formLogin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  const senha = $("senha").value;
  if (!email || !senha) { setMsg($("loginMsg"), "Preencha e-mail e senha.", true); return; }
  $("btnEntrar").disabled = true;
  setMsg($("loginMsg"), "Entrando...");
  try {
    await signInWithEmailAndPassword(auth, email, senha);
    setMsg($("loginMsg"), "");
  } catch (err) {
    setMsg($("loginMsg"), friendlyError(err), true);
  } finally {
    $("btnEntrar").disabled = false;
  }
});

$("btnGoogle").addEventListener("click", async () => {
  setMsg($("loginMsg"), "");
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  } catch (err) {
    setMsg($("loginMsg"), friendlyError(err), true);
  }
});

$("lnkEsqueci").addEventListener("click", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  if (!email) { setMsg($("loginMsg"), "Digite o seu e-mail acima e clique de novo em \"Esqueci minha senha\".", true); return; }
  try {
    await sendPasswordResetEmail(auth, email, { url: location.origin + RAIZ });
  } catch (err) { /* não revela se o e-mail existe */ }
  setMsg($("loginMsg"), "Se o e-mail tiver acesso, você vai receber um link para criar uma nova senha.");
});

document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", () => {
  signOut(auth).then(() => { history.replaceState(null, "", RAIZ); });
}));

/* ---------- avisos de chamados por e-mail (Minha conta) ---------- */
$("acctAvisos").addEventListener("change", async () => {
  const caixa = $("acctAvisos"), ligado = caixa.checked;
  caixa.disabled = true;
  try {
    await updateDoc(doc(db, "usuarios", estado.email), { avisosEmail: ligado });
    estado.perfil.avisosEmail = ligado;
    setMsg($("acctAvisosMsg"), ligado ? "Você vai receber os avisos de chamados por e-mail." : "Avisos por e-mail desligados.");
  } catch (err) {
    caixa.checked = !ligado;
    setMsg($("acctAvisosMsg"), "Não foi possível salvar: " + (err.code || err.message), true);
  } finally {
    caixa.disabled = false;
  }
});

/* ---------- aplicativo no celular (Etapa 4) ---------- */
const pwa = { prompt: null, instalando: false };
const ehIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// LYNX L4 (10/12): TV com Android (Android TV, Google TV, Fire TV) e TVs Samsung/LG não são celular.
// Antes o "Android" do navegador da TV fazia o APIS esconder o LYNX ("não está liberado").
const ehTV = /SmartTV|SMART-TV|Tizen|Web0S|webOS|NetCast|BRAVIA|HbbTV|GoogleTV|Android TV|AFT[A-Z]|CrKey|\bTV\b/i.test(navigator.userAgent);
const ehCelular = !ehTV && (ehIOS || /Android|Mobile/i.test(navigator.userAgent));
const appInstalado = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
if ("serviceWorker" in navigator) navigator.serviceWorker.register(RAIZ + "sw.js", { scope: RAIZ }).catch(() => {});
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); pwa.prompt = e; atualizarApp(); });
window.addEventListener("appinstalled", () => { pwa.prompt = null; pwa.instalando = true; atualizarApp(); });
function atualizarApp() {
  const inst = appInstalado();
  let fechado = false;
  try { fechado = localStorage.getItem("axia-app-banner") === "fechado"; } catch (e) {}
  $("btnInstalarApp").hidden = inst || !pwa.prompt;
  $("appPassosIos").hidden = inst || !ehIOS;
  $("appPassosAndroid").hidden = inst || ehIOS || !ehCelular;
  $("appStatus").textContent = pwa.instalando
    ? "Instalação enviada ao celular. Em alguns segundos o ícone Axia aparece na tela inicial ou na lista de apps."
    : inst
    ? "Você está usando o app instalado. Para atualizar, basta fechar e abrir de novo."
    : "A Área do cliente pode ficar na tela inicial do celular, como um aplicativo, e abre em tela cheia.";
  $("bnApp").hidden = inst || fechado || !ehCelular || !(pwa.prompt || ehIOS || pwa.instalando);
  $("bnAppInstalar").hidden = !pwa.prompt;
  $("bnAppFechar").textContent = pwa.instalando ? "Ok" : "Agora não";
  $("bnAppTxt").textContent = pwa.instalando
    ? "Instalando. Em uns 10 segundos o ícone Axia aparece na tela inicial ou na lista de apps. Não apareceu? Veja Minha conta."
    : pwa.prompt
    ? "Abra os chamados direto da tela inicial do celular."
    : "No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.";
}
async function instalarApp() {
  if (!pwa.prompt) return;
  const p = pwa.prompt;
  pwa.prompt = null;
  p.prompt();
  const r = await p.userChoice.catch(() => null);
  if (r && r.outcome === "accepted") pwa.instalando = true;
  atualizarApp();
}
$("btnInstalarApp").addEventListener("click", instalarApp);
$("bnAppInstalar").addEventListener("click", instalarApp);
$("bnAppFechar").addEventListener("click", () => {
  try { localStorage.setItem("axia-app-banner", "fechado"); } catch (e) {}
  atualizarApp();
});
atualizarApp();

/* ---------- alertas no celular (notificações) ---------- */
const alertasSuportados = () => "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
async function tokenDoAparelho(pedir) {
  if (!alertasSuportados()) throw new Error(ehIOS && !appInstalado() ? "No iPhone, instale o app (Compartilhar → Adicionar à Tela de Início) e ative os alertas por ele." : "Este navegador não recebe alertas.");
  let perm = Notification.permission;
  if (perm !== "granted" && pedir) perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Os alertas estão bloqueados para este site nas configurações do navegador." : "Permissão não concedida.");
  const reg = await navigator.serviceWorker.register(RAIZ + "sw.js", { scope: RAIZ });
  await navigator.serviceWorker.ready;
  const fm = await import(SDK + "firebase-messaging.js");
  if (!(await fm.isSupported())) throw new Error("Este navegador não recebe alertas.");
  return fm.getToken(fm.getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
}
async function guardarToken(token) {
  const atuais = Array.isArray(estado.perfil.pushTokens) ? estado.perfil.pushTokens : [];
  if (atuais.includes(token)) return;
  const novos = [token].concat(atuais).slice(0, 8);
  await updateDoc(doc(db, "usuarios", estado.email), { pushTokens: novos });
  estado.perfil.pushTokens = novos;
}
function atualizarAlertasUI() {
  const ok = alertasSuportados() && Notification.permission === "granted" && store("axia-push") === "1";
  $("acctPushStatus").textContent = ok ? "Alertas ativos neste aparelho." : "Receba um aviso no celular ou no computador quando chegar chamado para você ou para o seu departamento.";
  $("btnAlertas").textContent = ok ? "Testar alertas" : "Ativar alertas neste aparelho";
}
async function prepararAlertas() {
  atualizarAlertasUI();
  // Renova em silêncio o registro do aparelho que já tinha ativado.
  if (alertasSuportados() && Notification.permission === "granted" && store("axia-push") === "1") {
    tokenDoAparelho(false).then(guardarToken).catch(() => {});
  }
}
$("btnAlertas").addEventListener("click", async () => {
  const b = $("btnAlertas"), msg = $("acctPushMsg");
  b.disabled = true;
  try {
    const token = await tokenDoAparelho(true);
    await guardarToken(token);
    store("axia-push", "1");
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(MODO === "apis" ? "Alertas do APIS ativos" : "Alertas da Axia ativos", { body: "Você vai receber aqui os avisos de chamados.", icon: RAIZ + "icone-192.png", badge: RAIZ + "icone-192.png", tag: "axia-teste" });
    setMsg(msg, "Pronto. Os alertas chegam neste aparelho mesmo com o portal fechado.");
  } catch (err) {
    setMsg(msg, err.message || String(err), true);
  } finally {
    b.disabled = false;
    atualizarAlertasUI();
  }
});

/* ---------- cabeçalho: relógio, menu do usuário e menu lateral compacto ---------- */
const DIAS_SEMANA = ["DOMINGO", "SEGUNDA-FEIRA", "TERÇA-FEIRA", "QUARTA-FEIRA", "QUINTA-FEIRA", "SEXTA-FEIRA", "SÁBADO"];
const MESES = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];
function tique() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: FUSO, weekday: "short", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  const h = Number(p.hour);
  $("rlDia").textContent = DIAS_SEMANA[dia] || "";
  $("rlData").textContent = String(p.day).padStart(2, "0") + " DE " + MESES[Number(p.month) - 1] + " DE " + p.year;
  $("rlHora").textContent = p.hour + ":" + p.minute + ":" + p.second;
  $("rlSaud").textContent = h < 5 ? "BOA NOITE" : h < 12 ? "BOM DIA" : h < 18 ? "BOA TARDE" : "BOA NOITE";
}
tique();
setInterval(tique, 1000);
$("tuBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const m = $("tuMenu");
  m.hidden = !m.hidden;
  $("tuBtn").setAttribute("aria-expanded", String(!m.hidden));
});
document.addEventListener("click", (e) => { if (!$("tuMenu").hidden && !$("tuMenu").contains(e.target)) { $("tuMenu").hidden = true; $("tuBtn").setAttribute("aria-expanded", "false"); } });
$("tuMenu").addEventListener("click", (e) => { if (e.target.closest("a,button")) $("tuMenu").hidden = true; });
$("tuTema").addEventListener("click", () => $("themeBtn").click());
if (store("axia-side") === "compacta") document.body.classList.add("side-compacta");
$("btnSide").addEventListener("click", () => {
  const c = document.body.classList.toggle("side-compacta");
  store("axia-side", c ? "compacta" : null);
});

/* ---------- primeiro acesso: nova senha ---------- */
$("formNovaSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("ns1").value, b = $("ns2").value;
  if (a.length < 8) { setMsg($("novaSenhaMsg"), "A senha precisa ter pelo menos 8 caracteres.", true); return; }
  if (a !== b) { setMsg($("novaSenhaMsg"), "As duas senhas não são iguais.", true); return; }
  try {
    await updatePassword(auth.currentUser, a);
    await updateDoc(doc(db, "usuarios", estado.email), { trocarSenha: false });
    estado.perfil.trocarSenha = false;
    setMsg($("novaSenhaMsg"), "");
    entrarNoPortal();
  } catch (err) {
    setMsg($("novaSenhaMsg"), friendlyError(err), true);
  }
});

/* ============================================================
 * Navegação
 * ============================================================ */
// APIS no celular (ajustes de 07/12): qualquer acesso pelo celular fica só com Chamados, Checklist e Tarefas (e Minha conta).
// LYNX L4 (10/12): o LYNX também abre no celular (painel, eventos e alarme), para quem tem o módulo liberado.
const NO_CELULAR = ["chamados", "checklist", "tarefas", "lynx", "conta"];
const noCelular = () => ehCelular || window.matchMedia("(max-width: 760px)").matches; // aparelho de celular ou tela estreita
function podeVer(p) {
  if (MODO === "apis" && !PAGINAS_APIS.includes(p)) return false;
  if (MODO === "apis" && noCelular() && !TV && !NO_CELULAR.includes(p)) return false;
  if (MODO !== "apis" && !PAGINAS_PORTAL.includes(p)) return false;
  if (p === "suporte" || p === "avisos") return true; // todo usuário ativo fala com a Axia
  if (p === "site") return estado.admin;
  if (p === "octopus") return estado.admin && estado.email === DONO; // só o dono; a trava de verdade está nas regras do Firestore
  if (p === "conta") return true;
  if (p === "processos") return MOD_PROCESSOS.some((m) => podeVer(m.id)); // painel de atalhos: aparece se houver algum módulo de processos
  if (p === "configuracoes") return estado.gestor && (estado.admin || estado.modulos.has("configuracoes"));
  if (p === "lynx" && !lynxNesteAparelho()) return false;
  return estado.modulos.has(p);
}
/**
 * Ajustes S2 (14/12): o master escolhe, por usuário, se o LYNX abre no computador (PC, notebook, TV) e/ou no
 * celular e tablet (usuarios/{email}.lynxAcesso = { pc, movel }). Sem o campo, abre nos dois (como antes).
 * O aparelho é pelo navegador (ehCelular), não pela largura da janela. Administrador da Axia abre em todos.
 */
function lynxNesteAparelho() {
  const la = estado.perfil && estado.perfil.lynxAcesso;
  if (estado.admin || !la) return true;
  return ehCelular ? la.movel !== false : la.pc !== false;
}
/** Menu (aba) de um módulo liberado para esta pessoa? */
function menuVisivel(modulo, menu) {
  return !estado.menusOcultos.has(modulo + "." + menu);
}
/**
 * Esconde as abas que o perfil ocultou na página aberta. Se a aba ativa ficou escondida, abre a primeira visível.
 * Roda depois de o módulo montar a tela (as telas re-mostram as abas de gestão ao entrar).
 */
const SECAO_DE = { implantacao: "projetos" };
function aplicarMenus(p) {
  const sec = document.querySelector('.p-page[data-page="' + (SECAO_DE[p] || p) + '"]');
  if (sec) sec.querySelectorAll("[data-oculto]").forEach((b) => { b.hidden = false; delete b.dataset.oculto; });
  if (!sec || !estado.menusOcultos.size) return;
  const abas = [...sec.querySelectorAll(".cfg-tab[data-aba], .cfg-tab[data-visao]")];
  abas.forEach((b) => { if (!menuVisivel(p, b.dataset.aba || b.dataset.visao)) { b.hidden = true; b.dataset.oculto = "1"; } });
  const ativa = abas.find((b) => b.classList.contains("on"));
  if (ativa && ativa.hidden) {
    const prox = abas.find((b) => !b.hidden);
    if (prox) prox.click();
  }
}
function paginaAtual() {
  const h = (location.hash || "").replace("#", "").split("?")[0];
  // Link antigo do portal (e-mail, favorito) para algo que agora mora no APIS: leva para lá.
  if (MODO !== "apis" && DA_REDE.includes(h) && (estado.admin || (estado.perfil && (estado.perfil.sistemas || []).includes("apis")))) {
    location.replace("/apis/" + location.hash);
  }
  if (PAGES.includes(h) && podeVer(h)) return h;
  return PAGES.find((p) => p !== "configuracoes" && podeVer(p)) || "conta";
}
/** Parâmetros depois do "?" no endereço (ex.: #chamados?id=abc&e=valpemec, vindo do link do e-mail). */
function parametrosHash() {
  const q = (location.hash || "").split("?")[1] || "";
  return Object.fromEntries(new URLSearchParams(q));
}
/* ---------- Painel de PROCESSOS (ajustes de 07/12): um botão por módulo ---------- */
// Lê só o que já está na tela (contadores do menu), sem consultas novas ao banco.
const MOD_PROCESSOS = MODULOS.filter((m) => m.grupo === "processos");
const DICA_PROCESSO = {
  tarefas: "Suas tarefas, prazos e o que está atrasado", projetos: "Fases, marcos e prazos dos projetos",
  implantacao: "Abertura de unidades com checkpoints", analytics: "Ficha e indicadores de cada unidade",
  pesquisas: "NPS, clima da equipe e enquetes", colaboradores: "Contatos e jornada; avisos esperam a pausa acabar", disco: "Arquivos da empresa em pastas", universidade: "Cursos e trilhas para as equipes",
  social: "Mural e reconhecimento", expansao: "Funil de novas unidades", compras: "Pedidos e aprovações de compra",
  marketing: "Campanhas e materiais", lgpd: "Termos e consentimentos", links: "Atalhos úteis da empresa"
};
const CONTADOR_PROCESSO = { tarefas: "cntTarefas", pesquisas: "cntPesquisas" };
/** Contador do menu mudou com o painel aberto: redesenha os botões. */
function atualizarProcessos() {
  const sec = document.querySelector('.p-page[data-page="processos"]');
  if (sec && !sec.hidden) renderProcessos();
}
function renderProcessos() {
  const grade = $("prcGrade");
  grade.innerHTML = "";
  const contratados = new Set(expandirLegado(contratadosDe(estado.empresa)));
  const ICONE_BREVE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6M12 9v6"/></svg>';
  MOD_PROCESSOS.forEach((m) => {
    const libera = m.pronto && podeVer(m.id);
    // Módulos que ainda vão chegar aparecem só para a gestão, como "em breve".
    if (!libera && !(estado.gestor && !m.pronto && (estado.admin || contratados.has(m.id)))) return;
    const ico = el("span", { class: "prc-ico" });
    const svg = document.querySelector('.p-nav[data-nav="' + m.id + '"] svg, .p-nav[data-nav="' + m.id + '"] img');
    if (svg) ico.appendChild(svg.cloneNode(true)); else ico.innerHTML = ICONE_BREVE;
    const txt = el("span", { class: "prc-txt" }, [el("b", { text: TITULOS[m.id] || m.nome }), el("small", { text: DICA_PROCESSO[m.id] || "" })]);
    const card = el(libera ? "a" : "div", { class: "prc-card" + (libera ? "" : " breve"), href: libera ? "#" + m.id : null }, [ico, txt]);
    const c = CONTADOR_PROCESSO[m.id] && $(CONTADOR_PROCESSO[m.id]);
    if (libera && c && !c.hidden) {
      card.appendChild(el("span", { class: "prc-cnt" + (c.classList.contains("cnt-alerta") ? " alerta" : ""),
        title: m.id === "tarefas" ? "Tarefas suas em aberto" : "Pesquisas para responder", text: c.textContent }));
    }
    if (!libera) card.appendChild(el("span", { class: "prc-tag", text: "Em breve" }));
    grade.appendChild(card);
  });
}

function mostrarPagina() {
  const p = paginaAtual();
  // Implantação de unidades usa a mesma tela de projetos (Etapa P5).
  const secao = SECAO_DE[p] || p;
  document.querySelectorAll(".p-page").forEach((s) => { s.hidden = s.getAttribute("data-page") !== secao; });
  document.querySelectorAll(".p-nav").forEach((a) => a.classList.toggle("on", a.getAttribute("data-nav") === p));
  if (document.querySelector(".p-side-sep[data-ligado]")) prepararGruposMenu();
  $("pageTitle").textContent = TITULOS[p];
  if (p === "lynx") { const lg = document.createElement("img"); lg.src = "/assets/logos/lynx.png"; lg.alt = ""; lg.className = "p-title-logo"; $("pageTitle").prepend(lg); }
  $("pageSub").textContent = SUBTITULOS[p] || "";
  $("pageCrumb").textContent = ((estado.empresa && estado.empresa.nome) || "Portal") + " / " + TITULOS[p];
  document.title = TITULOS[p] + (MODO === "apis" ? " | APIS" : " | Axia");
  if (p === "configuracoes") carregarConfiguracoes();
  if (p === "processos") renderProcessos();
  if (p === "painel") { atualizarMetricasSePreciso(); if (MODO !== "apis") visitas.entrar(); }
  if (p === "sistemas" && MODO !== "apis") terceiros.entrar().catch((err) => setMsg($("acMsg"), "Não foi possível abrir os acessos de terceiros: " + (err.code || err.message), true));
  if (p === "checklist") checklist.entrar(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("ckMsg"), "Não foi possível abrir o checklist: " + (err.code || err.message), true));
  if (p === "suporte") suporte.entrar(parametrosHash()).catch((err) => setMsg($("spMsg"), "Não foi possível abrir o suporte: " + (err.code || err.message), true));
  if (p === "avisos") avisos.entrar().catch((err) => setMsg($("avMsg"), "Não foi possível abrir os avisos: " + (err.code || err.message), true));
  if (p === "octopus") octopus.entrar().catch((err) => setMsg($("ocMsg"), "Não foi possível abrir o Octopus: " + (err.code || err.message), true));
  if (p === "site") gestaoSite.entrar().catch((err) => setMsg($("sgMsg"), "Não foi possível abrir a gestão do site: " + (err.code || err.message), true));
  if (p === "comunicados") comunicados.entrar(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("coMsg"), "Não foi possível abrir os comunicados: " + (err.code || err.message), true));
  if (p === "termos") termos.entrar(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("tmMsg"), "Não foi possível abrir os termos: " + (err.code || err.message), true));
  if (p === "servicos") servicos.entrar().then(() => aplicarMenus(p)).catch((err) => setMsg($("svMsg"), "Não foi possível abrir os serviços: " + (err.code || err.message), true));
  if (p === "almoxarifado") almox.entrar().then(() => aplicarMenus(p)).catch((err) => setMsg($("axMsg"), "Não foi possível abrir o almoxarifado: " + (err.code || err.message), true));
  if (p === "ordens") ordens.entrar(parametrosHash()).catch((err) => setMsg($("osMsg"), "Não foi possível abrir as ordens de serviço: " + (err.code || err.message), true));
  if (p === "inventario") inventario.entrar(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("ivMsg"), "Não foi possível abrir o inventário: " + (err.code || err.message), true));
  if (p === "tarefas") projetos.entrarTarefas(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("taMsg"), "Não foi possível abrir as tarefas: " + (err.code || err.message), true));
  if (p === "pesquisas") pesquisas.entrar().then(() => aplicarMenus(p)).catch((err) => setMsg($("peMsg"), "Não foi possível abrir as pesquisas: " + (err.code || err.message), true));
  if (p === "analytics") analytics.entrar().then(() => aplicarMenus(p)).catch((err) => setMsg($("anMsg"), "Não foi possível abrir: " + (err.code || err.message), true));
  if (p === "implantacao") projetos.entrarProjetos(parametrosHash(), "implantacao").then(() => aplicarMenus(p)).catch((err) => setMsg($("prMsg"), "Não foi possível abrir as implantações: " + (err.code || err.message), true));
  if (p === "projetos") projetos.entrarProjetos(parametrosHash(), "projeto").then(() => aplicarMenus(p)).catch((err) => setMsg($("prMsg"), "Não foi possível abrir os projetos: " + (err.code || err.message), true));
  if (p === "lynx") lynx.entrar({ tv: TV }).then(() => aplicarMenus(p)).catch((err) => setMsg($("lxMsg"), "Não foi possível abrir o LYNX: " + (err.code || err.message), true));
  if (p === "colaboradores") colaboradores.entrar().catch((err) => setMsg($("cbMsg"), "Não foi possível abrir os colaboradores: " + (err.code || err.message), true));
  if (p === "chamados") chamados.entrar(parametrosHash()).then(() => aplicarMenus(p)).catch((err) => setMsg($("chMsg"), "Não foi possível abrir os chamados: " + (err.code || err.message), true));
}
window.addEventListener("hashchange", () => { if (!$("view-app").hidden) mostrarPagina(); });

/* ============================================================
 * Estado da sessão
 * ============================================================ */
const estado = {
  user: null, email: "", perfil: null, empresa: null, admin: false, master: false, gestor: false,
  modulos: new Set(MODULOS_PADRAO), menusOcultos: new Set(), perfilAcesso: null, unidades: [], sistemas: [], status: {}, metricas: {}
};
let unsubs = [];

/* ---------- módulo de chamados (Etapa 2) ---------- */
const chamados = criarChamados({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  podeAbrirOs: () => podeVer("ordens"),
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy, serverTimestamp, Timestamp, runTransaction, writeBatch }
});
const comunicados = criarComunicados({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, Timestamp, getCountFromServer },
  aoMudarNaoLidos: (n) => { const b = $("cntComunicados"); b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); }
});
const checklist = criarChecklist({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp }
});
const inventario = criarInventario({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch }
});
const termos = criarTermos({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, collection, onSnapshot, query, where, serverTimestamp, writeBatch, runTransaction }
});
const projetos = criarProjetos({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, limit, serverTimestamp, writeBatch },
  podeProjetos: () => podeVer("projetos") || podeVer("implantacao"),
  aoMudarMinhas: (n, atrasadas) => { const b = $("cntTarefas"); b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); b.classList.toggle("cnt-alerta", !!atrasadas); atualizarProcessos(); }
});
const pesquisas = criarPesquisas({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a),
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, serverTimestamp, writeBatch },
  aoMudarPendentes: (n) => { const b = $("cntPesquisas"); b.hidden = !n; b.textContent = String(n); atualizarProcessos(); }
});
const analytics = criarAnalytics({
  db, estado, el, $, setMsg, baixarCsv: (...a) => baixarCsv(...a), Timestamp,
  fs: { getDocs, collection, query, where }
});
const lynx = criarLynx({
  db, estado, el, $, setMsg, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDocs, setDoc, updateDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch }
});
const terceiros = criarTerceiros({
  db, estado, el, $, setMsg,
  fs: { doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, onSnapshot, serverTimestamp }
});
const colaboradores = criarColaboradores({
  db, estado, el, $, setMsg, baixarCsv: (...a) => baixarCsv(...a),
  fs: { doc, getDocs, setDoc, collection, onSnapshot, query, where, serverTimestamp }
});
const almox = criarAlmox({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a),
  fs: { doc, getDocs, setDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch, runTransaction }
});
const suporte = criarSuporte({
  db, estado, el, $, setMsg, dataCurta, roboUrl: ROBO_URL,
  fs: { doc, getDocs, setDoc, updateDoc, addDoc, collection, onSnapshot, query, where, orderBy, serverTimestamp, runTransaction }
});
const avisos = criarAvisos({
  db, estado, el, $, setMsg, dataCurta, roboUrl: ROBO_URL,
  fs: { doc, getDocs, setDoc, deleteDoc, collection, onSnapshot, query, where, serverTimestamp }
});
const gestaoSite = criarGestaoSite({
  db, estado, el, $, setMsg, dataCurta, roboUrl: ROBO_URL,
  fs: { doc, getDoc, getDocs, setDoc, collection, query, orderBy, limit, serverTimestamp }
});
const octopus = criarOctopus({
  db, estado, el, $, setMsg, baixarCsv: (...a) => baixarCsv(...a),
  fs: { doc, getDocs, setDoc, updateDoc, deleteDoc, collection, onSnapshot, query, where, serverTimestamp, runTransaction, writeBatch }
});
const visitas = criarVisitas({ estado, el, $, setMsg, roboUrl: ROBO_URL });
const servicos = criarServicos({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a), roboUrl: ROBO_URL,
  fs: { doc, getDocs, setDoc, deleteDoc, collection, onSnapshot, serverTimestamp, writeBatch }
});
const ordens = criarOrdens({
  db, estado, el, $, setMsg, dataCurta, baixarCsv: (...a) => baixarCsv(...a),
  fs: { doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, writeBatch, runTransaction }
});
let timerMetricas = null;

function limparSessao() {
  chamados.sair();
  comunicados.sair();
  suporte.sair();
  avisos.sair();
  gestaoSite.sair();
  octopus.sair();
  visitas.sair();
  checklist.sair();
  inventario.sair();
  ordens.sair();
  termos.sair();
  colaboradores.sair();
  terceiros.sair();
  lynx.sair();
  almox.sair();
  projetos.sair();
  pesquisas.sair();
  servicos.sair();
  unsubs.forEach((u) => { try { u(); } catch (e) {} });
  unsubs = [];
  if (timerMetricas) clearInterval(timerMetricas);
  timerMetricas = null;
  estado.sistemas = []; estado.status = {}; estado.metricas = {};
}

onAuthStateChanged(auth, async (user) => {
  limparSessao();
  if (!user) { estado.user = null; show("view-login"); return; }
  show("view-loading");
  const email = (user.email || "").toLowerCase();
  estado.user = user; estado.email = email;
  try {
    const uSnap = await getDoc(doc(db, "usuarios", email));
    const u = uSnap.exists() ? uSnap.data() : null;
    if (!u || !u.empresaId) {
      $("noAccessTitle").textContent = "Seu e-mail ainda não está cadastrado";
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    if (u.ativo === false) {
      $("noAccessTitle").textContent = "Este acesso está desativado";
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    if (MODO === "apis" && u.papel !== "admin" && !(u.sistemas || []).includes("apis")) {
      $("noAccessTitle").textContent = "O APIS não está liberado para você";
      $("noAccessText").innerHTML = 'Este acesso (<strong id="noAccessEmail"></strong>) ainda não tem o APIS liberado. Peça ao administrador da sua empresa ou fale com a Axia.';
      $("noAccessEmail").textContent = email;
      show("view-noaccess");
      return;
    }
    estado.perfil = u;
    estado.admin = u.papel === "admin";
    estado.master = u.papel === "master";
    estado.gestor = estado.admin || estado.master;
    const eSnap = await getDoc(doc(db, "empresas", u.empresaId)).catch(() => null);
    estado.empresa = eSnap && eSnap.exists() ? Object.assign({ id: u.empresaId }, eSnap.data()) : { id: u.empresaId, nome: u.empresaId };
    await carregarPermissoes(u);
    updateDoc(doc(db, "usuarios", email), { ultimoAcesso: serverTimestamp() }).catch(() => {});

    if (u.trocarSenha && (user.providerData || []).some((p) => p.providerId === "password")) {
      show("view-novasenha");
      return;
    }
    entrarNoPortal();
  } catch (err) {
    $("noAccessEmail").textContent = email;
    show("view-noaccess");
  }
});

/**
 * Módulos liberados:
 *  - administrador Axia: tudo;
 *  - lista "modulos" gravada no usuário (liberação individual): vale para master e usuário, por cima do perfil;
 *  - sem lista: master vê tudo; usuário vê os do perfil de acesso (ou o padrão).
 */
async function carregarPermissoes(u) {
  estado.perfilAcesso = null;
  estado.unidades = [];
  if (u.perfilId) {
    const pSnap = await getDoc(doc(db, "empresas", u.empresaId, "perfis", u.perfilId)).catch(() => null);
    if (pSnap && pSnap.exists()) estado.perfilAcesso = Object.assign({ id: pSnap.id }, pSnap.data());
  }
  let base;
  if (estado.admin) base = MODULOS.map((m) => m.id);
  else if (Array.isArray(u.modulos) && u.modulos.length) base = u.modulos;
  else if (estado.gestor) base = MODULOS.map((m) => m.id);
  else if (estado.perfilAcesso) base = estado.perfilAcesso.modulos || [];
  else base = MODULOS_PADRAO;
  // O que a empresa não contratou não aparece para ninguém dela (o administrador Axia vê tudo).
  const contratados = estado.admin ? MODULOS.map((m) => m.id) : contratadosDe(estado.empresa);
  estado.modulos = new Set(expandirLegado(base).filter((m) => contratados.includes(m)));
  // Restrição por unidade na Gestão de TI: sem Serviços de TI (contas, certificados e senhas são da empresa toda).
  estado.tiUnidades = unidadesTi(u, estado.gestor);
  if (estado.tiUnidades) estado.modulos.delete("servicos");
  // Menus ocultos vêm do perfil de acesso e valem para quem não é gestor (master e Axia veem todos os menus).
  estado.menusOcultos = new Set(!estado.gestor && estado.perfilAcesso ? estado.perfilAcesso.menusOcultos || [] : []);
  const ids = Array.isArray(u.unidades) ? u.unidades.slice(0, 30) : [];
  const lidas = await Promise.all(ids.map((id) => getDoc(doc(db, "empresas", u.empresaId, "unidades", id)).catch(() => null)));
  estado.unidades = lidas.filter((d) => d && d.exists()).map((d) => Object.assign({ id: d.id }, d.data()));
}

/** Modo TV: só o painel do LYNX, tela limpa, sem os outros módulos e sem a tela apagar. */
let travaTela = null;
function entrarModoTv() {
  if (!podeVer("lynx")) {
    $("noAccessTitle").textContent = lynxNesteAparelho() ? "O LYNX não está liberado para este acesso" : "O LYNX não está liberado neste tipo de aparelho";
    $("noAccessEmail").textContent = estado.email;
    show("view-noaccess");
    return;
  }
  if (location.hash !== "#lynx") history.replaceState(null, "", location.pathname + location.search + "#lynx");
  show("view-app");
  mostrarPagina();
  document.title = "LYNX · TV";
  const pedirTrava = () => { if ("wakeLock" in navigator && document.visibilityState === "visible") navigator.wakeLock.request("screen").then((t) => { travaTela = t; }).catch(() => {}); };
  pedirTrava();
  document.addEventListener("visibilitychange", pedirTrava);
  registrarAcesso("sistema", "apis");
}

/** Histórico de acessos: entrada no portal (uma vez por sessão do navegador) e sistemas abertos. */
function dispositivo() {
  const ua = navigator.userAgent || "";
  const so = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Outro";
  const nav = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  return nav + " · " + so;
}
function registrarAcesso(evento, sistemaId) {
  if (!estado.perfil || !estado.empresa) return;
  if (evento === "login") {
    const chave = "axia-acesso-" + estado.email;
    try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, "1"); } catch (e) {}
  }
  const dados = { email: estado.email, nome: estado.perfil.nome || estado.email, evento, quando: serverTimestamp(), dispositivo: dispositivo() };
  if (sistemaId) dados.sistemaId = sistemaId;
  addDoc(collection(db, "empresas", estado.empresa.id, "acessos"), dados).catch(() => {});
}

function entrarNoPortal() {
  // Login único do site (/portal/?entrar=1): quem só tem o APIS liberado vai direto para ele; os demais ficam no Portal, em Meus sistemas.
  if (MODO === "portal" && new URLSearchParams(location.search).has("entrar")) {
    const meus = estado.perfil.sistemas || [];
    if (!estado.gestor && !location.hash && meus.length === 1 && meus[0] === "apis") { location.replace("/apis/"); return; }
    history.replaceState(null, "", RAIZ + location.hash);
  }
  const u = estado.perfil, user = estado.user, email = estado.email, emp = estado.empresa;
  const nome = u.nome || user.displayName || email;
  $("userName").textContent = nome.split(" ")[0];
  $("companyName").textContent = (emp.nome || "sua empresa") + (estado.admin ? " · administrador" : "");
  $("acctName").textContent = nome;
  $("acctEmail").textContent = email;
  $("acctCompany").textContent = emp.nome || "—";
  $("acctPerfil").textContent = PAPEIS[u.papel] || "Usuário";
  $("acctPerfilAcesso").textContent = Array.isArray(u.modulos) && u.modulos.length && !estado.admin
    ? "Liberação individual: " + u.modulos.map(nomeModulo).join(", ")
    : estado.gestor ? "Todos os módulos" : (estado.perfilAcesso ? estado.perfilAcesso.nome : "Padrão");
  $("acctUnidades").textContent = estado.unidades.length ? estado.unidades.map((x) => x.nome).join(", ") : "—";
  $("acctAvisos").checked = u.avisosEmail !== false;
  setMsg($("acctAvisosMsg"), "");
  $("navConfig").hidden = !podeVer("configuracoes");
  $("sideLabel").textContent = MODO === "apis" ? "GESTÃO DE PROCESSOS" : estado.admin ? "PORTAL DE GESTÃO" : "PORTAL DO CLIENTE";
  // Cabeçalho: iniciais, nome e e-mail
  const partes = nome.trim().split(/\s+/);
  $("tuAvatar").textContent = ((partes[0] || "?")[0] + (partes.length > 1 ? partes[partes.length - 1][0] : (partes[0] || "?")[1] || "")).toUpperCase();
  $("tuNome").textContent = partes[0] || nome;
  $("tuEmail").textContent = email;
  document.querySelectorAll(".p-nav[data-nav]").forEach((a) => {
    const p = a.getAttribute("data-nav");
    if (p !== "configuracoes") a.hidden = !podeVer(p);
  });
  $("btnTicket").hidden = !podeVer("chamados");
  // Separadores do menu somem quando o grupo inteiro está escondido.
  document.querySelectorAll(".p-side-sep").forEach((sep) => {
    const grupo = (sep.getAttribute("data-grupo") || "").split(",");
    sep.hidden = !grupo.some((g) => { const a = document.querySelector('.p-nav[data-nav="' + g + '"]'); return a && !a.hidden; });
  });
  prepararGruposMenu();
  if (TV) { entrarModoTv(); return; }
  prepararAlertas();
  if (podeVer("octopus")) octopus.vigiar(); // aniversários no menu


  show("view-app");
  mostrarPagina();
  iniciarDados(); // também no APIS: a lista de sistemas é usada no cadastro de acessos
  if (MODO === "apis") {
    registrarAcesso("sistema", "apis");
    // O APIS entra no catálogo de sistemas (uma vez), para ser liberado por usuário em Configurações > Acessos.
    if (estado.admin) getDoc(doc(db, "sistemas", "apis")).then((s) => { if (!s.exists()) return setDoc(doc(db, "sistemas", "apis"), (({ id, ...d }) => d)(SISTEMA_APIS)); }).catch(() => {});
  }
  if (podeVer("comunicados")) comunicados.iniciar().catch(() => {});
  if (podeVer("tarefas") || podeVer("projetos")) projetos.iniciar().catch(() => {}); // número de tarefas no menu
  if (podeVer("pesquisas")) pesquisas.iniciar().catch(() => {}); // pendentes no menu e pesquisa obrigatória
  if (podeVer("avisos")) avisos.iniciar();
  if (podeVer("suporte")) suporte.entrar({}).catch(() => {}); // já conta o que espera resposta (número no menu)
  registrarAcesso("login");
}

/* ---------- menu lateral: grupos que abrem e fecham (ajustes de 07/12) ---------- */
function prepararGruposMenu() {
  let fechados = {};
  try { fechados = JSON.parse(localStorage.getItem("axia-menu-fechados") || "{}"); } catch (e) {}
  document.querySelectorAll(".p-side-sep").forEach((sep) => {
    const chave = sep.textContent.trim();
    const itens = (sep.getAttribute("data-grupo") || "").split(",").map((g) => document.querySelector('.p-nav[data-nav="' + g + '"]')).filter(Boolean);
    const aplicar = (fechado) => {
      sep.classList.toggle("fechado", fechado);
      sep.setAttribute("aria-expanded", fechado ? "false" : "true");
      // A página aberta nunca some do menu.
      itens.forEach((a) => a.classList.toggle("recolhido", fechado && !a.classList.contains("on")));
    };
    if (!sep.dataset.ligado) {
      sep.dataset.ligado = "1";
      sep.setAttribute("role", "button");
      sep.setAttribute("tabindex", "0");
      sep.setAttribute("title", "Mostrar ou ocultar " + chave);
      const alternar = () => {
        const f = !sep.classList.contains("fechado");
        fechados[chave] = f;
        try { localStorage.setItem("axia-menu-fechados", JSON.stringify(fechados)); } catch (e) {}
        aplicar(f);
      };
      sep.addEventListener("click", alternar);
      sep.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alternar(); } });
    }
    aplicar(!!fechados[chave]);
  });
}

/* ============================================================
 * Dados: catálogo, status e métricas
 * ============================================================ */
// Ordem do menu de sistemas (ajustes de 07/12): APIS, HARPIA, SEFAZ, STRIX e os demais sempre em ordem alfabética.
const ORDEM_FIXA = ["apis", "harpia", "monitor-sefaz", "rh-valpemec"];
// o antigo "RH Valpemec" passa a se chamar STRIX; o "Catálogo MECAR", Catálogo de carburadores (02/01/2027)
const NOMES_NOVOS = { "rh-valpemec": "STRIX", "catalogo-mecar": "Catálogo de carburadores" };
function ordenar(lista) {
  lista.forEach((s) => { if (NOMES_NOVOS[s.id] && s.nome !== NOMES_NOVOS[s.id]) { s.nomeAntigo = s.nome; s.nome = NOMES_NOVOS[s.id]; } });
  const pos = (s) => { const i = ORDEM_FIXA.indexOf(s.id); return i === -1 ? (s.url ? 99 : 200) : i; }; // futuros sistemas (sem endereço) no fim
  return lista.sort((a, b) => pos(a) - pos(b) || String(a.nome).localeCompare(String(b.nome), "pt-BR"));
}

async function iniciarDados() {
  if (estado.admin) {
    unsubs.push(onSnapshot(collection(db, "sistemas"), (snap) => {
      estado.sistemas = ordenar(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())).filter((s) => s.ativo !== false));
      // O administrador grava o nome novo no catálogo uma vez (STRIX).
      estado.sistemas.filter((s) => s.nomeAntigo).forEach((s) => { updateDoc(doc(db, "sistemas", s.id), { nome: s.nome }).catch(() => {}); delete s.nomeAntigo; });
      renderTudo();
    }, () => renderTudo()));
    // Sistema novo entra no catálogo uma vez, pela conta do administrador (o robô passa a verificar em até 30 min).
    CATALOGO.filter((s) => ["cururu", "guara", "ururau"].includes(s.id)).forEach((novo) => getDoc(doc(db, "sistemas", novo.id)).then((s) => { if (!s.exists()) return setDoc(doc(db, "sistemas", novo.id), (({ id, ...d }) => Object.assign(d, { ativo: true, monitorar: true, auth: false }))(novo)); }).catch(() => {}));
    // Economia de leituras (08/12): o status dos sistemas só é escutado no Portal (o APIS não mostra o painel).
    if (MODO !== "apis") unsubs.push(onSnapshot(collection(db, "status"), (snap) => {
      estado.status = {}; snap.docs.forEach((d) => { estado.status[d.id] = d.data(); });
      renderPainel();
    }, () => {}));
  } else {
    const ids = Array.isArray(estado.perfil.sistemas) ? estado.perfil.sistemas.slice(0, 30) : [];
    const lidos = await Promise.all(ids.map((id) => getDoc(doc(db, "sistemas", id)).then((s) => (s.exists() ? Object.assign({ id: s.id }, s.data()) : null)).catch(() => null)));
    estado.sistemas = ordenar(lidos.filter((s) => s && s.ativo !== false));
    renderTudo();
    if (MODO !== "apis") estado.sistemas.forEach((s) => {
      unsubs.push(onSnapshot(doc(db, "status", s.id), (d) => {
        if (d.exists()) estado.status[s.id] = d.data(); else delete estado.status[s.id];
        renderPainel();
      }, () => {}));
    });
  }
  // Métricas de uso (24 h): só com o Painel de monitoramento aberto e a aba visível, e no máximo a cada 5 min
  // (o robô atualiza a cada 5 min). Antes eram lidas a cada minuto em qualquer tela, inclusive no APIS.
  atualizarMetricasSePreciso();
  timerMetricas = setInterval(atualizarMetricasSePreciso, 60000);
}
let metricasEm = 0;
function atualizarMetricasSePreciso(forcar) {
  if (MODO === "apis" || document.hidden || paginaAtual() !== "painel") return;
  if (!forcar && Date.now() - metricasEm < 5 * 60000) return;
  metricasEm = Date.now();
  carregarMetricas().catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarMetricasSePreciso(); });

async function carregarMetricas() {
  const dias = [...new Set(ultimas24h().map((x) => x.dia))];
  const novo = {};
  if (estado.admin) {
    const snap = await getDocs(query(collection(db, "metricas"), where("dia", "in", dias)));
    snap.docs.forEach((d) => { novo[d.id] = d.data(); });
  } else {
    const ids = [];
    estado.sistemas.forEach((s) => dias.forEach((d) => ids.push(s.id + "_" + d)));
    const docs = await Promise.all(ids.map((id) => getDoc(doc(db, "metricas", id)).catch(() => null)));
    docs.forEach((d) => { if (d && d.exists()) novo[d.id] = d.data(); });
  }
  estado.metricas = novo;
  renderPainel();
}

function renderTudo() { renderPainel(); renderApps(); }

/* ---------- datas ---------- */
function diaHora(d) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: p.year + p.month + p.day, hora: String(p.hour === "24" ? "00" : p.hour).padStart(2, "0") };
}
function ultimas24h() {
  const out = [], agora = Date.now();
  for (let i = 23; i >= 0; i--) out.push(diaHora(new Date(agora - i * 3600000)));
  return out;
}
function relativo(iso) {
  if (!iso) return "nunca";
  const t = iso.toDate ? iso.toDate().getTime() : new Date(iso).getTime();
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return "há " + min + " min";
  return "há " + Math.round(min / 60) + " h";
}
function soma(obj) { return Object.values(obj || {}).reduce((a, b) => a + (Number(b) || 0), 0); }

/* ============================================================
 * Painel de monitoramento
 * ============================================================ */
function renderPainel() {
  const sistemas = estado.sistemas, status = estado.status, metricas = estado.metricas;
  const horas = ultimas24h();
  const hoje = diaHora(new Date()).dia;
  const grid = $("grid");
  grid.textContent = "";
  $("avisoSemSistemas").hidden = sistemas.length > 0;

  let noAr = 0, comStatus = 0, onlineTot = 0, acessosTot = 0, uptimeSoma = 0, uptimeN = 0;
  const usuariosHoje = new Set();

  sistemas.forEach((s) => {
    if (!s.url) { // futuro sistema: só o quadro, sem medições
      grid.appendChild(el("article", { class: "mon-card" }, [
        el("div", { class: "mon-head" }, [
          iconeSistema(s, 20),
          el("div", { class: "mon-name" }, [el("b", { text: s.nome }), el("span", { class: "muted", text: s.descricao || "" })]),
          el("span", { class: "badge b-sem-dados", text: "Em breve" })
        ]),
        el("span", { class: "muted small", text: "O monitoramento começa quando o sistema for publicado." })
      ]));
      return;
    }
    const st = status[s.id];
    const mHoje = metricas[s.id + "_" + hoje] || {};
    // Telemetria instalada: marcada no catálogo (telemetria: true/false), ou sistema Apps Script sem marcação
    // (padrão da Axia), ou uso registrado nas últimas 24 h. Sem uso hoje mostra 0, não "sem telemetria".
    const uso24h = Object.keys(metricas).some((k) => k.startsWith(s.id + "_") && (Object.keys(metricas[k].usuarios || {}).length > 0 || soma(metricas[k].acessos) > 0));
    const temTelemetria = s.telemetria === true || (s.telemetria !== false && s.plataforma === "Apps Script") || uso24h || (st && st.online > 0);

    let checks = 0, ups = 0;
    const barras = horas.map(({ dia, hora }) => {
      const m = metricas[s.id + "_" + dia] || {};
      const c = (m.checks || {})["h" + hora] || 0;
      const u = (m.ups || {})["h" + hora] || 0;
      checks += c; ups += u;
      return c ? u / c : null;
    });
    const uptime = checks ? ups / checks : null;
    if (uptime !== null) { uptimeSoma += uptime; uptimeN++; }

    const est = st ? st.estado : "sem-dados";
    if (st) { comStatus++; if (st.up) noAr++; }
    onlineTot += st ? (st.online || 0) : 0;
    acessosTot += soma(mHoje.acessos);
    Object.keys(mHoje.usuarios || {}).forEach((u) => usuariosHoje.add(u));

    const rotulo = { ok: "No ar", lento: "Lento", fora: "Fora do ar", "sem-dados": "Aguardando" }[est] || est;
    const icon = iconeSistema(s, 20);

    const bars = el("div", { class: "bars24", role: "img", "aria-label": "Disponibilidade por hora nas últimas 24 horas" });
    barras.forEach((v, i) => {
      const cls = v === null ? "nd" : v >= 0.999 ? "ok" : v >= 0.5 ? "warn" : "down";
      bars.appendChild(el("i", { class: cls, title: horas[i].hora + "h: " + (v === null ? "sem verificação" : Math.round(v * 100) + "%") }));
    });

    const stat = (label, valor, sub) => el("div", { class: "mstat" }, [el("span", { class: "mstat-l", text: label }), el("b", { text: valor }), sub ? el("span", { class: "mstat-s", text: sub }) : null]);

    const card = el("article", { class: "mon-card st-" + est }, [
      el("div", { class: "mon-head" }, [
        icon,
        el("div", { class: "mon-name" }, [el("b", { text: s.nome }), el("span", { class: "muted", text: s.plataforma ? s.plataforma + " · " + (s.descricao || "") : (s.descricao || "") })]),
        el("span", { class: "badge b-" + est, text: rotulo })
      ]),
      el("div", { class: "mon-stats" }, [
        stat("Resposta", st && st.ms ? (st.ms / 1000).toFixed(1) + " s" : "–", st ? relativo(st.verificadoEm) : ""),
        stat("Disp. 24 h", uptime === null ? "–" : (uptime * 100).toFixed(uptime >= 0.999 ? 0 : 1) + "%", checks ? checks + " verificações" : ""),
        stat("Online", temTelemetria ? String(st ? st.online || 0 : 0) : "–", temTelemetria ? "agora" : "sem telemetria"),
        stat("Hoje", temTelemetria ? String(Object.keys(mHoje.usuarios || {}).length) : "–", temTelemetria ? soma(mHoje.acessos) + " acessos" : "usuários")
      ]),
      bars,
      el("div", { class: "mon-foot" }, [
        el("span", { class: "muted small", text: st && st.detalhe ? st.detalhe : "Aguardando a primeira verificação" }),
        el("a", { href: urlAbrir(s.url), target: "_blank", rel: "noopener", class: "small", text: "Abrir ↗" })
      ])
    ]);
    if (st && st.usuariosOnline && st.usuariosOnline.length) {
      card.insertBefore(el("p", { class: "online-list small", text: "Online: " + st.usuariosOnline.join(", ") }), card.lastChild);
    }
    grid.appendChild(card);
  });

  const n = sistemas.filter((s) => s.url).length;
  $("kNoAr").textContent = comStatus ? noAr + "/" + n : "–";
  $("kNoArSub").textContent = comStatus ? (n - noAr ? (n - noAr) + " com problema ou sem dados" : "todos respondendo") : (n ? "aguardando o robô" : " ");
  $("kOnline").textContent = comStatus ? onlineTot : "–";
  $("kUsuarios").textContent = usuariosHoje.size || (comStatus ? 0 : "–");
  $("kAcessos").textContent = comStatus ? acessosTot : "–";
  $("kUptime").textContent = uptimeN ? ((uptimeSoma / uptimeN) * 100).toFixed(1) + "%" : "–";
  $("atualizado").textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/* ============================================================
 * Meus sistemas
 * ============================================================ */
async function openSystem(sys) {
  // Equipe Axia (contas do domínio, várias contas Google no navegador): sempre pelo link do domínio,
  // que evita o erro "Página não encontrada" do /u/1/. Clientes com login do portal: link normal,
  // porque o sistema é publicado para "Qualquer pessoa" e eles não têm conta no domínio da Axia.
  let url = sys.auth && !estado.admin ? String(sys.url || "") : urlAbrir(sys.url);
  if (sys.auth) {
    const token = await estado.user.getIdToken(true);
    url += (url.includes("?") ? "&" : "?") + "axia_token=" + encodeURIComponent(token);
  }
  registrarAcesso("sistema", sys.id);
  window.open(url, "_blank", "noopener");
}

function renderApps() {
  const wrap = $("apps");
  wrap.textContent = "";
  $("appsEmpty").hidden = estado.sistemas.length > 0;
  estado.sistemas.forEach((s) => {
    let host = "";
    try { host = new URL(s.url).host; } catch (e) { host = ""; }
    const btn = el("button", { type: "button", class: "app-open", text: "Acessar sistema ↗" });
    if (!s.url) { btn.disabled = true; btn.textContent = "Em breve"; btn.style.cssText = "opacity:.55;cursor:default"; }
    else btn.addEventListener("click", () => openSystem(s).catch(() => { btn.textContent = "Tente de novo ↗"; }));
    const head = el("div", { class: "app-head" }, [
      iconeSistema(s),
      el("span", { class: "app-name" }, [el("b", { text: s.nome || "Sistema" }), el("span", { class: "muted", text: s.descricao || "" })])
    ]);
    wrap.appendChild(el("div", { class: "app-card" }, [head, el("span", { class: "mono muted app-url", text: host }), btn]));
  });
}

/* ============================================================
 * Minha conta: trocar senha
 * ============================================================ */
$("formTrocaSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("ts1").value, b = $("ts2").value;
  if (a.length < 8) { setMsg($("trocaMsg"), "A senha precisa ter pelo menos 8 caracteres.", true); return; }
  if (a !== b) { setMsg($("trocaMsg"), "As duas senhas não são iguais.", true); return; }
  try {
    await updatePassword(auth.currentUser, a);
    $("ts1").value = ""; $("ts2").value = "";
    setMsg($("trocaMsg"), "Senha alterada.");
  } catch (err) {
    setMsg($("trocaMsg"), friendlyError(err), true);
  }
});

/* ============================================================
 * Configurações (administrador Axia e master do cliente)
 * ============================================================ */
const cfg = {
  usuarios: [], empresas: [], carregado: false, editando: null, senhaDe: null,
  aba: "acessos", empresaCtx: "", porEmpresa: {}, acessos: [], editUnidade: null, editPerfil: null
};

async function chamarRobo(dados) {
  if (!ROBO_URL) throw new Error("Endereço do robô não configurado.");
  const idToken = await estado.user.getIdToken(true);
  const r = await fetch(ROBO_URL, { method: "POST", body: JSON.stringify(Object.assign({ acao: "admin", idToken }, dados)) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.erro || "Falha no robô.");
  return j;
}

function csvCelula(v) {
  const t = String(v === undefined || v === null ? "" : v);
  return /[";\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
function baixarCsv(nome, linhas) {
  const blob = new Blob(["﻿" + linhas.map((l) => l.map(csvCelula).join(";")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = el("a", { href: URL.createObjectURL(blob), download: nome });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- carga ---------- */
async function carregarConfiguracoes() {
  if (!estado.gestor) return;
  try {
    if (estado.admin) {
      const [us, es] = await Promise.all([getDocs(collection(db, "usuarios")), getDocs(collection(db, "empresas"))]);
      cfg.usuarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data({ serverTimestamps: "estimate" })));
      cfg.empresas = es.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    } else {
      const us = await getDocs(query(collection(db, "usuarios"), where("empresaId", "==", estado.empresa.id)));
      cfg.usuarios = us.docs.map((d) => Object.assign({ email: d.id }, d.data({ serverTimestamps: "estimate" })));
      cfg.empresas = [estado.empresa];
    }
    if (!cfg.empresaCtx || !cfg.empresas.some((e) => e.id === cfg.empresaCtx)) {
      cfg.empresaCtx = estado.admin ? (cfg.empresas.find((e) => e.id !== estado.empresa.id) || cfg.empresas[0] || {}).id || "" : estado.empresa.id;
    }
    cfg.porEmpresa = {};
    await carregarEmpresaCtx(cfg.empresaCtx);
    cfg.carregado = true;
    renderConfiguracoes();
    if (cfg.aba === "historico") carregarHistorico();
  } catch (err) {
    setMsg($("cfgMsg"), "Não foi possível carregar os acessos: " + (err.code || err.message), true);
  }
}

/** Unidades e perfis de uma empresa (com cache por empresa). */
async function carregarEmpresaCtx(empresaId, forcar) {
  if (!empresaId) return { unidades: [], perfis: [] };
  if (cfg.porEmpresa[empresaId] && !forcar) return cfg.porEmpresa[empresaId];
  const [un, pe] = await Promise.all([
    getDocs(collection(db, "empresas", empresaId, "unidades")),
    getDocs(collection(db, "empresas", empresaId, "perfis"))
  ]);
  const ordemTipo = { matriz: 0, loja: 1 };
  const dados = {
    unidades: un.docs.map((d) => Object.assign({ id: d.id }, d.data()))
      .sort((a, b) => (ordemTipo[a.tipo] ?? 2) - (ordemTipo[b.tipo] ?? 2) || String(a.nome).localeCompare(String(b.nome))),
    perfis: pe.docs.map((d) => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(a.nome).localeCompare(String(b.nome)))
  };
  cfg.porEmpresa[empresaId] = dados;
  return dados;
}
function ctx() { return cfg.porEmpresa[cfg.empresaCtx] || { unidades: [], perfis: [] }; }

function nomeEmpresa(id) {
  const e = cfg.empresas.find((x) => x.id === id);
  return e ? e.nome : (id || "—");
}
function nomesUnidades(u) {
  const dados = cfg.porEmpresa[u.empresaId];
  const ids = u.unidades || [];
  if (!ids.length) return "—";
  if (!dados) return ids.length + (ids.length === 1 ? " unidade" : " unidades");
  return ids.map((id) => (dados.unidades.find((x) => x.id === id) || {}).nome).filter(Boolean).join(", ") || "—";
}
function nomePerfil(u) {
  if (u.papel === "admin" || u.papel === "master") return "Todos os módulos";
  if (!u.perfilId) return "Padrão";
  const dados = cfg.porEmpresa[u.empresaId];
  const p = dados && dados.perfis.find((x) => x.id === u.perfilId);
  return p ? p.nome : "—";
}

/* ---------- abas ---------- */
document.querySelectorAll(".cfg-tab").forEach((b) => b.addEventListener("click", () => {
  cfg.aba = b.getAttribute("data-cfg");
  renderConfiguracoes();
  if (cfg.aba === "historico") carregarHistorico();
}));

$("cEmpresa").addEventListener("change", async () => {
  cfg.empresaCtx = $("cEmpresa").value;
  await carregarEmpresaCtx(cfg.empresaCtx).catch(() => {});
  renderConfiguracoes();
  if (cfg.aba === "historico") carregarHistorico();
});

function renderConfiguracoes() {
  if (!cfg.carregado) return;
  // abas e contexto
  document.querySelectorAll(".cfg-tab").forEach((b) => {
    if (b.hasAttribute("data-admin")) b.hidden = !estado.admin;
    b.classList.toggle("on", b.getAttribute("data-cfg") === cfg.aba);
  });
  if (cfg.aba === "empresas" && !estado.admin) cfg.aba = "acessos";
  document.querySelectorAll("[data-cfg-panel]").forEach((pnl) => { pnl.hidden = pnl.getAttribute("data-cfg-panel") !== cfg.aba; });
  const usaCtx = estado.admin && ["unidades", "perfis", "historico", "chamados"].includes(cfg.aba);
  $("cfgCtx").hidden = !usaCtx;
  if (usaCtx) {
    const sel = $("cEmpresa");
    sel.textContent = "";
    cfg.empresas.forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
    sel.value = cfg.empresaCtx;
  }

  renderAcessos();
  renderUnidades();
  renderPerfis();
  if (cfg.aba === "chamados") chamados.renderConfig(cfg.empresaCtx, cfg.usuarios);
  if (estado.admin) renderEmpresasECatalogo();
}

/* ---------- aba Acessos ---------- */
function renderAcessos() {
  const fEmp = $("fEmpresa"), atual = fEmp.value;
  fEmp.hidden = !estado.admin;
  fEmp.textContent = "";
  fEmp.appendChild(el("option", { value: "", text: "Todas as empresas" }));
  cfg.empresas.forEach((e) => fEmp.appendChild(el("option", { value: e.id, text: e.nome })));
  fEmp.value = atual;

  const busca = $("fBusca").value.trim().toLowerCase();
  const tb = $("tbUsuarios");
  tb.textContent = "";
  const lista = cfg.usuarios
    .filter((u) => !fEmp.value || u.empresaId === fEmp.value)
    .filter((u) => !busca || (u.email + " " + (u.nome || "")).toLowerCase().includes(busca))
    .sort((a, b) => nomeEmpresa(a.empresaId).localeCompare(nomeEmpresa(b.empresaId)) || String(a.nome || a.email).localeCompare(String(b.nome || b.email)));
  if (!lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "8", class: "muted", text: "Nenhum acesso encontrado." })]));
  lista.forEach((u) => {
    const ativo = u.ativo !== false;
    const podeMexer = estado.admin || u.papel !== "admin";
    const acoes = [];
    if (podeMexer) {
      const bEditar = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
      const bSenha = el("button", { type: "button", class: "lnk-btn", text: "Senha" });
      const bAtivo = el("button", { type: "button", class: "lnk-btn" + (ativo ? " danger" : ""), text: ativo ? "Desativar" : "Ativar" });
      bEditar.addEventListener("click", () => abrirUsuario(u));
      bSenha.addEventListener("click", () => abrirSenha(u));
      bAtivo.addEventListener("click", () => alternarAtivo(u, bAtivo));
      acoes.push(bEditar, bSenha, bAtivo);
    }
    tb.appendChild(el("tr", { class: ativo ? "" : "off" }, [
      el("td", {}, [el("b", { text: u.nome || "—" }), el("span", { class: "muted small td-sub", text: u.email })]),
      el("td", { text: nomeEmpresa(u.empresaId) }),
      el("td", { text: PAPEIS[u.papel] || "Usuário" }),
      el("td", { text: nomePerfil(u) }),
      el("td", { class: "small", text: nomesUnidades(u) }),
      el("td", { class: "small", text: dataCurta(u.ultimoAcesso) }),
      el("td", {}, [el("span", { class: "badge " + (ativo ? "b-ok" : "b-fora"), text: ativo ? "Ativo" : "Desativado" })]),
      el("td", { class: "td-acoes" }, acoes)
    ]));
  });
}

$("fBusca").addEventListener("input", () => cfg.carregado && renderAcessos());
$("fEmpresa").addEventListener("change", async () => {
  if ($("fEmpresa").value) await carregarEmpresaCtx($("fEmpresa").value).catch(() => {});
  renderAcessos();
});

/* ---------- aba Unidades ---------- */
function renderUnidades() {
  const tb = $("tbUnidades");
  tb.textContent = "";
  const { unidades } = ctx();
  if (!unidades.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "7", class: "muted", text: "Nenhuma unidade cadastrada ainda. Comece pela matriz." })]));
  unidades.forEach((un) => {
    const qtd = cfg.usuarios.filter((u) => u.empresaId === cfg.empresaCtx && (u.unidades || []).includes(un.id)).length;
    const bEditar = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
    bEditar.addEventListener("click", () => abrirUnidade(un));
    const sit = un.situacao || "ativa";
    tb.appendChild(el("tr", { class: sit === "desligada" ? "off" : "" }, [
      el("td", {}, [el("b", { text: un.nome }), un.razaoSocial ? el("span", { class: "muted small td-sub", text: un.razaoSocial }) : null, un.email ? el("span", { class: "muted small td-sub", text: un.email }) : null]),
      el("td", { text: TIPOS_UNIDADE[un.tipo] || "—" }),
      el("td", { class: "small mono", text: un.cnpj || "—" }),
      el("td", { text: un.cidade ? un.cidade + (un.uf ? "/" + un.uf : "") : "—" }),
      el("td", {}, [el("span", { class: "badge " + (sit === "ativa" ? "b-ok" : sit === "implantacao" ? "b-impl" : "b-fora"), text: SITUACOES[sit] || sit })]),
      el("td", { text: String(qtd) }),
      el("td", { class: "td-acoes" }, [bEditar])
    ]));
  });
}

function formatarCnpj(v) {
  const d = String(v || "").replace(/\D/g, "").slice(0, 14);
  if (d.length !== 14) return String(v || "").trim();
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

function abrirUnidade(un) {
  if (!cfg.empresaCtx) { setMsg($("uniMsg"), "Escolha a empresa primeiro.", true); return; }
  cfg.editUnidade = un || null;
  $("dlgUnidadeTitulo").textContent = un ? "Editar unidade" : "Nova unidade · " + nomeEmpresa(cfg.empresaCtx);
  $("unNome").value = un ? un.nome || "" : "";
  $("unTipo").value = un ? un.tipo || "loja" : (ctx().unidades.some((x) => x.tipo === "matriz") ? "loja" : "matriz");
  $("unSituacao").value = un ? un.situacao || "ativa" : "ativa";
  $("unCnpj").value = un ? un.cnpj || "" : "";
  $("unRazao").value = un ? un.razaoSocial || "" : "";
  $("unTelefone").value = un ? un.telefone || "" : "";
  $("unCidade").value = un ? un.cidade || "" : "";
  $("unUf").value = un ? un.uf || "" : "";
  $("unEmail").value = un ? un.email || "" : "";
  // Etapa P6: cadastro completo
  $("unEndereco").value = un ? un.endereco || "" : "";
  $("unCep").value = un ? un.cep || "" : "";
  $("unResponsavel").value = un ? un.responsavel || "" : "";
  $("unHorario").value = un ? un.horario || "" : "";
  $("unInauguracao").value = un ? un.inauguracao || "" : "";
  $("unObs").value = un ? un.obs || "" : "";
  setMsg($("dlgUnidadeMsg"), "");
  $("dlgUnidade").showModal();
}
$("btnNovaUnidade").addEventListener("click", () => abrirUnidade(null));

$("formUnidade").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("dlgUnidadeMsg");
  const nome = $("unNome").value.trim();
  const uf = $("unUf").value.trim().toUpperCase();
  const email = $("unEmail").value.trim().toLowerCase();
  if (!nome) return setMsg(msg, "Informe o nome da unidade.", true);
  if (uf && !/^[A-Z]{2}$/.test(uf)) return setMsg(msg, "UF com 2 letras, ex.: SP.", true);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg(msg, "E-mail da unidade inválido.", true);
  const dados = {
    nome, tipo: $("unTipo").value, situacao: $("unSituacao").value, cnpj: formatarCnpj($("unCnpj").value),
    razaoSocial: $("unRazao").value.trim(),
    telefone: $("unTelefone").value.trim(), cidade: $("unCidade").value.trim(), uf, email,
    endereco: $("unEndereco").value.trim(), cep: $("unCep").value.trim(), responsavel: $("unResponsavel").value.trim(),
    horario: $("unHorario").value.trim(), inauguracao: $("unInauguracao").value || "", obs: $("unObs").value.trim(),
    atualizadoEm: serverTimestamp()
  };
  $("btnSalvarUnidade").disabled = true;
  setMsg(msg, "Salvando...");
  try {
    if (cfg.editUnidade) {
      await setDoc(doc(db, "empresas", cfg.empresaCtx, "unidades", cfg.editUnidade.id), dados, { merge: true });
    } else {
      dados.criadoEm = serverTimestamp();
      await addDoc(collection(db, "empresas", cfg.empresaCtx, "unidades"), dados);
    }
    $("dlgUnidade").close();
    setMsg($("uniMsg"), "Unidade " + nome + (cfg.editUnidade ? " atualizada." : " cadastrada."));
    await carregarEmpresaCtx(cfg.empresaCtx, true);
    renderConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
  } finally {
    $("btnSalvarUnidade").disabled = false;
  }
});

/* ---------- seletor de módulos por grupo (perfil, acesso individual, contratação) ---------- */
/**
 * Monta checkboxes de módulos agrupados em "box".
 *  ids: módulos que podem aparecer; marcados: já marcados; ocultos: "modulo.menu" ocultos (com comMenus);
 *  bloqueados: módulos que aparecem desmarcáveis só para leitura (ex.: "em breve").
 * Devolve { lerModulos(), lerOcultos() }.
 */
function montarSeletorModulos(box, { ids, marcados = [], ocultos = [], comMenus = false, emBreve = false }) {
  box.textContent = "";
  box.classList.add("mod-sel");
  const marc = new Set(marcados), ocul = new Set(ocultos);
  GRUPOS.forEach((g) => {
    const mods = MODULOS.filter((m) => m.grupo === g.id && ids.includes(m.id));
    if (!mods.length) return;
    const cbGrupo = el("input", { type: "checkbox", "aria-label": "Marcar todo o grupo " + g.nome });
    const cab = el("label", { class: "mod-grupo-cab" }, [cbGrupo, el("b", { text: g.nome })]);
    const lista = el("div", { class: "mod-grupo-lista" });
    const cbs = [];
    mods.forEach((m) => {
      const cb = el("input", { type: "checkbox", value: m.id, checked: marc.has(m.id) });
      cbs.push(cb);
      const linha = el("div", { class: "mod-item" }, [el("label", { class: "f-check" }, [cb, " " + m.nome + (m.pronto ? "" : " (em breve)")])]);
      if (comMenus && m.menus && m.menus.length) {
        const menus = el("div", { class: "mod-menus", "aria-label": "Menus de " + m.nome });
        m.menus.forEach((mn) => {
          const chave = m.id + "." + mn.id;
          const cbm = el("input", { type: "checkbox", "data-menu": chave, checked: !ocul.has(chave) });
          menus.appendChild(el("label", { class: "mod-menu", title: "Desmarcado = menu oculto para este perfil" }, [cbm, " " + mn.nome]));
        });
        menus.hidden = !cb.checked;
        cb.addEventListener("change", () => { menus.hidden = !cb.checked; });
        linha.appendChild(menus);
      }
      lista.appendChild(linha);
    });
    const sinc = () => {
      const n = cbs.filter((c) => c.checked).length;
      cbGrupo.checked = n === cbs.length;
      cbGrupo.indeterminate = n > 0 && n < cbs.length;
    };
    cbs.forEach((c) => c.addEventListener("change", sinc));
    cbGrupo.addEventListener("change", () => {
      cbs.forEach((c) => { if (c.checked !== cbGrupo.checked) { c.checked = cbGrupo.checked; c.dispatchEvent(new Event("change")); } });
      sinc();
    });
    sinc();
    box.appendChild(el("div", { class: "mod-grupo" }, [cab, lista]));
  });
  if (!box.childNodes.length) box.appendChild(el("p", { class: "muted small", text: "Nenhum módulo disponível." }));
  return {
    lerModulos: () => [...box.querySelectorAll("input[value]:checked")].map((i) => i.value),
    lerOcultos: () => [...box.querySelectorAll("input[data-menu]")]
      .filter((i) => !i.checked && box.querySelector('input[value="' + i.dataset.menu.split(".")[0] + '"]').checked)
      .map((i) => i.dataset.menu)
  };
}
/** Módulos que podem ser liberados dentro da empresa em edição: os contratados e já prontos. */
function modulosDaEmpresa(empresaId) {
  const emp = cfg.empresas.find((x) => x.id === empresaId) || (estado.empresa && estado.empresa.id === empresaId ? estado.empresa : null);
  const contratados = contratadosDe(emp);
  return MODULOS.filter((m) => m.pronto && contratados.includes(m.id)).map((m) => m.id);
}

/* ---------- aba Perfis de acesso ---------- */
function renderPerfis() {
  const tb = $("tbPerfis");
  tb.textContent = "";
  const { perfis } = ctx();
  if (!perfis.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "5", class: "muted", text: "Nenhum perfil criado. Usuários sem perfil veem o painel, os sistemas, os chamados, os comunicados e o checklist." })]));
  perfis.forEach((pe) => {
    const qtd = cfg.usuarios.filter((u) => u.empresaId === cfg.empresaCtx && u.perfilId === pe.id).length;
    const bEditar = el("button", { type: "button", class: "lnk-btn", text: "Editar" });
    const bExcluir = el("button", { type: "button", class: "lnk-btn danger", text: "Excluir", disabled: qtd > 0, title: qtd ? "Tire o perfil dos acessos antes de excluir." : "" });
    bEditar.addEventListener("click", () => abrirPerfil(pe));
    bExcluir.addEventListener("click", () => excluirPerfil(pe, bExcluir));
    const ocultos = (pe.menusOcultos || []).length;
    const contratadosCtx = modulosDaEmpresa(cfg.empresaCtx);
    const tags = el("div", { class: "tags" }, expandirLegado(pe.modulos || []).filter((m) => contratadosCtx.includes(m)).map((m) => el("span", { class: "tag", text: nomeModulo(m) }))
      .concat(ocultos ? [el("span", { class: "tag tag-muted", text: ocultos + (ocultos === 1 ? " menu oculto" : " menus ocultos") })] : []));
    tb.appendChild(el("tr", {}, [
      el("td", {}, [el("b", { text: pe.nome })]),
      el("td", { text: TIPOS_PERFIL[pe.tipo] || "—" }),
      el("td", {}, [tags]),
      el("td", { text: String(qtd) }),
      el("td", { class: "td-acoes" }, [bEditar, bExcluir])
    ]));
  });
}

function abrirPerfil(pe) {
  if (!cfg.empresaCtx) { setMsg($("perMsg"), "Escolha a empresa primeiro.", true); return; }
  cfg.editPerfil = pe || null;
  $("dlgPerfilTitulo").textContent = pe ? "Editar perfil de acesso" : "Novo perfil de acesso · " + nomeEmpresa(cfg.empresaCtx);
  $("peNome").value = pe ? pe.nome || "" : "";
  $("peTipo").value = pe ? pe.tipo || "matriz" : "matriz";
  // Perfil não libera Configurações (é só do master) nem módulo que a empresa não contratou.
  const ids = modulosDaEmpresa(cfg.empresaCtx).filter((m) => m !== "configuracoes");
  cfg.seletorPerfil = montarSeletorModulos($("peModulos"), {
    ids, comMenus: true,
    marcados: expandirLegado(pe ? pe.modulos || [] : MODULOS_PADRAO),
    ocultos: pe ? pe.menusOcultos || [] : []
  });
  setMsg($("dlgPerfilMsg"), "");
  $("dlgPerfil").showModal();
}
$("btnNovoPerfil").addEventListener("click", () => abrirPerfil(null));

$("formPerfil").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("dlgPerfilMsg");
  const nome = $("peNome").value.trim();
  const modulos = cfg.seletorPerfil.lerModulos();
  const menusOcultos = cfg.seletorPerfil.lerOcultos();
  if (!nome) return setMsg(msg, "Informe o nome do perfil.", true);
  if (!modulos.length) return setMsg(msg, "Marque pelo menos um módulo.", true);
  const dados = { nome, tipo: $("peTipo").value, modulos, menusOcultos, atualizadoEm: serverTimestamp() };
  $("btnSalvarPerfil").disabled = true;
  setMsg(msg, "Salvando...");
  try {
    if (cfg.editPerfil) {
      await setDoc(doc(db, "empresas", cfg.empresaCtx, "perfis", cfg.editPerfil.id), dados, { merge: true });
    } else {
      dados.criadoEm = serverTimestamp();
      await addDoc(collection(db, "empresas", cfg.empresaCtx, "perfis"), dados);
    }
    $("dlgPerfil").close();
    setMsg($("perMsg"), "Perfil " + nome + (cfg.editPerfil ? " atualizado." : " criado."));
    await carregarEmpresaCtx(cfg.empresaCtx, true);
    renderConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
  } finally {
    $("btnSalvarPerfil").disabled = false;
  }
});

async function excluirPerfil(pe, botao) {
  botao.disabled = true;
  try {
    await deleteDoc(doc(db, "empresas", cfg.empresaCtx, "perfis", pe.id));
    setMsg($("perMsg"), "Perfil " + pe.nome + " excluído.");
    await carregarEmpresaCtx(cfg.empresaCtx, true);
    renderConfiguracoes();
  } catch (err) {
    setMsg($("perMsg"), "Não foi possível excluir: " + (err.code || err.message), true);
    botao.disabled = false;
  }
}

/* ---------- aba Histórico de acessos ---------- */
const EVENTOS = { login: "Entrou no portal", sistema: "Abriu o sistema" };

async function carregarHistorico() {
  const msg = $("hisMsg");
  if (!cfg.empresaCtx) { setMsg(msg, "Escolha a empresa.", true); return; }
  setMsg(msg, "Carregando...");
  try {
    const conds = [orderBy("quando", "desc")];
    const de = $("hDe").value, ate = $("hAte").value;
    if (de) conds.push(where("quando", ">=", Timestamp.fromDate(new Date(de + "T00:00:00-03:00"))));
    if (ate) conds.push(where("quando", "<=", Timestamp.fromDate(new Date(ate + "T23:59:59-03:00"))));
    conds.push(limit(500));
    const snap = await getDocs(query(collection(db, "empresas", cfg.empresaCtx, "acessos"), ...conds));
    cfg.acessos = snap.docs.map((d) => d.data({ serverTimestamps: "estimate" }));
    setMsg(msg, cfg.acessos.length === 500 ? "Mostrando os 500 mais recentes. Use as datas para ver outros períodos." : "");
    renderHistorico();
  } catch (err) {
    setMsg(msg, "Não foi possível carregar o histórico: " + (err.code || err.message), true);
  }
}

function linhasHistorico() {
  const pessoa = $("hPessoa").value;
  return cfg.acessos.filter((a) => !pessoa || a.email === pessoa);
}
function descricaoEvento(a) {
  if (a.evento === "sistema") {
    const s = estado.sistemas.find((x) => x.id === a.sistemaId);
    return EVENTOS.sistema + " " + (s ? s.nome : a.sistemaId || "");
  }
  return EVENTOS[a.evento] || a.evento;
}

function renderHistorico() {
  const sel = $("hPessoa"), atual = sel.value;
  const pessoas = {};
  cfg.acessos.forEach((a) => { pessoas[a.email] = a.nome || a.email; });
  sel.textContent = "";
  sel.appendChild(el("option", { value: "", text: "Todas as pessoas" }));
  Object.keys(pessoas).sort((a, b) => pessoas[a].localeCompare(pessoas[b])).forEach((e) => sel.appendChild(el("option", { value: e, text: pessoas[e] })));
  sel.value = pessoas[atual] ? atual : "";

  const tb = $("tbAcessos");
  tb.textContent = "";
  const lista = linhasHistorico();
  if (!lista.length) tb.appendChild(el("tr", {}, [el("td", { colspan: "4", class: "muted", text: "Nenhum acesso no período." })]));
  lista.forEach((a) => {
    tb.appendChild(el("tr", {}, [
      el("td", { class: "small", text: dataCurta(a.quando) }),
      el("td", {}, [el("b", { text: a.nome || a.email }), el("span", { class: "muted small td-sub", text: a.email })]),
      el("td", { text: descricaoEvento(a) }),
      el("td", { class: "small muted", text: a.dispositivo || "—" })
    ]));
  });
}

$("hPessoa").addEventListener("change", renderHistorico);
$("hDe").addEventListener("change", carregarHistorico);
$("hAte").addEventListener("change", carregarHistorico);
$("btnExportarAcessos").addEventListener("click", () => {
  const linhas = [["Quando", "Nome", "E-mail", "O que fez", "Dispositivo"]].concat(
    linhasHistorico().map((a) => [dataCurta(a.quando), a.nome || "", a.email, descricaoEvento(a), a.dispositivo || ""])
  );
  baixarCsv("acessos-" + cfg.empresaCtx + ".csv", linhas);
});

/* ---------- diálogo de usuário ---------- */
document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

function preencherEmpresas(sel, valor) {
  sel.textContent = "";
  if (estado.admin) sel.appendChild(el("option", { value: "", text: "Escolha a empresa" }));
  cfg.empresas.forEach((e) => sel.appendChild(el("option", { value: e.id, text: e.nome })));
  sel.value = valor || (estado.admin ? "" : estado.empresa.id);
  sel.disabled = !estado.admin;
}

function preencherSistemas(marcados, papel) {
  const box = $("uSistemas");
  box.textContent = "";
  const todos = papel === "admin";
  // O master só libera sistemas que ele mesmo tem.
  const disponiveis = estado.admin ? estado.sistemas : estado.sistemas.filter((s) => (estado.perfil.sistemas || []).includes(s.id));
  disponiveis.forEach((s) => {
    const cb = el("input", { type: "checkbox", value: s.id, checked: todos || (marcados || []).includes(s.id), disabled: todos });
    box.appendChild(el("label", { class: "f-check" }, [cb, " " + s.nome]));
  });
  if (todos) box.appendChild(el("p", { class: "muted small f-span", text: "Administradores da Axia veem todos os sistemas." }));
  if (!disponiveis.length) box.appendChild(el("p", { class: "muted small f-span", text: "Nenhum sistema disponível para liberar." }));
}

async function preencherUnidadesEPerfis(empresaId, unidadesMarcadas, perfilId, papel) {
  const boxU = $("uUnidades"), selP = $("uPerfil");
  boxU.textContent = ""; selP.textContent = "";
  if (!empresaId) {
    boxU.appendChild(el("p", { class: "muted small f-span", text: "Escolha a empresa para ver as unidades." }));
    selP.appendChild(el("option", { value: "", text: "Escolha a empresa" }));
    return;
  }
  const dados = await carregarEmpresaCtx(empresaId).catch(() => ({ unidades: [], perfis: [] }));
  dados.unidades.forEach((un) => {
    const cb = el("input", { type: "checkbox", value: un.id, checked: (unidadesMarcadas || []).includes(un.id) });
    boxU.appendChild(el("label", { class: "f-check" }, [cb, " " + un.nome + (un.situacao === "desligada" ? " (desligada)" : "")]));
  });
  if (!dados.unidades.length) boxU.appendChild(el("p", { class: "muted small f-span", text: "Nenhuma unidade cadastrada nesta empresa." }));
  const gestorPapel = papel === "admin" || papel === "master";
  selP.appendChild(el("option", { value: "", text: gestorPapel ? "Todos os módulos (papel de gestor)" : "Padrão: painel, sistemas e chamados" }));
  dados.perfis.forEach((pe) => selP.appendChild(el("option", { value: pe.id, text: pe.nome })));
  selP.value = perfilId && dados.perfis.some((x) => x.id === perfilId) ? perfilId : "";
  selP.disabled = gestorPapel;
}

/** Acessos de terceiros liberados para a pessoa (mesma regra dos sistemas: master e Axia veem todos). */
async function preencherAcessosTerc(empresaId, marcados, papel) {
  const box = $("uAcessosTerc");
  box.textContent = "";
  const lista = await terceiros.listaDaEmpresa(empresaId);
  $("boxAcessosTerc").hidden = !lista.length;
  if (papel === "admin" || papel === "master") {
    box.appendChild(el("p", { class: "muted small f-span", text: "Master e Axia veem todos os acessos de terceiros da empresa." }));
    return;
  }
  const porDiv = {};
  lista.forEach((a) => { (porDiv[a.divisao || "TI"] = porDiv[a.divisao || "TI"] || []).push(a); });
  ordemDivisoes(Object.keys(porDiv)).forEach((dv) => {
    box.appendChild(el("p", { class: "muted small f-span ac-div-titulo", text: dv }));
    porDiv[dv].sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR")).forEach((a) => {
      const cb = el("input", { type: "checkbox", value: a.id, checked: (marcados || []).includes(a.id) });
      box.appendChild(el("label", { class: "f-check" }, [cb, " " + a.nome]));
    });
  });
}

/** Liberação individual de módulos. Vazio = segue o papel / perfil de acesso. O master só libera o que ele tem. */
function preencherModulos(marcados, papel) {
  const box = $("uModulos");
  const individual = Array.isArray(marcados) && marcados.length > 0;
  $("uModulosInd").checked = individual;
  // Só o que a empresa contratou; o master só repassa o que ele mesmo tem; Configurações só para master.
  const daEmpresa = modulosDaEmpresa($("uEmpresa").value || (estado.empresa && estado.empresa.id));
  const ids = daEmpresa.filter((m) => (estado.admin || estado.modulos.has(m)) && (m !== "configuracoes" || papel === "master" || papel === "admin"));
  cfg.seletorUsuario = montarSeletorModulos(box, { ids, marcados: individual ? expandirLegado(marcados) : ids });
  box.hidden = !individual;
  $("boxModulos").hidden = papel === "admin";
}
$("uModulosInd").addEventListener("change", () => { $("uModulos").hidden = !$("uModulosInd").checked; mostrarLynxDisp(); });

/** Caixa "LYNX: onde pode abrir": sempre visível no editar usuário.
 *  Administrador da Axia abre em todos os aparelhos (caixas marcadas e travadas).
 *  Para os demais, vale quando a pessoa tem o módulo LYNX; o aviso abaixo diz quando ela ainda não tem. */
/** O limite por unidade só existe para o papel de usuário: master e Axia veem todas. */
function mostrarTiSoUnid() { $("boxTiSoUnid").hidden = $("uPapel").value !== "usuario"; }
$("uPapel").addEventListener("change", mostrarTiSoUnid);
function mostrarLynxDisp() {
  const papel = $("uPapel").value;
  const admin = papel === "admin";
  const daEmpresa = modulosDaEmpresa($("uEmpresa").value || (estado.empresa && estado.empresa.id));
  const temNaEmpresa = daEmpresa.includes("lynx");
  const individualSemLynx = $("uModulosInd").checked && !lerMarcados($("uModulos")).includes("lynx");
  $("boxLynxDisp").hidden = false;
  ["uLynxPc", "uLynxMovel"].forEach((id) => {
    $(id).disabled = admin;
    if (admin) $(id).checked = true;
  });
  $("uLynxAviso").textContent = admin
    ? "Administrador da Axia abre o LYNX em todos os aparelhos."
    : !temNaEmpresa
      ? "A empresa deste usuário ainda não tem o módulo LYNX contratado. A escolha fica guardada para quando tiver."
      : individualSemLynx
        ? "O módulo LYNX não está marcado em Módulos do portal deste usuário. A escolha fica guardada para quando estiver."
        : "Desmarcado, o LYNX não aparece naquele tipo de aparelho.";
}
$("uModulos").addEventListener("change", mostrarLynxDisp);

function lerMarcados(box) { return [...box.querySelectorAll("input[value]:checked")].map((i) => i.value); }

$("uPapel").addEventListener("change", () => {
  preencherSistemas(lerMarcados($("uSistemas")), $("uPapel").value);
  preencherAcessosTerc($("uEmpresa").value || (estado.empresa && estado.empresa.id), lerMarcados($("uAcessosTerc")), $("uPapel").value);
  preencherModulos($("uModulosInd").checked ? lerMarcados($("uModulos")) : [], $("uPapel").value);
  preencherUnidadesEPerfis($("uEmpresa").value, lerMarcados($("uUnidades")), $("uPerfil").value, $("uPapel").value);
  mostrarLynxDisp();
});
$("uEmpresa").addEventListener("change", () => {
  preencherUnidadesEPerfis($("uEmpresa").value, [], "", $("uPapel").value);
  preencherAcessosTerc($("uEmpresa").value, [], $("uPapel").value);
  preencherModulos($("uModulosInd").checked ? lerMarcados($("uModulos")) : [], $("uPapel").value);
  mostrarLynxDisp();
});
$("btnGerar").addEventListener("click", () => { $("uSenha").value = gerarSenha(); });
$("btnGerar2").addEventListener("click", () => { $("sNova").value = gerarSenha(); });

function abrirUsuario(u) {
  cfg.editando = u || null;
  $("dlgUsuarioTitulo").textContent = u ? "Editar acesso" : "Novo acesso";
  $("uNome").value = u ? (u.nome || "") : "";
  $("uEmail").value = u ? u.email : "";
  $("uEmail").readOnly = !!u;
  const empresaPadrao = u ? u.empresaId : (estado.admin ? ($("fEmpresa").value || "") : estado.empresa.id);
  preencherEmpresas($("uEmpresa"), empresaPadrao);
  // Master não cria administradores da Axia.
  $("uPapel").querySelector('option[value="admin"]').hidden = !estado.admin;
  $("uPapel").value = u ? (u.papel || "usuario") : (estado.admin ? "master" : "usuario");
  $("boxSenhaInicial").hidden = !!u;
  $("uSenha").value = u ? "" : gerarSenha();
  $("uTrocar").checked = u ? !!u.trocarSenha : true;
  $("uAtivo").checked = u ? u.ativo !== false : true;
  preencherSistemas(u ? u.sistemas : [], $("uPapel").value);
  preencherModulos(u ? u.modulos : (estado.admin ? [] : [...estado.modulos].filter((m) => m !== "configuracoes")), $("uPapel").value);
  preencherUnidadesEPerfis(empresaPadrao, u ? u.unidades : [], u ? u.perfilId : "", $("uPapel").value);
  preencherAcessosTerc(empresaPadrao, u ? u.terceiros : [], $("uPapel").value);
  $("uTiSoUnid").checked = !!(u && u.tiSoUnidades === true);
  mostrarTiSoUnid();
  const la = (u && u.lynxAcesso) || {};
  $("uLynxPc").checked = la.pc !== false;
  $("uLynxMovel").checked = la.movel !== false;
  mostrarLynxDisp();
  setMsg($("dlgUsuarioMsg"), "");
  $("dlgUsuario").showModal();
}
$("btnNovoAcesso").addEventListener("click", () => abrirUsuario(null));

$("formUsuario").addEventListener("submit", async (e) => {
  e.preventDefault();
  const editando = cfg.editando;
  const nome = $("uNome").value.trim();
  const email = $("uEmail").value.trim().toLowerCase();
  const empresaId = estado.admin ? $("uEmpresa").value : estado.empresa.id;
  const papel = $("uPapel").value;
  const senha = $("uSenha").value.trim();
  const sistemas = papel === "admin" ? [] : lerMarcados($("uSistemas"));
  const unidades = lerMarcados($("uUnidades"));
  const tiSoUnidades = papel === "usuario" && $("uTiSoUnid").checked;
  const terceirosLib = papel === "usuario" ? lerMarcados($("uAcessosTerc")) : [];
  const perfilId = papel === "usuario" ? $("uPerfil").value : "";
  const modulos = papel !== "admin" && $("uModulosInd").checked ? lerMarcados($("uModulos")) : [];
  const msg = $("dlgUsuarioMsg");
  if (papel !== "admin" && $("uModulosInd").checked && !modulos.length) return setMsg(msg, "Marque pelo menos um módulo na liberação individual.", true);
  // Master com liberação individual não pode criar acesso "sem limite" (vazio = tudo para um master).
  if (!estado.admin && !modulos.length && Array.isArray(estado.perfil.modulos) && estado.perfil.modulos.length) {
    return setMsg(msg, "Marque a liberação individual de módulos: o seu acesso também é limitado.", true);
  }
  if (!nome) return setMsg(msg, "Informe o nome do usuário.", true);
  if (tiSoUnidades && !unidades.length) return setMsg(msg, "Marque pelo menos uma unidade para limitar a Gestão de TI.", true);
  if (tiSoUnidades && unidades.length > 30) return setMsg(msg, "O limite da Gestão de TI aceita até 30 unidades.", true);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg(msg, "Informe um e-mail válido.", true);
  if (!empresaId) return setMsg(msg, "Escolha a empresa.", true);
  if (!estado.admin && papel === "admin") return setMsg(msg, "Papel não permitido.", true);
  if (!editando && senha.length < 8) return setMsg(msg, "A senha inicial precisa ter pelo menos 8 caracteres.", true);
  if (!editando && cfg.usuarios.some((u) => u.email === email)) return setMsg(msg, "Já existe um acesso com esse e-mail. Use Editar.", true);
  if (editando && editando.email === estado.email && (papel !== estado.perfil.papel || !$("uAtivo").checked)) {
    return setMsg(msg, "Você não pode mudar o seu próprio papel nem se desativar.", true);
  }

  $("btnSalvarUsuario").disabled = true;
  setMsg(msg, "Salvando...");
  try {
    const ativo = $("uAtivo").checked;
    if (!editando) {
      await chamarRobo({ op: "criar", email, senha, nome, empresaId });
    } else if ((editando.ativo !== false) !== ativo) {
      await chamarRobo({ op: "ativo", email, ativo });
    }
    const dados = { nome, empresaId, papel, sistemas, unidades, tiSoUnidades, terceiros: terceirosLib, perfilId, modulos, ativo, trocarSenha: $("uTrocar").checked, atualizadoEm: serverTimestamp() };
    // LYNX por tipo de aparelho (Ajustes S2). Administrador da Axia abre em todos.
    dados.lynxAcesso = papel === "admin" ? { pc: true, movel: true } : { pc: $("uLynxPc").checked, movel: $("uLynxMovel").checked };
    if (!editando) dados.criadoEm = serverTimestamp();
    await setDoc(doc(db, "usuarios", email), dados, { merge: true });
    $("dlgUsuario").close();
    if (!editando) {
      setMsg($("cfgMsg"), "Acesso criado para " + email + ". Senha inicial: " + senha + " (envie à pessoa; ela troca no primeiro acesso).");
    } else {
      setMsg($("cfgMsg"), "Acesso de " + email + " atualizado.");
    }
    await carregarConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível salvar: " + (err.message || err.code), true);
  } finally {
    $("btnSalvarUsuario").disabled = false;
  }
});

/* ---------- diálogo de senha ---------- */
function abrirSenha(u) {
  cfg.senhaDe = u;
  $("sEmail").textContent = u.email;
  $("sNova").value = gerarSenha();
  $("sTrocar").checked = true;
  setMsg($("dlgSenhaMsg"), "");
  $("dlgSenha").showModal();
}

$("formSenha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const u = cfg.senhaDe, nova = $("sNova").value.trim(), msg = $("dlgSenhaMsg");
  if (nova.length < 8) return setMsg(msg, "A senha precisa ter pelo menos 8 caracteres.", true);
  setMsg(msg, "Salvando...");
  try {
    await chamarRobo({ op: "senha", email: u.email, senha: nova });
    await setDoc(doc(db, "usuarios", u.email), { trocarSenha: $("sTrocar").checked, atualizadoEm: serverTimestamp() }, { merge: true });
    setMsg(msg, "Senha definida: " + nova + " (envie ao usuário).");
    carregarConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível definir a senha: " + (err.message || err.code), true);
  }
});

$("btnEnviarReset").addEventListener("click", async () => {
  const u = cfg.senhaDe, msg = $("dlgSenhaMsg");
  try {
    await sendPasswordResetEmail(auth, u.email, { url: location.origin + RAIZ });
    setMsg(msg, "E-mail de redefinição enviado para " + u.email + ".");
  } catch (err) {
    setMsg(msg, "Não foi possível enviar: " + friendlyError(err), true);
  }
});

/* ---------- ativar / desativar ---------- */
async function alternarAtivo(u, botao) {
  if (u.email === estado.email) { setMsg($("cfgMsg"), "Você não pode desativar o próprio acesso.", true); return; }
  const ativar = u.ativo === false;
  botao.disabled = true;
  setMsg($("cfgMsg"), (ativar ? "Ativando " : "Desativando ") + u.email + "...");
  try {
    await chamarRobo({ op: "ativo", email: u.email, ativo: ativar });
    await setDoc(doc(db, "usuarios", u.email), { ativo: ativar, atualizadoEm: serverTimestamp() }, { merge: true });
    setMsg($("cfgMsg"), "Acesso de " + u.email + (ativar ? " ativado." : " desativado."));
    await carregarConfiguracoes();
  } catch (err) {
    setMsg($("cfgMsg"), "Não foi possível alterar: " + (err.message || err.code), true);
    botao.disabled = false;
  }
}

/* ---------- aba Empresas e catálogo (só administrador Axia) ---------- */
function renderEmpresasECatalogo() {
  const le = $("listaEmpresas");
  le.textContent = "";
  cfg.empresas.forEach((e) => {
    const qtd = cfg.usuarios.filter((u) => u.empresaId === e.id).length;
    const contr = contratadosDe(e).filter((m) => MOD_PRONTOS.includes(m)).length;
    const bMod = el("button", { type: "button", class: "lnk-btn", text: "Módulos contratados" });
    bMod.addEventListener("click", () => abrirContratacao(e));
    le.appendChild(el("li", {}, [
      el("div", { class: "cat-info" }, [el("b", { text: e.nome }),
        el("span", { class: "muted small", text: e.id + " · " + qtd + (qtd === 1 ? " acesso" : " acessos") + " · "
          + (Array.isArray(e.modulos) ? contr + " módulos contratados" : "todos os módulos (sem contratação definida)") })]),
      bMod
    ]));
  });

  const lc = $("listaCatalogo");
  lc.textContent = "";
  estado.sistemas.forEach((s) => {
    const info = el("div", { class: "cat-info" }, [el("b", { text: s.nome }), el("span", { class: "muted small", text: (s.plataforma || "") + (s.descricao ? " · " + s.descricao : "") })]);
    const kids = [info];
    if (s.plataforma === "Apps Script") {
      const btn = el("button", {
        type: "button",
        class: "auth-toggle" + (s.auth ? " on" : ""),
        title: s.auth
          ? "Ligado: o portal abre o sistema com o login do usuário (requer AxiaAuth v2 no sistema)."
          : "Desligado: o portal abre o sistema pelo link normal.",
        text: s.auth ? "Login do portal: ligado" : "Login do portal: desligado"
      });
      btn.addEventListener("click", () => alternarAuth(s, btn));
      kids.push(btn);
    }
    lc.appendChild(el("li", {}, kids));
  });
  $("seedBox").hidden = estado.sistemas.length > 0;
}

/* ---------- módulos contratados por empresa (Etapa P0, só administrador Axia) ---------- */
function abrirContratacao(e) {
  cfg.editContratacao = e;
  $("dlgContratoTitulo").textContent = "Módulos contratados · " + e.nome;
  cfg.seletorContrato = montarSeletorModulos($("ctModulos"), {
    ids: MODULOS.map((m) => m.id), marcados: contratadosDe(e)
  });
  setMsg($("dlgContratoMsg"), "");
  $("dlgContrato").showModal();
}
$("formContrato").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const e = cfg.editContratacao, msg = $("dlgContratoMsg");
  const modulos = cfg.seletorContrato.lerModulos();
  if (!modulos.length) return setMsg(msg, "Marque pelo menos um módulo.", true);
  $("btnSalvarContrato").disabled = true;
  setMsg(msg, "Salvando...");
  try {
    await setDoc(doc(db, "empresas", e.id), { modulos, modulosEm: serverTimestamp(), modulosPor: estado.email }, { merge: true });
    $("dlgContrato").close();
    setMsg($("empMsg"), "Módulos de " + e.nome + " atualizados. Vale no próximo login de cada pessoa.");
    await carregarConfiguracoes();
  } catch (err) {
    setMsg(msg, "Não foi possível salvar: " + (err.code || err.message), true);
  } finally {
    $("btnSalvarContrato").disabled = false;
  }
});

/* ---------- login do portal por sistema (AxiaAuth) ---------- */
async function alternarAuth(s, botao) {
  const ligar = !s.auth;
  botao.disabled = true;
  try {
    await updateDoc(doc(db, "sistemas", s.id), { auth: ligar });
    s.auth = ligar;
    setMsg($("seedMsg"), "Login do portal " + (ligar ? "ligado" : "desligado") + " em " + s.nome + ".");
    renderConfiguracoes();
  } catch (err) {
    setMsg($("seedMsg"), "Não foi possível alterar: " + (err.code || err.message), true);
    botao.disabled = false;
  }
}

/* ---------- empresas ---------- */
$("formEmpresa").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = $("empNome").value.trim();
  const id = slug(nome);
  if (!nome || !id) return setMsg($("empMsg"), "Informe o nome da empresa.", true);
  if (cfg.empresas.some((x) => x.id === id)) return setMsg($("empMsg"), "Essa empresa já existe.", true);
  try {
    await setDoc(doc(db, "empresas", id), { nome, criadoEm: serverTimestamp() });
    $("empNome").value = "";
    setMsg($("empMsg"), "Empresa " + nome + " adicionada.");
    await carregarConfiguracoes();
  } catch (err) {
    setMsg($("empMsg"), "Não foi possível adicionar: " + (err.code || err.message), true);
  }
});

/* ---------- catálogo inicial ---------- */
$("btnSeed").addEventListener("click", async () => {
  $("btnSeed").disabled = true;
  setMsg($("seedMsg"), "Gravando...");
  try {
    const batch = writeBatch(db);
    CATALOGO.forEach((s) => {
      const { id, ...dados } = s;
      batch.set(doc(db, "sistemas", id), Object.assign({ monitorar: true, ativo: true, auth: false }, dados));
    });
    await batch.commit();
    setMsg($("seedMsg"), "Catálogo carregado com " + CATALOGO.length + " sistemas.");
  } catch (e) {
    setMsg($("seedMsg"), "Não foi possível gravar: " + (e.code || e.message), true);
    $("btnSeed").disabled = false;
  }
});
