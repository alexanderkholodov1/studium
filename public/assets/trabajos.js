// «Trabajos»: a group assignment solved with a guide. The statement and the rubric become, with the person's own AI, a
// solution guide that reaches the final deliverable, split in parts (Persona A, B, C…) and written so that every
// member writes and understands each line. It reads like a study guide, top to bottom, one chapter after another
// (rules/one-path-step-by-step in caspian-kb): no tabs, no forms. A new trabajo is a short conversation, one question
// per screen. Each step ends with two quiet checks («Lo hice», «Lo entiendo») and «No lo entiendo», which the person's
// quick AI answers at once (no chat between members). GitHub marks a step done from a commit that names it; at the end
// the group downloads the citation of how AI was used.
// Data (firestore.rules, «Trabajos»): trabajos/{tid} with miembros, partes, hitos, avance and ia; misTrabajos/{uid}.
import {
  doc, getDoc, getDocs, setDoc, deleteDoc, collection, writeBatch, serverTimestamp, Bytes, query, where, limit,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth, gzip, gunzip, loadProfile, loadSchedule, publishContribution, remove as removeItem } from './data.js';
import { guessTheme } from './themes.js';
import * as TPLS from './plantillas.js';
import * as ai from './ai.js';
import { prepare } from './files.js';
import * as amigos from './amigos.js';
import { communityOf } from './settings.js';
import { reunionBlock, wireReunion, resetReunion } from './reunion.js';
import { bridgeSteps, pairBridge, findBridgeSay, toolsHTML, claudeInstallHTML } from './space.js';
import { LETTERS, outlinePrompt as tjOutline, milestonePrompt as tjMilestone, wholePrompt as tjWhole, adjustPrompt as tjAdjust, ADJUST_KINDS, TUTOR as TJ_TUTOR, parseJSON, cleanOutline, cleanMilestone } from './trabajo-prompts.js';
// A study guide is written and read by its own engine (estudio.js, estudio-libro.js); here, only its questions are
// asked, and the last one shows the exact instructions that engine sends.
import * as EL from './estudio-libro.js';
import { writeWhenOpened, shareGuide, guideLink, openEstudio, repaintBook } from './estudio.js';
import * as V from './versiones.js';
import * as HG from './guia-html.js';
import { tape } from './wip.js';
import { loadLearned, lessonsOf, proposeLessons } from './aprendizajes.js';
import { escenaHTML, escenaShow, cleanEscena } from './escena.js';
import { prefs } from './prefs.js';
import { infoButton } from './docs.js';
import { exportHTML, exportPDF } from './exporta.js';
import { kudosBox, kudosTally, ensureKudos } from './community.js';

// «Estudiar» keeps its guides where trabajos are kept (a trabajo whose prefs say kind «estudio», for one person), and
// asks its questions here; since 2026-11-28 (his words: «Haz un motor nuevo para estudios, trabajos es muy distinto»)
// a study guide is written, read and changed by its own engine, estudio.js. The study branches left in this file's
// reader are no longer reached.
const isStudy = (x) => x?.prefs?.kind === 'estudio' || x?.kind === 'estudio';
// The guide open now, or else the draft being answered.
const study = () => (T ? isStudy(T) : isStudy(draft));
const outlinePrompt = (a) => (study() ? EL.outlinePrompt(a) : tjOutline(a));
const milestonePrompt = (a) => tjMilestone(a);
const wholePrompt = (a) => (study() ? EL.wholePrompt(a) : tjWhole(a));
const adjustPrompt = (a) => tjAdjust(a);
const tutorPrompt = () => (study() ? EL.TUTOR : TJ_TUTOR);
const ADJ_KINDS = () => ADJUST_KINDS;

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => auth.currentUser?.uid ?? '';
const tRef = (tid, ...rest) => doc(db, 'trabajos', tid, ...rest);
const pack = async (value) => Bytes.fromUint8Array(await gzip(typeof value === 'string' ? value : JSON.stringify(value)));
const unpack = async (bytes) => (bytes ? gunzip(bytes.toUint8Array()) : '');
const COLORS = ['var(--blue)', 'var(--red)', 'var(--teal)', 'var(--butter)', 'var(--sky)', 'var(--peach)', 'var(--blue-2)', 'var(--red-2)'];
const colorOf = (letter) => COLORS[Math.max(0, LETTERS.indexOf(letter))];
const MAX_LOG = 150;
const MAX_PROMPT = 3000;
// GitHub's token prefixes, built so that no token-looking text sits in the code (tools/check.mjs looks for keys).
const PAT = ['github', 'pat', ''].join('_');
const CLASSIC = ['gh', 'p_'].join('');

let ctx = null;
let root = null;
// What the knowledge graph knows of a course, and its context for the AI (contribute.js gives both).
let graphOf = null;
export function useGraph(g) { graphOf = g; }
// The trabajo open now, and how it is being read.
let T = null;
let onlyMine = false;
const asking = new Map();
// A new trabajo, one question at a time.
let draft = null;

/* ---------- a little formatting, always escaped first ---------- */
// Terms of the glossary get their definition on hover, the first time they appear in each paragraph.
let terms = [];
// Only in the text, never inside a tag or another term's definition (a definition that names another term printed
// «…">ospfd» in the guide, his report of 2026-11-28).
function withTerms(html) {
  let out = html;
  const low = html.toLowerCase();
  for (const g of terms) {
    if (!low.includes(g.low)) continue;
    const parts = out.split(/(<[^>]*>)/);
    let inside = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const p = parts[i];
      if (i % 2) { if (/^<dfn\b/i.test(p)) inside += 1; else if (/^<\/dfn>/i.test(p)) inside -= 1; continue; }
      if (inside || !g.rx.test(p)) continue;
      parts[i] = p.replace(g.rx, (m, pre, word) => `${pre}<dfn title="${g.def}">${word}</dfn>`);
      break;
    }
    out = parts.join('');
  }
  return out;
}
let termsOf = null;
function prepareTerms() {
  if (termsOf === T.outline) return;
  termsOf = T.outline;
  terms = (T.outline?.glosario ?? []).filter((g) => g.termino.length > 1).sort((a, b) => b.termino.length - a.termino.length).map((g) => ({
    low: g.termino.toLowerCase(), def: esc(`${g.siglas ? `${g.termino}: ${g.siglas}. ` : ''}${g.definicion}`),
    rx: new RegExp(`(^|[^\\wáéíóúñ])(${g.termino.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[^\\wáéíóúñ]|$)`, 'i'),
  }));
}
function inline(s) {
  return String(s).split('`').map((part, i) => (i % 2 ? `<code>${esc(part)}</code>` : withTerms(esc(part).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')))).join('');
}
function md(text) {
  const blocks = String(text ?? '').split(/```/);
  return blocks.map((b, i) => {
    if (i % 2) return `<pre class="tj-pre"><code>${esc(b.replace(/^[a-z]*\n/, ''))}</code></pre>`;
    return b.split(/\n{2,}/).map((para) => {
      const lines = para.split('\n').filter((l) => l.trim());
      if (!lines.length) return '';
      if (lines.every((l) => /^\s*[-*]\s/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s/, ''))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }).join('');
}
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const bar = (p, color = 'var(--teal)') => `<span class="tj-bar" style="--tj-p:${p}%;--tj-c:${color}"><i></i></span>`;
const lower = (s) => { const t = String(s ?? '').trim(); return t ? t[0].toLowerCase() + t.slice(1) : ''; };

/* ---------- data ---------- */
async function myIds() {
  const s = await getDoc(doc(db, 'misTrabajos', uid())).catch(() => null);
  return s?.exists() ? s.data().ids ?? [] : [];
}
async function keepIds(ids) {
  await setDoc(doc(db, 'misTrabajos', uid()), { ids: [...new Set(ids)].slice(0, 60), updated: serverTimestamp() });
}
function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const madeBy = (r) => ({ provider: ['anthropic', 'openai', 'gemini'].includes(r.provider) ? r.provider : 'other', model: String(r.model ?? '').slice(0, 80), effort: ['', 'low', 'medium', 'high', 'xhigh'].includes(r.effort) ? r.effort : '' });

async function loadTrabajo(tid) {
  const snap = await getDoc(tRef(tid));
  if (!snap.exists()) return null;
  const d = snap.data();
  const [members, parts, hitos, avance, ia] = await Promise.all(['miembros', 'partes', 'hitos', 'avance', 'ia'].map((c) => getDocs(collection(db, 'trabajos', tid, c))));
  const t = {
    id: tid, viewer: uid(), ...d, statement: await unpack(d.statement), outline: d.outline ? JSON.parse(await unpack(d.outline)) : null,
    members: members.docs.map((m) => ({ uid: m.id, name: m.data().name })),
    taken: Object.fromEntries(parts.docs.map((p) => [p.id, p.data().uid])),
    hitos: {}, avance: {}, ia: {},
  };
  for (const h of hitos.docs) { try { t.hitos[h.id] = { ...JSON.parse(await unpack(h.data().data)), by: h.data().by, ai: h.data().ai }; } catch { /* unreadable: written again */ } }
  for (const a of avance.docs) t.avance[a.id] = a.data().steps ?? {};
  for (const l of ia.docs) t.ia[l.id] = l.data().log ?? [];
  return t;
}
/* ---------- who sees the guide: private, by link, public ---------- */
// His words: he did not find natively where to set who sees a guide (private, shared by link, public). The trabajo
// itself never leaves its group (its invitation code would let anyone in): what is shared is a read-only copy in
// publicas/{tid} (firestore.rules), the outline and the chapters, plus the statement of a trabajo. Never the members,
// the progress, the AI log or a student's own notes. The owner's copy follows the guide after every write of the AI.
const VIS = {
  private: { icon: '', name: 'Privada' },
  link: { icon: '', name: 'Con enlace' },
  public: { icon: '', name: 'Pública' },
};
const visOf = (t = T) => (VIS[t?.prefs?.visibility] ? t.prefs.visibility : 'private');
const pRef = (tid, ...rest) => doc(db, 'publicas', tid, ...rest);
async function loadPublic(tid) {
  const snap = await getDoc(pRef(tid));
  if (!snap.exists()) return null;
  const d = snap.data();
  const hitos = {};
  for (const h of (await getDocs(collection(db, 'publicas', tid, 'hitos'))).docs) { try { hitos[h.id] = JSON.parse(await unpack(h.data().data)); } catch { /* skipped */ } }
  return {
    id: tid, viewer: uid(), readonly: true, title: d.title, course: d.course ?? '', deadline: d.deadline ?? '', owner: d.owner, ownerName: d.ownerName ?? '',
    prefs: { kind: d.kind === 'estudio' ? 'estudio' : undefined, template: d.template, visibility: d.visibility, reacciones: d.reacciones !== false },
    statement: d.statement ? await unpack(d.statement) : '', outline: JSON.parse(await unpack(d.outline)),
    members: [], taken: {}, hitos, avance: {}, ia: {}, parts: 1,
  };
}
async function publishCopy(vis) {
  if (!T?.outline) throw new Error('Primero tu IA tiene que escribir la guía.');
  const batch = writeBatch(db);
  batch.set(pRef(T.id), {
    title: String(T.title).slice(0, 160), course: String(T.course ?? '').slice(0, 120), kind: study() ? 'estudio' : 'trabajo', visibility: vis, owner: uid(),
    ownerName: (await myName()).slice(0, 40), outline: await pack({ ...T.outline, razonamiento: undefined }), template: templateOf(), deadline: String(T.deadline ?? '').slice(0, 40), reacciones: T.prefs?.reacciones !== false,
    ...(study() ? {} : { statement: await fitStatement(T.statement ?? '') }), encoding: 'gzip', updated: serverTimestamp(),
  });
  for (const [hid, h] of Object.entries(T.hitos)) { const { by: _b, ai: _a, ...data } = h; batch.set(pRef(T.id, 'hitos', hid), { data: await pack(data), encoding: 'gzip', updated: serverTimestamp() }); }
  await batch.commit();
}
// «Hacer mi copia» (his words, 2026-11-24: guides, even public, are rewritten only by their owners; a student who wants
// to adapt a public guide forks it). A new guide owned by the reader, private, with the outline and every chapter as
// they are now, and where it came from; the original never changes. Two writes, as the rules ask: the guide with its
// first member, then its chapters (a chapter is written only by a member, checked before the write).
async function forkGuide() {
  if (!T?.readonly || !T.outline) throw new Error('Esta guía no se puede copiar.');
  const s = T.prefs?.kind === 'estudio';
  const ref = doc(collection(db, 'trabajos'));
  const code = newCode();
  const letters = new Set(T.outline.hitos.flatMap((h) => (h.pasos ?? []).map((x) => x.parte)).filter(Boolean));
  const parts = s ? 1 : Math.max(1, Math.min(8, letters.size || 1));
  const from = `(Copia de la guía «${T.title}»${T.ownerName ? `, de ${T.ownerName}` : ''}, hecha en Studium el ${new Date().toLocaleDateString('es')}.)`;
  const batch = writeBatch(db);
  batch.set(ref, {
    title: String(T.title).slice(0, 160), course: String(T.course ?? '').slice(0, 120), group: '', deadline: String(T.deadline ?? '').slice(0, 40),
    prefs: { ...(s ? STUDY_DEFAULT : PREF_DEFAULT), template: T.prefs?.template || templateOf(), visibility: 'private', forkOf: T.id },
    parts, owner: uid(), code, statement: await fitStatement(`${T.statement ? `${T.statement}\n\n` : ''}${from}`), outline: await pack(T.outline),
    encoding: 'gzip', created: serverTimestamp(), updated: serverTimestamp(),
  });
  batch.set(doc(db, 'trabajos', ref.id, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() });
  await batch.commit();
  const chapters = writeBatch(db);
  for (const [hid, h] of Object.entries(T.hitos ?? {})) chapters.set(doc(db, 'trabajos', ref.id, 'hitos', hid), { data: await pack(h), encoding: 'gzip', by: uid(), updated: serverTimestamp() });
  await chapters.commit();
  await keepIds([...(await myIds()), ref.id]);
  return { id: ref.id, study: s };
}
async function unpublish() {
  const batch = writeBatch(db);
  for (const h of (await getDocs(collection(db, 'publicas', T.id, 'hitos')).catch(() => null))?.docs ?? []) batch.delete(h.ref);
  batch.delete(pRef(T.id));
  await batch.commit().catch((e) => { if (!/not-found|permission/i.test(String(e?.code ?? e))) throw e; });
}
async function setVisibility(vis) {
  if (vis === 'private') await unpublish(); else await publishCopy(vis);
  T.prefs = { ...(T.prefs ?? {}), visibility: vis };
  await setDoc(tRef(T.id), { prefs: T.prefs, updated: serverTimestamp() }, { merge: true });
}
// «Sumar al grafo de conocimiento» (plan §12b): the guide's anonymous summary joins the knowledge map as a contribution
// of its course: the course as the university has it (class, professor, semester), the evaluation, its topics and the
// terms of its glossary with their definitions. Never the person's material, chapters, name or progress. On by
// default for a new study guide, off for a trabajo (asked on the last question of the wizard); a guide made before
// this existed stays out until its owner turns it on, in «Compartir»; it follows the guide's changes.
const inGraph = (t = T) => t?.prefs?.alGrafo === true;
export function graphSummary(t) {
  const o = t?.outline;
  if (!o || !String(t.course ?? '').trim()) return null;
  const terms = (o.glosario ?? []).filter((g) => String(g.termino ?? '').trim().length > 1).slice(0, 150);
  // A study guide's outline has «temas»; a trabajo's, «hitos». What the guide set aside does not count.
  const topics = (o.temas ?? o.hitos ?? []).filter((h) => !h.fuera && !h.extra).map((h) => String(h.titulo ?? '').trim()).filter(Boolean).slice(0, 60);
  const concepts = [
    ...terms.map((g) => ({ name: String(g.termino).trim().slice(0, 120), aka: [g.siglas, g.en].map((x) => String(x ?? '').trim()).filter((x) => x && x.length <= 60).slice(0, 3), summary: String(g.definicion ?? '').replace(/^\(tu .*\)$/, '').slice(0, 400) })),
    ...topics.map((name) => ({ name: name.slice(0, 120) })),
  ].filter((c, i, all) => all.findIndex((x) => x.name.toLowerCase() === c.name.toLowerCase()) === i).slice(0, 200);
  if (!concepts.length) return null;
  const c = t.clase ?? {};
  const kind = isStudy(t) ? 'summary' : c.kind === 'laboratorio' ? 'lab' : 'homework';
  const meta = { kind, course: String(t.course).trim().slice(0, 80), title: String(t.title || o.titulo || t.course).slice(0, 120), theme: guessTheme(t.course), visibility: 'public',
    ...(c.code ? { code: String(c.code).slice(0, 30) } : {}), ...(c.prof ? { professor: String(c.prof).slice(0, 80) } : {}), ...(c.term ? { term: c.term } : {}),
    ...(c.kind && c.kind !== 'teoria' ? { stage: { ejercicios: 'Ejercicios', laboratorio: 'Laboratorio', otra: 'Otra' }[c.kind] } : {}) };
  return { meta, data: { concepts, questions: [], examples: [], plan: { units: topics.map((title) => ({ title, concepts: [title] })) } } };
}
// Reads the guide as Firestore holds it (the book writes its latest version there), so the summary is always the
// current one, whichever page changed it. Returns the contribution's id ('' when it is not in the graph).
const graphTimers = new Map();
export function syncGraphOf(tid, { now = false } = {}) {
  const run = async () => {
    const snap = await getDoc(tRef(tid));
    if (!snap.exists() || snap.data().owner !== uid()) return '';
    const d = snap.data();
    const prefsNow = d.prefs ?? {};
    const was = prefsNow.grafo ?? '';
    const outline = d.outline ? JSON.parse(await unpack(d.outline)) : null;
    const sum = prefsNow.alGrafo === true ? graphSummary({ ...d, prefs: prefsNow, outline }) : null;
    let id = was;
    if (sum) id = await publishContribution(uid(), sum.meta, sum.data, was || undefined);
    else if (was) { await removeItem({ type: 'contribution', id: was }); id = ''; }
    if (id !== was) {
      await setDoc(tRef(tid), { prefs: { grafo: id }, updated: serverTimestamp() }, { merge: true });
      if (T?.id === tid) T.prefs = { ...(T.prefs ?? {}), grafo: id };
    }
    return id;
  };
  clearTimeout(graphTimers.get(tid));
  if (now) return run();
  graphTimers.set(tid, setTimeout(() => run().catch((e) => console.warn('graph', e)), 1500));
  return null;
}
function syncGraph(now = false) {
  if (!T || T.readonly || T.owner !== uid()) return null;
  return syncGraphOf(T.id, { now });
}
let syncing = null;
function syncPublic() {
  if (!T || T.readonly || T.owner !== uid() || visOf() === 'private') return;
  clearTimeout(syncing);
  const tid = T.id;
  syncing = setTimeout(() => { if (T?.id === tid) publishCopy(visOf()).catch((e) => console.warn('public copy', e)); }, 1500);
}
const shareLink = () => `${location.origin}${location.pathname}#/${study() ? 'estudio' : 'trabajos'}/${T.id}`;
function sharePanel() {
  const now = visOf();
  const s = study();
  const opt = (v, why) => `<label class="tj-pick ${now === v ? 'on' : ''}"><input type="radio" name="vis" value="${v}" ${now === v ? 'checked' : ''}> <span><b>${VIS[v].name}</b><br><small>${why}</small></span></label>`;
  return `<form class="tj-sharecard" data-share-form><div class="tj-fighead"><b>¿Quién ve esta guía?</b><button type="button" class="ask" data-tj="share-close">Cerrar</button></div>
      ${opt('private', s ? 'Solo tú.' : 'Solo los miembros del grupo, los que invitas.')}
      ${opt('link', 'Cualquiera con una cuenta de Studium que tenga el enlace puede leerla. No aparece en ninguna lista.')}
      ${opt('public', 'Aparece en Guías para todos en Studium, con tu nombre.')}
      ${s ? '' : `<p class="tj-warn small" data-share-warn ${now === 'private' ? 'hidden' : ''}>Antes de compartirla: si el trabajo todavía no se entrega, otros grupos podrían copiarlo; y si el enunciado pide que no se publique (por ejemplo, un repositorio privado), déjala privada.</p>`}
      <p class="mut small">Se comparte ${s ? 'la guía, sin tu material ni lo que marcaste' : 'la guía y el enunciado; nunca los miembros, el avance ni el registro de uso de IA'}. Quien la abre la lee sin poder cambiar nada. Cuando tu IA la ajusta, la copia compartida se actualiza sola.</p>
      <p class="tj-sharelink" ${now === 'private' ? 'hidden' : ''}><input readonly value="${esc(shareLink())}" aria-label="Enlace de la guía"> <button type="button" class="act" data-tj="share-copy">Copiar el enlace</button></p>
      <label class="tj-reacopt"><input type="checkbox" name="reacciones" ${T.prefs?.reacciones !== false ? 'checked' : ''}> Mostrar cuántas reacciones tiene (corazones y demás), en Guías y en la guía</label>
      <label class="tj-reacopt"><input type="checkbox" name="alGrafo" ${inGraph() ? 'checked' : ''}> Sumar su resumen al grafo de conocimiento, sin tu nombre: la materia, su clase, el profesor, el semestre, sus temas y su glosario. Nunca tu material ni tu avance.</label>
      <p><button type="submit" class="act">Guardar</button> <span class="mut small" data-share-status role="status"></span></p>
      <div class="tj-sharewrite"><b>¿Quién puede cambiarla?</b>
        <p class="mut small">${(T.members ?? []).length > 1 ? `Tú y ${(T.members ?? []).length - 1} ${(T.members ?? []).length === 2 ? 'persona que invitaste' : 'personas que invitaste'}: pueden escribir sus capítulos y pedirle cambios a su IA; el esquema y quién la ve, solo tú.` : 'Solo tú. Quien la lee por el enlace o en Guías no puede cambiar nada; si quiere adaptarla a su manera, hace su propia copia («Hacer mi copia»), y la tuya no cambia.'}</p>
        <p><button type="button" class="ask" data-tj="invite">Invitar a alguien a cambiarla</button></p></div></form>`;
}
async function saveAvance() {
  await setDoc(tRef(T.id, 'avance', uid()), { steps: T.avance[uid()] ?? {}, updated: serverTimestamp() });
}
async function logAI(entry) {
  if (entry.task === 'solution') syncPublic();
  const log = [...(T.ia[uid()] ?? []), { at: new Date().toISOString(), ...entry, prompt: String(entry.prompt ?? '').slice(0, MAX_PROMPT) }].slice(-MAX_LOG);
  T.ia[uid()] = log;
  await setDoc(tRef(T.id, 'ia', uid()), { log, updated: serverTimestamp() }).catch((e) => console.warn('ia log', e));
}

/* ---------- the person's AI, for this situation ---------- */
// What is needed depends on the trabajo and on what was brought, never a fixed «use a strong AI»: a few pages of text
// go with any AI (the free Gemini key is enough); PDFs and photos need one that reads them; a ZIP, code, a notebook or
// many files are read best on the person's own computer, through the bridge, in the folder of the trabajo.
const NAMES = { gemini: 'Gemini (gratis)', anthropic: 'Claude', openai: 'ChatGPT', otras: 'OpenRouter o Puter' };
function sizeText(n) { return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`; }
function analyze(files, text, kept = 0) {
  const k = { text: 0, pdf: 0, image: 0, office: 0, archive: 0, code: 0, other: 0 };
  let size = text.length + kept;
  for (const f of files) {
    size += f.size;
    const e = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
    if (e === 'pdf') k.pdf += 1;
    else if (/^(png|jpe?g|webp|gif|bmp)$/.test(e)) k.image += 1;
    else if (/^(docx|pptx|xlsx|odt|odp|ods|epub)$/.test(e)) k.office += 1;
    else if (/^(zip|rar|7z|tar|gz)$/.test(e)) k.archive += 1;
    else if (/^(ipynb|py|java|c|cpp|h|js|ts|r|m|sql|pkt|pka|pcap|pcapng)$/.test(e)) k.code += 1;
    else if (/^(txt|md|csv|json|html?)$/.test(e)) k.text += 1;
    else k.other += 1;
  }
  return { k, size, count: files.length + (text || kept ? 1 : 0) };
}
// The options for this situation, the recommended one first, each with why.
function options(an) {
  const { k, size, count } = an;
  const heavy = k.archive || k.code || k.other || count > 10 || size > 25e6;
  const reads = k.pdf || k.image || k.office;
  const bridge = { id: 'bridge', name: 'Trabajar en tu computadora', how: 'Con tu Claude o tu ChatGPT, por el puente de Studium, en la carpeta del trabajo.', vendor: 'anthropic', bridge: true,
    why: heavy ? 'Trajiste archivos comprimidos, código o muchos archivos: tu IA los lee mejor ahí mismo, en tu computadora, sin subirlos.' : 'Usa tu suscripción, sin pagar por uso, y lee tus archivos tal como son.' };
  const gemini = { id: 'gemini', name: 'Gemini, gratis', how: 'Con una clave gratis de Google, en un minuto.', vendor: 'gemini',
    why: reads ? 'Lee PDF y fotos, y para un enunciado de pocas páginas alcanza.' : 'Para un enunciado de texto alcanza, y no cuesta nada.' };
  const claude = { id: 'anthropic', name: 'Claude', how: 'Con tu cuenta de Claude: el puente o, si la tienes, una clave.', vendor: 'anthropic', bridge: true,
    why: 'Lee los PDF tal como son, con sus tablas y figuras.' };
  if (heavy) return [bridge, claude, gemini];
  if (reads && size > 8e6) return [claude, bridge, gemini];
  return [gemini, claude, bridge];
}
// Every way to connect an AI, as the settings offer them: the suggested one is marked, the connected ones say so.
const ALL_WAYS = [
  { key: 'bridge', name: 'Tu computadora, por el puente', note: 'Claude Code, Codex o Antigravity, con tu suscripción', vendor: 'anthropic', bridge: true, is: (w) => w.startsWith('bridge:') },
  { key: 'gemini', name: 'Gemini', note: 'gratis, con una clave de Google', vendor: 'gemini', is: (w) => w === 'gemini' },
  { key: 'anthropic', name: 'Claude, con clave', note: 'pagas por uso en tu cuenta de Anthropic', vendor: 'anthropic', is: (w) => w === 'anthropic' },
  { key: 'openai', name: 'ChatGPT, con clave', note: 'pagas por uso en tu cuenta de OpenAI', vendor: 'openai', is: (w) => w === 'openai' },
  { key: 'openrouter', name: 'OpenRouter', note: 'modelos gratis de varias empresas', vendor: 'otras', is: (w) => w === 'openrouter' },
  { key: 'puter', name: 'Puter', note: 'con tu cuenta de Puter', vendor: 'otras', is: (w) => w === 'puter' },
];
function allWays(best) {
  const now = ai.connected();
  const sugg = best.id === 'bridge' ? 'bridge' : best.id;
  return `<div class="tj-ways" id="tj-ways"><h3>Todas las formas de conectar tu IA</h3><div class="tj-ways-grid">${ALL_WAYS.map((w) => {
    const on = now.some(w.is);
    const btn = on ? '<span class="tj-ok">Conectada ✓</span>' : w.bridge ? '<button type="button" class="button ghost small" data-tj="pair-here">Conectar</button>'
      : `<button type="button" class="button ghost small" data-tj="connect" data-vendor="${w.vendor}">Conectar</button>`;
    return `<div class="tj-way ${w.key === sugg ? 'sugg' : ''} ${on ? 'on' : ''}"><b>${esc(w.name)}${w.key === sugg ? ' <em>sugerida</em>' : ''}</b><small>${esc(w.note)}</small>${btn}</div>`;
  }).join('')}</div></div>`;
}
const usable = (o) => (o.bridge ? ai.connected().some((w) => w.startsWith('bridge:')) : o.vendor === 'gemini' ? ai.connected().includes('gemini') : ai.connected().some((w) => w === o.vendor || w === (o.vendor === 'anthropic' ? 'bridge:claude' : 'bridge:codex')));
function aiLine(task) {
  if (!ai.ready()) return `<p class="fine">Todavía no conectaste una IA. <button type="button" class="link" data-tj="connect" data-vendor="${task === 'tutor' ? 'gemini' : 'anthropic'}" data-bridge="${task === 'tutor' ? '' : '1'}">Conectar ${task === 'tutor' ? 'Gemini, gratis' : 'tu Claude'}</button></p>`;
  return ai.pickerHTML(task);
}
// «Detener»: every request of the guide listens to one switch, which the button of the live view turns off. Stopping
// closes the request; the bridge then stops the AI (or closes Claude Code's window).
let ctl = null;
const stopped = () => !!ctl?.signal.aborted;
function startWork() { ctl = new AbortController(); return ctl; }
async function askAI(task, system, text, files = [], label = '', live = null, runId = '', step = '') {
  // The trabajo's own folder, when its writer is Claude through the bridge.
  const folder = task === 'solution' && T && ai.choice(task).provider === 'bridge:claude' ? folderOf(T.id) : '';
  if (folder && (await folderStateNow(folder)) === 'gone') {
    live?.stop();
    const w = wantedOf(T.id);
    throw Object.assign(new Error(`Tu carpeta${w ? ` «${w.name}»` : ''} ya no está prestada al puente (se cerró o reinició el puente, o pasó la hora que la prestaste). No escribí nada en otra carpeta: elígela otra vez, o sigue sin ella si quieres.`), { kind: 'folder', way: 'bridge:claude' });
  }
  // Where it works, said before it starts.
  if (task === 'solution' && ai.choice(task).provider.startsWith('bridge:')) {
    const f = folder ? (ai.bridgeOf()?.folders ?? []).find((x) => x.id === folder) : null;
    for (const el of document.querySelectorAll('[data-live] [data-live-now]')) el.textContent = f ? `Trabaja en tu carpeta «${f.name}» (${f.path}).` : 'Trabaja en una carpeta temporal de Studium, solo con lo que trajiste (no elegiste una carpeta tuya).';
  }
  try {
    // The Claude Code session that wrote this guide is continued (his words: the same session, in its window).
    const cont = task === 'solution' && T && ai.choice(task).provider === 'bridge:claude' && contOn(T.id) ? sessionOf(T.id) : '';
    const links = task === 'solution' && T && ai.choice(task).provider === 'bridge:claude' ? guideLinks() : [];
    const r = await ai.run({ system, text, files, task, label, folder, cont, runId, links, signal: task === 'solution' ? ctl?.signal : undefined, maxTokens: task === 'solution' ? ai.longest(ai.choice(task)) : 4000, onEvent: live?.onEvent, onProgress: live?.onProgress });
    if (task === 'solution' && T && r.session) keepSessionOf(T.id, r.session);
    if (task === 'solution' && T && step) await keepReply(T.id, step, r, label, runId);
    if (task === 'solution' && cont) ctx?.toast?.(r.continued ? 'Siguió la misma sesión de Claude Code que escribió la guía.' : (r.note || 'Claude Code empezó una sesión nueva.'));
    return r;
  } finally { live?.stop(); }
}
// «Conectar» opens exactly the recommended option in the settings, and the answers given so far wait here.
async function connectWay(vendor, bridge) {
  try { sessionStorage.setItem('studium-return', location.hash); } catch { /* back by hand */ }
  try { localStorage.setItem('studium-ai-vendor', vendor); } catch { /* the settings open on their default */ }
  location.hash = '#/ajustes';
  for (let i = 0; i < 40 && !document.querySelector('#set-ai'); i += 1) await new Promise((r) => setTimeout(r, 100));
  const target = bridge ? document.querySelector('#set-ai .ai-advanced') : document.querySelector('#set-ai .ai-panel');
  if (!target) return;
  if (bridge) target.open = true;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  target.classList.add('tj-glow');
  setTimeout(() => target.classList.remove('tj-glow'), 2600);
  ctx.toast('Cuando termines, vuelve a «Trabajos»: tus respuestas siguen ahí.');
}

// While the computer's own folder window is open, the page says so in large, for everyone to see at once.
function pickingNotice() {
  const el = document.createElement('div');
  el.className = 'tj-picking'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-live', 'assertive');
  el.innerHTML = `<div class="tj-picking-card glass">
    <h2>Elige la carpeta en la ventana de tu computadora</h2>
    <p>Se abrió encima de esta página una ventana de Windows: <b>«Studium: elige la carpeta donde trabajará tu IA»</b>. Busca la carpeta del trabajo y pulsa <b>«Elegir esta carpeta»</b>.</p>
    <p class="fine">¿No la ves? Está en la barra de tareas, con ese mismo nombre. Para no elegir ninguna, ciérrala.</p></div>`;
  document.body.append(el);
  return () => el.remove();
}

// «Ver a mi IA en una terminal», wherever the bridge writes.
const watchBox = () => `<label class="tj-pick ${ai.watchTerminal() ? 'on' : ''}"><input type="checkbox" data-tj-watch ${ai.watchTerminal() ? 'checked' : ''}> <span><b>Ver a Claude Code trabajando, en su propia ventana</b><br><small>Se abre Claude Code en tu computadora con el pedido de Studium ya escrito: ves todo lo que hace, lo detienes con Esc y al terminar sigues hablándole ahí.</small></span></label>`;

/* ---------- «Ajustar la guía»: point at a part, say what to change, the AI changes only that ---------- */
// His words: «ajustar es más fácil que hacer desde 0». A member selects a fragment (or presses ✎ on a step, a chapter
// or section 0), chooses what to change and writes a comment. The requests gather in a tray on this device; «Aplicar»
// sends only the parts they touch to the person's AI, which returns those parts adjusted, the rest word for word.
// The last adjustment can be undone.
const ADJ = 'studium-tj-ajustes';
const adjList = () => { try { return JSON.parse(localStorage.getItem(ADJ) ?? '{}')[T?.id] ?? []; } catch { return []; } };
function adjKeep(list) {
  try { const m = JSON.parse(localStorage.getItem(ADJ) ?? '{}'); if (list.length) m[T.id] = list; else delete m[T.id]; localStorage.setItem(ADJ, JSON.stringify(m)); } catch { /* this time only */ }
  paintTray();
}
let undo = null;
function targetOf(key) {
  if (key.startsWith('paso:')) {
    const s = steps().find((x) => x.id === key.slice(5));
    return s ? { key, kind: 'paso', hito: s.hito, label: `${study() ? 'el concepto' : 'el paso'} ${s.num} «${s.titulo}»` } : null;
  }
  if (key.startsWith('hito:')) {
    const i = T.outline.hitos.findIndex((h) => h.id === key.slice(5));
    return i >= 0 ? { key, kind: 'hito', hito: T.outline.hitos[i].id, label: `${study() ? 'el tema' : 'el capítulo'} ${i + 1} «${T.outline.hitos[i].titulo}»` } : null;
  }
  if (key === 'glosario') return { key, kind: 'esquema', label: 'el glosario (las tarjetas de términos)' };
  if (key === 'todo') return { key, kind: 'todo', label: 'toda la guía' };
  return { key: 'esquema', kind: 'esquema', label: study() ? 'la sección 0 (qué entra, cómo es la evaluación, ojo con)' : 'la sección 0 (de qué se trata, las reglas, el reparto)' };
}
const adjButton = (key) => `<button type="button" class="adj" data-tj="adj" data-key="${esc(key)}" title="Pedir un cambio a tu IA"><span>Ajustar</span></button>`;
// Which part of the guide a node belongs to.
function keyOfNode(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  const step = el?.closest?.('article.step');
  if (step?.id?.startsWith('paso-')) return `paso:${step.id.slice(5)}`;
  const sec = el?.closest?.('section.sec');
  if (!sec) return '';
  if (sec.id === 'cap-inicio') return 'esquema';
  if (sec.id === 'cap-entrega') return el.closest('.fc-trainer, .gloss') ? 'glosario' : '';
  return sec.id.startsWith('cap-') ? `hito:${sec.id.slice(4)}` : '';
}
function adjOpen(key, quote = '') {
  const t = targetOf(key);
  if (!t) return;
  hideSelButton();
  gRoot().querySelector('.tj-adjpop')?.remove();
  const box = document.createElement('div');
  box.className = 'tj-adjpop';
  box.innerHTML = `<form data-adj-form data-key="${esc(t.key)}" class="tj-adjcard">
      <h4>Ajustar ${esc(t.label)}</h4>
      ${quote ? `<blockquote class="no-i18n">${esc(quote.slice(0, 600))}${quote.length > 600 ? '…' : ''}</blockquote><input type="hidden" name="quote" value="${esc(quote.slice(0, 1200))}">` : ''}
      <div class="tj-adjkinds">${Object.entries(t.kind === 'todo' ? { graphics: 'Rehacer las gráficas', simpler: 'Más simple', shorter: 'Más corto', deeper: 'Más detalle', fix: 'Hay un error', example: 'Más ejemplos' } : { simpler: 'Más simple', shorter: 'Más corto', deeper: 'Más detalle', fix: 'Hay un error', diagram: 'Una gráfica', example: 'Un ejemplo' }).map(([k, v]) => `<label><input type="checkbox" name="kinds" value="${k}"> ${esc(v)}</label>`).join('')}</div>
      <textarea name="note" rows="${t.kind === 'todo' ? 7 : 3}" maxlength="8000" placeholder="Qué cambiar, mejorar o corregir, en tus palabras (opcional si marcaste algo arriba)"></textarea>
      <div data-howrun>${howRunHTML()}</div>
      <p class="tj-adjbtns"><button type="submit" class="act" data-now="1">Ajustar ahora</button><button type="submit" class="ask">Agregar a la lista</button><button type="button" class="ask" data-tj="adj-close">Cancelar</button></p>
      <p class="mut small">${t.kind === 'todo' ? 'La IA que escribió esta guía hace el cambio en toda la guía y conserva lo demás. Ves el resultado al terminar, y puedes deshacerlo.' : 'Tu IA cambia solo esto; el resto de la guía queda igual. Puedes juntar varios cambios y aplicarlos de una vez.'}</p>
      ${t.kind === 'todo' ? collectFold() : ''}
    </form>`;
  gRoot().querySelector('.tjg-app')?.append(box);
  box.querySelector('textarea')?.focus();
}
// The floating «✎ Ajustar esto» over a selection inside the guide.
let selButton = null;
function hideSelButton() { selButton?.remove(); selButton = null; }
function showSelButton() {
  const sel = getSelection();
  const text = String(sel ?? '').trim();
  if (!T?.outline || !sel?.rangeCount || text.length < 3 || sel.anchorNode?.parentElement?.closest('.tj-adjpop, .tj-tray, nav.top, textarea, input')) { hideSelButton(); return; }
  const key = keyOfNode(sel.anchorNode);
  if (!key) { hideSelButton(); return; }
  const r = sel.getRangeAt(0).getBoundingClientRect();
  hideSelButton();
  selButton = document.createElement('button');
  selButton.type = 'button';
  selButton.className = 'tj-selbtn';
  selButton.textContent = 'Ajustar esto';
  selButton.style.left = `${Math.max(8, Math.min(innerWidth - 150, r.left + r.width / 2 - 60))}px`;
  selButton.style.top = `${Math.max(60, r.top - 44)}px`;
  selButton.addEventListener('mousedown', (e) => e.preventDefault());
  selButton.addEventListener('click', () => adjOpen(key, text));
  gRoot().querySelector('.tjg-app')?.append(selButton);
}
// The tray: the changes waiting, and «Deshacer» after an adjustment.
function trayHTML() {
  const list = adjList();
  const pend = T && !adjusting ? pendingOf(T.id) : null;
  if (!list.length && !undo && !pend) return '';
  const pendHTML = pend ? `<div class="tj-pending"><p><b>Un ajuste que pediste no llegó a aplicarse</b> <small class="mut">(${esc(new Date(pend.at).toLocaleString('es'))}${pend.way ? ` · ${esc(ai.WAYS[pend.way]?.name ?? pend.way)}` : ''})</small>. Si tu IA lo terminó, recógelo: se aplica sin volver a pedírselo.</p>${String(pend.way).startsWith('bridge:') ? COLLECT_BRIDGE() : ''}<p>${COLLECT} <button type="button" class="ask" data-tj="adj-pend-forget">Olvidarlo</button></p></div>` : '';
  return `<div class="tj-traybar">${list.length ? `<button type="button" class="act" data-tj="tray-open">${list.length} ${list.length === 1 ? 'cambio' : 'cambios'} por aplicar</button>` : ''}
      ${undo ? `<button type="button" class="ask" data-tj="adj-undo">Deshacer el último ajuste</button>` : ''}</div>
    <div class="tj-traypanel" hidden>${pendHTML}<h4>Cambios por aplicar</h4><ol>${list.map((c, i) => `<li><b>${esc(c.label)}</b>${c.quote ? `<q class="no-i18n">${esc(c.quote.slice(0, 160))}${c.quote.length > 160 ? '…' : ''}</q>` : ''}<span class="mut small">${esc([...(c.kinds ?? []).map((k) => ADJ_KINDS()[k] ?? k), c.note].filter(Boolean).join(' · '))}</span><button type="button" class="ask" data-tj="adj-drop" data-i="${i}" aria-label="Quitar este cambio">quitar</button></li>`).join('')}</ol>
      <div data-howrun>${howRunHTML()}</div>
      <p class="tj-adjbtns"><button type="button" class="act" data-tj="adj-apply">Aplicar con tu IA</button><button type="button" class="ask" data-tj="adj-clear">Descartar todos</button><button type="button" class="ask" data-tj="tray-close">Cerrar</button></p>
      <div data-adj-live></div></div>`;
}
function paintTray() {
  const app = gRoot()?.querySelector('.tjg-app');
  if (!app) return;
  let tray = app.querySelector('.tj-tray');
  if (!tray) { tray = document.createElement('div'); tray.className = 'tj-tray'; app.append(tray); }
  const open = !tray.querySelector('.tj-traypanel')?.hidden;
  // What is shown live or the error of the last request stays: redrawing the list wiped the error right after it was shown.
  const live = [...(tray.querySelector('[data-adj-live]')?.childNodes ?? [])];
  tray.innerHTML = trayHTML();
  const panel = tray.querySelector('.tj-traypanel');
  if (panel && open) panel.hidden = false;
  if (tray.querySelector('[data-bridge-state]')) kickBridge();
  if (live.length) { const to = panel?.querySelector('[data-adj-live]'); if (to) to.append(...live); else { const box = document.createElement('div'); box.className = 'tj-adjlive'; box.append(...live); gRoot().querySelector('.tjg-app')?.append(box); } }
}
async function applyAdjust(list, box) {
  const hids = list.some((c) => c.kind === 'todo') ? Object.keys(T.hitos) : [...new Set(list.filter((c) => c.kind !== 'esquema').map((c) => c.hito))].filter((h) => T.hitos[h]);
  const files = ai.choice('solution').provider === 'bridge:claude' && !ai.bridgeOld();
  const chapters = hids.map((h) => { const { by: _by, ai: _ai, ...d } = T.hitos[h]; return d; });
  // What the person wrote is also a lesson for every writer of this kind of guide (aprendizajes.js).
  const learn = list.some((c) => c.note);
  await loadLearned();
  const system = adjustPrompt({ outline: T.outline, chapters, changes: list, prefs: promptPrefs(), files, learn });
  startWork();
  box.innerHTML = liveHTML('Tu IA ajusta la guía');
  // Kept before asking: if the answer is lost or cannot be applied, «Recoger lo que escribió tu IA» finds it again.
  const runId = ai.newRunId();
  const tid = T.id;
  keepPending(tid, { runId, list, at: Date.now(), way: ai.choice('solution').provider, title: T.title });
  adjusting = true;
  let r;
  try { r = await askAI('solution', system, 'Aplica los cambios pedidos a la guía.', [], `Ajustes a «${T.title}»`, liveFeed(box), runId, 'adjust'); } catch (e) {
    // Nothing to collect when it never ran, was stopped, or went to an AI that keeps nothing (only the bridge keeps results).
    if (['folder', 'cancel', 'account', 'model'].includes(e?.kind) || !String(ai.choice('solution').provider).startsWith('bridge:')) forgetPending(tid);
    throw e;
  } finally { adjusting = false; }
  const done = await adoptAdjust(r, `${system.split('La guía tal como está ahora:')[0]}[la guía como estaba]`);
  if (learn) {
    let raw = r.outputs?.['aprendizajes.json'] ?? '';
    if (!raw) { try { raw = parseJSON(r.text)?.aprendizajes ?? []; } catch { raw = []; } }
    const lessons = lessonsOf(raw);
    const n = lessons.length ? await proposeLessons(lessons, { de: list.map((c) => c.note).filter(Boolean).join('\n\n'), guia: T.id, titulo: T.title, kind: study() ? 'estudio' : 'trabajo' }).catch(() => 0) : 0;
    if (n) done.notes.push(`Tu IA anotó ${n} ${n === 1 ? 'aprendizaje' : 'aprendizajes'} de tu corrección; Studium los revisa antes de usarlos.`);
  }
  return done;
}
// What the AI wrote, applied to the guide: the same every time for the same answer (no AI involved).
async function adoptAdjust(r, prompt = '') {
  const files = Object.keys(r.outputs ?? {}).length > 0;
  if (!T.outline && !(files && r.outputs['esquema.json'])) throw new Error('La guía todavía no tiene esquema, y lo que encontré no lo trae (esquema.json): sin él no se puede armar. Escríbela otra vez.');
  if (!T.outline && T.owner !== uid()) throw new Error('El esquema de la guía solo lo guarda quien la creó.');
  let esquema = null;
  let chaptersBack = [];
  const unreadable = [];
  if (files) {
    esquema = r.outputs['esquema.json'] ? parseJSON(r.outputs['esquema.json']) : null;
    // A file that cannot be read is said, and the others are applied (his report, 2026-11-30: one bad file stopped all).
    chaptersBack = Object.entries(r.outputs).filter(([n]) => /^H\w{0,4}\.json$/.test(n)).map(([n, t]) => { try { return parseJSON(t); } catch (e) { unreadable.push(`${n.replace(/\.json$/, '')} (${e.message})`); return null; } }).filter(Boolean);
  } else {
    const j = parseJSON(r.text);
    esquema = j?.esquema ?? null;
    chaptersBack = Array.isArray(j?.hitos) ? j.hitos : [];
  }
  const before = { outline: T.outline, hitos: {} };
  const notes = [];
  let outline = T.outline;
  if (esquema) {
    if (T.owner === uid()) outline = cleanOutline(esquema, T.parts);
    else notes.push('Tu IA también cambió la sección 0 o la estructura, pero eso solo lo guarda quien creó el trabajo.');
  }
  const changed = [];
  for (const raw of chaptersBack) {
    const def = outline.hitos.find((h) => h.id === raw?.id);
    if (!def) continue;
    const data = cleanMilestone(raw, def);
    if (!data.pasos.length) continue;
    before.hitos[def.id] = T.hitos[def.id] ?? null;
    await setDoc(tRef(T.id, 'hitos', def.id), { data: await pack(data), encoding: 'gzip', by: uid(), ai: madeBy(r), updated: serverTimestamp() });
    T.hitos[def.id] = { ...data, by: uid(), ai: madeBy(r) };
    changed.push(def.id);
  }
  if (outline !== T.outline) {
    await setDoc(tRef(T.id), { outline: await pack(outline), updated: serverTimestamp() }, { merge: true });
    syncGraph();
    T.outline = outline;
    changed.push('esquema');
  }
  if (unreadable.length) notes.push(`No se pudo leer: ${unreadable.join(', ')}.`);
  if (!changed.length) throw new Error(unreadable.length ? `No se pudo leer lo que escribió tu IA: ${unreadable.join(', ')}.` : 'Tu IA no devolvió ninguna parte cambiada. Prueba a decir el cambio con otras palabras.');
  undo = before.outline ? { ...before, changed } : null;
  forgetPending(T.id);
  await logAI({ task: 'solution', step: 'ajuste', model: r.model, provider: r.way, prompt: prompt || '[recogido de un resultado guardado]' }).catch(() => {});
  return { changed, notes };
}
// An adjustment sent and not applied yet: its request id (to ask the bridge again), the changes asked and when. The
// AI's answer itself is kept in this browser (IndexedDB) as soon as it arrives.
const PENDING = 'studium-tj-pending';
let adjusting = false;
const pendingOf = (tid) => { try { return JSON.parse(localStorage.getItem(PENDING) ?? '{}')[tid] ?? null; } catch { return null; } };
function keepPending(tid, p) { try { const m = JSON.parse(localStorage.getItem(PENDING) ?? '{}'); m[tid] = p; localStorage.setItem(PENDING, JSON.stringify(m)); } catch { /* this device only */ } }
function forgetPending(tid) {
  try { const m = JSON.parse(localStorage.getItem(PENDING) ?? '{}'); delete m[tid]; localStorage.setItem(PENDING, JSON.stringify(m)); } catch { /* this device only */ }
  draftStore('readwrite', (st) => st.delete(`res:${tid}`)).catch(() => {});
}
// Every answer of the AI that writes a guide (outline, whole guide, a chapter, an adjustment) is kept in this browser as
// soon as it arrives, before it is read or saved: if reading or saving it fails, or the page closes, «Recoger» applies
// it with no new request, whatever AI wrote it. The last 12 per guide, for 14 days.
const REPLIES = 12;
const REPLY_DAYS = 14;
async function keepReply(tid, step, r, label = '', runId = '') {
  const id = `ans:${tid}:${Date.now().toString(36)}`;
  try {
    await draftStore('readwrite', (st) => st.put({ kind: 'answer', id, tid, owner: uid(), saved: Date.now(), step, label: String(label).slice(0, 200), runId, r: { text: r.text ?? '', outputs: r.outputs ?? {}, model: r.model ?? '', way: r.way ?? '', provider: r.provider ?? '', error: r.error ?? '' } }, id));
    const old = (await repliesOf(tid)).slice(REPLIES).concat((await repliesOf(tid)).filter((x) => Date.now() - x.saved > REPLY_DAYS * 864e5));
    if (old.length) await draftStore('readwrite', (st) => { for (const x of old) st.delete(x.id); });
  } catch (e) { console.warn('reply', e); }
}
const repliesOf = (tid) => draftStore('readonly', (st) => st.getAll()).then((all) => (all ?? []).filter((x) => x.kind === 'answer' && x.tid === tid && x.owner === uid()).sort((a, b) => b.saved - a.saved)).catch(() => []);
// The answer of the adjustment still pending (by its request id).
const rawOf = async (tid) => { const p = pendingOf(tid); return p?.runId ? (await repliesOf(tid)).find((x) => x.runId === p.runId)?.r ?? null : null; };
// A kept answer as files, the way adoptAdjust reads them: an outline is «esquema.json», a chapter «H<n>.json».
function replyAsResult(x) {
  const r = { ...x.r, outputs: { ...(x.r.outputs ?? {}) } };
  if (Object.keys(r.outputs).length) return r;
  if (x.step === 'outline') return { ...r, outputs: { 'esquema.json': r.text } };
  if (String(x.step).startsWith('chapter:')) {
    const hid = x.step.slice(8);
    const j = parseJSON(r.text);
    return { ...r, outputs: { [`${hid}.json`]: JSON.stringify(j && typeof j === 'object' && !j.id ? { ...j, id: hid } : j) } };
  }
  return r;
}
const replyFiles = (x) => { try { const r = replyAsResult(x); if (Object.keys(r.outputs).length) return r.outputs; const j = parseJSON(r.text); return Object.fromEntries([...(j?.esquema ? ['esquema.json'] : []), ...(Array.isArray(j?.hitos) ? j.hitos.map((h) => `${h?.id}.json`) : [])].map((n) => [n, 1])); } catch { return {}; } };
const COLLECT = '<button type="button" class="act" data-tj="adj-collect">Recoger lo que escribió tu IA</button>';
// A rare case (his words: «un caso muy nicho»), so it sits folded at the end of «Pedir un cambio a tu IA» and of the card
// that writes the guide, never on the main screen. Only with the bridge paired: other AIs keep no record to collect.
const collectFold = () => `<details class="tj-more"><summary>Más opciones</summary><p class="fine">¿Tu IA ya trabajó en esta guía y lo que hizo no llegó a ella (se cortó, se cerró la página, o falló al guardarlo)? Studium guarda en este navegador cada respuesta de tu IA${ai.bridgeOf()?.token ? ' y, con el puente, la busca también en el registro de Claude Code' : ''}, y la aplica tal cual, sin volver a pedírsela.</p><p><button type="button" class="ask" data-tj="collect-open">Recoger lo que hizo tu IA</button></p></details>`;
// On a guide not written yet, in sight, never folded (his words, 2026-12-02: «un botón que ni siquiera está»): what
// your AI did on your computer, even when it never reached Studium, is collected without asking it again.
const COLLECT_VISIBLE = () => `<p class="tj-collect-first">¿Tu IA ya trabajó en esta guía y no llegó aquí (se cortó, se cerró la página o el puente)? <button type="button" class="act" data-tj="collect-open">Recoger lo que hizo tu IA</button> lo trae tal cual, sin volver a pedírselo ni gastar tu cuota.</p>`;
// Beside «Recoger»: the bridge's state, with how to reconnect it (the answer may be kept only there).
const COLLECT_BRIDGE = () => `<div data-bridge-state>${bridgeStateHTML()}</div>`;
// «Recoger lo que escribió tu IA»: the answer kept in this browser, or else the one the bridge kept for that request;
// applied without asking the AI again.
async function collectAdjust() {
  const p = pendingOf(T.id);
  let r = await rawOf(T.id);
  let from = 'este navegador';
  if (!r && p?.runId && p.way?.startsWith('bridge:')) {
    bridgeLive = { ...(await checkBridgeLive()), at: Date.now() };
    for (const el of document.querySelectorAll('[data-bridge-state]')) el.innerHTML = bridgeStateHTML();
    if (bridgeLive.state === 'closed' || bridgeLive.state === 'origin' || bridgeLive.state === 'unpaired' || bridgeLive.state === 'code') throw new Error('El puente no responde, y lo que escribió tu IA está guardado en él. Reconéctalo aquí (dice cómo) y vuelve a pulsar «Recoger lo que escribió tu IA».');
    if (bridgeLive.state === 'old') throw new Error('Tu puente es anterior a la versión 1.10.0 y no guarda los resultados: actualízalo para poder recogerlos la próxima vez.');
    r = await ai.bridgeResult(p.runId).catch(() => null);
    from = 'el puente';
  }
  if (!r) throw new Error(`No encontré lo que escribió tu IA para este ajuste${p ? ` (${new Date(p.at).toLocaleString('es')})` : ''}: ni en este navegador ni en el puente. Si todavía está trabajando, espera a que termine.`);
  const { changed, notes } = await adoptAdjust(r);
  if (p?.list) adjKeep(adjList().filter((c) => !p.list.some((x) => x.at === c.at)));
  return { changed, notes, from, partial: r.error ? `Tu IA no terminó (${r.error}); recogí lo que alcanzó a escribir.` : '' };
}
// The panel of «Recoger lo que hizo tu IA»: the bridge's state first; once it answers, every Claude Code session the
// bridge ran with the files it wrote in «salida» (rebuilt from Claude Code's record) and the results the bridge kept.
// Each says when, where and what it wrote, and whether its parts are this guide's; «Aplicar a esta guía» applies it.
function collectOpen() {
  gRoot().querySelector('.tj-adjpop')?.remove();
  const box = document.createElement('div');
  box.className = 'tj-adjpop tj-collectpop';
  box.innerHTML = `<div class="tj-adjcard" role="dialog" aria-label="Recoger lo que hizo tu IA">
      <h4>Recoger lo que hizo tu IA ${infoButton('recoger')}</h4>
      <p class="fine">Lo que tu IA escribió para esta guía, aunque no haya llegado a ella (se cortó, se cerró la página o falló al guardarlo): las respuestas guardadas en este navegador${ai.bridgeOf()?.token ? ' y, con el puente, el registro de Claude Code y sus copias' : ''}. Se aplica tal cual, sin volver a pedírselo a tu IA.${T?.outline ? ' Después puedes deshacerlo.' : ' Si la guía todavía no tiene esquema, lo que recojas debe traerlo (esquema.json).'}</p>
      ${ai.bridgeOf()?.token ? `<div data-bridge-state>${bridgeStateHTML()}</div>` : ''}
      <div class="tj-collectlist" data-collect-list><p class="mut">Buscando lo que escribió tu IA…</p></div>
      <p class="tj-adjbtns"><button type="button" class="ask" data-tj="collect-close">Cerrar</button></p>
    </div>`;
  (gRoot().querySelector('.tjg-app') ?? document.body).append(box);
  if (ai.bridgeOf()?.token) kickBridge();
  loadCollect();
}
const shortWhen = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
async function loadCollect() {
  const el = document.querySelector('[data-collect-list]');
  if (!el || !T) return;
  const mine = sessionOf(T.id);
  const pend = pendingOf(T.id);
  const ids = new Set((T.outline?.hitos ?? []).map((h) => `${h.id}.json`));
  const local = await repliesOf(T.id);
  // The bridge's records only when it answers (its state, with how to fix it, is shown above).
  let sessions = []; let results = []; let note = '';
  if (ai.bridgeOf()?.token) {
    if (ai.bridgeOld()) note = '<p class="mut">Actualiza el puente (arriba dice cómo) para recoger también lo que guardó.</p>';
    else if (bridgeLive.state !== 'ok') note = '<p class="mut">Cuando el puente responda, aquí aparece también lo que guardó.</p>';
    else {
      try { [sessions, results] = await Promise.all([ai.bridgeRecoverable(mine ? [mine] : []), ai.bridgeResults().catch(() => [])]); } catch (e) { note = `<p class="tj-warn">No pude preguntarle al puente: ${esc(e.message)}</p>`; }
    }
  }
  // What each one brings, by its chapter titles (his report, 2026-11-30: «no se entiende cuál es la tuya… no hay cómo ver
  // un preview»): the guide's own first, the folder whole.
  const titleOf = (files, id) => { let e = null; try { e = typeof files['esquema.json'] === 'string' ? parseJSON(files['esquema.json']) : null; } catch { /* the guide's own titles */ } return (e?.hitos ?? T.outline?.hitos ?? []).find((h) => h.id === id)?.titulo ?? ''; };
  const row = (key, value, when, where, files, ours, extra = '') => {
    const names = Object.keys(files);
    const preview = `<details class="tj-collectprev"><summary>Ver qué trae</summary><ul>${names.map((n) => { const id = n.replace(/\.json$/, ''); const t = id === 'esquema' ? 'la sección 0 y la estructura de la guía' : titleOf(files, id); return `<li><b>${esc(id === 'esquema' ? 'Esquema' : id)}</b>${t ? ` · ${esc(t)}` : ''}</li>`; }).join('')}</ul></details>`;
    const fits = names.filter((n) => n === 'esquema.json' || (T.outline ? ids.has(n) : /^H\w{0,4}\.json$/.test(n) && names.includes('esquema.json')));
    const label = names.map((n) => n.replace(/\.json$/, '')).join(', ');
    return `<li class="${ours ? 'ours' : ''}"><p><b>${esc(when)}</b>${ours ? ' <span class="tag rec">de esta guía</span>' : ''}${extra}<br><small class="mut tj-wrap">${where ? `en ${esc(where)} · ` : ''}escribió ${esc(label)} (${names.length} ${names.length === 1 ? 'archivo' : 'archivos'})</small></p>${preview}
        ${fits.length ? `<button type="button" class="act" data-tj="collect-apply" data-${key}="${esc(value)}">Aplicar a esta guía (${fits.length} ${fits.length === 1 ? 'parte' : 'partes'})</button>` : '<small class="mut">Sus partes no corresponden a esta guía.</small>'}</li>`;
  };
  const STEP = { outline: 'el esquema', whole: 'la guía completa', adjust: 'un ajuste' };
  const items = [
    // What this browser kept is always this guide's (repliesOf reads only its own).
    ...local.map((x) => ({ at: new Date(x.saved).toISOString(), mine: true, html: row('reply', x.id, `${shortWhen(x.saved)} · ${STEP[x.step] ?? `el capítulo ${esc(String(x.step).slice(8))}`}`, `este navegador, ${ai.WAYS[x.r.way]?.name ?? x.r.way ?? 'tu IA'}`, replyFiles(x), true) })),
    ...results.filter((r) => r.files?.length).map((r) => { const m = pend?.runId === r.id || String(r.label ?? '').includes(`«${T.title}»`); return { at: r.at, mine: m, html: row('result', r.id, `${shortWhen(r.at)} · ${r.label || 'pedido de Studium'}`, 'el puente', Object.fromEntries(r.files.map((n) => [n, 1])), m, r.error ? ' <span class="tag">no terminó</span>' : '') }; }),
    ...sessions.map((x) => ({ at: x.at, mine: x.session === mine, html: row('session', x.session, `${shortWhen(x.at)} · sesión de Claude Code`, String(x.cwd ?? ''), x.files, x.session === mine) })),
  ].sort((a, b) => (Number(b.mine) - Number(a.mine)) || String(b.at).localeCompare(String(a.at)));
  el.innerHTML = `${items.length ? `<ol class="tj-collectitems">${items.map((x) => x.html).join('')}</ol>` : `<p class="mut">No hay nada guardado de tu IA para esta guía${ai.bridgeOf()?.token && bridgeLive.state === 'ok' ? ', ni en este navegador ni en el puente' : ' en este navegador'}.</p>`}${note}`;
}
async function undoAdjust() {
  if (!undo) return;
  setTimeout(syncPublic, 0);
  const u = undo;
  undo = null;
  if (u.changed.includes('esquema') && T.owner === uid()) { await setDoc(tRef(T.id), { outline: await pack(u.outline), updated: serverTimestamp() }, { merge: true }); T.outline = u.outline; syncGraph(); }
  for (const [hid, prev] of Object.entries(u.hitos)) {
    if (!prev) continue;
    const { by: _by, ai: aiOf, ...d } = prev;
    await setDoc(tRef(T.id, 'hitos', hid), { data: await pack(d), encoding: 'gzip', by: uid(), ...(aiOf ? { ai: aiOf } : {}), updated: serverTimestamp() });
    T.hitos[hid] = prev;
  }
}
async function runAdjust(list, button) {
  if (!list.length) return;
  paintTray();
  const tray = gRoot().querySelector('.tj-tray');
  const pnl = tray?.querySelector('.tj-traypanel');
  if (pnl) pnl.hidden = false;
  let box = pnl?.querySelector('[data-adj-live]');
  if (!box) { box = document.createElement('div'); box.className = 'tj-adjlive'; gRoot().querySelector('.tjg-app')?.append(box); }
  try {
    const { changed, notes } = await (button ? busy(button, () => applyAdjust(list, box)) : applyAdjust(list, box));
    if (button) adjKeep([]); else paintTray();
    repaint();
    lit(changed);
    ctx.toast(`Ajustado: ${changed.map((x) => (x === 'esquema' ? 'la sección 0' : `el capítulo ${T.outline.hitos.findIndex((h) => h.id === x) + 1}`)).join(', ')}.${notes.length ? ` ${notes.join(' ')}` : ''}`);
  } catch (e) {
    const pend = pendingOf(T.id);
    box.innerHTML = errorBox(errInfo(e, 'Ajustar la guía'), '', pend && e?.kind !== 'cancel' ? COLLECT : '');
    if (pend && String(pend.way).startsWith('bridge:')) { box.querySelector('.tj-error-act')?.insertAdjacentHTML('beforebegin', COLLECT_BRIDGE()); kickBridge(); }
    if (!button) adjKeep([...adjList(), ...list.filter((c) => !adjList().some((x) => x.at === c.at))]);
  }
}
const lit = (ids) => { for (const id of ids) gRoot().querySelector(id === 'esquema' ? '#cap-inicio' : `#cap-${CSS.escape(id)}`)?.classList.add('just-adjusted'); };

/* ---------- when the AI fails: what happened, what to do, and a report ---------- */
// His words: never an error with no explanation, no help and no way to tell Studium. Each failure says which AI it
// was, what it means in plain words, what to try for that AI, the exact text folded, and sends a report (with the
// AI's log of that request) to Studium's feedback, where the admins see it.
const failed = new Map();
const errInfo = (e, what) => { const way = e?.way || ai.choice('solution').provider; return { what, message: String(e?.message || e || 'sin detalle'), kind: e?.kind ?? '', way, account: way === 'bridge:claude' ? accountName(ai.bridgeOf()?.account) : '', at: Date.now() }; };
// What an error means and what to do about it, only for errors Studium recognizes (his words: the generic text of every
// error box was useless; only the exact error helped). Each answer names the concrete action; an unknown error gets
// none rather than invented steps.
function knownError(msg, way = '', kind = '') {
  const m = String(msg ?? '');
  const who = ai.WAYS[way]?.name ?? 'tu IA';
  if (/puente no (responde|respondió|está abierto)|ECONNREFUSED|127\.0\.0\.1/i.test(m)) return { what: 'El puente no responde en esta computadora.', todo: [`Ábrelo otra vez en la terminal: <code>${esc(ai.bridgeCommand())}</code>`, 'Luego pulsa «Comprobar el puente» e inténtalo de nuevo.'], act: '<button type="button" class="ask" data-tj="bridge-recheck">Comprobar el puente</button>' };
  if (/sin sesi[oó]n iniciada|not-signed-in|no tiene una sesión iniciada|no está listo/i.test(m)) return { what: `${who} no tiene una sesión iniciada en esta computadora.`, todo: [`Abre una terminal, escribe <code>${way === 'bridge:codex' ? 'codex' : 'claude'}</code> e inicia sesión; después vuelve a intentarlo.`] };
  if (kind === 'daily' || kind === 'rate' || /usage limit|l[ií]mite de uso|hit your .{0,30}limit|429|quota/i.test(m)) return { what: `${who} llegó a su límite de uso por ahora.`, todo: [way === 'bridge:claude' && claudeAccounts().filter((a) => a.ready).length > 1 ? 'Elige otra cuenta de Claude en «Cómo lo hace → Con qué cuenta de Claude» (cada una tiene su cuota) y vuelve a intentarlo.' : 'Espera a que se renueve (el error exacto suele decir cuándo), o elige otra IA o modelo en «Cómo lo hace».'] };
  if (kind === 'model' || /model.{0,40}(not found|not supported|does not exist|no existe)/i.test(m)) return { what: `El modelo elegido no sirve con esa cuenta de ${who}.`, todo: ['Elige otro modelo en «Cómo lo hace».'] };
  if (kind === 'account') return { what: `Studium no pudo usar ${who}: falta conectarla, su sesión venció o su clave ya no sirve.`, todo: [way.startsWith('bridge:') ? `Abre una terminal, escribe <code>${way === 'bridge:codex' ? 'codex' : 'claude'}</code> e inicia sesión.` : 'Revísala en Ajustes → Tu IA con «Probar».'] };
  if (/no respondió en|timed? ?out|504|ETIMEDOUT/i.test(m)) return { what: 'Tardó más de lo que Studium espera.', todo: ['Pide un cambio más pequeño (un capítulo o una parte a la vez), o vuelve a intentarlo.'] };
  if (/no devolvió ninguna parte|no trae|JSON|Unexpected token|Unterminated|is not valid/i.test(m)) return { what: `${who} respondió, pero no en el formato que Studium lee.`, todo: ['Vuelve a intentarlo. Si se repite con este modelo, elige otro en «Cómo lo hace».'] };
  if (/carpeta|folder/i.test(m) && /ya no|venció|no existe|no está/i.test(m)) return { what: 'La carpeta donde debía trabajar no está disponible.', todo: ['Elígela otra vez en «Cómo lo hace → Dónde trabaja».'] };
  if (/API key|api_key|invalid.{0,20}key|clave|401|403|unauthori[sz]ed/i.test(m)) return { what: `La clave o la cuenta de ${who} no funciona.`, todo: ['Revísala en Ajustes → Tu IA con «Probar».'] };
  if (/insufficient permissions|permission-denied|PERMISSION_DENIED/i.test(m)) return { what: 'La base de datos de Studium no aceptó el cambio.', todo: ['Si se repite, envía el reporte: es un problema de Studium.'] };
  if (/could not be read|NotReadableError/i.test(m)) return { what: 'Un archivo cambió, se movió o se estaba sincronizando después de elegirlo.', todo: ['Quítalo y tráelo de nuevo.'] };
  if (/Failed to fetch|NetworkError|network|offline/i.test(m)) return { what: 'No hubo conexión en ese momento.', todo: ['Revisa tu internet y vuelve a intentarlo.'] };
  return null;
}
// One error box for everything: it closes, shows the exact error first, says what to do only when it knows, and offers
// retry, an explanation from the person's AI, and a report to Studium.
function errorCard({ what, message, way = '', kind = '', at = Date.now(), retry = '', account = '', more = '', ctx: context = '' }) {
  const k = knownError(message, way, kind);
  const who = way ? (ai.WAYS[way]?.name ?? way) : '';
  const inGuide = !!T && !draft;
  const btn = inGuide ? 'ask' : 'button ghost small';
  return `<div class="tj-error" role="alert" data-ctx="${esc(context || `${what} en Studium${who ? `, con ${who} (${way})` : ''}. Error: ${message}`)}">
      <div class="tj-error-head"><h4>${esc(what)}: no se pudo</h4><button type="button" class="tj-error-x" data-tj="err-close" aria-label="Cerrar este aviso" title="Cerrar">✕</button></div>
      <pre class="src tj-error-msg">${esc(message)}</pre>
      <p class="mut small">${who ? `IA: ${esc(who)} · ` : ''}${account ? `cuenta ${esc(account)} · ` : ''}${esc(new Date(at).toLocaleString('es'))}</p>
      ${k ? `<p><b>${esc(k.what)}</b></p><ul class="tj-error-todo">${k.todo.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}
      <div class="tj-err-ai" data-err-ai></div>
      <p class="tj-error-act">${more}${retry ? `<button type="button" class="act" data-tj="${esc(retry)}">Intentarlo otra vez</button> ` : ''}${k?.act ?? ''} <button type="button" class="${btn}" data-tj="err-explain">Pedir a tu IA que lo explique</button> <button type="button" class="${btn}" data-feedback="error" data-feedback-text="${esc(`${what}${who ? ` (${who})` : ''}: ${message}`.slice(0, 1800))}">Enviar reporte a Studium</button></p>
    </div>`;
}
function errorBox(info, retry = '', more = '') {
  if (!info) return '';
  if (info.kind === 'folder') {
    return `<div class="tj-error tj-gone" role="alert"><div class="tj-error-head"><h4>Tu carpeta no está disponible</h4><button type="button" class="tj-error-x" data-tj="err-close" aria-label="Cerrar este aviso">✕</button></div><p>${esc(info.message)}</p>
      ${hereHTML()}<p><button type="button" class="act" data-tj="folder-pick">Elegir la carpeta…</button> <button type="button" class="ask" data-tj="folder-forget">Seguir sin ella, solo con lo que trajiste</button></p><p class="fine" id="tj-folder-status" role="status"></p></div>`;
  }
  if (info.kind === 'cancel') return `<p class="tj-ok">Lo detuviste tú. Puedes volver a escribirla cuando quieras.</p>`;
  return errorCard({ what: info.what, message: info.message, way: info.way, kind: info.kind, at: info.at, account: info.account, retry, more });
}
// A problem that is not the AI's (reading files, saving, the network…): the same card.
function problemBox(err, what) {
  const name = String(err?.name ?? '');
  const msg = String(err?.message ?? err ?? '');
  return errorCard({ what, message: `${name && !msg.startsWith(name) ? `${name}: ` : ''}${msg || 'sin detalle'}` });
}
// «Pedir a tu IA que lo explique»: the person's quick AI reads the error and says, plainly, what it means and what to do.
const SUPPORT = 'Eres el soporte de Studium, una plataforma de estudio. Una persona que no es técnica vio este error. Explícale en español, en 2 a 4 frases simples, qué significa y por qué pasa lo más probable; después, como máximo 3 pasos concretos para resolverlo. Si no puedes saber la causa exacta, dilo. Sin jerga; si usas un término técnico, explícalo. Texto simple, con **negrita** en lo importante.';
async function explainError(box) {
  const out = box?.querySelector('[data-err-ai]');
  if (!out) return;
  if (!ai.ready()) { out.innerHTML = '<p>Para que tu IA te lo explique, conecta una en Ajustes → Tu IA (Gemini es gratis).</p>'; return; }
  out.innerHTML = '<p class="mut">Tu IA lo está leyendo…</p>';
  try {
    const r = await ai.run({ system: SUPPORT, text: box.dataset.ctx, task: 'tutor', label: 'Explicar un error', maxTokens: 900 });
    out.innerHTML = `<div class="tj-err-answer">${md(r.text)}</div>`;
  } catch (e) { out.innerHTML = `<p>Tu IA no pudo explicarlo: ${esc(e.message)}</p>`; }
}

/* ---------- live: what the AI is doing, while it works ---------- */
// The bridge says each file it reads or changes; other AIs say how much they have written. Shown as a small swarm of
// lit spheres around the AI (it can be turned off) and as a list, with the time, so the person always knows it works.
const SWARM = 'studium-tj-swarm';
const swarmOn = () => { try { return localStorage.getItem(SWARM) !== 'off'; } catch { return true; } };
const VERB = { Read: 'Lee', Glob: 'Busca archivos', Grep: 'Busca en los archivos', Edit: 'Edita', Write: 'Escribe', MultiEdit: 'Edita', NotebookEdit: 'Edita el notebook', Bash: 'Ejecuta', think: 'Piensa', write: 'Escribe la respuesta' };
function liveHTML(title) {
  return `<div class="tj-live" data-live>
      <div class="tj-live-head"><b>${esc(title)}</b><span class="tj-live-time" data-live-time>0 s</span></div>
      ${swarmOn() ? '<div class="tj-swarm" data-live-swarm><i class="core"></i></div>' : ''}
      <p class="tj-live-now" data-live-now>Preparando el pedido…</p>
      <ol class="tj-live-log" data-live-log></ol>
      <p class="tj-live-act"><button type="button" class="button danger small" data-tj="stop">■ Detener</button>
      <button type="button" class="link small" data-tj="swarm">${swarmOn() ? 'Ocultar la animación' : 'Mostrar la animación'}</button></p>
    </div>`;
}
function liveFeed(scope) {
  const el = scope.querySelector('[data-live]');
  const t0 = Date.now();
  let seen = 0;
  let files = 0;
  let last = Date.now();
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - t0) / 1000);
    const time = el.querySelector('[data-live-time]');
    if (time) time.textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    if (Date.now() - last > 20000) { const now = el.querySelector('[data-live-now]'); if (now) now.textContent = 'Sigue trabajando: está pensando o escribiendo una parte larga…'; }
  }, 1000);
  const add = (kind, target) => {
    last = Date.now();
    const log = el.querySelector('[data-live-log]');
    const now = el.querySelector('[data-live-now]');
    const text = `${VERB[kind] ?? kind}${target ? ` ${target}` : ''}`;
    if (now) now.textContent = `${text}…`;
    if (log && kind !== 'write' && kind !== 'think') { log.insertAdjacentHTML('afterbegin', `<li>${esc(text)}</li>`); while (log.children.length > 8) log.lastElementChild.remove(); }
    const swarm = el.querySelector('[data-live-swarm]');
    if (swarm && (kind === 'Read' || kind === 'Glob' || kind === 'Grep' || kind === 'Edit' || kind === 'Write') && files < 14) {
      files += 1;
      const r = 60 + (files % 4) * 22;
      swarm.insertAdjacentHTML('beforeend', `<i class="sat ${kind === 'Edit' || kind === 'Write' ? 'w' : ''}" style="--r:${r}px;--d:${7 + (files % 5) * 2}s;--a:${files * 47}deg" title="${esc(target)}"><span>${esc(String(target).split('/').pop().slice(0, 18))}</span></i>`);
    }
    if (swarm && (kind === 'write' || kind === 'think')) { swarm.classList.remove('pulse'); void swarm.offsetWidth; swarm.classList.add('pulse'); }
  };
  return {
    onEvent(p) {
      if (p.waiting) { const now = el.querySelector('[data-live-now]'); if (now) now.textContent = 'Esperando su turno en el puente…'; return; }
      if (p.lost) { const now = el.querySelector('[data-live-now]'); if (now) now.textContent = 'No se pudo leer el avance del puente; el pedido sigue.'; return; }
      for (const e of p.events ?? []) { seen += 1; add(e.kind, e.target); }
      if (!seen) { const now = el.querySelector('[data-live-now]'); if (now) now.textContent = 'Tu IA leyó las instrucciones y está pensando…'; }
    },
    onProgress(n) {
      const now = el.querySelector('[data-live-now]');
      if (now && n >= 0) { last = Date.now(); now.textContent = `Escribiendo: ${n.toLocaleString('es')} caracteres…`; }
      if (now && n < 0) now.textContent = 'Esperando la primera respuesta…';
    },
    stop() { clearInterval(tick); },
  };
}

/* ---------- the list ---------- */
const deadlineText = (d) => {
  if (!d) return '';
  const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!m) return String(d);
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return date.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }) + (m[4] ? `, ${m[4]}:${m[5]}` : '');
};
/* ---------- drafts: a new trabajo left halfway is kept on this device, to resume or delete ---------- */
// Kept in this browser's IndexedDB with the files themselves (they never leave the device until the trabajo is made).
const DRAFTS = 'borradores';
function draftDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('studium-trabajos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(DRAFTS);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function draftStore(mode, fn) {
  const db = await draftDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DRAFTS, mode);
    const req = fn(tx.objectStore(DRAFTS));
    tx.oncomplete = () => { db.close(); resolve(req?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
let saving = null;
function saveDraft() {
  if (!draft || !uid()) return;
  clearTimeout(saving);
  // The draft as it is now: «Guardar y salir» closes it right after, and the save must not find it gone.
  const now = draft;
  saving = setTimeout(() => {
    const keep = { ...now, pairing: false, owner: uid(), saved: Date.now() };
    draftStore('readwrite', (st) => st.put(keep, now.id)).catch((e) => console.warn('draft', e));
  }, 300);
}
// A trabajo's list shows its drafts; Estudiar's shows the drafts of study guides.
// Saved at once, waiting for the database: «Guardar y salir» leaves only once the draft is really kept.
async function saveDraftNow() {
  if (!draft || !uid()) return;
  clearTimeout(saving);
  const keep = { ...draft, pairing: false, owner: uid(), saved: Date.now() };
  await draftStore('readwrite', (st) => st.put(keep, keep.id)).catch((e) => console.warn('draft', e));
}
// The draft on screen, remembered for this tab: a reload brings the person back to the same question, with what they
// had written (his report, 2026-12-01: reloading while creating a guide lost it).
const OPEN = 'studium-open-draft';
const markOpen = (id) => { try { if (id) sessionStorage.setItem(OPEN, id); else sessionStorage.removeItem(OPEN); } catch { /* not kept */ } };
// A saved draft opens on the question it was on, found by its key: the order of the questions may have changed since.
function placed(d) {
  if (!d) return d;
  const qs = questionsOf(d);
  if (d.atKey && qs[d.at]?.key !== d.atKey) { const i = qs.findIndex((x) => x.key === d.atKey); if (i >= 0) d.at = i; }
  return d;
}
async function reopen(study) {
  let id = '';
  try { id = sessionStorage.getItem(OPEN) ?? ''; } catch { /* not kept */ }
  if (!id) return null;
  const d = await getDraft(id);
  if (!d || d.owner !== uid() || !!isStudy(d) !== study) return null;
  return placed(d);
}
const listDrafts = (kind = '') => draftStore('readonly', (st) => st.getAll()).then((all) => (all ?? []).filter((d) => d.owner === uid() && d.kind !== 'files' && (d.kind ?? '') === kind).sort((a, b) => b.saved - a.saved)).catch(() => []);
const dropDraft = (id) => draftStore('readwrite', (st) => st.delete(id)).catch(() => {});
const getDraft = (id) => draftStore('readonly', (st) => st.get(id)).catch(() => null);
function draftsHTML(list) {
  if (!list.length) return '';
  const when = (t) => new Date(t).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<h2 class="tj-sub">Borradores</h2><div class="tj-cards">${list.map((d) => `<div class="tj-card tj-draft glass">
      <div class="tj-card-main"><b>${esc(d.title || (isStudy(d) ? (d.course ? `Guía de ${d.course}` : 'Guía sin nombre') : 'Trabajo sin nombre'))}</b><span class="fine">Te quedaste en «${esc(questionsOf(d)[d.at]?.ask ?? '')}» · ${esc(when(d.saved))}${d.files?.length ? ` · ${d.files.length} ${d.files.length === 1 ? 'archivo' : 'archivos'}` : ''}</span></div>
      <p class="tj-draft-act"><button type="button" class="button primary small" data-tj="draft-resume" data-id="${esc(d.id)}">Retomar</button> <button type="button" class="link danger" data-tj="draft-drop" data-id="${esc(d.id)}">Eliminar</button></p></div>`).join('')}</div>`;
}

async function renderList() {
  root.innerHTML = '<p class="status">Cargando…</p>';
  const drafts = await listDrafts();
  const ids = await myIds();
  const invs = await amigos.invitations();
  for (const i of invs.filter((x) => ids.includes(x.tid))) amigos.dropInvitation(i.tid).catch(() => {});
  const invited = invs.filter((x) => !ids.includes(x.tid));
  const asked = await amigos.requests();
  const rows = (await Promise.all(ids.map((id) => getDoc(tRef(id)).then((s) => (s.exists() ? { id, ...s.data() } : null)).catch(() => null)))).filter((r) => r && !isStudy(r));
  root.innerHTML = `<div class="page-head"><h1>Trabajos</h1><button type="button" class="button primary" data-tj="new">Empezar un trabajo nuevo</button></div>
    <p class="lede-small tj-lede">Resuelve un trabajo en grupo con una guía, paso a paso, entendiendo cada línea.</p>
    ${invited.length ? `<h2 class="tj-sub">Te invitaron</h2><div class="tj-cards">${invited.map((i) => `<div class="tj-card tj-invited glass">
      <p><b class="no-i18n">${esc(i.name)}</b> te invitó a <b class="no-i18n">${esc(i.title)}</b>.</p>
      <p class="fine">Al entrar, el grupo verá tu nombre, la parte que tomes y tu avance.</p>
      <p class="tj-draft-act"><button type="button" class="button primary small" data-tj="inv-join" data-tid="${esc(i.tid)}" data-code="${esc(i.code)}">Entrar al trabajo</button> <button type="button" class="link" data-tj="inv-drop" data-tid="${esc(i.tid)}">Ahora no</button></p></div>`).join('')}</div>` : ''}
    ${asked.length ? `<h2 class="tj-sub">Te piden escribir una guía</h2><div class="tj-cards">${asked.map((i) => `<div class="tj-card tj-invited glass">
      <p><b class="no-i18n">${esc(i.name)}</b> te pide que escribas con tu IA la guía de <b class="no-i18n">${esc(i.title)}</b>.</p>
      ${i.note ? `<p class="fine no-i18n">«${esc(i.note)}»</p>` : ''}${i.repo ? `<p class="fine">Contexto: <a href="${esc(i.repo)}" target="_blank" rel="noopener">${esc(i.repo)}</a></p>` : ''}
      <p class="fine">Se usa tu cuota. Entras al trabajo como miembro.</p>
      <p class="tj-draft-act"><button type="button" class="button primary small" data-tj="ask-accept" data-tid="${esc(i.tid)}" data-code="${esc(i.code)}">Aceptar y abrirlo</button> <button type="button" class="link" data-tj="ask-drop" data-tid="${esc(i.tid)}">Ahora no</button></p></div>`).join('')}</div>` : ''}
    ${draftsHTML(drafts)}${(drafts.length || invited.length || asked.length) && rows.length ? '<h2 class="tj-sub">Tus trabajos</h2>' : ''}
    ${rows.length ? `<div class="tj-cards">${rows.map((r) => `<div class="tj-card glass" data-id="${esc(r.id)}">
        <a class="tj-card-main" href="#/trabajos/${esc(r.id)}"><b class="no-i18n">${esc(r.title)}</b><span class="fine"><span class="no-i18n">${esc([r.course, r.group].filter(Boolean).join(' · '))}</span>${r.deadline ? `<br>entrega: ${esc(deadlineText(r.deadline))}` : ''}</span></a>
        <details class="tj-menu"><summary aria-label="Más opciones de ${esc(r.title)}">⋯</summary><div class="tj-menu-list glass">
          <a href="#/trabajos/${esc(r.id)}">Abrir la guía</a>
          <button type="button" data-tj="share" data-id="${esc(r.id)}" data-code="${esc(r.code)}">Invitar a mi grupo</button>
          ${r.owner === uid() ? `<button type="button" data-tj="edit-open" data-id="${esc(r.id)}">Editar los datos</button>` : ''}
          <span class="tj-menu-note">${visOf(r) === 'private' ? 'Lo ven <b>solo los miembros</b> del grupo: quienes invitas.' : visOf(r) === 'link' ? 'Lo lee <b>quien tenga el enlace</b>; el avance sigue siendo del grupo.' : '<b>Pública</b> en Guías; el avance sigue siendo del grupo.'} Cámbialo en la guía, arriba.</span>
          ${r.owner === uid() ? `<button type="button" class="danger" data-tj="delete-ask" data-id="${esc(r.id)}">Eliminar…</button>` : `<button type="button" class="danger" data-tj="leave-ask" data-id="${esc(r.id)}">Salir del trabajo…</button>`}
        </div></details>
        <div class="tj-card-extra" data-extra></div></div>`).join('')}</div>` : '<p class="fine">Todavía no tienes trabajos.</p>'}`;
  listRows = rows;
}

let listRows = [];
function cardExtra(id, html) { const el = root.querySelector(`.tj-card[data-id="${CSS.escape(id)}"] [data-extra]`); if (el) el.innerHTML = html; root.querySelectorAll('.tj-menu[open]').forEach((m) => { m.open = false; }); }
// Deleting a trabajo: its parts the owner may remove first (the rules let the owner clean them), then the trabajo.
async function deleteTrabajo(id) {
  const shared = await getDocs(collection(db, 'publicas', id, 'hitos')).catch(() => null);
  for (const d of shared?.docs ?? []) await deleteDoc(d.ref).catch(() => {});
  await deleteDoc(doc(db, 'publicas', id)).catch(() => {});
  for (const sub of ['hitos', 'versiones', 'objetos', 'partes', 'avance', 'ia', 'disponible', 'reunion', 'miembros']) {
    const snap = await getDocs(collection(db, 'trabajos', id, sub)).catch(() => null);
    for (const d of snap?.docs ?? []) if (sub !== 'miembros' || d.id !== uid()) await deleteDoc(d.ref).catch(() => {});
  }
  await deleteDoc(tRef(id));
  await deleteDoc(tRef(id, 'miembros', uid())).catch(() => {});
  await keepIds((await myIds()).filter((x) => x !== id));
  dropDraft(`files:${id}`);
}
async function leaveTrabajo(id) {
  const r = listRows.find((x) => x.id === id);
  const part = (await getDocs(collection(db, 'trabajos', id, 'partes')).catch(() => null))?.docs.find((d) => d.data().uid === uid());
  if (part) await deleteDoc(part.ref).catch(() => {});
  await deleteDoc(tRef(id, 'miembros', uid()));
  await keepIds((await myIds()).filter((x) => x !== id));
  return r;
}

// «Pedir a tu amigo que la escriba»: a friend's AI writes the guide (their quota). The statement's files go with it
// (they live only on the owner's device otherwise), and a repository may be given as context.
async function askFriendHTML() {
  const friends = await amigos.listFriends().catch(() => []);
  if (!friends.length) return '<p>Todavía no tienes amigos en Studium. <a href="#/comunidad">Agrégalos en Comunidad</a> con tu enlace de amigo.</p>';
  const repo = T.repo ? `https://github.com/${T.repo.owner}/${T.repo.name}` : (T.prefs?.repoUrl ?? '');
  return `<form data-askfriend-form><p class="small">Tu amigo recibe el pedido en sus Trabajos y escribe la guía con su IA. Entra al trabajo como miembro, ve el enunciado y sus archivos, y solo puede escribir la guía.</p>
    <div class="tj-friends">${friends.map((f, i) => `<label class="tj-pick"><input type="radio" name="friend" value="${esc(f.uid)}" data-name="${esc(f.name)}" ${i ? '' : 'checked'}> <i class="am-av" aria-hidden="true">${esc(String(f.name).trim()[0]?.toUpperCase() ?? '?')}</i> <span class="no-i18n">${esc(f.name)}</span></label>`).join('')}</div>
    <label class="field"><span>Un repo como contexto <small>(opcional)</small></span><input name="repo" value="${esc(repo)}" placeholder="https://github.com/usuario/repo" autocomplete="off"></label>
    <label class="field"><span>Una nota para tu amigo y su IA <small>(opcional)</small></span><textarea name="note" rows="2" maxlength="1000" placeholder="Por ejemplo: ya tenemos la topología armada; falta todo lo demás."></textarea></label>
    <p><button type="submit" class="act">Enviar el pedido</button> <span class="mut" data-askfriend-status role="status"></span></p></form>`;
}
async function sendAskFriend(form) {
  const f = new FormData(form);
  const friend = String(f.get('friend') ?? '');
  const name = form.querySelector('input[name="friend"]:checked')?.dataset.name ?? '';
  const repo = String(f.get('repo') ?? '').trim();
  const note = String(f.get('note') ?? '').trim();
  if (!friend) throw new Error('Elige a quién pedírselo.');
  // The files of the statement, for the friend's AI (one document each, under 1 MB).
  const files = (await filesOf(T.id)).filter((x) => typeof x.data === 'string' && x.data.length <= 950000).slice(0, 20);
  for (const [i, x] of files.entries()) await setDoc(tRef(T.id, 'archivos', String(i)), { name: String(x.name).slice(0, 200), type: String(x.type ?? '').slice(0, 100), data: x.data, updated: serverTimestamp() });
  const prefs = { ...(T.prefs ?? {}) };
  if (note) prefs.note = `${prefs.note ? `${prefs.note} ` : ''}Nota de ${await myName()} para quien escribe la guía: ${note}`.slice(0, 1500);
  const r = repo ? repoOf({ share: 'repo', repoUrl: repo }) : {};
  if (r.repo) { prefs.share = 'repo'; prefs.repoUrl = repo; }
  await setDoc(tRef(T.id), { escritor: friend, prefs, ...r, updated: serverTimestamp() }, { merge: true });
  await amigos.askToWrite(friend, { tid: T.id, title: T.title, code: T.code, repo, note });
  T.escritor = friend; T.escritorName = name; T.prefs = prefs; if (r.repo) T.repo = r.repo;
}
async function remoteFiles(tid) {
  const s = await getDocs(collection(db, 'trabajos', tid, 'archivos')).catch(() => null);
  return (s?.docs ?? []).sort((a, b) => Number(a.id) - Number(b.id)).map((d) => ({ name: d.data().name, type: d.data().type, data: d.data().data }));
}

// Inviting to a trabajo: friends of Studium with one tap (they find it in their Trabajos), or the link for anyone else.
async function invitePanel(tid, title, code) {
  const [friends, members] = await Promise.all([amigos.listFriends().catch(() => []), getDocs(collection(db, 'trabajos', tid, 'miembros')).then((s) => s.docs.map((d) => d.id)).catch(() => [])]);
  const out = friends.filter((f) => !members.includes(f.uid));
  const inside = friends.filter((f) => members.includes(f.uid));
  return `<div class="tj-invite" data-tid="${esc(tid)}" data-title="${esc(title)}" data-code="${esc(code)}">
    <h3>Invitar a «<span class="no-i18n">${esc(title)}</span>»</h3>
    <h4>Ya está en Studium</h4>
    ${out.length ? `<p class="fine">Tus amigos de Studium: lo verán en sus Trabajos, con «Entrar al trabajo».</p>
      <div class="tj-friends">${out.map((f) => `<label class="tj-pick"><input type="checkbox" data-tj-friend value="${esc(f.uid)}" data-name="${esc(f.name)}"> <i class="am-av" aria-hidden="true">${esc(String(f.name).trim()[0]?.toUpperCase() ?? '?')}</i> <span class="no-i18n">${esc(f.name)}</span></label>`).join('')}</div>
      <p><button type="button" class="button primary small" data-tj="invite-send">Invitar</button> <span class="fine" data-invite-status role="status"></span></p>`
    : `<p class="fine">${friends.length ? 'Todos tus amigos ya están en este trabajo.' : 'Todavía no tienes amigos en Studium.'} <a href="#/comunidad">Agrégalos en Comunidad</a> con tu enlace de amigo, y vuelve aquí.</p>`}
    ${inside.length ? `<p class="fine">Ya están: ${inside.map((f) => `<span class="no-i18n">${esc(f.name)}</span>`).join(', ')}.</p>` : ''}
    <h4>Todavía no está en Studium, o no es tu amigo aquí</h4>
    <p class="fine">Copia este mensaje y mándalo por donde hablen (WhatsApp, correo). Quien tenga el enlace puede entrar al trabajo: pásalo solo a tu grupo.</p>
    <textarea class="tj-invite-text plain" rows="9" readonly data-invite-text>${esc(inviteText(tid, title, code))}</textarea>
    <p><button type="button" class="button primary small" data-tj="invite-copy">Copiar el mensaje</button> <button type="button" class="link" data-tj="invite-link">o solo el enlace</button></p>
    <p><button type="button" class="link mut" data-tj="invite-close">Cerrar</button></p>
  </div>`;
}
// The message for someone who is not in Studium yet: where to go, how to make the account, and the trabajo's link.
function inviteText(tid, title, code) {
  const c = communityOf(auth.currentUser?.email ?? '');
  const domain = c?.domains?.[0] ?? '';
  const home = `${location.origin}${location.pathname}`;
  return [`¡Hola! Estoy armando «${title}» en Studium, una página para resolver el trabajo en grupo con una guía paso a paso, entendiendo cada parte. Únete así:`, '',
    `1. Entra a ${home}`,
    `2. Crea tu cuenta con tu correo ${domain ? `de la universidad (@${domain})` : 'de la universidad'} y confírmalo con el enlace que te llega al correo.`,
    `3. Ya con tu cuenta abierta, entra a este enlace para unirte al trabajo:`,
    inviteLink(tid, code), '',
    'Adentro eliges tu parte (Persona A, B, C…) y vas marcando lo que haces y lo que entiendes.'].join('\n');
}
const inviteLink = (tid, code) => `${location.origin}${location.pathname}#/trabajos/unirse/${tid}/${code}`;

/* ---------- a new trabajo: one question at a time ---------- */
const TJ_QUESTIONS = [
  { key: 'title', ask: '¿Cómo se llama el trabajo?', hint: 'Como aparece en el enunciado, o como lo llaman ustedes.', input: 'text', placeholder: 'Proyecto final de Machine Learning', required: true },
  { key: 'course', ask: '¿De qué materia es?', hint: 'La materia, su clase (teoría, ejercicios o laboratorio), el profesor y el semestre: así el trabajo se ubica en el grafo de conocimiento.', input: 'clase' },
  // The group before what the guide will be (his words, 2026-12-01: «no entiendo porque el resumen de lo que vas a
  // generar y la plantilla estan ANTES de las preguntas ¿Cuántos son en el grupo?»).
  { key: 'parts', ask: '¿Cuántos son en el grupo?', hint: 'La guía se divide en una parte por persona.', input: 'count' },
  { key: 'group', ask: '¿Cómo se llama el grupo?', hint: 'Algunos trabajos lo piden en el informe.', input: 'text', placeholder: 'Grupo 4', optional: true },
  { key: 'deadline', ask: '¿Cuándo es la entrega?', input: 'date', optional: true },
  { key: 'statement', ask: 'Trae el enunciado', hint: 'Y todo lo que lo acompaña: la rúbrica, archivos de inicio, un ZIP. Puedes traer varios.', input: 'files', required: true },
  { key: 'goal', ask: '¿Qué quieres hacer con este trabajo?', hint: 'Así tu IA sabe desde dónde partir.', input: 'goal' },
  // One question per screen (his rule, 2026-11-22; the audit of 2026-11-30 found two on this one).
  { key: 'balance', ask: '¿Entender o hacer?', hint: 'Así la guía sabe cuánto explicar.', input: 'balance' },
  { key: 'work', ask: '¿Van a usar GitHub?', hint: 'Si el trabajo tiene código: así la guía sabe cómo comparten el trabajo.', input: 'work' },
  // The citation of AI use (his words, 2026-11-22 and 2026-11-30: «puede ser importante en algunos casos»): asked when
  // the trabajo is created, not hidden at the end.
  { key: 'cite', ask: '¿Tienen que citar el uso de IA?', hint: 'Algunos cursos piden decir cómo usaron la IA y con qué instrucciones.', input: 'cite' },
  { key: 'ai', ask: 'Tu IA para este trabajo', input: 'ai' },
  { key: 'prefs', ask: '¿Cómo quieres la guía?', hint: 'Elige lo que prefieras; lo demás queda como viene.', input: 'prefs' },
  { key: 'ready', ask: 'Todo listo', input: 'ready' },
];
export const PREF_DEFAULT = { goal: 'solve', goalNote: '', balance: 'both', share: 'each', repoUrl: '', template: 'cuaderno', plantilla: 'libro', writeAll: 'all', tone: 'balanced', level: 'zero', length: 'normal', text: 'some', cards: true, defense: true, practice: false, visuals: true, note: '', cite: 'si' };
// A study guide, one question per screen: what, for which evaluation, when, the material, what enters, how to study,
// the AI, how the guide should be. Only the course is needed; everything else has a default or «Saltar».
const STUDY_QUESTIONS = [
  { key: 'course', ask: '¿Qué vas a estudiar?', hint: 'La materia, su clase (teoría, ejercicios o laboratorio), el profesor y el semestre: así tu guía se ubica en el grafo de conocimiento.', input: 'clase', required: true },
  { key: 'title', ask: '¿Para qué evaluación?', hint: 'La guía se arma pensando en ese día.', input: 'text', placeholder: 'Examen 2, el final, la lección del viernes…', optional: true },
  { key: 'deadline', ask: '¿Cuándo es?', input: 'date', optional: true },
  { key: 'material', ask: 'Trae tu material', hint: 'Apuntes, diapositivas, fotos del cuaderno, exámenes anteriores, deberes: todo lo que tengas. Va solo a tu IA.', input: 'files', optional: true },
  { key: 'scope', ask: '¿Qué entra?', hint: 'Si no lo sabes, salta: tu IA lo deduce de tu material.', input: 'scope', optional: true },
  { key: 'style', ask: '¿Cómo son las preguntas?', hint: 'Tu IA las imita en la guía. Si no lo sabes, salta.', input: 'qstyle', optional: true },
  { key: 'goal', ask: '¿Cómo quieres estudiar?', hint: 'Así tu IA sabe cuánto explicar y cuánto practicar.', input: 'studygoal' },
  { key: 'ai', ask: 'Tu IA para esta guía', input: 'ai' },
  { key: 'prefs', ask: '¿Cómo quieres la guía?', hint: 'Elige lo que prefieras; lo demás queda como viene.', input: 'prefs' },
  { key: 'ready', ask: 'Todo listo', input: 'ready' },
];
export const STUDY_DEFAULT = { kind: 'estudio', goal: 'review', goalNote: '', scope: '', style: '', template: 'cuaderno', plantilla: 'libro', writeAll: 'all', tone: 'balanced', level: 'basic', length: 'normal', text: 'some', cards: true, examq: true, practice: false, visuals: true, note: '' };
// A guide the person already made (his words, 2026-11-29: «cuando pones crear la guía, te debe dar la opción de traer una
// propia ya hecha»): one screen, with what Studium read from the page, to confirm.
const BYO_QUESTIONS = [{ key: 'byo', ask: 'Tu guía, lista para Studium', input: 'byo' }];
const questionsOf = (d) => (d?.byo ? BYO_QUESTIONS : isStudy(d) ? STUDY_QUESTIONS : TJ_QUESTIONS);
// Which Claude account (subscription) writes. Several may be signed in on this computer, each with its own quota (his
// words: everywhere else he could choose the exact subscription and here he could not, so it used one with no quota
// left). Every account is listed, the one in use marked; one without a session is shown but cannot be chosen.
const claudeAccounts = () => (ai.bridgeOf()?.engines ?? []).find((e) => e.id === 'claude')?.accounts ?? [];
const accountName = (id) => { const a = claudeAccounts().find((x) => x.id === id); return a ? `${a.email || a.id}${a.plan ? ` (plan ${a.plan})` : ''}` : ''; };
function accountPick() {
  const b = ai.bridgeOf();
  const accounts = claudeAccounts();
  if (!accounts.length) return '';
  return `<div class="tj-accounts" role="radiogroup" aria-label="Cuenta de Claude"><h5>Con qué cuenta de Claude ${infoButton('cuenta-claude')}</h5>${accounts.map((a) => `<label class="tj-pick ${a.id === b.account ? 'on' : ''} ${a.ready ? '' : 'off'}"><input type="radio" name="claude-account" value="${esc(a.id)}" data-tj-account ${a.id === b.account ? 'checked' : ''} ${a.ready ? '' : 'disabled'}> <span class="tj-wrap">${esc(a.email || a.id)}</span> <small>${a.plan ? `plan ${esc(a.plan)} · ` : ''}${a.ready ? `carpeta ${esc(a.id)}` : 'sin sesión iniciada en esta computadora'}</small></label>`).join('')}${accounts.length > 1 ? '<p class="fine">Cada cuenta tiene su propia cuota: si una llegó a su límite, elige otra.</p>' : ''}</div>`;
}
const FOLDERS = 'studium-tj-folders';
const RESUME = 'studium-tj-resume';
// The Claude Code session of each guide (on this device), to continue it on the next request.
const SESS = 'studium-tj-sessions';
// A guide written before sessions were kept still has its «claude --resume <session>» command.
// The session is also kept in the guide itself (his words, 2026-11-28: a change continues the session that wrote the
// guide, by default), so it follows the person to any address or device.
const sessionOf = (tid) => { try { return JSON.parse(localStorage.getItem(SESS) ?? '{}')[tid] ?? (T?.id === tid && T.session ? T.session : '') ?? (resumeOf(tid).match(/--resume\s+([\w-]{8,80})/)?.[1] ?? ''); } catch { return T?.id === tid ? T.session ?? '' : ''; } };
function keepSessionOf(tid, id) {
  try { const m = JSON.parse(localStorage.getItem(SESS) ?? '{}'); m[tid] = id; localStorage.setItem(SESS, JSON.stringify(m)); } catch { /* this device only */ }
  if (T?.id === tid && T.owner === uid() && T.session !== id && /^[\w-]{8,80}$/.test(id)) { T.session = id; setDoc(tRef(tid), { session: id, updated: serverTimestamp() }, { merge: true }).catch((e) => console.warn('session', e)); }
}
const resumeOf = (tid) => { try { return JSON.parse(localStorage.getItem(RESUME) ?? '{}')[tid] ?? ''; } catch { return ''; } };
function keepResume(tid, cmd) { if (!cmd) return; try { const m = JSON.parse(localStorage.getItem(RESUME) ?? '{}'); m[tid] = cmd; localStorage.setItem(RESUME, JSON.stringify(m)); } catch { /* this device only */ } }
const folderOf = (tid) => { try { return JSON.parse(localStorage.getItem(FOLDERS) ?? '{}')[tid] ?? ''; } catch { return ''; } };
const WANT = 'studium-tj-folder-names';
const wantedOf = (key) => { try { return JSON.parse(localStorage.getItem(WANT) ?? '{}')[key] ?? null; } catch { return null; } };
function keepWanted(key, id) {
  try {
    const m = JSON.parse(localStorage.getItem(WANT) ?? '{}');
    const f = id && id !== 'temp' && id !== 'gone' ? (ai.bridgeOf()?.folders ?? []).find((x) => x.id === id) : null;
    if (f) m[key] = { name: f.name, path: f.path }; else if (!id || id === 'temp') delete m[key];
    localStorage.setItem(WANT, JSON.stringify(m));
  } catch { /* this device only */ }
}
function keepFolder(tid, id) {
  try { const m = JSON.parse(localStorage.getItem(FOLDERS) ?? '{}'); if (id && id !== 'temp' && id !== 'gone') m[tid] = id; else delete m[tid]; localStorage.setItem(FOLDERS, JSON.stringify(m)); } catch { /* this device only */ }
  keepWanted(tid, id);
}
// A folder is lent for one task: once the guide is written, the bridge forgets it (his words: «acceso único»).
async function releaseFolder(tid) {
  const id = folderOf(tid);
  if (!id) return;
  keepFolder(tid, '');
  await ai.changeBridgeFolder(id, { remove: true }).catch(() => {});
}
// The trabajo's lent folder as the bridge sees it now: 'none', 'ok', or 'gone' (the bridge was restarted, the lending
// ran out, or the folder moved). A guide sent to a gone folder fails after the request: it is checked before.
function folderState(id) {
  if (!id || id === 'temp') return 'none';
  const f = (ai.bridgeOf()?.folders ?? []).find((x) => x.id === id);
  return f && !f.expired && f.exists !== false ? 'ok' : 'gone';
}
async function folderStateNow(id) {
  if (!id || id === 'temp') return 'none';
  await ai.bridgeFolders().catch(() => {});
  return folderState(id);
}
const usesFolder = () => ai.choice('solution').provider === 'bridge:claude' && !ai.bridgeOld();
const FOLDER_GONE = 'Tu carpeta se desconectó del puente (se cerró o reinició el puente, o pasó el tiempo que la prestaste). No escribí nada en otra carpeta: elígela otra vez aquí abajo, o elige «Solo lo que trajiste».';
const MODE_TEXT = { read: 'Solo leer', write: 'Leer y escribir archivos', git: 'Leer, escribir y usar git' };
const MODE_WHY = { read: 'lee tus archivos; no cambia nada', write: 'también escribe lo que hace en su propia carpeta de Studium (.studium), dentro de esta; tus archivos no los cambia, salvo que se lo pidas; no ejecuta comandos', git: 'además usa git aquí (commits y push a tu nombre) cuando se lo pides; tus archivos no los cambia sin que se lo pidas' };
// The choice of where the AI works: a temporary folder, or one of the person's folders with its permission.
// The folder where the person opened the bridge, which the bridge knows (and the browser never does): lent with one tap,
// without the folder dialog (his words: «no me debe volver a preguntar la carpeta»; another one does open the dialog).
// Not offered for folders too broad to lend (a drive, a user's home folder): the bridge refuses them anyway.
const tooWide = (c) => /^[A-Za-z]:[\\/]?$/.test(c) || /^[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]?$/i.test(c) || /^\/(home|Users)\/[^/]+\/?$/.test(c) || c === '/';
const hereName = () => { const c = String(ai.bridgeOf()?.cwd ?? ''); return c && !ai.bridgeOld() && !tooWide(c) ? c.split(/[\\/]/).filter(Boolean).pop() ?? '' : ''; };
function hereHTML() {
  const n = hereName();
  if (!n) return '';
  const same = draft?.broughtFolder && draft.broughtFolder === n;
  return `<p><button type="button" class="button primary small" data-tj="folder-here" title="${esc(ai.bridgeOf().cwd)}">Trabajar en «${esc(n)}»</button> <span class="fine">${same ? 'la carpeta que trajiste, ' : ''}donde abriste el puente. No te vuelve a preguntar.</span></p>`;
}
// Where it works: one list, one choice marked, each saying what it means (his words: «Solo lo que trajiste» and the
// folder button were painted alike and both looked chosen). Choosing the folder where the bridge was opened lends it at
// once; «Otra carpeta…» opens the computer's dialog.
function placeHTML(now) {
  const f = (ai.bridgeOf()?.folders ?? []).find((x) => x.id === now && !x.expired && x.exists !== false);
  const modeSel = (x) => `<select data-tj-mode="${esc(x.id)}" aria-label="Permiso en ${esc(x.name)}">${Object.entries(MODE_TEXT).map(([k, v]) => `<option value="${k}" ${x.mode === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  if (ai.bridgeOld()) return `<p class="tj-warn">Para usar tus carpetas necesitas el puente ${esc(ai.BRIDGE_VERSION)}: <a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">descárgalo</a> y, en la carpeta donde lo guardaste, ábrelo con <code class="bridge-cmd">${esc(ai.bridgeCommand())}</code> <button type="button" class="link" data-ai-copy="${esc(ai.bridgeCommand())}">copiar</button>. Si tenías abierto uno anterior, ciérralo antes (Ctrl+C en su ventana). <button type="button" class="link" data-tj="bridge-recheck">Ya lo abrí</button></p>`;
  const cwd = String(ai.bridgeOf()?.cwd ?? '');
  const here = hereName();
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[\\/]+$/, '');
  const hereIsF = !!(f && cwd && norm(f.path) === norm(cwd));
  const row = (value, on, title, note, extra = '') => `<label class="tj-pick ${on ? 'on' : ''}"><input type="radio" name="workspace" value="${esc(value)}" data-tj-ws ${on ? 'checked' : ''}> <span><b>${title}</b><br><small>${note}</small>${extra}</span></label>`;
  return `<div class="tj-places" role="radiogroup" aria-label="Dónde trabaja">
      ${row('temp', !f && !(now && now !== 'temp'), 'Sin carpeta tuya: solo lo que trajiste', 'Studium copia lo que subiste a una carpeta temporal y la borra al terminar.')}
      ${f ? row(f.id, true, `${esc(f.name)}`, `${esc(f.path ?? '')}${hereIsF ? ' · donde abriste el puente' : ''}`, `<span class="tj-folder-now">${modeSel(f)} <small>${esc(MODE_WHY[f.mode] ?? '')}</small></span>`) : ''}
      ${here && !hereIsF ? row('here', false, `${esc(here)}`, `${esc(cwd)} · donde abriste el puente; se presta sin preguntarte otra vez`) : ''}
      ${row('pick', false, 'Otra carpeta…', draft?.broughtFolder && !here ? `Busca «${esc(draft.broughtFolder)}» en tu computadora.` : 'Se abre la ventana de tu computadora para elegirla.')}
    </div>${f?.mode === 'git' && bridgeLive.state === 'ok' ? toolsHTML('git') : ''}<p class="fine" id="tj-folder-status" role="status">${f ? 'Prestada mientras escribe; después el puente la olvida.' : 'Una carpeta se presta solo mientras escribe.'}</p>`;
}
async function myName() {
  const p = await loadProfile(uid()).catch(() => null);
  const u = auth.currentUser;
  return String(p?.nickname || u?.displayName || (u?.email ?? '').split('@')[0] || 'Yo').slice(0, 40);
}
function startDraft() {
  draft = { id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: 0, title: '', course: '', text: '', files: [], parts: 3, group: '', date: '', time: '', pasting: false, workspace: 'temp', prefs: { ...PREF_DEFAULT } };
  renderDraft();
}
// A new study guide. From the desk it comes with the files dropped there and what Estudiar saw in them (the course,
// past exams); from the graph, with the course and the concepts of a route. It opens on the first question not known.
function newStudy(preset = {}) {
  return {
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind: 'estudio', at: 0, title: String(preset.title ?? ''), course: String(preset.course ?? ''),
    text: '', files: [], parts: 1, group: '', date: /^\d{4}-\d{2}-\d{2}$/.test(preset.date ?? '') ? preset.date : '', time: '', pasting: false, workspace: 'temp', prefs: { ...STUDY_DEFAULT },
    graph: true, route: preset.route ?? null, exams: preset.exams ?? [], links: preset.links ?? [],
  };
}
export async function startStudy(preset = {}) {
  draft = newStudy(preset);
  if (preset.files?.length) await addFiles(preset.files.slice(0, 60));
  draft.at = draft.course ? 1 : 0;
  saveDraft();
  location.hash = '#/estudiar/guia';
}
// Who made each file brought (his words: the professor's instructions and files come first; what the group or an AI
// made is progress, with its due notes). Guessed from the name, changed by the person; the AI reads it as a tag.
const ROLES = { trabajo: [['prof', 'Del profe'], ['avance', 'Nuestro avance'], ['otro', 'Otro']], estudio: [['prof', 'Del profe'], ['mio', 'Mis apuntes'], ['otro', 'Otro']] };
const ROLE_WORDS = { prof: 'del profesor', avance: 'avance del grupo', mio: 'apuntes del estudiante', otro: 'otro material' };
const PROF = /(enunciado|r[uú]brica|instrucci|consigna|lab(oratorio)?[\s_-]?\d|deber|tarea|proyecto|examen|prueba|parcial|s[ií]labo|syllabus|programa|diapositiva|slides?|clase|cap[ií]tulo|tema[\s_-]?\d|semana|gu[ií]a[\s_-]de[\s_-]lab|plantilla|template|starter|inicio)/i;
const OWN = /(soluci[oó]n|nuestr|avance|borrador|draft|mi[\s_-]|mis[\s_-]|apunte|nota|resumen|claude|chatgpt|gpt|gemini|ia[\s_-]|salida|output|respuesta)/i;
function roleOf(f, d = draft) {
  const key = `${f.name}|${f.size}`;
  const set = d?.roles?.[key];
  if (set) return set;
  const own = isStudy(d) ? 'mio' : 'avance';
  if (OWN.test(f.name)) return own;
  if (PROF.test(f.name)) return 'prof';
  return isStudy(d) ? 'mio' : 'prof';
}
// Where a guide's information comes from, besides the files (006; his decision 2026-11-25): a folder of the person's
// computer read in place through the bridge (it is also where the AI works), and links that Claude Code opens through
// the bridge, only those addresses. Small «+» lines under the drop zone; each opens only when chosen.
const LINK_ROLES = [['contexto', 'contexto'], ['profe', 'del profe'], ['avance', 'nuestro avance']];
const linkOk = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && !!x.hostname && u.length <= 500; } catch { return false; } };
function bringHTML() {
  const f = (ai.bridgeOf()?.folders ?? []).find((x) => x.id === draft.workspace && !x.expired && x.exists !== false);
  const links = draft.links ?? [];
  const rows = [
    ...(f ? [`<li><span>Carpeta <b>${esc(f.name)}</b> <small class="mut">${esc(f.path ?? '')} · tu IA la lee ahí mismo, por el puente; no se sube nada</small></span><button type="button" class="link" data-tj="src-folder-off">quitar</button></li>`] : []),
    ...links.map((l, i) => `<li><span class="no-i18n">${esc(l.url)}</span><select class="tj-role" data-tj-linkrole="${i}" aria-label="Qué es este enlace">${LINK_ROLES.map(([v, t]) => `<option value="${v}" ${l.role === v ? 'selected' : ''}>${t}</option>`).join('')}</select><button type="button" class="link" data-tj="src-link-off" data-i="${i}" aria-label="Quitar el enlace">quitar</button></li>`),
  ];
  const paired = !!ai.bridgeOf()?.token;
  const github = links.some((l) => /(^|\.)github\.com$/i.test(new URL(l.url).hostname));
  return `<div class="tj-sources">
      ${rows.length ? `<ul class="tj-files">${rows.join('')}</ul>` : ''}
      ${draft.addLink ? `<p class="tj-linkadd"><input class="tj-input" name="link" type="url" inputmode="url" placeholder="https://… (la página del profe, un documento, un repositorio de GitHub)" maxlength="500" autocomplete="off"> <button type="button" class="button ghost small" data-tj="src-link-add">Agregar</button></p>` : ''}
      <p class="tj-addsrc"><button type="button" class="link" data-tj="src-link">+ Un enlace${isStudy(draft) ? ' o un repositorio de GitHub' : ' (una página, un documento)'}</button> ${infoButton('fuentes', 'De dónde saca tu IA la información')}</p>
      ${draft.srcBridge && bridgeLive.state !== 'ok' ? `<div data-bridge-state>${bridgeStateHTML()}</div><p class="fine">O, sin el puente, sube sus archivos con «Elegir una carpeta…».</p>` : ''}
      <p class="fine" id="tj-src-status" role="status"></p>
      ${links.length ? `<p class="fine">Claude Code abre los enlaces por el puente (solo esos sitios) y la guía guarda lo que leyó.${!paired ? ' Con otra IA, solo recibe la dirección.' : ai.bridgeAtLeast('1.12.0') ? '' : ` Tu puente no los abre todavía: <a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">descarga la versión ${esc(ai.BRIDGE_VERSION)}</a> y ábrelo otra vez.`}</p>` : ''}
      ${github ? '<p class="fine">¿Repositorio privado? Clónalo en tu computadora y presta esa carpeta.</p>' : ''}
    </div>`;
}
function roleSelect(f, i) {
  const now = roleOf(f);
  return `<select class="tj-role" data-tj-role="${i}" aria-label="De quién es ${esc(f.name)}">${ROLES[isStudy(draft) ? 'estudio' : 'trabajo'].map(([v, l]) => `<option value="${v}" ${v === now ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}
const roleHint = () => `<p class="fine tj-rolehint">Marca de quién es cada archivo: lo <b>del profe</b> manda; ${isStudy(draft) ? 'tus apuntes' : 'su avance'} y lo que escribió una IA se toman como avance.</p>`;
const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
// A folder brought whole: its files keep their place in it («carpeta/sub/archivo.py»). Skipped: hidden files and the
// folders that are never material (git, dependencies, caches); at most 400 files and 40 MB.
const SKIP_DIR = /^(\.|node_modules$|__pycache__$|venv$|\.venv$|env$|dist$|build$|target$)/;
const FOLDER_MAX = { files: 400, bytes: 40e6 }; // the bridge takes 64 MB per request, and files travel as base64 (+33 %)
async function addFolderFiles(files, rootName) {
  let n = 0; let bytes = 0; let skipped = 0;
  const keep = [];
  for (const f of files) {
    const rel = f.webkitRelativePath || f.relPath || f.name;
    if (rel.split('/').slice(0, -1).some((d) => SKIP_DIR.test(d)) || f.name.startsWith('.')) { skipped += 1; continue; }
    if (n >= FOLDER_MAX.files || bytes + f.size > FOLDER_MAX.bytes) { skipped += 1; continue; }
    n += 1; bytes += f.size;
    keep.push(new File([f], rel, { type: f.type, lastModified: f.lastModified }));
  }
  await addFiles(keep);
  draft.broughtFolder = rootName;
  draft.folderNote = skipped ? `${n} archivos; dejé fuera ${skipped} (ocultos, dependencias o por tamaño)` : `${n} archivos`;
}
// Dropped folders: read through the browser's entries, recursively.
async function readEntry(entry, prefix = '') {
  if (entry.isFile) return [await new Promise((res, rej) => entry.file((f) => { f.relPath = prefix + f.name; res(f); }, rej))];
  if (!entry.isDirectory || SKIP_DIR.test(entry.name)) return [];
  const reader = entry.createReader();
  const all = [];
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    all.push(...batch);
  }
  const out = [];
  for (const e of all) out.push(...await readEntry(e, `${prefix}${entry.name}/`));
  return out;
}
// Each file is read into memory the moment it is brought: a file the browser only points to on disk cannot be read
// later if it changed, moved or is being synced (OneDrive), which made «Escribir mi guía» fail with «The requested
// file could not be read». A file that cannot be read now is named, with what to do.
// While files are read: the drop area says so.
const reading = () => { const d = root.querySelector('[data-tj-drop] b'); if (d) d.textContent = 'Leyendo tus archivos…'; };
async function addFiles(list) {
  const unread = [];
  for (const f of list) {
    if (draft.files.some((g) => sameFile(f, g))) continue;
    try {
      const data = await f.arrayBuffer();
      draft.files.push(new File([data], f.name, { type: f.type, lastModified: f.lastModified }));
    } catch { unread.push(f.name); }
  }
  if (unread.length) draft.unread = unread;
}
/* ---------- the course, as the university has it (his words, 2026-12-01: «no considera que hay clases de teoria,
   ejercicios y laboratorio, aunque todos son de la misma materia; dudo que considera el semestre, profesor…»):
   the course's name, which of its classes, the professor, the semester and the NRC. Taken from «Mi horario» in one tap
   when the class is there; the knowledge graph places the guide or the trabajo with it. ---------- */
export const CLASS_KINDS = { teoria: 'Teoría', ejercicios: 'Ejercicios', laboratorio: 'Laboratorio', otra: 'Otra' };
// «Redes Laboratorio», «Física II - Lab», «Cálculo (ejercicios)»: the course and which of its classes.
export function splitKind(name) {
  const raw = String(name ?? '').trim();
  const kinds = [['laboratorio', /[\s(·,-]*\b(laboratorio|lab)\b\.?\)?\s*$/i], ['ejercicios', /[\s(·,-]*\b(ejercicios|ejercitaci[oó]n|ejer)\b\.?\)?\s*$/i], ['teoria', /[\s(·,-]*(teor[ií]a)\.?\)?\s*$/i]];
  for (const [kind, rx] of kinds) if (rx.test(raw)) return { name: raw.replace(rx, '').trim(), kind };
  return { name: raw, kind: '' };
}
const kindOf = (k) => { const v = String(k ?? '').toLowerCase(); return /^lab/.test(v) ? 'laboratorio' : /^ejer/.test(v) ? 'ejercicios' : /^teor/.test(v) || !v ? 'teoria' : 'otra'; };
// The semester the university is in: «Mi horario»'s, or by the date (202610: August to December 2026; 202620: January to
// May 2027, as the university's calendar names them). Between semesters, none is guessed.
let mySched = null;
const schedNow = () => (mySched ??= loadSchedule(uid()).catch(() => null));
function termByDate(d = new Date()) {
  const m = d.getMonth() + 1; const y = d.getFullYear();
  return m >= 8 ? `${y}10` : m <= 5 ? `${y - 1}20` : '';
}
const termLabel = (t) => (/^\d{6}$/.test(t ?? '') ? `${t.slice(4) === '10' ? 'Primer' : t.slice(4) === '20' ? 'Segundo' : 'Otro'} semestre ${t.slice(0, 4)}–${Number(t.slice(0, 4)) + 1} (${t})` : '');
export function claseOf(d) {
  const c = d?.clase ?? {};
  const out = {};
  if (CLASS_KINDS[c.kind]) out.kind = c.kind;
  if (c.prof) out.prof = String(c.prof).trim().slice(0, 80);
  if (/^\d{6}$/.test(c.term ?? '')) out.term = c.term;
  if (/^\d{1,12}$/.test(c.nrc ?? '')) out.nrc = c.nrc;
  if (/^[A-Z]{2,5}[- ]?\d{3,4}[A-Z]?$/i.test(c.code ?? '')) out.code = String(c.code).toUpperCase().replace(' ', '-');
  return out;
}
// One line for the AI and the lists: «Redes de Computadores (CMP-4005), laboratorio, prof. Ana Pérez, semestre 202610».
export function courseLine(course, clase = {}) {
  const c = claseOf({ clase });
  const bits = [c.kind ? CLASS_KINDS[c.kind].toLowerCase() : '', c.prof ? `prof. ${c.prof}` : '', c.term ? `semestre ${c.term}` : '', c.nrc ? `NRC ${c.nrc}` : ''].filter(Boolean);
  return `${course}${c.code ? ` (${c.code})` : ''}${bits.length ? `, ${bits.join(', ')}` : ''}`;
}
function claseHTML() {
  const c = draft.clase ??= { kind: '', prof: '', term: '', nrc: '', code: '' };
  if (!c.term && !c.termSet) c.term = termByDate();
  // The classes of «Mi horario», one tap each (drawn when the schedule arrives).
  if (!draft.schedAsked) {
    draft.schedAsked = true;
    schedNow().then((sc) => {
      const o = sc?.mine?.classes?.length ? sc.mine : sc?.options?.[sc?.active ?? 0];
      draft.myClasses = (o?.classes ?? []).slice(0, 20).map((x) => ({ name: x.name, code: x.code, nrc: x.nrc, prof: x.prof, kind: kindOf(x.kind) }));
      if (sc?.term && /^\d{6}$/.test(sc.term) && !c.termSet) c.term = sc.term;
      if (draft && questionsOf(draft)[draft.at]?.input === 'clase' && draft.myClasses.length) renderDraft();
    });
  }
  const mine = draft.myClasses ?? [];
  const terms = [...new Set([c.term, termByDate(), termByDate(new Date(Date.now() - 150 * 864e5)), termByDate(new Date(Date.now() + 150 * 864e5))].filter((t) => /^\d{6}$/.test(t ?? '')))].sort().reverse();
  return `${mine.length ? `<p class="fine">De tu horario:</p><p class="tj-chips">${mine.map((x, i) => `<button type="button" class="chip ${draft.course === x.name && c.kind === x.kind && (c.nrc || '') === (x.nrc || '') ? 'on' : ''}" data-tj="clase-pick" data-i="${i}">${esc(x.name)}${x.kind !== 'teoria' ? ` · ${esc(CLASS_KINDS[x.kind])}` : ''}${x.nrc ? ` <small>NRC ${esc(x.nrc)}</small>` : ''}</button>`).join('')}</p>` : ''}
    <label class="field"><span>Materia</span><input class="tj-input" name="course" value="${esc(draft.course)}" list="tj-courses" maxlength="120" placeholder="Redes de Computadores" autocomplete="off"></label>${coursesList()}
    <fieldset class="tj-seg-field"><legend>¿Qué clase de la materia?</legend><div class="tj-seg" role="radiogroup">${Object.entries(CLASS_KINDS).map(([k, v]) => `<label class="${c.kind === k ? 'on' : ''}"><input type="radio" name="kind" value="${k}" ${c.kind === k ? 'checked' : ''}>${esc(v)}</label>`).join('')}</div>
      <small class="fine">Teoría, ejercicios y laboratorio son la misma materia: el grafo los junta y sabe de cuál es cada cosa.</small></fieldset>
    <div class="tj-when"><label class="field"><span>Profesor <small>(opcional)</small></span><input name="prof" value="${esc(c.prof)}" maxlength="80" placeholder="Como aparece en tu horario" autocomplete="off"></label>
      <label class="field"><span>Semestre</span><select name="term">${terms.map((t) => `<option value="${t}" ${c.term === t ? 'selected' : ''}>${esc(termLabel(t))}</option>`).join('')}<option value="" ${!c.term ? 'selected' : ''}>No lo sé</option></select></label>
      <label class="field"><span>NRC <small>(opcional)</small></span><input name="nrc" value="${esc(c.nrc)}" inputmode="numeric" maxlength="12" autocomplete="off"></label></div>`;
}
// On the first screen of a new study guide (whichever it is: a guide started from a course opens at its second
// question), the way to bring one already made.
function byoOffer() {
  if (!isStudy(draft) || draft.byo || draft.tid || draft.at > 1 || (draft.at === 1 && !draft.course)) return '';
  return '<p class="tj-byo-offer"><label class="link"><input type="file" accept=".html,.htm,text/html" data-tj-byo hidden>¿Ya tienes tu guía hecha, en una página HTML? Tráela</label> <span class="fine">se abre completa en Studium, sin gastar IA</span></p>';
}
// Whether the person brought anything for the AI to read: files, pasted text, a lent folder or links.
const draftHasMaterial = (d) => !!(d.files?.length || String(d.text ?? '').trim() || d.kept || (d.links ?? []).length || (d.workspace && d.workspace !== 'temp'));
function renderDraft(error = '') {
  if (draft) {
    const qs = questionsOf(draft);
    draft.at = Math.max(0, Math.min(draft.at, qs.length - 1));
    draft.atKey = qs[draft.at].key;
  }
  if (draft?.id) { markOpen(draft.id); saveDraft(); }
  saveDraft();
  const q = questionsOf(draft)[draft.at];
  const dots = questionsOf(draft).map((_, i) => `<i class="${i < draft.at ? 'done' : i === draft.at ? 'now' : ''}"></i>`).join('');
  let control = '';
  let hint = q.hint ?? '';
  if (q.key === 'scope' && !draftHasMaterial(draft)) hint = 'Si no lo sabes, salta: tu IA parte de lo que sabe del tema.';
  if (q.input === 'text') control = `<input class="tj-input" name="v" value="${esc(draft[q.key])}" placeholder="${esc(q.placeholder ?? '')}" maxlength="${q.key === 'group' ? 80 : q.key === 'course' ? 120 : 160}" autocomplete="off" ${q.key === 'course' ? 'list="tj-courses"' : ''}>${q.key === 'course' ? coursesList() : ''}`;
  if (q.input === 'clase') control = claseHTML();
  if (q.input === 'count') control = `<div class="tj-count">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button type="button" class="button ${n === draft.parts ? 'primary' : 'ghost'}" data-tj="count" data-n="${n}">${n}</button>`).join('')}</div>`;
  if (q.input === 'date') {
    control = `<div class="tj-when"><label class="field"><span>Día</span><input type="date" name="date" value="${esc(draft.date)}"></label>
      <label class="field"><span>Hora (si la sabes)</span><input type="time" name="time" value="${esc(draft.time)}"></label></div>`;
  }
  if (q.input === 'files') {
    control = `<label class="tj-drop" data-tj-drop>
        <input type="file" name="files" multiple hidden>
        <b>Suelta aquí tus archivos o una carpeta</b>
        <span class="fine">o pulsa para elegir archivos · puedes traer varios, de una vez o uno por uno</span>
      </label>
      <p class="tj-folderpick"><label class="button ghost small"><input type="file" name="folder" webkitdirectory multiple hidden> Elegir una carpeta…</label>
        ${(ai.bridgeOf()?.folders ?? []).some((x) => x.id === draft.workspace && !x.expired && x.exists !== false) ? '' : '<button type="button" class="link" data-tj="src-folder">O conecta una carpeta por el puente, sin subir nada</button>'}
        ${draft.broughtFolder ? `<span class="fine">Trajiste la carpeta <b>${esc(draft.broughtFolder)}</b>${draft.folderNote ? ` (${esc(draft.folderNote)})` : ''}. Si tu IA trabaja con el puente, en «Tu IA» puedes hacer que trabaje directamente en ella.</span>` : ''}</p>
      ${draft.kept ? `<p class="tj-kept">Ya está guardado ${isStudy(draft) ? 'el material' : 'el enunciado'} que trajiste${draft.kept.files.length ? `, con ${draft.kept.files.slice(0, 4).map((f) => `«${esc(f.name)}»`).join(', ')}${draft.kept.files.length > 4 ? ` y ${draft.kept.files.length - 4} más` : ''}` : ''}. Lo que traigas ahora se agrega a eso.</p>` : ''}
      ${draft.unread?.length ? `<p class="tj-warn">No pude leer ${draft.unread.map((n) => `«${esc(n)}»`).join(', ')}: puede que esté abierto en otro programa, se haya movido o se esté sincronizando (OneDrive). Ciérralo o espera, y vuelve a traerlo.</p>` : ''}
      ${draft.files.length ? `${roleHint()}<ul class="tj-files">${draft.files.slice(0, 8).map((f, i) => `<li><span>${esc(f.name)}</span>${roleSelect(f, i)}<small>${sizeText(f.size)}</small><button type="button" class="link" data-tj="drop-file" data-i="${i}" aria-label="Quitar ${esc(f.name)}">quitar</button></li>`).join('')}${draft.files.length > 8 ? `<li class="fine">y ${draft.files.length - 8} archivos más · <button type="button" class="link" data-tj="drop-all">quitar todos</button></li>` : ''}</ul>` : ''}
      ${draft.pasting || draft.text ? `<textarea class="tj-paste plain" name="text" rows="5" placeholder="${isStudy(draft) ? 'Pega aquí tus apuntes, el temario o lo que entra' : 'Pega aquí el enunciado y la rúbrica'}">${esc(draft.text)}</textarea>` : '<button type="button" class="link" data-tj="paste">Prefiero pegar el texto</button>'}
      ${bringHTML()}
      ${isStudy(draft) ? graphLine() : ''}`;
  }
  if (q.input === 'ai') {
    // Short on purpose (his words: «muy larga, mucho texto»): who writes, who answers, where; the rest folded.
    if (!draft.foldersRead && ai.connected().some((w) => w.startsWith('bridge:'))) { draft.foldersRead = true; ai.bridgeFolders().then(() => { if (draft && questionsOf(draft)[draft.at].input === 'ai') renderDraft(); }).catch(() => {}); }
    const an = analyze([...draft.files, ...(draft.kept?.files ?? [])], draft.text, draft.kept?.chars ?? 0);
    const ways = ai.connected();
    // A trabajo in a folder of the computer, or a bridge already connected, is work for the bridge: never suggest an AI
    // that cannot reach the folder (his report, 2026-11-30: «Sugerida: Gemini» with a local folder and Claude Code on).
    const local = (draft.workspace && draft.workspace !== 'temp') || ways.some((w) => w.startsWith('bridge:'));
    const best = local ? options(an).find((o) => o.id === 'bridge') : options(an)[0];
    const writer = ai.choice('solution').provider;
    const tutor = ai.choice('tutor').provider;
    hint = '';
    const pick = (task, now) => `<select data-tj-use="${task}">${ways.includes(now) ? '' : `<option value="${esc(now)}" selected>${esc(ai.WAYS[now]?.name ?? now)} (no responde)</option>`}${ways.map((w) => `<option value="${esc(w)}" ${w === now ? 'selected' : ''}>${esc(ai.WAYS[w]?.name ?? w)}</option>`).join('')}</select>`;
    // Connection first: a bridge paired here but not answering says why, with what fixes it, before any choice.
    const paired = !!ai.bridgeOf()?.token;
    if (paired && Date.now() - bridgeLive.at > 3000) kickBridge();
    const bstate = paired && bridgeLive.state !== 'ok' ? `<div data-bridge-state>${bridgeStateHTML()}</div>` : '';
    const sugg = usable(best) || (bstate && best.id === 'bridge') ? '' : `<p class="tj-sugg">Sugerida para esto: <b>${esc(best.name)}</b>. ${best.id === 'bridge' ? '<button type="button" class="button primary small" data-tj="pair-here">Conectar</button>' : `<button type="button" class="button primary small" data-tj="connect" data-vendor="${best.vendor}">Conectar</button>`}</p>`;
    const roles = ways.length ? `<div class="tj-roles2">
        <label><span>Escribe la guía</span>${pick('solution', writer)}</label>${writer === 'bridge:claude' ? accountPick() : ''}
        <label><span>Responde tus dudas</span>${pick('tutor', tutor)}</label>
      </div>` : '';
    const where = writer.startsWith('bridge:') ? `<div class="tj-where"><h3>Dónde trabaja ${infoButton('carpeta')}</h3>${placeHTML(draft.workspace)}${watchBox()}</div>` : '';
    const lost = !writer.startsWith('bridge:') && ((draft.workspace ?? 'temp') !== 'temp' || (draft.links ?? []).length) ? `<p class="tj-warn">${(draft.workspace ?? 'temp') !== 'temp' ? 'La carpeta que trajiste' : 'Los enlaces que trajiste'} solo los abre Claude Code por el puente: con ${esc(ai.WAYS[writer]?.name ?? 'otra IA')}, ${(draft.workspace ?? 'temp') !== 'temp' ? 'no la verá' : 'solo recibe las direcciones'}. Elige Claude Code en «Escribe la guía».</p>` : '';
    control = `${bstate}${sugg}${lost}${roles}${where}
      ${best.id === 'bridge' && draft.pairing && !usable(best) ? `<div class="tj-bridge ai-bridge">${bridgeSteps().replace('data-ai-pair>', 'data-tj="pair-code">')}</div>` : ''}
      <details class="tj-more" ${ways.length ? '' : 'open'}><summary>Conectar otra IA</summary>${allWays(best)}</details>`;
  }
  if (q.input === 'work') {
    const seg = (key, choices) => `<div class="tj-seg" role="radiogroup">${choices.map(([v, label]) => `<label class="${draft.prefs[key] === v ? 'on' : ''}"><input type="radio" name="p-${key}" value="${v}" data-tj-pref="${key}" ${draft.prefs[key] === v ? 'checked' : ''}>${esc(label)}</label>`).join('')}</div>`;
    // Only what exists (his words: «no prometas las cosas que aún no están hechas»): with GitHub (a repo they have, or a
    // new one) or without it. One question at a time on this screen, each answer opening the next.
    // A repository brought with the statement is the trabajo's repo: never asked twice (his report, 2026-12-01).
    const brought = (draft.links ?? []).find((l) => /github\.com\/[\w.-]+\/[\w.-]+/i.test(l.url));
    if (brought && !draft.ghTaken) { draft.ghTaken = true; draft.prefs.share = 'repo'; draft.prefs.repoUrl = brought.url; }
    const share = ['repo', 'newrepo'].includes(draft.prefs.share) ? 'github' : draft.prefs.share === 'each' ? 'none' : '';
    const pick = (name, v, label, note, on) => `<label class="tj-pick ${on ? 'on' : ''}"><input type="radio" name="${name}" value="${v}" data-tj="${name}" ${on ? 'checked' : ''}> <span><b>${esc(label)}</b><br><small>${esc(note)}</small></span></label>`;
    control = `<div class="tj-goals">
        ${pick('share-git', 'github', 'Sí, con GitHub', 'el código vive en un repo; la guía les da cada commit, push y PR', share === 'github')}
        ${pick('share-git', 'none', 'No, sin GitHub', 'cada uno por su cuenta; la guía les dice cómo juntar el trabajo', share === 'none')}</div>
      ${share === 'github' ? `<h3>¿Ya tienen el repo?</h3><div class="tj-goals">
        ${pick('share-repo', 'repo', 'Sí, ya lo tenemos', 'pegas su enlace', draft.prefs.share === 'repo')}
        ${pick('share-repo', 'newrepo', 'No, hay que crearlo', 'eliges quién lo crea', draft.prefs.share === 'newrepo')}</div>` : ''}
      ${brought && draft.prefs.share === 'repo' && draft.prefs.repoUrl === brought.url ? '<p class="fine">Es el repositorio que trajiste con el enunciado; cámbialo aquí si es otro.</p>' : ''}
      ${draft.prefs.share === 'repo' ? `<label class="field"><span>El enlace del repo</span><input class="tj-input" name="repoUrl" value="${esc(draft.prefs.repoUrl)}" placeholder="https://github.com/usuario/repo" autocomplete="off"></label>` : ''}
      ${draft.prefs.share === 'newrepo' ? newRepoHTML() : ''}
      ${share === 'github' && ai.bridgeOf()?.token && !ai.bridgeOld() ? toolsHTML('github') : ''}`;
  }
  if (q.input === 'cite') {
    const on = (draft.prefs.cite ?? 'si') === 'si';
    const pick = (v, label, note, sel) => `<label class="tj-pick ${sel ? 'on' : ''}"><input type="radio" name="cite" value="${v}" data-tj-pref="cite" ${sel ? 'checked' : ''}> <span><b>${esc(label)}</b><br><small>${esc(note)}</small></span></label>`;
    control = `<div class="tj-goals">${pick('si', 'Sí, armen la cita', 'Studium guarda qué IA usó cada uno y con qué instrucciones, y arma el documento de cita: va al final de la guía y dentro de lo que exporten.', on)}${pick('no', 'No hace falta', 'Igual se guarda qué IA se usó, por si después la necesitan; la cita no va en lo que exporten.', !on)}</div>`;
  }
  if (q.input === 'balance') {
    const seg = (key, choices) => `<div class="tj-seg" role="radiogroup">${choices.map(([v, label]) => `<label class="${draft.prefs[key] === v ? 'on' : ''}"><input type="radio" name="p-${key}" value="${v}" data-tj-pref="${key}" ${draft.prefs[key] === v ? 'checked' : ''}> ${esc(label)}</label>`).join('')}</div>`;
    control = seg('balance', [['understand', 'Sobre todo entender'], ['both', 'Los dos'], ['do', 'Sobre todo hacer']]);
  }
  if (q.input === 'goal') {
    const goals = [['solve', 'Resolverlo desde cero', 'la solución completa, hasta el entregable'], ['complete', 'Entender y completar lo que ya tenemos', 'parte de lo que ya hicieron'], ['review', 'Revisar y corregir nuestra solución', 'qué está bien, qué falta, qué cambiar'], ['defend', 'Prepararme para la defensa', 'entender cada parte y practicar preguntas']];
    control = `<div class="tj-goals">${goals.map(([v, label, why]) => `<label class="tj-pick ${draft.prefs.goal === v ? 'on' : ''}"><input type="radio" name="goal" value="${v}" data-tj-pref="goal" ${draft.prefs.goal === v ? 'checked' : ''}> <span><b>${esc(label)}</b><br><small>${esc(why)}</small></span></label>`).join('')}</div>
      <label class="field"><span>Cuéntale más, si quieres <small>(opcional)</small></span><textarea class="tj-paste plain" name="goalNote" rows="2" maxlength="800" placeholder="Por ejemplo: ya tenemos el scraper; nos falta el modelado y la defensa.">${esc(draft.prefs.goalNote)}</textarea></label>`;
  }
  if (q.input === 'scope') {
    const styles = [['problems', 'Problemas'], ['choice', 'Opción múltiple'], ['essay', 'Desarrollo'], ['code', 'Código'], ['mixed', 'De todo'], ['', 'No sé']];
    control = `<label class="field"><span>Los temas que entran <small>(si los sabes)</small></span><textarea class="tj-paste plain" name="scope" rows="3" maxlength="1200" placeholder="Por ejemplo: desde derivadas parciales hasta multiplicadores de Lagrange; capítulos 4 a 6 del libro.">${esc(draft.prefs.scope)}</textarea></label>
`;
  }
  if (q.input === 'qstyle') {
    const styles = [['problems', 'Problemas'], ['choice', 'Opción múltiple'], ['essay', 'Desarrollo'], ['code', 'Código'], ['mixed', 'De todo'], ['', 'No sé']];
    control = `<div class="tj-seg" role="radiogroup">${styles.map(([v, label]) => `<label class="${draft.prefs.style === v ? 'on' : ''}"><input type="radio" name="p-style" value="${v}" data-tj-pref="style" ${draft.prefs.style === v ? 'checked' : ''}>${esc(label)}</label>`).join('')}</div>
      ${draft.exams?.length ? `<p class="fine">Tu IA imita el estilo de los exámenes que trajiste: ${esc(draft.exams.slice(0, 4).join(', '))}${draft.exams.length > 4 ? '…' : ''}.</p>` : ''}`;
  }
  if (q.input === 'studygoal') {
    const goals = [['learn', 'Entenderlo desde cero', 'no lo vi bien en clase: explícamelo todo'], ['review', 'Repasar lo que ya vi', 'lo entendí en clase; quiero fijarlo y no olvidar nada'], ['practice', 'Practicar mucho', 'más ejercicios resueltos y preguntas de examen que teoría'], ['cram', 'Repaso de última hora', 'lo esencial, las fórmulas y los errores típicos']];
    control = `<div class="tj-goals">${goals.map(([v, label, why]) => `<label class="tj-pick ${draft.prefs.goal === v ? 'on' : ''}"><input type="radio" name="goal" value="${v}" data-tj-pref="goal" ${draft.prefs.goal === v ? 'checked' : ''}> <span><b>${esc(label)}</b><br><small>${esc(why)}</small></span></label>`).join('')}</div>
      <label class="field"><span>Cuéntale más, si quieres <small>(opcional)</small></span><textarea class="tj-paste plain" name="goalNote" rows="2" maxlength="800" placeholder="Por ejemplo: me cuestan las demostraciones; el profe siempre pregunta el teorema de Stokes.">${esc(draft.prefs.goalNote)}</textarea></label>`;
  }
  if (q.input === 'prefs') {
    const seg = (key, choices) => `<div class="tj-seg" role="radiogroup">${choices.map(([v, label]) => `<label class="${draft.prefs[key] === v ? 'on' : ''}"><input type="radio" name="p-${key}" value="${v}" data-tj-pref="${key}" ${draft.prefs[key] === v ? 'checked' : ''}>${esc(label)}</label>`).join('')}</div>`;
    const box = (key, label) => `<label class="tj-pick ${draft.prefs[key] ? 'on' : ''}"><input type="checkbox" data-tj-pref="${key}" ${draft.prefs[key] ? 'checked' : ''}> ${esc(label)}</label>`;
    control = `<div class="tj-prefs">
        <div><h3>Cómo se ve</h3><div class="tpl-pick">${Object.entries(PLANTILLAS).map(([k, v]) => `<label class="tpl-card ${(draft.prefs.plantilla || 'libro') === k ? 'on' : ''}"><input type="radio" name="plantilla" value="${k}" data-tj-pref="plantilla" ${(draft.prefs.plantilla || 'libro') === k ? 'checked' : ''}><span class="tpl-prev">${bookSample(k)}</span><b>${esc(v.name)}</b><small>${esc(v.note)}</small></label>`).join('')}</div><p class="fine">Cada quien la cambia después desde la guía (⋯ → Apariencia).</p></div>
        <div><h3>Al terminar el esquema</h3>${seg('writeAll', [['all', `Escribir todos los ${isStudy(draft) ? 'temas' : 'capítulos'} de una vez`], ['outline', 'Primero el esquema, para revisarlo']])}</div>
        <div><h3>Algo más que tu IA deba saber <small>(opcional)</small></h3><textarea class="tj-paste plain" name="note" rows="3" maxlength="1500" placeholder="${isStudy(draft) ? 'Por ejemplo: el examen es sin calculadora; quiero las fórmulas al final de cada tema.' : 'Por ejemplo: el profesor pide todo en inglés; ya tenemos el scraper hecho.'}">${esc(draft.prefs.note)}</textarea></div>
        <details class="tj-more" data-tj-more ${draft.moreOpen ? 'open' : ''}><summary>Más opciones <small>cómo explica, desde dónde parte, qué tan larga, cuánto texto y qué incluye</small></summary><div class="tj-prefs">
        <div><h3>Cómo explica</h3>${seg('tone', [['direct', 'Directo a la respuesta'], ['balanced', 'Equilibrado'], ['didactic', 'Muy didáctico']])}</div>
        <div><h3>Desde dónde parte</h3>${seg('level', [['zero', 'Desde cero'], ['basic', 'Sé lo básico'], ['advanced', isStudy(draft) ? 'Ya lo domino' : 'Tengo experiencia']])}</div>
        <div><h3>Qué tan larga</h3>${seg('length', [['short', 'Corta'], ['normal', 'Normal'], ['full', 'Completa']])}</div>
        <div><h3>Texto en pantalla</h3>${seg('text', [['little', 'Poco, al grano'], ['some', 'Lo justo'], ['much', 'Explicaciones largas']])}</div>
        <div><h3>Qué incluye</h3><div class="tj-boxes">${box('cards', 'Tarjetas de términos al final')}${isStudy(draft) ? `${box('examq', 'Preguntas como las del examen')}${box('practice', 'Más ejercicios para practicar')}` : `${box('defense', 'Preguntas de defensa')}${box('practice', 'Ejercicios para practicar')}`}${box('visuals', 'Gráficas y diagramas, cuando ayuden')}</div></div>
        </div></details>
      </div>`;
  }
  if (q.input === 'byo') {
    const missing = ['course', 'title', 'date'].filter((k) => !draft.byo.found?.[k]);
    const names = missing.map((k) => ({ course: 'la materia', title: 'la evaluación', date: 'la fecha' })[k]);
    hint = `«${draft.byo.name}» se abre completa en Studium, con todo lo que hace. Ninguna IA la lee para crearla: no gasta cuota.`;
    control = `<div class="tj-byo">
        <p class="tj-sentence">${draft.byo.topics} ${draft.byo.topics === 1 ? 'tema' : 'temas'} en tu página.${names.length ? ` No encontré en ella ${names.length > 1 ? `${names.slice(0, -1).join(', ')} ni ${names[names.length - 1]}` : names[0]}: escríbelo si lo sabes.` : ' Esto leí en ella; corrígelo si hace falta.'}</p>
        <label class="field"><span>Materia</span><input class="tj-input" name="course" value="${esc(draft.course)}" list="tj-courses" maxlength="120" placeholder="Redes de Computadores"></label>
        <label class="field"><span>Evaluación</span><input class="tj-input" name="title" value="${esc(draft.title)}" maxlength="160" placeholder="Examen 3"></label>
        <div class="tj-when"><label class="field"><span>Día</span><input type="date" name="date" value="${esc(draft.date)}"></label><label class="field"><span>Hora (si la sabes)</span><input type="time" name="time" value="${esc(draft.time)}"></label></div>
        ${coursesList()}
        <p class="tj-vis">La guía es privada: solo tú la ves en Studium. Dentro de ella eliges cómo verla (adaptada a Studium o tal cual) y si la compartes.</p></div>`;
  }
  if (q.input === 'ready') {
    const s = isStudy(draft);
    const n = draft.files.length + (draft.kept?.files.length ?? 0);
    const sentence = s ? `Tu IA va a leer ${n ? `tu material (${n} ${n === 1 ? 'archivo' : 'archivos'}${draft.text ? ' y lo que pegaste' : ''})` : draft.text ? 'lo que pegaste' : 'lo que sabe del tema'}${draft.graph && graphCourse() ? ' y lo que la comunidad sabe de la materia' : ''} y escribir tu guía de <b>${esc(draft.course)}</b>${draft.title ? ` para <b>${esc(draft.title)}</b>` : ''}: cada tema explicado, con ejemplos resueltos y preguntas como las del examen.`
      : `Tu IA va a leer el enunciado de <b>${esc(draft.title)}</b> y escribir una guía de solución para <b>${draft.parts} ${draft.parts === 1 ? 'persona' : 'personas'}</b>, paso a paso, con cada línea explicada.`;
    control = `<p class="tj-sentence">${sentence}</p>
      ${ai.ready() ? ai.pickerHTML('solution') : '<p class="tj-warn">Para escribirla necesitas una IA conectada. <button type="button" class="link" data-tj="connect" data-vendor="gemini">Conectar Gemini, gratis</button>, o créala ahora y escríbela después.</p>'}
      ${ai.promptHTML((ai.choice('solution').provider === 'bridge:claude' && draft.prefs.writeAll !== 'outline' && !ai.bridgeOld() ? wholePrompt : outlinePrompt)({ parts: draft.parts, course: courseLine(draft.course, draft.clase), deadline: deadlineText(draftDeadline()), prefs: s ? studyPrefs(draft) : draft.prefs }), '', s ? 'tu material' : 'el enunciado y lo que trajiste')}
      <p class="tj-vis">${s ? 'La guía es privada: solo tú la ves en Studium.' : 'Lo ven solo tú y quienes invites después: tus amigos de Studium, o quien tenga su enlace.'}</p>
      <label class="toggle tj-graph-opt"><input type="checkbox" data-tj-graph ${(draft.prefs.alGrafo ?? s) ? 'checked' : ''}><span class="knob"></span>Sumar ${s ? 'esta guía' : 'este trabajo'} al grafo de conocimiento</label>
      <p class="fine tj-graph-why">Sale solo su resumen, sin tu nombre: la materia, su clase, el profesor y el semestre, ${s ? 'la evaluación' : 'el título'}, sus temas y los términos del glosario con su definición. Nunca tu material, ${s ? 'la guía' : 'la guía, el enunciado'} ni tu avance. Lo cambias cuando quieras en «Compartir».</p>`;
  }
  root.innerHTML = `<form class="tj-wizard panel glass" id="tj-wizard" data-d="${esc(draft.id)}" data-at="${draft.at}">
      <div class="tj-dots" aria-hidden="true">${dots}</div>
      ${draft.tid ? `<p class="tj-editing">Estás cambiando las respuestas de ${isStudy(draft) ? 'una guía' : 'un trabajo'} que ya creaste: «Atrás» llega a cualquier pregunta, y al final tu IA escribe la guía con lo nuevo.</p>` : ''}
      <h1>${esc(q.ask)}</h1>
      ${hint ? `<p class="lede-small">${esc(hint)}</p>` : ''}
      ${byoOffer()}
      ${error === FOLDER_GONE ? `<p class="tj-warn" role="alert">${esc(wantedOf(draft.id) ? error.replace('Tu carpeta', `Tu carpeta «${wantedOf(draft.id).name}»`) : error)}</p>` : ''}
      ${control}
      ${error && error !== FOLDER_GONE ? (typeof error === 'string' ? `<p class="tj-warn">${esc(error)}</p>` : problemBox(error, isStudy(draft) ? 'Crear la guía' : 'Crear el trabajo')) : ''}
      <div class="tj-wizard-nav">
        ${draft.at || draft.byo ? '<button type="button" class="link" data-tj="back">← Atrás</button>' : ''}
        <button type="button" class="link mut" data-tj="cancel">Guardar y salir</button>
        <button type="button" class="link danger" data-tj="discard">${draft.tid ? 'Descartar los cambios' : 'Descartar'}</button>
        <span></span>
        ${q.optional ? `<button type="button" class="link" data-tj="skip">${q.input === 'date' ? (isStudy(draft) ? 'Todavía no sé' : 'Todavía no sabemos') : q.input === 'files' && isStudy(draft) && !draft.files.length && !draft.text ? 'No tengo material' : 'Saltar'}</button>` : ''}
        ${q.input === 'byo' ? '<button class="button primary big" type="submit">Crear mi guía</button>' : q.input === 'ready'
    ? `${ai.ready() ? '<button class="button primary big" type="submit">Escribir mi guía</button>' : `<button class="button ghost" type="submit" data-later="1">${draft.tid ? 'Guardar y escribir la guía después' : isStudy(draft) ? 'Crear la guía y escribirla después' : 'Crear el trabajo y escribir la guía después'}</button>`}`
    : '<button class="button primary" type="submit">Siguiente →</button>'}
      </div>
    </form>`;
  root.querySelector('.tj-input, .tj-paste')?.focus({ preventScroll: true });
  // Each step opens at its top, its title never under the nav (the audit of 2026-11-30); a change inside the same step
  // (a permission, an account) keeps the place (his report, 2026-11-30: the page jumped away from what he changed).
  const step = `${draft.id ?? ''}:${draft.at}`;
  if (step !== shownStep) {
    shownStep = step;
    const top = root.getBoundingClientRect().top + scrollY - 90;
    if (Math.abs(scrollY - Math.max(0, top)) > 4) window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  }
}
let shownStep = '';
// The courses Studium knows (the graph), offered while typing which one.
function coursesList() {
  const names = [...new Set((ctx?.state?.graph?.nodes ?? []).filter((n) => n.type === 'course').map((n) => n.name))].sort((a, b) => a.localeCompare(b, 'es'));
  return `<datalist id="tj-courses">${names.slice(0, 400).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
}
// The course in the knowledge graph, when Studium has material of it from other students.
function graphCourse(name = draft?.course) {
  if (!name) return null;
  return graphOf?.course(name) ?? null;
}
function graphLine() {
  const c = graphCourse();
  if (!c) return '';
  const n = c.contributions?.length ?? 0;
  return `<label class="tj-pick ${draft.graph ? 'on' : ''}"><input type="checkbox" data-tj-graph ${draft.graph ? 'checked' : ''}> <span><b>Sumar lo que la comunidad sabe de ${esc(c.name)}</b><br><small>${draft.route ? `los conceptos de la ruta que elegiste en el grafo${draft.route.label ? ` (${esc(draft.route.label)})` : ''}` : `${n} ${n === 1 ? 'aporte anónimo' : 'aportes anónimos'} de otros estudiantes: conceptos y preguntas reales`}</small></span></label>`;
}
// What the AI is told about how the person wants to study (the guide's prefs plus the evaluation).
function studyPrefs(d) {
  return { ...d.prefs, exam: d.title, when: d.date ? deadlineText(`${d.date}${d.time ? `T${d.time}` : ''}`) : '' };
}
const draftDeadline = () => (draft.date ? `${draft.date}${draft.time ? `T${draft.time}` : ''}` : '');
function keepAnswer() {
  const q = questionsOf(draft)[draft.at];
  const form = $('#tj-wizard', root);
  if (!form) return;
  if (q.input === 'text') draft[q.key] = String(form.v.value).trim();
  if (q.input === 'clase' && form.course) {
    const c = draft.clase ??= {};
    const typed = splitKind(form.course.value);
    draft.course = typed.name;
    c.kind = form.kind?.value || typed.kind || c.kind || '';
    c.prof = String(form.prof.value).trim().slice(0, 80);
    c.nrc = String(form.nrc.value).replace(/\D/g, '').slice(0, 12);
    c.term = form.term.value; c.termSet = true;
  }
  if (q.input === 'files' && form.text) draft.text = String(form.text.value).trim();
  if (q.input === 'files' && form.link?.value.trim() && linkOk(form.link.value.trim()) && !(draft.links ?? []).some((l) => l.url === form.link.value.trim())) draft.links = [...(draft.links ?? []), { url: form.link.value.trim(), role: 'contexto' }].slice(0, 10);
  if (q.input === 'prefs' && form.note) draft.prefs.note = String(form.note.value).trim().slice(0, 1500);
  if (q.input === 'work' && form.repoUrl) draft.prefs.repoUrl = String(form.repoUrl.value).trim().slice(0, 200);
  if (q.input === 'work' && form.repoName) draft.prefs.repoName = String(form.repoName.value).trim().slice(0, 100);
  if (q.input === 'work' && form.ghCreate?.value.trim()) { ai.setKey(GH_CREATE, form.ghCreate.value.trim()); form.ghCreate.value = ''; }
  if ((q.input === 'goal' || q.input === 'studygoal') && form.goalNote) draft.prefs.goalNote = String(form.goalNote.value).trim().slice(0, 800);
  if (q.input === 'scope' && form.scope) draft.prefs.scope = String(form.scope.value).trim().slice(0, 1200);
  if (q.input === 'date' || q.input === 'byo') { draft.date = form.date.value; draft.time = form.time.value; }
  if (q.input === 'byo') { draft.course = String(form.course.value).trim(); draft.title = String(form.title.value).trim(); }
}
function nextQuestion() {
  keepAnswer();
  const q = questionsOf(draft)[draft.at];
  if (q.required && q.input === 'text' && !draft[q.key]) return renderDraft('Escríbelo para seguir.');
  if (q.required && q.input === 'clase' && !draft.course) return renderDraft('Escribe la materia para seguir.');
  // A date already gone is said once (it may be right: a guide to review an old exam).
  if ((q.input === 'date' || q.input === 'byo') && draft.date && draft.date < new Date().toLocaleDateString('en-CA') && draft.pastOk !== draft.date) {
    draft.pastOk = draft.date;
    return renderDraft(`Esa fecha ya pasó (${new Date(`${draft.date}T12:00`).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}). Si es correcta, pulsa otra vez; si no, corrígela.`);
  }
  if (q.input === 'files' && q.required && !draft.files.length && !draft.text && !draft.kept && !(draft.links ?? []).length && (draft.workspace ?? 'temp') === 'temp') return renderDraft('Trae el enunciado para seguir: uno o varios archivos, el texto pegado, una carpeta o un enlace.');
  // What can be checked here is checked here, not at the end.
  if (q.input === 'work' && draft.prefs.share === 'repo' && !repoOf(draft.prefs).repo) return renderDraft('Pega el enlace del repo, como https://github.com/usuario/repo, o elige «No, hay que crearlo».');
  if (q.input === 'work' && draft.prefs.share === 'newrepo' && !/^[A-Za-z0-9._-]{1,100}$/.test(String(draft.prefs.repoName || slug(draft.title)))) return renderDraft('El nombre del repo solo puede tener letras, números, puntos, guiones y guiones bajos, sin espacios.');
  if (q.input === 'work' && draft.prefs.share === 'newrepo' && draft.prefs.repoBy === 'token' && !ai.keyOf(GH_CREATE)) return renderDraft('Pega la clave de GitHub que puede crear repos (los pasos están arriba), o elige otra forma de crearlo.');
  draft.at = Math.min(questionsOf(draft).length - 1, draft.at + 1);
  renderDraft();
}

// Everything brought, read in the browser as Studium reads any material (files.js): its text goes in the statement,
// its PDFs and pictures go to the AI as they are.
async function readAll(files, d = draft) {
  const texts = [];
  const binaries = [];
  const notes = [];
  for (const file of files) {
    const tag = `[${ROLE_WORDS[roleOf(file, d)] ?? 'otro material'}]`;
    let p;
    try { p = await prepare(file); } catch (e) { notes.push(`«${file.name}» no se pudo leer (${e.name === 'NotReadableError' ? 'cambió en tu computadora después de traerlo' : e.message}): quítalo y tráelo de nuevo`); continue; }
    if (p.skipped) { notes.push(`${p.name}: ${p.skipped}`); continue; }
    for (const u of p.units.filter((x) => x.selected !== false)) {
      for (const part of await u.make()) {
        if (part.text) texts.push(`# ${tag} ${part.name}\n\n${part.text}`);
        else binaries.push({ ...part, role: tag });
      }
    }
    for (const n of p.notes ?? []) notes.push(n);
  }
  return { texts, binaries, notes };
}
// «Un repo nuevo de GitHub»: who creates it, chosen by the person. The guide can explain it; Studium can create it with
// a GitHub key that may create repositories; or the bridge can, with GitHub CLI (gh) signed in on the computer.
const slug = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'trabajo';
const GH_CREATE = 'github-create';
function newRepoHTML() {
  const by = draft.prefs.repoBy || 'guide';
  const has = !!ai.keyOf(GH_CREATE);
  const opt = (v, label, note) => `<label class="tj-pick ${by === v ? 'on' : ''}"><input type="radio" name="repoBy" value="${v}" data-tj-pref="repoBy" ${by === v ? 'checked' : ''}> <span><b>${label}</b><br><small>${note}</small></span></label>`;
  return `<label class="field"><span>Nombre del repo</span><input class="tj-input" name="repoName" value="${esc(draft.prefs.repoName || slug(draft.title))}" maxlength="100" autocomplete="off" spellcheck="false"></label>
    <h3>Quién lo crea</h3>
    ${opt('guide', 'La guía me explica cómo', 'el primer paso: crearlo privado e invitar al grupo')}
    ${opt('token', 'Studium, con mi clave de GitHub', has ? 'ya guardaste una clave que puede crear repos' : 'pegas una clave que pueda crear repos; se guarda cifrada')}
    ${opt('bridge', 'Mi computadora, con el puente', 'GitHub CLI (gh) lo crea a tu nombre; necesitas gh con tu sesión iniciada')}
    ${by === 'token' && !has ? `<div class="tj-ghkey"><ol class="tight"><li>Abre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">una clave nueva en GitHub</a>.</li>
      <li>En «Repository access», <b>All repositories</b>; en «Permissions», <b>Administration: Read and write</b>. Es amplia: puede administrar todos tus repos. Puedes borrarla al terminar.</li>
      <li>Genérala y pégala aquí.</li></ol><input class="tj-input" name="ghCreate" type="password" autocomplete="off" placeholder="${PAT}…" aria-label="Clave de GitHub que puede crear repos"></div>` : ''}
    ${by === 'bridge' && !ai.connected().some((w) => w.startsWith('bridge:')) ? '<p class="tj-warn">Primero conecta el puente (en «Tu IA», la pregunta siguiente).</p>' : ''}
    <p class="fine">Se crea <b>privado</b> al crear el trabajo, y la guía usa sus comandos.</p>`;
}
// Creates the repository when the trabajo is created; on success the trabajo uses it as «a repo we already have».
async function makeRepo(p) {
  if (p.share !== 'newrepo' || !p.repoBy || p.repoBy === 'guide') return;
  const name = String(p.repoName || slug(draft.title)).trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) throw new Error('El nombre del repo solo puede tener letras, números, puntos, guiones y guiones bajos (sin espacios).');
  let url = '';
  if (p.repoBy === 'bridge') {
    url = (await ai.bridgeCreateRepo({ name, description: draft.title })).url;
  } else {
    const key = ai.keyOf(GH_CREATE);
    if (!key) throw new Error('Pega la clave de GitHub que puede crear repos, o elige otra forma.');
    const res = await fetch('https://api.github.com/user/repos', { method: 'POST', headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ name, private: true, auto_init: true, description: draft.title.slice(0, 300) }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'GitHub no aceptó la clave: revisa que esté bien copiada y no haya vencido.'
        : res.status === 403 ? 'La clave no tiene permiso para crear repos: en GitHub, dale «Administration: Read and write» con «All repositories».'
          : res.status === 422 ? `Ya tienes un repo llamado «${name}», o el nombre no es válido. Elige otro.`
            : `GitHub respondió ${res.status}: ${body.message ?? 'sin detalle'}.`);
    }
    url = body.html_url;
  }
  if (!url) throw new Error('El repo se pidió, pero no llegó su dirección. Revísalo en tu GitHub.');
  draft.prefs.share = 'repo';
  draft.prefs.repoUrl = url;
  draft.prefs.repoCreated = true;
  saveDraft();
}
// «https://github.com/usuario/repo» → the trabajo's repository, for «Comprobar en GitHub».
function repoOf(p) {
  const m = p?.share === 'repo' && String(p.repoUrl ?? '').match(/github\.com[/:]([\w.-]{1,100})\/([\w.-]{1,100}?)(?:\.git)?(?:[/?#]|$)/i);
  return m ? { repo: { owner: m[1], name: m[2] } } : {};
}
// The statement as the database keeps it (at most 600 KB compressed, firestore.rules): a statement too long is cut,
// and says so, instead of failing with «Missing or insufficient permissions».
// A study guide brought as one HTML page (his words, 2026-11-29: «yo podría subir eso tal cual y funcionaría»): the
// page is kept whole as the guide (guia-html.js), with its first version in the history; nothing is asked of an AI.
async function createHtmlGuide(file, meta = {}) {
  const html = file.html ?? await file.text();
  if (!HG.looksHTML(html)) throw new Error(`«${file.name}» no parece una página HTML.`);
  const outline = HG.mapOf(html, file.name);
  const ref = doc(collection(db, 'trabajos'));
  const code = newCode();
  const batch = writeBatch(db);
  batch.set(ref, {
    title: String(meta.title || outline.titulo).slice(0, 160), course: String(meta.course ?? '').slice(0, 120), group: '', deadline: String(meta.deadline ?? '').slice(0, 40), prefs: { ...STUDY_DEFAULT, template: 'html' }, parts: 1, owner: uid(), code,
    statement: await fitStatement(`(La guía de estudio la trajo el estudiante como una página HTML: «${file.name}».)`), encoding: 'gzip', created: serverTimestamp(), updated: serverTimestamp(),
  });
  batch.set(doc(db, 'trabajos', ref.id, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() });
  await batch.commit();
  await keepIds([...(await myIds()), ref.id]);
  try {
    await V.commit(ref.id, null, { outline, hitos: HG.split(html) }, { tipo: 'subida', etiqueta: `Subiste tu guía «${file.name}»`.slice(0, 200) });
  } catch (e) {
    // Nothing half made stays in your list: the guide created for it is removed, and what failed is said as it is.
    await deleteTrabajo(ref.id).catch((x) => console.warn('limpiar', x));
    throw new Error(`No se pudo guardar «${file.name}»: ${e?.message || e}. No quedó nada a medias en tu lista.`);
  }
  return ref.id;
}
async function fitStatement(text) {
  let t = String(text);
  let packed = await pack(t);
  while (packed.toUint8Array().length > 580_000 && t.length > 1000) {
    t = `${t.slice(0, Math.floor(t.length * 0.8))}

[… Studium guardó solo esta parte: el material completo es demasiado largo para guardarlo; tu IA sí lo recibe entero al escribir la guía.]`;
    packed = await pack(t);
  }
  return packed;
}
// The PDFs, pictures and other files of the statement, kept on this device next to the trabajo: a guide written again
// (after a failure or «Intentarlo otra vez») gets them too, not only their names.
const keepFiles = (tid, files) => draftStore('readwrite', (st) => st.put({ kind: 'files', owner: uid(), files, saved: Date.now() }, `files:${tid}`)).catch(() => {});
export const filesOf = (tid) => draftStore('readonly', (st) => st.get(`files:${tid}`)).then((x) => x?.files ?? []).catch(() => []);
// A study guide with no evaluation named is «Guía de <materia>».
const titleOf = (d) => (isStudy(d) && !d.title ? `Guía de ${d.course}` : d.title);
async function createTrabajo() {
  const { texts, binaries, notes } = await readAll(draft.files);
  const s = isStudy(draft);
  const context = s && draft.graph ? await (graphOf?.context({ course: draft.course, route: draft.route, exams: draft.exams }) ?? '') : '';
  let statement = [draft.text, ...texts, context, linksText(draft.links)].filter(Boolean).join('\n\n');
  if (s && !statement && !binaries.length && !(draft.links ?? []).length && (draft.workspace ?? 'temp') === 'temp') statement = `(El estudiante no trajo material. Escribe la guía con lo que sabes de ${draft.course}, al nivel de un curso universitario${draft.prefs.scope ? ', con lo que él dijo que entra' : ''}.)`;
  if (!statement && !binaries.length && (draft.workspace ?? 'temp') !== 'temp') statement = '(Lo que trajo el estudiante está en la carpeta donde trabajas: revísala antes de escribir.)';
  if (!statement && !binaries.length) throw new Error(`No se pudo leer lo que trajiste${notes.length ? `: ${notes.join('; ')}` : ''}.`);
  const ref = doc(collection(db, 'trabajos'));
  const code = newCode();
  const batch = writeBatch(db);
  batch.set(ref, {
    title: titleOf(draft).slice(0, 160), course: draft.course.slice(0, 120), ...(Object.keys(claseOf(draft)).length ? { clase: claseOf(draft) } : {}), group: draft.group.slice(0, 80), deadline: draftDeadline(), prefs: { ...draft.prefs, alGrafo: draft.prefs.alGrafo ?? s, inFolder: !!(draft.workspace && draft.workspace !== 'temp'), links: (draft.links ?? []).slice(0, 10), sinMaterial: !draftHasMaterial(draft) },
    parts: s ? 1 : draft.parts, owner: uid(), code, ...repoOf(draft.prefs), statement: await fitStatement(statement + (binaries.length ? `\n\n(Archivos entregados a la IA tal como son: ${binaries.map((p) => `${p.role ?? ''} ${p.name}`.trim()).join(', ')})` : '')),
    encoding: 'gzip', created: serverTimestamp(), updated: serverTimestamp(),
  });
  batch.set(doc(db, 'trabajos', ref.id, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() });
  await batch.commit();
  await keepIds([...(await myIds()), ref.id]);
  keepFolder(ref.id, draft.workspace);
  if (binaries.length) await keepFiles(ref.id, binaries);
  return { id: ref.id, pdfs: binaries, notes };
}
// The questions answered again for a trabajo already created (its guide not written yet): the same trabajo, changed.
// What is brought now is added to the statement kept; nothing of the group (members, parts) changes.
async function updateTrabajo() {
  const tid = draft.tid;
  const snap = await getDoc(tRef(tid));
  if (!snap.exists()) throw new Error('Ese trabajo ya no existe: quizá se eliminó. Empieza uno nuevo.');
  const old = await unpack(snap.data().statement);
  let pdfs = await filesOf(tid);
  let statement = '';
  const { texts, binaries, notes } = await readAll(draft.files);
  const add = [draft.text, ...texts, linksText((draft.links ?? []).filter((l) => !(draft.prefs.links ?? []).some((x) => x.url === l.url)))].filter(Boolean).join('\n\n');
  if (binaries.length) { pdfs = [...pdfs, ...binaries]; await keepFiles(tid, pdfs); }
  if (add || binaries.length) statement = `${old}\n\n${add}${binaries.length ? `\n\n(Archivos agregados, entregados a la IA tal como son: ${binaries.map((x) => x.name).join(', ')})` : ''}`;
  await setDoc(tRef(tid), {
    title: titleOf(draft).slice(0, 160), course: draft.course.slice(0, 120), ...(Object.keys(claseOf(draft)).length ? { clase: claseOf(draft) } : {}), group: draft.group.slice(0, 80), deadline: draftDeadline(), prefs: { ...draft.prefs, alGrafo: draft.prefs.alGrafo ?? isStudy(draft), inFolder: !!(draft.workspace && draft.workspace !== 'temp'), links: (draft.links ?? []).slice(0, 10), sinMaterial: !draftHasMaterial(draft) },
    parts: isStudy(draft) ? 1 : draft.parts, ...repoOf(draft.prefs), ...(statement ? { statement: await fitStatement(statement) } : {}), updated: serverTimestamp(),
  }, { merge: true });
  keepFolder(tid, draft.workspace);
  return { id: tid, pdfs, notes };
}
// Back to the questions from a trabajo whose guide is not written (his words: going back in the draft even from
// «generar», for when the folder got disconnected). Every answer comes back as it was; it opens on «Tu IA» when the
// folder is the problem, else on the last question, and «Atrás» reaches all of them.
async function draftFromTrabajo(at = questionsOf(T).length - 1) {
  const [date = '', time = ''] = String(T.deadline ?? '').split('T');
  const kept = await filesOf(T.id);
  const prefs = { ...(study() ? STUDY_DEFAULT : PREF_DEFAULT), ...(T.prefs ?? {}) };
  delete prefs.inFolder;
  const links = Array.isArray(prefs.links) ? prefs.links : [];
  const kind = study() ? 'estudio' : undefined;
  const folder = folderOf(T.id);
  draft = {
    id: `e${T.id}`, tid: T.id, at, title: T.title ?? '', course: T.course ?? '', clase: { ...(T.clase ?? {}), termSet: true }, text: '', files: [], parts: T.parts ?? 3, group: T.group ?? '', date, time: time.slice(0, 5), pasting: false,
    workspace: folderState(folder) === 'ok' ? folder : 'temp', links, prefs, kept: { chars: T.statement?.length ?? 0, files: kept.map((f) => ({ name: f.name, size: f.data?.length ?? 0 })) },
    ...(kind ? { kind, graph: false } : {}),
  };
  T = null;
  location.hash = kind ? '#/estudiar/guia' : '#/trabajos';
}
// The links, said in the statement with what each one is; the AI knows which are the professor's.
const ROLE_SAY = { contexto: 'contexto', profe: 'del profesor (manda)', avance: 'nuestro avance' };
const linksText = (links = []) => (links.length ? `Enlaces que trajo el estudiante (ábrelos si puedes; si no, tenlos en cuenta por su dirección):\n${links.map((l) => `- [${ROLE_SAY[l.role] ?? 'contexto'}] ${l.url}`).join('\n')}` : '');
// The links for the bridge: Claude Code may open these addresses, and nothing else on the internet.
const guideLinks = () => (Array.isArray(T?.prefs?.links) ? T.prefs.links.map((l) => l.url).filter(linkOk).slice(0, 10) : []);
// What Claude Code read from the links (salida/fuentes.json), kept with the guide's source with when it was read (his
// decision: the guide keeps a copy of what was read and when). Only the owner keeps it; each page up to 30 000 chars.
async function keepRead(r) {
  const raw = r?.outputs?.['fuentes.json'];
  if (!raw || T.owner !== uid()) return;
  let list;
  try { list = parseJSON(raw); } catch { return; }
  if (!Array.isArray(list) || !list.length) return;
  const page = (x) => `## ${String(x?.url ?? '').slice(0, 500)}\nLeído: ${String(x?.leido ?? new Date().toISOString()).slice(0, 40)}${x?.error ? `\nNo se pudo abrir: ${String(x.error).slice(0, 300)}` : ''}\n\n${String(x?.contenido ?? '').slice(0, 30000)}`;
  const add = `# Lo que tu IA leyó de los enlaces\n\n${list.slice(0, 10).map(page).join('\n\n')}`;
  T.statement = `${T.statement ?? ''}\n\n${add}`;
  await setDoc(tRef(T.id), { statement: await fitStatement(T.statement), updated: serverTimestamp() }, { merge: true }).catch((e) => console.warn('fuentes', e));
}
// What the AI reads: a trabajo's statement, or the material of a study guide.
function sourceText() {
  if (study()) return `El material de estudio para «${T.title}»${T.course ? ` (${T.course})` : ''}:\n\n${T.statement}`;
  return `El enunciado del trabajo «${T.title}»${T.group ? ` (grupo: ${T.group})` : ''} y lo que lo acompaña:\n\n${T.statement}`;
}
const promptPrefs = () => (study() ? { ...(T.prefs ?? {}), exam: T.title, when: T.deadline ? deadlineText(T.deadline) : '' } : T.prefs);
function working(text, live = false) {
  root.innerHTML = `<div class="tj-wizard tj-working panel glass">${live ? '' : '<div class="tj-spinner" aria-hidden="true"></div>'}<h1>${esc(text)}</h1>${live ? liveHTML('Lo que hace tu IA, ahora') : ''}<p class="lede-small">Puedes dejar esta pestaña abierta y volver en un rato.</p></div>`;
  return live ? liveFeed(root) : null;
}

async function generateOutline(files = [], live = null) {
  const system = outlinePrompt({ parts: T.parts, course: courseLine(T.course, T.clase), deadline: deadlineText(T.deadline), prefs: promptPrefs() });
  const text = sourceText();
  let r;
  try { r = await askAI('solution', system, text, files, `Esquema de «${T.title}»`, live, '', 'outline'); T.lastError = null; failed.delete(T.id); } catch (e) { T.lastError = errInfo(e, 'Escribir la guía'); failed.set(T.id, T.lastError); throw e; }
  keepResume(T.id, r.resume);
  await keepRead(r);
  const outline = cleanOutline(parseJSON(r.text), T.parts);
  await setDoc(tRef(T.id), { outline: await pack(outline), ai: madeBy(r), updated: serverTimestamp() }, { merge: true });
  T.outline = outline; T.ai = madeBy(r);
  syncGraph();
  await logAI({ task: 'solution', step: 'esquema', model: r.model, provider: r.way, prompt: `${system}\n\n[el enunciado y lo que lo acompaña: ${T.statement.length} caracteres]` });
}
// The whole guide in one request, when the writer works in a folder (the bridge): the outline and every chapter come
// back as files. Otherwise (an AI with no folder), the outline and then one chapter per request, as before.
// An older bridge cannot hand back files: with it, the guide goes chapter by chapter (and the page asks to update it).
const wholeAtOnce = () => ai.choice('solution').provider === 'bridge:claude' && T.prefs?.writeAll !== 'outline' && !ai.bridgeOld();
async function generateWhole(files = [], live = null) {
  const system = wholePrompt({ parts: T.parts, course: courseLine(T.course, T.clase), deadline: deadlineText(T.deadline), prefs: promptPrefs() });
  const text = sourceText();
  let r;
  try { r = await askAI('solution', system, text, files, `Guía completa de «${T.title}»`, live, '', 'whole'); T.lastError = null; failed.delete(T.id); } catch (e) { T.lastError = errInfo(e, 'Escribir la guía'); failed.set(T.id, T.lastError); throw e; }
  keepResume(T.id, r.resume);
  await keepRead(r);
  const got = r.outputs ?? {};
  if (!got['esquema.json']) {
    const e = new Error(`Tu IA terminó sin escribir el esquema de la guía (salida/esquema.json).${Object.keys(got).length ? ` Escribió: ${Object.keys(got).join(', ')}.` : ''}`);
    T.lastError = errInfo(e, 'Escribir la guía'); failed.set(T.id, T.lastError); throw e;
  }
  // This trabajo, even if another one is opened while the AI writes (up to three run at once through the bridge).
  const t = T;
  const outline = cleanOutline(parseJSON(got['esquema.json']), t.parts);
  await setDoc(tRef(t.id), { outline: await pack(outline), ai: madeBy(r), updated: serverTimestamp() }, { merge: true });
  t.outline = outline; t.ai = madeBy(r);
  if (T?.id === t.id) { T.outline = outline; syncGraph(); }
  // A chapter that does not save is said, with why, after one more try (his rule: nothing dropped in silence; on
  // 2026-11-30 five chapters were lost to the console and the page said «Faltan 5 capítulos»).
  const lost = [];
  for (const h of outline.hitos) {
    const file = got[`${h.id}.json`];
    if (!file) continue; // written later with «Escribir el capítulo que falta»
    let data = null;
    try { data = cleanMilestone(parseJSON(file), h); } catch (e) { lost.push(`${h.id} (${e.message})`); continue; }
    const save = async () => setDoc(tRef(t.id, 'hitos', h.id), { data: await pack(data), encoding: 'gzip', by: uid(), ai: madeBy(r), updated: serverTimestamp() });
    try { await save(); } catch { try { await save(); } catch (e) { lost.push(`${h.id} (${e.code === 'permission-denied' ? 'la base de datos no lo aceptó' : e.message})`); continue; } }
    t.hitos[h.id] = { ...data, by: uid(), ai: madeBy(r) };
  }
  if (lost.length) {
    t.lastError = errInfo(new Error(`Tu IA escribió todo, pero no se pudieron guardar ${lost.length === 1 ? 'el capítulo' : 'los capítulos'} ${lost.join(', ')}. Lo que escribió sigue en el puente: «Más opciones» → «Recoger lo que escribió tu IA» los aplica sin volver a escribirlos.`), 'Guardar la guía');
    failed.set(t.id, t.lastError);
  }
  await logAI({ task: 'solution', step: 'guía completa', model: r.model, provider: r.way, prompt: `${system}

[el enunciado y lo que lo acompaña: ${T.statement.length} caracteres]` });
}
async function generateMilestone(hid, live = null) {
  const milestone = T.outline.hitos.find((h) => h.id === hid);
  const system = milestonePrompt({ milestone, outline: T.outline, prefs: promptPrefs() });
  const r = await askAI('solution', system, `Escribe el hito ${hid} completo.`, [], `Hito ${hid} de «${T.title}»`, live, '', `chapter:${hid}`);
  keepResume(T.id, r.resume);
  const data = cleanMilestone(parseJSON(r.text), milestone);
  await setDoc(tRef(T.id, 'hitos', hid), { data: await pack(data), encoding: 'gzip', by: uid(), ai: madeBy(r), updated: serverTimestamp() });
  T.hitos[hid] = { ...data, by: uid(), ai: madeBy(r) };
  await logAI({ task: 'solution', step: hid, model: r.model, provider: r.way, prompt: `${system.split('El esquema de la guía:')[0]}[el esquema de la guía]` });
}

/* ---------- joining: one tap, with the person's own name ---------- */
async function renderJoin(tid, code) {
  root.innerHTML = `<form class="tj-wizard panel glass" id="tj-join" data-tid="${esc(tid)}" data-code="${esc(code)}">
      <h1>Te invitaron a un trabajo en grupo</h1>
      <p class="lede-small">Al entrar, el grupo verá tu nombre, la parte que tomes y tu avance.</p>
      <div class="tj-wizard-nav"><a class="link" href="#/trabajos">Ahora no</a><span></span><button class="button primary" type="submit">Entrar al trabajo</button></div>
      <p class="fine" id="tj-join-status" role="status"></p>
    </form>`;
}
async function join(form) {
  const { tid, code } = form.dataset;
  await setDoc(tRef(tid, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() });
  await keepIds([...(await myIds()), tid]);
  T = null;
  location.hash = `#/trabajos/${tid}`;
}

/* ---------- the guide: an environment of its own, laid out like a study guide ---------- */
// It opens apart from Studium's page (no Studium bar, no decoration), as the study guides do: a dark top bar with the
// chapters and a progress line, a hero, numbered chapter bands, steps with the theory beside what to expect, the code
// with each line explained, and the questions folded. Its own light and dark theme, kept in this browser.
const THEME = 'studium-tjg-theme';
// Light or dark: the reader's choice, kept in this browser; else the system's. Every template has both.
function themeNow() {
  let t = '';
  try { t = localStorage.getItem(THEME) ?? ''; } catch { /* the system's */ }
  return t === 'light' || t === 'dark' ? t : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
// In the book, the steps are its sections (keyed by their old id in an older guide, so progress and commits keep).
let bookSteps = null;
const steps = () => (book && bookSteps ? bookSteps : (T.outline?.hitos ?? []).flatMap((h, i) => h.pasos.map((p, j) => ({ ...p, hito: h.id, num: `${i + 1}.${j + 1}` }))));
const partOf = (u) => Object.entries(T.taken).find(([, x]) => x === u)?.[0] ?? '';
const myPart = () => partOf(uid());
const nameOf = (u) => T.members.find((m) => m.uid === u)?.name ?? 'alguien';
const mark = (key) => T.avance[uid()]?.[key] ?? {};
const doneBy = (key) => T.members.filter((m) => T.avance[m.uid]?.[key]?.d);
const isDone = (key) => doneBy(key).length > 0;
const avatar = (letter, title = '') => `<i class="av" style="--pc:${letter ? colorOf(letter) : 'var(--muted)'}" ${title ? `title="${esc(title)}"` : ''}>${esc(letter || '·')}</i>`;
const short = (t, n = 22) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
const gRoot = () => $('#tjg-body');
const scroller = () => $('#view-trabajo');

function fonts() {
  if (document.getElementById('tjg-fonts')) return;
  const link = document.createElement('link');
  link.id = 'tjg-fonts'; link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&family=JetBrains+Mono:wght@400;600&family=Fraunces:opsz,wght@9..144,500..800&display=swap';
  document.head.append(link);
}
// The guide's look: three templates, chosen when the guide is made and changeable by each reader (kept on their device).
const PLANTILLAS = TPLS.BUILTIN;
export const TEMPLATES = {
  cuaderno: { name: 'Cuaderno', note: 'claro y cálido, con resaltador: como tus apuntes' },
  pizarra: { name: 'Pizarra', note: 'oscuro y sereno, para concentrarse de noche' },
  revista: { name: 'Revista', note: 'editorial, con aire y títulos grandes' },
};
const TPL = 'studium-tjg-template';
function templateOf() {
  try { const m = JSON.parse(localStorage.getItem(TPL) ?? '{}'); if (TEMPLATES[m[T.id]]) return m[T.id]; } catch { /* the trabajo's */ }
  return TEMPLATES[T.prefs?.template] ? T.prefs.template : 'cuaderno';
}
function keepTemplate(id) { try { const m = JSON.parse(localStorage.getItem(TPL) ?? '{}'); m[T.id] = id; localStorage.setItem(TPL, JSON.stringify(m)); } catch { /* this time only */ } }
// A small, real sample of a guide in a template, for choosing it.
// A guide's look as the book shows it (estudio.js, plantillas.js): the same reader and template, in miniature.
function bookSample(id) {
  return `<div class="lb-app tpl-sample" data-plantilla="${id}" data-theme="${document.documentElement.dataset.theme === 'light' || matchMedia('(prefers-color-scheme: light)').matches && document.documentElement.dataset.theme !== 'dark' ? 'light' : 'dark'}" aria-hidden="true">
    <div class="lb-book"><article class="lb-topic"><h2>Preparar los datos</h2>
      <p>La idea: <b>separar el test antes de todo</b>, para que nada se filtre.</p>
      <p>Un <b>pipeline</b> encadena cada paso, así el preprocesamiento aprende solo del entrenamiento.</p>
      <p><span class="lb-btn">Lo entendí</span></p></article></div></div>`;
}
function templateSample(id) {
  return `<div class="tjg-app tpl-sample" data-template="${id}" aria-hidden="true"><div class="wrap">
    <header class="hero"><div><h1>Proyecto final</h1><p>Guía de solución · Machine Learning</p></div></header>
    <section class="sec" style="--c:var(--blue);--cs:var(--blue-s)"><h2><span class="n">1</span>Preparar los datos</h2>
      <article class="step" style="--pc:var(--teal)"><h3><span class="num">1.1</span>Cargar el dataset</h3>
        <p class="key">La idea: <b>separar el test antes de todo</b>, para que nada se filtre.</p>
        <div class="prose"><p>Un <b>pipeline</b> encadena cada paso, así el preprocesamiento aprende solo del entrenamiento.</p></div>
        <div class="fig code"><div class="fh"><span>python</span></div><table><tr><td class="ln">1</td><td class="cd">df = pd.read_csv("casas.csv")</td><td class="ex">Lee el archivo en una tabla.</td></tr></table></div>
      </article></section></div></div>`;
}

function topbar() {
  const all = steps();
  const total = pct(all.filter((s) => isDone(s.id)).length, all.length);
  const s = study();
  const caps = T.outline ? (s ? [['inicio', '0 · Qué entra'], ...T.outline.hitos.map((h, i) => [h.id, `${i + 1} · ${short(h.titulo)}`]), ['entrega', '✓ · Repaso']]
    : [['inicio', '0 · El trabajo'], ['reunion', '◷ · Reunirse'], ...T.outline.hitos.map((h, i) => [h.id, `${i + 1} · ${short(h.titulo)}`]), ['entrega', '✓ · Entregar']]) : [];
  return `<nav class="top"><div class="in">
      <a class="back" href="${s ? '#/estudiar' : T.readonly ? '#/guias' : '#/trabajos'}" title="Volver a Studium">← Studium</a>
      <span class="brand">${esc(short((T.course || T.title).toUpperCase(), 26))} · ${s ? 'GUÍA DE ESTUDIO' : 'GUÍA DE SOLUCIÓN'}</span>
      ${caps.map(([id, label]) => `<a href="#cap-${esc(id)}" data-tj="jump" data-cap="${esc(id)}">${esc(label)}</a>`).join('')}
      <span class="sp"></span>
      ${T.outline?.escena || T.outline?.diagrama ? '<button type="button" data-tj="figure" title="Ver la gráfica general, sin perder tu lugar">Gráfica general</button>' : ''}
      ${T.readonly ? `<span class="ro-tag">Solo lectura</span>${T.owner !== uid() ? '<button type="button" data-tj="fork" title="Una copia tuya y privada, que puedes cambiar y pedirle a tu IA que adapte; la guía original no cambia">Hacer mi copia</button>' : ''}` : T.owner === uid() ? `<button type="button" data-tj="share-open" title="Quién ve esta guía">${VIS[visOf()].name}</button>` : `<span class="ro-tag" title="Quién ve esta guía">${VIS[visOf()].name}</span>`}
      ${!T.readonly && (T.owner === uid() || T.escritor === uid()) ? '<button type="button" data-tj="collect-open" title="Lo que tu IA escribió para esta guía y no llegó a ella (se cortó, se cerró la página o el puente): se aplica tal cual, sin volver a pedírselo">Recoger lo que hizo tu IA</button>' : ''}
      ${myPart() ? `<label class="mine"><input type="checkbox" data-tj="mine" ${onlyMine ? 'checked' : ''}> Solo mi parte</label>` : ''}
      <span class="pct" title="${s ? 'Conceptos que ya entiendes' : 'Pasos hechos por el grupo'}">${s ? pct(all.filter((x) => mark(x.id).u).length, all.length) : total}%</span>
      <select data-tj-template aria-label="Plantilla de la guía">${Object.entries(TEMPLATES).map(([k, v]) => `<option value="${k}" ${templateOf() === k ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
      <button type="button" data-tj="theme" title="Cambiar entre claro y oscuro">${themeNow() === 'dark' ? 'Claro' : 'Oscuro'}</button>
      ${T.outline ? `<details class="tj-export"><summary title="Descargar la guía">Exportar</summary><div class="tj-export-menu"><button type="button" data-tj="export-html">En HTML</button><button type="button" data-tj="export-pdf">En PDF</button>${s ? '' : '<button type="button" data-tj="cite">La cita del uso de IA (.md)</button>'}</div></details>` : ''}
    </div><div class="prog" style="width:${s ? pct(all.filter((x) => mark(x.id).u).length, all.length) : total}%"></div></nav>`;
}

// The calendar event of this guide's evaluation: the one linked to it, or an exam of its course on the same day.
function calendarEvent() {
  const list = prefs.get().deadlines;
  return list.find((d) => d.guide === T.id) ?? (T.deadline ? list.find((d) => d.kind === 'examen' && d.date === T.deadline.slice(0, 10) && (!d.course || !T.course || d.course.toLowerCase() === T.course.toLowerCase())) : null) ?? null;
}
function hero() {
  const all = steps();
  if (study()) {
    // The date in the person's calendar (Fechas y entregas, «Mi horario») wins over the one answered when the guide was made.
    const ev = calendarEvent();
    const day = ev ? `${ev.date}${ev.time ? `T${ev.time}` : ''}` : T.deadline;
    const days = day ? Math.ceil((new Date(`${day.slice(0, 10)}T12:00`) - new Date()) / 864e5) : null;
    const left = days === null ? '' : days > 1 ? ` · faltan ${days} días` : days === 1 ? ' · es mañana' : days === 0 ? ' · es hoy' : '';
    return `<header class="hero">
      <div><h1 class="no-i18n">${esc(T.title)}</h1>
      ${T.readonly ? `<p class="ro-note">Guía compartida por <b class="no-i18n">${esc(T.ownerName || 'alguien de Studium')}</b>. La lees tal como la escribió; no se puede cambiar desde aquí.</p>` : ''}
      <p>Guía de estudio${T.course ? ` · <span class="no-i18n">${esc(T.course)}</span>` : ''}${day ? ` · ${esc(deadlineText(day))}${left}` : ''} · pasa el cursor sobre lo subrayado con puntos para ver su definición</p>
      ${T.readonly ? '' : ev ? `<p class="small mut">En tu calendario. <a href="#/horario">Cámbiala ahí</a> y la guía la sigue.</p>` : day ? '<p><button type="button" class="ask" data-tj="cal-add">Agregar a mi calendario</button></p>' : '<p class="small mut">Sin fecha: agrégala en <a href="#/horario">tu calendario</a> como examen de esta materia.</p>'}</div>
    </header>`;
  }
  if (T.readonly) {
    return `<header class="hero"><div><h1 class="no-i18n">${esc(T.title)}</h1>
      <p class="ro-note">Guía de solución compartida por <b class="no-i18n">${esc(T.ownerName || 'alguien de Studium')}</b>. La lees tal como la escribió su grupo; no se puede cambiar desde aquí.</p>
      <p>Guía de solución${T.course ? ` · ${esc(T.course)}` : ''}</p></div></header>`;
  }
  return `<header class="hero">
      <div><h1 class="no-i18n">${esc(T.title)}</h1>
      <p>Guía de solución${T.course ? ` · ${esc(T.course)}` : ''}${T.group ? ` · ${esc(T.group)}` : ''}${T.deadline ? ` · entrega: ${esc(deadlineText(T.deadline))}` : ''} · pasa el cursor sobre lo subrayado con puntos para ver su definición</p></div>
      <div class="team">${T.members.map((m) => {
        const L = partOf(m.uid);
        const own = all.filter((s) => s.parte === L);
        const p = pct(own.filter((s) => T.avance[m.uid]?.[s.id]?.d).length, own.length);
        return `<span>${avatar(L)}${esc(m.name)}${L ? ` <small>${p}%</small>` : ''}</span>`;
      }).join('')}<button type="button" class="ghost" data-tj="invite">+ Invitar</button></div>
    </header>`;
}

// One piece of the material (a «fuente»): two checks, the same wherever it shows, kept with the person's progress.
function sourceChecks(f) {
  const m = mark(`src:${f.id}`);
  return `<span class="src-checks"><label class="tick ${m.d ? 'on' : ''}"><input type="checkbox" data-tj="d" data-key="src:${esc(f.id)}" ${m.d ? 'checked' : ''}> Lo cubrí</label><label class="tick ${m.u ? 'on' : ''}"><input type="checkbox" data-tj="u" data-key="src:${esc(f.id)}" ${m.u ? 'checked' : ''}> Lo entendí</label></span>`;
}
function sourcesHTML(ids = null) {
  const all = T.outline?.fuentes ?? [];
  const list = ids ? all.filter((f) => ids.includes(f.id)) : all;
  if (!list.length || T.readonly) return '';
  const done = all.filter((f) => mark(`src:${f.id}`).u).length;
  return `<div class="sources${ids ? ' at-end' : ''}"><h4>${ids ? 'El material de este capítulo' : `El material de esta guía <small>${done} de ${all.length} entendidos</small>`}</h4>
    <ul>${list.map((f) => `<li><span class="src-t"><b class="no-i18n">${esc(f.titulo)}</b>${f.tipo || f.archivo ? ` <small class="mut no-i18n">${esc([f.tipo, f.archivo].filter(Boolean).join(' · '))}</small>` : ''}</span>${sourceChecks(f)}</li>`).join('')}</ul></div>`;
}
function stepChecks(key, label, doneWord = study() ? 'Lo practiqué' : 'Lo hice') {
  const m = mark(key);
  const others = doneBy(key).filter((x) => x.uid !== uid()).map((x) => x.name);
  const a = asking.get(key);
  return `<div class="checks">
      <label class="tick ${m.d ? 'on' : ''}"><input type="checkbox" data-tj="d" data-key="${esc(key)}" ${m.d ? 'checked' : ''}> ${doneWord}</label>
      <label class="tick ${m.u ? 'on' : ''}"><input type="checkbox" data-tj="u" data-key="${esc(key)}" ${m.u ? 'checked' : ''}> Lo entiendo</label>
      <button type="button" class="ask" data-tj="ask" data-key="${esc(key)}" data-label="${esc(label)}">No lo entiendo</button>
      ${others.length ? `<span class="who-did" title="Ya lo hizo: ${esc(others.join(', '))}">${doneBy(key).filter((x) => x.uid !== uid()).map((x) => avatar(partOf(x.uid), x.name)).join('')}<span class="mut small">${others.length === 1 ? esc(others[0]) : `${others.length} del grupo`}</span></span>` : ''}${m.c ? `<span class="mut mono">commit ${esc(m.c.slice(0, 7))}</span>` : ''}
    </div>${a ? `<div class="answer">${a.busy ? '<span class="mut">Tu IA te lo está explicando…</span>' : a.error ? `<span class="bad">${esc(a.error)}</span>` : `${md(a.text)}<p class="mut small">Explicado por ${esc(a.model)}.</p>`}</div>` : ''}`;
}

function aiBlock(task) {
  if (!ai.ready()) return `<p>Todavía no conectaste una IA en Studium. <button type="button" class="ask" data-tj="connect" data-vendor="${task === 'tutor' ? 'gemini' : 'anthropic'}" data-bridge="${task === 'tutor' ? '' : '1'}">Conectar ${task === 'tutor' ? 'Gemini, gratis' : 'tu Claude'}</button></p>`;
  const claude = task === 'solution' && ai.choice(task).provider === 'bridge:claude';
  return `<div class="pick">${ai.pickerHTML(task)}</div>${task === 'solution' && ai.choice(task).provider.startsWith('bridge:') ? watchBox() : ''}${claude && T && sessionOf(T.id) ? contBox() : ''}`;
}
// «Seguir la misma sesión»: a choice of the person, per guide, in sight wherever the guide's AI is asked to work.
const CONT = 'studium-tj-continue';
const contOn = (tid) => { try { return JSON.parse(localStorage.getItem(CONT) ?? '{}')[tid] !== false; } catch { return true; } };
function setCont(tid, on) { try { const m = JSON.parse(localStorage.getItem(CONT) ?? '{}'); m[tid] = !!on; localStorage.setItem(CONT, JSON.stringify(m)); } catch { /* this time only */ } }
const contBox = () => `<label class="tj-pick ${contOn(T.id) ? 'on' : ''}"><input type="checkbox" data-tj-cont ${contOn(T.id) ? 'checked' : ''}> <span><b>Seguir la sesión de Claude Code que escribió esta guía</b><br><small>Recuerda todo lo que leyó e hizo. Si la apagas, empieza una sesión nueva. Solo puede seguirla en la misma carpeta donde trabajó.</small></span></label>`;
// «Cómo lo hace»: who does it and, through the bridge, where and how — the same choices for every request on a guide.
// A choice made inside an open card (adjusting, the tray) redraws only the choices, so the card stays open.
// Lending a folder: where the bridge was opened (no dialog), or another one through the computer's dialog. Lent for 8
// hours (the questions may take a while) and released once the guide is written.
async function lendFolder(el, here) {
  say('#tj-folder-status, #tj-src-status', here ? 'Prestando la carpeta…' : 'Elige la carpeta en la ventana de tu computadora…');
  const close = here ? () => {} : pickingNotice();
  try {
    const f = await ai.pickBridgeFolder('read', { hours: 8, here }).finally(close);
    if (draft) { keepAnswer(); draft.workspace = f.id; keepWanted(draft.id, f.id); renderDraft(); } else if (T) { keepFolder(T.id, f.id); afterRunChoice(el); }
    ctx.toast(`Tu IA trabajará en ${f.name} (${MODE_TEXT[f.mode]}).`);
  } catch (e) {
    if (draft) renderDraft(); else if (T) afterRunChoice(el);
    say('#tj-folder-status, #tj-src-status', e.message);
  }
}
// The bridge as it is now, checked live (his words: «siempre primero se debe comprobar la conexión, y luego ya pedir
// seleccionar el modelo»). Studium kept the bridge's last status and offered its models with the bridge closed, and
// offered to reconnect only when it was never paired. States: checking, unpaired (no code at this address), closed
// (paired, not answering), origin (open, but for another address), old (an older version is open), code (it answers
// with another pairing code), noclaude (Claude Code missing or not signed in), ok.
let bridgeLive = { state: 'checking', at: 0 };
let bridgeTimer = null;
// One check for the whole page (ai.js): the pickers everywhere read the same state.
const checkBridgeLive = () => ai.checkBridge();
// Checks now and, while a card shows the bridge and it is not ready, every 4 seconds: when it starts answering, the
// card redraws by itself with its models.
async function watchBridge(force = false) {
  clearTimeout(bridgeTimer);
  if (!document.querySelector('[data-bridge-state]')) return;
  if (!force && bridgeLive.state !== 'checking' && Date.now() - bridgeLive.at < 3000) { bridgeTimer = setTimeout(watchBridge, 4000); return; }
  const was = bridgeLive.state;
  bridgeLive = { ...(await checkBridgeLive()), at: Date.now() };
  if (bridgeLive.state !== was) {
    for (const box of document.querySelectorAll('#tjg-body [data-howrun]')) box.innerHTML = howRunHTML();
    for (const el of document.querySelectorAll('[data-bridge-state]')) if (!el.closest('[data-howrun]')) el.innerHTML = bridgeStateHTML();
    // In the wizard: a bridge that only confirms it is fine loses its notice in place (no redraw under the person's
    // hand); any other change redraws the step, since what can be chosen changed.
    if (draft && ['ai', 'files'].includes(questionsOf(draft)[draft.at]?.input)) {
      if (was === 'checking' && bridgeLive.state === 'ok') { for (const el of root.querySelectorAll('.tj-wizard [data-bridge-state]')) el.remove(); } else { keepAnswer(); renderDraft(); }
    }
    if (was !== 'checking' && bridgeLive.state === 'ok') ctx.toast(`El puente responde (versión ${bridgeLive.version}).`);
    if (bridgeLive.state === 'ok' && document.querySelector('[data-collect-list]')) loadCollect();
  }
  if (bridgeLive.state !== 'ok' && document.querySelector('[data-bridge-state]')) bridgeTimer = setTimeout(watchBridge, 4000);
}
const kickBridge = () => setTimeout(() => watchBridge(false), 0);
function bridgeStateHTML() {
  const st = bridgeLive.state;
  const cmd = `<code class="no-i18n">${esc(ai.bridgeCommand())}</code> <button type="button" class="link" data-tj="copy-cmd">copiar</button>`;
  const check = '<button type="button" class="ask" data-tj="bridge-recheck">Comprobar ahora</button>';
  const pair = `<button type="button" class="ask" data-tj="pair-guide">Enlazar con el código del puente</button><div class="tj-bridge ai-bridge" data-pair-box hidden></div>`;
  const auto = '<small class="mut">Studium lo vuelve a comprobar solo cada pocos segundos.</small>';
  const box = (cls, head, body) => `<div class="tj-howbridge tj-bstate ${cls}" role="status"><p><b>${head}</b> ${infoButton('puente', '¿Qué hace exactamente el puente?')}</p>${body}</div>`;
  if (st === 'checking') return box('wait', 'Comprobando el puente…', '');
  if (st === 'ok') return box('ok', `✓ El puente responde · versión ${esc(bridgeLive.version ?? '')} · Claude Code listo`, '');
  if (st === 'unpaired') return box('bad', `El puente no está enlazado en esta dirección (${esc(location.host)})`, `<p class="fine">Cada dirección se enlaza una vez: abre el puente en tu computadora y pega aquí el código que muestra.</p><ol class="fine"><li>En la carpeta donde guardaste el puente (<a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">descárgalo</a> si no lo tienes): ${cmd}</li><li>Copia el código que empieza con <code>41730.</code></li></ol><p>${pair}</p>`);
  if (st === 'closed') return box('bad', 'El puente no responde: está cerrado en esta computadora', `<p class="fine">Ábrelo otra vez en una terminal, en la carpeta donde lo guardaste: ${cmd}</p><p>${check} ${auto}</p>`);
  if (st === 'origin') return box('bad', `El puente está abierto, pero para otra dirección (no ${esc(location.host)})`, `<p class="fine">Ciérralo (Ctrl+C en su terminal) y ábrelo con este comando, que incluye esta dirección: ${cmd}</p><p>${check} ${auto}</p>`);
  if (st === 'old') return box('bad', `Está abierta una versión anterior del puente (${esc(bridgeLive.version ?? '?')}); esta página necesita la ${esc(ai.BRIDGE_VERSION)}`, `<ol class="fine"><li><a href="${esc(ai.BRIDGE_URL)}" download="studium-bridge.mjs">Descarga el puente nuevo</a> y reemplaza el anterior.</li><li>Ciérralo (Ctrl+C en su terminal) y ábrelo otra vez: ${cmd}</li></ol><p>${check} ${auto}</p>`);
  if (st === 'code') return box('bad', 'El puente responde, pero con otro código de enlace', `<p class="fine">Copia el código que muestra su terminal ahora y pégalo aquí.</p><p>${pair}</p>`);
  return box('bad', 'El puente responde, pero Claude Code no está listo en esta computadora', `<p class="fine">${esc(bridgeLive.detail || 'No lo encontró o no tiene una sesión iniciada.')}</p>${claudeInstallHTML()}<p>${check} ${auto}</p>`);
}
function afterRunChoice(el) {
  if (el?.closest?.('.tj-adjpop, .tj-tray')) { for (const box of document.querySelectorAll('#tjg-body [data-howrun]')) box.innerHTML = howRunHTML(); } else repaint();
}
function howRunHTML() {
  const ways = ai.connected();
  const provider = ai.choice('solution').provider;
  const wantsBridge = String(provider).startsWith('bridge:');
  const ready = bridgeLive.state === 'ok';
  const claude = provider === 'bridge:claude' && ready;
  if (Date.now() - bridgeLive.at > 3000) kickBridge();
  const others = ways.filter((w) => !w.startsWith('bridge:'));
  const otherBtns = others.map((w) => `<button type="button" class="ask" data-tj="use-way" data-way="${esc(w)}">Usar ${esc(ai.WAYS[w]?.name ?? w)}</button>`).join(' ');
  let pick;
  if (wantsBridge && !ready) pick = `<p class="fine">Elegiste <b>${esc(ai.WAYS[provider]?.name ?? provider)}</b>, por el puente: sus modelos aparecen cuando el puente responda (arriba).${others.length ? ' O usa otra IA ahora:' : ''}</p>${otherBtns ? `<p>${otherBtns}</p>` : ''}`;
  else if (ai.ready() && ways.length) pick = `<div class="pick">${ai.pickerHTML('solution', { open: true })}</div>`;
  else pick = '<p>Todavía no conectaste una IA en esta dirección. <button type="button" class="ask" data-tj="connect" data-vendor="gemini">Conectar Gemini, gratis</button></p>';
  const useClaude = !wantsBridge || provider !== 'bridge:claude';
  const legend = claude ? '' : ready && useClaude ? ' <button type="button" class="ask" data-tj="use-way" data-way="bridge:claude">Usar Claude Code</button>' : ' <small>(cuando el puente responda: arriba dice qué falta)</small>';
  const opts = `<fieldset class="tj-bridgeopts ${claude ? '' : 'off'}"><legend>Con Claude Code por el puente ${infoButton('puente')}${legend}</legend><div ${claude ? '' : 'inert class="tj-inert"'}>
      ${claude ? accountPick() : ''}
      ${watchBox()}
      ${T && sessionOf(T.id) ? contBox() : '<p class="fine">Esta guía no tiene una sesión de Claude Code guardada en este dispositivo: el próximo pedido empieza una nueva.</p>'}
      <h5>Dónde trabaja ${infoButton('carpeta')}</h5>${claude ? placeHTML(folderOf(T.id) || 'temp') : '<p class="fine">En la carpeta que elijas, con Claude Code.</p>'}</div></fieldset>`;
  return `<details class="tj-howrun" open><summary>Cómo lo hace</summary><div data-bridge-state>${bridgeStateHTML()}</div>${pick}${opts}</details>`;
}

// Section 0 of a study guide: what enters, how the evaluation is, what to watch out for, the material as it came.
function studyIntro() {
  const o = T.outline;
  const missing = o.hitos.filter((h) => !T.hitos[h.id]).length;
  const r = o.reglas ?? {};
  const how = [...(r.calificacion ?? []), r.modalidad, ...(r.fechas ?? [])].filter(Boolean);
  const reqs = (o.requisitos ?? []).filter((x) => x.texto);
  return `<section class="sec" id="cap-inicio" style="--c:var(--blue);--cs:var(--blue-s)">
      <h2><span class="n">0</span>Qué entra ${adjButton('esquema')}</h2>
      <div class="row"><div class="prose no-i18n">${md(o.de_que_trata || o.resumen)}
          ${o.escena ? sceneHTML('e-general', o.escena) : o.diagrama ? `<figure class="diagram"><pre class="mermaid">${esc(o.diagrama)}</pre></figure>` : ''}</div>
        <div>${o.avisos.length ? `<div class="trap"><b>Ojo con</b><ul class="tight">${o.avisos.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}
          ${how.length ? `<div class="def"><h4>Cómo es la evaluación</h4><ul class="tight no-i18n">${how.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}
          ${o.razonamiento ? `<details class="q reading"><summary class="qh">Cómo leyó tu IA el material</summary><div class="ans no-i18n">${md(o.razonamiento)}</div></details>` : ''}</div></div>
      ${sourcesHTML()}
      ${reqs.length ? `<h3>Lo que tienes que saber hacer</h3><p>Al terminar la guía, cada una de estas cosas te sale sola. Márcalas cuando las domines.</p>
        <ul class="tight no-i18n">${reqs.map((x) => `<li>${inline(x.texto)}${x.peso ? ` <span class="wt">${esc(x.peso)}</span>` : ''}${x.material ? ` <span class="mut small">· ${esc(x.material)}</span>` : ''}</li>`).join('')}</ul>` : ''}
      ${T.readonly ? '' : `<div class="card source"><h3>Tu material, tal cual</h3>
        <p class="mut">Lo que leyó tu IA para escribir la guía: tus archivos${/# Studium: contexto/.test(T.statement ?? '') ? ' y lo que la comunidad sabe de la materia' : ''}.</p>
        <details class="q"><summary class="qh">Ver el material</summary><pre class="src">${esc(T.statement)}</pre></details></div>`}
      ${missing && failed.get(T.id) ? errorBox(failed.get(T.id)) : ''}${missing ? `<div class="card soft"><p>${missing === o.hitos.length ? 'Los temas todavía no están escritos.' : missing === 1 ? 'Falta un tema por escribir.' : `Faltan ${missing} temas por escribir.`} Quedó lo que tu IA alcanzó a escribir.</p><p class="tj-collect-first">¿Tu IA ya lo escribió todo y no llegó? <button type="button" class="act" data-tj="collect-open">Recoger lo que escribió tu IA</button> lo aplica sin volver a escribirlo ni gastar tu cuota.</p>${aiBlock('solution')}<p><button type="button" class="act" data-tj="gen-all">Escribir ${missing === 1 ? 'el tema que falta' : `los ${missing} temas`}</button> <span class="mut" id="tj-gen-status" role="status"></span></p></div>` : ''}
      ${(o.preguntas ?? []).length && !T.prefs?.answers ? `<div class="card soft questions"><h4>Antes de seguir, tu IA quiere confirmar contigo</h4>
        ${o.preguntas.map((q, i) => `<label class="qa"><b>${esc(q.pregunta)}</b>${q.por_que ? `<span class="mut small">${esc(q.por_que)}</span>` : ''}<textarea data-tj-answer="${i}" rows="2" placeholder="Tu respuesta"></textarea></label>`).join('')}
        <p><button type="button" class="act" data-tj="answer">Responder y rehacer el esquema</button> <button type="button" class="ask" data-tj="answer-skip">Seguir sin responder</button> <span class="mut" id="tj-answer-status" role="status"></span></p></div>` : ''}
    </section>`;
}
function intro() {
  if (study()) return studyIntro();
  const o = T.outline;
  const letters = LETTERS.slice(0, T.parts).split('');
  const all = steps();
  const missing = o.hitos.filter((h) => !T.hitos[h.id]).length;
  // A guide made before «razonamiento» existed mixed what to know with how the AI read the material: all of it folds.
  const older = o.razonamiento === undefined;
  const notices = older ? [] : o.avisos;
  const reading = older ? o.avisos.map((x) => `- ${x}`).join('\n') : o.razonamiento;
  return `<section class="sec" id="cap-inicio" style="--c:var(--blue);--cs:var(--blue-s)">
      <h2><span class="n">0</span>De qué se trata ${adjButton('esquema')}</h2>
      <div class="row"><div class="prose no-i18n">${md(o.de_que_trata || o.resumen)}
          ${o.escena ? sceneHTML('e-general', o.escena) : o.diagrama ? `<figure class="diagram"><pre class="mermaid">${esc(o.diagrama)}</pre></figure>` : ''}</div>
        <div>${notices.length ? `<div class="trap"><b>Antes de empezar</b><ul class="tight">${notices.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}
          ${reading ? `<details class="q reading"><summary class="qh">Cómo entendió tu IA el material</summary><div class="ans no-i18n">${md(reading)}</div></details>` : ''}</div></div>
      ${sourcesHTML()}
      ${statementBlock()}
      ${rulesBlock()}
      <h3>Cómo se reparten</h3>
      <p>Cada uno toma una parte y avanza en paralelo. Aun así, <b>todos entienden toda la guía</b>: la defensa es de todos.</p>
      <div class="parts">${letters.map((L) => {
        const holder = T.taken[L];
        const mine = all.filter((s) => s.parte === L);
        const what = (o.partes ?? []).find((x) => x.letra === L)?.resumen ?? '';
        return `<div class="part" style="--pc:${colorOf(L)}">${avatar(L)}<div class="part-body"><b>Persona ${L}</b>${what ? `<p class="part-what no-i18n">${inline(what)}</p>` : ''}
            <details ${holder === uid() ? 'open' : ''}><summary class="mut">${mine.length} ${mine.length === 1 ? 'paso' : 'pasos'}</summary><ol class="part-steps">${mine.map((s) => `<li><a href="#paso-${esc(s.id)}" data-tj="jump"><span class="num">${esc(s.num)}</span> ${esc(s.titulo)}</a>${isDone(s.id) ? ' ✓' : ''}</li>`).join('')}</ol></details></div>
          ${holder ? `<span class="who">${esc(nameOf(holder))}${holder === uid() ? ' <button type="button" class="ask" data-tj="leave">soltar</button>' : ''}</span>` : myPart() ? '<span class="mut">libre</span>' : `<button type="button" class="act" data-tj="take" data-part="${L}">Es la mía</button>`}</div>`;
      }).join('')}</div>
      ${missing && failed.get(T.id) ? errorBox(failed.get(T.id)) : ''}${missing ? `<div class="card soft"><p>${missing === o.hitos.length ? 'Los capítulos todavía no están escritos.' : missing === 1 ? 'Falta un capítulo por escribir.' : `Faltan ${missing} capítulos por escribir.`} Quedó lo que tu IA alcanzó a escribir.</p><p class="tj-collect-first">¿Tu IA ya lo escribió todo y no llegó? <button type="button" class="act" data-tj="collect-open">Recoger lo que escribió tu IA</button> lo aplica sin volver a escribirlo ni gastar tu cuota.</p>${aiBlock('solution')}<p><button type="button" class="act" data-tj="gen-all">Escribir ${missing === 1 ? 'el capítulo que falta' : `los ${missing} capítulos`}</button> <span class="mut" id="tj-gen-status" role="status"></span></p></div>` : ''}
      ${(o.preguntas ?? []).length && !T.prefs?.answers ? `<div class="card soft questions"><h4>Antes de seguir, tu IA quiere confirmar contigo</h4>
        ${o.preguntas.map((q, i) => `<label class="qa"><b>${esc(q.pregunta)}</b>${q.por_que ? `<span class="mut small">${esc(q.por_que)}</span>` : ''}<textarea data-tj-answer="${i}" rows="2" placeholder="Tu respuesta"></textarea></label>`).join('')}
        ${T.owner === uid() ? '<p><button type="button" class="act" data-tj="answer">Responder y rehacer el esquema</button> <button type="button" class="ask" data-tj="answer-skip">Seguir sin responder</button> <span class="mut" id="tj-answer-status" role="status"></span></p>' : '<p class="mut small">Quien creó el trabajo responde estas preguntas.</p>'}</div>` : ''}
    </section>`;
}
// The source itself, whole and as it came: what an AI summarizes can lose things (his words).
function statementBlock() {
  const o = T.outline ?? { resumen: '', enunciado_textual: '' };
  const words = String(T.statement ?? '').split(/\s+/).filter(Boolean).length;
  return `<div class="card source"><h3>El enunciado, tal cual</h3>
      <p class="mut">La fuente original y completa${T.outline ? '. Lo de arriba es la lectura de tu IA; esto es lo que dice el profesor' : ', tal como la trajiste'}.</p>
      <details class="q"><summary class="qh">Leer el enunciado completo${words ? ` · ${words.toLocaleString('es')} ${words === 1 ? 'palabra' : 'palabras'}` : ''}</summary><pre class="src">${esc(T.statement)}</pre>
        ${o.enunciado_textual ? `<h4>Lo que dicen los archivos (transcrito por tu IA)</h4><pre class="src">${esc(o.enunciado_textual)}</pre>` : ''}</details>
      ${stepChecks('enunciado', `el enunciado de «${T.title}»: ${o.resumen}`, 'Lo leí completo')}</div>`;
}
// The technical part of the work, once: what is handed in, how it is graded, how, the defense, the dates.
function rulesBlock() {
  const r = T.outline.reglas;
  const has = r && (r.entregables.length || r.calificacion.length || r.modalidad || r.defensa || r.fechas.length);
  const reqs = T.outline.requisitos.filter((x) => x.texto);
  if (!has) {
    return reqs.length ? `<details class="q"><summary class="qh">Lo que pide el enunciado, punto por punto</summary><div class="ans"><ul class="tight">${reqs.map((x) => `<li>${inline(x.texto)}${x.peso ? ` <span class="wt">${esc(x.peso)}</span>` : ''}</li>`).join('')}</ul></div></details>` : '';
  }
  const li = (xs) => `<ul class="tight">${xs.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`;
  return `<h3>Las reglas del trabajo</h3><div class="rules no-i18n">
      ${r.entregables.length ? `<div class="rule"><h4>Se entrega</h4>${li(r.entregables)}</div>` : ''}
      ${r.calificacion.length ? `<div class="rule"><h4>Se califica</h4>${li(r.calificacion)}</div>` : ''}
      ${r.modalidad ? `<div class="rule"><h4>Modalidad</h4><p>${inline(r.modalidad)}</p></div>` : ''}
      ${r.defensa ? `<div class="rule"><h4>Defensa</h4><p>${inline(r.defensa)}</p></div>` : ''}
      ${r.fechas.length ? `<div class="rule"><h4>Fechas</h4>${li(r.fechas)}</div>` : ''}
    </div>
    ${reqs.length ? `<details class="q"><summary class="qh">Lo que pide el enunciado, punto por punto</summary><div class="ans"><ul class="tight">${reqs.map((x) => `<li>${inline(x.texto)}${x.peso ? ` <span class="wt">${esc(x.peso)}</span>` : ''}</li>`).join('')}</ul></div></details>` : ''}`;
}

let MEET = { at: '', others: new Set(), html: '' };
// The escenas drawn now, by key, for their steps.
const scenes = new Map();
const sceneAt = new Map(); // the step each escena shows, kept across repaints
// Checked again as drawn: a guide saved before this check, or one damaged, never breaks the page.
const sceneHTML = (key, raw) => { const e = cleanEscena(raw); if (!e) return ''; scenes.set(key, e); return escenaHTML(key, e); };
// A language as a person reads it: «text» said nothing (his words: «solo dice TEXT»); the file's extension tells more.
const LANGS = { python: 'Python', py: 'Python', yaml: 'YAML · configuración', yml: 'YAML · configuración', bash: 'Bash · terminal', sh: 'Bash · terminal', shell: 'Terminal', powershell: 'PowerShell', ps1: 'PowerShell', json: 'JSON · datos', js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', java: 'Java', c: 'C', cpp: 'C++', 'c++': 'C++', sql: 'SQL', r: 'R', html: 'HTML', css: 'CSS', cisco: 'Cisco IOS', ios: 'Cisco IOS', dockerfile: 'Dockerfile', ini: 'Configuración', conf: 'Configuración', cfg: 'Configuración', toml: 'TOML · configuración', md: 'Markdown', csv: 'CSV · datos', latex: 'LaTeX', tex: 'LaTeX', matlab: 'MATLAB', m: 'MATLAB' };
function langName(lang, file = '') {
  const l = String(lang ?? '').toLowerCase().trim();
  if (LANGS[l]) return LANGS[l];
  const ext = (String(file).match(/\.([a-z0-9+]+)$/i)?.[1] ?? '').toLowerCase();
  if (LANGS[ext]) return LANGS[ext];
  if (/^(text|plain|plaintext|txt|)$/.test(l)) return /^(terminal|consola)$/i.test(file) ? 'Terminal' : 'Archivo de texto';
  return l;
}
// «Recorrido»: a process that moves (a packet crossing the network, a configuration applied command by command), drawn
// once and animated frame by frame: the nodes of each frame light up, a dot travels between them, the sentence and the
// command of that frame show below. ◀ ▶ and ▶ Reproducir.
function walkHTML(key, w) {
  if (!w) return '';
  return `<figure class="walk" data-walk="${esc(key)}"><pre class="mermaid">${esc(w.diagrama)}</pre>
      <div class="walk-bar"><button type="button" class="ask" data-tj="walk" data-go="-1" aria-label="Anterior">◀</button><button type="button" class="act" data-tj="walk" data-go="play">▶ Reproducir</button><button type="button" class="ask" data-tj="walk" data-go="1" aria-label="Siguiente">▶</button><span class="walk-n mut small" data-walk-n>1 de ${w.pasos.length}</span></div>
      <ol class="walk-steps no-i18n">${w.pasos.map((x, i) => `<li data-i="${i}" data-nodes="${esc(x.nodos.join(' '))}" ${i ? '' : 'class="on"'}><span>${inline(x.texto)}</span>${x.comando ? `<code>${esc(x.comando)}</code>` : ''}</li>`).join('')}</ol></figure>`;
}
const walks = new Map(); // figure key -> { i, timer }
function walkShow(fig, i) {
  const items = [...fig.querySelectorAll('.walk-steps li')];
  if (!items.length) return;
  const n = ((i % items.length) + items.length) % items.length;
  const st = walks.get(fig.dataset.walk) ?? {};
  st.i = n; walks.set(fig.dataset.walk, st);
  items.forEach((li, k) => li.classList.toggle('on', k === n));
  const label = fig.querySelector('[data-walk-n]');
  if (label) label.textContent = `${n + 1} de ${items.length}`;
  const ids = items[n].dataset.nodes.split(' ').filter(Boolean);
  const svg = fig.querySelector('svg');
  if (!svg) return;
  const nodeOf = (id) => svg.querySelector(`g.node[id*="flowchart-${CSS.escape(id)}-"], g.node[data-id="${CSS.escape(id)}"]`);
  svg.querySelectorAll('g.node.lit, .walk-edge').forEach((x) => { x.classList.remove('lit', 'walk-edge'); });
  svg.querySelectorAll('.walk-dot').forEach((x) => x.remove());
  ids.forEach((id) => nodeOf(id)?.classList.add('lit'));
  // The edges between consecutive nodes of the frame, and a dot that travels along them.
  for (let k = 0; k + 1 < ids.length; k += 1) {
    const edge = svg.querySelector(`path[id*="L_${CSS.escape(ids[k])}_${CSS.escape(ids[k + 1])}_"], path[id^="L-${CSS.escape(ids[k])}-${CSS.escape(ids[k + 1])}"], path[data-id^="L_${CSS.escape(ids[k])}_${CSS.escape(ids[k + 1])}_"]`)
      ?? svg.querySelector(`path[id*="L_${CSS.escape(ids[k + 1])}_${CSS.escape(ids[k])}_"], path[data-id^="L_${CSS.escape(ids[k + 1])}_${CSS.escape(ids[k])}_"]`);
    if (!edge) continue;
    edge.classList.add('walk-edge');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof edge.getTotalLength !== 'function') continue;
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', '6'); dot.setAttribute('class', 'walk-dot');
    edge.parentNode.append(dot);
    const len = edge.getTotalLength();
    const reverse = !`${edge.id} ${edge.dataset.id ?? ""}`.includes(`L_${ids[k]}_${ids[k + 1]}_`) && !edge.id.includes(`L-${ids[k]}-${ids[k + 1]}`);
    const t0 = performance.now() + k * 700;
    const move = (t) => {
      if (!dot.isConnected) return;
      const f = Math.min(1, Math.max(0, (t - t0) / 900));
      const pt = edge.getPointAtLength((reverse ? 1 - f : f) * len);
      dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y);
      if (f < 1) requestAnimationFrame(move);
    };
    requestAnimationFrame(move);
  }
}
function walkGo(fig, how) {
  const st = walks.get(fig.dataset.walk) ?? { i: 0 };
  const total = fig.querySelectorAll('.walk-steps li').length;
  if (how === 'play') {
    const button = fig.querySelector('[data-go="play"]');
    if (st.timer) { clearInterval(st.timer); st.timer = null; button.textContent = '▶ Reproducir'; walks.set(fig.dataset.walk, st); return; }
    button.textContent = 'Pausa';
    walkShow(fig, 0);
    let i = 0;
    st.timer = setInterval(() => {
      i += 1;
      if (i >= total || !fig.isConnected) { clearInterval(st.timer); st.timer = null; button.textContent = '▶ Reproducir'; return; }
      walkShow(fig, i);
    }, 2400);
    walks.set(fig.dataset.walk, st);
    return;
  }
  walkShow(fig, (st.i ?? 0) + Number(how));
}
function stepHTML(s, step) {
  const holder = T.taken[s.parte];
  const code = (step?.codigo ?? []).map((c) => {
    const lines = c.codigo.replace(/\n$/, '').split('\n');
    const expl = new Map(c.lineas.map((l) => [l.n, l.explicacion]));
    const term = /^(terminal|consola|shell)$/i.test(c.archivo ?? '');
    const where = term ? 'En la terminal' : c.archivo ? `Archivo: ${esc(c.archivo)}` : '';
    return `<div class="fig code"><div class="fh">${where ? `<span class="file no-i18n" title="${term ? 'Comandos para escribir en la terminal' : 'El archivo y su ruta en la carpeta'}">${where}</span>` : ''}<span class="lang">${esc(langName(c.lenguaje, c.archivo))}</span><span class="sp"></span><button type="button" class="ask" data-tj="copy" data-text="${esc(c.codigo)}">copiar</button></div>
      ${c.proposito ? `<p class="fpurpose no-i18n">${inline(c.proposito)}</p>` : ''}
      <table><thead><tr><th class="ln">#</th><th>${term ? 'Comando' : 'Línea'}</th><th>Qué hace</th></tr></thead>${lines.map((line, i) => `<tr><td class="ln">${i + 1}</td><td class="cd">${esc(line) || ' '}</td><td class="ex">${expl.has(i + 1) ? inline(expl.get(i + 1)) : ''}</td></tr>`).join('')}</table></div>`;
  }).join('');
  if (study()) return studyStep(s, step, code);
  return `<article class="step" id="paso-${esc(s.id)}" style="--pc:${colorOf(s.parte)}">
      <h3><span class="num">${esc(s.num)}</span>${esc(s.titulo)} ${avatar(s.parte, holder ? nameOf(holder) : `Persona ${s.parte}`)} ${step ? adjButton(`paso:${s.id}`) : ''}</h3>
      ${step ? `${step.clave ? `<p class="key no-i18n">${inline(step.clave)}</p>` : ''}<div class="row"><div class="prose no-i18n">${step.objetivo ? `<p class="lead">${inline(step.objetivo)}</p>` : ''}${md(step.teoria)}
          ${step.diagrama ? `<figure class="diagram"><pre class="mermaid">${esc(step.diagrama)}</pre></figure>` : ''}
          ${step.librerias.length ? `<p class="small mut">Usa ${step.librerias.map((l) => `<code title="${esc(l.para_que)}">${esc(l.nombre)}</code>`).join(', ')}.</p>` : ''}</div>
        <div>${step.esperado ? `<div class="def"><h4>Al correrlo verás</h4>${md(step.esperado)}</div>` : ''}
          ${step.comprueba.map((q) => `<details class="q"><summary class="qh">${inline(q.pregunta)}</summary><div class="ans">${md(q.respuesta)}</div></details>`).join('')}
          ${step.commit ? `<p class="small mut">Al guardarlo en GitHub: <code>${esc(step.commit)}</code> <button type="button" class="ask" data-tj="copy" data-text="${esc(step.commit)}">copiar</button></p>` : ''}</div></div>
        ${sceneHTML(`e-${s.id}`, step.escena)}${walkHTML(`w-${s.id}`, step.recorrido)}${code}${(step.tu_turno ?? []).length ? `<div class="turn no-i18n"><h4>Tu turno</h4><ul>${step.tu_turno.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}${stepChecks(s.id, `el paso «${s.titulo}»${step.objetivo ? `: ${step.objetivo}` : ''}`)}` : ''}
      ${s.id === MEET.at ? MEET.html : MEET.others.has(s.id) ? `<p class="rn-also"><b>Este paso se hace juntos:</b> ${esc(step.reunion)} <a href="#cap-reunion" data-tj="jump">Ver cuándo se reúnen</a></p>` : ''}
    </article>`;
}

function studyStep(s, step, code) {
  const qa = (q) => `<details class="q"><summary class="qh">${inline(q.pregunta)}</summary><div class="ans">${md(q.respuesta)}</div></details>`;
  return `<article class="step" id="paso-${esc(s.id)}" style="--pc:var(--c)">
      <h3><span class="num">${esc(s.num)}</span>${esc(s.titulo)} ${step ? adjButton(`paso:${s.id}`) : ''}</h3>
      ${step ? `${step.clave ? `<p class="key no-i18n">${inline(step.clave)}</p>` : ''}<div class="row"><div class="prose no-i18n">${step.objetivo ? `<p class="lead">${inline(step.objetivo)}</p>` : ''}${md(step.teoria)}
          ${step.diagrama ? `<figure class="diagram"><pre class="mermaid">${esc(step.diagrama)}</pre></figure>` : ''}</div>
        <div>${step.comprueba.length ? `<div class="def"><h4>¿Lo entendiste?</h4>${step.comprueba.map(qa).join('')}</div>` : ''}
          ${step.esperado ? `<div class="def"><h4>Al correrlo verás</h4>${md(step.esperado)}</div>` : ''}</div></div>
        ${(step.ejemplos ?? []).map((x, k) => `<div class="worked no-i18n"><h4>Ejemplo resuelto${step.ejemplos.length > 1 ? ` ${k + 1}` : ''}</h4>${md(x.enunciado)}<details class="q"><summary class="qh">Intenta resolverlo y luego mira la solución</summary><div class="ans">${md(x.solucion)}</div></details></div>`).join('')}
        ${sceneHTML(`e-${s.id}`, step.escena)}${walkHTML(`w-${s.id}`, step.recorrido)}${code}${(step.tu_turno ?? []).length ? `<div class="turn no-i18n"><h4>Ahora tú, a mano</h4><ul>${step.tu_turno.map((x) => `<li>${inline(x)}</li>`).join('')}</ul></div>` : ''}
        ${step.defensa.length ? `<div class="exam no-i18n"><h4>Así te lo pueden preguntar</h4>${step.defensa.map(qa).join('')}</div>` : ''}
        ${stepChecks(s.id, `el concepto «${s.titulo}»${step.objetivo ? `: ${step.objetivo}` : ''}`)}` : ''}
    </article>`;
}
function chapter(h, i) {
  const data = T.hitos[h.id];
  const byId = new Map((data?.pasos ?? []).map((p) => [p.id, p]));
  const list = steps().filter((s) => s.hito === h.id && (!onlyMine || s.parte === myPart()));
  const done = steps().filter((s) => s.hito === h.id && isDone(s.id)).length;
  const hue = ['--blue', '--green', '--orange', '--violet', '--rose', '--brown'][i % 6];
  return `<section class="sec" id="cap-${esc(h.id)}" style="--c:var(${hue});--cs:var(${hue}-s)">
      <h2><span class="n">${i + 1}</span>${esc(h.titulo)} ${data ? adjButton(`hito:${h.id}`) : ''}</h2>
      <p class="lead">${study() ? `${h.entregable ? `Al terminar este tema podrás ${esc(lower(h.entregable).replace(/^podrás\s+/, ''))}.` : ''} ${h.listo_cuando ? `Lo dominas cuando ${esc(lower(h.listo_cuando))}.` : ''}` : `${h.entregable ? `Al terminar este capítulo tendrán ${esc(lower(h.entregable))}.` : ''} ${h.listo_cuando ? `Está listo cuando ${esc(lower(h.listo_cuando))}.` : ''}`}</p>
      ${data ? '' : `<div class="card soft"><p>${study() ? 'Este tema todavía no está escrito. Sus conceptos:' : 'Este capítulo todavía no está escrito. Sus pasos:'}</p><ol class="tight">${list.map((s) => `<li>${esc(s.titulo)} ${study() ? '' : avatar(s.parte)}</li>`).join('')}</ol>${aiBlock('solution')}<p><button type="button" class="act" data-tj="gen" data-hito="${esc(h.id)}">Escribirlo con tu IA</button> <span class="mut" data-status="${esc(h.id)}"></span></p></div>`}
      ${data ? list.map((s) => stepHTML(s, byId.get(s.id))).join('') || '<p class="mut">Tu parte no tiene pasos en este capítulo.</p>' : ''}
      ${data && h.fuentes?.length ? sourcesHTML(h.fuentes) : ''}
      ${data ? `<p class="small mut capfoot">${study() ? `${steps().filter((s) => s.hito === h.id && mark(s.id).u).length} de ${h.pasos.length} conceptos entendidos` : `${done} de ${h.pasos.length} pasos hechos`} · escrito con ${esc(data.ai?.model ?? 'IA')} · <button type="button" class="ask" data-tj="gen" data-hito="${esc(h.id)}">escribirlo otra vez</button></p>` : ''}
    </section>`;
}

// The flashcard trainer: shuffled deck, flip, «Lo sabía» or «Repasar» (that card comes back), the tally.
let fc = null;
const shuffle = (a) => { for (let k = a.length - 1; k > 0; k -= 1) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
function flashDeal(dir = fc?.dir ?? 'term') { fc = { dir, deck: shuffle([...T.outline.glosario]), i: 0, known: 0, seen: 0, open: false, of: T.id }; }
function flashHTML() {
  if (!fc || fc.of !== T.id) flashDeal();
  const c = fc.deck[fc.i];
  const head = `<div class="fc-bar"><label>Sentido <select data-fc-dir><option value="term" ${fc.dir === 'term' ? 'selected' : ''}>término → qué es</option><option value="def" ${fc.dir === 'def' ? 'selected' : ''}>qué es → término</option></select></label><button type="button" class="ask" data-tj="fc-deal">Barajar de nuevo</button></div>`;
  if (!c) return `${head}<div class="flashcard done" tabindex="0"><div class="fc-big">¡Vuelta completa!</div><p>Sabías ${fc.known} de ${fc.seen}. Las que marcaste para repasar volvieron hasta que las supiste.</p></div>`;
  const front = fc.dir === 'term' ? `<div class="fc-big">${esc(c.termino)}</div><div class="mut">¿Qué es y para qué sirve?</div>` : `<div class="fc-q">${esc(c.definicion)}</div><div class="mut">¿Qué término es?</div>`;
  const back = fc.open ? `<div class="fc-back">${fc.dir === 'term' ? `${c.siglas ? `<div class="fc-sig">${esc(c.siglas)}</div>` : ''}<div class="fc-def">${inline(c.definicion)}</div>` : `<div class="fc-big2">${esc(c.termino)}</div>${c.siglas ? `<div class="fc-sig">${esc(c.siglas)}</div>` : ''}`}</div>` : '';
  return `${head}<div class="flashcard ${fc.open ? 'open' : ''}" tabindex="0" data-fc-card>${front}${back}</div>
    <div class="fc-btns">${fc.open ? '<button type="button" class="act ok" data-tj="fc-ok">✓ Lo sabía <small>1</small></button><button type="button" class="act again" data-tj="fc-no">↻ Repasar <small>2</small></button>' : '<button type="button" class="act" data-tj="fc-flip">Voltear <small>espacio</small></button>'}</div>
    <p class="mut small">Tarjeta ${fc.i + 1} de ${fc.deck.length} · sabías ${fc.known} de ${fc.seen}</p>`;
}
function flashDo(what) {
  if (!fc) return;
  const c = fc.deck[fc.i];
  if (what === 'flip' && c) fc.open = true;
  if ((what === 'ok' || what === 'no') && c && fc.open) { fc.seen += 1; if (what === 'ok') fc.known += 1; else fc.deck.push(c); fc.i += 1; fc.open = false; }
  if (what === 'deal') flashDeal();
  const el = gRoot().querySelector('[data-fc]');
  if (el) { el.innerHTML = flashHTML(); el.querySelector('[data-fc-card]')?.focus(); }
}
function studyClosing() {
  const all = steps();
  const a = T.avance[uid()] ?? {};
  const pU = pct(all.filter((s) => a[s.id]?.u).length, all.length);
  const pP = pct(all.filter((s) => a[s.id]?.d).length, all.length);
  const weak = all.filter((s) => !a[s.id]?.u);
  const exam = T.outline.hitos.flatMap((h) => (T.hitos[h.id]?.pasos ?? []).flatMap((p) => p.defensa));
  return `<section class="sec" id="cap-entrega" style="--c:var(--rose);--cs:var(--rose-s)">
      <h2><span class="n">✓</span>Repaso final</h2>
      <div class="progress"><div class="prow"><b>Entiendes</b><span>${pU}% de la guía</span>${bar(pU, 'var(--blue)')}<span>practicaste ${pP}%</span>${bar(pP, 'var(--teal)')}</div></div>
      ${weak.length && weak.length < all.length ? `<p>Te falta: ${weak.slice(0, 12).map((s) => `<a href="#paso-${esc(s.id)}" data-tj="jump">${esc(s.titulo)}</a>`).join(', ')}${weak.length > 12 ? '…' : ''}.</p>` : !weak.length && all.length ? '<p><b>Lo entiendes todo.</b> Haz el simulacro de abajo sin mirar y repasa las tarjetas la noche antes.</p>' : ''}
      ${exam.length ? `<h3>Simulacro: preguntas como las del examen</h3><p>Respóndelas en papel, sin mirar la guía, y solo después abre la respuesta.</p><div class="cols2">${exam.map((q) => `<details class="q"><summary class="qh">${inline(q.pregunta)}</summary><div class="ans">${md(q.respuesta)}</div></details>`).join('')}</div>` : ''}
      ${T.outline.glosario.length ? (T.prefs?.cards === false
    ? `<h3>Términos</h3><dl class="gloss">${T.outline.glosario.map((g) => `<dt>${esc(g.termino)}${g.siglas ? ` <small>(${esc(g.siglas)})</small>` : ''}</dt><dd>${inline(g.definicion)}</dd>`).join('')}</dl>`
    : `<h3>Tarjetas de términos ${adjButton('glosario')}</h3><p>Di en voz alta qué significa y voltea. <span class="mut small">Espacio voltea · 1 lo sabía · 2 repasar</span></p><div class="fc-trainer" data-fc>${flashHTML()}</div>
      <details class="q"><summary class="qh">Ver todos los términos</summary><dl class="gloss">${T.outline.glosario.map((g) => `<dt>${esc(g.termino)}${g.siglas ? ` <small>(${esc(g.siglas)})</small>` : ''}</dt><dd>${inline(g.definicion)}</dd>`).join('')}</dl></details>`) : ''}
    </section>`;
}
// Reactions at the end of a shared trabajo guide (his words, 2026-11-30): a reader thanks it; the owner sees how many
// and chooses, in «¿Quién ve esta guía?», whether the number shows.
function reactionsHTML() {
  if (!T?.outline || study() || visOf() === 'private') return '';
  const counts = T.prefs?.reacciones !== false;
  if (T.owner !== uid()) {
    if (!T.readonly) return '';
    return `<section class="sec tj-reac no-export" style="--c:var(--rose);--cs:var(--rose-s)"><h2><span class="n">♥</span>¿Te sirvió esta guía?</h2>
      <p>Agradécele a ${T.ownerName ? `<b class="no-i18n">${esc(T.ownerName)}</b>` : 'quien la escribió'} con una reacción. Puedes quitarla cuando quieras.</p>${kudosBox(T.id, { counts })}</section>`;
  }
  return `<section class="sec tj-reac no-export" style="--c:var(--rose);--cs:var(--rose-s)"><h2><span class="n">♥</span>Lo que dicen quienes la leen</h2>${kudosTally(T.id)}
      <p class="mut small">${counts ? 'Los demás ven el número junto a cada reacción.' : 'Los demás pueden reaccionar, pero no ven el número; tú sí.'} Lo cambias en «¿Quién ve esta guía?».</p></section>`;
}
function paintReactions() { const box = gRoot()?.querySelector('.tj-reac'); if (box) box.outerHTML = reactionsHTML(); }
function closing() {
  if (study()) return studyClosing();
  if (T.readonly) {
    const defense = T.outline.hitos.flatMap((h) => (T.hitos[h.id]?.pasos ?? []).flatMap((p) => p.defensa));
    return `<section class="sec" id="cap-entrega" style="--c:var(--rose);--cs:var(--rose-s)"><h2><span class="n">✓</span>Para repasar</h2>
      ${defense.length ? `<h3>Preguntas de defensa</h3><div class="cols2">${defense.map((q) => `<details class="q"><summary class="qh">${inline(q.pregunta)}</summary><div class="ans">${md(q.respuesta)}</div></details>`).join('')}</div>` : ''}
      ${T.outline.glosario.length ? `<h3>Tarjetas de términos</h3><div class="fc-trainer" data-fc>${flashHTML()}</div>` : ''}</section>`;
  }
  const all = steps();
  const repo = T.repo ? `${T.repo.owner}/${T.repo.name}` : '';
  const token = !!ai.keyOf('github');
  const defense = T.outline.hitos.flatMap((h) => (T.hitos[h.id]?.pasos ?? []).flatMap((p) => p.defensa));
  const used = T.members.reduce((n, m) => n + (T.ia[m.uid]?.length ?? 0), 0);
  return `<section class="sec" id="cap-entrega" style="--c:var(--rose);--cs:var(--rose-s)">
      <h2><span class="n">✓</span>Entregar y defender</h2>
      ${MEET.at ? '' : MEET.html}
      <div class="row"><div>
        <h3>Cómo va cada uno</h3>
        <div class="progress">${T.members.map((m) => {
          const L = partOf(m.uid);
          const own = all.filter((s) => s.parte === L);
          const a = T.avance[m.uid] ?? {};
          const pOwn = pct(own.filter((s) => a[s.id]?.d).length, own.length);
          const pU = pct(all.filter((s) => a[s.id]?.u).length, all.length);
          return `<div class="prow">${avatar(L)}<b>${esc(m.name)}</b><span>${L ? `hizo ${pOwn}% de su parte` : 'sin parte'}</span>${bar(pOwn, L ? colorOf(L) : 'var(--muted)')}<span>entiende ${pU}% de la guía</span>${bar(pU, 'var(--blue)')}</div>`;
        }).join('')}</div>
        <p class="small mut">Para la defensa, todos tienen que llegar a entender el 100 % de la guía, no solo su parte.</p>
        <h3>La cita del uso de IA</h3>
        <p>El curso pide decir cómo usaron la IA. Studium guardó qué IA usó cada uno y con qué instrucciones (${used} ${used === 1 ? 'vez' : 'veces'}) y lo arma en un documento para el entregable.</p>
        <p><button type="button" class="act" data-tj="cite">Descargar la cita</button></p>
        ${used ? `<details class="q"><summary class="qh">Ver lo que se usó</summary><div class="ans">${T.members.flatMap((m) => (T.ia[m.uid] ?? []).map((e) => `<details class="q"><summary class="qh">${esc(m.name)} · ${esc(e.task === 'tutor' ? 'explicación' : 'guía')} · ${esc(e.model)}</summary><pre class="src">${esc(e.prompt)}</pre></details>`)).join('')}</div></details>` : ''}
      </div><div>
        ${ai.connected().includes('bridge:claude') ? `<h3>Dónde trabaja tu IA</h3><p class="small mut">En esta computadora, para este trabajo.</p><div class="place">${placeHTML(folderOf(T.id) || 'temp')}</div>
          ${resumeOf(T.id) ? `<p class="small">Para seguir hablando con tu IA sobre este trabajo en tu terminal: <code class="tj-wrap">${esc(resumeOf(T.id))}</code> <button type="button" class="ask" data-tj="copy" data-text="${esc(resumeOf(T.id))}">copiar</button></p>` : ''}` : ''}
        <h3>GitHub</h3>
        <p>Si el commit empieza con el número del paso entre corchetes, Studium lo encuentra y marca ese paso como hecho para ti.</p>
        ${T.owner === uid() ? `<form class="inline" id="tj-repo"><input name="repo" value="${esc(repo)}" placeholder="usuario/repositorio" pattern="[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+" aria-label="Repositorio"><button class="act" type="submit">Guardar</button></form>` : repo ? `<p><a href="https://github.com/${esc(repo)}" target="_blank" rel="noopener">${esc(repo)}</a></p>` : ''}
        <details class="q"><summary class="qh">${token ? 'Tu GitHub está conectado (solo lectura)' : 'Conectar tu GitHub'}</summary><div class="ans">
          <ol class="tight"><li>Abre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">un token nuevo en GitHub</a>.</li>
            <li>Elige <b>solo el repositorio del trabajo</b> y, en «Contents», <b>Read-only</b>. Nada más.</li>
            <li>Genéralo y pégalo aquí. Se guarda cifrado, como tus claves de IA.</li></ol>
          <form class="inline" id="tj-token"><input name="token" type="password" autocomplete="off" placeholder="${PAT}…" aria-label="Token de GitHub"><button class="act" type="submit">Guardar</button>${token ? '<button class="ask" type="button" data-tj="forget-token">olvidar</button>' : ''}</form></div></details>
        ${repo ? '<p><button type="button" class="act" data-tj="check-gh">Revisar mis commits</button> <span class="mut" id="tj-gh-status" role="status"></span></p>' : ''}
      </div></div>
      ${defense.length ? `<h3>Practicar la defensa</h3><p>Las preguntas que les podrían hacer. Respóndanlas en voz alta antes de abrir la respuesta.</p><div class="cols2">${defense.map((q) => `<details class="q"><summary class="qh">${inline(q.pregunta)}</summary><div class="ans">${md(q.respuesta)}</div></details>`).join('')}</div>` : ''}
      ${T.outline.glosario.length ? (T.prefs?.cards === false
    ? `<h3>Términos</h3><dl class="gloss">${T.outline.glosario.map((g) => `<dt>${esc(g.termino)}${g.siglas ? ` <small>(${esc(g.siglas)})</small>` : ''}</dt><dd>${esc(g.definicion)}</dd>`).join('')}</dl>`
    : `<h3>Tarjetas de términos ${adjButton('glosario')}</h3><p>Di en voz alta qué significa y voltea. <span class="mut small">Espacio voltea · 1 lo sabía · 2 repasar</span></p><div class="fc-trainer" data-fc>${flashHTML()}</div>
      <details class="q"><summary class="qh">Ver todos los términos</summary><dl class="gloss">${T.outline.glosario.map((g) => `<dt>${esc(g.termino)}${g.siglas ? ` <small>(${esc(g.siglas)})</small>` : ''}</dt><dd>${esc(g.definicion)}</dd>`).join('')}</dl></details>`) : ''}
    </section>`;
}

function noOutline() {
  const gone = usesFolder() && folderState(folderOf(T.id)) === 'gone';
  return `<section class="sec" id="cap-inicio" style="--c:var(--blue);--cs:var(--blue-s)"><h2><span class="n">0</span>La guía todavía no está escrita</h2><div class="card soft">${T.owner === uid() || T.escritor === uid()
    ? `${T.escritor === uid() ? `<p class="tj-asked"><b>${esc(nameOf(T.owner))}</b> te pidió que escribas esta guía con tu IA. Se usa tu cuota, y la guía queda registrada como escrita por ti.</p>` : ''}${T.owner === uid() && T.escritor ? `<p class="tj-asked">Le pediste a <b>${esc(T.escritorName || nameOf(T.escritor))}</b> que escriba esta guía. Cuando la escriba, aparece aquí. <button type="button" class="ask" data-tj="ask-cancel">Cancelar el pedido</button></p>` : ''}${gone ? `<div class="tj-gone"><p><b>Tu carpeta se desconectó del puente.</b> Se cerró o reinició el puente, o pasó el tiempo que la prestaste. Sin ella, tu IA no puede trabajar ahí.</p>
        <p><button type="button" class="act" data-tj="folder-pick">Elegir la carpeta otra vez</button> <button type="button" class="ask" data-tj="folder-forget">Seguir sin ella</button> <button type="button" class="ask" data-tj="edit-questions" data-at="ai">Volver a las preguntas</button></p><p class="fine" id="tj-folder-status" role="status"></p></div>` : ''}
      ${errorBox(T.lastError ?? failed.get(T.id))}<p>${study() ? 'Tu IA lee tu material y arma los temas: qué entra, cada concepto explicado, con ejemplos resueltos y preguntas como las del examen.' : 'Tu IA lee el enunciado y arma los capítulos: qué pide el trabajo, cómo se reparten y cada paso explicado.'}</p>${aiBlock('solution')}
      ${usesFolder() ? `<div class="tj-where"><h3>Dónde trabaja y qué puede hacer</h3>${placeHTML(folderOf(T.id) || 'temp')}<p class="fine">El modelo y cuánto piensa se cambian arriba, en «Con Claude Code…».</p></div>` : ''}${ai.ready() ? `${ai.choice('solution').provider === 'bridge:claude' ? accountPick() : ''}<p><button type="button" class="act" data-tj="outline">${(T.lastError ?? failed.get(T.id)) ? 'Intentarlo otra vez' : 'Escribir la guía'}</button> <span class="mut" id="tj-gen-status" role="status"></span></p>` : ''}${COLLECT_VISIBLE()}
      ${T.owner === uid() ? `<p class="small"><button type="button" class="ask" data-tj="edit-questions">← Volver a las preguntas</button> <span class="mut">cambia lo que elegiste (la IA, la carpeta, cómo quieres la guía…) antes de escribirla</span></p>
      ${T.escritor ? '' : '<details class="q tj-askfriend" data-askfriend-box><summary class="qh">¿Se te acabó la cuota de tu IA? Pide a un amigo que la escriba</summary><div class="ans" data-askfriend>Cargando tus amigos…</div></details>'}` : ''}`
    : '<p>Quien creó el trabajo todavía no escribió la guía.</p>'}</div></section>`;
}
// A study guide is one person's: «Pedir a un amigo» is the trabajos' (its friend joins the group).
function noOutlineFor() {
  const html = noOutline();
  return study() ? html.replace(/<details class="q tj-askfriend"[\s\S]*?<\/details>/, '') : html;
}

// A trabajo's guide is read in the book (estudio.js), as every guide (his decision, 2026-11-30: «todo al libro»). This
// module keeps what is a group's: members, parts, progress, the meeting, GitHub and the citation of AI use, drawn by
// groupHTML() inside the book; its buttons (data-tj) are still handled here, and a repaint repaints the book.
let book = false;
function paint() {
  if (!T) return;
  if (book) { repaintBook(); return; }
  prepareTerms();
  const theme = themeNow();
  // The meeting goes where the AI said the group works together (the first such step shown), else at the end.
  const together = T.outline ? steps().filter((s) => (!onlyMine || s.parte === myPart()) && T.hitos[s.hito]?.pasos?.find((p) => p.id === s.id)?.reunion) : [];
  const why = together[0] ? T.hitos[together[0].hito].pasos.find((p) => p.id === together[0].id).reunion : '';
  MEET = { at: together[0]?.id ?? '', others: new Set(together.slice(1).map((s) => s.id)), html: T.outline && !study() ? reunionBlock(T, { repaint, ref: tRef, people: () => T?.members ?? [], why }) : '' };
  scenes.clear();
  gRoot().innerHTML = `<div class="tjg-app ${T.readonly ? 'readonly' : ''}" data-template="${templateOf()}" ${theme ? `data-theme="${theme}"` : ''}>${topbar()}<div class="wrap">${hero()}${T.outline ? intro() + T.outline.hitos.map(chapter).join('') + closing() + reactionsHTML() : noOutlineFor()}</div></div>`;
  if (!study() && T.outline && visOf() !== 'private') ensureKudos().then(paintReactions);
  markChapter();
  drawDiagrams();
  drawMath();
  for (const fig of gRoot().querySelectorAll('figure.escena')) { const e = scenes.get(fig.dataset.escena); try { if (e) escenaShow(fig, e, sceneAt.get(fig.dataset.escena) ?? -1); } catch (err) { console.warn('escena', err); } }
  // «Pedir un cambio a tu IA»: the whole guide, in place of the tutorial (his words, 2026-11-23).
  if (T.outline && !T.readonly) gRoot().querySelector('.tjg-app')?.insertAdjacentHTML('beforeend', '<button type="button" class="tj-askai" data-tj="adj" data-key="todo" title="Pide a la IA que escribió esta guía cualquier cambio en toda la guía">Pedir un cambio a tu IA</button>');
  paintTray();
}
// Formulas written in LaTeX between $ (study guides ask for them), drawn by KaTeX (jsDelivr, pinned) only when the
// guide has some. Code and diagrams are left alone; KaTeX never runs what it reads (trust is off).
let katexLib = null;
async function drawMath() {
  const app = gRoot()?.querySelector('.tjg-app');
  if (!app || !/\$[^$\s]/.test(app.textContent)) return;
  try {
    katexLib ??= (async () => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
      document.head.append(css);
      await import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs').then((m) => { window.katex = m.default; });
      return (await import('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.mjs')).default;
    })();
    const render = await katexLib;
    render(app, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }, { left: '\\(', right: '\\)', display: false }, { left: '\\[', right: '\\]', display: true }], throwOnError: false, trust: false, ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option', 'select'], ignoredClasses: ['mermaid', 'tj-tray', 'tj-adjpop'] });
  } catch { /* the formulas stay as written */ }
}
// Diagrams the AI wrote in Mermaid, drawn by Mermaid itself (jsDelivr, pinned), only when there are some. Each one is
// drawn once and kept: the guide repaints whenever someone marks a step or takes a part, and redrawing every diagram
// each time made the page feel slow.
// Node labels in quotes: A[Cliente (casa)] → A["Cliente (casa)"], also in { } and ( ); quotes inside become ’.
const SHAPES = [['[[', ']]'], ['[(', ')]'], ['([', '])'], ['((', '))'], ['{{', '}}'], ['[', ']'], ['(', ')'], ['{', '}']];
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function quoteLabels(t) {
  return String(t).split('\n').map((line) => {
    let out = '';
    let i = 0;
    const id = /\b[A-Za-z_][\w-]*/g;
    for (;;) {
      id.lastIndex = i;
      const m = id.exec(line);
      if (!m) { out += line.slice(i); break; }
      out += line.slice(i, m.index + m[0].length);
      i = m.index + m[0].length;
      const shape = SHAPES.find(([open]) => line.startsWith(open, i));
      if (!shape || line[i + shape[0].length] === '"') continue;
      // Its own closing, where an arrow, «&», «;», «:::» or the end of the line follows.
      const from = i + shape[0].length;
      const end = new RegExp(`${reEsc(shape[1])}(?=\\s*(?:-|=|&|;|:::|$))`, 'g');
      end.lastIndex = from;
      const c = end.exec(line);
      if (!c) continue;
      const label = line.slice(from, c.index);
      out += /[()"'{}[\]]/.test(label) ? `${shape[0]}"${label.replace(/"/g, '’')}"${shape[1]}` : `${shape[0]}${label}${shape[1]}`;
      i = c.index + shape[1].length;
    }
    return out;
  }).join('\n');
}
let mermaidLib = null;
const drawn = new Map();
async function drawDiagrams() {
  const nodes = [];
  for (const n of gRoot().querySelectorAll('pre.mermaid:not([data-processed])')) {
    const svg = drawn.get(n.textContent);
    if (svg) { n.innerHTML = svg; n.dataset.processed = 'true'; } else nodes.push(n);
  }
  if (!nodes.length) { for (const fig of gRoot().querySelectorAll('figure.walk')) walkShow(fig, walks.get(fig.dataset.walk)?.i ?? 0); return; }
  const sources = nodes.map((n) => n.textContent);
  try {
    // Labels were cut («eth0 gestión (ruta por defe»): Mermaid measured them before the guide's font arrived, and the
    // wider font overflowed the boxes. Now it waits for the fonts, measures with the same font, and wraps long labels.
    await document.fonts?.ready;
    mermaidLib ??= import('https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs').then((m) => { m.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', fontFamily: '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif', themeVariables: { fontFamily: '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif', fontSize: '15px' }, flowchart: { htmlLabels: true, wrappingWidth: 200, padding: 14, useMaxWidth: true }, sequence: { useMaxWidth: true, wrap: true } }); return m.default; });
    const mermaid = await mermaidLib;
    // A diagram with a mistake is never drawn as Mermaid's «Syntax error» bomb: first its labels are put in quotes (the
    // usual mistake: parentheses or quotes inside [ ] or { }); if it still does not parse, the figure is left out.
    const ok = [];
    for (const n of nodes) {
      const text = n.textContent;
      const valid = async (t) => (await mermaid.parse(t, { suppressErrors: true })) !== false;
      let use = (await valid(text)) ? text : '';
      if (!use) { const fixed = quoteLabels(text); if (await valid(fixed)) use = fixed; }
      if (use) { n.textContent = use; ok.push(n); } else n.closest('figure')?.remove();
    }
    if (ok.length) await mermaid.run({ nodes: ok, suppressErrors: true });
    ok.forEach((n) => { if (n.isConnected && n.querySelector('svg') && !/Syntax error/.test(n.textContent)) drawn.set(sources[nodes.indexOf(n)], n.innerHTML); else n.closest('figure')?.remove(); });
    for (const fig of gRoot().querySelectorAll('figure.walk')) walkShow(fig, walks.get(fig.dataset.walk)?.i ?? 0);
  } catch { for (const n of nodes) n.closest('figure')?.classList.add('as-text'); }
}
// The chapter being read is lit in the top bar.
function markChapter() {
  const sc = scroller();
  if (!sc) return;
  let current = 'inicio';
  for (const s of gRoot().querySelectorAll('section.sec')) if (s.getBoundingClientRect().top < 140) current = s.id.slice(4);
  for (const a of gRoot().querySelectorAll('nav.top a[data-cap]')) a.classList.toggle('on', a.dataset.cap === current);
}

async function openTrabajo(tid) {
  fonts();
  if (T?.id !== tid || T.viewer !== uid()) {
    gRoot().innerHTML = `<p class="tjg-status">${location.hash.startsWith('#/estudio/') ? 'Abriendo tu guía…' : 'Abriendo el trabajo…'}</p>`;
    T = await loadTrabajo(tid).catch(() => null) ?? await loadPublic(tid).catch(() => null);
    asking.clear();
    resetReunion();
    if (!T) { gRoot().innerHTML = `<p class="tjg-status">${location.hash.startsWith('#/estudio/') ? 'Esa guía no existe, o no es tuya. <a href="#/estudiar">Volver</a>' : 'Ese trabajo no existe, o no eres parte de él. <a href="#/trabajos">Volver</a>'}</p>`; return; }
  }
  // Every guide is read in the book (his decision, 2026-11-30: «todo al libro»): a study guide opened by a #/trabajos/
  // link goes to its own address, never to the old reader.
  if (study()) { location.replace(`#/estudio/${tid}`); return; }
  book = true;
  await openEstudio(tid); return;
  paint();
  scroller()?.scrollTo({ top: 0 });
  if (ai.connected().includes('bridge:claude')) ai.bridgeFolders().then(() => { if (T?.id === tid) repaint(); }).catch(() => {});
}

/* ---------- what the buttons do ---------- */
const say = (sel, text) => { const el = document.querySelector(sel); if (el) el.textContent = text; };
async function busy(button, work) {
  const was = button?.disabled;
  if (button) button.disabled = true;
  try { return await work(); } catch (e) { console.error(e); ctx?.toast?.(e?.code && ctx.explain ? ctx.explain(e) : e?.message || 'No se pudo: vuelve a intentarlo.'); throw e; } finally { if (button && button.isConnected) button.disabled = was; }
}
// Repaint, keeping the place on the page.
function repaint() { const sc = scroller(); const y = sc?.scrollTop ?? 0; paint(); if (sc) sc.scrollTop = y; }
function toggle(kind, key, on) {
  const mine = { ...(T.avance[uid()] ?? {}) };
  mine[key] = { ...(mine[key] ?? {}), [kind]: on };
  if (kind === 'd' && !on) delete mine[key].c;
  T.avance[uid()] = mine;
  return saveAvance();
}
async function ask(key, label) {
  if (!ai.ready()) { ctx.toast('Conecta una IA en Ajustes: la clave gratis de Gemini sirve.'); return; }
  asking.set(key, { busy: true }); repaint();
  const text = `${study() ? 'Guía de estudio' : 'Trabajo'}: «${T.title}»${T.course ? ` (curso ${T.course})` : ''}.\nNo entiendo ${label}.\nExplícamelo.`;
  try {
    const r = await askAI('tutor', tutorPrompt(), text, [], 'No lo entiendo');
    asking.set(key, { text: r.text, model: r.model });
    await logAI({ task: 'tutor', step: key, model: r.model, provider: r.way, prompt: `${tutorPrompt()}\n\n${text}` });
  } catch (e) { asking.set(key, { error: e.message }); }
  repaint();
}
async function writeAll(button) {
  const missing = T.outline.hitos.filter((h) => !T.hitos[h.id]);
  const box = button.closest('.card') ?? gRoot();
  startWork();
  for (const [i, h] of missing.entries()) {
    if (stopped()) break;
    box.querySelector('[data-live]')?.remove();
    box.insertAdjacentHTML('beforeend', liveHTML(`Capítulo ${T.outline.hitos.indexOf(h) + 1} (${i + 1} de ${missing.length}): ${h.titulo}`));
    await generateMilestone(h.id, liveFeed(box));
  }
  repaint();
}
async function checkGitHub() {
  const token = ai.keyOf('github');
  const { owner, name } = T.repo;
  say('#tj-gh-status', 'Leyendo tus commits…');
  const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?per_page=100`, { headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (res.status === 404 || res.status === 401) throw new Error(token ? 'GitHub no deja leer ese repositorio con tu token: revisa que incluya ese repositorio con «Contents: Read-only».' : 'El repositorio es privado: conecta tu GitHub (solo lectura) arriba.');
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}.`);
  const commits = await res.json();
  const all = steps();
  const ids = new Set(all.map((s) => s.id));
  const found = new Map();
  for (const c of commits) {
    for (const m of String(c.commit?.message ?? '').matchAll(/\[([A-Z]{1,2}\d{1,3}\.\d{1,3})\]/g)) if (ids.has(m[1]) && !found.has(m[1])) found.set(m[1], c.sha);
  }
  const part = myPart();
  const mine = { ...(T.avance[uid()] ?? {}) };
  let marked = 0;
  for (const [id, sha] of found) {
    if (part && all.find((x) => x.id === id).parte !== part) continue;
    if (!mine[id]?.d) marked += 1;
    mine[id] = { ...(mine[id] ?? {}), d: true, c: sha };
  }
  T.avance[uid()] = mine;
  if (marked) await saveAvance();
  repaint();
  say('#tj-gh-status', marked ? `Listo: ${marked} ${marked === 1 ? 'paso marcado como hecho' : 'pasos marcados como hechos'}.` : 'No hay pasos nuevos en tus commits.');
}

/* ---------- the group, inside the book (estudio.js calls these for a trabajo) ---------- */
export const groupOf = (id) => (T && T.id === id && !T.readonly ? T : null);
export const partHolder = (L) => (T?.taken?.[L] ? nameOf(T.taken[L]) : '');
export const myLetter = () => (T ? myPart() : '');
// The group's section at the end of the book: who takes which part, how each one goes, when they meet, GitHub and the
// citation of AI use. «outline» is the book's outline (sections with their «parte»); «read» each member's reading.
export function groupHTML(outline, { reunion = true } = {}) {
  if (!T || T.readonly || study()) return '';
  const sections = (outline?.temas ?? []).flatMap((t, i) => t.secciones.map((x, k) => ({ id: x.old || x.id, anchor: x.id, tema: t.id, parte: x.parte ?? '', titulo: x.titulo, num: `${i + 1}.${k + 1}` })));
  bookSteps = sections.map((x) => ({ ...x, hito: x.tema }));
  const letters = LETTERS.slice(0, Math.max(1, T.parts || 1)).split('');
  const temas = (outline?.temas ?? []).map((t) => t.id);
  const used = T.members.reduce((n, m) => n + (T.ia[m.uid]?.length ?? 0), 0);
  const repo = T.repo ? `${T.repo.owner}/${T.repo.name}` : '';
  // The meeting goes inside the step the AI said the group does together (the book puts it there); else here.
  const together = (outline?.temas ?? []).some((t) => t.secciones.some((x) => x.reunion));
  const meet = reunion && !together ? reunionBlock(T, { repaint, ref: tRef, people: () => T?.members ?? [], why: '' }) : '';
  return `<section class="lb-group tjg-app tj-in-book" id="lb-grupo">
    <p class="lb-kicker">El grupo</p><h2>Cómo se reparten y cómo va cada uno</h2>
    <p class="lb-mut">Cada uno toma una parte y avanza en paralelo. Aun así, <b>todos entienden toda la guía</b>: la defensa es de todos.</p>
    <div class="parts">${letters.map((L) => {
      const holder = T.taken[L];
      const mine = sections.filter((x) => x.parte === L);
      const what = (outline?.partes ?? []).find((x) => x.letra === L)?.resumen ?? '';
      return `<div class="part" style="--pc:${colorOf(L)}">${avatar(L)}<div class="part-body"><b>Persona ${L}</b>${what ? `<p class="part-what no-i18n">${inline(what)}</p>` : ''}
          ${mine.length ? `<details ${holder === uid() ? 'open' : ''}><summary class="lb-mut">${mine.length} ${mine.length === 1 ? 'paso' : 'pasos'}</summary><ol class="part-steps">${mine.map((x) => `<li><a href="#lb-${esc(x.anchor)}" data-es="go"><span class="num">${esc(x.num)}</span> ${esc(x.titulo)}</a>${isDone(x.id) ? ' ✓' : ''}</li>`).join('')}</ol></details>` : ''}</div>
        ${holder ? `<span class="who">${esc(nameOf(holder))}${holder === uid() ? ' <button type="button" class="ask" data-tj="leave">soltar</button>' : ''}</span>` : myPart() ? '<span class="lb-mut">libre</span>' : `<button type="button" class="act" data-tj="take" data-part="${L}">Es la mía</button>`}</div>`;
    }).join('')}</div>
    <h3>Cómo va cada uno</h3>
    <div class="progress">${T.members.map((m) => {
      const L = partOf(m.uid);
      const a = T.avance[m.uid] ?? {};
      // Understood step by step (his words, 2026-11-30); a topic marked whole counts its steps.
      const pU = pct(sections.filter((x) => a[x.id]?.u || a[x.tema]?.u).length, sections.length);
      const own = sections.filter((x) => x.parte === L);
      const pOwn = pct(own.filter((x) => a[x.id]?.d).length, own.length);
      return `<div class="prow">${avatar(L)}<b>${esc(m.name)}</b><span>${L ? `hizo ${pOwn}% de su parte` : 'sin parte'}</span>${bar(pOwn, L ? colorOf(L) : 'var(--muted)')}<span>entiende ${pU}% de la guía</span>${bar(pU, 'var(--blue)')}</div>`;
    }).join('')}</div>
    <p class="lb-mut">${T.owner === uid() ? 'Invita a tu grupo aquí o desde «Compartir», arriba.' : ''}</p>
    ${T.owner === uid() ? `<p><button type="button" class="ask" data-tj="invite">Invitar a alguien del grupo</button></p>` : ''}
    ${meet}
    <h3>La cita del uso de IA</h3>
    <p>Studium guardó qué IA usó cada uno y con qué instrucciones (${used} ${used === 1 ? 'vez' : 'veces'}) y lo arma en un documento para el entregable.</p>
    <p><button type="button" class="act" data-tj="cite">Descargar la cita</button></p>
    <h3>GitHub</h3>
    <p>Si el commit empieza con el número del paso entre corchetes (como lo escribe la guía, por ejemplo <code>[T2.1]</code>), Studium lo encuentra y marca ese paso como hecho para ti.</p>
    ${T.owner === uid() ? `<form class="inline" id="tj-repo"><input name="repo" value="${esc(repo)}" placeholder="usuario/repositorio" pattern="[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+" aria-label="Repositorio"><button class="act" type="submit">Guardar</button></form>` : repo ? `<p><a href="https://github.com/${esc(repo)}" target="_blank" rel="noopener">${esc(repo)}</a></p>` : ''}
    <details class="q"><summary class="qh">${ai.keyOf('github') ? 'Tu GitHub está conectado (solo lectura)' : 'Conectar tu GitHub'}</summary><div class="ans">
      <ol class="tight"><li>Abre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">un token nuevo en GitHub</a>.</li>
        <li>Elige <b>solo el repositorio del trabajo</b> y, en «Contents», <b>Read-only</b>. Nada más.</li>
        <li>Genéralo y pégalo aquí. Se guarda cifrado, como tus claves de IA.</li></ol>
      <form class="inline" id="tj-token"><input name="token" type="password" autocomplete="off" placeholder="${PAT}…" aria-label="Token de GitHub"><button class="act" type="submit">Guardar</button>${ai.keyOf('github') ? '<button class="ask" type="button" data-tj="forget-token">olvidar</button>' : ''}</form></div></details>
    ${repo ? '<p><button type="button" class="act" data-tj="check-gh">Revisar mis commits</button> <span class="lb-mut" id="tj-gh-status" role="status"></span></p>' : ''}
  </section>`;
}
// The book read again from Firestore after a change of the group (a part taken, a member…): the group only.
// One person's reading of the book (what they understood, what they did), shared by the book and the group so neither
// overwrites the other's marks.
// «Pedir a tu amigo que la escriba», said in the unwritten book: to the owner who asked, and to the friend asked.
export function askedHTML() {
  if (!T || T.readonly || !T.escritor) return '';
  if (T.escritor === uid() && T.owner !== uid()) return `<p class="tj-asked"><b>${esc(nameOf(T.owner))}</b> te pidió que escribas esta guía con tu IA. Se usa tu cuota, y la guía queda registrada como escrita por ti.</p>`;
  if (T.owner === uid()) return `<p class="tj-asked">Le pediste a <b>${esc(T.escritorName || nameOf(T.escritor))}</b> que escriba esta guía. Cuando la escriba, aparece aquí. <button type="button" class="ask" data-tj="ask-cancel">Cancelar el pedido</button></p>`;
  return '';
}
export const askedOf = () => (T && !T.readonly ? T.escritor ?? '' : '');
export const meetHTML = (why) => (T && !T.readonly ? reunionBlock(T, { repaint, ref: tRef, people: () => T?.members ?? [], why }) : '');
export const myRead = () => (T && !T.readonly ? T.avance[uid()] ?? {} : null);
export function setMyRead(r) { if (T && !T.readonly) T.avance[uid()] = r; }
// «Lo hice» on a step of the book, who of the group did it, and the commit that marked it.
export function doneHTML(key, parte) {
  if (!T || T.readonly) return '';
  const others = doneBy(key).filter((x) => x.uid !== uid());
  const m = mark(key);
  return `<p class="lb-done"><label><input type="checkbox" data-tj="d" data-key="${esc(key)}" ${m.d ? 'checked' : ''}> ${parte && parte === myPart() ? 'Lo hice (mi parte)' : 'Lo hice'}</label>
    ${others.length ? `<span class="who-did" title="Ya lo hizo: ${esc(others.map((x) => x.name).join(', '))}">${others.map((x) => avatar(partOf(x.uid), x.name)).join('')}<span class="lb-mut">${others.length === 1 ? esc(others[0].name) : `${others.length} del grupo`}</span></span>` : ''}${m.c ? `<span class="lb-mut">commit ${esc(m.c.slice(0, 7))}</span>` : ''}</p>`;
}
export async function reloadGroup(id) { const t = await loadTrabajo(id).catch(() => null); if (t) { t.viewer = uid(); T = t; book = true; } return T; }

// The citation of AI use, for the book's export (as asked when the trabajo was created).
export const citationFor = (id) => (groupOf(id) && T.prefs?.cite !== 'no' ? citation() : '');
function citation() {
  const lines = [`# Uso de inteligencia artificial en «${T.title}»`, '',
    `Este trabajo${T.course ? ` del curso ${T.course}` : ''} se desarrolló en grupo con **Studium** (alexanderkholodov.web.app/studium), una plataforma de estudio. Studium generó, con la IA que eligió cada integrante, una guía de solución a partir del enunciado y la rúbrica: la teoría, el código en piezas con cada línea explicada y preguntas para comprobar la comprensión. Cada integrante escribió y ejecutó el código personalmente siguiendo la guía, marcó qué entendió y qué hizo, y consultó a su IA cuando no entendía algo. Abajo están las IA, los modelos y las instrucciones (prompts) usados, por integrante.`, '',
    '## Integrantes y partes', ...T.members.map((m) => { const L = partOf(m.uid); return `- ${m.name}${L ? ` (Persona ${L})` : ''}`; }), '',
    '## Modelos usados', ...[...new Set(T.members.flatMap((m) => (T.ia[m.uid] ?? []).map((e) => `${e.model} (${e.provider})`)))].map((x) => `- ${x}`), ''];
  for (const m of T.members) {
    const log = T.ia[m.uid] ?? [];
    if (!log.length) continue;
    lines.push(`## ${m.name}`, '');
    for (const e of log) lines.push(`### ${new Date(e.at).toLocaleString('es')} · ${e.task === 'tutor' ? 'Explicación' : 'Guía de solución'} · ${e.step} · ${e.model}`, '', '```text', String(e.prompt ?? ''), '```', '');
  }
  lines.push('## Créditos', '', '- Studium, plataforma de estudio en la que se generó y siguió la guía: alexanderkholodov.web.app/studium', `- Fecha de esta cita: ${new Date().toLocaleDateString('es')}`);
  return lines.join('\n');
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function wire(root) {
  root.addEventListener('mouseup', () => { if (T?.outline && root.querySelector('.tjg-app')) setTimeout(showSelButton, 0); });
  root.addEventListener('mousedown', (e) => { if (!e.target.closest?.('.tj-selbtn')) hideSelButton(); });
  root.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && root.querySelector('.tj-adjpop')) { root.querySelector('.tj-adjpop').remove(); return; }
    if (!ev.target.closest?.('[data-fc]')) return;
    if (ev.key === ' ') { ev.preventDefault(); flashDo('flip'); } else if (ev.key === '1') flashDo('ok'); else if (ev.key === '2') flashDo('no');
  });
  root.addEventListener('change', (ev) => { if (ev.target.matches?.('[data-fc-dir]')) { flashDeal(ev.target.value); flashDo(''); } });
  root.addEventListener('input', () => { if (draft && root.querySelector('.tj-wizard')) { keepAnswer(); saveDraft(); } });
  root.addEventListener('toggle', (ev) => {
    if (draft && ev.target.matches?.('[data-tj-more]')) draft.moreOpen = ev.target.open;
    if (ev.target.matches?.('[data-askfriend-box]') && ev.target.open) { const el = ev.target.querySelector('[data-askfriend]'); askFriendHTML().then((h) => { el.innerHTML = h; }); }
  }, true);
  root.addEventListener('submit', async (ev) => {
    const form = ev.target;
    ev.preventDefault();
    const button = form.querySelector('[type="submit"]');
    if (form.matches('[data-askfriend-form]')) {
      const st = form.querySelector('[data-askfriend-status]');
      await busy(button, async () => { st.textContent = 'Enviando el pedido y los archivos del enunciado…'; await sendAskFriend(form); repaint(); ctx.toast('Pedido enviado: tu amigo lo ve en sus Trabajos.'); }).catch((e) => { st.textContent = e.message || 'No se pudo enviar.'; });
      return;
    }
    if (form.matches('[data-share-form]')) {
      const vis = String(new FormData(form).get('vis') ?? 'private');
      const st = form.querySelector('[data-share-status]');
      const reac = !!form.querySelector('[name="reacciones"]')?.checked;
      const reacChanged = reac !== (T.prefs?.reacciones !== false);
      const graph = !!form.querySelector('[name="alGrafo"]')?.checked;
      const graphChanged = graph !== inGraph();
      if (vis === visOf() && !reacChanged && !graphChanged) { form.closest('.tj-sharepop')?.remove(); return; }
      if (reacChanged) T.prefs = { ...(T.prefs ?? {}), reacciones: reac };
      if (graphChanged) {
        T.prefs = { ...(T.prefs ?? {}), alGrafo: graph };
        if (vis === visOf() && !reacChanged) {
          await busy(button, async () => {
            st.textContent = graph ? 'Sumando su resumen al grafo…' : 'Quitándola del grafo…';
            await setDoc(tRef(T.id), { prefs: T.prefs, updated: serverTimestamp() }, { merge: true });
            const id = await syncGraph(true);
            repaint();
            ctx.toast(graph ? (id ? 'Su resumen ya está en el grafo de conocimiento.' : 'Se sumará al grafo cuando tu IA escriba su esquema.') : 'Ya no está en el grafo de conocimiento.');
          }).catch((e) => { st.textContent = e.message || 'No se pudo cambiar.'; });
          return;
        }
        syncGraph();
      }
      await busy(button, async () => {
        st.textContent = vis === 'private' ? 'Quitando la copia compartida…' : 'Compartiendo…';
        await setVisibility(vis);
        repaint();
        ctx.toast(vis === 'private' ? 'Ahora es privada.' : vis === 'link' ? 'Lista: quien tenga el enlace puede leerla.' : 'Lista: aparece en Guías para todos en Studium.');
      }).catch((e) => { st.textContent = /permission|insufficient/i.test(`${e?.code} ${e?.message}`) ? 'Studium todavía no permite compartir en este servidor: falta publicar sus reglas. Pruébalo en el enlace beta, o espera a la versión.' : (e.message || 'No se pudo cambiar.'); st.classList.add('tj-warn'); });
      return;
    }
    if (form.matches('[data-adj-form]')) {
      const f = new FormData(form);
      const t = targetOf(form.dataset.key);
      const c = { ...t, quote: String(f.get('quote') ?? ''), kinds: f.getAll('kinds').map(String), note: String(f.get('note') ?? '').trim(), at: Date.now() };
      if (!c.kinds.length && !c.note) { form.querySelector('textarea').placeholder = 'Marca qué cambiar o escríbelo aquí'; form.querySelector('textarea').focus(); return; }
      form.closest('.tj-adjpop')?.remove();
      getSelection()?.removeAllRanges();
      if (ev.submitter?.dataset.now) { await runAdjust([c], null); return; }
      adjKeep([...adjList(), c]);
      ctx.toast('Agregado a los cambios por aplicar.');
      return;
    }
    if (form.id === 'tj-wizard') {
      if (questionsOf(draft)[draft.at].input === 'byo') {
        keepAnswer();
        const d = draft;
        try {
          working('Guardando tu guía…');
          const id = await createHtmlGuide({ name: d.byo.name, html: d.byo.html }, { course: d.course, title: d.title, deadline: draftDeadline() });
          dropDraft(d.id); draft = null;
          location.hash = `#/estudio/${id}`;
        } catch (e) { draft = d; renderDraft(e?.message || String(e)); }
        return;
      }
      if (questionsOf(draft)[draft.at].input !== 'ready') { nextQuestion(); return; }
      const later = !!ev.submitter?.dataset.later;
      if (!later && usesFolder() && (draft.workspace === 'gone' || (await folderStateNow(draft.workspace)) === 'gone')) {
        keepWanted(draft.id, draft.workspace);
        draft.workspace = 'gone';
        draft.at = questionsOf(draft).findIndex((x) => x.input === 'ai');
        renderDraft(FOLDER_GONE);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      try {
        if (draft.prefs.share === 'newrepo' && draft.prefs.repoBy && draft.prefs.repoBy !== 'guide') { working('Creando el repo en tu GitHub…'); await makeRepo(draft.prefs); }
        const kindNow = isStudy(draft);
        working(draft.tid ? 'Guardando tus respuestas…' : kindNow ? 'Creando tu guía…' : 'Creando el trabajo…');
        const made = draft.tid ? await updateTrabajo() : await createTrabajo();
        T = await loadTrabajo(made.id);
        dropDraft(draft.id);
        draft = null;
        // Every guide is written by the book's engine (estudio.js), as soon as it opens (his decision, 2026-11-30).
        if (!later) writeWhenOpened(made.id);
        location.hash = kindNow ? `#/estudio/${made.id}` : `#/trabajos/${made.id}`;
        return;
        if (!later && ai.ready()) {
          const live = working(kindNow ? 'Tu IA está leyendo tu material y armando la guía' : 'Tu IA está leyendo el enunciado y armando la guía', true);
          startWork();
          try {
            if (wholeAtOnce()) await generateWhole(made.pdfs, live);
            else await generateOutline(made.pdfs, live);
            // Everything at once, unless the group wanted to review the outline first or the AI has questions.
            if (!wholeAtOnce() && T.prefs?.writeAll !== 'outline' && !(T.outline?.preguntas ?? []).length) {
              for (const [i, h] of T.outline.hitos.entries()) {
                if (stopped()) break;
                const feed = working(`Capítulo ${i + 1} de ${T.outline.hitos.length}: ${h.titulo}`, true);
                await generateMilestone(h.id, feed);
              }
            }
            if (!stopped()) await releaseFolder(made.id);
          } catch (e) { const info = T.lastError?.message === e.message ? T.lastError : errInfo(e, 'Escribir la guía'); failed.set(made.id, info); }
        }
        location.hash = kindNow ? `#/estudio/${made.id}` : `#/trabajos/${made.id}`;
      } catch (e) { console.error(e); renderDraft(e); }
    } else if (form.dataset.edit) {
      const f = new FormData(form);
      const date = String(f.get('date') ?? ''); const time = String(f.get('time') ?? '');
      await busy(button, async () => {
        await setDoc(tRef(form.dataset.edit), { title: String(f.get('title')).trim().slice(0, 160), course: String(f.get('course') ?? '').trim().slice(0, 120), group: String(f.get('group') ?? '').trim().slice(0, 80), deadline: date ? `${date}${time ? `T${time}` : ''}` : '', updated: serverTimestamp() }, { merge: true });
        ctx.toast('Guardado.'); await renderList();
      }).catch(() => {});
    } else if (form.id === 'tj-join') {
      await busy(button, () => join(form)).catch(() => say('#tj-join-status', 'No se pudo entrar: el enlace no es válido o ya no está vigente.'));
    } else if (form.id === 'tj-repo') {
      const [owner, name] = String(new FormData(form).get('repo') ?? '').trim().split('/');
      await busy(button, async () => {
        await setDoc(tRef(T.id), owner && name ? { repo: { owner, name }, updated: serverTimestamp() } : { updated: serverTimestamp() }, { merge: true });
        T.repo = owner && name ? { owner, name } : null;
        repaint(); ctx.toast('Repositorio guardado.');
      }).catch(() => {});
    } else if (form.id === 'tj-token') {
      const v = String(new FormData(form).get('token') ?? '').trim();
      if (!(v.startsWith(PAT) || v.startsWith(CLASSIC)) || !/^[A-Za-z0-9_]{30,}$/.test(v)) { ctx.toast(`Eso no parece un token de GitHub (empieza con ${PAT}).`); return; }
      ai.setKey('github', v); repaint(); ctx.toast('Conectado, solo lectura.');
    }
  });
  root.addEventListener('change', async (ev) => {
    const el = ev.target;
    const kind = el.dataset?.tj;
    if (el.matches?.('[data-tj-graph]') && draft) { draft.prefs = { ...draft.prefs, alGrafo: el.checked }; saveDraft(); return; }
    if (el.matches?.('[data-tj-byo]') && el.files?.[0] && draft) {
      const file = el.files[0]; el.value = '';
      try {
        keepAnswer();
        const html = await file.text();
        if (!HG.looksHTML(html)) throw new Error(`«${file.name}» no parece una página HTML.`);
        const m = HG.metaOf(html, file.name);
        draft.course ||= m.course; draft.title ||= m.title;
        if (!draft.date && m.date) { draft.date = m.date; draft.time = m.time; }
        draft.byo = { name: file.name, html, found: { course: !!draft.course, title: !!m.title, date: !!draft.date }, topics: HG.mapOf(html, file.name).temas.filter((t) => !t.extra).length };
        draft.at = 0; renderDraft();
      } catch (e) { renderDraft(e?.message || String(e)); }
      return;
    }
    if (kind === 'u' || kind === 'd') {
      try { await toggle(kind, el.dataset.key, el.checked); repaint(); } catch (e) { el.checked = !el.checked; ctx.toast(ctx.explain(e)); }
    } else if (kind === 'mine') { onlyMine = el.checked; repaint(); }
    else if (el.name === 'files' && draft) { keepAnswer(); const list = [...el.files]; reading(); addFiles(list).then(() => renderDraft()); }
    else if (el.name === 'folder' && draft && el.files.length) { keepAnswer(); const list = [...el.files]; reading(); addFolderFiles(list, list[0].webkitRelativePath.split('/')[0]).then(() => renderDraft()); }
    else if (el.dataset?.tjUse) { ai.setChoice(el.dataset.tjUse, { provider: el.value, model: '', effort: '' }); keepAnswer(); renderDraft(); }
    else if (el.dataset?.tjCont !== undefined && T) { setCont(T.id, el.checked); el.closest('.tj-pick')?.classList.toggle('on', el.checked); }
    else if (el.dataset?.tjWatch !== undefined) { ai.setWatchTerminal(el.checked); el.closest(".tj-pick")?.classList.toggle("on", el.checked); }
    else if (el.dataset?.tjTemplate !== undefined) { keepTemplate(el.value); gRoot().querySelector('.tjg-app')?.setAttribute('data-template', el.value); }
    else if (el.dataset?.tjAccount !== undefined) { ai.setBridgeAccount(el.value); ctx.toast(`Claude Code usará ${accountName(el.value)}.`); if (draft) { keepAnswer(); renderDraft(); } else afterRunChoice(el); }
    else if (el.dataset?.tjWs !== undefined && (el.value === 'here' || el.value === 'pick')) { await lendFolder(el, el.value === 'here'); }
    else if (el.dataset?.tjWs !== undefined) { if (draft) { draft.workspace = el.value; renderDraft(); } else if (T) { keepFolder(T.id, el.value); afterRunChoice(el); } }
    else if (el.dataset?.tjMode) {
      try { await ai.changeBridgeFolder(el.dataset.tjMode, { mode: el.value }); ctx.toast(`Permiso cambiado: ${MODE_TEXT[el.value]}.`); } catch (e) { ctx.toast(e.message); }
      if (draft) { keepAnswer(); renderDraft(); } else repaint();
    }
    else if (el.dataset?.tj === 'share-git' && draft) { keepAnswer(); draft.prefs.share = el.value === 'none' ? 'each' : (['repo', 'newrepo'].includes(draft.prefs.share) ? draft.prefs.share : 'repo'); renderDraft(); }
    else if (el.dataset?.tj === 'share-repo' && draft) { keepAnswer(); draft.prefs.share = el.value; renderDraft(); }
    else if (el.name === 'vis' && el.closest('[data-share-form]')) {
      const f = el.closest('form');
      f.querySelectorAll('.tj-pick').forEach((x) => x.classList.toggle('on', x.contains(el)));
      f.querySelector('[data-share-warn]')?.toggleAttribute('hidden', el.value === 'private');
      f.querySelector('.tj-sharelink')?.toggleAttribute('hidden', el.value === 'private');
    }
    else if (el.dataset?.tjLinkrole !== undefined && draft) { const l = (draft.links ?? [])[Number(el.dataset.tjLinkrole)]; if (l) { l.role = el.value; saveDraft(); } }
    else if (el.dataset?.tjRole !== undefined && draft) { const f = draft.files[Number(el.dataset.tjRole)]; if (f) { draft.roles = { ...(draft.roles ?? {}), [`${f.name}|${f.size}`]: el.value }; saveDraft(); } }
    else if (el.dataset?.tjGraph !== undefined && draft) { keepAnswer(); draft.graph = el.checked; renderDraft(); }
    else if (el.dataset?.tjPref) { keepAnswer(); draft.prefs[el.dataset.tjPref] = el.type === 'checkbox' ? el.checked : el.value; renderDraft(); }
    else if (el.closest?.('[data-ai-pick]')) {
      const task = el.closest('[data-ai-pick]').dataset.aiPick; ai.setChoice(task, ai.picked(task, el.closest('[data-ai-pick]').parentElement ?? root));
      for (const box of document.querySelectorAll('#tjg-body [data-howrun]')) box.innerHTML = howRunHTML();
    }
  });
  // Files dropped on the question that asks for them.
  root.addEventListener('dragover', (ev) => { if (ev.target.closest?.('[data-tj-drop]')) { ev.preventDefault(); ev.target.closest('[data-tj-drop]').classList.add('over'); } });
  root.addEventListener('dragleave', (ev) => ev.target.closest?.('[data-tj-drop]')?.classList.remove('over'));
  root.addEventListener('drop', (ev) => {
    if (!ev.target.closest?.('[data-tj-drop]') || !draft) return;
    ev.preventDefault();
    keepAnswer();
    const entries = [...ev.dataTransfer.items ?? []].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const dirs = entries.filter((e) => e.isDirectory);
    if (!dirs.length) { const list = [...ev.dataTransfer.files]; reading(); addFiles(list).then(() => renderDraft()); return; }
    (async () => {
      reading();
      for (const e of entries.filter((x) => x.isFile)) await addFiles(await readEntry(e));
      for (const d of dirs) await addFolderFiles(await readEntry(d), d.name);
      renderDraft();
    })().catch((e) => renderDraft(e));
  });
  root.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-tj]');
    if (!b || b.tagName === 'INPUT') return;
    const kind = b.dataset.tj;
    if (kind === 'new') { startDraft(); return; }
    if (kind === 'study-new') { draft = newStudy(); renderDraft(); return; }
    if (kind === 'vis-set') {
      b.closest('details')?.removeAttribute('open');
      try { await shareGuide(b.dataset.id, b.dataset.v); ctx.toast(b.dataset.v === 'private' ? 'Ahora solo la ves tú.' : b.dataset.v === 'link' ? 'Lista: la lee quien tenga el enlace («Copiar el enlace» en ⋯).' : 'Lista: aparece para todos en Studium.'); await renderStudyList(); } catch (e) { ctx.toast(e?.message || ctx.explain(e)); }
      return;
    }
    if (kind === 'copy-link') { navigator.clipboard.writeText(b.dataset.text).then(() => ctx.toast('Enlace copiado.'), () => ctx.toast(b.dataset.text)); b.closest('details')?.removeAttribute('open'); return; }
    if (kind === 'clase-pick') {
      const x = draft.myClasses?.[Number(b.dataset.i)];
      if (!x) return;
      draft.course = x.name; draft.clase = { ...(draft.clase ?? {}), kind: x.kind, prof: x.prof ?? '', nrc: x.nrc ?? '', code: x.code ?? '' };
      saveDraft(); renderDraft(); return;
    }
    if (kind === 'discard') {
      // «Descartar»: nothing of this draft is kept. Asked once more, as deleting a draft from the list.
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = draft.tid ? '¿Descartar tus cambios? Pulsa otra vez' : '¿Descartarlo todo? Pulsa otra vez'; return; }
      clearTimeout(saving);
      const was = isStudy(draft); const tid = draft.tid;
      await dropDraft(draft.id);
      draft = null; markOpen('');
      ctx.toast(tid ? 'Descartaste los cambios: quedó como estaba.' : 'Descartado.');
      if (tid) { location.hash = `#/${was ? 'estudio' : 'trabajos'}/${tid}`; return; }
      if (was) { if (location.hash === '#/estudiar') renderStudyList(); else location.hash = '#/estudiar'; } else renderList();
      return;
    }
    if (kind === 'cancel') {
      markOpen('');
      keepAnswer();
      await saveDraftNow();
      const was = isStudy(draft);
      draft = null;
      ctx.toast(was ? 'Quedó en «Tus guías»: puedes retomarla cuando quieras.' : 'Quedó en tus borradores: puedes retomarlo cuando quieras.');
      if (was) { if (location.hash === '#/estudiar') renderStudyList(); else location.hash = '#/estudiar'; } else renderList();
      return;
    }
    if (kind === 'draft-resume') { const d = await getDraft(b.dataset.id); if (d) { draft = placed(d); renderDraft(); } return; }
    if (kind === 'draft-drop') {
      const card = b.closest('.tj-card');
      if (b.dataset.sure) { await dropDraft(b.dataset.id); await (root?.id === 'eg-body' ? renderStudyList() : renderList()); return; }
      b.dataset.sure = '1'; b.textContent = '¿Eliminar este borrador? Pulsa otra vez'; card?.classList.add('asking');
      return;
    }
    if (kind === 'back' && draft?.byo) { keepAnswer(); draft.byo = null; draft.at = draft.course ? 1 : 0; renderDraft(); return; }
    if (kind === 'back') { keepAnswer(); draft.at = Math.max(0, draft.at - 1); renderDraft(); return; }
    if (kind === 'skip') {
      const k = questionsOf(draft)[draft.at].key;
      if (k === 'deadline') { draft.date = ''; draft.time = ''; } else if (k === 'scope') { draft.prefs.scope = ''; draft.prefs.style = ''; } else if (k !== 'material') draft[k] = '';
      draft.at += 1; renderDraft(); return;
    }
    if (kind === 'count') { draft.parts = Number(b.dataset.n); draft.at += 1; renderDraft(); return; }
    if (kind === 'pair-guide') {
      const box = b.closest('.tj-howbridge')?.querySelector('[data-pair-box]');
      if (box) { box.hidden = false; box.innerHTML = bridgeSteps().replace('data-ai-pair>', 'data-tj="pair-code">'); }
      return;
    }
    if (kind === 'pair-code') {
      const code = b.closest('.tj-bridge')?.querySelector('[data-ai-pair-code]')?.value;
      await busy(b, async () => { if (await pairBridge(code)) { bridgeLive = { state: 'checking', at: 0 }; if (draft) { draft.pairing = false; renderDraft(); } else afterRunChoice(b); await watchBridge(true); } }).catch(() => {});
      return;
    }
    if (kind === 'answer' || kind === 'answer-skip') {
      const answers = kind === 'answer' ? T.outline.preguntas.map((q, i) => `${q.pregunta} → ${String(gRoot().querySelector(`[data-tj-answer="${i}"]`)?.value ?? '').trim() || '(sin respuesta)'}`).join('\n') : '(el grupo prefirió seguir sin responder)';
      await busy(b, async () => {
        T.prefs = { ...(T.prefs ?? {}), answers: answers.slice(0, 3000) };
        await setDoc(tRef(T.id), { prefs: T.prefs, updated: serverTimestamp() }, { merge: true });
        if (kind === 'answer') { say('#tj-answer-status', 'Tu IA rehace el esquema con tus respuestas…'); await generateOutline(); }
        repaint();
      }).catch((e) => say('#tj-answer-status', e.message));
      return;
    }
    if (kind === 'swarm') {
      try { localStorage.setItem(SWARM, swarmOn() ? 'off' : 'on'); } catch { /* this time only */ }
      const s = b.closest('[data-live]')?.querySelector('[data-live-swarm]');
      if (s) s.remove(); else b.closest('[data-live]')?.querySelector('.tj-live-head')?.insertAdjacentHTML('afterend', '<div class="tj-swarm" data-live-swarm><i class="core"></i></div>');
      b.textContent = swarmOn() ? 'Ocultar la animación' : 'Mostrar la animación';
      return;
    }
    if (kind === 'share') {
      const r = listRows.find((x) => x.id === b.dataset.id);
      cardExtra(b.dataset.id, '<p class="fine">Cargando tus amigos…</p>');
      cardExtra(b.dataset.id, await invitePanel(b.dataset.id, r?.title ?? 'el trabajo', b.dataset.code));
      return;
    }
    if (kind === 'invite-link') {
      const box = b.closest('.tj-invite');
      const link = inviteLink(box.dataset.tid, box.dataset.code);
      await navigator.clipboard.writeText(link).then(() => ctx.toast('Enlace copiado: pásalo solo a tu grupo.'), () => ctx.toast(`No pude copiarlo. El enlace: ${link}`));
      return;
    }
    if (kind === 'invite-copy') {
      const t = b.closest('.tj-invite').querySelector('[data-invite-text]');
      await navigator.clipboard.writeText(t.value).then(() => ctx.toast('Mensaje copiado: pégalo en el chat de tu grupo.'), () => { t.select(); ctx.toast('Selecciónalo y cópialo (Ctrl+C).'); });
      return;
    }
    if (kind === 'invite-close') { const box = b.closest('.tj-invite'); (box.closest('.tj-invite-pop') ?? box).remove(); return; }
    if (kind === 'invite-send') {
      const box = b.closest('.tj-invite');
      const picked = [...box.querySelectorAll('[data-tj-friend]:checked')];
      const status = box.querySelector('[data-invite-status]');
      if (!picked.length) { status.textContent = 'Marca a quién invitar.'; return; }
      await busy(b, async () => {
        const { done, failed } = await amigos.invite(picked.map((x) => x.value), { tid: box.dataset.tid, title: box.dataset.title, code: box.dataset.code });
        const names = (list) => picked.filter((x) => list.includes(x.value)).map((x) => x.dataset.name).join(', ');
        for (const x of picked) if (done.includes(x.value)) x.closest('label').remove();
        if (!box.querySelector('[data-tj-friend]')) { box.querySelector('.tj-friends')?.remove(); b.remove(); }
        status.textContent = `${done.length ? `Invitaste a ${names(done)}: lo verán en sus Trabajos.` : ''}${failed.length ? ` No pude invitar a ${names(failed)}: quizá ya no son amigos; recarga e inténtalo otra vez.` : ''}`;
      }).catch(() => { status.textContent = 'No se pudo invitar. Inténtalo otra vez.'; });
      return;
    }
    if (kind === 'inv-join') {
      await busy(b, async () => {
        const { tid, code } = b.dataset;
        await setDoc(tRef(tid, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() });
        await keepIds([...(await myIds()), tid]);
        await amigos.dropInvitation(tid).catch(() => {});
        T = null;
        location.hash = `#/trabajos/${tid}`;
      }).catch(() => ctx.toast('No se pudo entrar: quizá el trabajo se eliminó o cambió su invitación.'));
      return;
    }
    if (kind === 'inv-drop') { await busy(b, async () => { await amigos.dropInvitation(b.dataset.tid); await renderList(); }).catch(() => {}); return; }
    if (kind === 'edit-open') {
      const r = listRows.find((x) => x.id === b.dataset.id);
      const [date, time] = String(r.deadline ?? '').split('T');
      cardExtra(r.id, `<form class="tj-edit" data-edit="${esc(r.id)}"><label class="field"><span>Título</span><input name="title" maxlength="160" required value="${esc(r.title)}"></label>
        <label class="field"><span>Materia</span><input name="course" maxlength="120" value="${esc(r.course ?? '')}"></label>
        <label class="field"><span>Grupo</span><input name="group" maxlength="80" value="${esc(r.group ?? '')}"></label>
        <div class="tj-when"><label class="field"><span>Entrega</span><input type="date" name="date" value="${esc(date ?? '')}"></label><label class="field"><span>Hora</span><input type="time" name="time" value="${esc(time ?? '')}"></label></div>
        <div class="tj-wizard-nav"><button type="button" class="link" data-tj="extra-close">Cancelar</button><span></span><button class="button primary small" type="submit">Guardar</button></div></form>`);
      return;
    }
    if (kind === 'delete-ask' || kind === 'leave-ask') {
      const r = listRows.find((x) => x.id === b.dataset.id);
      cardExtra(r.id, kind === 'delete-ask'
        ? isStudy(r) ? `<p><b>¿Eliminar «${esc(r.title)}»?</b> Se borran la guía, lo que marcaste y su copia compartida, si la tiene. No se puede deshacer.</p><p><button type="button" class="button small red" data-tj="delete" data-id="${esc(r.id)}">Sí, eliminarla</button> <button type="button" class="link" data-tj="extra-close">No</button></p>`
        : `<p><b>¿Eliminar «${esc(r.title)}» para todo el grupo?</b> Se borran su guía, el reparto, el avance y el registro de uso de IA. No se puede deshacer.</p><p><button type="button" class="button small red" data-tj="delete" data-id="${esc(r.id)}">Sí, eliminarlo</button> <button type="button" class="link" data-tj="extra-close">No</button></p>`
        : `<p><b>¿Salir de «${esc(r.title)}»?</b> Tu parte queda libre; para volver necesitas otra vez el enlace.</p><p><button type="button" class="button small red" data-tj="leave-trabajo" data-id="${esc(r.id)}">Sí, salir</button> <button type="button" class="link" data-tj="extra-close">No</button></p>`);
      return;
    }
    if (kind === 'extra-close') { b.closest('[data-extra]').innerHTML = ''; return; }
    if (kind === 'delete' || kind === 'leave-trabajo') {
      const studyList = root?.id === 'eg-body';
      await busy(b, async () => { if (kind === 'delete') await deleteTrabajo(b.dataset.id); else await leaveTrabajo(b.dataset.id); ctx.toast(kind === 'delete' ? (studyList ? 'Guía eliminada.' : 'Trabajo eliminado.') : 'Saliste del trabajo.'); await (studyList ? renderStudyList() : renderList()); }).catch(() => {});
      return;
    }
    if (kind === 'bridge-recheck') {
      // In a guide: the live check redraws what depends on it; in the wizard, as before.
      if (document.querySelector('[data-bridge-state]')) {
        await busy(b, async () => { bridgeLive = { state: bridgeLive.state, at: 0 }; await watchBridge(true); for (const el of document.querySelectorAll('[data-bridge-state]')) el.innerHTML = bridgeStateHTML(); if (draft) { keepAnswer(); renderDraft(); } if (bridgeLive.state !== 'ok') ctx.toast('El puente todavía no está listo: arriba dice qué falta.'); }).catch(() => {});
        return;
      }
      await busy(b, async () => { await ai.bridgeStatus(); if (draft) { keepAnswer(); renderDraft(); } else repaint(); ctx.toast(ai.bridgeOld() ? 'Sigue abierta la versión anterior del puente.' : `Puente ${ai.bridgeOf()?.version} listo.`); }).catch(() => {});
      return;
    }
    if (kind === 'copy-cmd') { navigator.clipboard?.writeText(ai.bridgeCommand()).then(() => ctx.toast('Comando copiado: pégalo en una terminal, en la carpeta del puente.'), () => ctx.toast(ai.bridgeCommand())); return; }
    if (kind === 'use-way') { ai.setChoice('solution', { provider: b.dataset.way, model: '', effort: '' }); ctx.toast(`Ahora lo hace ${ai.WAYS[b.dataset.way]?.name ?? b.dataset.way}.`); afterRunChoice(b); return; }
    if (kind === 'folder-here' || kind === 'folder-pick') { await lendFolder(b, kind === 'folder-here'); return; }
    if (kind === 'ask-cancel') { await busy(b, async () => { const f = T.escritor; await setDoc(tRef(T.id), { escritor: '', updated: serverTimestamp() }, { merge: true }); await amigos.dropRequest(T.id, f).catch(() => {}); T.escritor = ''; repaint(); ctx.toast('Pedido cancelado.'); }).catch(() => {}); return; }
    if (kind === 'ask-accept') {
      await busy(b, async () => {
        const { tid, code } = b.dataset;
        if (!(await myIds()).includes(tid)) { await setDoc(tRef(tid, 'miembros', uid()), { name: await myName(), code, joined: serverTimestamp() }); await keepIds([...(await myIds()), tid]); }
        await amigos.dropRequest(tid).catch(() => {});
        T = null; location.hash = `#/trabajos/${tid}`;
      }).catch(() => ctx.toast('No se pudo abrir: quizá el trabajo se eliminó o canceló el pedido.'));
      return;
    }
    if (kind === 'ask-drop') { await busy(b, async () => { await amigos.dropRequest(b.dataset.tid); await renderList(); }).catch(() => {}); return; }
    if (kind === 'folder-forget') { if (!T) return; keepFolder(T.id, 'temp'); T.lastError = null; failed.delete(T.id); repaint(); ctx.toast('Tu IA trabajará solo con lo que trajiste, en una carpeta temporal.'); return; }
    if (kind === 'edit-questions') { await busy(b, () => draftFromTrabajo(b.dataset.at === 'ai' ? questionsOf(T).findIndex((x) => x.input === 'ai') : undefined)).catch(() => {}); return; }
    if (kind === 'folder-renew') {
      say('#tj-folder-status', '');
      const close = pickingNotice();
      await busy(b, async () => {
        const f = await ai.pickBridgeFolder('', { renew: b.dataset.id }).finally(close);
        if (draft) { keepAnswer(); draft.workspace = f.id; renderDraft(); } else repaint();
        ctx.toast(`Carpeta lista otra vez: ${f.name}.`);
      }).catch((e) => say('#tj-folder-status', e.message));
      return;
    }
    if (kind === 'folder-remove') {
      await busy(b, async () => { await ai.changeBridgeFolder(b.dataset.id, { remove: true }); if (draft) { if (draft.workspace === b.dataset.id) draft.workspace = 'temp'; keepAnswer(); renderDraft(); } else repaint(); }).catch(() => {});
      return;
    }
    if (kind === 'err-close') {
      const box = b.closest('.tj-error');
      // closing the error of writing the guide forgets it; an adjustment's error only goes away (its request stays in the tray)
      if (T && !draft && !b.closest('.tj-adjlive, .tj-traypanel')) { T.lastError = null; failed.delete(T.id); }
      box?.remove();
      return;
    }
    if (kind === 'err-explain') { await busy(b, () => explainError(b.closest('.tj-error'))).catch(() => {}); return; }
    if (kind === 'adj') { adjOpen(b.dataset.key); return; }
    if (kind === 'adj-collect') {
      // The answer kept for this request (in this browser or by the bridge); if neither has it, the panel searches
      // Claude Code's records.
      let got;
      try { got = await collectAdjust(); } catch (e) { if (/No encontré/.test(e.message)) { collectOpen(); return; } got = null; ctx.toast(e.message); return; }
      await busy(b, async () => {
        const { changed, notes, from, partial } = got;
        b.closest('.tj-error')?.remove();
        paintTray();
        repaint();
        lit(changed);
        ctx.toast(`Recogido de ${from} y aplicado: ${changed.map((x) => (x === 'esquema' ? 'la sección 0' : `el capítulo ${T.outline.hitos.findIndex((h) => h.id === x) + 1}`)).join(', ')}.${partial ? ` ${partial}` : ''}${notes.length ? ` ${notes.join(' ')}` : ''}`);
      }).catch(() => {});
      return;
    }
    if (kind === 'collect-open') { collectOpen(); return; }
    if (kind === 'fork') {
      await busy(b, async () => {
        const { id, study: st } = await forkGuide();
        ctx.toast('Hiciste tu copia: es privada y es tuya. Cámbiala o pídele a tu IA que la adapte; la original no cambia.');
        T = null;
        location.hash = st ? `#/estudio/${id}` : `#/trabajos/${id}`;
      }).catch(() => {});
      return;
    }
    if (kind === 'collect-close') { b.closest('.tj-adjpop')?.remove(); return; }
    if (kind === 'collect-apply') {
      await busy(b, async () => {
        const r = b.dataset.reply ? replyAsResult((await repliesOf(T.id)).find((x) => x.id === b.dataset.reply) ?? { r: {} }) : b.dataset.session ? await ai.bridgeRecover(b.dataset.session) : await ai.bridgeResult(b.dataset.result);
        if (!r || (!Object.keys(r.outputs ?? {}).length && !r.text)) throw new Error(b.dataset.reply ? 'Esa respuesta ya no está guardada en este navegador.' : 'El puente ya no tiene esos archivos.');
        const { changed, notes } = await adoptAdjust(r);
        const p = pendingOf(T.id);
        if (p?.list) adjKeep(adjList().filter((c) => !p.list.some((x) => x.at === c.at)));
        forgetPending(T.id);
        b.closest('.tj-adjpop')?.remove();
        paintTray();
        repaint();
        lit(changed);
        ctx.toast(`Recogido y aplicado: ${changed.map((x) => (x === 'esquema' ? 'la sección 0' : `el capítulo ${T.outline.hitos.findIndex((h) => h.id === x) + 1}`)).join(', ')}.${undo ? ' Si no era esto, «Deshacer el último ajuste».' : ''}${notes.length ? ` ${notes.join(' ')}` : ''}`);
      }).catch(() => {});
      return;
    }
    if (kind === 'adj-pend-forget') { forgetPending(T.id); paintTray(); return; }
    if (kind === 'adj-close') { b.closest('.tj-adjpop')?.remove(); return; }
    if (kind === 'tray-open' || kind === 'tray-close') { const pnl = gRoot().querySelector('.tj-traypanel'); if (pnl) pnl.hidden = kind === 'tray-close'; return; }
    if (kind === 'adj-drop') { const l = adjList(); l.splice(Number(b.dataset.i), 1); adjKeep(l); const pnl = gRoot().querySelector('.tj-traypanel'); if (pnl && l.length) pnl.hidden = false; return; }
    if (kind === 'adj-clear') { adjKeep([]); return; }
    if (kind === 'adj-undo') { await busy(b, async () => { await undoAdjust(); repaint(); ctx.toast('Volvió como estaba antes del último ajuste.'); }).catch((e) => ctx.toast(e.message)); return; }
    if (kind === 'adj-apply') { await runAdjust(adjList(), b); return; }
    if (kind === 'fc-flip' || kind === 'fc-ok' || kind === 'fc-no' || kind === 'fc-deal') { flashDo(kind.slice(3)); return; }
    if (kind === 'stop') {
      if (ctl && !ctl.signal.aborted) { ctl.abort(); b.disabled = true; b.textContent = 'Deteniendo…'; ctx.toast('Detenido. Tu IA se detuvo en tu computadora.'); }
      return;
    }
    if (kind === 'all-ways') { document.getElementById('tj-ways')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (kind === 'pair-here') { keepAnswer(); draft.pairing = true; renderDraft(); return; }
    if (kind === 'drop-all') { keepAnswer(); draft.files = []; draft.broughtFolder = ''; draft.folderNote = ''; renderDraft(); return; }
    if (kind === 'drop-file') { keepAnswer(); draft.files.splice(Number(b.dataset.i), 1); renderDraft(); return; }
    if (kind === 'connect') { if (draft) keepAnswer(); await connectWay(b.dataset.vendor, !!b.dataset.bridge); return; }
    if (kind === 'paste') { draft.pasting = true; renderDraft(); return; }
    if (kind === 'src-link') { keepAnswer(); draft.addLink = true; renderDraft(); root.querySelector('input[name="link"]')?.focus(); return; }
    if (kind === 'src-link-add') {
      const v = String(root.querySelector('input[name="link"]')?.value ?? '').trim();
      if (!linkOk(v)) { say('#tj-src-status', 'Ese enlace no parece una dirección web: pégalo entero, con https://'); return; }
      keepAnswer(); // adds it
      if (!(draft.links ?? []).some((l) => l.url === v)) draft.links = [...(draft.links ?? []), { url: v, role: 'contexto' }].slice(0, 10);
      draft.addLink = false; renderDraft(); return;
    }
    if (kind === 'src-link-off') { keepAnswer(); draft.links = (draft.links ?? []).filter((_, i) => i !== Number(b.dataset.i)); renderDraft(); return; }
    if (kind === 'src-folder-off') { keepAnswer(); draft.workspace = 'temp'; renderDraft(); return; }
    if (kind === 'src-folder') {
      keepAnswer();
      if (!ai.bridgeOf()?.token || bridgeLive.state !== 'ok') { draft.srcBridge = true; bridgeLive = { state: bridgeLive.state, at: 0 }; renderDraft(); kickBridge(); if (bridgeLive.state !== 'ok') return; }
      draft.srcBridge = false;
      say('#tj-src-status', 'Elige la carpeta en la ventana de tu computadora…');
      await lendFolder(b, false);
      return;
    }
    if (kind === 'jump') { ev.preventDefault(); const el = document.getElementById(b.getAttribute('href').slice(1)); if (el) { const sc = scroller(); sc.scrollTo({ top: el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 56, behavior: 'smooth' }); } return; }
    if (kind === 'share-open') {
      const open = gRoot().querySelector('.tj-sharepop');
      if (open) { open.remove(); return; }
      const pop = document.createElement('div');
      pop.className = 'tj-sharepop';
      pop.innerHTML = sharePanel();
      gRoot().querySelector('.tjg-app')?.append(pop);
      return;
    }
    if (kind === 'share-close') { b.closest('.tj-sharepop')?.remove(); return; }
    if (kind === 'share-copy') { const v = b.closest('form').querySelector('.tj-sharelink input').value; await navigator.clipboard.writeText(v).then(() => ctx.toast('Enlace copiado.'), () => ctx.toast(`No pude copiarlo. El enlace: ${v}`)); return; }
    if (kind === 'cal-add') {
      const [date, time = ''] = String(T.deadline ?? '').split('T');
      if (!date) return;
      prefs.set({ deadlines: [...prefs.get().deadlines, { id: Math.random().toString(36).slice(2, 10), kind: 'examen', text: String(T.title).slice(0, 100), date, ...(time ? { time: time.slice(0, 5) } : {}), ...(T.course ? { course: String(T.course).slice(0, 80) } : {}), guide: T.id }] });
      repaint(); ctx.toast('Agregada a tu calendario. Si cambias la fecha ahí, la guía la sigue.');
      return;
    }
    if (kind === 'es-go') {
      const fig = b.closest('figure.escena'); const e = fig && scenes.get(fig.dataset.escena);
      if (!e) return;
      const key = fig.dataset.escena;
      if (b.dataset.go === 'play') {
        if (fig.dataset.playing) { clearInterval(Number(fig.dataset.playing)); delete fig.dataset.playing; b.textContent = '▶ Reproducir'; return; }
        let i = -1; b.textContent = 'Pausa';
        const t = setInterval(() => { i += 1; if (i >= e.pasos.length || !fig.isConnected) { clearInterval(t); delete fig.dataset.playing; b.textContent = '▶ Reproducir'; return; } sceneAt.set(key, i); escenaShow(fig, e, i); }, 2600);
        fig.dataset.playing = String(t);
        return;
      }
      const i = Math.max(-1, Math.min(e.pasos.length - 1, (sceneAt.get(key) ?? -1) + Number(b.dataset.go)));
      sceneAt.set(key, i); escenaShow(fig, e, i);
      return;
    }
    if (kind === 'walk') { const fig = b.closest('figure.walk'); if (fig) walkGo(fig, b.dataset.go); return; }
    if (kind === 'figure') {
      const open = gRoot().querySelector('.tj-figpop');
      if (open) { open.remove(); return; }
      const pop = document.createElement('div');
      pop.className = 'tj-figpop';
      pop.innerHTML = `<div class="tj-figcard"><div class="tj-fighead"><b>La gráfica general</b><button type="button" class="ask" data-tj="figure">Cerrar</button></div>${T.outline.escena ? sceneHTML('e-pop', T.outline.escena) : `<figure class="diagram"><pre class="mermaid">${esc(T.outline.diagrama)}</pre></figure>`}</div>`;
      gRoot().querySelector('.tjg-app')?.append(pop);
      drawDiagrams();
      const pf = pop.querySelector('figure.escena'); if (pf && scenes.get('e-pop')) escenaShow(pf, scenes.get('e-pop'), -1);
      return;
    }
    if (kind === 'theme') {
      const app = gRoot().querySelector('.tjg-app');
      app.dataset.theme = app.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME, app.dataset.theme); } catch { /* this time only */ }
      b.textContent = app.dataset.theme === 'dark' ? 'Claro' : 'Oscuro';
      return;
    }
    if (kind === 'ask') { await ask(b.dataset.key, b.dataset.label); return; }
    if (kind === 'copy') { await navigator.clipboard.writeText(b.dataset.text).then(() => ctx.toast('Copiado.'), () => ctx.toast('No se pudo copiar.')); return; }
    if (kind === 'invite') {
      // From the sharing panel: it closes, and the invitation opens under the guide's header.
      if (b.closest('.tj-sharepop')) b.closest('.tj-sharepop').remove();
      // From the book's «Compartir» (estudio.js): its window closes and the invitation opens under the book's bar.
      const book = b.closest('.lb-app');
      b.closest('.lb-more')?.removeAttribute('open');
      b.closest('.lb-sharepop')?.remove();
      const head = book?.querySelector('.lb-top') ?? b.closest('header') ?? gRoot().querySelector('header');
      const open = gRoot().querySelector('.tj-invite');
      if (open) { open.remove(); return; }
      await busy(b, async () => head.insertAdjacentHTML('afterend', `<div class="tj-invite-pop">${await invitePanel(T.id, T.title, T.code)}</div>`)).catch(() => {});
      return;
    }
    if (kind === 'take') { await busy(b, async () => { await setDoc(tRef(T.id, 'partes', b.dataset.part), { uid: uid(), at: serverTimestamp() }); T.taken[b.dataset.part] = uid(); repaint(); }).catch(() => ctx.toast('Esa parte ya la tomó alguien.')); return; }
    if (kind === 'leave') { const L = myPart(); await busy(b, async () => { await deleteDoc(tRef(T.id, 'partes', L)); delete T.taken[L]; repaint(); }).catch(() => {}); return; }
    if (kind === 'outline') {
      if (usesFolder() && (await folderStateNow(folderOf(T.id))) === 'gone') { repaint(); gRoot().querySelector('.tj-gone')?.scrollIntoView({ block: 'center' }); return; }
      const box = b.closest('.card') ?? gRoot();
      box.insertAdjacentHTML('beforeend', liveHTML('Tu IA está armando la guía'));
      startWork(); await busy(b, async () => { let files = await filesOf(T.id); if (!files.length && T.escritor === uid()) files = await remoteFiles(T.id); if (wholeAtOnce()) { await generateWhole(files, liveFeed(box)); await releaseFolder(T.id); } else await generateOutline(files, liveFeed(box)); repaint(); }).catch(() => repaint());
      return;
    }
    if (kind === 'gen-all') { await busy(b, () => writeAll(b)).catch((e) => { const box = b.closest('.card') ?? gRoot(); box.querySelector('[data-live]')?.remove(); box.querySelector('.tj-error')?.remove(); box.insertAdjacentHTML('beforeend', errorBox(errInfo(e, 'Escribir los capítulos'), 'gen-all')); }); return; }
    if (kind === 'gen') {
      const status = (t) => { const el = gRoot().querySelector(`[data-status="${b.dataset.hito}"]`); if (el) el.textContent = t; };
      const box = b.closest('.card, section') ?? gRoot();
      box.insertAdjacentHTML('beforeend', liveHTML('Tu IA escribe este capítulo, con cada línea explicada'));
      startWork(); await busy(b, async () => { await generateMilestone(b.dataset.hito, liveFeed(box)); repaint(); }).catch((e) => { status(''); box.querySelector('[data-live]')?.remove(); box.querySelector('.tj-error')?.remove(); box.insertAdjacentHTML('beforeend', errorBox(errInfo(e, 'Escribir este capítulo'))); });
      return;
    }
    if (kind === 'check-gh') { await busy(b, checkGitHub).catch((e) => say('#tj-gh-status', e.message)); return; }
    if (kind === 'forget-token') { ai.setKey('github', ''); repaint(); return; }
    // Taking the guide out (his words, 2026-11-30); a trabajo that asked for it carries the citation of AI use at the end.
    if (kind === 'export-html' && T) {
      b.closest('details')?.removeAttribute('open');
      const cite = !study() && T.prefs?.cite !== 'no' ? `<section class="sec"><h2>Uso de inteligencia artificial</h2><pre style="white-space:pre-wrap;font:14px/1.5 var(--body)">${esc(citation())}</pre></section>` : '';
      await exportHTML({ root: gRoot().querySelector('.tjg-app'), title: `${T.title}${T.course ? ` · ${T.course}` : ''}`, extra: cite });
      return;
    }
    if (kind === 'export-pdf' && T) { b.closest('details')?.removeAttribute('open'); exportPDF(gRoot().querySelector('.tjg-app')); return; }
    if (kind === 'cite') { download(`uso-de-ia-${T.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.md`, citation()); }
  });
}

export function mountTrabajos(context) {
  ctx = context;
  root = $('#tj-body');
  wire(root);
  wire($('#eg-body'));
  wire($('#tjg-body'));
  wireReunion($('#tjg-body'), (t) => ctx.toast(t));
  $('#view-trabajo').addEventListener('scroll', () => requestAnimationFrame(markChapter), { passive: true });
}

export async function renderTrabajos(arg = []) {
  if (arg[0] === 'unirse' && arg[1] && arg[2]) {
    const ids = await myIds();
    if (ids.includes(arg[1])) { location.hash = `#/trabajos/${arg[1]}`; return; }
    return renderJoin(arg[1], arg[2]);
  }
  if (arg[0]) return openTrabajo(arg[0]);
  T = null;
  root = $('#tj-body');
  if (isStudy(draft)) draft = null; // kept in «Tus guías»
  if (!draft) draft = await reopen(false);
  if (draft) return renderDraft();
  return renderList();
}

// Guías made public in Studium (study guides and trabajos' guides), under «Tus guías».
export async function publicShelf(el) {
  if (!el || !uid()) return;
  const snap = await getDocs(query(collection(db, 'publicas'), where('visibility', '==', 'public'), limit(60))).catch(() => null);
  const rows = (snap?.docs ?? []).map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updated?.seconds ?? 0) - (a.updated?.seconds ?? 0));
  if (!rows.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<h2 class="tj-sub">Compartidas en Studium</h2><div class="tj-cards">${rows.map((r) => `<div class="tj-card glass">
      <a class="tj-card-main" href="#/${r.kind === 'estudio' ? 'estudio' : 'trabajos'}/${esc(r.id)}"><b class="no-i18n">${esc(r.title)}</b><span class="fine"><span class="no-i18n">${esc(r.course ?? '')}</span> · ${r.kind === 'estudio' ? 'guía de estudio' : 'guía de solución'}${r.ownerName ? ` · <span class="no-i18n">${esc(r.ownerName)}</span>` : ''}</span></a></div>`).join('')}</div>`;
}

/* ---------- «Estudiar»: a study guide, with this same engine ---------- */
// #/estudiar/guia: the questions of a new guide (or the one being answered); #/estudiar/guia/<course>: a new one for
// that course (links from the graph); #/estudio/<id>: the guide, in its own environment.
// #/estudiar: the list, as Trabajos' — a title, «Empezar una guía nueva», the drafts, «Tus guías» with the same ⋯ menu,
// and the guides shared in Studium; the questions show here when a guide is being answered (as in Trabajos).
export async function renderStudyHome() {
  T = null;
  root = $('#eg-body');
  if (!draft) draft = await reopen(true);
  if (isStudy(draft)) { const shown = root.querySelector('#tj-wizard'); if (shown && shown.dataset.d === draft.id && Number(shown.dataset.at) === draft.at) return; renderDraft(); return; }
  return renderStudyList();
}
async function renderStudyList() {
  root.innerHTML = '<p class="status">Cargando…</p>';
  const [drafts, ids] = await Promise.all([listDrafts('estudio'), myIds()]);
  const rows = (await Promise.all(ids.map((id) => getDoc(tRef(id)).then((x) => (x.exists() ? { id, ...x.data() } : null)).catch(() => null))))
    .filter((r) => r && isStudy(r) && r.owner === uid()).sort((a, b) => (b.updated?.seconds ?? 0) - (a.updated?.seconds ?? 0));
  // Guides other students made public (their own appear once, in «Tus guías»; his words, 2026-11-28: the split into
  // shared and not shared, the layout and the missing information were confusing).
  const others = await getDocs(query(collection(db, 'publicas'), where('visibility', '==', 'public'), limit(60)))
    .then((q) => q.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.kind === 'estudio' && r.owner !== uid() && !ids.includes(r.id))).catch(() => []);
  const topics = await Promise.all(rows.map((r) => (r.outline ? unpack(r.outline).then((s) => JSON.parse(s)?.hitos?.length ?? 0).catch(() => 0) : 0)));
  // One list: drafts and guides, by the day of their evaluation (the next first; then those without a day; then the
  // ones already past, at the end and quieter).
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dayOf = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00`) : null);
  const items = [
    ...drafts.map((d) => ({ draft: d, title: d.title || (d.course ? `Guía de ${d.course}` : 'Guía sin nombre'), course: d.course ?? '', day: dayOf(d.date) })),
    ...rows.map((r, i) => ({ row: r, title: r.title, course: r.course ?? '', day: dayOf(r.deadline), topics: topics[i] })),
  ];
  const rank = (x) => (!x.day ? 1 : x.day < today ? 2 : 0);
  items.sort((a, b) => rank(a) - rank(b) || (a.day && b.day ? (rank(a) === 2 ? b.day - a.day : a.day - b.day) : 0));
  const dateBox = (day) => {
    if (!day) return '<div class="es-day none" aria-hidden="true"><b>—</b><small>sin fecha</small></div>';
    return `<div class="es-day"><b>${day.getDate()}</b><small>${esc(day.toLocaleDateString('es', { month: 'short' }).replace('.', ''))}</small></div>`;
  };
  const whenText = (day) => {
    if (!day) return 'Sin fecha de evaluación.';
    const n = Math.round((day - today) / 86400000);
    const long = day.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', ...(day.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
    return n < 0 ? `La evaluación fue el ${long}.` : n === 0 ? '<b>La evaluación es hoy.</b>' : n === 1 ? '<b>La evaluación es mañana.</b>' : `Evaluación el ${long}, <b>en ${n} días</b>.`;
  };
  const VIS_TEXT = { private: 'Privada: solo tú la ves.', link: 'La lee quien tenga el enlace.', public: 'Pública: otros estudiantes la ven en Studium.' };
  const savedAt = (t) => new Date(t).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const card = (x) => {
    const past = x.day && x.day < today;
    if (x.draft) {
      const d = x.draft;
      return `<div class="tj-card tj-draft es-row glass ${past ? 'past' : ''}" data-id="${esc(d.id)}">${dateBox(x.day)}
        <div class="es-main"><b class="no-i18n">${esc(x.title)}</b><span class="es-course no-i18n">${esc(x.course)}</span>
          <p class="es-state"><span class="es-tag draft">Sin terminar</span> Te quedaste en «${esc(questionsOf(d)[d.at]?.ask ?? '')}»${d.files?.length ? `, con ${d.files.length} ${d.files.length === 1 ? 'archivo' : 'archivos'}` : ''}. Guardada el ${esc(savedAt(d.saved))}.</p>
          <p class="es-when">${whenText(x.day)}</p></div>
        <div class="es-act"><button type="button" class="button primary small" data-tj="draft-resume" data-id="${esc(d.id)}">Seguir</button><button type="button" class="link danger" data-tj="draft-drop" data-id="${esc(d.id)}">Eliminar</button></div></div>`;
    }
    const r = x.row;
    const state = r.outline ? `<span class="es-tag ok">Lista</span> ${x.topics ? `${x.topics} ${x.topics === 1 ? 'tema' : 'temas'} para estudiar.` : 'Escrita por tu IA.'}` : `<span class="es-tag todo">Sin escribir</span> ${r.prefs?.sinMaterial ? 'Sin material: tu IA la escribe con lo que sabe del tema.' : 'Tiene tu material; falta que tu IA la escriba.'}`;
    return `<div class="tj-card es-row glass ${past ? 'past' : ''}" data-id="${esc(r.id)}">${dateBox(x.day)}
        <a class="es-main" href="#/estudio/${esc(r.id)}"><b class="no-i18n">${esc(x.title)}</b><span class="es-course no-i18n">${esc(x.course)}</span>
          <p class="es-state">${state} <span class="es-vis">${VIS_TEXT[visOf(r)] ?? ''}</span></p>
          <p class="es-when">${whenText(x.day)}</p></a>
        <div class="es-act"><a class="button ${r.outline ? 'ghost' : 'primary'} small" href="#/estudio/${esc(r.id)}">${r.outline ? 'Estudiar' : 'Escribirla'}</a>
          <details class="tj-menu"><summary aria-label="Más opciones de ${esc(r.title)}">⋯</summary><div class="tj-menu-list glass">
            <a href="#/estudio/${esc(r.id)}">Abrir la guía</a>
            ${r.outline ? `<span class="tj-menu-note">Quién la ve:</span>${[['private', '🔒 Solo tú'], ['link', '🔗 Con el enlace'], ['public', '🌐 Todo Studium']].map(([v, n]) => `<button type="button" data-tj="vis-set" data-id="${esc(r.id)}" data-v="${v}" aria-pressed="${visOf(r) === v}" class="${visOf(r) === v ? 'on' : ''}">${n}${visOf(r) === v ? ' ✓' : ''}</button>`).join('')}${visOf(r) !== 'private' ? `<button type="button" data-tj="copy-link" data-text="${esc(guideLink(r.id))}">Copiar el enlace</button>` : ''}` : '<span class="tj-menu-note">Se puede compartir cuando esté escrita.</span>'}
            <button type="button" class="danger" data-tj="delete-ask" data-id="${esc(r.id)}">Eliminar…</button>
          </div></details></div>
        <div class="tj-card-extra" data-extra></div></div>`;
  };
  const pastFrom = items.findIndex((x) => rank(x) === 2);
  root.innerHTML = `<div class="page-head"><h1>Estudiar</h1><button type="button" class="button primary" data-tj="study-new">Empezar una guía nueva</button></div>
    <p class="lede-small tj-lede">Prepara una evaluación con una guía de estudio: tu IA lee tu material y la escribe tema por tema, con ejemplos y preguntas como las del examen.</p>
    <h2 class="tj-sub">Tus guías</h2>
    ${items.length ? `<div class="es-list">${items.map((x, i) => `${i === pastFrom && i > 0 ? '<h3 class="es-past-head">Evaluaciones que ya pasaron</h3>' : ''}${card(x)}`).join('')}</div>`
      : '<div class="es-empty glass"><p><b>Todavía no tienes guías de estudio.</b> Empieza una con «Empezar una guía nueva»: dices qué evaluación preparas, traes tu material y tu IA la escribe.</p></div>'}
    ${others.length ? `<h2 class="tj-sub">De otros estudiantes</h2>
      <p class="fine es-others-lede">Guías de estudio que otros hicieron públicas. Puedes leerlas y hacer tu propia copia.</p>
      <div class="es-others">${others.map((r) => `<a class="es-other glass" href="#/estudio/${esc(r.id)}"><b class="no-i18n">${esc(r.title)}</b><span class="no-i18n">${esc(r.course ?? '')}</span><small>${r.ownerName ? `de <span class="no-i18n">${esc(r.ownerName)}</span>` : ''}${r.deadline ? `${r.ownerName ? ' · ' : ''}para el ${esc(dayOf(r.deadline).toLocaleDateString('es', { day: 'numeric', month: 'short' }))}` : ''}</small></a>`).join('')}</div>` : ''}
    <p class="fine tj-more-links">También en Estudiar: <a href="#/estudiar/escritorio">Tu escritorio</a>, todo el material de tus materias ordenado en carpetas; y las <a href="#/guias">guías de la comunidad</a>.</p>`;
  listRows = rows;
}
export async function renderStudy(arg = []) {
  T = null;
  root = $('#eg-body');
  // A course by its graph id (course:…) or by its name.
  const given = String(arg[0] ?? '');
  const named = given ? graphOf?.nameOf?.(given) ?? given.replace(/^course:/, '') : '';
  if (!isStudy(draft)) draft = await reopen(true) ?? draft;
  if (!isStudy(draft) || (named && draft.course !== named && draft.at > 0)) draft = newStudy({ course: named });
  if (named && !draft.course) { draft.course = named; draft.at = 1; }
  // The route may run twice while the page loads: the questions already on screen are not drawn again under the
  // person's fingers (a click on the replaced screen was lost).
  const shown = root.querySelector('#tj-wizard');
  if (shown && shown.dataset.d === draft.id && Number(shown.dataset.at) === draft.at) return;
  renderDraft();
}
export const openStudy = (id) => openTrabajo(id);
// From the graph: a guide of a route's concepts (mapui.js).
export function presetStudy(preset) {
  draft = newStudy(preset);
  draft.at = draft.course ? 1 : 0;
  saveDraft();
}
// «Tus guías», on top of Guías: the guides being answered and the ones made, each one tap from going on.
export async function studyShelf(el) {
  if (!el || !uid()) return;
  const [drafts, ids] = await Promise.all([listDrafts('estudio'), myIds()]);
  const rows = (await Promise.all(ids.map((id) => getDoc(tRef(id)).then((x) => (x.exists() ? { id, ...x.data() } : null)).catch(() => null))))
    .filter((r) => r && isStudy(r) && r.owner === uid());
  if (!drafts.length && !rows.length) { el.hidden = true; el.innerHTML = ''; return; }
  const when = (t) => new Date(t).toLocaleString('es', { day: 'numeric', month: 'short' });
  const date = (d) => (d ? new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '');
  el.hidden = false;
  el.innerHTML = `<h2 class="tj-sub">Tus guías</h2><div class="tj-cards">
    ${rows.map((r) => `<div class="tj-card glass" data-id="${esc(r.id)}">
        <a class="tj-card-main" href="#/estudio/${esc(r.id)}"><b class="no-i18n">${esc(r.title)}</b><span class="fine"><span class="no-i18n">${esc(r.course ?? '')}</span>${r.deadline ? ` · ${esc(date(r.deadline))}` : ''}${r.outline ? '' : ' · <b>sin escribir</b>'}</span></a>
        <details class="tj-menu"><summary aria-label="Más opciones de ${esc(r.title)}">⋯</summary><div class="tj-menu-list glass">
          <a href="#/estudio/${esc(r.id)}">Abrir la guía</a>
          <span class="tj-menu-note">${visOf(r) === 'private' ? 'Solo la ves <b>tú</b>.' : visOf(r) === 'link' ? 'La lee <b>quien tenga el enlace</b>.' : '<b>Pública</b> en Guías.'} Cámbialo en la guía, arriba.</span>
          <button type="button" class="danger" data-eg="delete-ask" data-id="${esc(r.id)}" data-title="${esc(r.title)}">Eliminar…</button>
        </div></details><div class="tj-card-extra" data-extra></div></div>`).join('')}
    ${drafts.map((d) => `<div class="tj-card tj-draft glass" data-id="${esc(d.id)}">
        <div class="tj-card-main"><b>${esc(d.title || (d.course ? `Guía de ${d.course}` : 'Guía sin nombre'))}</b><span class="fine">Sin terminar · te quedaste en «${esc(questionsOf(d)[d.at]?.ask ?? '')}» · ${esc(when(d.saved))}</span></div>
        <p class="tj-draft-act"><button type="button" class="button primary small" data-eg="resume" data-id="${esc(d.id)}">Seguir</button> <button type="button" class="link danger" data-eg="drop" data-id="${esc(d.id)}">Eliminar</button></p></div>`).join('')}
  </div>`;
  if (el.dataset.wired) return;
  el.dataset.wired = '1';
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-eg]');
    if (!b) return;
    const card = b.closest('.tj-card');
    const extra = card?.querySelector('[data-extra]');
    const { eg, id } = b.dataset;
    if (eg === 'resume') { const d = await getDraft(id); if (d) { draft = placed(d); location.hash = '#/estudiar/guia'; } return; }
    if (eg === 'drop') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '¿Eliminarla? Pulsa otra vez'; return; }
      await dropDraft(id); await studyShelf(el); return;
    }
    if (eg === 'delete-ask') {
      card.querySelector('.tj-menu').open = false;
      extra.innerHTML = `<p><b>¿Eliminar «${esc(b.dataset.title)}»?</b> Se borran la guía y lo que marcaste. No se puede deshacer.</p><p><button type="button" class="button small red" data-eg="delete" data-id="${esc(id)}">Sí, eliminarla</button> <button type="button" class="link" data-eg="close">No</button></p>`;
      return;
    }
    if (eg === 'close') { extra.innerHTML = ''; return; }
    if (eg === 'delete') {
      await busy(b, async () => { await deleteTrabajo(id); ctx?.toast?.('Guía eliminada.'); await studyShelf(el); }).catch(() => {});
    }
  });
}
