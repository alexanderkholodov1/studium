// What the guide writers learn from the students' corrections (his words, 2026-11-28). An adjustment of a guide asks
// the AI, besides the change, for the general criteria that would have avoided what was corrected; they are kept here
// as «pendiente». An admin reads them in the panel (Aprendizajes): edits them, asks an AI to word them better, approves
// or rejects them. Only the approved ones reach the prompts of every writer (guia-criterios.js, learnedText).
// Data (firestore.rules): aprendizajes/{id} { texto, porque, de, guia, titulo, kind, by, status, created, reviewed }.
import {
  collection, query, where, orderBy, limit, getDocs, doc, addDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth } from './data.js';
import { setLearned } from './guia-criterios.js';

export const STATUS = { pendiente: 'Por revisar', aprobado: 'Aprobado', rechazado: 'Rechazado' };
const MAX = { texto: 1200, porque: 1500, de: 8000, titulo: 160 };
const cut = (s, n) => String(s ?? '').trim().slice(0, n);

// The approved lessons, loaded once in a while (they change only when an admin approves one).
let loadedAt = 0;
let loading = null;
export function loadLearned(force = false) {
  if (!auth.currentUser) return Promise.resolve([]);
  if (!force && loading) return loading;
  if (!force && Date.now() - loadedAt < 10 * 60_000) return Promise.resolve(null);
  loading = getDocs(query(collection(db, 'aprendizajes'), where('status', '==', 'aprobado'), limit(120)))
    .then((s) => { const list = s.docs.map((d) => ({ texto: d.data().texto, kind: d.data().kind })); setLearned(list); loadedAt = Date.now(); return list; })
    .catch((e) => { console.warn('aprendizajes', e); return []; })
    .finally(() => { loading = null; });
  return loading;
}

// What an AI answered as lessons: a list of { texto, porque }, cleaned.
export function lessonsOf(raw) {
  let list = raw;
  if (typeof raw === 'string') { try { list = JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); } catch { return []; } }
  if (list && !Array.isArray(list) && Array.isArray(list.aprendizajes)) list = list.aprendizajes;
  return (Array.isArray(list) ? list : []).map((x) => (typeof x === 'string' ? { texto: x, porque: '' } : x))
    .map((x) => ({ texto: cut(x?.texto, MAX.texto), porque: cut(x?.porque, MAX.porque) })).filter((x) => x.texto.length >= 10).slice(0, 8);
}

// Kept for the admins to review: each with what the person said and the guide it came from.
export async function proposeLessons(list, { de = '', guia = '', titulo = '', kind = '' } = {}) {
  const uid = auth.currentUser?.uid;
  if (!uid || !list.length) return 0;
  let n = 0;
  for (const x of list) {
    await addDoc(collection(db, 'aprendizajes'), {
      texto: x.texto, porque: x.porque, de: cut(de, MAX.de), guia: cut(guia, 40), titulo: cut(titulo, MAX.titulo),
      kind: kind === 'estudio' ? 'estudio' : 'trabajo', by: uid, status: 'pendiente', created: serverTimestamp(),
    });
    n += 1;
  }
  return n;
}

// For the admin panel.
export async function allLessons() {
  const s = await getDocs(query(collection(db, 'aprendizajes'), orderBy('created', 'desc'), limit(300)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function reviewLesson(id, { texto, porque, status }) {
  await updateDoc(doc(db, 'aprendizajes', id), { texto: cut(texto, MAX.texto), porque: cut(porque, MAX.porque), status, reviewed: serverTimestamp() });
  if (status === 'aprobado' || status === 'rechazado') loadLearned(true);
}
export const removeLesson = (id) => deleteDoc(doc(db, 'aprendizajes', id)).then(() => loadLearned(true));

// «Pedir a una IA que lo redacte»: the same idea, worded as a criterion every writer can follow.
export const REWORD = `Eres el editor de los criterios con que una IA escribe guías de estudio y de trabajos en Studium, para estudiantes universitarios de cualquier carrera. Te doy un criterio aprendido de la corrección de un estudiante, el porqué y lo que dijo el estudiante. Redáctalo mejor: una o dos frases, como criterio para juzgar (una pregunta o un principio), no como regla de un caso; válido para cualquier materia de cualquier carrera; sin ejemplos de una materia; claro para quien escribe la guía. Conserva la idea; no agregues otras. Responde SOLO con el criterio, sin comillas ni nada más.`;
