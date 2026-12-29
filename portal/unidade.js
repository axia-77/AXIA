// APIS: restrição por unidade na Gestão de TI (28/12/2026).
//
// usuarios/{email}.tiSoUnidades = true  -> o usuário só lê e grava ativos, OS, termos e colaboradores das unidades dele
// (usuarios/{email}.unidades) e não abre Serviços de TI. Master e Axia nunca são restritos. Sem o campo: nada muda.
// Quem garante são as regras do Firestore e o robô; aqui as consultas saem já filtradas, porque o Firestore
// recusa a consulta inteira quando ela poderia trazer algo fora do permitido.
//
// estado.tiUnidades = null (sem restrição) ou [ids].

export function unidadesTi(perfil, gestor) {
  if (gestor || !perfil || perfil.tiSoUnidades !== true) return null;
  return (Array.isArray(perfil.unidades) ? perfil.unidades : []).filter(Boolean).slice(0, 30);
}
export const podeUnidade = (estado, id) => !estado.tiUnidades || estado.tiUnidades.includes(id);
/** Mensagem de erro quando o usuário restrito grava sem unidade (ou numa que não é dele); "" quando está certo. */
export const erroUnidade = (estado, id) => (podeUnidade(estado, id || "") ? "" : "Escolha uma das suas unidades.");

/** Troca do onSnapshot(colecao): uma consulta por unidade, juntas num resultado só ({ docs }). */
export function ouvir(fs, estado, colecao, aoMudar, aoErrar) {
  const ids = estado.tiUnidades;
  if (!ids) return fs.onSnapshot(colecao, aoMudar, aoErrar);
  if (!ids.length) { aoMudar({ docs: [] }); return () => {}; }
  const partes = new Map();
  const paradas = ids.map((id) => fs.onSnapshot(fs.query(colecao, fs.where("unidadeId", "==", id)), (s) => {
    partes.set(id, s.docs);
    if (partes.size === ids.length) aoMudar({ docs: [...partes.values()].flat() });
  }, aoErrar));
  return () => paradas.forEach((p) => p());
}
/** Troca do getDocs(colecao). */
export async function ler(fs, estado, colecao) {
  const ids = estado.tiUnidades;
  if (!ids) return fs.getDocs(colecao);
  const r = await Promise.all(ids.map((id) => fs.getDocs(fs.query(colecao, fs.where("unidadeId", "==", id)))));
  return { docs: r.flatMap((s) => s.docs) };
}
