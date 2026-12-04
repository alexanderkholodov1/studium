// Studium's data: Firebase sign-in, and in Firestore (see firestore.rules) the guides and contributions, the person's own
// profile, the thanks students give to guides and what they know about their professors.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-app.js';
import { getAuth, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, collection, query, where, getDocs, doc, getDoc, setDoc, deleteDoc, writeBatch,
  serverTimestamp, Bytes, increment, Timestamp,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { firebaseConfig } from './config.js';
import { keyOf } from './themes.js';
import { looseKey } from './standard.js';
import { packJSON, readPack, slices, join, buildId, merge } from './packs.js';
import { cleanStored } from './prompts.js';
import { cache } from './cache.js';

// The test project studium-beta, when the development server gives it (tools/dev.mjs --beta); production never does.
export const onBeta = !!globalThis.STUDIUM_PROJECT?.projectId;
export const app = initializeApp(onBeta ? globalThis.STUDIUM_PROJECT : firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = 'es';
export const db = getFirestore(app);
// Local development against the Firebase emulators, when the development server (tools/dev.mjs) asks for them.
const emulators = globalThis.STUDIUM_EMULATORS;
if (emulators) {
  connectAuthEmulator(auth, `http://127.0.0.1:${emulators.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', emulators.firestore);
}

// A Firestore document holds at most 1 MiB; this leaves room for the other fields.
export const LIMIT = 900_000;

export async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function gunzip(bytes) {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
const millis = (value) => (value?.toMillis ? value.toMillis() : (value ? Date.parse(value) || 0 : 0));

function entryOf(snap) {
  const d = snap.data();
  return {
    id: snap.id, type: 'guide', topics: [], concepts: [], anchors: [], visibility: 'public', ...d,
    updated: millis(d.updated ?? d.updatedAt),
  };
}
async function contributionOf(snap) {
  const d = snap.data();
  let body = {};
  try { body = JSON.parse(await gunzip(d.body.toUint8Array())); } catch { /* an unreadable body adds nothing to the map */ }
  // Cleaned on reading, never trusted as stored (prompts.js cleanStored).
  return { id: snap.id, type: 'contribution', visibility: 'public', ...d, body: undefined, data: cleanStored(d.kind, body), updated: millis(d.updated) };
}

// The public contributions. With packs (see packs.js): the last pack, kept in this browser until a newer one exists,
// plus what was published after it, minus what was removed after it. Without packs, or when the database cannot
// answer the query for what is newer (its index is still being built), every public contribution, one read each.
const visible = where('visibility', '==', 'public');
async function loadContributions() {
  let packed = null;
  try {
    const index = await getDoc(doc(db, 'packs', 'index'));
    if (index.exists()) {
      const { build, parts, at } = index.data();
      const kept = await cache.get('pack');
      let items = kept?.build === build ? kept.items : null;
      if (!items) {
        const docs = await Promise.all(Array.from({ length: parts }, (_, i) => getDoc(doc(db, 'packs', `${build}-${i}`))));
        if (docs.every((d) => d.exists())) {
          items = parts ? readPack(await gunzip(join(docs.map((d) => d.data().data.toUint8Array())))) : [];
          cache.set('pack', { build, items });
        }
      }
      if (items) packed = { items, at };
    }
  } catch { packed = null; }
  if (packed) {
    try {
      const [fresh, gone] = await Promise.all([
        getDocs(query(collection(db, 'contributions'), visible, where('updated', '>', packed.at))),
        getDocs(query(collection(db, 'removed'), where('at', '>', packed.at))),
      ]);
      const removed = new Map(gone.docs.map((d) => [d.id, millis(d.data().at)]));
      return merge(packed.items, await Promise.all(fresh.docs.map(contributionOf)), removed);
    } catch { /* read them all, below */ }
  }
  const all = await getDocs(query(collection(db, 'contributions'), visible));
  return Promise.all(all.docs.map(contributionOf));
}

// Everything public, plus the account's own private guides and contributions.
export async function loadAll(uid) {
  const [cat, contributions, own, src] = await Promise.all([
    getDocs(query(collection(db, 'catalog'), visible)),
    loadContributions(),
    uid ? getDocs(query(collection(db, 'owners'), where('uid', '==', uid))) : null,
    getDocs(collection(db, 'sources')),
  ]);
  const sources = src.docs.map((d) => ({ id: d.id, order: 0, ...d.data() })).sort((a, b) => a.order - b.order);
  const catalog = cat.docs.map(entryOf);
  const mine = new Set(own?.docs.map((d) => d.id) ?? []);
  const known = new Set([...catalog, ...contributions].map((x) => x.id));
  for (const id of [...mine].filter((x) => !known.has(x))) {
    const entry = await getDoc(doc(db, 'catalog', id));
    if (entry.exists()) { catalog.push(entryOf(entry)); continue; }
    const item = await getDoc(doc(db, 'contributions', id));
    if (item.exists()) contributions.push(await contributionOf(item));
  }
  for (const item of [...catalog, ...contributions]) item.mine = mine.has(item.id);
  return { catalog, contributions, sources };
}

export async function loadGuide(id) {
  const snap = await getDoc(doc(db, 'guides', id));
  if (!snap.exists()) return null;
  const d = snap.data();
  const bytes = d.html.toUint8Array();
  const html = d.encoding === 'gzip' ? await gunzip(bytes) : new TextDecoder().decode(bytes);
  return { title: d.title ?? id, html };
}

const DESCRIBED = ['course', 'code', 'university', 'term', 'professor', 'title', 'theme'];
const described = (meta) => Object.fromEntries(DESCRIBED.filter((k) => meta[k]).map((k) => [k, meta[k]]));

/* ---------- history: nothing of anyone's part of the graph is lost by a change ---------- */
// Before an owner replaces or deletes a guide or a contribution, its current version is kept, in the same write
// (versions/{id}__{collection}__{millis of its last change}); the rules refuse the change otherwise. Each item keeps its
// last KEEP versions; its owner can restore any of them, or delete them for good.
const KEEP = 10;
async function keepVersion(batch, col, id, uid, action) {
  const snap = await getDoc(doc(db, col, id));
  if (!snap.exists()) return null;
  const data = snap.data();
  const vid = `${id}__${col}__${data.updated?.toMillis?.() ?? 0}`;
  batch.set(doc(db, 'versions', vid), { of: id, col, uid, action, at: serverTimestamp(), data });
  return vid;
}
// After a change: the oldest versions of an item beyond KEEP go.
async function trimVersions(uid, id) {
  try {
    const snap = await getDocs(query(collection(db, 'versions'), where('uid', '==', uid), where('of', '==', id)));
    const byCol = new Map();
    for (const d of snap.docs) { const col = d.data().col; byCol.set(col, [...(byCol.get(col) ?? []), d]); }
    const old = [...byCol.values()].flatMap((list) => list.sort((a, b) => (b.data().at?.toMillis?.() ?? 0) - (a.data().at?.toMillis?.() ?? 0)).slice(KEEP));
    if (old.length) { const batch = writeBatch(db); for (const d of old) batch.delete(d.ref); await batch.commit(); }
  } catch { /* kept a little longer */ }
}
// The person's own kept versions, newest first: what they changed or deleted, to restore or to delete for good.
export async function myVersions(uid) {
  const snap = await getDocs(query(collection(db, 'versions'), where('uid', '==', uid)));
  return snap.docs.map((d) => ({ vid: d.id, ...d.data() })).sort((a, b) => (b.at?.toMillis?.() ?? 0) - (a.at?.toMillis?.() ?? 0));
}
// The versions of one item (the admin, or its owner).
export async function versionsOf(id) {
  const snap = await getDocs(query(collection(db, 'versions'), where('of', '==', id)));
  return snap.docs.map((d) => ({ vid: d.id, ...d.data() })).sort((a, b) => (b.at?.toMillis?.() ?? 0) - (a.at?.toMillis?.() ?? 0));
}
// Restore a kept version (a guide restores its page and its catalog entry together: the versions kept in one write).
// By its owner: an ordinary change, which keeps the current version first. By an admin: exactly that version, named in
// restores/{id}, which the rules check. A deleted item comes back under its own id, with its owner.
export async function restoreVersion(v, { asAdmin = false } = {}) {
  const uid = auth.currentUser?.uid;
  const parts = v.col === 'contributions' ? [v] : (await versionsOf(v.of)).filter((x) => x.col !== v.col && x.at?.toMillis?.() === v.at?.toMillis?.()).concat(v);
  const batch = writeBatch(db);
  let existed = false;
  for (const p of parts) {
    const kept = await keepVersion(batch, p.col, v.of, p.uid, 'restored');
    existed ||= !!kept;
    const { updated, ...data } = p.data;
    batch.set(doc(db, p.col, v.of), { ...data, updated: serverTimestamp() });
  }
  if (asAdmin) batch.set(doc(db, 'restores', v.of), Object.fromEntries(parts.map((p) => [p.col, p.vid])));
  if (!existed && !asAdmin) batch.set(doc(db, 'owners', v.of), { uid });
  await batch.commit();
  if (uid) trimVersions(v.uid, v.of);
}
export async function deleteVersion(vid) { await deleteDoc(doc(db, 'versions', vid)); }

// Publishes a contribution (meta: its description; data: the compact extract), or replaces one of the account's own.
// meta.stage: the evaluation it belongs to; meta.source: the registered collection it comes from; meta.print: the
// fingerprint of the original file, so the same file is never added twice.
export async function publishContribution(uid, meta, data, replaceId) {
  const body = await gzip(JSON.stringify(data));
  if (body.length > LIMIT) throw Object.assign(new Error('too-large'), { code: 'too-large', size: body.length });
  const ref = replaceId ? doc(db, 'contributions', replaceId) : doc(collection(db, 'contributions'));
  const batch = writeBatch(db);
  if (replaceId) await keepVersion(batch, 'contributions', replaceId, uid, 'replaced');
  batch.set(ref, {
    ...described(meta), kind: meta.kind, visibility: meta.visibility,
    ...(meta.stage ? { stage: String(meta.stage).slice(0, 40) } : {}),
    ...(meta.source ? { source: meta.source } : {}),
    ...(/^[0-9a-f]{16,40}$/.test(meta.print ?? '') ? { print: meta.print } : {}),
    concepts: [...new Set((data.curriculum ? data.curriculum.semesters.flatMap((sem) => sem.courses).map((c) => keyOf(c.name))
      : data.concepts.map((c) => looseKey(c.name))))].filter(Boolean).slice(0, 300),
    questions: data.questions.length, examples: data.examples.length,
    body: Bytes.fromUint8Array(body), encoding: 'gzip', updated: serverTimestamp(),
  });
  if (!replaceId) batch.set(doc(db, 'owners', ref.id), { uid });
  await batch.commit();
  if (replaceId) trimVersions(uid, replaceId);
  return ref.id;
}

// Publishes a guide (meta: its catalog entry; html: the page), or replaces one of the account's own.
export async function publishGuide(uid, meta, html, replaceId) {
  const packed = await gzip(html);
  if (packed.length > LIMIT) throw Object.assign(new Error('too-large'), { code: 'too-large', size: packed.length });
  const id = replaceId ?? doc(collection(db, 'catalog')).id;
  const batch = writeBatch(db);
  if (replaceId) { await keepVersion(batch, 'guides', id, uid, 'replaced'); await keepVersion(batch, 'catalog', id, uid, 'replaced'); }
  batch.set(doc(db, 'guides', id), {
    title: `${meta.course} · ${meta.title}`.slice(0, 220), html: Bytes.fromUint8Array(packed), encoding: 'gzip',
    size: new TextEncoder().encode(html).length, visibility: meta.visibility, updated: serverTimestamp(),
  });
  batch.set(doc(db, 'catalog', id), {
    ...described(meta), date: meta.date, topics: meta.topics, concepts: meta.concepts, anchors: meta.anchors,
    ...(meta.level ? { level: meta.level } : {}), visibility: meta.visibility, updated: serverTimestamp(),
    // Optional: the name the author chose to sign with, and the AI that made the guide.
    ...(meta.by ? { by: String(meta.by).slice(0, 60) } : {}),
    ...(meta.ai?.provider ? { ai: { provider: meta.ai.provider, model: String(meta.ai.model ?? '').slice(0, 80), effort: meta.ai.effort ?? '' } } : {}),
  });
  if (!replaceId) batch.set(doc(db, 'owners', id), { uid });
  await batch.commit();
  if (replaceId) trimVersions(uid, id);
  return id;
}

// A contribution that stops being public leaves a record in removed/, so every map drops it from its pack at once.
export async function setVisibility(item, visibility) {
  const batch = writeBatch(db);
  const change = { visibility, updated: serverTimestamp() };
  if (item.type === 'guide') {
    batch.update(doc(db, 'guides', item.id), change);
    batch.update(doc(db, 'catalog', item.id), change);
  } else {
    batch.update(doc(db, 'contributions', item.id), change);
    if (visibility !== 'public') batch.set(doc(db, 'removed', item.id), { at: serverTimestamp() });
  }
  await batch.commit();
}

export async function remove(item) {
  const batch = writeBatch(db);
  const uid = auth.currentUser?.uid;
  // A guide or a contribution is kept before it goes: its owner can bring it back, or delete it for good.
  if (item.type === 'guide') { await keepVersion(batch, 'guides', item.id, uid, 'deleted'); await keepVersion(batch, 'catalog', item.id, uid, 'deleted'); }
  if (item.type === 'contribution') await keepVersion(batch, 'contributions', item.id, uid, 'deleted');
  if (item.type === 'guide') {
    batch.delete(doc(db, 'guides', item.id));
    batch.delete(doc(db, 'catalog', item.id));
  } else batch.delete(doc(db, item.type === 'document' ? 'library' : 'contributions', item.id));
  if (item.type === 'contribution') batch.set(doc(db, 'removed', item.id), { at: serverTimestamp() });
  batch.delete(doc(db, 'owners', item.id));
  await batch.commit();
}

// An admin compiles the packs: every public contribution, in parts, then the index that points at them, then the
// previous parts go. The pack covers up to the newest contribution it holds; anything newer is read one by one.
export async function compilePacks(email, onStep = () => {}) {
  onStep('Leyendo los aportes públicos…');
  const snap = await getDocs(query(collection(db, 'contributions'), visible));
  const items = await Promise.all(snap.docs.map(contributionOf));
  const build = buildId();
  const bytes = await gzip(packJSON(build, items));
  const parts = slices(bytes);
  for (let i = 0; i < parts.length; i += 8) {
    onStep(`Guardando la parte ${i + 1} de ${parts.length}…`);
    const batch = writeBatch(db);
    parts.slice(i, i + 8).forEach((part, j) => batch.set(doc(db, 'packs', `${build}-${i + j}`), { build, i: i + j, of: parts.length, data: Bytes.fromUint8Array(part) }));
    await batch.commit();
  }
  const newest = items.reduce((m, x) => Math.max(m, x.updated || 0), 0);
  const old = await getDoc(doc(db, 'packs', 'index'));
  await setDoc(doc(db, 'packs', 'index'), { build, parts: parts.length, count: items.length, at: Timestamp.fromMillis(newest), built: serverTimestamp(), by: email });
  if (old.exists() && old.data().build !== build) {
    const batch = writeBatch(db);
    for (let i = 0; i < old.data().parts; i += 1) batch.delete(doc(db, 'packs', `${old.data().build}-${i}`));
    await batch.commit();
  }
  await cache.remove('pack');
  return { build, parts: parts.length, count: items.length, bytes: bytes.length };
}
export async function packInfo() {
  const index = await getDoc(doc(db, 'packs', 'index'));
  if (!index.exists()) return null;
  const d = index.data();
  const since = await getDocs(query(collection(db, 'contributions'), visible, where('updated', '>', d.at))).then((x) => x.size).catch(() => null);
  return { ...d, at: millis(d.at), built: millis(d.built), since };
}

/* ---------- the library: shared course documents, as links ---------- */
export const DOC_KINDS = { syllabus: 'Sílabo', reading: 'Texto de apoyo', lab: 'Guía de laboratorio', assignment: 'Enunciado', slides: 'Diapositivas', other: 'Otro' };
export async function loadLibrary(uid) {
  const [snap, own] = await Promise.all([
    getDocs(collection(db, 'library')),
    uid ? getDocs(query(collection(db, 'owners'), where('uid', '==', uid))) : null,
  ]);
  const mine = new Set(own?.docs.map((d) => d.id) ?? []);
  return snap.docs.map((d) => ({ id: d.id, type: 'document', ...d.data(), updated: millis(d.data().updated), mine: mine.has(d.id) }));
}
export async function publishDocument(uid, meta, replaceId) {
  const ref = replaceId ? doc(db, 'library', replaceId) : doc(collection(db, 'library'));
  const keep = (k, max) => (meta[k] ? { [k]: String(meta[k]).trim().slice(0, max) } : {});
  const batch = writeBatch(db);
  batch.set(ref, {
    course: meta.course.trim().slice(0, 80), kind: meta.kind, title: meta.title.trim().slice(0, 140), url: meta.url.trim(),
    ...keep('code', 30), ...keep('professor', 80), ...keep('term', 60), ...keep('note', 200), ...keep('by', 60),
    updated: serverTimestamp(),
  });
  if (!replaceId) batch.set(doc(db, 'owners', ref.id), { uid });
  await batch.commit();
  return ref.id;
}

/* ---------- the person's profile (only its owner reads it) ---------- */
export async function loadProfile(uid) {
  const snap = await getDoc(doc(db, 'profiles', uid));
  if (!snap.exists()) return null;
  const { updated, ...data } = snap.data();
  return data;
}
export async function saveProfile(uid, profile) {
  // «Pendientes» go only when there are some: the published rules learn the field with the 0.6.0 release.
  const { todos, plan, ...rest } = profile;
  await setDoc(doc(db, 'profiles', uid), { ...rest, ...(todos?.length ? { todos } : {}), ...(plan?.length ? { plan } : {}), updated: serverTimestamp() });
}

/* ---------- drafts of «Crea tu guía»: what the person filled in, only its owner reads it ---------- */
export async function loadDrafts(uid) {
  const snap = await getDoc(doc(db, 'drafts', uid));
  if (!snap.exists()) return null;
  const { updated, ...data } = snap.data();
  return data;
}
export async function saveDrafts(uid, drafts) {
  await setDoc(doc(db, 'drafts', uid), { ...drafts, updated: serverTimestamp() });
}

/* ---------- the person's schedule (only its owner reads it; «share» opens with friends in 0.6.0) ---------- */
export async function loadSchedule(uid) {
  const snap = await getDoc(doc(db, 'schedules', uid));
  if (!snap.exists()) return null;
  const { updated, ...data } = snap.data();
  return data;
}
export async function saveSchedule(uid, schedule) {
  await setDoc(doc(db, 'schedules', uid), { mine: schedule.mine, options: schedule.options, active: schedule.active, term: schedule.term ?? '', ...(schedule.next ? { next: schedule.next } : {}), share: [], updated: serverTimestamp() });
}

/* ---------- study and trabajo guides their owners made public (publicas, firestore.rules) ---------- */
// What Guías' list shows of them, never their content (that is read when one is opened). «reacciones»: whether the
// owner lets the number of reactions show (his words, 2026-11-30).
export async function loadSharedGuides(uid) {
  const snap = await getDocs(query(collection(db, 'publicas'), where('visibility', '==', 'public')));
  return snap.docs.map((d) => {
    const x = d.data();
    const day = String(x.deadline ?? '').slice(0, 10);
    return { id: d.id, shared: true, kind: x.kind === 'trabajo' ? 'trabajo' : 'estudio', title: String(x.title ?? ''), course: String(x.course ?? ''), by: String(x.ownerName ?? ''),
      date: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '', mine: !!uid && x.owner === uid, reacciones: x.reacciones !== false };
  });
}

/* ---------- thanks: only positive reactions, one document per guide and account ---------- */
export const KUDOS = ['salvo', 'entendi', 'examen', 'gracias'];
export async function loadKudos(uid) {
  const snap = await getDocs(collection(db, 'kudos'));
  const counts = new Map();
  const mine = new Map();
  for (const d of snap.docs) {
    const { guide, kinds = [] } = d.data();
    const tally = counts.get(guide) ?? Object.fromEntries(KUDOS.map((k) => [k, 0]));
    for (const k of kinds) if (k in tally) tally[k] += 1;
    counts.set(guide, tally);
    if (uid && d.id === `${guide}__${uid}`) mine.set(guide, new Set(kinds));
  }
  return { counts, mine };
}
export async function setKudos(uid, guide, kinds) {
  const ref = doc(db, 'kudos', `${guide}__${uid}`);
  if (kinds.length) await setDoc(ref, { guide, kinds, updated: serverTimestamp() });
  else await deleteDoc(ref);
}

/* ---------- what students know about their professors: fixed, constructive tags, no free text ---------- */
export async function loadTips() {
  const snap = await getDocs(collection(db, 'tips'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), updated: millis(d.data().updated) }));
}
// What students tell of a class, on its own or with its professor (community.js «Clases»).
export async function loadClases() {
  const snap = await getDocs(collection(db, 'clases'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), updated: millis(d.data().updated) }));
}
export async function setClase(uid, op) {
  const ref = doc(db, 'clases', `${op.ck}__${op.prof || 'x'}__${uid}`);
  const said = op.tags?.length || op.rec || Object.keys(op.notas ?? {}).length || op.comment;
  if (!said) { await deleteDoc(ref); return; }
  await setDoc(ref, { ck: op.ck, course: op.course, ...(op.prof ? { prof: op.prof, professor: op.professor } : {}), ...(op.term ? { term: op.term } : {}), ...(op.tags?.length ? { tags: op.tags } : {}), ...(op.rec ? { rec: op.rec } : {}), ...(Object.keys(op.notas ?? {}).length ? { notas: op.notas } : {}), ...(op.comment ? { comment: op.comment } : {}), ...(op.firma ? { firma: op.firma } : {}), updated: serverTimestamp() });
}
export async function setTip(uid, tip) {
  const ref = doc(db, 'tips', `${tip.prof}__${uid}`);
  const said = tip.tags?.length || tip.rec || Object.keys(tip.notas ?? {}).length || tip.comment;
  if (said) {
    await setDoc(ref, { prof: tip.prof, professor: tip.professor, ...(tip.course ? { course: tip.course } : {}), ...(tip.term ? { term: tip.term } : {}), tags: tip.tags ?? [], /* always a list: production 0.5.3 loops over it unguarded, and shares this database */ ...(tip.rec ? { rec: tip.rec } : {}), ...(Object.keys(tip.notas ?? {}).length ? { notas: tip.notas } : {}), ...(tip.comment ? { comment: tip.comment } : {}), ...(tip.firma ? { firma: tip.firma } : {}), updated: serverTimestamp() });
  } else await deleteDoc(ref);
}

/* ---------- presence: when an account was last seen ---------- */
// Written on real events only (signing in, opening the page, coming back to it, changing page), at most once every five
// minutes, and never by a timer. «since» keeps the first time the account was seen.
const SEEN_EVERY = 5 * 60_000;
let lastSeen = 0;
export async function markPresence(uid, community) {
  if (!uid || Date.now() - lastSeen < SEEN_EVERY) return;
  lastSeen = Date.now();
  const ref = doc(db, 'presence', uid);
  let since = null;
  try { const snap = await getDoc(ref); since = snap.exists() ? snap.data().since ?? null : null; } catch { /* first time */ }
  await setDoc(ref, { at: serverTimestamp(), community: String(community ?? '').slice(0, 30), since: since ?? serverTimestamp() });
}

/* ---------- easter eggs: how many people found each one ---------- */
export async function countEgg(id) {
  await setDoc(doc(db, 'eggs', id), { count: increment(1) }, { merge: true });
}
