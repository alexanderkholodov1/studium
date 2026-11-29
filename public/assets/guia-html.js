// A study guide brought as one HTML page (his words, 2026-11-29: «el motor de Estudio te debe dejar Bring-your-own-HTML»).
// The page is kept whole as the guide's chapter X1 ({ html }); the outline says how it is shown and what it holds:
//   { formato: 'html', modo: '' (not chosen yet) | 'studium' | 'tal-cual', titulo, archivo, temas: [{ id, titulo, extra,
//     secciones: [{ id, titulo }] }] }
// Topics are the page's h2 (inside its <main>, when it has one) and sections its h3, in order: the same rule as the frame
// that shows it (guia.html), so Studium's index, green bar and «Lo entendí» line up with the page. Nothing here asks an AI.
export const HTML_ID = 'X1';
const clean = (h) => {
  const c = h.cloneNode(true);
  const f = c.firstElementChild;
  if (f && /^[\s\d.✎§#·:-]*$/.test(f.textContent) && c.textContent.trim().startsWith(f.textContent.trim())) f.remove();
  return c.textContent.replace(/\s+/g, ' ').trim().replace(/^[✎§#·:•–—\s-]+/, '');
};
// The simulation, the glossary or the cards of a page are not topics to understand: they get no «Lo entendí».
export const isExtra = (titulo) => /simulacro|glosario|tarjetas|repaso final/i.test(titulo);
export function mapOf(html, archivo = '') {
  const d = new DOMParser().parseFromString(String(html), 'text/html');
  const root = d.querySelector('main') ?? d.body;
  const temas = [];
  for (const h of root.querySelectorAll('h2, h3')) {
    if (h.tagName === 'H2') { const titulo = clean(h).slice(0, 200) || `Tema ${temas.length + 1}`; temas.push({ id: `T${temas.length + 1}`, titulo, extra: isExtra(titulo), secciones: [] }); } else if (temas.length) {
      const t = temas[temas.length - 1];
      t.secciones.push({ id: `${t.id}.${t.secciones.length + 1}`, titulo: clean(h).slice(0, 200) });
    }
  }
  const titulo = (d.querySelector('h1')?.textContent || d.title || archivo.replace(/\.html?$/i, '') || 'Guía').replace(/\s+/g, ' ').trim().slice(0, 160);
  return { formato: 'html', modo: '', titulo, archivo: String(archivo).slice(0, 200), temas: temas.slice(0, 200) };
}
// Is this text an HTML page? (what the AI or the person brings)
export const looksHTML = (s) => /<(html|body|main|h1|h2|section|div|p)\b/i.test(String(s ?? ''));
// The page is kept in pieces (X1, X2…) of at most 800 000 characters, so no page is too big for a chapter (each one
// is capped at 900 KB compressed; even text that does not compress, as images written into the page, fits).
const PIECE = 800000;
export function split(html) {
  const s = String(html ?? '');
  const out = {};
  for (let i = 0, k = 1; i < s.length || k === 1; i += PIECE, k += 1) out[`X${k}`] = { html: s.slice(i, i + PIECE) };
  return out;
}
export const isPiece = (id) => /^X\d{1,3}$/.test(id);
export function join(hitos) {
  return Object.keys(hitos ?? {}).filter(isPiece).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((k) => hitos[k]?.html ?? '').join('');
}
