// The history of a study guide, kept like Git (his words, 2026-11-29: «Debe haber un sistema como Git interiorizado
// dentro de las guías de estudio, donde deberías poder volver a las versiones anteriores»; an AI that rewrote one topic
// had left the rest of his guide out of sight, and «Deshacer» lived only in the open page).
//
// What a guide is, in Firestore: its outline (the field `outline` of trabajos/{id}) and its chapters (hitos/{id}). That
// pair is the working tree. Every change to it is a commit:
//   trabajos/{id}/objetos/{sha256}  each piece of content once, gzip, never changed (like Git's blobs);
//   trabajos/{id}/versiones/{000001…}  one per change: which outline and which chapters (by hash), what was asked, by
//     which AI, the version before it, and what still waits (a topic rewritten first, the rest to come).
// A commit writes the new pieces first (harmless if the rest fails), then, in one batch, the version, the chapters that
// changed, the ones that left the guide (deleted from the tree, kept in the history) and the outline. Versions are
// numbered: two tabs saving at once cannot both create the same number, so the second is told instead of overwriting.
// Going back never erases anything: it is a new version with the content of an old one (like `git revert`).
import {
  doc, getDoc, getDocs, collection, writeBatch, serverTimestamp, Bytes, deleteField,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth, gzip, gunzip } from './data.js';

const uid = () => auth.currentUser?.uid ?? '';
const ref = (tid, ...rest) => doc(db, 'trabajos', tid, ...rest);
export const vidOf = (n) => String(n).padStart(6, '0');
const KINDS = ['base', 'escribir', 'cambio', 'tema', 'resto', 'volver', 'fusion', 'subida', 'adaptar'];

// The same object always gives the same text, so the same hash: keys in a fixed order.
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])]));
  return v;
}
export const textOf = (v) => JSON.stringify(canon(v));
export async function hashOf(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The history of a guide, newest first. Small documents: the content stays in the objects.
export async function history(tid) {
  const snap = await getDocs(collection(db, 'trabajos', tid, 'versiones'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), at: d.data().at?.toDate?.() ?? null })).sort((a, b) => b.n - a.n);
}

const cache = new Map(); // sha → parsed content, for this page
export async function object(tid, sha) {
  if (cache.has(sha)) return cache.get(sha);
  const snap = await getDoc(ref(tid, 'objetos', sha));
  if (!snap.exists()) throw new Error('Falta una parte de esa versión en el historial.');
  const v = JSON.parse(await gunzip(snap.data().data.toUint8Array()));
  cache.set(sha, v);
  return v;
}
// A whole version as a tree: { outline, hitos: { id: content } }.
export async function tree(tid, v) {
  const outline = v.esquema ? await object(tid, v.esquema) : null;
  const hitos = {};
  for (const [id, sha] of Object.entries(v.hitos ?? {})) hitos[id] = await object(tid, sha);
  return { outline, hitos };
}

// The guide as it is in Firestore right now (never as the page shows it: the page may hide or convert things).
export async function stored(tid) {
  const [g, hs] = await Promise.all([getDoc(ref(tid)), getDocs(collection(db, 'trabajos', tid, 'hitos'))]);
  const outline = g.exists() && g.data().outline ? JSON.parse(await gunzip(g.data().outline.toUint8Array())) : null;
  const hitos = {};
  for (const h of hs.docs) { try { hitos[h.id] = JSON.parse(await gunzip(h.data().data.toUint8Array())); } catch { /* unreadable: left out */ } }
  return { outline, hitos };
}

// Saves a piece of content once; returns its hash.
async function put(tid, value, known) {
  const text = textOf(value);
  const sha = await hashOf(text);
  if (!known.has(sha)) {
    const r = ref(tid, 'objetos', sha);
    if (!(await getDoc(r)).exists()) {
      const b = writeBatch(db);
      b.set(r, { data: Bytes.fromUint8Array(await gzip(text)), encoding: 'gzip', updated: serverTimestamp() });
      await b.commit();
    }
    known.add(sha);
  }
  cache.set(sha, JSON.parse(text));
  return sha;
}

// The hashes of a tree: what a version records, and what is compared to know what changed.
export async function hashTree(t) {
  const hitos = {};
  for (const [id, h] of Object.entries(t?.hitos ?? {})) hitos[id] = await hashOf(textOf(h));
  return { esquema: t?.outline ? await hashOf(textOf(t.outline)) : '', hitos };
}
// One commit. `head` is the latest version (null when the guide has none yet), which numbers the new one; `now` the
// hashes of what Firestore holds now (only what differs from it is written); `next` the whole new working tree; `meta`
// what the person sees in the history. `padre` is the version this one grows from: the latest one, or an older one when
// the person went back to it (a new branch of the tree); `fusion` the version a topic was brought from. Returns the version.
export async function commit(tid, head, next, meta, { ai = null, pendiente = null, now = null, padre = null, fusion = '' } = {}) {
  const known = new Set();
  for (const sha of [head?.esquema, ...Object.values(head?.hitos ?? {})]) if (sha) known.add(sha);
  const esquema = next.outline ? await put(tid, next.outline, known) : '';
  const hitos = {};
  for (const [id, h] of Object.entries(next.hitos)) hitos[id] = await put(tid, h, known);
  const p = pendiente ? {
    nota: String(pendiente.nota ?? '').slice(0, 30000), modelo: String(pendiente.modelo ?? ''), todo: (pendiente.todo ?? []).map(String).slice(0, 200),
    propuesta: pendiente.propuesta ? await put(tid, pendiente.propuesta, known) : '', anterior: pendiente.anterior ?? '',
    legado: !!pendiente.legado,
  } : null;
  const n = (head?.n ?? 0) + 1;
  const v = {
    n, padre: padre ?? head?.id ?? '', ...(fusion ? { fusion } : {}), esquema, hitos, etiqueta: String(meta.etiqueta ?? '').slice(0, 200), nota: String(meta.nota ?? '').slice(0, 30000),
    tipo: KINDS.includes(meta.tipo) ? meta.tipo : 'cambio', by: uid(), ...(ai ? { ai } : {}), ...(p ? { pendiente: p } : {}),
  };
  const b = writeBatch(db);
  b.set(ref(tid, 'versiones', vidOf(n)), { ...v, at: serverTimestamp() });
  const was = now?.hitos ?? head?.hitos ?? null;
  // The chapters: written when new or changed; removed from the tree when they left it (they stay in the history).
  for (const [id, sha] of Object.entries(hitos)) {
    if (was && was[id] === sha) continue;
    b.set(ref(tid, 'hitos', id), { data: Bytes.fromUint8Array(await gzip(textOf(next.hitos[id]))), encoding: 'gzip', by: uid(), ...(ai ? { ai } : {}), updated: serverTimestamp() });
  }
  const gone = was ? Object.keys(was).filter((id) => !(id in hitos)) : [];
  for (const id of gone) b.delete(ref(tid, 'hitos', id));
  if ((now ? now.esquema : head?.esquema) !== esquema) b.set(ref(tid), { ...(next.outline ? { outline: Bytes.fromUint8Array(await gzip(textOf(next.outline))) } : { outline: deleteField() }), updated: serverTimestamp() }, { merge: true });
  try { await b.commit(); } catch (e) {
    if (/permission|PERMISSION_DENIED/i.test(String(e?.code ?? e?.message))) {
      const latest = (await history(tid).catch(() => []))[0];
      if (latest && latest.n >= n) throw Object.assign(new Error('Esta guía cambió en otra pestaña o en otro dispositivo mientras la tenías abierta. Recárgala para ver la última versión; nada se perdió.'), { conflict: true });
    }
    throw e;
  }
  return { id: vidOf(n), ...v, at: new Date() };
}
