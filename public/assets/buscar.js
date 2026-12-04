// The words a shared guide is found by (publicas.buscar, folders' buscar): the library's search (biblioteca.js) and
// tools/buscar-publicas.mjs, which fills them in guides shared before the library, read the same words from here.
// Nothing else: no imports, so Node runs it as the page does.
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const courseKey = (c) => `c:${norm(c).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36)}`;
const STOP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'a', 'un', 'una', 'para', 'por', 'con', 'al', 'lo', 'que', 'se', 'su', 'the', 'of', 'and']);
export const words = (s) => [...new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
export function buscarDe({ title = '', course = '', ownerName = '', temas = [] }) {
  const all = [...words(title), ...words(course), ...words(ownerName), ...temas.flatMap((t) => words(t))];
  return [...new Set([...(course ? [courseKey(course)] : []), ...all])].map((w) => w.slice(0, 40)).slice(0, 80);
}
