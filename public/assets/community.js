// The community: thanks for guides (four fixed reactions, no comments: between members, only positive) and what
// students tell of their professors' teaching (a recommendation, marks, tags, an anonymous comment; it may be critical,
// never signed, and the database refuses links and contact data).
import { KUDOS, loadKudos, setKudos, loadTips, setTip, loadClases, setClase, auth } from './data.js';
import { prefs } from './prefs.js';
import { tape } from './wip.js';
import { communityLabel } from './settings.js';
import { keyOf, themeStyle } from './themes.js';
import { sfx } from './sfx.js';
import { burst } from './play.js';
import { rise } from './fx.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let ctx = null;

export const KUDO_INFO = {
  salvo: { name: 'Me salvó', color: 'var(--red)' },
  entendi: { name: 'Por fin lo entendí', color: 'var(--butter)' },
  examen: { name: 'Me sirvió en el examen', color: 'var(--blue)' },
  gracias: { name: 'Gracias', color: 'var(--peach)' },
};
// The same tags firestore.rules accepts, by group. Each group has its highlighter color.
export const TIP_GROUPS = [
  { name: 'Cómo enseña', color: 'var(--blue)', tags: { 'explica-claro': 'Explica con mucha claridad', ejemplos: 'Usa muchos ejemplos', practico: 'Clases prácticas', teorico: 'Clases teóricas', responde: 'Responde dudas y correos', tutorias: 'Disponible en tutorías' } },
  { name: 'Cómo evalúa', color: 'var(--sky)', tags: { 'examen-deberes': 'Los exámenes se parecen a los deberes', 'examen-clase': 'Los exámenes salen de lo visto en clase', 'examenes-largos': 'Exámenes largos: practica con tiempo', procedimiento: 'Valora el procedimiento, no solo el resultado', formato: 'Cuida el formato y la presentación', participacion: 'Cuenta la participación', proyectos: 'Mucho peso en proyectos' } },
  { name: 'Lo que suma', color: 'var(--teal)', tags: { 'puntos-extra': 'Da puntos extra', recuperar: 'Da oportunidades para recuperar', reclamos: 'Revisa reclamos con apertura', material: 'Comparte su material' } },
  { name: 'Ten en cuenta', color: 'var(--red)', tags: { asistencia: 'Toma asistencia', puntual: 'No acepta entregas tarde', 'sin-formulas': 'Exámenes sin hoja de fórmulas', 'leer-antes': 'Pide leer antes de clase', ritmo: 'Avanza rápido: no te atrases', exigente: 'Exigente: vale la pena prepararse' } },
  { name: 'Lo que no le funcionó a otros', color: 'var(--peach)', tags: { 'explica-poco': 'Cuesta entenderle', 'examen-distinto': 'Los exámenes no se parecen a lo visto', 'califica-duro': 'Califica con mucha dureza', 'responde-poco': 'Responde poco las dudas', desorganizado: 'Clases desorganizadas', 'reglas-cambian': 'Cambia las reglas sobre la marcha', 'poco-material': 'Comparte poco material', 'notas-tarde': 'Tarda en publicar las notas' } },
  { name: 'Ideal para ti si…', color: 'var(--butter)', tags: { 'ideal-teoria': 'te gusta la teoría', 'ideal-practica': 'aprendes haciendo', 'ideal-autonomo': 'estudias por tu cuenta', 'ideal-guiado': 'prefieres que te guíen paso a paso' } },
];
const TAG = Object.fromEntries(TIP_GROUPS.flatMap((g) => Object.entries(g.tags).map(([id, name]) => [id, { name, group: g }])));

/* ---------- thanks ---------- */
const kudos = { counts: new Map(), mine: new Map(), loaded: false };
export async function loadCommunity(force = false) {
  if (kudos.loaded && !force) return;
  const uid = ctx.user.uid;
  const [k, tips, clases] = await Promise.all([loadKudos(uid).catch(() => ({ counts: new Map(), mine: new Map() })), loadTips().catch(() => []), loadClases().catch(() => [])]);
  Object.assign(kudos, k, { loaded: true });
  ctx.state.tips = tips;
  ctx.state.clases = clases;
}
export function kudosRow(guideId) {
  const c = kudos.counts.get(guideId);
  if (!c) return '';
  const parts = KUDOS.filter((k) => c[k]).map((k) => `<span title="${esc(KUDO_INFO[k].name)}" style="color:${KUDO_INFO[k].color}"><svg><use href="#k-${k}"/></svg><b style="color:var(--ink-2)">${c[k]}</b></span>`);
  return parts.length ? `<div class="kudos-row" aria-label="Reacciones de quienes la leyeron">${parts.join('')}</div>` : '';
}
// The reactions a guide can get, as buttons, for any page (Guías' reader, a study guide, a trabajo's shared guide).
// «counts»: whether the numbers are shown next to each (the owner may hide them; a reader still reacts).
function kudosButtons(guideId, counts = true) {
  const c = kudos.counts.get(guideId) ?? {};
  const mine = kudos.mine.get(guideId) ?? new Set();
  return KUDOS.map((k) => `<button type="button" class="kudo" data-kudo="${k}" data-guide="${esc(guideId)}" aria-pressed="${mine.has(k)}" style="--k:${KUDO_INFO[k].color}" title="${esc(KUDO_INFO[k].name)}">
    <svg aria-hidden="true"><use href="#k-${k}"/></svg><span>${esc(KUDO_INFO[k].name)}</span>${counts && c[k] ? `<b>${c[k]}</b>` : ''}</button>`).join('');
}
export function renderKudos(guideId) {
  const el = $('#guide-kudos');
  if (el) el.innerHTML = kudosButtons(guideId);
  for (const box of document.querySelectorAll('[data-kudos-for]')) if (box.dataset.kudosFor === guideId) box.innerHTML = kudosButtons(guideId, box.dataset.counts !== '0');
}
// A place for the reactions inside another page: filled now if the reactions are loaded, or as soon as they are.
export function kudosBox(guideId, { counts = true } = {}) {
  return `<div class="kudos" data-kudos-for="${esc(guideId)}" data-counts="${counts ? '1' : '0'}" role="group" aria-label="Reacciones">${kudos.loaded ? kudosButtons(guideId, counts) : ''}</div>`;
}
// What the owner sees of their own guide: how many reacted, by kind (never who).
export function kudosTally(guideId) {
  if (!kudos.loaded) return '<p class="kudos-none">Contando las reacciones…</p>';
  const c = kudos.counts.get(guideId) ?? {};
  const got = KUDOS.filter((k) => c[k]);
  if (!got.length) return '<p class="kudos-none">Todavía nadie reaccionó a esta guía.</p>';
  return `<div class="kudos-row kudos-tally">${got.map((k) => `<span style="color:${KUDO_INFO[k].color}"><svg aria-hidden="true"><use href="#k-${k}"/></svg><b>${c[k]}</b> <small>${esc(KUDO_INFO[k].name)}</small></span>`).join('')}</div>`;
}
// The reactions alone, for pages that open before Guías was ever loaded (a study guide opened by its link).
let kudosLoading = null;
export function ensureKudos() {
  if (kudos.loaded) return Promise.resolve();
  kudosLoading ??= loadKudos(auth.currentUser?.uid).then((k) => { Object.assign(kudos, k, { loaded: true }); }).catch(() => {}).finally(() => { kudosLoading = null; });
  return kudosLoading;
}
async function toggleKudo(button) {
  const { kudo, guide } = button.dataset;
  const mine = new Set(kudos.mine.get(guide) ?? []);
  const on = !mine.has(kudo);
  if (on) mine.add(kudo); else mine.delete(kudo);
  const tally = kudos.counts.get(guide) ?? Object.fromEntries(KUDOS.map((k) => [k, 0]));
  tally[kudo] = Math.max(0, tally[kudo] + (on ? 1 : -1));
  kudos.counts.set(guide, tally); kudos.mine.set(guide, mine);
  renderKudos(guide);
  if (on) { const r = button.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, 14); sfx.chime(); }
  try { await setKudos(ctx.user.uid, guide, KUDOS.filter((k) => mine.has(k))); }
  catch (error) {
    // Put it back as it was.
    if (on) mine.delete(kudo); else mine.add(kudo);
    tally[kudo] = Math.max(0, tally[kudo] + (on ? -1 : 1));
    renderKudos(guide);
    ctx.toast(ctx.explain(error));
  }
}

/* ---------- Clases: the classes and their professors, as students tell them ---------- */
// Everything he asked for this section, together (his observations add up):
// - 2026-11-16 (voice notes): post-its with what people say, that move on hover, their color saying whether they
//   recommend; written in your own words with questions that guide; like the university's end-of-semester evaluation
//   but wider (how they grade, their syllabus, how much they help, how flexible with grades, how much they forgive);
//   anonymous by default, or with your name; a short summary (take it or not, what to consider, for which courses)
//   without reading every post-it; professors change from semester to semester. Simple by default, deeper if you want.
// - 2026-11-17: general classes (Humanidades, Artes, Música, Sociales) vary a lot and depend on the professor.
// - 2026-11-19 (rule): opinions about teaching may be critical.
// - 2026-11-29: «Clases», with Clases and Profes inside; about a class, a professor, or both together; how much a class
//   depends on who gives it (variability), from what students say and by statistics; no question bank here (it belongs
//   to the knowledge graph); «Contar» was only fixed positive tags: «ESTÁ MAL».
// Never signed unless the person signs with their own public name. A summary by the person's AI is under construction.
export const PROF_MARKS = { claridad: 'Claridad al explicar', justicia: 'Qué tan bien califica (justo, claro)', examenes: 'Los exámenes, frente a lo visto', silabo: 'Su sílabo: claro y lo cumple', ayuda: 'Cuánto ayuda si necesitas algo', flexible: 'Flexible con las notas (perdona, redondea)', trato: 'Trato con los estudiantes' };
export const CLASS_MARKS = { interes: 'Qué tan interesante', disfrute: 'Cuánto la disfrutaste', utilidad: 'Cuánto te sirvió', carga: 'Carga de trabajo (5 = liviana)', dificultad: 'Dificultad (5 = muy difícil)', depende: 'Cuánto depende del profe (5 = otra clase con cada uno)' };
const ALL_MARKS = { ...CLASS_MARKS, ...PROF_MARKS };
export const RECS = { si: 'Lo recomiendo', depende: 'Depende de cómo estudies', no: 'No lo recomiendo' };
const REC_CLASS = { si: 'La recomiendo', depende: 'Depende de lo que busques', no: 'No la recomiendo' };
export const CLASS_TAG_GROUPS = [
  { name: 'Cómo es la clase', color: 'var(--teal)', tags: { salidas: 'Salidas de campo', 'proyectos-creativos': 'Proyectos creativos', lecturas: 'Muchas lecturas', debates: 'Debates y discusión', practica: 'Se aprende haciendo', relajada: 'Relajada', 'exigente-clase': 'Exigente', 'mucho-trabajo': 'Mucho trabajo fuera de clase', 'poco-trabajo': 'Poco trabajo fuera de clase' } },
  { name: 'Para quién', color: 'var(--butter)', tags: { 'por-gusto': 'Para tomarla por gusto', aprendes: 'Aprendes de verdad', 'te-cambia': 'Te cambia la forma de ver las cosas', aburrida: 'Se hace aburrida' } },
  { name: 'Con quién la tomas', color: 'var(--blue)', tags: { 'cambia-profe': 'Cambia mucho según el profe', 'siempre-igual': 'Es la misma clase siempre' } },
];
const CTAG = Object.fromEntries([...CLASS_TAG_GROUPS, ...TIP_GROUPS].flatMap((g) => Object.entries(g.tags).map(([id, name]) => [id, { name, group: g }])));
const GUIDE_Q = ['¿Cómo enseña y cómo califica?', '¿Qué no te esperabas?', '¿Qué harías distinto si la tomaras otra vez?', '¿A quién se la recomendarías?'];
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const REC_SCORE = { si: 5, depende: 3, no: 1 };
const termKey = (t) => String(t ?? '').match(/20\d{2}\d{2}/)?.[0] ?? String(t ?? '');

// Every opinion as one shape: { kind: 'prof' | 'clase', prof, professor, ck, course, term, rec, notas, tags, comment, firma, updated, mine }
function opinions() {
  const uid = ctx.user.uid;
  const tips = (ctx.state.tips ?? []).map((t) => ({ ...t, kind: 'prof', ck: t.course ? keyOf(t.course) : '', mine: t.id.endsWith(`__${uid}`) }));
  const clases = (ctx.state.clases ?? []).map((c) => ({ ...c, kind: 'clase', mine: c.id.endsWith(`__${uid}`) }));
  return [...tips, ...clases];
}
// A name only one student typed, with nothing else behind it, is not shown, so that a single entry cannot put a name on
// the page (a professor in the guides or the material counts as known).
// The professors with a page of their own in «Profes» (from two opinions, or with material in the community).
const shownProfs = () => new Set(professors().map((p) => p.key));
function professors() {
  const all = new Map();
  const add = (name, course) => {
    const key = keyOf(name);
    if (!key) return null;
    const p = all.get(key) ?? { key, name, courses: new Set(), sources: 0, ops: [] };
    if (course) p.courses.add(course);
    all.set(key, p);
    return p;
  };
  for (const x of [...ctx.state.catalog, ...ctx.state.contributions]) if (x.professor) add(x.professor, x.course).sources += 1;
  for (const o of opinions()) if (o.prof || o.professor) add(o.professor, o.course).ops.push(o);
  return [...all.values()].filter((p) => p.sources || p.ops.length >= 2).sort((a, b) => b.ops.length - a.ops.length || a.name.localeCompare(b.name));
}
function classes() {
  const all = new Map();
  const add = (course) => {
    const key = keyOf(course);
    if (!key) return null;
    const c = all.get(key) ?? { key, name: course, profs: new Map(), sources: 0, ops: [] };
    all.set(key, c);
    return c;
  };
  for (const x of [...ctx.state.catalog, ...ctx.state.contributions]) if (x.course) { const c = add(x.course); c.sources += 1; if (x.professor) c.profs.set(keyOf(x.professor), x.professor); }
  for (const o of opinions()) if (o.kind === 'clase') { const c = add(o.course); c.ops.push(o); if (o.professor) c.profs.set(o.prof, o.professor); }
  return [...all.values()].filter((c) => c.ops.length).sort((a, b) => b.ops.length - a.ops.length || a.name.localeCompare(b.name));
}

// How much a class depends on who gives it (his words, 2026-11-29: «variabilidad»; Pensamiento de Saint-Exupéry with the
// professor who wrote the book on it is always the same class; Cosmos changes with each one). Two measures:
// what students say (the mark «Cuánto depende del profe», 1 to 5) and what their marks show: of how much students'
// overall score of the class varies, how much is explained by which professor gave it (omega squared, a one-way
// analysis of variance that does not inflate small groups). The second needs at least two professors with opinions
// and four opinions in all; with one professor only it says so.
function overall(o) {
  const xs = ['interes', 'disfrute', 'utilidad'].map((k) => o.notas?.[k]).filter(Number.isInteger);
  if (o.rec) xs.push(REC_SCORE[o.rec]);
  return xs.length ? avg(xs) : null;
}
function variability(c) {
  const said = c.ops.map((o) => o.notas?.depende).filter(Number.isInteger);
  const perceived = said.length ? (avg(said) - 1) / 4 : null;
  const groups = new Map();
  for (const o of c.ops) { const s = overall(o); if (s == null || !o.prof) continue; groups.set(o.prof, [...(groups.get(o.prof) ?? []), s]); }
  const k = groups.size;
  const all = [...groups.values()].flat();
  let omega = null;
  if (k >= 2 && all.length >= 4) {
    const m = avg(all);
    const ssb = [...groups.values()].reduce((s, g) => s + g.length * (avg(g) - m) ** 2, 0);
    const ssw = [...groups.values()].reduce((s, g) => s + g.reduce((t, x) => t + (x - avg(g)) ** 2, 0), 0);
    const sst = ssb + ssw;
    const msw = all.length > k ? ssw / (all.length - k) : 0;
    omega = sst > 0 ? Math.max(0, Math.min(1, (ssb - (k - 1) * msw) / (sst + msw))) : 0;
  }
  const parts = [perceived, omega].filter((x) => x != null);
  const v = parts.length ? avg(parts) : null;
  const onlyOne = c.profs.size === 1 && c.ops.length >= 2;
  return { v, perceived, said: said.length, omega, k, n: all.length, onlyOne };
}
const level = (v) => (v == null ? '' : v < 0.34 ? 'Baja: es casi siempre la misma clase' : v < 0.67 ? 'Media: cambia algo según el profe' : 'Alta: con cada profe es otra clase');

// A short summary, counted (no AI): whether people recommend, what stands out, what to keep in mind, for which classes,
// and whether the last semester says something different from before.
function summary(ops, forClass = false) {
  const r = { si: 0, depende: 0, no: 0 };
  for (const o of ops) if (o.rec) r[o.rec] += 1;
  const said = r.si + r.depende + r.no;
  const tags = {};
  for (const o of ops) for (const t of o.tags ?? []) tags[t] = (tags[t] ?? 0) + 1;
  const top = (pred) => Object.entries(tags).filter(([t]) => pred(CTAG[t]?.group?.name ?? '')).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => `${CTAG[t]?.name ?? t} (${n})`);
  const good = top((g) => !/no le funcionó|Ten en cuenta/.test(g));
  const care = top((g) => /no le funcionó|Ten en cuenta/.test(g));
  const lines = [];
  if (said) {
    const they = forClass ? { si: 'la recomiendan', depende: 'dicen que depende de lo que busques', no: 'no la recomiendan' } : { si: 'lo recomiendan', depende: 'dicen que depende de cómo estudies', no: 'no lo recomiendan' };
    const sorted = Object.entries(r).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
    if (sorted.length === 1) lines.push(`${sorted[0][1] === 1 ? 'Quien respondió' : `Los ${said} que respondieron`}: ${they[sorted[0][0]]}.`);
    else if (sorted[0][1] === sorted[1][1]) lines.push(`Opiniones divididas: ${sorted.map(([k, n]) => `${n} ${they[k]}`).join(', ')}.`);
    else lines.push(`La mayoría ${they[sorted[0][0]]} (${sorted[0][1]} de ${said}).`);
  }
  if (good.length) lines.push(`Destacan: ${good.join(', ')}.`);
  if (care.length) lines.push(`Ten en cuenta: ${care.join(', ')}.`);
  const terms = [...new Set(ops.map((o) => termKey(o.term)).filter(Boolean))].sort();
  if (terms.length >= 2) {
    const last = terms[terms.length - 1];
    const recent = ops.filter((o) => termKey(o.term) === last && o.rec);
    const before = ops.filter((o) => termKey(o.term) && termKey(o.term) !== last && o.rec);
    const s = (xs) => avg(xs.map((o) => REC_SCORE[o.rec]));
    if (recent.length && before.length && Math.abs(s(recent) - s(before)) >= 1) lines.push(`Cambió en el último semestre (${last}): ahora ${forClass ? 'la' : 'lo'} recomiendan ${s(recent) > s(before) ? 'más' : 'menos'}.`);
  }
  return lines.join(' ');
}
const recBar = (ops, forClass = false) => {
  const r = { si: 0, depende: 0, no: 0 };
  for (const o of ops) if (o.rec) r[o.rec] += 1;
  const said = r.si + r.depende + r.no;
  if (!said) return '';
  const names = forClass ? REC_CLASS : RECS;
  return `<div class="prof-rec" role="img" aria-label="${r.si} ${esc(names.si.toLowerCase())}, ${r.depende} ${esc(names.depende.toLowerCase())}, ${r.no} ${esc(names.no.toLowerCase())}">
      <div class="prof-recbar">${['si', 'depende', 'no'].map((k) => (r[k] ? `<i class="r-${k}" style="flex:${r[k]}"></i>` : '')).join('')}</div>
      <p>${['si', 'depende', 'no'].filter((k) => r[k]).map((k) => `<span class="r-${k}"><b>${r[k]}</b> ${esc(names[k].toLowerCase())}</span>`).join(' · ')}</p></div>`;
};
const marksHTML = (ops, set) => {
  const ms = Object.entries(set).map(([k, name]) => { const xs = ops.map((o) => o.notas?.[k]).filter(Number.isInteger); return xs.length ? `<div><dt>${esc(name)}</dt><dd><span class="prof-meter" style="--v:${(avg(xs) / 5) * 100}%"></span><b>${avg(xs).toFixed(1)}</b><small>de 5 · ${xs.length}</small></dd></div>` : ''; }).join('');
  return ms ? `<dl class="prof-marks">${ms}</dl>` : '';
};
const tagsHTML = (ops, groups) => {
  const counts = {};
  for (const o of ops) for (const t of o.tags ?? []) counts[t] = (counts[t] ?? 0) + 1;
  return groups.map((g) => {
    const tags = Object.keys(g.tags).filter((t) => counts[t]).sort((a, b) => counts[b] - counts[a]);
    return tags.length ? `<div class="group"><h4>${esc(g.name)}</h4><div class="chips">${tags.map((t) => `<span class="tagc" style="--t:${g.color};--w:${Math.round((counts[t] / ops.length) * 30)}">${esc(g.tags[t])}<b>${counts[t]}</b></span>`).join('')}</div></div>` : '';
  }).join('');
};
// The post-its: what people wrote, each colored by whether they recommend, tilted a little, lifting on hover.
function postits(ops, { withProf = false, withCourse = true } = {}) {
  const said = ops.filter((o) => o.comment).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  if (!said.length) return '';
  const one = (o, i) => `<figure class="postit p-${o.rec || 'none'}" style="--tilt:${((i * 37) % 7) - 3}deg"><blockquote class="no-i18n">${esc(o.comment)}</blockquote>
      <figcaption>${o.rec ? `<b class="pi-rec">${esc((o.kind === 'clase' ? REC_CLASS : RECS)[o.rec])}</b>` : ''}<span class="no-i18n">${esc([withProf ? o.professor : '', withCourse ? o.course : '', o.term].filter(Boolean).join(' · '))}</span><span class="pi-who no-i18n">${o.firma ? esc(o.firma) : 'Anónimo'}</span></figcaption></figure>`;
  return `<div class="postits">${said.slice(0, 6).map(one).join('')}</div>${said.length > 6 ? `<details class="postits-more"><summary>Ver los otros ${said.length - 6}</summary><div class="postits">${said.slice(6).map((o, i) => one(o, i + 6)).join('')}</div></details>` : ''}`;
}
const aiSummary = () => `<details class="ai-sum"><summary>Resumir con tu IA</summary>${tape('Un resumen escrito por la IA que tú elijas, con todo lo que contaron, todavía no está listo. El resumen de arriba se cuenta sin IA.')}</details>`;

function profCard(p) {
  const theme = ctx.state.themes.get(keyOf([...p.courses][0] ?? '')) ?? 'estrellas';
  const people = p.ops.length;
  const byCourse = new Map();
  for (const o of p.ops) if (o.course) byCourse.set(o.course, (byCourse.get(o.course) ?? 0) + 1);
  const sum = summary(p.ops);
  return `<article class="prof glass" style="${themeStyle(theme)}" id="prof-${esc(p.key)}">
    <header><span class="face" aria-hidden="true">${esc(initials(p.name))}</span><div><h3 class="no-i18n">${esc(p.name)}</h3>
      <p class="muted"><span class="no-i18n">${esc([...p.courses].slice(0, 3).join(' · '))}</span>${p.courses.size ? ' · ' : ''}${people ? `${people} ${people === 1 ? 'estudiante contó' : 'estudiantes contaron'} cómo es` : 'Nadie contó nada todavía'}</p></div></header>
    ${sum ? `<p class="prof-sum"><b>En resumen.</b> ${esc(sum)}</p>` : ''}
    ${recBar(p.ops)}
    ${marksHTML(p.ops, PROF_MARKS)}
    ${byCourse.size > 1 ? `<p class="prof-by">Por materia: ${[...byCourse].map(([c, n]) => `<a href="#/clases/clases" class="no-i18n" data-clase-go="${esc(keyOf(c))}">${esc(c)}</a> (${n})`).join(' · ')}</p>` : ''}
    ${tagsHTML(p.ops, TIP_GROUPS)}
    ${postits(p.ops)}
    ${people ? aiSummary() : '<p class="muted">¿Tomaste clases con este profe? Lo que cuentes le sirve a quien se inscribe el próximo semestre.</p>'}
    <div class="actions"><button class="button ghost small" data-tip-for="${esc(p.name)}" data-tip-course="${esc([...p.courses][0] ?? '')}">${p.ops.some((o) => o.mine) ? 'Cambiar lo que conté' : 'Contar cómo es'}</button></div>
  </article>`;
}
function classCard(c) {
  const theme = ctx.state.themes.get(c.key) ?? 'estrellas';
  const v = variability(c);
  const byProf = new Map();
  for (const o of c.ops) if (o.prof) byProf.set(o.prof, [...(byProf.get(o.prof) ?? []), o]);
  const sum = summary(c.ops, true);
  return `<article class="prof clase glass" style="${themeStyle(theme)}" id="clase-${esc(c.key)}">
    <header><span class="face" aria-hidden="true">${esc(initials(c.name))}</span><div><h3 class="no-i18n">${esc(c.name)}</h3>
      <p class="muted">${c.profs.size ? `<span class="no-i18n">${esc([...c.profs.values()].slice(0, 4).join(' · '))}</span> · ` : ''}${c.ops.length} ${c.ops.length === 1 ? 'estudiante contó' : 'estudiantes contaron'} cómo es</p></div></header>
    ${sum ? `<p class="prof-sum"><b>En resumen.</b> ${esc(sum)}</p>` : ''}
    ${recBar(c.ops, true)}
    ${v.v != null || v.onlyOne ? `<div class="vari" style="--v:${((v.v ?? 0) * 100).toFixed(0)}%"><p><b>Variabilidad</b> <span>${v.v != null ? esc(level(v.v)) : ''}</span></p>${v.v != null ? '<span class="vari-meter" aria-hidden="true"><i></i></span>' : ''}
      <p class="vari-how">${[v.perceived != null ? `Lo que dicen: ${(1 + v.perceived * 4).toFixed(1)} de 5 (${v.said})` : '', v.omega != null ? `Lo que muestran sus notas: ${Math.round(v.omega * 100)} % de la diferencia entre opiniones se explica por el profe (${v.k} profes, ${v.n} opiniones)` : '', v.onlyOne ? 'Todos la tomaron con el mismo profe' : ''].filter(Boolean).map(esc).join(' · ')}</p></div>` : ''}
    ${marksHTML(c.ops, CLASS_MARKS)}
    ${byProf.size ? `<div class="by-prof"><h4>Con cada profe</h4><ul>${[...byProf].map(([k, os]) => { const s = os.map(overall).filter((x) => x != null); return `<li>${shownProfs().has(k) ? `<a href="#/clases/profes" data-prof-go="${esc(k)}" class="no-i18n">${esc(os[0].professor)}</a>` : `<span class="no-i18n" title="Su página en «Profes» se abre cuando al menos dos estudiantes cuentan de él">${esc(os[0].professor)}</span>`} ${recBar(os, true).replace('class="prof-rec"', 'class="prof-rec mini"')}<small>${s.length ? `${avg(s).toFixed(1)} de 5 · ` : ''}${os.length} ${os.length === 1 ? 'opinión' : 'opiniones'}</small></li>`; }).join('')}</ul></div>` : ''}
    ${tagsHTML(c.ops, CLASS_TAG_GROUPS)}
    ${postits(c.ops, { withProf: true, withCourse: false })}
    ${aiSummary()}
    <div class="actions"><button class="button ghost small" data-clase-for="${esc(c.name)}">${c.ops.some((o) => o.mine) ? 'Cambiar lo que conté' : 'Contar cómo es esta clase'}</button></div>
  </article>`;
}
let tab = 'clases';
export function renderProfes(arg = []) {
  if (arg[0] === 'profes' || arg[0] === 'clases') tab = arg[0];
  $('#profes-where').textContent = communityLabel(auth.currentUser?.email);
  for (const b of document.querySelectorAll('[data-clases-tab]')) b.setAttribute('aria-pressed', String(b.dataset.clasesTab === tab));
  const q = keyOf($('#p-q').value);
  const match = (s) => !q || keyOf(s).includes(q);
  const html = tab === 'profes'
    ? professors().filter((p) => match(`${p.name} ${[...p.courses].join(' ')}`)).map(profCard)
    : classes().filter((c) => match(`${c.name} ${[...c.profs.values()].join(' ')}`)).map(classCard);
  $('#profs').innerHTML = html.length ? html.join('')
    : tab === 'profes' && !q && opinions().some((o) => o.prof || o.professor)
      ? '<div class="empty glass"><h2>Los profes aparecen desde dos opiniones</h2><p>Un profe tiene su página aquí cuando al menos dos estudiantes contaron de él: así nadie queda expuesto por una sola opinión. Lo que ya se contó se ve en cada clase, en «Clases».</p></div>'
    : `<div class="empty glass"><h2>${q ? 'Nadie coincide con esa búsqueda' : tab === 'profes' ? 'Todavía nadie contó cómo es un profe' : 'Todavía nadie contó cómo es una clase'}</h2><p>${q ? 'Prueba con otro nombre o materia, o cuenta tú lo que sabes.' : 'Sé el primero: ¿qué te hubiera servido saber antes de inscribirte?'}</p></div>`;
  rise($('#profs'));
}

/* ---------- telling: simple by default, deeper if you want ---------- */
function openTip(professor = '', course = '', mode = '') {
  const form = $('#tip-form');
  form.professor.value = professor;
  form.course.value = course;
  form.dataset.mode = mode || (professor && course ? 'ambos' : professor ? 'profe' : course ? 'clase' : 'ambos');
  $('#tip-profs').innerHTML = professors().map((p) => `<option value="${esc(p.name)}">`).join('');
  $('#tip-courses').innerHTML = [...new Set([...ctx.state.catalog, ...ctx.state.contributions, ...(ctx.state.clases ?? [])].map((x) => x.course).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join('');
  fillTags();
  $('#tip-msg').textContent = '';
  $('#tip-dialog').showModal();
}
function myOpinion(mode, professor, course) {
  const uid = ctx.user.uid;
  if (mode === 'profe') return (ctx.state.tips ?? []).find((t) => t.prof === keyOf(professor) && t.id.endsWith(`__${uid}`));
  const id = `${keyOf(course)}__${mode === 'ambos' ? keyOf(professor) : 'x'}__${uid}`;
  return (ctx.state.clases ?? []).find((c) => c.id === id);
}
const publicName = () => String(prefs.get().name ?? '').trim();
function fillTags() {
  const form = $('#tip-form');
  const mode = form.dataset.mode || 'ambos';
  const mine = myOpinion(mode, form.professor.value, form.course.value);
  const on = new Set(mine?.tags ?? []);
  const isClass = mode !== 'profe';
  const isProf = mode !== 'clase';
  form.professor.closest('.field').hidden = !isProf;
  form.course.closest('.field').querySelector('span').textContent = isClass ? 'Materia' : 'Materia (opcional)';
  form.professor.required = isProf;
  $('#tip-title').textContent = mine ? 'Cambia lo que contaste' : 'Cuenta cómo es';
  $('#tip-remove').hidden = !mine;
  const markRows = (set) => Object.entries(set).map(([k, name]) => `<div class="tip-mark"><b>${esc(name)}</b><div role="radiogroup" aria-label="${esc(name)}">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="m-${k}" value="${n}" ${mine?.notas?.[k] === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></div>`).join('');
  const tagSets = [...(isClass ? CLASS_TAG_GROUPS : []), ...(isProf ? TIP_GROUPS : [])];
  const recNames = isClass ? (isProf ? { si: 'La recomiendo con este profe', depende: 'Depende de lo que busques', no: 'No la recomiendo con este profe' } : REC_CLASS) : RECS;
  const name = publicName();
  $('#tip-tags').innerHTML = `<fieldset class="tip-mode"><legend>¿De qué quieres contar?</legend><div>${[['ambos', 'Una clase con su profe'], ['clase', 'Solo la clase'], ['profe', 'Solo el profe']].map(([v, n]) => `<label style="--t:var(--blue)"><input type="radio" name="mode" value="${v}" ${mode === v ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>
    <fieldset class="tip-rec"><legend>¿${isClass && !isProf ? 'La' : 'Lo'} recomiendas?</legend><div>${Object.entries(recNames).map(([k, n]) => `<label class="r-${k}" style="--t:${{ si: 'var(--ok)', depende: '#c99a06', no: 'var(--danger)' }[k]}"><input type="radio" name="rec" value="${k}" ${mine?.rec === k ? 'checked' : ''}><span>${esc(n)}</span></label>`).join('')}</div></fieldset>
    <label class="field tip-comment"><span>Con tus palabras</span><textarea class="plain" name="comment" rows="5" maxlength="600" placeholder="${esc(GUIDE_Q.join(' '))}">${esc(mine?.comment ?? '')}</textarea>
      <small class="fine">Lo que quieras, también lo que no entra en ninguna categoría. Habla de las clases, nunca de su vida personal; sin enlaces ni datos de contacto.</small></label>
    <details class="tip-more" ${mine?.notas || mine?.tags?.length ? 'open' : ''}><summary>Contar más (opcional): notas del 1 al 5 y etiquetas</summary>
      <fieldset class="tip-marks"><legend>Del 1 al 5 <small>(deja en blanco lo que no sepas)</small></legend>${isClass ? markRows(CLASS_MARKS) : ''}${isProf ? markRows(Object.fromEntries(Object.entries(PROF_MARKS).filter(([k]) => !(isClass && k === 'carga')))) : ''}</fieldset>
      ${tagSets.map((g) => `<fieldset><legend>${esc(g.name)}</legend><div>${Object.entries(g.tags).map(([id, n]) => `<label style="--t:${g.color}"><input type="checkbox" name="tag" value="${id}" ${on.has(id) ? 'checked' : ''}><span>${esc(n)}</span></label>`).join('')}</div></fieldset>`).join('')}
      <label class="field"><span>Semestre en que la tomaste</span><input name="term" maxlength="30" value="${esc(mine?.term ?? '')}" placeholder="202610"></label></details>
    <label class="tip-sign"><input type="checkbox" name="firma" ${mine?.firma ? 'checked' : ''} ${name ? '' : 'disabled'}> Firmar con mi nombre público${name ? ` (<b class="no-i18n">${esc(name)}</b>)` : ' (escríbelo primero en <a href="#/ajustes">Ajustes → Tú</a>)'} <small>— si no, es anónimo</small></label>`;
}
const NAME_OK = (s) => s.length >= 3 && s.length <= 80 && !/[0-9@/<>{}]/.test(s);
const CONTACT = /(https?:\/\/|www\.|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|[0-9][0-9 .-]{7,}[0-9])/i;
async function saveTip(remove = false) {
  const form = $('#tip-form');
  const mode = form.dataset.mode || 'ambos';
  const professor = form.professor.value.trim().replace(/\s+/g, ' ');
  const course = form.course.value.trim().replace(/\s+/g, ' ');
  const pick = (n) => form.querySelector(`input[name="${n}"]:checked`)?.value ?? '';
  const tags = remove ? [] : [...form.querySelectorAll('input[name="tag"]:checked')].map((i) => i.value);
  const rec = remove ? '' : pick('rec');
  const notas = remove ? {} : Object.fromEntries(Object.keys(ALL_MARKS).map((k) => [k, Number(pick(`m-${k}`)) || 0]).filter(([, v]) => v));
  const comment = remove ? '' : String(form.comment?.value ?? '').trim().replace(/\s+/g, ' ').slice(0, 600);
  const term = remove ? '' : String(form.term?.value ?? '').trim().slice(0, 30);
  const firma = !remove && form.firma?.checked ? publicName() : '';
  if (mode !== 'clase' && !NAME_OK(professor)) { $('#tip-msg').textContent = 'Escribe el nombre del profe, sin números ni enlaces.'; return; }
  if (mode !== 'profe' && !course) { $('#tip-msg').textContent = 'Escribe la materia.'; return; }
  if (course && !NAME_OK(course)) { $('#tip-msg').textContent = 'Escribe la materia sin números ni enlaces.'; return; }
  if (comment && CONTACT.test(comment)) { $('#tip-msg').textContent = 'Quita del comentario los enlaces, correos o números de teléfono.'; return; }
  if (!remove && !tags.length && !rec && !Object.keys(notas).length && !comment) { $('#tip-msg').textContent = 'Cuenta al menos algo: si lo recomiendas, tus palabras, una nota o una etiqueta.'; return; }
  const button = $('#tip-save');
  button.disabled = true;
  try {
    const uid = ctx.user.uid;
    if (mode === 'profe') {
      const prof = keyOf(professor).slice(0, 90);
      const tip = { prof, professor, course, term, tags, rec, notas, comment, firma };
      await setTip(uid, remove ? { prof, tags: [] } : tip);
      const id = `${prof}__${uid}`;
      ctx.state.tips = (ctx.state.tips ?? []).filter((t) => t.id !== id);
      if (!remove) ctx.state.tips.push({ id, ...tip, updated: Date.now() });
    } else {
      const ck = keyOf(course).slice(0, 90);
      const prof = mode === 'ambos' ? keyOf(professor).slice(0, 90) : '';
      const op = { ck, course, ...(prof ? { prof, professor } : {}), term, tags, rec, notas, comment, firma };
      await setClase(uid, remove ? { ck, prof } : op);
      const id = `${ck}__${prof || 'x'}__${uid}`;
      ctx.state.clases = (ctx.state.clases ?? []).filter((c) => c.id !== id);
      if (!remove) ctx.state.clases.push({ id, ...op, updated: Date.now() });
    }
    $('#tip-dialog').close();
    if (!remove) { burst(innerWidth / 2, innerHeight / 2, 24); sfx.chime(); }
    ctx.toast(remove ? 'Quitamos lo que habías contado.' : '¡Gracias! Quien se inscriba después te lo agradece.');
    if (!remove) tab = mode === 'profe' ? 'profes' : 'clases';
    renderProfes();
  } catch (error) { $('#tip-msg').textContent = ctx.explain(error); }
  finally { button.disabled = false; }
}

export function mountCommunity(context) {
  ctx = context;
  document.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kudo]');
    if (k) toggleKudo(k);
    const t = e.target.closest('[data-tip-for]');
    if (t) openTip(t.dataset.tipFor, t.dataset.tipCourse, 'profe');
    const c = e.target.closest('[data-clase-for]');
    if (c) openTip('', c.dataset.claseFor, 'clase');
    const tb = e.target.closest('[data-clases-tab]');
    if (tb) { tab = tb.dataset.clasesTab; renderProfes(); }
    const go = e.target.closest('[data-prof-go], [data-clase-go]');
    if (go) { e.preventDefault(); tab = go.dataset.profGo ? 'profes' : 'clases'; renderProfes(); setTimeout(() => document.getElementById(`${go.dataset.profGo ? 'prof' : 'clase'}-${go.dataset.profGo || go.dataset.claseGo}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }
  });
  $('#tip-new').addEventListener('click', () => openTip());
  $('#p-q').addEventListener('input', () => renderProfes());
  const form = $('#tip-form');
  form.addEventListener('change', (e) => { if (e.target.name === 'mode') { form.dataset.mode = e.target.value; fillTags(); } });
  form.professor.addEventListener('change', fillTags);
  form.course.addEventListener('change', fillTags);
  form.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    saveTip();
  });
  $('#tip-remove').addEventListener('click', () => saveTip(true));
}
