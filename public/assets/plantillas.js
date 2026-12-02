// The look of a guide, as templates (his words, 2026-11-30: «que no tengan hardcodeada EL ESTILO DE LA GUÍA, esos
// pueden cambiar e incluso los estudiantes podrían traer sus propias plantillas de estilos»). One reader draws every
// guide; a template only changes how it looks: colors, letters, spacing, ornaments. Studium's own templates live in
// studium.css under .lb-app[data-plantilla="…"]; a student's template is a CSS file, kept in their account
// (plantillas/{id}) and, when it is a shared guide's look, inside the shared copy so its readers see it too.
//
// A student's CSS is never used as it came. The browser parses it (CSSOM) and Studium writes it again, keeping only:
// rules whose selectors are put inside this guide's reader (.lb-app[data-plantilla="u-…"]), @media/@supports around
// them, and declarations without url() (except data: images), image-set, expression or javascript:. @import is kept
// only for Google Fonts (which Studium already loads); @font-face, @namespace, @page, @layer… are dropped. So a
// template can neither reach outside the guide nor tell anyone who opened it (no request leaves the page).
import { collection, doc, getDocs, query, where, setDoc, deleteDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth } from './data.js';

export const BUILTIN = {
  libro: { name: 'Studium', note: 'el de Studium: sus letras y colores, claro u oscuro' },
  cuaderno: { name: 'Cuaderno', note: 'claro y cálido, con resaltador: como tus apuntes' },
  pizarra: { name: 'Pizarra', note: 'oscuro y sereno, para concentrarse de noche' },
  revista: { name: 'Revista', note: 'editorial, con aire y títulos grandes' },
};
export const MAX_CSS = 100000;
const FONTS = /^https:\/\/fonts\.googleapis\.com\/css2?\?/;
const BAD_VALUE = /url\(\s*(?!['"]?data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,])|image-set\(|expression\(|javascript:|-moz-binding|behavior\s*:/i;

// The selectors of a rule, each put inside the scope. «:root», «html», «body» and «.lb-app» mean the reader itself.
function scoped(selectorText, scope) {
  return selectorText.split(/,(?![^()]*\))/).map((raw) => {
    const s = raw.trim();
    if (!s) return '';
    const own = s.replace(/^(?::root|html|body|\.lb-app)\b/, '');
    if (own !== s) return `${scope}${own}`;
    return `${scope} ${s}`;
  }).filter(Boolean).join(', ');
}
function declarations(style) {
  const out = [];
  for (let i = 0; i < style.length; i += 1) {
    const prop = style[i];
    const value = style.getPropertyValue(prop);
    if (BAD_VALUE.test(value)) continue;
    out.push(`${prop}: ${value}${style.getPropertyPriority(prop) ? ' !important' : ''}`);
  }
  return out.join('; ');
}
function rewrite(rules, scope, said) {
  const out = [];
  for (const r of rules) {
    if (r instanceof CSSStyleRule) {
      const body = declarations(r.style);
      if (body) out.push(`${scoped(r.selectorText, scope)} { ${body} }`);
    } else if (r instanceof CSSMediaRule) {
      const inner = rewrite(r.cssRules, scope, said);
      if (inner.length) out.push(`@media ${r.conditionText ?? r.media.mediaText} { ${inner.join(' ')} }`);
    } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
      const inner = rewrite(r.cssRules, scope, said);
      if (inner.length) out.push(`@supports ${r.conditionText} { ${inner.join(' ')} }`);
    } else if (r instanceof CSSKeyframesRule) {
      out.push(r.cssText.replace(/url\([^)]*\)/gi, ''));
    } else said.add(r.constructor?.name ?? 'regla');
  }
  return out;
}
// Returns { css, fonts, dropped }: the CSS ready to use inside «scope», the Google Fonts it asks for, and what was left out.
export function cleanCSS(text, scope) {
  const src = String(text ?? '').slice(0, MAX_CSS);
  const fonts = [];
  const said = new Set();
  // @import is not allowed in a constructed sheet; Google Fonts are taken out first and loaded as links.
  const body = src.replace(/@import\s+(?:url\()?\s*['"]?([^'")\s]+)['"]?\s*\)?[^;]*;/gi, (_, href) => {
    if (FONTS.test(href)) fonts.push(href); else said.add('@import');
    return '';
  });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(body);
  const css = rewrite(sheet.cssRules, scope, said).join('\n');
  if (/url\(/i.test(body) && !/url\(\s*['"]?data:image/i.test(body)) said.add('url()');
  return { css, fonts: [...new Set(fonts)].slice(0, 4), dropped: [...said] };
}

/* ---------- applying a template to the open reader ---------- */
const STYLE_ID = 'studium-plantilla';
export const userKey = (id) => `u-${String(id).replace(/[^\w-]/g, '').slice(0, 40)}`;
function fontLink(href) {
  const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
  l.dataset.plantillaFont = '1';
  document.head.append(l);
}
export function apply(key, css = '') {
  document.getElementById(STYLE_ID)?.remove();
  for (const l of document.querySelectorAll('link[data-plantilla-font]')) l.remove();
  // Revista's letters are not among the ones the page loads.
  if (key === 'revista') fontLink('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500..800&display=swap');
  if (!key.startsWith('u-') || !css) return { dropped: [] };
  const out = cleanCSS(css, `.lb-app[data-plantilla="${key}"]`);
  const el = Object.assign(document.createElement('style'), { id: STYLE_ID, textContent: out.css });
  document.head.append(el);
  for (const href of out.fonts) fontLink(href);
  return out;
}

/* ---------- a student's templates, in their account ---------- */
let mine = null;
export async function myTemplates(force = false) {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  if (mine && !force) return mine;
  const snap = await getDocs(query(collection(db, 'plantillas'), where('owner', '==', uid))).catch(() => null);
  mine = (snap?.docs ?? []).map((d) => ({ id: d.id, key: userKey(d.id), name: d.data().name, css: d.data().css }));
  return mine;
}
export async function saveTemplate(name, css) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Entra a tu cuenta para guardar una plantilla.');
  if (String(css).length > MAX_CSS) throw new Error(`La plantilla pasa de ${MAX_CSS / 1000} 000 caracteres.`);
  const test = cleanCSS(css, '.lb-app[data-plantilla="u-x"]');
  if (!test.css.trim()) throw new Error('En ese archivo no quedó ninguna regla que Studium pueda usar.');
  const ref = doc(collection(db, 'plantillas'));
  await setDoc(ref, { owner: uid, name: String(name).trim().slice(0, 60) || 'Mi plantilla', css: String(css), updated: serverTimestamp() });
  mine = null;
  return { id: ref.id, key: userKey(ref.id), dropped: test.dropped };
}
export async function deleteTemplate(id) { await deleteDoc(doc(db, 'plantillas', id)); mine = null; }

// The starting file a student can download and change: every variable the reader uses, and the main pieces.
export const BASE_CSS = `/* Plantilla de Studium para guías. Cámbiala y súbela en ⋯ → Plantilla → «Traer mi plantilla».
   Se aplica solo dentro de la guía. Studium quita url() externas, @import (salvo Google Fonts) y @font-face. */
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500..800&display=swap');

:root {
  --lb-bg: #f7f4ee;        /* fondo de la página */
  --lb-paper: #fffdf8;     /* tarjetas, cuadros, preguntas */
  --lb-ink: #1b1f2a;       /* texto */
  --lb-ink-2: #3c4252;     /* texto secundario */
  --lb-mut: #6b7285;       /* notas */
  --lb-line: rgba(20, 24, 36, .12);
  --lb-accent: #2453e6;    /* enlaces, botones, detalles */
  --lb-good: #1f9d63;      /* «Lo entendí», respuestas correctas */
  --lb-bad: #c8253e;       /* errores */
  --display: "Fraunces", Georgia, serif;   /* títulos */
  --body: "Atkinson Hyperlegible Next", system-ui, sans-serif; /* texto */
}
.lb-open h1 { letter-spacing: -.02em; }          /* el título de la guía */
.lb-topic h2 { }                                  /* cada tema */
.lb-sec h3 { }                                    /* cada sección */
.lb-app b, .lb-app strong { }                     /* lo importante */
.lb-q { }                                         /* una pregunta */
.lb-ojo { }                                       /* «Ojo con» */
`;
