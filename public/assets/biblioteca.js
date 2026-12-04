// The guides' library (his words, 2026-12-04: «¿qué pasa si van a haber miles de guías? ¿Cómo se supone que vas a buscar
// algo ahí? ¿Dónde está el filtrado, búsqueda? ¿Por qué las tarjetas no dicen quién los creó…? No se distinguen los que
// creaste tú de los otros … ¿por qué no hay carpetas? ¿Cómo compartir estas carpetas puntualmente? No se considera el
// avance por cuenta de usuario»). One library for Estudiar and Guías: search, filters and order; cards that say whose a
// guide is, its course, its size, its evaluation and how far YOU are in it; folders («carpetas») that group guides in an
// order and are shared by themselves. Built to grow: the community's guides come from the database a page at a time
// (publicas, by «visibility», «kind» and one word of «buscar»), never all at once; the person's own and the ones they
// read are few and filtered here.
//
// Data: carpetas/{id} (a folder: its guides in order, who sees it), lecturas/{uid}/guias/{gid} (how far the person is
// in any guide, theirs or not: estudio.js writes it), bibliotecas/{uid} (the folders of others the person keeps).
import {
  collection, query, where, orderBy, limit, startAfter, getDocs, getDoc, doc, setDoc, deleteDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth } from './data.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => auth.currentUser?.uid ?? '';
const PAGE = 24;

/* ---------- words to search by ---------- */
// Lower case, no accents, words of two letters or more; the course also as one word of its own («c:redes-de-…»), so
// a course can be filtered on the server.
export { norm, courseKey, words, buscarDe } from './buscar.js';
import { norm, courseKey, words, buscarDe } from './buscar.js';

/* ---------- how far the person is, in any guide ---------- */
const lRef = (gid) => doc(db, 'lecturas', uid(), 'guias', gid);
let lecturas = null; // Map gid → { hechos, total, titulo, course, kind, owner, ownerName, updated }
export async function loadLecturas(force = false) {
  if (lecturas && !force) return lecturas;
  lecturas = new Map();
  if (!uid()) return lecturas;
  try { for (const d of (await getDocs(collection(db, 'lecturas', uid(), 'guias'))).docs) lecturas.set(d.id, d.data()); } catch (e) { console.warn('lecturas', e); }
  return lecturas;
}
// estudio.js tells it after each «Lo entendí»: how many of the guide's sections, and what to show it by in the lists.
export async function saveLectura(gid, data) {
  if (!uid() || !gid) return;
  const d = {
    hechos: Math.max(0, Math.round(data.hechos ?? 0)), total: Math.max(0, Math.round(data.total ?? 0)),
    titulo: String(data.titulo ?? '').slice(0, 160), course: String(data.course ?? '').slice(0, 120), kind: data.kind === 'trabajo' ? 'trabajo' : 'estudio',
    owner: String(data.owner ?? ''), ownerName: String(data.ownerName ?? '').slice(0, 40), ...(data.steps ? { steps: data.steps } : {}), updated: serverTimestamp(),
  };
  lecturas?.set(gid, { ...d, updated: { toMillis: () => Date.now() } });
  await setDoc(lRef(gid), d);
}
export async function readSteps(gid) {
  if (!uid()) return null;
  try { const s = await getDoc(lRef(gid)); return s.exists() ? s.data().steps ?? null : null; } catch { return null; }
}
const pct = (l) => (l?.total ? Math.round((100 * Math.min(l.hechos, l.total)) / l.total) : 0);
const stateOf = (l) => (!l || !l.hechos ? 'nuevo' : l.hechos >= l.total ? 'hecha' : 'curso');

/* ---------- folders ---------- */
const cRef = (id) => doc(db, 'carpetas', id);
const newId = () => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; let s = ''; const r = crypto.getRandomValues(new Uint8Array(20)); for (const b of r) s += a[b % a.length]; return s; };
const cleanFolder = (id, d) => ({ id, owner: d.owner, ownerName: d.ownerName ?? '', titulo: d.titulo ?? 'Carpeta', descripcion: d.descripcion ?? '', guias: (Array.isArray(d.guias) ? d.guias : []).filter((g) => g?.id), visibility: d.visibility ?? 'private', updated: d.updated?.toMillis?.() ?? 0 });
export async function myFolders() {
  if (!uid()) return [];
  const snap = await getDocs(query(collection(db, 'carpetas'), where('owner', '==', uid()))).catch((e) => { console.warn('carpetas', e); return null; });
  return (snap?.docs ?? []).map((d) => cleanFolder(d.id, d.data())).sort((a, b) => b.updated - a.updated);
}
export async function keptFolders() {
  if (!uid()) return [];
  const s = await getDoc(doc(db, 'bibliotecas', uid())).catch(() => null);
  const ids = s?.exists() ? s.data().carpetas ?? [] : [];
  const out = await Promise.all(ids.map((id) => getFolder(id).catch(() => null)));
  return out.filter(Boolean);
}
export async function getFolder(id) {
  const s = await getDoc(cRef(id));
  return s.exists() ? cleanFolder(id, s.data()) : null;
}
export async function saveFolder(f) {
  const id = f.id || newId();
  const data = {
    owner: uid(), ownerName: String(f.ownerName || auth.currentUser?.displayName || (auth.currentUser?.email ?? '').split('@')[0] || '').slice(0, 40), titulo: String(f.titulo || 'Carpeta').slice(0, 100), descripcion: String(f.descripcion ?? '').slice(0, 600),
    guias: (f.guias ?? []).slice(0, 100).map((g) => ({ id: String(g.id), kind: g.kind === 'trabajo' ? 'trabajo' : 'estudio' })), visibility: ['private', 'link', 'public'].includes(f.visibility) ? f.visibility : 'private',
    buscar: buscarDe({ title: f.titulo, ownerName: f.ownerName, temas: [f.descripcion ?? ''] }), updated: serverTimestamp(),
  };
  await setDoc(cRef(id), data);
  return id;
}
export const deleteFolder = (id) => deleteDoc(cRef(id));
export async function keepFolder(id, on) {
  const s = await getDoc(doc(db, 'bibliotecas', uid())).catch(() => null);
  const ids = new Set(s?.exists() ? s.data().carpetas ?? [] : []);
  if (on) ids.add(id); else ids.delete(id);
  await setDoc(doc(db, 'bibliotecas', uid()), { carpetas: [...ids].slice(0, 200), updated: serverTimestamp() });
}
export async function isKept(id) {
  const s = await getDoc(doc(db, 'bibliotecas', uid())).catch(() => null);
  return !!(s?.exists() && (s.data().carpetas ?? []).includes(id));
}

/* ---------- the community's guides, a page at a time ---------- */
const fromPublica = (d) => {
  const x = d.data();
  return { id: d.id, kind: x.kind === 'trabajo' ? 'trabajo' : 'estudio', title: String(x.title ?? ''), course: String(x.course ?? ''), ownerName: String(x.ownerName ?? ''), owner: x.owner,
    deadline: String(x.deadline ?? '').slice(0, 10), temas: x.temas ?? 0, secciones: x.secciones ?? 0, updated: x.updated?.toMillis?.() ?? 0, buscar: x.buscar ?? [], visibility: x.visibility };
};
// One query: the most selective word on the server (the course's, or the longest word searched), the rest here.
async function publicPage(f, cursor) {
  const cons = [where('visibility', '==', 'public')];
  if (f.tipo) cons.push(where('kind', '==', f.tipo));
  const ws = words(f.q);
  const server = f.materia ? courseKey(f.materia) : ws.sort((a, b) => b.length - a.length)[0];
  if (server) cons.push(where('buscar', 'array-contains', server));
  const today = new Date().toISOString().slice(0, 10);
  if (f.orden === 'proxima') cons.push(where('deadline', '>=', today), orderBy('deadline', 'asc'));
  else cons.push(orderBy('updated', 'desc'));
  if (cursor) cons.push(startAfter(cursor));
  cons.push(limit(PAGE));
  const snap = await getDocs(query(collection(db, 'publicas'), ...cons));
  return { items: snap.docs.map(fromPublica), cursor: snap.docs.at(-1) ?? null, more: snap.docs.length === PAGE };
}
const matches = (g, f) => {
  const hay = g.buscar?.length ? new Set(g.buscar) : new Set(buscarDe(g));
  const hayText = [...hay].join(' ');
  if (f.q && !words(f.q).every((w) => hay.has(w) || hayText.includes(w))) return false;
  if (f.tipo && g.kind !== f.tipo) return false;
  if (f.materia && norm(g.course) !== norm(f.materia)) return false;
  if (f.estado && stateOf(lecturas?.get(g.id)) !== f.estado) return false;
  return true;
};

/* ---------- drawing ---------- */
const KIND = { estudio: 'Guía de estudio', trabajo: 'Guía de un trabajo', comunidad: 'Guía de la comunidad' };
const VIS = { private: '🔒 Solo tú', link: '🔗 Con el enlace', public: '🌐 Todo Studium' };
const dayOf = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d ?? '') ? new Date(`${String(d).slice(0, 10)}T00:00`) : null);
function whenText(d) {
  const day = dayOf(d); if (!day) return '';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const n = Math.round((day - today) / 86400000);
  const long = day.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
  return n < 0 ? `Evaluación: fue el ${long}` : n === 0 ? '<b>Evaluación hoy</b>' : n === 1 ? '<b>Evaluación mañana</b>' : `Evaluación el ${long} · <b>en ${n} días</b>`;
}
const ago = (ms) => (ms ? new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '');
function progressHTML(id) {
  const l = lecturas?.get(id);
  if (!l?.total || !l.hechos) return `<p class="bb-prog none">${l?.total ? `Abierta · ninguno de sus ${l.total} temas marcado todavía` : 'Sin empezar'}</p>`;
  const p = pct(l);
  return `<div class="bb-prog ${p >= 100 ? 'done' : ''}"><span class="bb-bar" style="--bb-p:${p}%" aria-hidden="true"></span><small>${p >= 100 ? '✓ Terminada' : `Llevas ${p}% · ${l.hechos} de ${l.total}`}</small></div>`;
}
const href = (g) => (g.kind === 'comunidad' ? `#/guia/${encodeURIComponent(g.id)}` : `#/${g.kind === 'trabajo' ? 'trabajos' : 'estudio'}/${encodeURIComponent(g.id)}`);
// A card: whose it is first (yours stand apart), what it is, how big, when, and how far you are.
export function cardHTML(g, { own = false, actions = '' } = {}) {
  const mine = own || g.owner === uid();
  const size = [g.temas ? `${g.temas} ${g.temas === 1 ? 'tema' : 'temas'}` : '', g.secciones ? `${g.secciones} secciones` : ''].filter(Boolean).join(' · ');
  return `<article class="bb-card glass ${mine ? 'mine' : ''} tj-card" data-id="${esc(g.id)}">
    ${g.draft ? `<button type="button" class="bb-main" data-tj="draft-resume" data-id="${esc(g.id)}">` : `<a class="bb-main" href="${href(g)}">`}
      <p class="bb-top"><span class="bb-kind">${esc(KIND[g.kind] ?? KIND.estudio)}</span>${mine ? '<span class="bb-chip mine">Tuya</span>' : ''}${mine && g.visibility ? `<span class="bb-chip">${esc(VIS[g.visibility] ?? '')}</span>` : ''}${g.draft ? '<span class="bb-chip warn">Sin terminar</span>' : ''}${g.unwritten ? '<span class="bb-chip warn">Sin escribir</span>' : ''}</p>
      <h3 class="no-i18n">${esc(g.title || 'Guía sin nombre')}</h3>
      ${g.course ? `<p class="bb-course no-i18n">${esc(g.course)}</p>` : ''}
      <p class="bb-meta">${mine ? 'Por <b>ti</b>' : g.ownerName ? `Por <b class="no-i18n">${esc(g.ownerName)}</b>` : ''}${size ? ` · ${size}` : ''}${g.updated ? ` · act. ${esc(ago(g.updated))}` : ''}</p>
      ${whenText(g.deadline) ? `<p class="bb-when">${whenText(g.deadline)}</p>` : ''}
      ${g.draft ? `<p class="bb-prog none">${esc(g.note ?? '')}</p>` : progressHTML(g.id)}
    ${g.draft ? '</button>' : '</a>'}
    <div class="bb-act">${g.draft ? '' : `<button type="button" class="link" data-bb="add" data-id="${esc(g.id)}" data-kind="${esc(g.kind)}">+ Carpeta</button>`}${actions}</div>
    <div class="tj-card-extra" data-extra></div>
  </article>`;
}
function folderHTML(f) {
  const done = f.guias.filter((g) => stateOf(lecturas?.get(g.id)) === 'hecha').length;
  const mine = f.owner === uid();
  return `<a class="bb-folder glass ${mine ? 'mine' : ''}" href="#/carpeta/${esc(f.id)}">
    <span class="bb-folder-icon" aria-hidden="true">📁</span>
    <b class="no-i18n">${esc(f.titulo)}</b>
    <small>${f.guias.length} ${f.guias.length === 1 ? 'guía' : 'guías'}${f.guias.length ? ` · ${done} terminadas` : ''}</small>
    <small class="bb-folder-who">${mine ? esc(VIS[f.visibility] ?? '') : `de <span class="no-i18n">${esc(f.ownerName || 'otro estudiante')}</span>`}</small>
  </a>`;
}

/* ---------- the library ---------- */
// mount: the element; opts: { quien: 'todas'|'tuyas'|…, mine: async () => [own guides, drafts], extra: [community
// catalog guides], ownActions: (g) => html of the ⋯ of your own guide (Estudiar), onChange }
let L = null;
// The folder page goes back to the list it was opened from (Estudiar or Guías).
let backTo = { href: '#/guias', label: 'Guías' };
export async function mountBiblioteca(el, opts = {}) {
  backTo = location.hash.startsWith('#/guias') ? { href: '#/guias', label: 'Guías' } : { href: '#/estudiar', label: 'Estudiar' };
  L = { el, opts, f: { q: '', quien: opts.quien ?? 'todas', tipo: opts.tipo ?? '', materia: '', estado: '', orden: 'recientes' }, mine: [], folders: [], kept: [], pub: { items: [], cursor: null, more: true, error: '' } };
  el.innerHTML = '<p class="status">Cargando tus guías…</p>';
  const [mine, folders, kept] = await Promise.all([opts.mine?.().catch((e) => { console.warn(e); return []; }) ?? [], myFolders(), keptFolders(), loadLecturas(true)]);
  if (L?.el !== el) return;
  Object.assign(L, { mine, folders, kept });
  el.innerHTML = toolbarHTML() + '<div class="bb-results" aria-live="polite"></div>';
  wire(el);
  await refresh();
}
const contigo = () => [...(lecturas ?? new Map()).entries()].filter(([id, l]) => l.owner && l.owner !== uid() && !L.mine.some((m) => m.id === id))
  .map(([id, l]) => ({ id, kind: l.kind, title: l.titulo, course: l.course, owner: l.owner, ownerName: l.ownerName, updated: l.updated?.toMillis?.() ?? 0 }));
function courses() {
  const all = [...L.mine, ...contigo(), ...L.pub.items, ...(L.opts.extra ?? [])].map((g) => g.course).filter(Boolean);
  return [...new Map(all.map((c) => [norm(c), c])).values()].sort((a, b) => a.localeCompare(b, 'es'));
}
function toolbarHTML() {
  const f = L.f;
  const seg = (name, list) => `<div class="tj-seg bb-seg" role="radiogroup" aria-label="${esc(name)}">${list.map(([v, t]) => `<label class="${f[name] === v ? 'on' : ''}"><input type="radio" name="bb-${name}" value="${v}" ${f[name] === v ? 'checked' : ''} data-bbf="${name}">${esc(t)}</label>`).join('')}</div>`;
  return `<div class="bb-tools glass">
    <label class="bb-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
      <input type="search" data-bbf="q" value="${esc(f.q)}" placeholder="Buscar por título, materia, tema o autor" aria-label="Buscar guías" autocomplete="off"></label>
    ${seg('quien', [['todas', 'Todas'], ['tuyas', 'Tuyas'], ['contigo', 'Las que leíste'], ['otros', 'De otros']])}
    <div class="bb-row">
      ${seg('tipo', [['', 'Todo tipo'], ['estudio', 'Estudio'], ['trabajo', 'Trabajos']])}
      <label class="bb-sel"><span class="sr">Materia</span><select data-bbf="materia"><option value="">Todas las materias</option>${courses().map((c) => `<option value="${esc(c)}" ${f.materia === c ? 'selected' : ''} class="no-i18n">${esc(c)}</option>`).join('')}</select></label>
      <label class="bb-sel"><span class="sr">Tu avance</span><select data-bbf="estado"><option value="">Cualquier avance</option><option value="nuevo" ${f.estado === 'nuevo' ? 'selected' : ''}>Sin empezar</option><option value="curso" ${f.estado === 'curso' ? 'selected' : ''}>En curso</option><option value="hecha" ${f.estado === 'hecha' ? 'selected' : ''}>Terminadas</option></select></label>
      <label class="bb-sel"><span class="sr">Ordenar</span><select data-bbf="orden"><option value="recientes">Recientes primero</option><option value="proxima" ${f.orden === 'proxima' ? 'selected' : ''}>Próxima evaluación</option><option value="avance" ${f.orden === 'avance' ? 'selected' : ''}>Mi avance</option></select></label>
    </div></div>`;
}
const sortBy = (list) => {
  const o = L.f.orden;
  if (o === 'avance') return list.sort((a, b) => pct(lecturas?.get(b.id)) - pct(lecturas?.get(a.id)) || b.updated - a.updated);
  if (o === 'proxima') { const t = new Date().toISOString().slice(0, 10); const k = (g) => (g.deadline && g.deadline >= t ? g.deadline : '9999'); return list.sort((a, b) => k(a).localeCompare(k(b)) || b.updated - a.updated); }
  return list.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
};
const section = (title, lede, html, more = '') => `<section class="bb-sec"><h2 class="tj-sub">${title}</h2>${lede ? `<p class="fine">${lede}</p>` : ''}${html}${more}</section>`;
const grid = (list, opt) => `<div class="bb-grid">${list.map((g) => cardHTML(g, opt(g))).join('')}</div>`;
async function refresh() {
  const box = $('.bb-results', L.el); if (!box) return;
  const f = L.f;
  const own = (g) => ({ own: true, actions: L.opts.ownActions?.(g) ?? '' });
  const other = () => ({});
  const mine = sortBy(L.mine.filter((g) => matches(g, f)));
  const read = sortBy(contigo().filter((g) => matches(g, f)));
  const fq = words(f.q);
  const folderMatch = (x) => !fq.length || fq.every((w) => norm(`${x.titulo} ${x.descripcion} ${x.ownerName}`).includes(w));
  const folders = [...L.folders, ...L.kept.filter((k) => !L.folders.some((m) => m.id === k.id))].filter(folderMatch);
  const parts = [];
  if (f.quien !== 'otros') {
    parts.push(section('Carpetas', '', `<div class="bb-folders">${folders.map(folderHTML).join('')}<button type="button" class="bb-folder new glass" data-bb="new-folder"><span class="bb-folder-icon" aria-hidden="true">＋</span><b>Nueva carpeta</b><small>agrupa guías y compártelas juntas</small></button></div>`));
  }
  if (f.quien === 'todas' || f.quien === 'tuyas') {
    const show = f.quien === 'todas' ? mine.slice(0, 6) : mine;
    parts.push(section('Tuyas', '', show.length ? grid(show, own) : `<p class="bb-empty">${L.mine.length ? 'Ninguna de tus guías coincide con la búsqueda.' : 'Todavía no tienes guías. Empieza una con «Empezar una guía nueva».'}</p>`,
      f.quien === 'todas' && mine.length > 6 ? `<button type="button" class="link" data-bb="see" data-v="tuyas">Ver las ${mine.length} tuyas</button>` : ''));
  }
  if ((f.quien === 'todas' && read.length) || f.quien === 'contigo') {
    const show = f.quien === 'todas' ? read.slice(0, 6) : read;
    parts.push(section('Las que leíste', 'Guías de otros que abriste: aquí sigue tu avance.', show.length ? grid(show, other) : '<p class="bb-empty">Cuando abras una guía de otra persona, la encontrarás aquí con tu avance.</p>',
      f.quien === 'todas' && read.length > 6 ? `<button type="button" class="link" data-bb="see" data-v="contigo">Ver las ${read.length}</button>` : ''));
  }
  if (f.quien === 'todas' || f.quien === 'otros') {
    const extra = (L.opts.extra ?? []).filter((g) => matches(g, f));
    const pub = L.pub.items.filter((g) => g.owner !== uid() && matches(g, f));
    const list = [...extra, ...pub];
    parts.push(section('De la comunidad', 'Guías que otros estudiantes hicieron públicas.', L.pub.error ? `<p class="tj-warn">${esc(L.pub.error)}</p>` : list.length ? grid(list, other) : L.pub.loading ? '<p class="status">Buscando…</p>' : '<p class="bb-empty">Nada coincide. Prueba con otra palabra o quita un filtro.</p>',
      L.pub.more && !L.pub.error ? `<p class="bb-more"><button type="button" class="button ghost" data-bb="more" ${L.pub.loading ? 'disabled' : ''}>${L.pub.loading ? 'Cargando…' : 'Cargar más'}</button></p>` : ''));
  }
  box.innerHTML = parts.join('');
  if ((f.quien === 'todas' || f.quien === 'otros') && !L.pub.loaded && !L.pub.loading) loadMore(true);
}
// The next page of the community's guides; a page where little matched the words searched here pulls the next ones,
// a few times, so a search never looks empty while there is more.
async function loadMore(reset = false) {
  if (reset) L.pub = { items: [], cursor: null, more: true, error: '' };
  if (!L.pub.more) return;
  L.pub.loading = true;
  const mark = L.f;
  try {
    for (let i = 0; i < 5 && L.pub.more; i++) {
      const p = await publicPage(L.f, L.pub.cursor);
      if (L.f !== mark) return;
      L.pub.items.push(...p.items); L.pub.cursor = p.cursor; L.pub.more = p.more;
      if (L.pub.items.filter((g) => g.owner !== uid() && matches(g, L.f)).length >= (reset ? 12 : PAGE)) break;
    }
  } catch (e) {
    console.warn('publicas', e);
    L.pub.error = /index/i.test(String(e?.message)) ? 'Esta combinación de filtros todavía se está preparando en la base de datos; prueba en unos minutos o quita un filtro.' : 'No se pudieron cargar las guías de la comunidad. Revisa tu conexión y vuelve a intentar.';
    L.pub.more = false;
  } finally { if (L.f === mark) { L.pub.loading = false; L.pub.loaded = true; refresh(); } }
}
let typing = null;
function setFilter(k, v) {
  L.f = { ...L.f, [k]: v };
  const server = ['q', 'tipo', 'materia', 'orden'].includes(k);
  if (server) { L.pub = { items: [], cursor: null, more: true, error: '' }; }
  // The segmented controls show their choice at once.
  if (k !== 'q') L.el.querySelectorAll(`[data-bbf="${k}"]`).forEach((i) => { if (i.type === 'radio') i.closest('label')?.classList.toggle('on', i.value === v); });
  refresh();
}
function wire(el) {
  el.addEventListener('input', (ev) => {
    const k = ev.target.dataset?.bbf; if (k !== 'q') return;
    clearTimeout(typing); const v = ev.target.value;
    typing = setTimeout(() => setFilter('q', v), 300);
  });
  el.addEventListener('change', (ev) => { const k = ev.target.dataset?.bbf; if (k && k !== 'q') setFilter(k, ev.target.value); });
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-bb]'); if (!b) return;
    const k = b.dataset.bb;
    if (k === 'more') loadMore();
    else if (k === 'see') { setFilter('quien', b.dataset.v); el.querySelectorAll('[data-bbf="quien"]').forEach((i) => { i.checked = i.value === b.dataset.v; i.closest('label')?.classList.toggle('on', i.checked); }); scrollTo({ top: 0, behavior: 'smooth' }); }
    else if (k === 'new-folder') newFolderForm(b);
    else if (k === 'add') addMenu(b);
  });
}
async function newFolderForm(anchor, then) {
  const box = document.createElement('form');
  box.className = 'bb-pop glass';
  box.innerHTML = `<label class="field"><span>Nombre de la carpeta</span><input name="t" maxlength="100" required placeholder="CodeVita · Mock 2" autocomplete="off"></label>
    <label class="field"><span>De qué se trata <small>(opcional)</small></span><input name="d" maxlength="600" placeholder="Las seis guías de los ejercicios del mock" autocomplete="off"></label>
    <div class="bb-pop-act"><button type="button" class="link mut" data-x>Cancelar</button><button class="button primary small">Crear la carpeta</button></div>`;
  closePops(); anchor.after(box); box.querySelector('input').focus();
  box.querySelector('[data-x]').onclick = () => box.remove();
  box.onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData(box);
    box.querySelector('button.primary').disabled = true;
    try {
      const id = await saveFolder({ titulo: fd.get('t'), descripcion: fd.get('d'), ownerName: L?.opts?.myName?.() ?? '', guias: then?.guide ? [then.guide] : [], visibility: 'private' });
      L.folders = await myFolders(); box.remove();
      toast(then?.guide ? `Guardada en «${fd.get('t')}».` : `Carpeta «${fd.get('t')}» creada. Agrega guías con «+ Carpeta».`);
      refresh();
      return id;
    } catch (e) { console.warn(e); toast('No se pudo crear la carpeta. Vuelve a intentar.'); box.querySelector('button.primary').disabled = false; }
  };
}
function closePops() { document.querySelectorAll('.bb-pop').forEach((p) => p.remove()); }
// «+ Carpeta» on a card: your folders, each with a check; a new one from here too.
function addMenu(b) {
  const guide = { id: b.dataset.id, kind: b.dataset.kind === 'trabajo' ? 'trabajo' : 'estudio' };
  const box = document.createElement('div');
  box.className = 'bb-pop glass'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Guardar en una carpeta');
  const draw = () => {
    box.innerHTML = `<p class="bb-pop-h">Guardar en una carpeta</p>${L.folders.length ? L.folders.map((f) => `<label class="bb-check"><input type="checkbox" data-f="${esc(f.id)}" ${f.guias.some((g) => g.id === guide.id) ? 'checked' : ''}> <span class="no-i18n">${esc(f.titulo)}</span> <small>${f.guias.length} ${f.guias.length === 1 ? 'guía' : 'guías'}</small></label>`).join('') : '<p class="fine">Todavía no tienes carpetas.</p>'}
      <div class="bb-pop-act"><button type="button" class="link" data-new>＋ Nueva carpeta</button><button type="button" class="button small" data-x>Listo</button></div>`;
  };
  draw();
  closePops(); b.closest('.bb-card').append(box);
  box.addEventListener('change', async (ev) => {
    const id = ev.target.dataset.f; if (!id) return;
    const f = L.folders.find((x) => x.id === id);
    const on = ev.target.checked;
    const before = f.guias;
    f.guias = on ? [...f.guias.filter((g) => g.id !== guide.id), guide] : f.guias.filter((g) => g.id !== guide.id);
    const count = () => { const n = ev.target.closest('label')?.querySelector('small'); if (n) n.textContent = `${f.guias.length} ${f.guias.length === 1 ? 'guía' : 'guías'}`; };
    count();
    try { await saveFolder(f); toast(on ? `Agregada a «${f.titulo}».` : `Quitada de «${f.titulo}».`); } catch (e) { console.warn(e); f.guias = before; count(); ev.target.checked = !on; toast('No se pudo guardar. Vuelve a intentar.'); }
  });
  box.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-x]')) { box.remove(); refresh(); }
    if (ev.target.closest('[data-new]')) { box.remove(); newFolderForm(b, { guide }); }
  });
}
let toastFn = null;
export const useToast = (fn) => { toastFn = fn; };
const toast = (t) => toastFn?.(t);

/* ---------- a folder's own page (#/carpeta/<id>) ---------- */
// Its guides in order, how far you are in each and in all; the owner orders, removes and shares it. Sharing a folder
// also opens its guides to whoever has the link (asked once, his decision of 2026-12-04, with the guides named).
async function guideInfo(g) {
  try {
    const s = await getDoc(doc(db, 'publicas', g.id));
    if (s.exists()) return { ...fromPublica(s), ok: true };
  } catch { /* not shared */ }
  try {
    const s = await getDoc(doc(db, 'trabajos', g.id));
    if (s.exists()) { const d = s.data(); return { id: g.id, kind: g.kind, title: d.title, course: d.course ?? '', owner: d.owner, deadline: String(d.deadline ?? '').slice(0, 10), visibility: d.prefs?.visibility ?? 'private', updated: d.updated?.toMillis?.() ?? 0, ok: true, privada: (d.prefs?.visibility ?? 'private') === 'private' }; }
  } catch { /* not a member */ }
  const l = lecturas?.get(g.id);
  return { id: g.id, kind: g.kind, title: l?.titulo || 'Guía no disponible', course: l?.course ?? '', ownerName: l?.ownerName ?? '', ok: false };
}
export async function renderCarpeta(el, id, { share } = {}) {
  el.innerHTML = '<p class="status">Abriendo la carpeta…</p>';
  await loadLecturas(true);
  const f = await getFolder(id).catch(() => null);
  if (!f) { el.innerHTML = '<div class="es-empty glass"><p><b>Esta carpeta no existe, o su dueño no la compartió.</b> Si te pasaron el enlace, pídele que la comparta «Con el enlace».</p><p><a href="#/guias">Ir a Guías</a></p></div>'; return; }
  const mine = f.owner === uid();
  const items = await Promise.all(f.guias.map(guideInfo));
  const done = items.filter((g) => stateOf(lecturas.get(g.id)) === 'hecha').length;
  const kept = mine ? false : await isKept(id);
  // A guide not opened yet still counts, by its size: the folder's total is of all its guides.
  const total = items.reduce((s, g) => s + (lecturas.get(g.id)?.total || g.temas || 0), 0);
  const hechos = items.reduce((s, g) => s + Math.min(lecturas.get(g.id)?.hechos ?? 0, lecturas.get(g.id)?.total ?? 0), 0);
  el.innerHTML = `<p class="kicker"><a class="link" href="${backTo.href}">← ${backTo.label}</a></p>
    <div class="page-head bb-fhead"><div><p class="bb-kind">📁 Carpeta ${mine ? `· ${esc(VIS[f.visibility])}` : `de <span class="no-i18n">${esc(f.ownerName || 'otro estudiante')}</span>`}</p>
      <h1 class="no-i18n" ${mine ? 'data-bb-edit="titulo"' : ''}>${esc(f.titulo)}</h1>${f.descripcion ? `<p class="lede-small no-i18n">${esc(f.descripcion)}</p>` : ''}</div>
      <div class="bb-fact">${mine ? `<button type="button" class="button primary" data-bc="share">Compartir…</button><button type="button" class="link" data-bc="rename">Cambiar el nombre</button>` : `<button type="button" class="button ${kept ? 'ghost' : 'primary'}" data-bc="keep">${kept ? '✓ En tu biblioteca' : 'Guardar en tu biblioteca'}</button>`}</div></div>
    ${items.length ? `<div class="bb-ftotal glass"><p><b>${items.length} ${items.length === 1 ? 'guía' : 'guías'}</b> · ${done} ${done === 1 ? 'terminada' : 'terminadas'}${total && hechos ? ` · llevas ${Math.round((100 * hechos) / total)}% de todo` : ''}</p>${total && hechos ? `<span class="bb-bar" style="--bb-p:${Math.round((100 * hechos) / total)}%" aria-hidden="true"></span>` : ''}</div>` : ''}
    <div class="bb-share" hidden></div>
    ${items.length ? `<ol class="bb-flist">${items.map((g, i) => `<li class="${g.ok ? '' : 'gone'}"><span class="bb-n">${i + 1}</span>${cardHTML(g, { actions: mine ? `<button type="button" class="link" data-bc="up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button type="button" class="link" data-bc="down" data-i="${i}" ${i < items.length - 1 ? '' : 'disabled'} aria-label="Bajar">↓</button><button type="button" class="link danger" data-bc="out" data-i="${i}">Quitar</button>` : '' })}${g.ok ? '' : '<p class="fine bb-gone">Esta guía ya no está disponible: su dueño la hizo privada o la borró.</p>'}</li>`).join('')}</ol>`
      : `<div class="es-empty glass"><p><b>La carpeta está vacía.</b> ${mine ? 'En Estudiar o en Guías, toca «+ Carpeta» en una guía para agregarla aquí.' : ''}</p></div>`}
    ${mine ? '<p class="fine bb-fdel"><button type="button" class="link danger" data-bc="delete">Eliminar la carpeta…</button> <span>(las guías no se borran)</span></p>' : ''}`;
  el.onclick = async (ev) => {
    const b = ev.target.closest('[data-bc]'); if (!b) return;
    const k = b.dataset.bc; const i = Number(b.dataset.i);
    try {
      if (k === 'keep') { await keepFolder(id, !kept); toast(kept ? 'La quitaste de tu biblioteca.' : 'Guardada: la encuentras en Estudiar y en Guías, en «Carpetas».'); return renderCarpeta(el, id); }
      if (k === 'up' || k === 'down') { const j = k === 'up' ? i - 1 : i + 1; [f.guias[i], f.guias[j]] = [f.guias[j], f.guias[i]]; await saveFolder(f); return renderCarpeta(el, id); }
      if (k === 'out') { f.guias.splice(i, 1); await saveFolder(f); toast('Quitada de la carpeta (la guía sigue existiendo).'); return renderCarpeta(el, id); }
      if (k === 'rename') {
        const h = $('.bb-fhead', el);
        h.querySelector('.bb-rename')?.remove();
        h.insertAdjacentHTML('beforeend', `<form class="bb-pop glass bb-rename"><label class="field"><span>Nombre</span><input name="t" maxlength="100" required value="${esc(f.titulo)}"></label><label class="field"><span>De qué se trata <small>(opcional)</small></span><input name="d" maxlength="600" value="${esc(f.descripcion)}"></label><div class="bb-pop-act"><button type="button" class="link mut" data-x>Cancelar</button><button class="button primary small">Guardar</button></div></form>`);
        const form = h.querySelector('.bb-rename');
        form.querySelector('input').focus();
        form.querySelector('[data-x]').onclick = () => form.remove();
        form.onsubmit = async (e2) => { e2.preventDefault(); const fd = new FormData(form); f.titulo = String(fd.get('t')).trim() || f.titulo; f.descripcion = String(fd.get('d') ?? '').trim(); await saveFolder(f); renderCarpeta(el, id, { share }); };
        return;
      }
      if (k === 'delete') { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '¿Seguro? Toca otra vez para eliminar la carpeta'; return; } await deleteFolder(id); toast('Carpeta eliminada. Sus guías siguen en su lugar.'); location.hash = '#/guias'; return; }
      if (k === 'share') return shareBox(el, f, items, share);
      if (k === 'vis') {
        const v = b.dataset.v;
        const closed = items.filter((g) => g.ok && g.owner === uid() && g.privada);
        if (v !== 'private' && closed.length && b.dataset.sure !== '1') {
          b.dataset.sure = '1';
          $('.bb-share-warn', el).innerHTML = `<p class="tj-warn">Estas guías tuyas son privadas: ${closed.map((g) => `«<span class="no-i18n">${esc(g.title)}</span>»`).join(', ')}. Para que quien abra la carpeta pueda leerlas, Studium las dejará legibles con el enlace. <b>Toca otra vez «${esc(b.textContent)}» para hacerlo.</b></p>`;
          return;
        }
        if (v !== 'private') for (const g of closed) await share?.(g.id, 'link');
        f.visibility = v; await saveFolder(f);
        toast(v === 'private' ? 'Ahora solo tú ves la carpeta.' : v === 'link' ? 'Lista: la abre quien tenga el enlace.' : 'Lista: cualquiera en Studium puede encontrarla.');
        await renderCarpeta(el, id, { share }); return shareBox(el, { ...f }, items, share);
      }
      if (k === 'copy') { await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/carpeta/${id}`); toast('Enlace copiado.'); }
    } catch (e) { console.warn(e); toast('No se pudo hacer. Vuelve a intentar.'); }
  };
}
function shareBox(el, f, items, share) {
  const box = $('.bb-share', el);
  box.hidden = false;
  const others = items.filter((g) => g.ok && g.owner && g.owner !== uid() && g.visibility === 'link');
  box.innerHTML = `<div class="glass bb-sharebox"><p class="bb-pop-h">¿Quién ve esta carpeta?</p>
    <div class="tj-seg" role="radiogroup">${[['private', '🔒 Solo tú'], ['link', '🔗 Con el enlace'], ['public', '🌐 Todo Studium']].map(([v, t]) => `<button type="button" class="${f.visibility === v ? 'on' : ''}" data-bc="vis" data-v="${v}" aria-pressed="${f.visibility === v}">${t}</button>`).join('')}</div>
    <div class="bb-share-warn"></div>
    ${f.visibility !== 'private' ? `<p><button type="button" class="button small" data-bc="copy">Copiar el enlace</button> <span class="fine">Quien lo abra ve las ${items.length} guías en este orden, con su propio avance.</span></p>` : '<p class="fine">Elige «Con el enlace» para compartirla con tus compañeros.</p>'}
    ${others.length ? `<p class="fine">${others.length} ${others.length === 1 ? 'guía es' : 'guías son'} de otras personas y se comparten solo con enlace: quien abra tu carpeta podrá leerlas.</p>` : ''}</div>`;
}
