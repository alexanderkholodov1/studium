// The study engine (his words, 2026-11-28: «Haz un motor nuevo para estudios, trabajos es muy distinto»). A study guide
// is one person's book for one evaluation: read from the first page to the last, by topic, with one thread; questions
// like the evaluation's answered on the page; a simulation of the evaluation and term cards at the end; a green bar
// that rewards reading. «Pedir un cambio a tu IA» continues the Claude Code session that wrote the guide, generalizes
// the student's words to the whole guide, rewrites first one topic to see, then the rest, and leaves what it learned
// for the admins (aprendizajes.js). The format and the instructions are in estudio-libro.js; the data stays where the
// study guides always were (trabajos/{id}, hitos/{T…}, avance/{uid}).
import {
  doc, getDoc, getDocs, setDoc, deleteDoc, collection, writeBatch, serverTimestamp, Bytes,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth, gzip, gunzip } from './data.js';
import * as ai from './ai.js';
import * as L from './estudio-libro.js';
import { escenaHTML, escenaShow, cleanEscena } from './escena.js';
import { loadLearned, lessonsOf, proposeLessons } from './aprendizajes.js';
import { filesOf, groupHTML, groupOf, reloadGroup, partHolder, myLetter, citationFor, myRead, setMyRead, doneHTML, meetHTML, askedHTML, askedOf } from './trabajos.js';
import { pdfPageCanvas } from './files.js';
import * as V from './versiones.js';
import * as HG from './guia-html.js';
import * as voz from './voz.js';
import { tape, experimental } from './wip.js';
import { exportHTML, exportPDF, download, slug } from './exporta.js';
import { kudosBox, kudosTally, ensureKudos } from './community.js';
import * as TPL from './plantillas.js';
import * as C from './carpeta.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => auth.currentUser?.uid ?? '';
const pack = async (v) => Bytes.fromUint8Array(await gzip(typeof v === 'string' ? v : JSON.stringify(v)));
const unpack = async (b) => (b ? gunzip(b.toUint8Array()) : '');
const tRef = (id, ...rest) => doc(db, 'trabajos', id, ...rest);
const root = () => $('#tjg-body');
const scroller = () => $('#view-trabajo');
let ctx = null;
let G = null; // the guide open now
// A trabajo's guide is read here too (his decision, 2026-11-30: «todo al libro»): the same book, with who does each
// step, what to do, the group and the defense; only its form and its instructions to the AI differ (estudio-libro.js TIPOS).
const isTrabajo = () => !!G && G.prefs?.kind !== 'estudio';
const tipo = () => (isTrabajo() ? 'trabajo' : 'estudio');
// Marking what you understood: the owner, and in a trabajo every member (the guide itself only its owner changes).
const canMark = () => !!G && !G.viewing && (!G.readonly || !!G.member);

/* ---------- loading ---------- */
async function loadGuide(id) {
  // Someone else's guide is not readable to you (you are not one of its members): its shared copy is what you open
  // (his report, 2026-11-29: a guide shared with everyone said «no existe» to his friend, because the refusal of the
  // original stopped the page before it looked for the copy).
  const snap = await getDoc(tRef(id)).catch((e) => { if (/permission|insufficient/i.test(`${e?.code} ${e?.message}`)) return null; throw e; });
  if (!snap?.exists()) return loadShared(id);
  const d = snap.data();
  const statement = d.statement ? await unpack(d.statement) : '';
  const [stored, versions, mine] = await Promise.all([V.stored(id), V.history(id).catch((e) => { console.warn('historial', e); return []; }), getDoc(tRef(id, 'avance', uid())).catch(() => null)]);
  const head = versions[0] ?? null;
  // What Firestore holds is compared with the latest version: something else (an older Studium, a tool) may have written
  // the guide outside the history. Then the latest version is not trusted (its wait is ignored), and the next save first
  // records the guide as it is.
  const now = await V.hashTree(stored);
  const drift = !!head && (head.esquema !== now.esquema || JSON.stringify(Object.entries(head.hitos ?? {}).sort()) !== JSON.stringify(Object.entries(now.hitos).sort()));
  const g = { id, owner: d.owner, parts: d.parts ?? 1, member: true, title: d.title, course: d.course ?? '', deadline: d.deadline ?? '', prefs: d.prefs ?? {}, statement, session: d.session ?? '', ai: d.ai ?? null, read: mine?.exists() ? mine.data().steps ?? {} : {}, readonly: d.owner !== uid() && d.escritor !== uid(), escritor: d.escritor ?? '', stored, versions, head, now, drift, rest: head?.pendiente && !drift ? { ...head.pendiente } : null };
  return { ...g, ...(await compose(g)) };
}
// What the page shows from the working tree (g.stored) and what waits (g.rest). While a change waits for «Seguir con el
// resto», the topics not rewritten yet are shown as they were before it, marked, never hidden (his report, 2026-11-29:
// the AI rewrote one topic and the rest of the guide was gone from sight). A topic the new outline left out is still
// shown, at the end, until the change is finished; afterwards it lives in the history.
async function compose(g) {
  const base = shape({ ...g, raw: g.stored.outline, chapters: g.stored.hitos });
  const p = g.rest;
  if (!p || !base.outline || g.shared || base.outline.formato === 'html') return pick(base);
  let prev = null;
  try {
    const old = p.anterior ? await V.object(g.id, p.anterior) : g.stored.outline;
    const chapters = Object.fromEntries(Object.entries(g.stored.hitos).filter(([k]) => p.legado || k !== p.modelo));
    prev = old ? shape({ raw: old, chapters }) : null;
  } catch (e) { console.warn('versión anterior', e); }
  if (!prev?.outline) return pick(base);
  const todo = new Set(p.todo ?? []);
  const old = new Map(prev.outline.temas.map((t) => [t.id, t]));
  const topics = { ...base.topics };
  const temas = base.outline.temas.map((t) => {
    if (!todo.has(t.id) || !prev.topics[t.id]) return t;
    topics[t.id] = prev.topics[t.id];
    return { ...old.get(t.id), anterior: true };
  });
  for (const t of prev.outline.temas) {
    if (temas.some((x) => x.id === t.id) || !prev.topics[t.id]) continue;
    temas.push({ ...t, anterior: true, fuera: true });
    topics[t.id] = prev.topics[t.id];
  }
  return { outline: { ...base.outline, temas }, topics, legacy: false, raw: base.raw, chapters: base.chapters };
}
const pick = (s) => ({ outline: s.outline, topics: s.topics, legacy: s.legacy, raw: s.raw, chapters: s.chapters, html: s.html ?? '' });
async function loadShared(id) {
  const snap = await getDoc(doc(db, 'publicas', id));
  if (!snap.exists()) return null;
  const d = snap.data();
  const raw = JSON.parse(await unpack(d.outline));
  const docs = (await getDocs(collection(db, 'publicas', id, 'hitos')).catch(() => null))?.docs ?? [];
  const chapters = {};
  for (const h of docs) { try { chapters[h.id] = JSON.parse(await unpack(h.data().data)); } catch { /* unreadable */ } }
  return shape({ id, owner: d.owner, ownerName: d.ownerName ?? '', title: d.title, course: d.course ?? '', deadline: d.deadline ?? '', prefs: { kind: d.kind === 'estudio' ? 'estudio' : 'trabajo', visibility: d.visibility, reacciones: d.reacciones !== false, plantilla: d.plantilla ?? '' }, estilo: d.estilo ?? '', statement: '', read: {}, readonly: true, shared: true, raw, chapters });
}
// The book as the reader draws it: a guide in the «libro» format as it is; an older one converted.
function shape(g) {
  if (!g.raw) return { ...g, outline: null, topics: {}, legacy: false };
  if (g.raw.formato === 'html') {
    // The page is the guide; its topics exist for the index, the bar and «Lo entendí» (the simulation and such are not counted).
    const topics = Object.fromEntries((g.raw.temas ?? []).filter((t) => !t.extra).map((t) => [t.id, { id: t.id, secciones: t.secciones.map((x) => ({ id: x.id, bloques: [] })) }]));
    return { ...g, outline: g.raw, topics, legacy: false, html: HG.join(g.chapters) };
  }
  if (g.raw.formato === 'libro') {
    let outline;
    try { outline = L.cleanOutline(g.raw); } catch { outline = null; }
    const topics = {};
    for (const t of outline?.temas ?? []) if (g.chapters[t.id]) topics[t.id] = L.cleanTopic(g.chapters[t.id], t);
    return { ...g, outline, topics, legacy: false };
  }
  const { outline, topics } = L.fromSteps(g.raw, g.chapters, { trabajo: g.prefs?.kind !== 'estudio' });
  return { ...g, outline, topics, legacy: true };
}

/* ---------- formatting ---------- */
let terms = [];
function prepareTerms() {
  terms = (G?.outline?.glosario ?? []).filter((g) => g.termino.length > 1).sort((a, b) => b.termino.length - a.termino.length).map((g) => ({
    low: g.termino.toLowerCase(), def: esc(`${g.siglas ? `${g.siglas}. ` : ''}${g.en ? `(en inglés: ${g.en}) ` : ''}${g.definicion}`),
    rx: new RegExp(`(^|[^\\wáéíóúñ])(${g.termino.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[^\\wáéíóúñ]|$)`, 'i'),
  }));
}
// The first time a term appears in a paragraph it gets its definition on hover; only in the text, never inside a tag or
// another term's definition (a definition that names another term printed «…">UDP» in the guide, his report).
function withTerms(html) {
  let out = html;
  const low = html.toLowerCase();
  for (const t of terms) {
    if (!low.includes(t.low)) continue;
    const parts = out.split(/(<[^>]*>)/);
    let inside = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const p = parts[i];
      if (i % 2) { if (/^<dfn\b/i.test(p)) inside += 1; else if (/^<\/dfn>/i.test(p)) inside -= 1; continue; }
      if (inside || !t.rx.test(p)) continue;
      parts[i] = p.replace(t.rx, (m, pre, w) => `${pre}<dfn title="${t.def}">${w}</dfn>`);
      break;
    }
    out = parts.join('');
  }
  return out;
}
const inline = (s) => String(s ?? '').split('`').map((part, i) => (i % 2 ? `<code>${esc(part)}</code>` : withTerms(esc(part).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')))).join('');
function md(text) {
  return String(text ?? '').split(/```/).map((b, i) => {
    if (i % 2) return `<pre class="lb-pre"><code>${esc(b.replace(/^[a-z]*\n/, ''))}</code></pre>`;
    return b.split(/\n{2,}/).map((para) => {
      const lines = para.split('\n').filter((l) => l.trim());
      if (!lines.length) return '';
      if (lines.every((l) => /^\s*[-*]\s/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s/, ''))}</li>`).join('')}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)]\s/.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s/, ''))}</li>`).join('')}</ol>`;
      if (lines.length > 1 && lines.every((l) => /^\s*\|.*\|\s*$/.test(l))) {
        const rows = lines.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => l.trim().slice(1, -1).split('|').map((c) => c.trim()));
        return `<div class="lb-tablewrap"><table class="lb-table"><thead><tr>${rows[0].map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      }
      const h = lines[0].match(/^#{2,4}\s+(.*)$/);
      if (h && lines.length === 1) return `<h4>${inline(h[1])}</h4>`;
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }).join('');
}
const dateOf = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00`) : null);
function countdown(d) {
  const day = dateOf(d);
  if (!day || Number.isNaN(day.getTime())) return '';
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const n = Math.round((day - t) / 864e5);
  const long = day.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return n < 0 ? `fue el ${long}` : n === 0 ? '<b>es hoy</b>' : n === 1 ? '<b>es mañana</b>' : `es el ${long}, <b>en ${n} días</b>`;
}

/* ---------- progress: where you are, and what you understood ---------- */
// Two things, one bar (his words, 2026-11-28): how far you got (it follows the reading, back as well as forward, so you
// feel what is left) and, inside it in a stronger color, what you UNDERSTOOD, which grows only with «Lo entendí» at the
// end of each topic (jumping to the last topic fills nothing). Only the content counts, not the opening, the simulation
// or the cards. What you understood is shown as in Duolingo (his words): 1 − (1 − p)^1.8, so the first topics move it
// the most, and each one makes the bar pulse.
const sections = () => (G?.outline?.temas ?? []).flatMap((t) => (G.topics[t.id] ? t.secciones.filter((s) => G.topics[t.id].secciones.some((x) => x.id === s.id)) : []).map((s) => ({ ...s, tema: t.id })));
const written = () => (G?.outline?.temas ?? []).filter((t) => G.topics[t.id]);
// «Lo entendí» step by step (his words, 2026-11-30: «claro que sí debería ser paso por paso, y en Estudios también»):
// each section (a step) is marked by the person; a topic is understood when all its steps are (or when it was marked
// whole, as before). A section's mark is kept under its id, or under its old id in an older guide, so earlier marks count.
const keyOf = (t, s) => t?.secciones?.find((x) => x.id === s.id)?.old || s.id;
const stepsOf = (t) => (G?.topics?.[t.id]?.secciones ?? []).map((s) => keyOf(t, s));
const isStep = (key, tema) => !!G?.read?.[key]?.u || !!G?.read?.[tema]?.u;
const isGot = (tema) => { if (G?.read?.[tema]?.u) return true; const t = G?.outline?.temas?.find((x) => x.id === tema); const k = t ? stepsOf(t) : []; return !isHTML() && k.length > 0 && k.every((x) => G.read?.[x]?.u); };
const shown = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - (1 - p) ** 1.8);
function understood() {
  if (isHTML()) { const all = written(); const n = all.filter((t) => isGot(t.id)).length; return { n, of: all.length, p: all.length ? n / all.length : 0, unit: 'temas' }; }
  const all = written().flatMap((t) => stepsOf(t).map((k) => [k, t.id]));
  const n = all.filter(([k, t]) => isStep(k, t)).length;
  return { n, of: all.length, p: all.length ? n / all.length : 0, unit: isTrabajo() ? 'pasos' : 'secciones' };
}
const progress = understood;
// How far you are: the last section whose top passed the upper third of the screen, among all the content.
let position = 0;
function where() {
  if (isHTML()) return htmlWhere();
  const all = sections();
  if (!all.length) return 0;
  const line = innerHeight * 0.35;
  let k = -1;
  all.forEach((s, i) => { const el = document.getElementById(`lb-${s.id}`); if (el && el.getBoundingClientRect().top < line) k = i; });
  const final = document.getElementById('lb-final');
  if (final && final.getBoundingClientRect().top < line) return 1;
  return k < 0 ? 0 : (k + 1) / all.length;
}
let saveTimer = null;
// Marks: a whole topic (its steps with it), or one step. Saved together, a moment after the last click.
function saveRead() {
  if (isTrabajo()) setMyRead(G.read);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => setDoc(tRef(G.id, 'avance', uid()), { steps: G.read, updated: serverTimestamp() }).catch((e) => console.warn('avance', e)), 600);
}
const markOne = (key, on) => { G.read = { ...G.read, [key]: { ...(G.read[key] ?? {}), u: on } }; };
async function setGot(tema, on) {
  // In a trabajo, the group's copy of your marks («Lo hice», commits) is the latest: start from it, and give it back.
  if (isTrabajo() && myRead()) G.read = myRead();
  markOne(tema, on);
  const t = G.outline.temas.find((x) => x.id === tema);
  if (t && !isHTML()) for (const k of stepsOf(t)) markOne(k, on);
  saveRead();
  paintProgress(on);
  if (on) cheer(tema);
}
async function setStep(key, tema, on) {
  if (isTrabajo() && myRead()) G.read = myRead();
  const was = isGot(tema);
  markOne(key, on);
  if (!on) markOne(tema, false); // the topic is no longer whole
  saveRead();
  paintProgress(on);
  if (on && !was && isGot(tema)) cheer(tema);
}
function paintProgress(pulse = false) {
  const u = understood();
  const bar = $('.lb-progress', root());
  if (!bar) return;
  bar.style.setProperty('--lb-pos', `${(position * 100).toFixed(1)}%`);
  bar.style.setProperty('--lb-got', `${(shown(u.p) * 100).toFixed(1)}%`);
  bar.title = `Vas por el ${Math.round(position * 100)} % de la guía · entendiste ${u.n} de ${u.of} ${u.unit}`;
  const n = $('.lb-progress-n', root());
  if (n) n.innerHTML = u.of ? `<b>${u.n}/${u.of}</b> entendidos` : '';
  if (pulse) { bar.classList.remove('pulse'); void bar.offsetWidth; bar.classList.add('pulse'); }
  for (const a of root().querySelectorAll('[data-lb-tema]')) a.classList.toggle('read', isGot(a.dataset.lbTema));
}
function cheer(tema) {
  const i = G.outline.temas.findIndex((t) => t.id === tema);
  const left = written().filter((t) => !isGot(t.id)).length;
  const box = document.createElement('div');
  box.className = 'lb-cheer';
  box.innerHTML = `<b>¡Tema ${i + 1} entendido!</b><span>${left ? `${left === 1 ? 'Te queda 1 tema' : `Te quedan ${left} temas`}.` : 'Entendiste toda la guía. Ahora, el simulacro.'}</span>`;
  root().querySelector('.lb-app')?.append(box);
  setTimeout(() => box.classList.add('out'), 2600);
  setTimeout(() => box.remove(), 3200);
}
// Where you left it, on this device, for «Seguir leyendo».
const PLACE = 'studium-lb-place';
let follow = null;
function watchReading() {
  const sc = scroller() ?? window;
  if (follow) sc.removeEventListener('scroll', follow);
  let ticking = false;
  follow = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      position = where();
      paintProgress();
      const at = sections().filter((s) => { const el = document.getElementById(`lb-${s.id}`); return el && el.getBoundingClientRect().top < innerHeight * 0.35; }).pop();
      if (at && canMark()) keepLocal(PLACE, G.id, at.id);
    });
  };
  sc.addEventListener('scroll', follow, { passive: true });
  follow();
}
// «Lo entendí»: at the end of each step, and of each topic for all its steps at once; said by the person (never guessed
// from scrolling).
function gotHTML(t, i) {
  if (!canMark()) return '';
  const on = isGot(t.id);
  const k = stepsOf(t);
  const n = k.filter((x) => isStep(x, t.id)).length;
  return `<div class="lb-got ${on ? 'on' : ''}" data-got-t="${esc(t.id)}">${on
    ? `<span><b>✓ Entendiste el tema ${i + 1}.</b></span><button type="button" class="lb-link" data-es="got" data-t="${esc(t.id)}" data-v="0">deshacer</button>`
    : `<span>¿Entendiste «${esc(t.titulo)}»?${k.length > 1 ? ` <small class="lb-mut">${n} de ${k.length} ${isTrabajo() ? 'pasos' : 'secciones'}</small>` : ''}</span><button type="button" class="lb-btn ok" data-es="got" data-t="${esc(t.id)}" data-v="1">${k.length > 1 ? 'Entendí todo el tema' : 'Lo entendí'}</button>`}</div>`;
}
function stepGotHTML(t, s, num) {
  if (!canMark() || isHTML()) return '';
  const key = keyOf(t, s);
  const on = isStep(key, t.id);
  return `<p class="lb-stepgot ${on ? 'on' : ''}" data-step-got="${esc(key)}">${on
    ? `<span>✓ Entendiste ${num}</span><button type="button" class="lb-link" data-es="got-s" data-k="${esc(key)}" data-t="${esc(t.id)}" data-n="${esc(num)}" data-v="0">deshacer</button>`
    : `<button type="button" class="lb-btn ok small" data-es="got-s" data-k="${esc(key)}" data-t="${esc(t.id)}" data-n="${esc(num)}" data-v="1">Lo entendí</button><span class="lb-mut">${isTrabajo() ? 'este paso' : 'esta sección'}, ${num}</span>`}</p>`;
}

/* ---------- the blocks ---------- */
const scenes = new Map();
const sceneAt = new Map();
const answers = new Map(); // question key -> what the person answered (this visit)
function questionHTML(q, key) {
  const a = answers.get(key);
  const head = q.puntos ? `<span class="lb-pts">${q.puntos} ${q.puntos === 1 ? 'punto' : 'puntos'}</span>` : '';
  if (q.forma === 'opciones') {
    return `<div class="lb-q" data-q="${esc(key)}">${head}<div class="lb-qt">${md(q.pregunta)}</div><div class="lb-opts">${q.opciones.map((o, i) => {
      const cls = a == null ? '' : i === q.correcta ? 'ok' : i === a ? 'no' : 'dim';
      return `<button type="button" class="lb-opt ${cls}" data-es="pick" data-i="${i}" ${a == null ? '' : 'disabled'}>${inline(o)}</button>`;
    }).join('')}</div>${a == null ? '' : `<div class="lb-why ${a === q.correcta ? 'ok' : 'no'}"><b>${a === q.correcta ? '¡Bien!' : `Era: ${inline(q.opciones[q.correcta])}`}</b> ${md(q.explicacion)}</div>`}</div>`;
  }
  if (q.forma === 'completar') {
    let k = 0;
    const filled = esc(q.pregunta).replace(/_{3,}/g, () => { const i = k; k += 1; const v = a?.[i] ?? ''; const ok = a && norm(v) === norm(q.respuestas[i]); return `<input class="lb-blank ${a ? (ok ? 'ok' : 'no') : ''}" data-i="${i}" value="${esc(v)}" size="${Math.max(4, String(q.respuestas[i] ?? '').length + 2)}" aria-label="Espacio ${i + 1}" ${a ? 'disabled' : ''}>`; });
    return `<div class="lb-q" data-q="${esc(key)}">${head}<p class="lb-qt">${filled}</p>${a ? `<div class="lb-why ${q.respuestas.every((r, i) => norm(a[i]) === norm(r)) ? 'ok' : 'no'}"><b>Respuesta:</b> ${q.respuestas.map(inline).join(' · ')}. ${md(q.explicacion)}</div>` : '<p><button type="button" class="lb-btn" data-es="check">Comprobar</button></p>'}</div>`;
  }
  return `<div class="lb-q" data-q="${esc(key)}">${head}<div class="lb-qt">${md(q.pregunta)}</div>${a ? `<div class="lb-why"><b>Una respuesta completa:</b>${md(q.respuestas?.[0] ?? '')}${q.explicacion ? md(q.explicacion) : ''}</div>` : '<p class="lb-dev"><span>Respóndela en papel o en voz alta, y después mírala.</span> <button type="button" class="lb-btn" data-es="reveal">Ver la respuesta</button></p>'}</div>`;
}
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s.,;:]+/g, ' ').trim();
const walked = new Map(); // example key -> steps shown
// A visual block carries what it shows, told for whoever does not see it (screen readers; the listening mode says it).
function blockHTML(b, key) {
  const html = blockInner(b, key);
  return b?.describe && html ? `${html}<p class="sr">Lo que muestra: ${esc(b.describe)}</p>` : html;
}
function blockInner(b, key) {
  switch (b.tipo) {
    case 'texto': return `<div class="lb-text">${md(b.md)}</div>`;
    case 'escena': { const e = cleanEscena(b.escena); if (!e) return ''; scenes.set(key, e); return escenaHTML(key, e).replaceAll('data-tj="es-go"', 'data-es="scene"'); }
    case 'diagrama': return `<figure class="lb-fig"><pre class="mermaid">${esc(b.mermaid)}</pre></figure>`;
    // Anything the AI draws as a page of its own, with no limits, in figura.html (sandboxed: never the account).
    case 'figura': figs.set(key, b.html); return `<figure class="lb-fig lb-figura">${b.titulo ? `<figcaption>${inline(b.titulo)}</figcaption>` : ''}<iframe data-figura="${esc(key)}" title="${esc(b.titulo || 'Figura')}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-forms allow-pointer-lock" allow="fullscreen; autoplay; clipboard-write" style="height:${b.alto || 360}px"></iframe><p class="lb-fig-err" hidden></p>${b.pie ? `<p class="lb-fig-pie">${inline(b.pie)}</p>` : ''}</figure>`;
    case 'imagen': return `<figure class="lb-fig lb-imagen" data-imagen="${esc(key)}">${b.titulo ? `<figcaption>${inline(b.titulo)}</figcaption>` : ''}<p class="lb-mut" data-img-slot>Abriendo ${esc(b.archivo || 'la imagen')}${b.pagina ? `, página ${b.pagina}` : ''}…</p>${b.pie ? `<p class="lb-fig-pie">${inline(b.pie)}</p>` : ''}</figure>`;
    // What Studium could not show as it came: shown as it is, with why (never dropped in silence).
    case 'aviso': return `<div class="lb-aviso"><p><b>Studium no supo mostrar esta parte</b> (${esc(b.motivo)}). Lo que escribió tu IA, tal como vino:</p><pre>${esc(b.original)}</pre></div>`;
    case 'tabla': return `<figure class="lb-fig">${b.titulo ? `<figcaption>${inline(b.titulo)}</figcaption>` : ''}<div class="lb-tablewrap"><table class="lb-table"><thead><tr>${b.columnas.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.filas.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></figure>`;
    case 'ejemplo': {
      const n = walked.get(key) ?? 0;
      const total = b.pasos.length;
      return `<div class="lb-ex" data-ex="${esc(key)}"><p class="lb-ex-h">Resolvamos juntos${b.titulo ? `: ${inline(b.titulo)}` : ''}${b.fuente ? ` <span class="lb-src">${esc(sourceName(b.fuente))}</span>` : ''}</p>
        <div class="lb-ex-q">${md(b.enunciado)}</div>
        ${total ? `<ol class="lb-ex-steps">${b.pasos.slice(0, n).map((p) => `<li>${md(p)}</li>`).join('')}</ol>` : ''}
        ${n >= total && b.respuesta ? `<div class="lb-ex-a"><b>Respuesta</b>${md(b.respuesta)}</div>` : ''}
        ${n < total || (!total && !walked.has(key)) ? `<p><button type="button" class="lb-btn" data-es="step">${n === 0 ? (total ? 'Empezar' : 'Ver la solución') : n < total - 1 ? 'Siguiente paso' : 'Último paso'}</button>${total > 1 && n === 0 ? ` <button type="button" class="lb-link" data-es="all">ver todo</button>` : ''} <span class="lb-mut">${total ? `${n} de ${total}` : ''}</span></p>` : ''}</div>`;
    }
    case 'pregunta': return questionHTML(b, key);
    // A trabajo's: what the person with that part does, and the commit that closes the step.
    case 'tarea': return `<div class="lb-tarea" ${b.parte ? `data-parte="${esc(b.parte)}"` : ''}><p class="lb-tarea-h"><b>${b.parte ? `Lo que hace la persona ${esc(b.parte)}` : 'Lo que haces'}</b>${b.parte && partHolder(b.parte) ? ` <span class="lb-mut">(${esc(partHolder(b.parte))})</span>` : ''}</p><ol>${b.pasos.map((x) => `<li>${md(x)}</li>`).join('')}</ol>${b.esperado ? `<p class="lb-tarea-ok"><b>Lo que deberías obtener:</b> ${inline(b.esperado)}</p>` : ''}</div>`;
    case 'commit': return `<p class="lb-commit"><span>commit</span><code>${esc(b.mensaje)}</code><button type="button" class="lb-link" data-es="copy" data-text="${esc(`git commit -m ${JSON.stringify(b.mensaje)}`)}">copiar</button></p>`;
    case 'ojo': return `<aside class="lb-ojo"><b>Ojo</b> ${inline(b.texto)}</aside>`;
    case 'codigo': {
      const lines = b.codigo.replace(/\n$/, '').split('\n');
      const ex = new Map(b.lineas.map((l) => [l.n, l.explicacion]));
      const term = /^(terminal|consola|shell)$/i.test(b.archivo);
      return `<figure class="lb-code"><figcaption><span>${term ? 'En la terminal' : b.archivo ? esc(b.archivo) : 'Código'}</span><span class="lb-mut">${esc(b.lenguaje)}</span><button type="button" class="lb-link" data-es="copy" data-text="${esc(b.codigo)}">copiar</button></figcaption>${b.proposito ? `<p class="lb-mut">${inline(b.proposito)}</p>` : ''}
        <div class="lb-tablewrap"><table><tbody>${lines.map((l, i) => `<tr><td class="ln">${i + 1}</td><td class="cd">${esc(l) || ' '}</td><td class="lx">${ex.has(i + 1) ? inline(ex.get(i + 1)) : ''}</td></tr>`).join('')}</tbody></table></div></figure>`;
    }
    default: return `<div class="lb-aviso"><p><b>Studium no supo mostrar esta parte</b> (un bloque «${esc(b?.tipo)}»). Lo que escribió tu IA:</p><pre>${esc(JSON.stringify(b, null, 2))}</pre></div>`;
  }
}
const sourceName = (id) => G.outline.fuentes.find((f) => f.id === id)?.titulo ?? id;

/* ---------- the page ---------- */
const THEME = 'studium-lb-theme';
const SIZE = 'studium-lb-size';
const themeNow = () => { try { return localStorage.getItem(THEME) || ''; } catch { return ''; } };
const sizeNow = () => { try { return Number(localStorage.getItem(SIZE)) || 0; } catch { return 0; } };
// The text across the screen by default (his words: it looked like a phone, the edges wasted); a column if preferred.
const WIDTH = 'studium-lb-width';
const widthNow = () => { try { return localStorage.getItem(WIDTH) === 'columna' ? 'columna' : 'amplio'; } catch { return 'amplio'; } };

// What a trabajo's opening adds: what is delivered, the warnings, who does what, the requirements, the statement.
function trabajoOpening(o) {
  const r = o.reglas ?? {};
  return `${(o.avisos ?? []).length ? `<div class="lb-avisos"><b>Antes de empezar</b><ul>${o.avisos.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}
    ${(r.entregables ?? []).length ? `<div class="lb-entrega"><b>Lo que se entrega</b><ul>${r.entregables.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>${(r.fechas ?? []).length ? `<p class="lb-mut">${r.fechas.map((x) => inline(x)).join(' · ')}</p>` : ''}</div>` : ''}
    ${(o.partes ?? []).length ? `<div class="lb-partes"><b>Quién hace qué</b><ul>${o.partes.map((x) => `<li><span class="lb-parte">Persona ${esc(x.letra)}${partHolder(x.letra) ? ` · ${esc(partHolder(x.letra))}` : ''}</span> ${inline(x.resumen)}</li>`).join('')}</ul>${groupOf(G.id) ? '<p><a href="#lb-grupo" data-es="go">Tomar tu parte y ver cómo va el grupo →</a></p>' : ''}</div>` : ''}`;
}
function opening() {
  const o = G.outline;
  const when = countdown(G.deadline);
  const temas = o.temas;
  return `<section class="lb-open" id="lb-inicio">
      <p class="lb-kicker">${esc(G.course || o.curso)}${when ? ` · la evaluación ${when}` : ''}${G.shared && G.ownerName ? ` · de ${esc(G.ownerName)}` : ''}</p>
      <h1>${esc(G.title)}</h1>
      ${o.hilo ? `<div class="lb-hilo">${md(o.hilo)}</div>` : ''}
      <ol class="lb-map">${temas.map((t, i) => `<li><a href="#lb-${esc(t.id)}" data-es="go"><span class="lb-n">${i + 1}</span><span><b>${esc(t.titulo)}</b>${t.peso ? `<small>${esc(t.peso)}</small>` : ''}</span></a></li>`).join('')}</ol>
      ${o.evaluacion ? `<p class="lb-eval"><b>${o.tipo === 'trabajo' ? 'Cómo se califica' : 'La evaluación'}:</b> ${inline(o.evaluacion)}</p>` : ''}
      ${o.tipo === 'trabajo' ? trabajoOpening(o) : ''}
      ${(() => { const at = local(PLACE)[G.id]; const ok = at && sections().some((s) => s.id === at); return `<p><a class="lb-start" href="#lb-${esc(ok ? at : temas[0]?.id ?? '')}" data-es="go">${ok ? 'Seguir leyendo' : 'Empezar'} →</a></p>`; })()}
      <div class="lb-folds">
        ${(o.requisitos ?? []).length ? `<details><summary>Lo que pide el trabajo <small>${o.requisitos.length}</small></summary><ul>${o.requisitos.map((x) => `<li><b>${esc(x.id)}</b> ${inline(x.texto)}${x.peso ? ` <small>${esc(x.peso)}</small>` : ''}${x.cita ? `<br><small class="lb-mut">«${esc(x.cita)}»</small>` : ''}</li>`).join('')}</ul></details>` : ''}
        ${(o.reglas?.calificacion ?? []).length || o.reglas?.defensa || o.reglas?.modalidad ? `<details><summary>Cómo se califica y se defiende</summary><ul>${(o.reglas.calificacion ?? []).map((x) => `<li>${inline(x)}</li>`).join('')}${o.reglas.modalidad ? `<li>${inline(o.reglas.modalidad)}</li>` : ''}${o.reglas.defensa ? `<li><b>Defensa:</b> ${inline(o.reglas.defensa)}</li>` : ''}</ul></details>` : ''}
        ${o.enunciado_textual ? `<details><summary>El enunciado, transcrito</summary><pre class="lb-src-text">${esc(o.enunciado_textual)}</pre></details>` : ''}
        ${o.ojo.length ? `<details><summary>Ojo con <small>${o.ojo.length}</small></summary><ul>${o.ojo.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></details>` : ''}
        ${o.saber_hacer.length ? `<details><summary>Lo que tienes que saber hacer</summary><ul>${o.saber_hacer.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></details>` : ''}
        ${o.fuentes.length || G.statement ? `<details><summary>El material de esta guía</summary>${o.fuentes.length ? `<ul>${o.fuentes.map((f) => {
          // Where the guide explains each piece of this source (his words: not one file, question or claim left out).
          const mine = (o.cobertura ?? []).filter((c) => c.fuente === f.id);
          const where = (ids) => ids.map((id) => `<a href="#lb-${esc(id)}" data-es="go">${esc(id.slice(1))}</a>`).join(', ');
          return `<li><b>${esc(f.titulo)}</b>${f.tipo ? ` <small>${esc(f.tipo)}</small>` : ''}${mine.length ? `<ul class="lb-cov">${mine.map((c) => `<li>${inline(c.trae)} ${c.donde.length ? `<span class="lb-mut">→ ${where(c.donde)}</span>` : '<span class="lb-tag no">falta en la guía</span>'}</li>`).join('')}</ul>` : ''}</li>`;
        }).join('')}</ul>` : ''}${G.statement ? `<details class="lb-inner"><summary>Ver el texto que leyó tu IA</summary><pre class="lb-src-text">${esc(G.statement.slice(0, 200000))}</pre></details>` : ''}</details>` : ''}
        ${o.razonamiento ? `<details><summary>Cómo leyó tu IA el material</summary>${md(o.razonamiento)}</details>` : ''}
      </div>
      ${noticeHTML()}${pendingHTML()}${restPointerHTML()}
    </section>`;
}
// The first step the AI said the group does together: the meeting's timeline goes there.
const firstMeet = () => G.outline.temas.flatMap((t) => t.secciones).find((x) => x.reunion)?.id ?? '';
function topicHTML(t, i) {
  const data = G.topics[t.id];
  const head = `<p class="lb-kicker">Tema ${i + 1} de ${G.outline.temas.length}${t.peso ? ` · ${esc(t.peso)}` : ''}</p><h2>${esc(t.titulo)}</h2>${t.por_que ? `<p class="lb-why-topic">${inline(t.por_que)}</p>` : ''}`;
  if (!data) {
    return `<section class="lb-topic lb-missing" id="lb-${esc(t.id)}">${head}
      <div class="lb-card"><p>${G.rest?.todo?.includes(t.id) ? 'Este tema es nuevo en el esquema de tu IA: se escribe con tus cambios cuando digas «Seguir con el resto».' : 'Este tema todavía no está escrito.'} Lo que trae:</p><ul>${t.secciones.map((s) => `<li>${esc(s.titulo)}</li>`).join('')}</ul>
      ${G.readonly || G.rest ? '' : `<p><button type="button" class="lb-btn primary" data-es="write-topic" data-t="${esc(t.id)}">Escribirlo con tu IA</button></p>`}</div></section>`;
  }
  const titles = new Map(t.secciones.map((s) => [s.id, s.titulo]));
  const bring = canBring() ? `<p class="lb-bring"><button type="button" class="lb-btn" data-es="bring" data-t="${esc(t.id)}">Traer este tema a la versión actual</button></p>` : '';
  const before = t.anterior && !G.viewing ? `<p class="lb-before">${t.fuera ? '<b>El esquema nuevo de tu IA ya no trae este tema.</b> Sigue aquí, como estaba, hasta que termines el cambio; después queda en el historial.' : '<b>Este tema sigue como estaba antes de tu cambio.</b> Tu IA lo reescribe cuando digas «Seguir con el resto».'} <button type="button" class="lb-link" data-es="hist-open">Historial</button></p>` : '';
  return `<section class="lb-topic ${t.anterior ? 'lb-old' : ''}" id="lb-${esc(t.id)}">${head}${before}${bring}
      ${t.entregable ? `<p class="lb-deliver"><b>Al terminar esta etapa:</b> ${inline(t.entregable)}${t.listo_cuando ? ` <span class="lb-mut">Está lista cuando ${inline(t.listo_cuando)}</span>` : ''}</p>` : ''}
      ${data.secciones.map((s, k) => { const def = t.secciones.find((x) => x.id === s.id) ?? {}; return `<article class="lb-sec ${def.parte && myLetter() && def.parte !== myLetter() ? 'lb-notmine' : ''}" id="lb-${esc(s.id)}" ${def.parte ? `data-parte="${esc(def.parte)}"` : ''}><h3><span class="lb-n">${i + 1}.${k + 1}</span>${esc(titles.get(s.id) ?? '')}${def.parte ? `<span class="lb-parte" title="Quién hace este paso">Persona ${esc(def.parte)}${partHolder(def.parte) ? ` · ${esc(partHolder(def.parte))}` : ''}</span>` : ''}</h3>
        ${isTrabajo() && def.parte && groupOf(G.id) ? doneHTML(def.old || s.id, def.parte) : ''}
        ${def.reunion ? (s.id === firstMeet() && groupOf(G.id) ? meetHTML(def.reunion) : `<p class="lb-meet"><b>Este paso se hace juntos:</b> ${inline(def.reunion)} <a href="#cap-reunion" data-es="go">Ver cuándo se reúnen</a></p>`) : ''}
        ${s.bloques.map((b, j) => blockHTML(b, `${s.id}:${j}`)).join('')}
        ${stepGotHTML(t, s, `${i + 1}.${k + 1}`)}
        </article>`; }).join('')}
      ${gotHTML(t, i)}
      ${G.rest && G.rest.modelo === t.id && !t.anterior ? pendingRestHTML() : ''}
    </section>`;
}
function finalHTML() {
  const sim = G.outline.simulacro;
  const fromTopics = sim.preguntas.length ? [] : Object.values(G.topics).flatMap((t) => t.secciones.flatMap((s) => s.bloques.filter((b) => b.tipo === 'pregunta')));
  const qs = sim.preguntas.length ? sim.preguntas : fromTopics.slice(0, 12);
  return `<section class="lb-final" id="lb-final">
      <p class="lb-kicker">Para cerrar</p><h2>${isTrabajo() ? 'La defensa' : 'Simulacro'}</h2>
      ${qs.length ? `<p class="lb-mut">${sim.formato ? `${inline(sim.formato)} ` : ''}${isTrabajo() ? 'Practícala como si te la hicieran: responde sin mirar la guía y luego compara.' : 'Respóndelo sin mirar la guía; al final, corrígelo.'}</p>${simHTML(qs)}` : `<p class="lb-mut">${isTrabajo() ? 'Esta guía no trae preguntas de defensa.' : 'Esta guía no trae simulacro.'}</p>`}
      ${(sim.avisos ?? []).map((b) => blockHTML(b, '')).join('')}
      ${G.outline.glosario.length ? `<h2>Tarjetas</h2><p class="lb-mut">Di en voz alta qué es y voltéala. <small>Espacio voltea · 1 lo sabía · 2 otra vez</small></p><div class="lb-cards" data-cards>${cardsHTML()}</div>
        <details class="lb-fold"><summary>Todos los términos</summary><dl class="lb-gloss">${G.outline.glosario.map((g) => `<dt>${esc(g.termino)}${g.siglas ? ` <small>${esc(g.siglas)}</small>` : ''}${g.en ? ` <small lang="en">${esc(g.en)}</small>` : ''}</dt><dd>${inline(g.definicion)}</dd>`).join('')}</dl></details>` : ''}
    </section>`;
}
// The simulation: every question answered, then «Corregir»: what Studium can grade is graded; the rest is shown next to
// a model answer, for the person to grade.
let sim = { done: false };
function simHTML(qs) {
  sim.qs = qs;
  const total = qs.reduce((n, q) => n + (q.puntos || 1), 0);
  let got = 0;
  const body = qs.map((q, i) => {
    const key = `sim:${i}`;
    const a = answers.get(key);
    if (sim.done && a != null) {
      const ok = q.forma === 'opciones' ? a === q.correcta : q.forma === 'completar' ? q.respuestas.every((r, k) => norm(a[k]) === norm(r)) : null;
      if (ok) got += q.puntos || 1;
    }
    if (!sim.done) {
      if (q.forma === 'opciones') return `<div class="lb-q lb-simq" data-q="${esc(key)}"><span class="lb-n">${i + 1}</span>${q.puntos ? `<span class="lb-pts">${q.puntos} pts</span>` : ''}<div class="lb-qt">${md(q.pregunta)}</div><div class="lb-opts">${q.opciones.map((o, k) => `<button type="button" class="lb-opt ${a === k ? 'sel' : ''}" data-es="sim-pick" data-i="${k}">${inline(o)}</button>`).join('')}</div></div>`;
      if (q.forma === 'completar') { let k = 0; return `<div class="lb-q lb-simq" data-q="${esc(key)}"><span class="lb-n">${i + 1}</span><p class="lb-qt">${esc(q.pregunta).replace(/_{3,}/g, () => { const j = k; k += 1; return `<input class="lb-blank" data-i="${j}" data-sim value="${esc(a?.[j] ?? '')}" size="${Math.max(4, String(q.respuestas[j] ?? '').length + 2)}">`; })}</p></div>`; }
      return `<div class="lb-q lb-simq" data-q="${esc(key)}"><span class="lb-n">${i + 1}</span>${q.puntos ? `<span class="lb-pts">${q.puntos} pts</span>` : ''}<div class="lb-qt">${md(q.pregunta)}</div><textarea class="lb-answer" data-sim-text rows="3" placeholder="Tu respuesta">${esc(a ?? '')}</textarea></div>`;
    }
    const mark = q.forma === 'desarrollo' ? '' : (q.forma === 'opciones' ? a === q.correcta : q.respuestas.every((r, k) => norm(a?.[k]) === norm(r))) ? '<span class="lb-tag ok">bien</span>' : '<span class="lb-tag no">revisar</span>';
    return `<div class="lb-q lb-simq done" data-q="${esc(key)}"><span class="lb-n">${i + 1}</span>${mark}<div class="lb-qt">${md(q.pregunta)}</div>
      ${q.forma === 'opciones' ? `<p>Respondiste: <b>${a == null ? '—' : inline(q.opciones[a])}</b>. Era: <b>${inline(q.opciones[q.correcta])}</b>.</p>` : q.forma === 'completar' ? `<p>Respondiste: <b>${esc((a ?? []).join(' · ') || '—')}</b>. Era: <b>${q.respuestas.map(esc).join(' · ')}</b>.</p>` : `${a ? `<blockquote>${esc(a)}</blockquote>` : ''}<div class="lb-why"><b>Una respuesta completa:</b>${md(q.respuestas?.[0] ?? '')}</div>`}
      ${q.explicacion ? `<div class="lb-why">${md(q.explicacion)}</div>` : ''}</div>`;
  }).join('');
  const graded = qs.filter((q) => q.forma !== 'desarrollo').reduce((n, q) => n + (q.puntos || 1), 0);
  return `<div class="lb-sim" data-sim>${body}<p class="lb-simbar">${sim.done ? `<b>${got} de ${graded}</b> en lo que Studium corrige${graded < total ? '; las de desarrollo, compáralas tú con la respuesta completa' : ''}. <button type="button" class="lb-btn" data-es="sim-again">Hacerlo otra vez</button>` : '<button type="button" class="lb-btn primary" data-es="sim-grade">Corregir</button>'}</p></div>`;
}
// The cards: a real card that turns over (his words: the old ones were «SIMPLEMENTE HORRIBLE»).
let deck = null;
const shuffle = (a) => { for (let k = a.length - 1; k > 0; k -= 1) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
function cardsHTML() {
  if (!deck || deck.of !== G.id) deck = { of: G.id, list: shuffle([...G.outline.glosario]), i: 0, known: 0, flipped: false };
  const c = deck.list[deck.i];
  if (!c) return `<div class="lb-cardend"><b>¡Vuelta completa!</b><span>Sabías ${deck.known} de ${G.outline.glosario.length} a la primera.</span><button type="button" class="lb-btn" data-es="cards-again">Barajar otra vez</button></div>`;
  return `<div class="lb-flip ${deck.flipped ? 'on' : ''}" tabindex="0" role="button" aria-label="Voltear la tarjeta" data-es="flip">
      <div class="lb-face front"><span class="lb-term">${esc(c.termino)}</span>${c.en ? `<small lang="en">${esc(c.en)}</small>` : ''}<span class="lb-hint">¿Qué es?</span></div>
      <div class="lb-face back">${c.siglas ? `<small>${esc(c.siglas)}</small>` : ''}<p>${inline(c.definicion)}</p></div></div>
    <div class="lb-cardbtns">${deck.flipped ? '<button type="button" class="lb-btn ok" data-es="card-ok">Lo sabía</button><button type="button" class="lb-btn" data-es="card-no">Otra vez</button>' : '<button type="button" class="lb-btn primary" data-es="flip">Voltear</button>'}<span class="lb-mut">${deck.i + 1} de ${deck.list.length}</span></div>`;
}

// Where «‹» goes: the page of Studium the guide was opened from (his report, 2026-11-29: from the guide there was no way
// back to Studium; it covers the whole screen and the only way out was inside ⋯).
let cameFrom = '';
addEventListener('hashchange', (e) => {
  const from = new URL(e.oldURL).hash; const to = new URL(e.newURL).hash;
  if (to.startsWith('#/estudio/') && !from.startsWith('#/estudio/')) cameFrom = from;
  // Leaving the guide (or opening another) stops its voice.
  if (L$ && to !== from) listenClose();
});
// The ⋯ menu closes on a click outside it or on Esc (it stayed open over «Compartir», seen 2026-11-30).
const closeMenus = (except) => { for (const d of document.querySelectorAll('.lb-more[open]')) if (d !== except) d.open = false; };
document.addEventListener('click', (e) => closeMenus(e.target.closest?.('.lb-more')));
const menuItems = (d) => [...d.querySelectorAll('[role="menuitem"]')].filter((x) => x.offsetParent !== null);
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (d.classList?.contains('lb-more') && d.open) requestAnimationFrame(() => menuItems(d)[0]?.focus());
  if (d.classList?.contains('lb-sub') && d.open) for (const o of d.parentElement.querySelectorAll(':scope > .lb-sub[open]')) if (o !== d) o.open = false;
}, true);
document.addEventListener('keydown', (e) => {
  const d = document.querySelector('.lb-more[open]');
  if (!d) return;
  if (e.key === 'Escape') { closeMenus(null); d.querySelector('summary')?.focus(); return; }
  if (!d.contains(document.activeElement) || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const list = menuItems(d); const i = list.indexOf(document.activeElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
  e.preventDefault(); list[next]?.focus();
});
const PAGES = { '#/estudiar': 'Estudiar', '#/guias': 'Guías', '#/comunidad': 'Comunidad', '#/amigos': 'Comunidad', '#/trabajos': 'Trabajos', '#/horario': 'Mi horario', '#/admin': 'Admin' };
function backTo() {
  const known = Object.keys(PAGES).find((k) => cameFrom === k || cameFrom.startsWith(`${k}/`));
  if (known) return { href: cameFrom, name: PAGES[known] };
  if (cameFrom === '#/' || cameFrom === '#') return { href: '#/', name: 'Inicio' };
  return G?.shared ? { href: '#/guias', name: 'Guías' } : isTrabajo() ? { href: '#/trabajos', name: 'Trabajos' } : { href: '#/estudiar', name: 'Estudiar' };
}
// The way back to Studium, on every state of a guide (the audit of 2026-11-30: a guide not written yet had no bar and
// no way back but the browser's).
function backLink() {
  const back = backTo();
  return `<a class="lb-back" href="${esc(back.href)}" title="Volver a ${esc(back.name)} (la guía queda guardada)"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="lb-back-t">${esc(back.name)}</span></a>`;
}
function topbar() {
  const { of } = progress();
  const back = backTo();
  return `<header class="lb-top">
      <a class="lb-back" href="${esc(back.href)}" title="Volver a ${esc(back.name)} (la guía queda guardada)"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="lb-back-t">${esc(back.name)}</span></a>
      <button type="button" class="lb-icon" data-es="side" aria-label="Temas" title="Temas">☰</button>
      ${G.readonly || G.shared ? '' : `<button type="button" class="lb-share" data-es="share-open" title="Quién ve esta guía y su enlace"><span aria-hidden="true">${VIS_INFO[visNow()].icon}</span> Compartir</button>`}
      ${G.viewing || !voz.supported() ? '' : '<button type="button" class="lb-icon lb-listen-open" data-es="listen" aria-label="Escuchar la guía" title="Escuchar la guía (experimental)">🎧</button>'}
      <span class="lb-title no-i18n">${esc(G.title)}</span>
      ${of ? '<span class="lb-progress" role="img" aria-label="Hasta dónde llegaste y lo que entendiste"><i class="pos"></i><i class="got"></i></span><span class="lb-progress-n"></span>' : '<span class="lb-sp"></span>'}
      <details class="lb-more"><summary class="lb-icon" aria-label="Más opciones" aria-haspopup="menu" title="Más opciones">⋯</summary>${menuHTML()}</details>
    </header>
    <aside class="lb-side no-i18n" hidden><p class="lb-side-h">Temas <button type="button" class="lb-icon" data-es="side" aria-label="Cerrar">×</button></p>
      <ol>${G.outline.temas.map((t, i) => `<li><a href="#lb-${esc(t.id)}" data-es="go" data-lb-tema="${esc(t.id)}" class="${isGot(t.id) ? 'read' : ''}"><span class="lb-n">${i + 1}</span>${esc(t.titulo)}</a>
        ${G.topics[t.id] ? `<ol>${t.secciones.filter((s) => G.topics[t.id].secciones.some((x) => x.id === s.id)).map((s) => `<li><a href="#lb-${esc(s.id)}" data-es="go">${esc(s.titulo)}</a></li>`).join('')}</ol>` : ''}</li>`).join('')}
        ${isHTML() ? '' : '<li><a href="#lb-final" data-es="go"><span class="lb-n">✓</span>Simulacro y tarjetas</a></li>'}</ol></aside>`;
}

// The ⋯ menu (his words, 2026-11-30: «HAZ UN BUEN MENU SIGUIENDO BUENOS ESTANDARES DE UX UI»). A menu as people know
// it from any editor: one line per action, an icon and a verb, no explanations; groups split by a line, most used
// first (share, then the history, then downloading); what has choices opens them in place with a «›» (Descargar → the
// format; Apariencia, folded, since few change it); the current state at the right in grey (Compartir · Solo tú).
// Keyboard: it opens on its first item, arrows move, Esc closes it and returns to ⋯ (role menu / menuitem).
// «Pedir un cambio a tu IA» is the floating button at the bottom and the way back the «‹» at the top left.
const ICON = {
  share: '<path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
  group: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.6a3.2 3.2 0 0 1 0 6.3M18 14.3c1.8.8 3 2.6 3 5.7"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  look: '<path d="M4 20 10 4h1l6 16M6.5 14h8"/><path d="M17.5 20c2 0 3-1.2 3-3s-3-5-3-5-3 3.2-3 5 1 3 3 3z"/>',
};
const icon = (k) => `<svg class="lb-mi-ic" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
function menuHTML() {
  const chips = (es, list, now) => list.map(([v, n]) => `<button type="button" class="lb-chip ${now === v ? 'on' : ''}" data-es="${es}" data-v="${v}" aria-pressed="${now === v}">${n}</button>`).join('');
  const row = (label, body) => `<div class="lb-row"><span>${label}</span><div class="lb-chips">${body}</div></div>`;
  const mi = (attr, ic, name, right = '') => `<button type="button" role="menuitem" class="lb-mi" ${attr}>${ic ? icon(ic) : '<span class="lb-mi-ic"></span>'}<span class="lb-mi-t">${name}</span>${right ? `<span class="lb-mi-r">${right}</span>` : ''}</button>`;
  const sub = (ic, name, body) => `<details class="lb-sub"><summary role="menuitem" aria-haspopup="true" class="lb-mi">${icon(ic)}<span class="lb-mi-t">${name}</span><span class="lb-mi-r lb-chev" aria-hidden="true">›</span></summary><div class="lb-subbody" role="group">${body}</div></details>`;
  const groups = [
    [G.readonly || G.shared ? '' : mi('data-es="share-open"', 'share', 'Compartir…', VIS_INFO[visNow()].name),
      isTrabajo() && G.owner === uid() && groupOf(G.id) ? mi('data-tj="invite"', 'group', 'Invitar a tu grupo…') : ''],
    [G.shared ? '' : mi('data-es="hist-open"', 'history', 'Historial de versiones'),
      !G.readonly && canUndo() ? mi('data-es="undo"', 'undo', 'Deshacer el último cambio') : '',
      G.readonly || G.shared || G.viewing ? '' : mi('data-es="collect-open"', 'download', 'Recoger lo que hizo tu IA…')],
    [sub('download', 'Descargar', `${mi('data-es="export-html"', '', 'Página web', '.html')}${mi('data-es="export-pdf"', '', 'PDF', '.pdf')}`)],
    [sub('look', 'Apariencia', `
      ${isHTML() ? row('Página', chips('modo', [['studium', 'Adaptada a Studium'], ['tal-cual', 'Tal cual']], modoOf())) : ''}
      ${row('Tema', chips('theme', [['', 'Auto'], ['light', 'Claro'], ['dark', 'Oscuro']], themeNow()))}
      ${row('Letra', '<button type="button" class="lb-chip" data-es="size" data-v="-1" aria-label="Letra más pequeña">A−</button><button type="button" class="lb-chip" data-es="size" data-v="1" aria-label="Letra más grande">A+</button>')}
      ${row('Ancho', chips('width', [['amplio', 'Amplio'], ['columna', 'Columna']], widthNow()))}
      ${isTrabajo() && myLetter() ? row(`Pasos (eres la Persona ${myLetter()})`, chips('solo', [['', 'Todos'], ['1', 'Solo los míos']], soloNow())) : ''}
      ${isHTML() ? '' : tplRowHTML()}`)],
  ].map((g) => g.join('')).filter(Boolean);
  return `<div class="lb-menu" role="menu" aria-label="Opciones de la guía">${groups.join('<hr class="lb-msep" role="separator">')}</div>`;
}

/* ---------- the guide's look: templates (plantillas.js) ---------- */
// The owner's choice is the guide's (saved with it and carried to the shared copy, with a student's CSS when it is
// theirs); a reader's choice stays on their device. A guide in HTML keeps its own look inside its frame.
// «Solo los míos»: a trabajo's member reads only the steps of their part (kept on this device).
const SOLO = 'studium-lb-solo';
const soloNow = () => (isTrabajo() && myLetter() && local(SOLO)[G?.id] ? '1' : '');
const TPLK = 'studium-lb-plantilla';
let tplMine = [];
const isOwner = () => G?.owner === uid() && !G?.shared;
function plantillaNow() {
  const here = isOwner() ? '' : local(TPLK)[G?.id];
  const k = here || G?.prefs?.plantilla || 'libro';
  return TPL.BUILTIN[k] || tplMine.some((t) => t.key === k) || (k === G?.prefs?.plantilla && G?.estilo) ? k : 'libro';
}
const estiloOf = (k) => tplMine.find((t) => t.key === k)?.css ?? (k === G?.prefs?.plantilla ? G?.estilo ?? '' : '');
function applyPlantilla() {
  const app = $('.lb-app', root());
  const k = plantillaNow();
  if (app) app.dataset.plantilla = k;
  return TPL.apply(k, estiloOf(k));
}
function tplRowHTML() {
  const now = plantillaNow();
  const chip = (k, name, cls = '') => `<button type="button" class="lb-chip ${cls} ${now === k ? 'on' : ''}" data-es="tpl" data-v="${esc(k)}" aria-pressed="${now === k}">${esc(name)}</button>`;
  const shared = !isOwner() && G?.estilo && G?.prefs?.plantilla?.startsWith('u-') && !tplMine.some((t) => t.key === G.prefs.plantilla) ? chip(G.prefs.plantilla, 'La de la guía', 'mine') : '';
  return `<div class="lb-row lb-tplrow"><span>Plantilla</span><div class="lb-chips">${Object.entries(TPL.BUILTIN).map(([k, v]) => chip(k, v.name)).join('')}${tplMine.map((t) => chip(t.key, t.name, 'mine')).join('')}${shared}</div>
    <p class="lb-tplmore">¿Tu propio estilo? <button type="button" class="lb-link" data-es="tpl-bring" title="Un archivo .css con tus colores y letras: Studium lo limpia y lo usa solo dentro de la guía">Traer mi plantilla…</button> · <button type="button" class="lb-link" data-es="tpl-base" title="El archivo de partida, con cada variable explicada">Descargar la base</button></p>
    <input type="file" accept=".css,text/css" data-es-file="tpl" hidden></div>`;
}
async function setPlantilla(k) {
  if (!isOwner()) { keepLocal(TPLK, G.id, k); applyPlantilla(); return; }
  G.prefs = { ...G.prefs, plantilla: k };
  G.estilo = k.startsWith('u-') ? estiloOf(k) : '';
  applyPlantilla();
  await setDoc(tRef(G.id), { prefs: G.prefs, updated: serverTimestamp() }, { merge: true });
  if (sharedNow()) await setVisibility(G.prefs.visibility);
}
async function bringPlantilla(file) {
  if (!file) return null;
  const text = await file.text();
  const saved = await TPL.saveTemplate(file.name.replace(/\.css$/i, ''), text);
  tplMine = await TPL.myTemplates(true);
  await setPlantilla(saved.key);
  return saved;
}

/* ---------- reactions (his words, 2026-11-30: «si algo te gustó o te sirvió puedes mandar un corazoncito») ---------- */
// At the end of a shared guide: a reader thanks it with the same four reactions as Guías; the owner sees how many it
// got and chooses whether the number shows (in Guías' list and on the guide). Never on a private guide.
const sharedNow = () => ['link', 'public'].includes(G?.prefs?.visibility);
const countsShown = () => G?.prefs?.reacciones !== false;
function reactionsHTML() {
  if (!G || G.viewing || !sharedNow()) return '';
  if (G.owner !== uid()) {
    return `<section class="lb-reac no-export" aria-label="Reacciones"><h2>¿Te sirvió esta guía?</h2>
      <p class="lb-mut">Agradécele a ${G.ownerName ? `<b class="no-i18n">${esc(G.ownerName)}</b>` : 'quien la escribió'} con una reacción. Puedes quitarla cuando quieras.</p>${kudosBox(G.id, { counts: countsShown() })}</section>`;
  }
  return `<section class="lb-reac no-export" aria-label="Reacciones"><h2>Lo que dicen quienes la leen</h2>${kudosTally(G.id)}
      <label class="lb-reac-opt"><input type="checkbox" data-es="reac" ${countsShown() ? 'checked' : ''}> Mostrar cuántas reacciones tiene, en Guías y en la guía</label>
      <p class="lb-mut">${countsShown() ? 'Los demás ven el número junto a cada reacción.' : 'Los demás pueden reaccionar, pero no ven el número; tú sí.'}</p></section>`;
}
function paintReactions() { const box = root()?.querySelector('.lb-reac'); if (box) box.outerHTML = reactionsHTML(); }
async function setReactions(on) {
  G.prefs = { ...G.prefs, reacciones: on };
  await setDoc(tRef(G.id), { prefs: G.prefs, updated: serverTimestamp() }, { merge: true });
  if (sharedNow()) await setDoc(doc(db, 'publicas', G.id), { reacciones: on, updated: serverTimestamp() }, { merge: true });
}

function paint() {
  if (!G) return;
  if (isTrabajo() && myRead()) G.read = myRead();
  const r = root();
  scenes.clear();
  figs.clear();
  if (!G.outline) { r.innerHTML = `<div class="lb-app" ${themeNow() ? `data-theme="${themeNow()}"` : ''} data-width="${widthNow()}" style="--lb-size:${16 + sizeNow()}px"><header class="lb-top">${backLink()}<span class="lb-title no-i18n">${esc(G.title)}</span><span class="lb-sp"></span></header><main class="lb-book">${unwritten()}</main>${isTrabajo() ? groupHTML({ temas: [] }, { reunion: false }) : ''}</div>`; return; }
  prepareTerms();
  r.innerHTML = `<div class="lb-app" ${themeNow() ? `data-theme="${themeNow()}"` : ''} data-width="${widthNow()}" data-plantilla="${esc(isHTML() ? 'libro' : plantillaNow())}" ${soloNow() ? 'data-solo="1"' : ''} style="--lb-size:${16 + sizeNow()}px">${topbar()}${isHTML() ? `<main class="lb-book lb-htmlbook no-i18n" data-modo="${esc(modoOf())}">${htmlBookHTML()}</main>` : `<main class="lb-book no-i18n">${viewingHTML()}${opening()}${G.outline.temas.map(topicHTML).join('')}${finalHTML()}</main>`}${isTrabajo() && !G.viewing && !isHTML() ? groupHTML(G.outline) : ''}${reactionsHTML()}
    ${G.readonly ? '' : '<button type="button" class="lb-ask" data-es="ask-open">Pedir un cambio a tu IA</button>'}${G.readonly ? '' : askPanel()}${G.shared ? '' : historyHTML()}</div>`;
  position = where(); // never the place of the guide open before
  if (!isHTML()) applyPlantilla(); else TPL.apply('libro');
  paintProgress();
  if (isHTML()) { watchReading(); if (L$) paintListen(); return; }
  for (const fig of r.querySelectorAll('figure.escena')) { const e = scenes.get(fig.dataset.escena); try { if (e) escenaShow(fig, e, sceneAt.get(fig.dataset.escena) ?? -1); } catch (err) { console.warn('escena', err); } }
  drawDiagrams();
  drawFigures();
  drawImages();
  drawMath();
  watchReading();
  if (L$) paintListen();
}
/* ---------- a guide brought as one HTML page (guia-html.js, guia.html) ---------- */
// The page runs whole in its own frame; Studium's reader is around it: the top bar, the index, the green bar, «Lo
// entendí», the history and «Pedir un cambio». The person chooses how it looks: adapted to Studium or as it came.
const GUIA = import.meta.url.replace(/\/assets\/.*$/, '/guia.html');
const isHTML = () => G?.outline?.formato === 'html';
const modoOf = () => G.outline.modo || (G.readonly ? 'studium' : '');
function htmlChoiceHTML() {
  return `<section class="lb-open lb-choose"><p class="lb-kicker">Tu guía, tal como la trajiste</p><h1>${esc(G.outline.titulo || G.title)}</h1>
      <p>Studium la abre completa, con todo lo que hace (sus gráficas, sus animaciones, sus preguntas). ¿Cómo quieres verla? Puedes cambiarlo cuando quieras en ⋯.</p>
      <div class="lb-modes">
        <button type="button" class="lb-mode" data-es="modo" data-v="studium"><b>Adaptada a Studium</b><span>Con la letra, los colores y el tema claro u oscuro de Studium; su índice pasa al ☰ de arriba, la barra verde sigue tu lectura y cada tema termina con «Lo entendí».</span><em>Recomendada</em></button>
        <button type="button" class="lb-mode" data-es="modo" data-v="tal-cual"><b>Tal cual</b><span>Exactamente como está el archivo, con su propio diseño e índice. Studium solo pone la barra de arriba, el historial y «Pedir un cambio».</span></button>
      </div>
      <p class="lb-mut">Ninguna de las dos le pide nada a una IA: no gasta cuota.</p></section>`;
}
function htmlBookHTML() {
  if (!modoOf()) return htmlChoiceHTML();
  return `${viewingHTML()}${noticeHTML()}${pendingHTML()}<div class="lb-htmlwrap" data-modo="${esc(modoOf())}"><iframe class="lb-htmlframe" title="${esc(G.outline.titulo || G.title)}" sandbox="allow-scripts allow-popups allow-modals allow-downloads allow-pointer-lock" src="${esc(GUIA)}" loading="eager"></iframe></div><div class="lb-htmlerr" hidden></div>`;
}
// What the frame needs to look like Studium: the reader's own colors, letters and measure, and what you understood.
function htmlSet() {
  const app = $('.lb-app', root());
  const cs = app ? getComputedStyle(app) : null;
  const v = (k) => cs?.getPropertyValue(k).trim() ?? '';
  const ink = v('--lb-ink');
  const got = {};
  G.outline.temas.forEach((t, i) => { if (isGot(t.id)) got[i] = true; });
  return {
    modo: modoOf(), got, dark: (app?.dataset.theme || '') === 'dark' || (!app?.dataset.theme && document.documentElement.dataset.theme === 'dark') || (!!ink && parseInt(ink.replace('#', '').slice(0, 2), 16) > 160),
    vars: { '--st-bg': v('--lb-bg'), '--st-paper': v('--lb-paper'), '--st-ink': ink, '--st-mut': v('--lb-mut'), '--st-line': v('--lb-line'), '--st-accent': v('--lb-accent'), '--st-good': v('--lb-good') || '#22b573', '--st-soft': `color-mix(in oklab, ${ink || '#000'} 6%, transparent)`, '--st-size': `${17 + sizeNow()}px`, '--st-width': widthNow() === 'columna' ? '760px' : 'min(1240px, 92vw)' },
  };
}
let htmlErrors = [];
function htmlFrame() { return $('.lb-htmlframe', root()); }
function htmlGo(y) {
  const f = htmlFrame(); const sc = scroller();
  if (!f || !sc) return;
  sc.scrollTo({ top: f.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop + y - 74, behavior: 'smooth' });
}
// «#lb-T2» or «#lb-T2.3» of Studium's index, as a place of the page.
function htmlPlace(id) {
  const m = /^lb-T(\d+)(?:\.(\d+))?$/.exec(id);
  const t = m && G.htmlMap?.[Number(m[1]) - 1];
  if (!t) return null;
  return m[2] ? t.secciones[Number(m[2]) - 1]?.y ?? t.y : t.y;
}
function htmlWhere() {
  const f = htmlFrame();
  if (!f) return 0;
  const r = f.getBoundingClientRect();
  const line = innerHeight * 0.35;
  const ys = (G.htmlMap ?? []).filter((t, i) => !G.outline.temas[i]?.extra).flatMap((t) => (t.secciones.length ? t.secciones.map((s) => s.y) : [t.y]));
  if (!ys.length) return Math.max(0, Math.min(1, (line - r.top) / Math.max(1, r.height)));
  return ys.filter((y) => r.top + y < line).length / ys.length;
}
addEventListener('message', (e) => {
  const f = htmlFrame();
  if (!f || e.source !== f.contentWindow || !e.data || typeof e.data !== 'object') return;
  const d = e.data;
  if (d.studiumFrame === 'guia') { htmlErrors = []; f.contentWindow.postMessage({ studiumGuia: G.html ?? '', set: htmlSet() }, '*'); return; }
  if (typeof d.studiumGuiaH === 'number') { f.style.height = `${Math.max(200, d.studiumGuiaH)}px`; return; }
  if (Array.isArray(d.studiumGuiaMap)) { G.htmlMap = d.studiumGuiaMap; position = where(); paintProgress(); return; }
  if (Array.isArray(d.studiumGuiaGot)) { const t = G.outline.temas[d.studiumGuiaGot[0]]; if (t && canMark()) setGot(t.id, !!d.studiumGuiaGot[1]); return; }
  if (typeof d.studiumGuiaGo === 'number') { htmlGo(d.studiumGuiaGo); return; }
  if (d.studiumGuiaErr) {
    // What the page itself reports as broken is shown, never hidden (his rule).
    htmlErrors.push(String(d.studiumGuiaErr).slice(0, 300));
    const box = $('.lb-htmlerr', root());
    if (box) { box.hidden = false; box.innerHTML = `<details><summary>La página avisó ${htmlErrors.length === 1 ? 'un error' : `${htmlErrors.length} errores`} al abrirse</summary><ul>${htmlErrors.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`; }
  }
});
// Changing how it looks is a version of its own (cheap: only the outline changes), so it is undone like any other.
async function setModo(modo) {
  if (!['studium', 'tal-cual'].includes(modo) || G.readonly) return;
  if (G.outline.modo === modo) return;
  await save({ outline: { ...G.stored.outline, modo }, hitos: G.stored.hitos }, { tipo: 'adaptar', etiqueta: modo === 'studium' ? 'La guía se ve adaptada a Studium' : 'La guía se ve tal cual la trajiste' }, { exact: true });
}
// «Pedir un cambio» on a page: Claude Code gets the page as a file and edits only what changes (sending the whole page
// in the request, to any AI, would spend a lot of quota for nothing).
const htmlPrompt = (note) => `Eres el editor de una guía de estudio que es UNA página HTML completa: está en guia.html, en la carpeta de lo que Studium te mandó.
El estudiante pide este cambio, con sus palabras (aplícalo en toda la guía donde corresponda, no solo donde lo señala):
${String(note).slice(0, 30000)}

Cómo trabajar, gastando lo mínimo:
- Copia guia.html a salida/guia.html y EDITA esa copia solo donde cambia (no la reescribas entera ni la leas entera si no hace falta: busca las partes).
- Mantén todo lo que funciona: sus estilos, sus scripts, sus gráficas interactivas, sus ids. Los temas son sus <h2> (dentro de <main>) y las secciones sus <h3>: Studium arma su índice con ellos.
- No cambies, muevas ni borres los archivos del estudiante.
- Cuando termines, escribe salida/LISTO. Responde solo «Listo».`;

// The theme, the letter and the width of a page change in place: the page is told, never loaded again (it would lose
// your place and what its widgets were showing).
function restyle() {
  const f = isHTML() ? htmlFrame() : null;
  const app = $('.lb-app', root());
  if (!f || !app) { repaint(); return; }
  if (themeNow()) app.dataset.theme = themeNow(); else delete app.dataset.theme;
  app.dataset.width = widthNow();
  app.style.setProperty('--lb-size', `${16 + sizeNow()}px`);
  for (const c of app.querySelectorAll('[data-es="theme"]')) c.classList.toggle('on', c.dataset.v === themeNow());
  for (const c of app.querySelectorAll('[data-es="width"]')) c.classList.toggle('on', c.dataset.v === widthNow());
  f.contentWindow.postMessage({ studiumGuiaSet: htmlSet() }, '*');
}
export function repaintBook() { if (G && isOpen()) repaint(); }
function repaint() { const sc = scroller(); const y = sc?.scrollTop ?? window.scrollY; paint(); if (sc) sc.scrollTop = y; else window.scrollTo(0, y); }
function unwritten() {
  if (G.readonly) return '<section class="lb-open"><h1>Esta guía todavía no está escrita</h1></section>';
  return `<section class="lb-open"><p class="lb-kicker">${esc(G.course)}</p><h1>${esc(G.title)}</h1>
      ${isTrabajo() ? '<p>Tu IA lee el enunciado y escribe la guía de solución como un libro: por etapas, cada paso con quién lo hace, qué hacer y por qué, y al final la defensa.</p>' : ''}<p ${isTrabajo() ? 'hidden' : ''}>${G.prefs?.sinMaterial ? 'Sin material: tu IA la escribe con lo que sabe del tema,' : 'Tu IA lee tu material y escribe la guía'} por temas, como un libro: cada concepto explicado, ejemplos resueltos juntos y preguntas como las de la evaluación, para responder ahí mismo.</p>
      ${isTrabajo() ? askedHTML() : ''}
      <div class="lb-card">${runHTML()}<p>${ai.ready() ? '<button type="button" class="lb-btn primary" data-es="write">Escribir la guía</button>' : '<a class="lb-btn primary" href="#/ajustes">Conectar una IA</a>'}</p><div data-live></div></div>${COLLECT_LINE}${isTrabajo() && groupOf(G.id) && G.owner === uid() ? `<p><button type="button" class="lb-link" data-tj="edit-questions" data-at="ai">Volver a las preguntas del trabajo</button></p>${askedOf() ? '' : '<details class="lb-fold tj-askfriend" data-askfriend-box><summary>¿Se te acabó la cuota de tu IA? Pide a un amigo que la escriba</summary><div data-askfriend>Cargando tus amigos…</div></details>'}` : ''}</section>`;
}

/* ---------- figures: the AI's own, the material's pictures, Mermaid and formulas ---------- */
// The figures the AI draws as pages of their own (block «figura»): each in figura.html, sandboxed, as tall as it needs;
// an error inside is shown under it. From the mount's root, not from this file (a release moves the assets).
const FIGURA = import.meta.url.replace(/\/assets\/.*$/, '/figura.html');
const figs = new Map();
let figWired = false;
function drawFigures() {
  if (!figWired) {
    figWired = true;
    addEventListener('message', (ev) => {
      const frame = [...(root()?.querySelectorAll('iframe[data-figura]') ?? [])].find((f) => f.contentWindow === ev.source);
      if (!frame) return;
      const d = ev.data ?? {};
      if (d.studiumFrame === 'ready') frame.contentWindow.postMessage({ studiumFigura: figs.get(frame.dataset.figura) ?? '', theme: themeNow() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') }, '*');
      if (typeof d.studiumFiguraH === 'number' && d.studiumFiguraH > 0) frame.style.height = `${d.studiumFiguraH}px`;
      if (d.studiumFiguraErr) { const p = frame.parentElement.querySelector('.lb-fig-err'); if (p) { p.hidden = false; p.textContent = `Esta figura tuvo un error al dibujarse: ${d.studiumFiguraErr}`; } }
    });
  }
  for (const f of root().querySelectorAll('iframe[data-figura]:not([src])')) f.src = `${FIGURA}?k=${encodeURIComponent(f.dataset.figura)}`;
}
// A picture or a page of the student's own material (block «imagen»): from the files kept on this device with the
// guide, or a web address; when it is not here, the page says so.
async function drawImages() {
  const slots = [...root().querySelectorAll('[data-imagen]')];
  if (!slots.length) return;
  const files = await filesOf(G.id).catch(() => []);
  const low = (x) => String(x ?? '').toLowerCase().split(/[\\/]/).pop();
  for (const fig of slots) {
    const b = blockAt(fig.dataset.imagen);
    const slot = fig.querySelector('[data-img-slot]');
    if (!b || !slot) continue;
    try {
      if (/^(https?:|data:image\/)/i.test(b.src)) { slot.outerHTML = `<img src="${esc(b.src)}" alt="${esc(b.titulo || b.archivo)}">`; continue; }
      const want = low(b.archivo);
      const f = files.find((x) => low(x.name) === want) ?? files.find((x) => low(x.name).replace(/\.[^.]+$/, '') === want.replace(/\.[^.]+$/, '')) ?? files.find((x) => low(x.name).includes(want.replace(/\.[^.]+$/, '')));
      if (!f || typeof f.data !== 'string') { slot.outerHTML = `<p class="lb-fig-err">La imagen «${esc(b.archivo)}»${b.pagina ? ` (página ${b.pagina})` : ''} es de tu material, pero ese archivo no está guardado en este navegador${G.readonly ? '' : ' (tu IA lo leyó de tu carpeta)'}: aquí no se puede mostrar.</p>`; continue; }
      if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        const canvas = await pdfPageCanvas(bytes, b.pagina || 1);
        canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', b.titulo || `${f.name}, página ${b.pagina || 1}`);
        slot.replaceWith(canvas);
      } else slot.outerHTML = `<img src="data:${esc(f.type || 'image/png')};base64,${f.data}" alt="${esc(b.titulo || f.name)}">`;
    } catch (e) { slot.outerHTML = `<p class="lb-fig-err">No se pudo mostrar «${esc(b.archivo)}»: ${esc(e?.message ?? e)}.</p>`; }
  }
}
let mermaidLib = null;
async function drawDiagrams() {
  const nodes = [...root().querySelectorAll('pre.mermaid:not([data-processed])')];
  if (!nodes.length) return;
  try {
    await document.fonts?.ready;
    mermaidLib ??= import('https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs').then((m) => { m.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' }); return m.default; });
    const mermaid = await mermaidLib;
    const ok = [];
    const failed = (n, why) => { const f = n.closest('figure'); if (f) f.outerHTML = `<div class="lb-aviso"><p><b>Este diagrama no se pudo dibujar</b> (${esc(why)}). Lo que escribió tu IA:</p><pre>${esc(n.textContent)}</pre></div>`; };
    for (const n of nodes) { try { await mermaid.parse(n.textContent); ok.push(n); } catch (e) { failed(n, String(e?.message ?? e).split('\n')[0] || 'Mermaid no lo entiende'); } }
    if (ok.length) await mermaid.run({ nodes: ok, suppressErrors: true });
  } catch (e) { for (const n of nodes) { const f = n.closest('figure'); if (f && !f.querySelector('svg')) f.insertAdjacentHTML('beforeend', `<p class="lb-fig-err">No se pudo cargar el dibujador de diagramas (${esc(e?.message ?? e)}): se muestra su texto.</p>`); } }
}
let katexLib = null;
async function drawMath() {
  const app = root().querySelector('.lb-book');
  if (!app || !/\$[^$\s]/.test(app.textContent)) return;
  try {
    katexLib ??= (async () => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css'; document.head.append(css);
      await import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs').then((m) => { window.katex = m.default; });
      return (await import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.mjs')).default;
    })();
    (await katexLib)(app, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }], ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'input'], throwOnError: false, trust: false });
  } catch { /* the formulas stay as text */ }
}

/* ---------- the AI: writing, and «Pedir un cambio a tu IA» ---------- */
// The Claude Code session that wrote the guide, kept in the guide itself (so it follows the person to any address and
// device) and on this device (the key Trabajos used, for the guides written before).
const SESS = 'studium-tj-sessions';
const FOLDERS = 'studium-tj-folders';
const CONT = 'studium-tj-continue';
const FIRST = 'studium-lb-first';
const local = (k) => { try { return JSON.parse(localStorage.getItem(k) ?? '{}'); } catch { return {}; } };
const keepLocal = (k, id, v) => { try { const m = local(k); if (v == null) delete m[id]; else m[id] = v; localStorage.setItem(k, JSON.stringify(m)); } catch { /* this time only */ } };
const sessionOf = () => G.session || local(SESS)[G.id] || '';
const contOn = () => local(CONT)[G.id] !== false;
const firstOn = () => { try { return localStorage.getItem(FIRST) !== 'off'; } catch { return true; } };
async function keepSession(id) {
  if (!id || id === G.session) return;
  G.session = id;
  keepLocal(SESS, G.id, id);
  if (G.owner === uid()) await setDoc(tRef(G.id), { session: id, updated: serverTimestamp() }, { merge: true }).catch((e) => console.warn('session', e));
}
const claude = () => ai.choice('solution').provider === 'bridge:claude';
// The folder lent to the bridge for this guide, while it is still lent.
const lentFolder = () => { const id = local(FOLDERS)[G.id]; return id ? (ai.bridgeOf()?.folders ?? []).find((f) => f.id === id && !f.expired && f.exists !== false) ?? null : null; };
async function lendFolder(here) {
  const f = await ai.pickBridgeFolder('write', { hours: 8, here });
  keepLocal(FOLDERS, G.id, f.id);
  return f;
}
// What happens with the bridge, said whenever it matters and it is not working here (his words: never offer another AI
// in silence; every «what if» of the bridge says what happened and what to do).
function bridgeNote(always = false) {
  const st = ai.bridgeLive()?.state ?? '';
  if (!st || st === 'ok' || st === 'checking') return '';
  if (!always && st === 'unpaired' && !sessionOf() && !ai.bridgeOf()?.token) return '';
  const cmd = `<code>${esc(ai.bridgeCommand())}</code> <button type="button" class="lb-link" data-es="copy" data-text="${esc(ai.bridgeCommand())}">copiar</button>`;
  const say = {
    unpaired: `El puente no está enlazado en esta dirección (${esc(location.host)}), así que aquí no aparece tu Claude Code. Abre en este navegador el enlace que muestra la ventana del puente, o pega su código en <a href="#/ajustes">Ajustes → Tu IA → El puente</a>.`,
    closed: `El puente no responde en esta computadora: está cerrado. Ábrelo en la carpeta donde lo guardaste con ${cmd}.`,
    origin: `El puente está abierto, pero para otra dirección. Ciérralo (Ctrl+C en su ventana) y ábrelo con ${cmd}.`,
    old: `Está abierta una versión anterior del puente; esta página necesita la ${esc(ai.BRIDGE_VERSION)}: <a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">descárgala</a> y ábrela con ${cmd}.`,
    code: 'El puente responde, pero con otro código de enlace: pega el código que muestra su ventana ahora en <a href="#/ajustes">Ajustes → Tu IA → El puente</a>.',
    noclaude: 'El puente responde, pero Claude Code no está listo en esta computadora: abre una terminal, escribe <code>claude</code> e inicia sesión.',
  }[st];
  return say ? `<p class="lb-warn">${say} <button type="button" class="lb-link" data-es="bridge-check">Comprobar otra vez</button></p>` : '';
}
function runHTML() {
  if (!ai.ready()) return '<p class="lb-warn">Conecta una IA en <a href="#/ajustes">Ajustes</a> (la de Gemini es gratis) o abre el puente con tu Claude Code.</p>';
  // Where Claude Code works: the folder lent for this guide (a session is continued only from the folder it worked in).
  const lent = claude() ? lentFolder() : null;
  const here = claude() ? String(ai.bridgeOf()?.cwd ?? '') : '';
  const hereName = here && !/^[A-Za-z]:[\\/]?$|^[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]?$/i.test(here) ? here.split(/[\\/]/).filter(Boolean).pop() : '';
  const where = !claude() ? '' : lent
    ? `<p class="lb-check">Trabaja en tu carpeta <b>«${esc(lent.name)}»</b> <button type="button" class="lb-link" data-es="folder">cambiar</button></p>`
    : `<p class="lb-check"><span>Trabaja en una carpeta temporal.${sessionOf() ? ' Para seguir la sesión que escribió la guía, presta la carpeta donde la escribió:' : ''}</span> ${hereName ? `<button type="button" class="lb-link" data-es="folder" data-here="1">Trabajar en «${esc(hereName)}»</button> · ` : ''}<button type="button" class="lb-link" data-es="folder">${hereName ? 'otra carpeta…' : 'Elegir una carpeta…'}</button></p>`;
  // Word, PowerPoint and Excel files of the folder reach the AI only from bridge 1.13.2 on (Claude Code cannot open them).
  const office = claude() && lent && !ai.bridgeAtLeast('1.13.2')
    ? `<p class="lb-warn">Tu puente (versión ${esc(ai.bridgeOf()?.version ?? '?')}) no le pasa a tu IA los Word, PowerPoint y Excel de tu carpeta: Claude Code no los abre solo. Para que lea todo, <a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">descarga el puente ${esc(ai.BRIDGE_VERSION)}</a>, reemplaza el que tienes en tu carpeta, ciérralo (Ctrl+C en su ventana) y ábrelo otra vez con <code>${esc(ai.bridgeCommand())}</code> <button type="button" class="lb-link" data-es="copy" data-text="${esc(ai.bridgeCommand())}">copiar</button>. Tu enlace y tu sesión siguen igual.</p>` : '';
  return `<div class="lb-run">${bridgeNote()}${office}${ai.pickerHTML('solution')}${where}
    ${claude() ? `<label class="lb-check"><input type="checkbox" data-es-watch ${ai.watchTerminal() ? 'checked' : ''}> Ver a Claude Code trabajar en su ventana</label>` : ''}
    ${claude() && sessionOf() ? `<label class="lb-check"><input type="checkbox" data-es-cont ${contOn() ? 'checked' : ''}> Seguir la sesión de Claude Code que escribió esta guía <small>recuerda todo lo que leyó e hizo</small></label>` : ''}</div>`;
}
// Two uses, one panel: a new change, or «Seguir con el resto» of a change seen first in one topic. The second never
// starts on its own (his words, 2026-11-29: it must open the settings first, so he chooses the AI and whether it
// continues the same Claude Code session; he did not want the same context).
function askPanel(mode = 'change') {
  const rest = mode === 'rest' && G.rest ? G.rest : null;
  const i = rest ? G.outline.temas.findIndex((t) => t.id === rest.modelo) : -1;
  const left = rest ? waiting() : 0;
  return `<div class="lb-askpanel" hidden><form data-es-form data-mode="${rest ? 'rest' : 'change'}">
      <h3>${rest ? 'Seguir con el resto' : 'Pedir un cambio a tu IA'} <button type="button" class="lb-icon lb-min" data-es="ask-hide" aria-label="Ocultar; tu IA sigue trabajando" title="Ocultar (Esc); tu IA sigue trabajando">–</button></h3>
      ${rest
    ? `<p class="lb-mut">Tu IA reescribe ${left === 1 ? 'el otro tema' : `los otros ${left} temas`} como ${i >= 0 ? `el tema ${i + 1}, «${esc(G.outline.temas[i].titulo)}»` : 'el tema que leíste'}, con estos cambios. Si al leerlo viste algo más, añádelo.</p>`
    : '<p class="lb-mut">Dile qué está mal o qué quieres distinto, con tus palabras y tan largo como haga falta. Tu IA lo aplica a <b>toda la guía</b>, no solo donde lo señalas, y aprende de tu corrección para las próximas guías.</p>'}
      <textarea name="note" rows="8" maxlength="30000" placeholder="Por ejemplo: qué sobra, qué no se entiende, qué gráfica no sirve, cómo la quieres…">${rest ? esc(rest.nota) : ''}</textarea>
      ${rest ? '' : isHTML() ? '<p class="lb-mut">Tu guía es una página HTML: Claude Code, por el puente, la recibe como archivo y edita solo lo que cambia, sin que se mande entera (gasta mucho menos). El resultado es una versión nueva; la anterior queda en el historial.</p>' : `<label class="lb-check"><input type="checkbox" name="first" ${firstOn() ? 'checked' : ''}> Primero rehaz un tema y muéstramelo; si me gusta, sigue con el resto</label>`}
      ${runHTML()}
      ${rest ? '' : COLLECT_LINE}
      <p class="lb-btns"><button type="submit" class="lb-btn primary">${rest ? 'Seguir con el resto' : 'Pedir el cambio'}</button><button type="button" class="lb-btn" data-es="ask-close">Cancelar</button></p>
      <div data-live></div></form></div>`;
}
// Opens the panel as a new change or as «Seguir con el resto»; while the AI works it is only shown again, never redrawn
// (that would drop what the AI is doing).
function openAsk(r, mode) {
  $('.lb-more', r)?.removeAttribute('open');
  // By default the change goes to the Claude Code session that wrote the guide (his words, 2026-11-28), when the
  // bridge answers: the choice is set to Claude Code and its options are drawn again.
  const toClaude = () => { if (sessionOf() && !claude() && ai.connected().includes('bridge:claude')) ai.setChoice('solution', { provider: 'bridge:claude', model: '', effort: '' }); };
  toClaude();
  let p = $('.lb-askpanel', r);
  if (!ctl && p) { p.outerHTML = askPanel(mode); p = $('.lb-askpanel', r); }
  p.hidden = false;
  if (!ctl) p.querySelector('textarea')?.focus();
  ai.checkBridge().then(() => ai.bridgeFolders().catch(() => {})).then(() => { if (ctl) return; toClaude(); for (const box of r.querySelectorAll('.lb-askpanel .lb-run')) box.outerHTML = runHTML(); }).catch(() => {});
}
// The decision on a topic rewritten first goes right after that topic, where it was just read (his report, 2026-11-29:
// at the top, before the topic, it was confusing: he pressed «Seguir con el resto» not knowing what it did). The top of
// the guide only says where it is.
// The topics still waiting for «Seguir con el resto».
const waiting = () => (G.rest?.todo ?? []).filter((id) => G.stored?.outline?.temas?.some((t) => t.id === id)).length;
function restPointerHTML() {
  if (!G.rest || G.readonly) return '';
  const i = G.outline.temas.findIndex((t) => t.id === G.rest.modelo);
  if (i < 0 || !G.topics[G.rest.modelo] || G.outline.temas[i].anterior) return pendingRestHTML(true);
  const n = waiting();
  return `<p class="lb-rest-note">Tu IA rehízo con tus cambios <a href="#lb-${esc(G.rest.modelo)}" data-es="go">el tema ${i + 1}, «${esc(G.outline.temas[i].titulo)}»</a>. Léelo: al final del tema decides si sigue igual con los demás.${n ? ` Mientras, ${n === 1 ? 'el otro tema se muestra' : `los otros ${n} temas se muestran`} como estaba${n === 1 ? '' : 'n'} antes, marcado${n === 1 ? '' : 's'}.` : ''}</p>`;
}
function pendingRestHTML(top = false) {
  if (!G.rest || G.readonly) return '';
  const model = G.outline.temas.find((t) => t.id === G.rest.modelo);
  const left = waiting();
  return `<div class="lb-rest"><p><b>Así queda con tus cambios.</b> ${top ? `Lee ${model ? `el tema «${esc(model.titulo)}»` : 'el tema reescrito'}` : 'Si te gusta este tema'}${left ? `${top ? ' y, si te gusta,' : ','} sigo con ${left === 1 ? 'el otro tema' : `los otros ${left} temas`} igual. Antes eliges con qué IA y si sigue la misma sesión.` : '.'}</p>
      <p class="lb-btns">${left ? '<button type="button" class="lb-btn primary" data-es="rest">Seguir con el resto</button>' : ''}${canUndo() ? '<button type="button" class="lb-btn" data-es="undo">Deshacer</button>' : ''}<button type="button" class="lb-btn" data-es="ask-open">Pedir otro cambio</button></p><div data-live></div></div>`;
}
// What the AI is doing, live.
function liveFeed(box) {
  if (!box) return {};
  // What the AI does, live (his words: «no muestra absolutamente nada»): the bridge sends its steps as a list of events
  // (GET /v1/progress: { events: [{ kind, target }] }, or { waiting } / { lost }). If nothing happens for a while, the
  // page says so and what to do, instead of a clock that runs forever.
  // Which AI works is said, so a request that went to another AI than the one expected is seen at once.
  const who = ai.label(ai.choice('solution'));
  box.innerHTML = `<div class="lb-live"><p class="lb-live-h"><span class="lb-dot"></span> <b>Tu IA trabaja</b> <span class="lb-mut">(${esc(who)})</span> <span class="lb-mut" data-live-t></span> <button type="button" class="lb-link" data-es="stop">Detener</button></p><p class="lb-mut" data-live-now>Enviando el pedido a tu IA…</p><ol class="lb-live-log"></ol><p class="lb-warn" data-live-quiet hidden></p></div>`;
  const started = Date.now();
  let last = Date.now();
  let heard = false; // anything at all from the AI: a step, characters written
  let lost = 0; // reads of the bridge's progress that failed in a row
  const now = (text) => { const el = box.querySelector('[data-live-now]'); if (el) el.textContent = text; };
  const t = setInterval(() => {
    const el = box.querySelector('[data-live-t]');
    if (!el) { clearInterval(t); return; }
    const s = Math.round((Date.now() - started) / 1000);
    el.textContent = s < 120 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    const fab = root()?.querySelector('.lb-ask');
    if (fab) { fab.classList.add('busy'); fab.textContent = `Tu IA trabaja · ${el.textContent}`; }
    const quiet = box.querySelector('[data-live-quiet]');
    const idle = (Date.now() - last) / 60000;
    if (quiet) {
      // Nothing from the AI yet after a minute, or the bridge no longer answers: said then, not after four minutes.
      if (lost >= 8) { quiet.hidden = false; quiet.textContent = 'El puente dejó de responder: tu IA no está recibiendo ni enviando nada. Pulsa «Detener», revisa la ventana del puente y vuelve a pedirlo.'; return; }
      if (!heard && s >= 60) { quiet.hidden = false; quiet.textContent = `Hace ${s} s que se envió el pedido y todavía no llega nada de tu IA. ${claude() ? 'Mira la ventana de Claude Code: si no se abrió o no muestra nada, pulsa «Detener».' : 'Si sigue así, pulsa «Detener» y prueba con otra IA.'}`; return; }
      quiet.hidden = idle < 4;
      quiet.textContent = `Tu IA no hace nada desde hace ${Math.floor(idle)} minutos. Mira su ventana: si dice que terminó, que no puede o que espera algo de ti, ciérrala o pulsa «Detener»; lo que ya escribió se puede recoger.`;
    }
  }, 1000);
  const WHAT = { Read: 'Lee', Write: 'Escribe', Edit: 'Edita', MultiEdit: 'Edita', Glob: 'Busca archivos', Grep: 'Busca en', Bash: 'Ejecuta', WebFetch: 'Abre', write: 'Escribe su respuesta', think: 'Piensa' };
  const add = (text) => { const ol = box.querySelector('.lb-live-log'); if (!ol || !text) return; const li = document.createElement('li'); li.textContent = text; ol.append(li); while (ol.children.length > 10) ol.firstChild.remove(); };
  let prev = '';
  return {
    onEvent: (p) => {
      if (p?.lost) { lost += 1; now('No se pudo leer el avance del puente.'); return; }
      lost = 0;
      if (p?.waiting) { now('Esperando su turno en el puente…'); return; }
      for (const e of p?.events ?? (p?.kind ? [p] : [])) {
        last = Date.now(); heard = true;
        const what = WHAT[e.kind] ?? e.kind;
        const line = `${what}${e.target ? ` ${String(e.target).split(/[\\/]/).slice(-2).join('/')}` : ''}`;
        if (line === prev && (e.kind === 'write' || e.kind === 'think')) continue;
        prev = line; add(line); now('Trabajando…');
      }
    },
    onProgress: (n) => { if (n > 0) { last = Date.now(); heard = true; now(`Escribiendo: ${n.toLocaleString('es')} caracteres…`); } else if (n < 0) now('Tu IA leyó el pedido y está pensando…'); },
    stop: () => { clearInterval(t); const fab = root()?.querySelector('.lb-ask'); if (fab) { fab.classList.remove('busy'); fab.textContent = 'Pedir un cambio a tu IA'; } },
  };
}
let ctl = null;
async function run(system, text, label, box, pend = null, extra = []) {
  await loadLearned();
  // The bridge is asked first: with it closed or not paired here, no clock starts (his report, 2026-11-29: «Tu IA
  // trabaja» counted over a minute with the bridge not connected).
  if (claude()) {
    const st = (await ai.checkBridge().catch(() => ({ state: 'closed' }))).state;
    if (st !== 'ok') {
      for (const b of root().querySelectorAll('.lb-run')) b.outerHTML = runHTML();
      throw Object.assign(new Error('El puente no está listo: no se envió nada a tu IA.'), { html: `No se envió nada a tu IA: ${bridgeNote(true).replace(/^<p class="lb-warn">|<\/p>$/g, '') || 'el puente no responde en esta computadora.'}` });
    }
  }
  const runId = ai.newRunId();
  if (pend && claude()) keepLocal(PENDING, G.id, { runId, label, at: Date.now(), ...pend });
  const feed = liveFeed(box);
  ctl = new AbortController();
  // The AI writes its answer as files in its own «salida» inside the lent folder: a folder lent «solo leer» left it
  // unable to (his report, 2026-11-28: «puedes solo leer», and it stopped). For a guide the folder is lent to read and
  // write files; the instructions say it writes only in «salida» and never changes the student's files.
  const lent = claude() ? lentFolder() : null;
  if (lent && lent.mode === 'read') await ai.changeBridgeFolder(lent.id, { mode: 'write' }).catch((e) => console.warn('folder mode', e));
  const folder = lent?.id ?? '';
  const cont = claude() && contOn() ? sessionOf() : '';
  try {
    // The files the person brought as they are (PDFs, pictures), kept on this device when the guide was created.
    const files = [...extra, ...(await filesOf(G.id).catch(() => []))];
    const r = await ai.run({ system, text, files, task: 'solution', label, folder, cont, runId, signal: ctl.signal, maxTokens: ai.longest(ai.choice('solution')), onEvent: feed.onEvent, onProgress: feed.onProgress });
    if (r.session) await keepSession(r.session);
    if (cont) ctx?.toast?.(r.continued ? 'Siguió la misma sesión de Claude Code que escribió la guía.' : (r.note || 'Claude Code empezó una sesión nueva.'));
    await logAI(label, r, system);
    return r;
  } finally { feed.stop?.(); ctl = null; }
}
async function logAI(step, r, system) {
  const entry = { at: new Date().toISOString(), task: 'solution', step, model: r.model, provider: r.way, prompt: String(system).slice(0, 20000) };
  const snap = await getDoc(tRef(G.id, 'ia', uid())).catch(() => null);
  const log = [...(snap?.exists() ? snap.data().log ?? [] : []), entry].slice(-40);
  await setDoc(tRef(G.id, 'ia', uid()), { log, updated: serverTimestamp() }).catch((e) => console.warn('ia log', e));
}
const madeBy = (r) => ({ provider: ['anthropic', 'openai', 'gemini'].includes(r.provider) ? r.provider : 'other', model: String(r.model ?? '').slice(0, 80), effort: ['', 'low', 'medium', 'high', 'xhigh'].includes(r.effort) ? r.effort : '' });
const material = () => `${isTrabajo() ? 'El enunciado del trabajo' : 'El material de estudio para'} «${G.title}»${G.course ? ` (${G.course})` : ''}:\n\n${G.statement}`;
const prefsFor = () => ({ ...G.prefs, ...(isTrabajo() ? { parts: G.parts || 1 } : {}), exam: G.title, when: G.deadline ? dateOf(G.deadline)?.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }) : '' });

/* ---------- saving: every change is a version (versiones.js) ---------- */
// The first change saved in a guide with no history yet keeps first how it was, read again from Firestore (never from
// what the page shows, which converts older guides and may leave things out).
async function ensureBase() {
  if (G.head && !G.drift) return;
  const tree = await V.stored(G.id);
  const now = await V.hashTree(tree);
  G.stored = tree; G.now = now;
  if (!tree.outline && !Object.keys(tree.hitos).length) return;
  // Only the pieces and the version are written: the guide already is this tree.
  const v = await V.commit(G.id, G.head, tree, { tipo: 'base', etiqueta: G.head ? 'La guía cambió fuera del historial (otra versión de Studium o una herramienta): así estaba' : 'Como estaba la guía antes de guardar su historial' }, { now });
  G.versions = [v, ...G.versions]; G.head = v; G.drift = false;
}
// The chapters that belong to the outline. Those of an older format, or of a topic the outline dropped, leave the
// working tree once nothing waits for them; they stay in the history.
function prune(next) {
  if (next.outline?.formato !== 'libro') return next;
  const ids = new Set(next.outline.temas.map((t) => t.id));
  // The listening script (G1) belongs to the guide too.
  return { outline: next.outline, hitos: Object.fromEntries(Object.entries(next.hitos).filter(([k]) => ids.has(k) || /^G\d{1,3}$/.test(k))) };
}
async function save(next, meta, { ai: by = null, pendiente = null, exact = false, padre = null, fusion = '' } = {}) {
  await ensureBase();
  const tree = pendiente || exact ? next : prune(next);
  // What leaves the guide is said, never in silence (his rule): it stays in the history.
  const gone = Object.keys(next.hitos).filter((k) => !(k in tree.hitos));
  const named = (G.outline?.temas ?? []).filter((t) => t.fuera || gone.includes(t.id)).map((t) => `«${t.titulo}»`);
  const older = gone.filter((k) => !/^Td{1,3}$/.test(k)).length;
  const left = gone.length ? `Salieron de la guía ${[named.length ? `${named.length === 1 ? 'el tema' : 'los temas'} ${named.join(', ')}, que el esquema nuevo ya no trae` : '', older ? `${named.length ? 'y ' : ''}${older === 1 ? 'el capítulo' : `los ${older} capítulos`} del formato anterior, ya reescritos en el nuevo` : ''].filter(Boolean).join(' ')}. No se borraron: están en el historial.` : '';
  const v = await V.commit(G.id, G.head, tree, left && named.length ? { ...meta, etiqueta: `${meta.etiqueta}; salieron ${named.length} ${named.length === 1 ? 'tema' : 'temas'}` } : meta, { ai: by, pendiente, now: G.now, padre, fusion });
  G.versions = [v, ...G.versions]; G.head = v; G.stored = tree; G.now = { esquema: v.esquema, hitos: v.hitos }; G.rest = v.pendiente ? { ...v.pendiente } : null;
  Object.assign(G, await compose(G));
  G.notice = left;
  if (left) ctx?.toast?.(left);
  // A shared guide stays current for whoever reads it: its copy is written again with the new version.
  if (['link', 'public'].includes(G.prefs?.visibility)) await setVisibility(G.prefs.visibility).catch((e) => console.warn('copia compartida', e));
  return v;
}
// The topics of the outline with no chapter at all in the tree.
const missingIn = (next) => (next.outline?.formato === 'libro' ? next.outline.temas.map((t) => t.id).filter((id) => !next.hitos[id]) : []);
const canUndo = () => !G.readonly && !G.viewing && G.head?.n > 1 && G.head?.tipo !== 'base';

// What came back (the files of the bridge, or one JSON), as the next working tree. Nothing is saved here.
function adopt(r, { onlyTopics = null } = {}) {
  const files = r.outputs ?? {};
  let esquema = null;
  let temas = [];
  let lessons = [];
  if (Object.keys(files).length) {
    esquema = files['esquema.json'] ? L.parseJSON(files['esquema.json']) : null;
    temas = Object.entries(files).filter(([n]) => /^T\d{1,3}\.json$/.test(n)).map(([, t]) => L.parseJSON(t));
    lessons = lessonsOf(files['aprendizajes.json'] ?? '');
  } else {
    const j = L.parseJSON(r.text);
    if (j?.temas?.[0]?.secciones?.[0]?.titulo && !j.esquema) esquema = j; // a bare outline
    else { esquema = j?.esquema ?? null; temas = Array.isArray(j?.temas) && j.temas[0]?.secciones?.[0]?.bloques ? j.temas : []; lessons = lessonsOf(j?.aprendizajes ?? []); }
  }
  const next = { outline: G.stored.outline, hitos: { ...G.stored.hitos } };
  const written = [];
  // What came back and is not used is said, never ignored in silence.
  const unused = Object.keys(files).filter((n) => !/^(esquema\.json|T\d{1,3}\.json|aprendizajes\.json|RESPUESTA\.md|LISTO)$/.test(n));
  if (esquema) { next.outline = L.cleanOutline(esquema); written.push('esquema'); }
  if (next.outline?.formato !== 'libro') throw new Error('Tu IA no devolvió el esquema de la guía (esquema.json), y sin él no se puede armar.');
  for (const raw of temas) {
    const def = next.outline.temas.find((t) => t.id === raw?.id);
    if (!def) { unused.push(`${raw?.id ?? 'un tema sin id'}.json (no está en el esquema)`); continue; }
    if (onlyTopics && !onlyTopics.includes(def.id)) continue; // written again with «Seguir con el resto», as asked
    const topic = L.cleanTopic(raw, def);
    if (!topic.secciones.length) { unused.push(`${def.id}.json (no trae ninguna sección)`); continue; }
    next.hitos[def.id] = topic;
    written.push(def.id);
  }
  if (unused.length) ctx?.toast?.(`Tu IA también dejó algo que Studium no usó: ${unused.join(', ')}.`);
  return { next, written, lessons };
}
const topicName = (outline, id) => { const i = outline.temas.findIndex((t) => t.id === id); return i < 0 ? id : `el tema ${i + 1}, «${outline.temas[i].titulo}»`; };

async function write(box) {
  if (claude() && !ai.bridgeOld()) {
    const r = await run(L.wholePrompt({ tipo: tipo(), course: G.course, deadline: prefsFor().when, prefs: prefsFor() }), material(), `Guía completa de «${G.title}»`, box, { kind: 'write' });
    await save(adopt(r).next, { tipo: 'escribir', etiqueta: 'Tu IA escribió la guía' }, { ai: madeBy(r) });
    keepLocal(PENDING, G.id, null);
  } else {
    const r = await run(L.outlinePrompt({ tipo: tipo(), course: G.course, deadline: prefsFor().when, prefs: prefsFor() }), material(), `Esquema de «${G.title}»`, box);
    await save(adopt(r).next, { tipo: 'escribir', etiqueta: 'Tu IA escribió el esquema de la guía' }, { ai: madeBy(r) });
  }
  for (const id of missingIn(G.stored)) { if (stopped) break; await writeTopic(id, box); }
}
let stopped = false;
// One topic, from the outline as saved (while a change waits, the page shows the earlier text of the other topics, but
// they are written from the new outline).
async function writeTopic(id, box) {
  const outline = G.stored.outline;
  const t = outline.temas.find((x) => x.id === id);
  const r = await run(L.topicPrompt({ tipo: tipo(), topic: t, outline, prefs: prefsFor() }), material(), `Tema ${id} de «${G.title}»`, box);
  const j = Object.keys(r.outputs ?? {}).length ? L.parseJSON(r.outputs[`${id}.json`] ?? Object.values(r.outputs)[0]) : L.parseJSON(r.text);
  const topic = L.cleanTopic(j, t);
  if (!topic.secciones.length) throw new Error(`Tu IA no escribió el tema ${id}.`);
  const left = (G.rest?.todo ?? []).filter((x) => x !== id);
  await save({ outline, hitos: { ...G.stored.hitos, [id]: topic } }, { tipo: 'tema', etiqueta: `Tu IA escribió ${topicName(outline, id)}` }, { ai: madeBy(r), pendiente: G.rest && left.length ? { ...G.rest, todo: left } : null });
}

// The guide as the AI reads it to change it: the new format as it is; an older one with its content, to convert.
const guideForAI = () => (G.legacy ? { formato: 'pasos (anterior)', esquema: { ...G.raw, razonamiento: undefined }, temas: G.chapters } : { esquema: { ...G.outline, temas: G.outline.temas.map(({ anterior: _a, fuera: _f, ...t }) => t), razonamiento: undefined }, temas: Object.values(G.topics) });
// A request sent and not applied yet (the page closed or reloaded while the AI worked): its id, to ask the bridge for
// what the AI wrote, and what to do with it.
const PENDING = 'studium-lb-pending';
function pendingHTML() {
  const p = local(PENDING)[G.id];
  if (!p || G.readonly) return '';
  return `<div class="lb-rest lb-pending"><p><b>Un pedido a tu IA quedó sin aplicar</b> <span class="lb-mut">(«${esc(p.label)}», ${esc(new Date(p.at).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))})</span>. Si tu IA ya terminó, lo que escribió se aplica sin volver a pedírselo.</p>
    <p class="lb-btns"><button type="button" class="lb-btn primary" data-es="collect">Buscar lo que escribió</button><button type="button" class="lb-btn" data-es="collect-forget">Olvidarlo</button></p><div data-live></div></div>`;
}
async function collect(box) {
  const p = local(PENDING)[G.id];
  if (!p) return;
  await ensureBase();
  const got = await ai.bridgeResult(p.runId);
  if (!got || (!got.text && !Object.keys(got.outputs ?? {}).length)) { box.innerHTML = '<p class="lb-warn">Todavía no hay nada guardado de ese pedido: tu IA quizá sigue trabajando (mira su ventana). Vuelve a buscar en un rato.</p>'; return null; }
  const r = { ...got, way: 'bridge:claude', provider: 'anthropic' };
  if (got.session) await keepSession(got.session);
  if (p.kind === 'change') return finishChange(r, p.note, p.first, box, { anterior: p.anterior ?? G.rest?.anterior ?? G.head?.esquema ?? '', legado: p.legado ?? G.legacy });
  if (p.kind === 'rest') return { written: await finishRest(r, p.rest, box), learned: 0 };
  await save(adopt(r).next, { tipo: 'escribir', etiqueta: 'Tu IA escribió la guía' }, { ai: madeBy(r) });
  keepLocal(PENDING, G.id, null);
  return { written: ['esquema'], learned: 0 };
}
// «Recoger lo que hizo tu IA» (his rule, 2026-12-08): the folder where the AI worked is the truth. A request cut, another
// session or his own edits leave the newest guide only there, so pressing the button reads that folder (picked once per
// guide; this browser keeps it) and applies the newest files this guide's AI left, every time the same way: no AI is
// asked again, no quota is spent, «Deshacer el último cambio» undoes it. Pressed again with nothing new, it says so and
// saves nothing. What the bridge kept when a request ended (a copy, maybe older) is listed below, folded.
const COLLECT_LINE = '<p class="lb-mut lb-collect-line">¿Tu IA ya trabajó en esta guía y no llegó aquí (se cortó, otra sesión, o cambiaste sus archivos)? <button type="button" class="lb-btn" data-es="collect-open">Recoger lo que hizo tu IA</button></p>';
const APPLIED = 'studium-lb-recogido';
let folderRuns = [];
// Which of these files are this guide's: the page for a guide in HTML; else its outline or topics it has (a new outline
// brings its own topics).
function fitsGuide(names) {
  if (isHTML()) return names.filter((n) => n === 'guia.html');
  if (names.includes('esquema.json')) return names.filter((n) => n === 'esquema.json' || /^T\d{1,3}\.json$/.test(n));
  const ids = new Set((G.outline?.temas ?? []).map((t) => `${t.id}.json`));
  return names.filter((n) => ids.has(n));
}
// A run is this guide's when its request named it, or its outline has this guide's title; files with no request beside
// them (a folder he picked himself) are taken as his.
function oursRun(run) {
  if (!fitsGuide(Object.keys(run.files)).length) return false;
  if (run.label) return run.label.includes(`«${G.title}»`);
  const t = C.runTitle(run);
  return !t || t === (G.outline?.titulo ?? '') || t === G.title;
}
const runLine = (run) => `${esc(C.whenOf(run.newest))} · ${esc(run.label || 'archivos de tu carpeta')}`;
const runWhat = (run) => {
  const names = fitsGuide(Object.keys(run.files)).sort((a, b) => (a === 'esquema.json' ? -1 : b === 'esquema.json' ? 1 : a.localeCompare(b, 'es', { numeric: true })));
  const title = C.runTitle(run);
  return `${title ? `«${esc(title)}» · ` : ''}${esc(names.map((n) => n.replace(/\.(json|html)$/, '')).join(', '))} · en ${esc(run.where)}`;
};
function collectPanel(r) {
  closeMenus(null);
  $('.lb-askpanel', r)?.setAttribute('hidden', '');
  let p = $('.lb-collectpanel', r);
  if (!p) {
    (r.querySelector('.lb-app') ?? r).insertAdjacentHTML('beforeend', `<div class="lb-collectpanel" role="dialog" aria-label="Recoger lo que hizo tu IA">
      <h3>Recoger lo que hizo tu IA <button type="button" class="lb-icon lb-min" data-es="collect-close" aria-label="Cerrar" title="Cerrar">×</button></h3>
      <div data-folder></div><div data-live></div>
      <details class="lb-collect-bridge"><summary>Lo que guardó el puente al terminar cada pedido</summary><div data-collect-list><p class="lb-mut">Buscando…</p></div></details></div>`);
    p = $('.lb-collectpanel', r);
    $('.lb-collect-bridge', p).addEventListener('toggle', (e) => { if (e.target.open) loadCollect(r); }, { once: true });
  }
  return p;
}
// The button: the folder (asked the first time), read now, and its newest files for this guide applied.
async function collectFolder(r, { change = false } = {}) {
  const p = collectPanel(r);
  const box = $('[data-folder]', p);
  const live = $('[data-live]', p);
  live.innerHTML = '';
  if (G.viewing) { box.innerHTML = '<p class="lb-warn">Estás viendo una versión anterior. Vuelve a la versión actual (Historial de versiones) y pulsa otra vez «Recoger lo que hizo tu IA».</p>'; return; }
  box.innerHTML = '<p class="lb-mut">Elige la carpeta donde trabajó tu IA (la de tu materia, o su carpeta <code>.studium</code>).</p>';
  let root;
  try { root = await C.openFolder(G.id, { change }); } catch (e) {
    box.innerHTML = e?.name === 'AbortError'
      ? '<p class="lb-mut">Para recoger lo que hizo tu IA, elige la carpeta donde trabajó: la de tu materia (Studium busca en su carpeta <code>.studium</code>) o la carpeta <code>salida</code> misma.</p><p class="lb-btns"><button type="button" class="lb-btn primary" data-es="collect-change">Elegir la carpeta</button></p>'
      : `<p class="lb-warn">No pude abrir esa carpeta: ${esc(e?.message ?? e)}</p><p class="lb-btns"><button type="button" class="lb-btn primary" data-es="collect-change">Elegir la carpeta</button></p>`;
    return;
  }
  const head = `<p class="lb-collect-folder">Carpeta: <b>${esc(root.name)}</b> <button type="button" class="lb-link" data-es="collect-change">Elegir otra carpeta</button></p>`;
  box.innerHTML = `${head}<p class="lb-mut">Leyendo lo que escribió tu IA…</p>`;
  let runs;
  try { runs = await C.readRuns(root); } catch (e) { box.innerHTML = `${head}<p class="lb-warn">No pude leer la carpeta: ${esc(e?.message ?? e)}</p>`; return; }
  folderRuns = runs.map((x) => ({ ...x, ours: oursRun(x) }));
  const mine = folderRuns.filter((x) => x.ours);
  const others = folderRuns.filter((x) => !x.ours);
  const list = (xs, from) => (xs.length ? `<ol class="lb-collectitems">${xs.map((x) => `<li class="${x.ours ? 'ours' : ''}"><p><b>${runLine(x)}</b>${x.ours ? '' : ' <span class="lb-mut">· de otra guía</span>'}<br><small class="lb-mut">${runWhat(x)}</small></p>${x.ours ? `<button type="button" class="lb-btn" data-es="collect-run" data-i="${folderRuns.indexOf(x)}">Aplicar esta</button>` : ''}</li>`).join('')}</ol>` : from);
  const newest = mine[0];
  if (!newest) {
    box.innerHTML = `${head}<p class="lb-warn">En esta carpeta no hay nada que tu IA haya escrito para «${esc(G.title)}».${others.length ? ' Hay de otras guías:' : ' Elige la carpeta de tu materia, o su carpeta <code>.studium</code>.'}</p>${list(others, '')}`;
    return;
  }
  const stamp = C.stampOf(newest);
  const last = local(APPLIED)[G.id];
  const already = last?.stamp === stamp && last?.version === G.head?.id;
  const runningNote = newest.maybeRunning || !newest.done ? `<p class="lb-warn">${newest.done ? 'Puede que tu IA siga escribiendo en esa carpeta' : 'Tu IA todavía no marcó que terminó'}: cuando termine, pulsa otra vez «Recoger lo que hizo tu IA».</p>` : '';
  const rest = `${mine.length > 1 ? `<details class="lb-inner"><summary>Antes, en esta carpeta (${mine.length - 1})</summary>${list(mine.slice(1), '')}</details>` : ''}${others.length ? `<details class="lb-inner"><summary>De otras guías (${others.length})</summary>${list(others, '')}</details>` : ''}`;
  if (already) { box.innerHTML = `${head}<p>Tu guía ya tiene lo más reciente de tu IA: <b>${runLine(newest)}</b>.<br><small class="lb-mut">${runWhat(newest)}</small></p>${runningNote}${rest}`; return; }
  box.innerHTML = `${head}<p class="lb-mut">Aplicando lo más reciente: <b>${runLine(newest)}</b>…</p>`;
  try {
    const written = await applyRun(newest);
    // The guide is drawn again with what was applied; the panel comes back on top of it, saying what it applied.
    repaint();
    $('[data-folder]', collectPanel(r)).innerHTML = `${head}<p class="lb-ok">Aplicado lo más reciente de tu IA: <b>${runLine(newest)}</b>.<br><small class="lb-mut">${runWhat(newest)} · ${written.length} ${written.length === 1 ? 'parte' : 'partes'}. Si no era esto, «Deshacer el último cambio» en ⋯.</small></p>${runningNote}${rest}`;
    ctx?.toast?.(`Recogido y aplicado lo que tu IA escribió el ${C.whenOf(newest.newest)}.`);
  } catch (e) {
    box.innerHTML = `${head}<p class="lb-warn">No se pudo aplicar: ${esc(e?.message ?? e)}</p>${rest}`;
  }
}
async function applyRun(run) {
  const outputs = Object.fromEntries(Object.entries(run.files).filter(([n]) => n !== 'RESPUESTA.md'));
  const written = await applyGot({ text: '', outputs, session: run.session, model: run.model, effort: run.effort }, run.id);
  keepLocal(APPLIED, G.id, { stamp: C.stampOf(run), version: G.head?.id ?? '', at: Date.now() });
  return written;
}
async function loadCollect(r) {
  const el = $('.lb-collectpanel [data-collect-list]', r);
  if (!el) return;
  const pend = local(PENDING)[G.id];
  const mine = sessionOf();
  let note = '';
  let results = []; let sessions = [];
  if (!ai.bridgeOf()?.token) note = `<p class="lb-mut">Studium no está conectado a tu puente en este navegador.</p>`;
  else if (ai.bridgeOld()) note = '<p class="lb-mut">Tu puente es una versión anterior y no puede dar lo que guardó.</p>';
  else {
    try { [results, sessions] = await Promise.all([ai.bridgeResults(), ai.bridgeRecoverable(mine ? [mine] : [])]); } catch (e) { note = `<p class="lb-mut">El puente no responde (${esc(e.message)}).</p>`; }
  }
  const row = (key, value, when, where, names, ours) => {
    const fits = fitsGuide(names);
    return `<li class="${ours ? 'ours' : ''}"><p><b>${esc(when)}</b>${ours ? ' <span class="lb-mut">· de esta guía</span>' : ''}<br><small class="lb-mut">${where ? `${esc(where)} · ` : ''}escribió ${esc(names.join(', ') || 'nada')}</small></p>
      ${fits.length ? `<button type="button" class="lb-btn" data-es="collect-apply" data-${key}="${esc(value)}">Aplicar esta</button>` : '<small class="lb-mut">Sus partes no corresponden a esta guía.</small>'}</li>`;
  };
  const time = (at) => new Date(at).getTime() || 0;
  const items = [
    ...results.filter((x) => x.files?.length).map((x) => { const ours = pend?.runId === x.id || String(x.label ?? '').includes(`«${G.title}»`); return { at: time(x.at), ours, html: row('result', x.id, `${C.whenOf(time(x.at))} · ${x.label || 'pedido de Studium'}`, 'copia del puente', x.files, ours) }; }),
    ...sessions.map((x) => ({ at: time(x.at), ours: !!mine && x.session === mine, html: row('session', x.session, `${C.whenOf(time(x.at))} · sesión de Claude Code`, String(x.cwd ?? ''), Object.keys(x.files ?? {}), !!mine && x.session === mine) })),
  ].sort((a, b) => (Number(b.ours) - Number(a.ours)) || b.at - a.at);
  el.innerHTML = `<p class="lb-mut">Una copia de lo que había cuando cada pedido terminó; lo de tu carpeta (arriba) puede ser más reciente.</p>${note}${items.length ? `<ol class="lb-collectitems">${items.map((x) => x.html).join('')}</ol>` : note ? '' : '<p class="lb-mut">El puente no tiene nada guardado.</p>'}`;
}
// Applies what was collected as a new version, never asking the AI (no topic missing is written here).
async function applyGot(r, runId = '') {
  const got = { ...r, way: 'bridge:claude', provider: 'anthropic' };
  if (!Object.keys(got.outputs ?? {}).length && !got.text) throw new Error('No trae ningún archivo.');
  await ensureBase();
  if (got.session) await keepSession(got.session);
  let written;
  if (isHTML()) ({ written } = await finishChange(got, '', false, null, {}));
  else {
    const a = adopt(got);
    if (!a.written.length) throw new Error('Lo que escribió tu IA no trae ninguna parte de esta guía.');
    await save(a.next, { tipo: 'cambio', etiqueta: 'Recogido lo que escribió tu IA' }, { ai: madeBy(got), pendiente: G.rest });
    written = a.written;
    if (a.lessons.length) await proposeLessons(a.lessons, { de: 'recogido', guia: G.id, titulo: G.title, kind: 'estudio' }).catch(() => 0);
  }
  const p = local(PENDING)[G.id];
  if (p && (!runId || p.runId === runId)) keepLocal(PENDING, G.id, null);
  return written;
}
async function collectApply(b) {
  const r = b.dataset.session ? await ai.bridgeRecover(b.dataset.session) : await ai.bridgeResult(b.dataset.result);
  if (!r) throw new Error('El puente ya no tiene esos archivos.');
  return applyGot(r, b.dataset.result ?? '');
}
async function askChange(note, first, box) {
  await ensureBase();
  if (isHTML()) {
    if (!claude() || ai.bridgeOld()) throw new Error('Para cambiar una guía en HTML hace falta tu Claude Code por el puente: edita solo las partes que cambian. Con otra IA habría que mandarle la página entera en cada pedido, y eso gasta mucha cuota.');
    const r = await run(htmlPrompt(note), material(), `Cambios en «${G.title}»`, box, { kind: 'change', note, first: false }, [{ name: 'guia.html', type: 'text/html', text: G.html }]);
    return finishChange(r, note, false, box, {});
  }
  // What the guide was before this change: the topics not rewritten yet are shown from it. A change asked while another
  // one still waits keeps the earlier starting point (the topics still waiting are the original ones).
  const from = { anterior: G.rest?.anterior ?? G.head?.esquema ?? '', legado: G.rest?.legado ?? G.legacy };
  const changes = [{ kind: 'todo', label: 'toda la guía', note }];
  const firstId = first ? (G.legacy ? 'T1' : G.outline.temas[0]?.id) : null;
  const phase = first ? { first: `tema ${firstId} (el primero)` } : null;
  const system = L.adjustPrompt({ tipo: tipo(), guide: guideForAI(), changes, prefs: prefsFor(), files: claude() && !ai.bridgeOld(), phase, learn: true });
  const r = await run(system, material(), `Cambios en «${G.title}»`, box, { kind: 'change', note, first, ...from });
  return finishChange(r, note, first, box, from);
}
async function finishChange(r, note, first, box, from) {
  if (isHTML()) {
    const html = r.outputs?.['guia.html'] ?? (HG.looksHTML(r.text) ? r.text : '');
    if (!html || !HG.looksHTML(html)) throw new Error('Tu IA no devolvió la página cambiada (salida/guia.html). No se cambió nada.');
    const map = HG.mapOf(html, G.outline.archivo);
    await save({ outline: { ...map, modo: G.outline.modo, archivo: G.outline.archivo }, hitos: { ...Object.fromEntries(Object.entries(G.stored.hitos).filter(([k]) => !HG.isPiece(k))), ...HG.split(html) } }, { tipo: 'cambio', etiqueta: 'Tu IA cambió la página de tu guía', nota: note }, { ai: madeBy(r), exact: true });
    keepLocal(PENDING, G.id, null);
    return { written: [HG.HTML_ID], learned: 0 };
  }
  const firstId = first ? (from.legado ? 'T1' : G.stored.outline?.temas?.[0]?.id) : null;
  const { next, written, lessons } = adopt(r, { onlyTopics: first ? [firstId, 'T1'].filter(Boolean) : null });
  if (!written.length) throw new Error('Tu IA no devolvió ninguna parte cambiada. Prueba a decirlo con otras palabras.');
  const model = written.find((x) => x !== 'esquema') ?? '';
  if (first) {
    // Every other topic waits for «Seguir con el resto», shown meanwhile as it was; the wait is saved in the version,
    // so it follows the guide to any device.
    const todo = [...new Set([...next.outline.temas.map((t) => t.id).filter((id) => id !== model)])];
    await save(next, { tipo: 'cambio', etiqueta: model ? `Tu IA rehízo ${topicName(next.outline, model)} con tus cambios; el resto espera` : 'Tu IA rehízo el esquema con tus cambios; los temas esperan', nota: note }, { ai: madeBy(r), pendiente: todo.length ? { nota: note, modelo: model, todo, ...from } : null });
  } else {
    // All at once: whatever topic the AI did not write in that answer is written now, one by one; while they are
    // written, the earlier text of each one is shown.
    const missing = missingIn(next);
    await save(next, { tipo: 'cambio', etiqueta: `Tu IA aplicó tus cambios a ${written.filter((x) => x !== 'esquema').length} temas${written.includes('esquema') ? ' y al esquema' : ''}`, nota: note }, { ai: madeBy(r), pendiente: missing.length ? { nota: note, modelo: model, todo: missing, ...from } : null });
    for (const id of missing) { if (stopped) break; await writeTopic(id, box); written.push(id); }
  }
  let learned = 0;
  if (lessons.length) learned = await proposeLessons(lessons, { de: note, guia: G.id, titulo: G.title, kind: 'estudio' }).catch(() => 0);
  keepLocal(PENDING, G.id, null);
  return { written, learned };
}
async function askRest(box) {
  const rest = (G.rest?.todo ?? []).filter((id) => G.stored.outline?.temas?.some((t) => t.id === id));
  if (!rest.length) { await save(G.stored, { tipo: 'resto', etiqueta: 'El cambio quedó terminado' }); return []; }
  const model = G.rest.modelo;
  const outline = G.stored.outline;
  // A guide being converted from the older format: the AI gets the older chapters too, to keep their content.
  const anterior = G.rest.legado && G.rest.anterior
    ? { anterior: { esquema: { ...(await V.object(G.id, G.rest.anterior)), razonamiento: undefined }, temas: Object.fromEntries(Object.entries(G.stored.hitos).filter(([k]) => !/^T\d{1,3}$/.test(k))) } } : {};
  const guide = { esquema: { ...outline, razonamiento: undefined }, temas: [G.stored.hitos[model]].filter(Boolean), ...anterior };
  const system = L.adjustPrompt({ tipo: tipo(), guide, changes: [{ kind: 'todo', label: 'toda la guía', note: G.rest.nota }], prefs: prefsFor(), files: claude() && !ai.bridgeOld(), phase: { model: model ? `el tema ${model}` : 'el esquema', rest: rest.map((x) => `el tema ${x}`) }, learn: false });
  const r = await run(system, material(), `El resto de «${G.title}», con tus cambios`, box, { kind: 'rest', rest });
  return finishRest(r, rest, box);
}
async function finishRest(r, rest, box) {
  const { next, written } = adopt(r, { onlyTopics: rest });
  const left = rest.filter((id) => !written.includes(id) && next.outline.temas.some((t) => t.id === id));
  const was = G.rest ?? { nota: '', modelo: '', anterior: '', legado: false };
  await save(next, { tipo: 'resto', etiqueta: `Tu IA siguió con el resto: ${written.filter((x) => x !== 'esquema').length} ${written.filter((x) => x !== 'esquema').length === 1 ? 'tema' : 'temas'}` }, { ai: madeBy(r), pendiente: left.length ? { ...was, todo: left } : null });
  for (const id of left) { if (stopped) break; await writeTopic(id, box); written.push(id); }
  keepLocal(PENDING, G.id, null);
  return written;
}
// Going back to a version is a new version with its content (nothing is erased: the one you leave stays in the history).
// Going back to a version: the guide becomes that version again, as a new version that grows from it, so what you ask
// next is a new branch of the tree; the versions you leave stay as their own branch, to see or to bring topics from.
async function restore(v, etiqueta) {
  const t = await V.tree(G.id, v);
  await save(t, { tipo: 'volver', etiqueta: etiqueta ?? `Volviste a la versión ${v.n}` }, { pendiente: v.pendiente ?? null, exact: true, padre: v.id });
}
const previous = () => G.versions.find((x) => x.n === (G.head?.n ?? 0) - 1) ?? null;
async function undoChange() {
  const v = previous();
  if (v) await restore(v, `Deshiciste «${G.head.etiqueta.slice(0, 120)}»`);
}

/* ---------- the history ---------- */
const when = (d) => (d ? d.toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ahora');
const aiName = (a) => (a ? [{ anthropic: 'Claude', openai: 'ChatGPT', gemini: 'Gemini' }[a.provider] ?? 'otra IA', a.model].filter(Boolean).join(' · ') : '');
// The history as a tree (his words, 2026-11-29: «visitar las ramas bifurcadas con nuevos cambios con este árbol
// visual»): one row per version, newest on top; a line joins each version to the one it grew from. Going back to an
// older version and changing it opens a new branch beside the old one; a topic brought from another branch draws a
// dashed line from there.
const ROW = 62;
const LANE = 22;
function lanesOf(list) {
  const lanes = [];
  const pos = new Map();
  for (const v of list) {
    let l = lanes.indexOf(v.id);
    if (l < 0) { l = lanes.indexOf(null); if (l < 0) l = lanes.length; }
    for (let k = 0; k < lanes.length; k += 1) if (k !== l && lanes[k] === v.id) lanes[k] = null;
    pos.set(v.id, l);
    lanes[l] = v.padre || null;
  }
  return { pos, width: Math.max(1, ...[...pos.values()].map((x) => x + 1)) };
}
function treeSVG(list) {
  const { pos, width } = lanesOf(list);
  const row = new Map(list.map((v, i) => [v.id, i]));
  const X = (id) => 14 + pos.get(id) * LANE;
  const Y = (id) => row.get(id) * ROW + 24;
  const color = (l) => ['var(--lb-good)', 'var(--lb-accent)', '#d99a1f', '#b05be0', '#e0566b', '#2bb3b3'][l % 6];
  let paths = '';
  for (const v of list) {
    for (const [p, dash] of [[v.padre, false], [v.fusion, true]]) {
      if (!p || !row.has(p)) continue;
      const x1 = X(v.id); const y1 = Y(v.id); const x2 = X(p); const y2 = Y(p);
      const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}V${y2 - ROW / 2}C${x1} ${y2 - ROW / 4} ${x2} ${y2 - ROW / 4} ${x2} ${y2}`;
      paths += `<path d="${d}" fill="none" stroke="${color(pos.get(v.id))}" stroke-width="2.5" ${dash ? 'stroke-dasharray="5 4" opacity=".8"' : ''}/>`;
    }
  }
  const dots = list.map((v) => `<circle cx="${X(v.id)}" cy="${Y(v.id)}" r="${v.id === G.head?.id ? 7.5 : 6}" fill="${v.id === G.head?.id ? color(pos.get(v.id)) : 'var(--lb-paper)'}" stroke="${color(pos.get(v.id))}" stroke-width="2.5"/>`).join('');
  return `<svg class="lb-tree" width="${width * LANE + 10}" height="${list.length * ROW}" aria-hidden="true">${paths}${dots}</svg>`;
}
function historyHTML() {
  const list = G.versions ?? [];
  const mine = !(G.viewing ? G.live?.readonly : G.readonly);
  return `<div class="lb-histpanel" hidden><div class="lb-hist">
      <h3>Historial de la guía <button type="button" class="lb-icon lb-min" data-es="hist-close" aria-label="Cerrar" title="Cerrar (Esc)">×</button></h3>
      <p class="lb-mut">Cada cambio es una versión. Toca una para verla tal como era. Si vuelves a una anterior y pides cambios, nace una rama nueva y la otra queda a su lado; desde cualquier versión puedes traer a la actual los temas que te gusten.</p>
      ${list.length ? `<div class="lb-treebox" style="--row:${ROW}px">${treeSVG(list)}<ol class="lb-vers">${list.map((v) => `<li class="${v.id === G.head?.id ? 'now' : ''} ${G.viewing?.id === v.id ? 'seen' : ''}" title="${esc(v.nota ? `Lo que pediste: ${v.nota.slice(0, 600)}` : v.etiqueta)}">
        <button type="button" class="lb-v-main" data-es="hist-see" data-v="${esc(v.id)}"><span class="lb-v-h"><span class="lb-v-n">${v.n}</span>${esc(v.etiqueta || 'Cambio')}</span>
        <span class="lb-mut lb-v-m">${v.id === G.head?.id ? '<b class="lb-v-now">la actual</b> · ' : ''}${esc(when(v.at))}${v.ai ? ` · ${esc(aiName(v.ai))}` : ''}${v.fusion ? ` · trajo de la ${Number(v.fusion)}` : ''}${v.pendiente?.todo?.length ? ` · ${v.pendiente.todo.length} por reescribir` : ''}</span></button>
        ${v.id !== G.head?.id && mine ? `<button type="button" class="lb-link lb-v-back" data-es="hist-back" data-v="${esc(v.id)}">Volver aquí</button>` : ''}</li>`).join('')}</ol></div>`
    : '<p>Esta guía todavía no tiene versiones guardadas: la primera se guarda con el próximo cambio, junto con cómo estaba antes.</p>'}
      <div data-live></div></div></div>`;
}
// Looking at an older version: the guide is drawn as it was, read only, with a band that says so.
async function viewVersion(v) {
  if (!G.viewing) G.live = { outline: G.outline, topics: G.topics, legacy: G.legacy, raw: G.raw, chapters: G.chapters, html: G.html, readonly: G.readonly, rest: G.rest };
  const t = await V.tree(G.id, v);
  Object.assign(G, await compose({ ...G, stored: t, rest: v.pendiente ? { ...v.pendiente } : null }), { viewing: v, readonly: true, rest: null });
}
function leaveVersion() {
  if (!G.viewing) return;
  Object.assign(G, G.live, { viewing: null, live: null });
}
// Bringing a topic from the version being looked at into the latest one (a merge of what you liked).
const canBring = () => !!G.viewing && !G.live?.readonly && G.viewing.id !== G.head?.id && G.stored?.outline?.formato === 'libro';
async function bringTopic(id) {
  const v = G.viewing;
  const def = G.outline.temas.find((t) => t.id === id);
  const topic = G.topics[id];
  if (!v || !def || !topic) return;
  const { anterior: _a, fuera: _f, ...d } = def;
  leaveVersion();
  const outline = G.stored.outline;
  const temas = outline.temas.some((t) => t.id === id) ? outline.temas.map((t) => (t.id === id ? d : t)) : [...outline.temas, d];
  const left = (G.rest?.todo ?? []).filter((x) => x !== id);
  await save({ outline: { ...outline, temas }, hitos: { ...G.stored.hitos, [id]: topic } }, { tipo: 'fusion', etiqueta: `Trajiste «${d.titulo}» de la versión ${v.n}` }, { fusion: v.id, pendiente: G.rest && left.length ? { ...G.rest, todo: left } : null });
  return d.titulo;
}
function noticeHTML() {
  return G.notice && !G.viewing ? `<p class="lb-rest-note lb-left">${esc(G.notice)} <button type="button" class="lb-link" data-es="hist-open">Ver el historial</button></p>` : '';
}
function viewingHTML() {
  const v = G.viewing;
  if (!v) return '';
  return `<div class="lb-viewing" role="status"><p><b>Estás viendo la versión ${v.n}</b> (${esc(when(v.at))}): ${esc(v.etiqueta)}. Así era la guía entonces; la actual no cambia mientras la miras.${canBring() ? ' Si te gusta un tema de aquí, «Traer este tema» lo lleva a la versión actual sin tocar lo demás.' : ''}</p>
    ${v.nota ? `<details><summary>Lo que pediste en esa versión</summary><blockquote>${esc(v.nota)}</blockquote></details>` : ''}
    ${isHTML() && v.id !== G.head?.id && !G.live?.readonly ? tape('En una guía en HTML todavía no se puede traer un solo tema de otra versión: se vuelve a la versión entera.') : ''}
    <p class="lb-btns">${v.id !== G.head?.id && !G.live?.readonly ? '<button type="button" class="lb-btn primary" data-es="hist-back" data-v="' + esc(v.id) + '">Volver a esta versión</button>' : ''}<button type="button" class="lb-btn" data-es="hist-leave">Volver a la actual</button><button type="button" class="lb-btn" data-es="hist-open">Historial</button></p><div data-live></div></div>`;
}

/* ---------- sharing ---------- */
// Who sees a guide, from the list of guides too (his words, 2026-11-29: the ⋯ of the list should set it as well).
export async function shareGuide(id, vis) {
  const keep = G;
  // Always read again: the guide may have changed since it was last open here (another tab, another device).
  const fresh = await loadGuide(id);
  if (!fresh) throw new Error('Esa guía ya no existe.');
  try { G = fresh; await setVisibility(vis); } finally { if (keep?.id !== id) G = keep; }
}
export const guideLink = (id) => `${location.origin}${location.pathname}#/estudio/${id}`;
const VIS_INFO = {
  private: { name: 'Solo tú', icon: '🔒', text: 'Nadie más la ve.' },
  link: { name: 'Con el enlace', icon: '🔗', text: 'La lee quien tenga el enlace, con su cuenta de Studium. No aparece en ninguna lista.' },
  public: { name: 'Todo Studium', icon: '🌐', text: 'Aparece para todos en Estudiar → «De otros estudiantes» y en Guías.' },
};
const visNow = () => (VIS_INFO[G?.prefs?.visibility] ? G.prefs.visibility : 'private');
// The window opens right under the «Compartir» button.
function placeShare(r) {
  const b = $('.lb-share', r); const p = $('.lb-sharepop', r);
  if (!b || !p) return;
  const x = b.getBoundingClientRect();
  p.style.left = `${Math.max(12, Math.min(innerWidth - p.offsetWidth - 12, x.left))}px`; p.style.right = 'auto'; p.style.top = `${x.bottom + 8}px`;
}
// In a trabajo, «Compartir» says two different things apart (his report, 2026-11-30: inviting a friend was not among
// the options): the group, who enter the trabajo and change it with you, and who only reads the guide.
const VIS_TRABAJO = {
  private: 'Solo tú y tu grupo.',
  link: 'La lee quien tenga el enlace, con su cuenta de Studium, sin entrar al grupo ni cambiarla. No aparece en ninguna lista.',
  public: 'La leen todos en Guías, sin entrar al grupo ni cambiarla.',
};
function sharePopHTML() {
  const trabajo = isTrabajo();
  const group = trabajo && G.owner === uid() && groupOf(G.id)
    ? `<div class="lb-sharegroup"><p class="lb-mh">Tu grupo</p><p class="lb-mut">Entran al trabajo, toman su parte y avanzan contigo.</p><button type="button" class="lb-btn primary" data-tj="invite">Invitar a un amigo o a tu grupo</button></div><p class="lb-mh">Quién lee la guía</p>`
    : '';
  return `<div class="lb-sharepop" role="dialog" aria-label="Compartir la guía"><h3>${trabajo ? 'Compartir el trabajo' : '¿Quién ve esta guía?'} <button type="button" class="lb-icon lb-min" data-es="share-close" aria-label="Cerrar">×</button></h3>
      ${group}
      ${Object.entries(VIS_INFO).map(([v, x]) => `<button type="button" class="lb-visopt ${visNow() === v ? 'on' : ''}" data-es="vis" data-v="${v}" aria-pressed="${visNow() === v}"><span class="lb-visic" aria-hidden="true">${x.icon}</span><b>${x.name}</b><small>${trabajo ? VIS_TRABAJO[v] : x.text}</small></button>`).join('')}
      ${visNow() !== 'private' ? `<p class="lb-sharelink"><input readonly value="${esc(guideLink(G.id))}" aria-label="El enlace de la guía"><button type="button" class="lb-btn primary" data-es="copy" data-text="${esc(guideLink(G.id))}">Copiar el enlace</button></p><p class="lb-mut">Tu progreso y tu historial siguen siendo solo tuyos. Lo que cambies en la guía les llega a quienes la leen.</p><label class="lb-reac-opt"><input type="checkbox" data-es="reac" ${countsShown() ? 'checked' : ''}> Mostrar cuántas reacciones tiene, en Guías y en la guía</label>` : ''}
    </div>`;
}
async function setVisibility(vis) {
  const batch = writeBatch(db);
  const pRef = (...rest) => doc(db, 'publicas', G.id, ...rest);
  if (vis === 'private') {
    for (const h of (await getDocs(collection(db, 'publicas', G.id, 'hitos')).catch(() => null))?.docs ?? []) batch.delete(h.ref);
    batch.delete(pRef());
  } else {
    if (!G.outline) throw new Error('Primero tu IA tiene que escribir la guía.');
    const name = String(auth.currentUser?.displayName || (auth.currentUser?.email ?? '').split('@')[0] || 'Yo').slice(0, 40);
    // A guide written before the book (a trabajo by steps, an older study guide) is shared as it is stored: whoever
    // opens the copy converts it on reading, as its owner does (his report, 2026-11-30: «publicar con link no funciona»
    // in a trabajo; such guides were refused). The copy says what it is, so a trabajo reads as a trabajo.
    const outline = G.legacy ? G.raw : G.outline;
    const parts = isHTML() ? HG.split(G.html) : G.legacy ? G.chapters : G.topics;
    batch.set(pRef(), { title: String(G.title).slice(0, 160), course: String(G.course).slice(0, 120), kind: isTrabajo() ? 'trabajo' : 'estudio', visibility: vis, owner: uid(), ownerName: name, outline: await pack({ ...outline, razonamiento: undefined }), template: isHTML() ? 'html' : 'libro', deadline: String(G.deadline).slice(0, 40), reacciones: G.prefs?.reacciones !== false, ...(isHTML() ? {} : { plantilla: plantillaNow() }), ...(!isHTML() && plantillaNow().startsWith('u-') && estiloOf(plantillaNow()) ? { estilo: estiloOf(plantillaNow()).slice(0, TPL.MAX_CSS) } : {}), encoding: 'gzip', updated: serverTimestamp() });
    for (const [id, t] of Object.entries(parts ?? {})) batch.set(pRef('hitos', id), { data: await pack(t), encoding: 'gzip', updated: serverTimestamp() });
  }
  await batch.commit();
  G.prefs = { ...G.prefs, visibility: vis };
  await setDoc(tRef(G.id), { prefs: G.prefs, updated: serverTimestamp() }, { merge: true });
}

/* ---------- listening to a guide (his words, 2026-11-29: «generar podcasts a partir de las guías») ---------- */
// Experimental, with the device's own voice (voz.js). A section is said from its listening script when the guide has
// one (chapter G1: { secciones: { "T1.2": { segmentos: [...] } } }, written by an AI or, for the first test, by hand):
// a story, not the page read aloud; its drawings explained step by step; pauses; reviews of what came before; exam
// questions with time to think. Without a script, the section is read from the page: its text, its tables row by row,
// its questions with time to think, and each drawing by what the guide says it shows. Where you stopped is kept in
// your account (the guide's progress), so another device offers to continue from there.
const LISTEN_GUION = 'G1';
let L$ = null; // the listening session: { plan, k, i, playing, follow, token }
const guionOf = (key) => G?.chapters?.[LISTEN_GUION]?.secciones?.[key] ?? null;
// A title the page numbers itself («1.1 Fila») is said once: Studium already says the number.
const unnumbered = (title, n) => (String(title).startsWith(`${n} `) || String(title).startsWith(`${n}. `) ? String(title).slice(String(n).length).replace(/^\.?\s+/, '') : title);
function listenPlan() {
  const out = [];
  (G.outline?.temas ?? []).forEach((t, ti) => {
    out.push({ key: t.id, ti, si: -1, titulo: t.titulo, tema: t.titulo, n: `${ti + 1}` });
    t.secciones.forEach((s, si) => out.push({ key: s.id, ti, si, titulo: unnumbered(s.titulo, `${ti + 1}.${si + 1}`), tema: t.titulo, n: `${ti + 1}.${si + 1}` }));
  });
  return out;
}
const heardKeys = () => new Set(G.read?.escucha?.oidos ?? []);
function keepListen() {
  if (!L$ || G.readonly) return;
  const p = L$.plan[L$.k];
  const oidos = [...heardKeys()];
  G.read = { ...G.read, escucha: { k: p?.key ?? '', i: L$.i, oidos: oidos.slice(-300), at: Date.now() } };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => setDoc(tRef(G.id, 'avance', uid()), { steps: G.read, updated: serverTimestamp() }).catch((e) => console.warn('avance', e)), 800);
}
function markHeard(key) {
  const set = heardKeys();
  if (set.has(key)) return;
  set.add(key);
  G.read = { ...G.read, escucha: { ...(G.read.escucha ?? {}), oidos: [...set].slice(-300) } };
}
// The words of a section without a script, from the page (an HTML guide asks its frame) or from its blocks.
const plain = (mdText) => String(mdText ?? '').replace(/```[\s\S]*?```/g, ' Aquí hay código; míralo en la guía cuando puedas. ').replace(/`([^`]*)`/g, '$1').replace(/\*\*?([^*]+)\*\*?/g, '$1').replace(/^#+\s*/gm, '').replace(/^\s*[-*]\s+/gm, '').replace(/\|/g, ', ').replace(/\$([^$]+)\$/g, '$1');
function partsOfBlocks(p) {
  const t = G.outline.temas[p.ti];
  if (p.si < 0) return [t.por_que && { tipo: 'narra', texto: plain(t.por_que) }].filter(Boolean);
  const sec = G.topics[t.id]?.secciones.find((x) => x.id === t.secciones[p.si].id);
  const out = [];
  for (const b of sec?.bloques ?? []) {
    if (b.tipo === 'texto') out.push({ tipo: 'narra', texto: plain(b.md) });
    else if (b.tipo === 'ojo') out.push({ tipo: 'repaso', texto: `Ojo con esto: ${plain(b.texto)}` });
    else if (b.tipo === 'escena') out.push({ tipo: 'figura', texto: b.escena?.titulo ?? '', describe: b.describe || (b.escena?.pasos ?? []).map((x, i) => `Paso ${i + 1}: ${plain(x.texto)}`).join(' ') });
    else if (['figura', 'diagrama', 'imagen'].includes(b.tipo)) out.push({ tipo: 'figura', texto: b.titulo ?? '', describe: b.describe ?? '' });
    else if (b.tipo === 'tabla') out.push({ tipo: 'figura', texto: b.titulo ?? 'una tabla', describe: b.describe || `Sus columnas: ${b.columnas.join(', ')}. ${b.filas.map((r) => r.map((c, i) => `${b.columnas[i] ?? ''}: ${plain(c)}`).join('; ')).join('. ')}.` });
    else if (b.tipo === 'ejemplo') out.push({ tipo: 'narra', texto: `Un ejemplo${b.titulo ? `: ${b.titulo}` : ''}. ${plain(b.enunciado)}` }, ...b.pasos.map((x, i) => ({ tipo: 'narra', texto: `Paso ${i + 1}. ${plain(x)}` })), b.respuesta && { tipo: 'narra', texto: `Resultado: ${plain(b.respuesta)}` });
    else if (b.tipo === 'pregunta') out.push({ tipo: 'pregunta', texto: `${plain(b.pregunta)}${b.forma === 'opciones' ? ` Las opciones: ${b.opciones.map((o, i) => `${String.fromCharCode(97 + i)}, ${plain(o)}`).join('; ')}.` : ''}`, respuesta: b.forma === 'opciones' ? `La correcta es la ${String.fromCharCode(97 + b.correcta)}: ${plain(b.opciones[b.correcta])}. ${plain(b.explicacion)}` : `${plain(b.respuestas?.[0])} ${plain(b.explicacion)}` });
    else if (b.tipo === 'codigo') out.push({ tipo: 'narra', texto: `Aquí hay código${b.proposito ? `: ${plain(b.proposito)}` : ''}. Míralo en la guía cuando puedas.` });
  }
  return out.filter(Boolean);
}
let readWait = null;
function partsOfPage(p) {
  const f = htmlFrame();
  if (!f) return Promise.resolve([]);
  const id = Math.random().toString(36).slice(2);
  return new Promise((done) => {
    const t = setTimeout(() => { readWait = null; done([]); }, 4000);
    readWait = { id, done: (x) => { clearTimeout(t); readWait = null; done(x); } };
    f.contentWindow.postMessage({ studiumGuiaRead: [p.ti, p.si, id] }, '*');
  });
}
addEventListener('message', (e) => {
  const f = htmlFrame();
  if (!f || e.source !== f.contentWindow || !e.data?.studiumGuiaText || readWait?.id !== e.data.studiumGuiaText.id) return;
  readWait.done(e.data.studiumGuiaText.partes ?? []);
});
async function segmentsOf(p) {
  const g = guionOf(p.key);
  if (g?.segmentos?.length) return { guion: true, segs: g.segmentos };
  const parts = isHTML() ? await partsOfPage(p) : partsOfBlocks(p);
  const segs = [{ tipo: 'narra', texto: p.si < 0 ? `Tema ${p.n}: ${p.titulo}.` : `${p.n}. ${p.titulo}.`, pausa: 0.8 }];
  for (const x of parts) {
    if (x.tipo === 'figura') segs.push({ tipo: 'figura', texto: `Aquí hay una gráfica${x.texto ? `: ${x.texto}` : ''}. ${x.describe ? x.describe : 'Esta guía todavía no dice qué muestra; mírala cuando puedas.'}`, pausa: 1.2 });
    else if (x.tipo === 'pregunta') segs.push({ tipo: 'pregunta', texto: x.texto, respuesta: x.respuesta, piensa: 30 });
    else if (x.texto) segs.push({ tipo: x.tipo === 'tabla' ? 'figura' : x.tipo, texto: x.texto, pausa: x.tipo === 'repaso' ? 1.2 : 0.5 });
  }
  return { guion: false, segs };
}

// A soft tone when the time to think starts and ends (said in words too, for whoever does not hear it).
let audioCtx = null;
function tone(up = true) {
  try {
    audioCtx ??= new AudioContext();
    const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = up ? 660 : 520;
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.5);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.55);
  } catch { /* silent */ }
}
const wait = (s, token) => new Promise((done) => { const t0 = Date.now(); const tick = () => { if (token !== L$?.token) return done(false); if (L$.skipWait || Date.now() - t0 >= s * 1000) { L$.skipWait = false; return done(true); } setTimeout(tick, 120); }; tick(); });

function listenBarHTML() {
  const p = L$.plan[L$.k];
  const heard = heardKeys();
  return `<div class="lb-listen" role="region" aria-label="Escuchar la guía">
      <div class="lb-l-top">${experimental('Experimental: con la voz de este dispositivo. Pronto, voces más humanas y podcasts guardados.')}<b class="lb-l-where">${esc(p ? `${p.n} · ${p.titulo}` : '')}</b>${p && guionOf(p.key) ? '<span class="lb-tag ok" title="Esta sección tiene guion para escuchar: contada como historia, con sus gráficas explicadas">contada</span>' : '<span class="lb-tag" title="Sin guion todavía: se lee lo que dice la página">leída</span>'}
        <button type="button" class="lb-icon lb-min" data-es="listen-close" aria-label="Cerrar" title="Dejar de escuchar">×</button></div>
      <p class="lb-l-now" aria-live="polite">${esc(L$.now ?? '')}</p>
      <div class="lb-l-ctl">
        <button type="button" class="lb-l-b" data-es="listen-prev" aria-label="Sección anterior" title="Sección anterior">⏮</button>
        <button type="button" class="lb-l-b" data-es="listen-back" aria-label="Repetir" title="Repetir lo último">↺</button>
        <button type="button" class="lb-l-b main" data-es="listen-play" aria-label="${L$.playing ? 'Pausa' : 'Escuchar'}">${L$.playing ? '❚❚' : '▶'}</button>
        <button type="button" class="lb-l-b" data-es="listen-skip" aria-label="Seguir" title="Saltar esto">↷</button>
        <button type="button" class="lb-l-b" data-es="listen-next" aria-label="Sección siguiente" title="Sección siguiente">⏭</button>
        <select class="lb-l-go" data-es-listen-go aria-label="Ir a una sección">${L$.plan.map((x, i) => `<option value="${i}" ${i === L$.k ? 'selected' : ''}>${heard.has(x.key) ? '✓ ' : ''}${esc(`${x.n} ${x.titulo}`).slice(0, 70)}</option>`).join('')}</select>
        <details class="lb-l-more"><summary class="lb-l-b" aria-label="Voz y velocidad" title="Voz y velocidad">⚙</summary><div class="lb-l-menu">
          <label class="field"><span>Voz</span><select data-es-voz>${voz.voices().map((v) => `<option value="${esc(v.name)}" ${voz.voice()?.name === v.name ? 'selected' : ''}>${esc(voz.label(v))}</option>`).join('') || '<option>Sin voces en español</option>'}</select></label>
          <label class="field"><span>Velocidad</span><select data-es-rate>${[0.85, 1, 1.1, 1.25, 1.5].map((r) => `<option value="${r}" ${voz.rate() === r ? 'selected' : ''}>${r}×</option>`).join('')}</select></label>
          <label class="lb-check"><input type="checkbox" data-es-follow ${L$.follow ? 'checked' : ''}> Mover la guía a lo que escucho</label>
          ${tape('Las voces más humanas (Gemini, una voz local por el puente) y el podcast completo escrito por tu IA, guardado para cualquier dispositivo y con la pantalla bloqueada, todavía no están listos.')}
          <button type="button" class="lb-btn" disabled>Escribir el podcast con tu IA</button>
        </div></details>
      </div>
      <p class="lb-l-fine">Con la voz de este dispositivo, deja la pantalla encendida.</p></div>`;
}
function paintListen() {
  const app = $('.lb-app', root());
  if (!app || !L$) return;
  const old = $('.lb-listen', app);
  const open = old?.querySelector('.lb-l-more')?.open;
  if (old) old.outerHTML = listenBarHTML(); else app.insertAdjacentHTML('beforeend', listenBarHTML());
  if (open) $('.lb-listen .lb-l-more', app).open = true;
  app.classList.add('listening');
  if ('mediaSession' in navigator) {
    const p = L$.plan[L$.k];
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: p ? `${p.n} ${p.titulo}` : G.title, artist: G.title, album: 'Studium' });
      navigator.mediaSession.setActionHandler('play', () => listenPlay(true));
      navigator.mediaSession.setActionHandler('pause', () => listenPlay(false));
      navigator.mediaSession.setActionHandler('nexttrack', () => listenMove(1));
      navigator.mediaSession.setActionHandler('previoustrack', () => listenMove(-1));
    } catch { /* not on this browser */ }
  }
}
const sayNow = (text) => { if (!L$) return; L$.now = text; const el = $('.lb-listen .lb-l-now', root()); if (el) el.textContent = text; };
function followTo(p) {
  if (!L$?.follow || !p) return;
  if (isHTML()) { const y = htmlPlace(`lb-${p.key}`); if (y != null) htmlGo(y); } else document.getElementById(`lb-${p.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// The loop: section after section, segment after segment, until paused or closed.
async function listenRun() {
  const token = L$.token = Math.random();
  while (L$ && L$.token === token && L$.k < L$.plan.length) {
    const p = L$.plan[L$.k];
    followTo(p);
    paintListen();
    const { segs } = await segmentsOf(p);
    while (L$?.token === token && L$.i < segs.length) {
      const s = segs[L$.i];
      keepListen();
      if (s.tipo === 'pausa') { sayNow('…'); await wait(Number(s.s ?? s.pausa) || 2, token); } else if (s.tipo === 'pregunta') {
        sayNow(s.texto);
        if (!(await voz.say(s.texto))) return;
        const think = Math.max(10, Math.min(180, Number(s.piensa) || 30));
        if (!(await voz.say(`Piénsalo. Te doy ${think} segundos.`))) return;
        tone(true);
        L$.thinking = true;
        const t0 = Date.now();
        const tick = setInterval(() => { if (!L$?.thinking) return clearInterval(tick); sayNow(`Piensa tu respuesta… ${Math.max(0, think - Math.round((Date.now() - t0) / 1000))} s · toca ↷ si ya la tienes`); }, 500);
        const done = await wait(think, token);
        clearInterval(tick); if (L$) L$.thinking = false;
        if (!done) return;
        tone(false);
        if (s.respuesta) { sayNow(s.respuesta); if (!(await voz.say(`Veamos. ${s.respuesta}`))) return; }
      } else {
        sayNow(s.texto);
        if (!(await voz.say(s.texto))) return;
      }
      if (L$?.token !== token) return;
      if (s.tipo !== 'pausa' && !(await wait(Number(s.pausa) || 0.4, token))) return;
      L$.i += 1;
    }
    if (L$?.token !== token) return;
    markHeard(p.key);
    L$.k += 1; L$.i = 0;
    keepListen();
  }
  if (L$ && L$.k >= L$.plan.length) { L$.playing = false; sayNow('Terminaste de escuchar la guía.'); paintListen(); }
}
function listenPlay(on) {
  if (!L$) return;
  L$.playing = on ?? !L$.playing;
  if (L$.playing) { if (L$.k >= L$.plan.length) { L$.k = 0; L$.i = 0; } listenRun(); } else { L$.token = null; voz.stop(); L$.thinking = false; keepListen(); }
  paintListen();
}
function listenMove(d, to = null) {
  if (!L$) return;
  const was = L$.playing;
  L$.token = null; voz.stop(); L$.thinking = false;
  L$.k = to ?? Math.max(0, Math.min(L$.plan.length - 1, L$.k + d)); L$.i = 0;
  keepListen();
  if (was) { L$.playing = true; listenRun(); } else { followTo(L$.plan[L$.k]); paintListen(); }
}
// One segment back (to hear it again) or forward (to skip it), in the same section.
function listenJump(d) {
  if (!L$) return;
  const was = L$.playing;
  L$.token = null; voz.stop(); L$.thinking = false;
  L$.i = Math.max(0, L$.i + d);
  keepListen();
  if (was) listenRun();
}
function listenOpen() {
  if (!voz.supported()) { ctx?.toast?.('Este navegador no puede leer en voz alta.'); return; }
  const plan = listenPlan();
  const saved = G.read?.escucha;
  const at = saved?.k ? plan.findIndex((x) => x.key === saved.k) : -1;
  L$ = { plan, k: Math.max(0, at), i: at >= 0 ? Number(saved.i) || 0 : 0, playing: false, follow: true, token: null };
  L$.now = at > 0 || (at === 0 && L$.i > 0) ? `Te quedaste en ${plan[at].n} «${plan[at].titulo}». Pulsa ▶ para seguir desde ahí, o elige otra sección.` : 'Pulsa ▶ para escuchar la guía desde el principio, o elige una sección.';
  voz.whenVoices().then(() => paintListen());
  paintListen();
}
function listenClose() {
  if (!L$) return;
  L$.token = null; voz.stop(); keepListen();
  L$ = null;
  $('.lb-listen', root())?.remove();
  $('.lb-app', root())?.classList.remove('listening');
}

/* ---------- what the buttons do ---------- */
const boxOf = (b) => b.closest('form, .lb-rest, .lb-card, .lb-collectpanel')?.querySelector('[data-live]') ?? $('.lb-askpanel [data-live]', root());
async function busy(b, work) {
  const was = b?.disabled; if (b) b.disabled = true;
  try { return await work(); } catch (e) {
    // What the person can fix (no AI, a cancel) is said on the page, not logged as an error of the page.
    (e?.name === 'AIError' || e?.kind === 'cancel' ? console.warn : console.error)(e);
    const box = b ? boxOf(b) : null;
    const msg = e?.kind === 'cancel' ? 'Lo detuviste.' : e?.message || 'No se pudo.';
    if (box) box.innerHTML = `<p class="lb-warn">${e?.html ?? esc(msg)}</p>`; else ctx?.toast?.(msg);
    return null;
  } finally { if (b?.isConnected) b.disabled = was; }
}
function wire(r) {
  if (r.dataset.lbWired) return;
  r.dataset.lbWired = '1';
  r.addEventListener('change', async (ev) => {
    const input = ev.target.closest?.('[data-es-file="tpl"]');
    if (!input || !G) return;
    try {
      const saved = await bringPlantilla(input.files?.[0]);
      repaint();
      ctx?.toast?.(saved?.dropped?.length ? `Plantilla lista. Studium quitó lo que no se permite en una plantilla: ${saved.dropped.join(', ')}.` : 'Plantilla lista: la guía ya se ve con ella.');
    } catch (e) { ctx?.toast?.(`No se pudo usar esa plantilla: ${e?.message ?? e}`); }
    input.value = '';
  });
  r.addEventListener('click', async (ev) => {
    if (!G || !r.querySelector('.lb-app')) return;
    const b = ev.target.closest('[data-es]');
    if (!b) return;
    const kind = b.dataset.es;
    const q = b.closest('[data-q]');
    if (kind === 'go') { ev.preventDefault(); const id = b.getAttribute('href').slice(1); $('.lb-side', r).hidden = true; const y = isHTML() ? htmlPlace(id) : null; if (y != null) htmlGo(y); else document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (kind === 'modo') { await busy(b, async () => { await setModo(b.dataset.v); repaint(); }); return; }
    if (kind === 'side') { const s = $('.lb-side', r); s.hidden = !s.hidden; return; }
    if (kind === 'theme') { try { localStorage.setItem(THEME, b.dataset.v); } catch { /* this time */ } restyle(); return; }
    if (kind === 'width') { try { localStorage.setItem(WIDTH, b.dataset.v); } catch { /* this time */ } restyle(); return; }
    if (kind === 'got' || kind === 'got-s') {
      const t = G.outline.temas.find((x) => x.id === b.dataset.t);
      if (kind === 'got') await setGot(b.dataset.t, b.dataset.v === '1'); else await setStep(b.dataset.k, b.dataset.t, b.dataset.v === '1');
      // Repaint the marks of that topic in place (no jump on the page).
      const box = r.querySelector(`[data-got-t="${CSS.escape(b.dataset.t)}"]`) ?? b.closest('.lb-got');
      if (box && t) box.outerHTML = gotHTML(t, G.outline.temas.indexOf(t));
      if (t) for (const s of G.topics[t.id]?.secciones ?? []) { const p = r.querySelector(`[data-step-got="${CSS.escape(keyOf(t, s))}"]`); const n = p?.querySelector('[data-n]')?.dataset.n; if (p && n) p.outerHTML = stepGotHTML(t, s, n); }
      return;
    }
    if (kind === 'size') { try { localStorage.setItem(SIZE, String(Math.max(-2, Math.min(4, sizeNow() + Number(b.dataset.v))))); } catch { /* this time */ } restyle(); return; }
    if (kind === 'copy') { navigator.clipboard.writeText(b.dataset.text).then(() => ctx?.toast?.('Copiado.'), () => {}); return; }
    if (kind === 'pick' && q) {
      const i = Number(b.dataset.i); answers.set(q.dataset.q, i);
      const blk = blockAt(q.dataset.q); q.outerHTML = questionHTML(blk, q.dataset.q);
      if (blk.correcta === i) burst(r.querySelector(`[data-q="${CSS.escape(q.dataset.q)}"]`));
      return;
    }
    if (kind === 'check' && q) { answers.set(q.dataset.q, [...q.querySelectorAll('input.lb-blank')].map((x) => x.value)); const blk = blockAt(q.dataset.q); q.outerHTML = questionHTML(blk, q.dataset.q); return; }
    if (kind === 'reveal' && q) { answers.set(q.dataset.q, true); q.outerHTML = questionHTML(blockAt(q.dataset.q), q.dataset.q); drawMath(); return; }
    if (kind === 'step' || kind === 'all') { const ex = b.closest('[data-ex]'); const key = ex.dataset.ex; const blk = blockAt(key); walked.set(key, kind === 'all' ? blk.pasos.length : Math.min(blk.pasos.length, (walked.get(key) ?? 0) + 1)); ex.outerHTML = blockHTML(blk, key); drawMath(); return; }
    if (kind === 'scene') {
      const fig = b.closest('figure.escena'); const e = fig && scenes.get(fig.dataset.escena); if (!e) return;
      const key = fig.dataset.escena;
      if (b.dataset.go === 'play') {
        if (fig.dataset.playing) { clearInterval(Number(fig.dataset.playing)); delete fig.dataset.playing; b.textContent = '▶ Reproducir'; return; }
        let i = -1; b.textContent = 'Pausa';
        const t = setInterval(() => { i += 1; if (i >= e.pasos.length || !fig.isConnected) { clearInterval(t); delete fig.dataset.playing; b.textContent = '▶ Reproducir'; return; } sceneAt.set(key, i); escenaShow(fig, e, i); }, 2600);
        fig.dataset.playing = String(t); return;
      }
      const i = Math.max(-1, Math.min(e.pasos.length - 1, (sceneAt.get(key) ?? -1) + Number(b.dataset.go)));
      sceneAt.set(key, i); escenaShow(fig, e, i); return;
    }
    if (kind === 'sim-pick' && q) { answers.set(q.dataset.q, Number(b.dataset.i)); for (const o of q.querySelectorAll('.lb-opt')) o.classList.toggle('sel', o === b); return; }
    if (kind === 'sim-grade') { simKeep(r); sim.done = true; $('[data-sim]', r).outerHTML = simHTML(sim.qs); drawMath(); return; }
    if (kind === 'sim-again') { for (const k of [...answers.keys()]) if (k.startsWith('sim:')) answers.delete(k); sim = { done: false }; $('[data-sim]', r).outerHTML = simHTML(finalQs()); return; }
    if (kind === 'flip') { deck.flipped = !deck.flipped; $('[data-cards]', r).innerHTML = cardsHTML(); $('.lb-flip', r)?.focus(); return; }
    if (kind === 'card-ok' || kind === 'card-no') { if (kind === 'card-ok') deck.known += 1; else deck.list.push(deck.list[deck.i]); deck.i += 1; deck.flipped = false; $('[data-cards]', r).innerHTML = cardsHTML(); $('.lb-flip', r)?.focus(); return; }
    if (kind === 'cards-again') { deck = null; $('[data-cards]', r).innerHTML = cardsHTML(); return; }
    if (kind === 'vis') { await busy(b, async () => { await setVisibility(b.dataset.v); const pop = !!$('.lb-sharepop', r); repaint(); if (sharedNow()) ensureKudos().then(paintReactions); if (pop) { $('.lb-top', r).insertAdjacentHTML('afterend', sharePopHTML()); placeShare(r); } ctx?.toast?.(b.dataset.v === 'private' ? 'Ahora solo la ves tú.' : b.dataset.v === 'link' ? 'Lista: la lee quien tenga el enlace. Cópialo arriba.' : 'Lista: aparece para todos en Studium.'); }); return; }
    if (kind === 'solo') { keepLocal(SOLO, G.id, b.dataset.v ? 1 : null); repaint(); return; }
    if (kind === 'tpl') { await busy(b, async () => { await setPlantilla(b.dataset.v); for (const c of r.querySelectorAll('[data-es="tpl"]')) { c.classList.toggle('on', c.dataset.v === plantillaNow()); c.setAttribute('aria-pressed', String(c.dataset.v === plantillaNow())); } }); return; }
    if (kind === 'tpl-bring') { b.closest('.lb-tplrow')?.querySelector('[data-es-file="tpl"]')?.click(); return; }
    if (kind === 'tpl-base') { download('plantilla-studium.css', TPL.BASE_CSS, 'text/css'); return; }
    if (kind === 'reac') { const on = b.checked; b.disabled = true; try { await setReactions(on); paintReactions(); for (const x of r.querySelectorAll('[data-es="reac"]')) x.checked = on; ctx?.toast?.(on ? 'Los demás verán cuántas reacciones tiene.' : 'El número queda oculto para los demás.'); } catch (e) { b.checked = !on; ctx?.toast?.(`No se pudo guardar: ${e?.message ?? e}`); } finally { b.disabled = false; } return; }
    if (kind === 'ask-open') { openAsk(r, 'change'); return; }
    if (kind === 'rest') { openAsk(r, 'rest'); return; }
    if (kind === 'bridge-check') { await busy(b, async () => { await ai.checkBridge(); await ai.bridgeFolders().catch(() => {}); for (const box of r.querySelectorAll('.lb-run')) box.outerHTML = runHTML(); }); return; }
    if (kind === 'folder') { await busy(b, async () => { const f = await lendFolder(!!b.dataset.here); ctx?.toast?.(`Tu IA trabajará en «${f.name}».`); for (const box of r.querySelectorAll('.lb-run')) box.outerHTML = runHTML(); }); return; }
    // Hiding the panel never stops the AI (his words: it could not be hidden to keep reading while it worked).
    if (kind === 'ask-close' || kind === 'ask-hide') { $('.lb-askpanel', r).hidden = true; return; }
    if (kind === 'collect') { stopped = false; await busy(b, async () => { const got = await collect(boxOf(b)); if (!got) return; repaint(); ctx?.toast?.(`Aplicado lo que escribió tu IA${got.learned ? `; anotó ${got.learned} ${got.learned === 1 ? 'aprendizaje' : 'aprendizajes'}` : ''}.`); }); return; }
    if (kind === 'collect-open' || kind === 'collect-change') { await collectFolder(r, { change: kind === 'collect-change' }); return; }
    if (kind === 'collect-close') { $('.lb-collectpanel', r)?.remove(); return; }
    if (kind === 'collect-run') { const run = folderRuns[Number(b.dataset.i)]; if (!run) return; await busy(b, async () => { const w = await applyRun(run); $('.lb-collectpanel', r)?.remove(); repaint(); ctx?.toast?.(`Aplicado lo que tu IA escribió el ${C.whenOf(run.newest)} (${w.length} ${w.length === 1 ? 'parte' : 'partes'}). Si no era esto, «Deshacer el último cambio» en ⋯.`); }); return; }
    if (kind === 'collect-apply') { await busy(b, async () => { const w = await collectApply(b); if (!w) return; $('.lb-collectpanel', r)?.remove(); repaint(); ctx?.toast?.(`Recogido y aplicado (${w.length} ${w.length === 1 ? 'parte' : 'partes'}). Si no era esto, «Deshacer el último cambio» en ⋯.`); }); return; }
    if (kind === 'collect-forget') { keepLocal(PENDING, G.id, null); repaint(); return; }
    if (kind === 'stop') { stopped = true; ctl?.abort(); return; }
    if (kind === 'share-open') { closeMenus(null); const p = $('.lb-sharepop', r); if (p) { p.remove(); return; } $('.lb-top', r).insertAdjacentHTML('afterend', sharePopHTML()); placeShare(r); return; }
    if (kind === 'share-close') { $('.lb-sharepop', r)?.remove(); return; }
    if (kind === 'listen') { if (L$) listenClose(); else listenOpen(); return; }
    if (kind === 'listen-close') { listenClose(); return; }
    if (kind === 'listen-play') { listenPlay(); return; }
    if (kind === 'listen-next') { listenMove(1); return; }
    if (kind === 'listen-prev') { listenMove(L$ && L$.i > 2 ? 0 : -1); return; }
    if (kind === 'listen-back') { listenJump(-1); return; }
    if (kind === 'listen-skip') { if (L$?.thinking) { L$.skipWait = true; return; } listenJump(1); return; }
    // Taking the guide out (his words, 2026-11-30): a page of its own, or the browser's «Guardar como PDF». A guide brought
    // as an HTML page goes out as the page it is.
    if (kind === 'export-html') {
      $('.lb-more', r)?.removeAttribute('open');
      if (isHTML()) { download(`${slug(G.title)}.html`, G.html ?? '', 'text/html'); return; }
      await exportHTML({ root: $('.lb-app', r), title: `${G.title}${G.course ? ` · ${G.course}` : ''}`, frameHTML: (f) => (f.dataset.figura ? figs.get(f.dataset.figura) ?? null : null), extra: isTrabajo() && citationFor(G.id) ? `<section class="lb-book"><h2>Uso de inteligencia artificial</h2><pre style="white-space:pre-wrap;font:14px/1.5 var(--body)">${esc(citationFor(G.id))}</pre></section>` : '' });
      return;
    }
    if (kind === 'export-pdf') { $('.lb-more', r)?.removeAttribute('open'); exportPDF($('.lb-app', r)); return; }
    if (kind === 'hist-open') { $('.lb-more', r)?.removeAttribute('open'); const p = $('.lb-histpanel', r); if (p) { p.outerHTML = historyHTML(); $('.lb-histpanel', r).hidden = false; } return; }
    if (kind === 'hist-close') { $('.lb-histpanel', r).hidden = true; return; }
    if (kind === 'hist-see') {
      await busy(b, async () => { const v = G.versions.find((x) => x.id === b.dataset.v); if (!v) return; if (v.id === G.head?.id) leaveVersion(); else await viewVersion(v); repaint(); (scroller() ?? window).scrollTo?.({ top: 0 }); });
      return;
    }
    if (kind === 'bring') {
      await busy(b, async () => { const name = await bringTopic(b.dataset.t); repaint(); document.getElementById(`lb-${b.dataset.t}`)?.scrollIntoView({ block: 'start' }); if (name) ctx?.toast?.(`«${name}» está ahora en la versión actual. Lo demás no cambió.`); });
      return;
    }
    if (kind === 'hist-leave') { leaveVersion(); repaint(); return; }
    if (kind === 'hist-back') {
      await busy(b, async () => {
        const v = G.versions.find((x) => x.id === b.dataset.v); if (!v) return;
        leaveVersion(); await restore(v); repaint(); (scroller() ?? window).scrollTo?.({ top: 0 });
        ctx?.toast?.(`Volviste a la versión ${v.n}. Lo que pidas ahora es una rama nueva; la que tenías sigue en el historial.`);
      });
      return;
    }
    if (kind === 'undo') { await busy(b, async () => { await undoChange(); repaint(); ctx?.toast?.('Volvió como estaba antes del último cambio. El cambio sigue en el historial.'); }); return; }
    if (kind === 'write') { stopped = false; await busy(b, async () => { await write(boxOf(b)); repaint(); }); return; }
    if (kind === 'write-topic') { stopped = false; await busy(b, async () => { await writeTopic(b.dataset.t, b.closest('.lb-card').appendChild(Object.assign(document.createElement('div'), { dataset: { live: '' } }))); repaint(); }); return; }
  });
  r.addEventListener('keydown', (ev) => {
    const panel = r.querySelector('.lb-askpanel');
    if (ev.key === 'Escape' && panel && !panel.hidden) { panel.hidden = true; r.querySelector('.lb-ask')?.focus(); return; }
    const hist = r.querySelector('.lb-histpanel');
    if (ev.key === 'Escape' && hist && !hist.hidden) { hist.hidden = true; return; }
    if (!G || !r.querySelector('.lb-app') || ev.target.closest('input, textarea, select')) return;
    if (!ev.target.closest('.lb-flip') && !ev.target.closest('[data-cards]')) return;
    if (ev.key === ' ') { ev.preventDefault(); r.querySelector('.lb-flip')?.click(); }
    if (deck?.flipped && ev.key === '1') r.querySelector('[data-es="card-ok"]')?.click();
    if (deck?.flipped && ev.key === '2') r.querySelector('[data-es="card-no"]')?.click();
  });
  r.addEventListener('change', (ev) => {
    if (!G || !r.querySelector('.lb-app')) return;
    const el = ev.target;
    if (el.matches('[data-es-watch]')) ai.setWatchTerminal(el.checked);
    if (el.matches('[data-es-cont]')) keepLocal(CONT, G.id, el.checked);
    if (el.matches('[data-es-listen-go]')) { listenMove(0, Number(el.value)); return; }
    if (el.matches('[data-es-voz]')) { voz.choose(el.value); return; }
    if (el.matches('[data-es-rate]')) { voz.setRate(Number(el.value)); return; }
    if (el.matches('[data-es-follow]') && L$) { L$.follow = el.checked; return; }
    if (el.name === 'first') { try { localStorage.setItem(FIRST, el.checked ? 'on' : 'off'); } catch { /* this time */ } }
    // Another AI chosen (ai.js keeps the choice): its own options (the window, the session) are shown.
    if (el.name === 'provider' && el.closest('.lb-run')) setTimeout(() => { for (const box of r.querySelectorAll('.lb-run')) box.outerHTML = runHTML(); }, 0);
  });
  r.addEventListener('submit', async (ev) => {
    if (!G || !ev.target.matches('[data-es-form]')) return;
    ev.preventDefault();
    const form = ev.target;
    const note = String(new FormData(form).get('note') ?? '').trim();
    if (!note) { form.querySelector('textarea').focus(); return; }
    stopped = false;
    if (form.dataset.mode === 'rest') {
      if (!G.rest) return;
      if (note !== G.rest.nota) G.rest = { ...G.rest, nota: note };
      const next = G.outline.temas.find((t) => !G.topics[t.id])?.id;
      await busy(form.querySelector('[type=submit]'), async () => {
        const w = await askRest(form.querySelector('[data-live]'));
        repaint();
        document.getElementById(`lb-${next ?? 'inicio'}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        ctx?.toast?.(`Listo: ${w.length} ${w.length === 1 ? 'tema reescrito' : 'temas reescritos'} con tus cambios.`);
      });
      return;
    }
    // A converted older guide may become several topics: the first one alone is offered even if it had one.
    const first = !!form.querySelector('[name=first]')?.checked && (G.legacy || (G.outline?.temas.length ?? 0) > 1);
    stopped = false;
    await busy(form.querySelector('[type=submit]'), async () => {
      const { written: w, learned } = await askChange(note, first, form.querySelector('[data-live]'));
      repaint();
      const target = first ? document.getElementById(`lb-${G.rest?.modelo || 'inicio'}`) : null;
      (target ?? document.getElementById('lb-inicio'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const told = learned ? ` Tu IA anotó ${learned} ${learned === 1 ? 'aprendizaje' : 'aprendizajes'} de tu corrección; Studium los revisa antes de usarlos.` : '';
      ctx?.toast?.(`${first ? 'Listo el primer tema con tus cambios: léelo y decide si sigo con el resto.' : `Listo: cambié ${w.filter((x) => x !== 'esquema').length} temas${w.includes('esquema') ? ' y el esquema' : ''}.`}${told}`);
    });
  });
}
const finalQs = () => (G.outline.simulacro.preguntas.length ? G.outline.simulacro.preguntas : Object.values(G.topics).flatMap((t) => t.secciones.flatMap((s) => s.bloques.filter((b) => b.tipo === 'pregunta'))).slice(0, 12));
function simKeep(r) {
  for (const q of r.querySelectorAll('[data-sim] [data-q]')) {
    const blanks = [...q.querySelectorAll('input[data-sim]')];
    const text = q.querySelector('[data-sim-text]');
    if (blanks.length) answers.set(q.dataset.q, blanks.map((x) => x.value));
    if (text) answers.set(q.dataset.q, text.value.trim());
  }
}
function blockAt(key) {
  if (key.startsWith('sim:')) return sim.qs[Number(key.slice(4))];
  const [sec, j] = key.split(':');
  for (const t of Object.values(G.topics)) { const s = t.secciones.find((x) => x.id === sec); if (s) return s.bloques[Number(j)]; }
  return null;
}
// A small burst on a right answer: the reward is seen, not read.
function burst(el) {
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const s = document.createElement('span'); s.className = 'lb-burst'; s.setAttribute('aria-hidden', 'true');
  el.append(s); setTimeout(() => s.remove(), 900);
}

/* ---------- entry points ---------- */
export function mountEstudio(context) { ctx = context; }
// A guide just created by the questions of «Empezar una guía nueva»: written here, by this engine, as soon as it opens.
const WRITE_NOW = 'studium-lb-write';
export function writeWhenOpened(id) { try { sessionStorage.setItem(WRITE_NOW, id); } catch { /* the button is there */ } }
export async function openEstudio(id) {
  const r = root();
  wire(r);
  if (G?.id !== id || G.viewer !== uid()) {
    r.innerHTML = '<p class="tjg-status">Abriendo tu guía…</p>';
    G = await loadGuide(id).catch((e) => { console.warn(e); return null; });
    if (!G) { r.innerHTML = '<p class="tjg-status">Esa guía no existe, o su dueño no la compartió contigo (si te pasaron el enlace, pídele que en ⋯ elija «Con el enlace» o «Todo Studium»). <a href="#/estudiar">Volver a Estudiar</a></p>'; return; }
    G.viewer = uid();
    // The wait for «Seguir con el resto» used to live on one device (and hid the other topics); it lives now in the
    // guide's history (G.rest, from the latest version). The request kept on this device is longer than any other copy
    // (the AI log keeps 20 000 characters): it is taken into the wait, saved with the next version, and only then the old
    // key goes.
    const was = local('studium-lb-rest')[id];
    if (was?.note && G.rest) {
      if (was.note.length > (G.rest.nota ?? '').length && was.note.startsWith((G.rest.nota ?? '').slice(0, 300))) G.rest = { ...G.rest, nota: was.note };
      else keepLocal('studium-lb-rest', id, null);
    }
    answers.clear(); walked.clear(); sim = { done: false }; deck = null;
    loadLearned();
  }
  tplMine = await TPL.myTemplates().catch(() => []);
  if (isTrabajo() && !G.shared && !groupOf(id)) await reloadGroup(id);
  paint();
  if (sharedNow()) ensureKudos().then(() => { if (G?.id === id) paintReactions(); });
  (scroller() ?? window).scrollTo?.({ top: 0 });
  let now = '';
  try { now = sessionStorage.getItem(WRITE_NOW); if (now === id) sessionStorage.removeItem(WRITE_NOW); } catch { /* none */ }
  if (now === id && !G.outline && ai.ready()) r.querySelector('[data-es="write"]')?.click();
}
export const isOpen = () => !!G && !!root()?.querySelector('.lb-app');
