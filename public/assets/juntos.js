// «Tu horario con tus amigos» and «¿Cuándo podemos todos?» (docs/v0.6.0.md §6; his words: "en vez de hacer los polls en
// Whatsapp", "deberías poder compartir este horario con tus amigos si es que tú lo quisieras"). In «Comunidad», under
// the friends: the person chooses, friend by friend, whether that friend sees nothing (default), only the busy hours,
// or the classes too. With the friends who shared theirs, the week shows when all of them are free, computed here,
// deterministically, with no AI; an hour is proposed with one tap, each friend says «Puedo» or «No puedo», and when
// everyone can, each one adds it to their own «Fechas y entregas».
// Data (firestore.rules): horarioAmigos/{owner}__{friend} {owner, friend, share: 'busy'|'detail', busy: [{d, s, e, n?}]},
// quedadas/{id} {by, para: [uid…], title, date, s, e, si: [uid…], no: [uid…]}.
import {
  doc, getDoc, getDocs, setDoc, deleteDoc, addDoc, updateDoc, collection, query, where, arrayUnion, arrayRemove, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth, loadSchedule } from './data.js';
import { prefs } from './prefs.js';
import { listFriends } from './amigos.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => auth.currentUser?.uid ?? '';
const FROM = 7 * 60; // 7:00
const ROWS = 30; // half hours until 22:00
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const SHARES = { none: 'No ve tu horario', busy: 'Ve tus horas ocupadas', detail: 'Ve tus clases' };
const LENS = [[2, '1 hora'], [3, '1 h 30'], [4, '2 horas'], [1, '30 min']];
const hhmm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monday = (d = new Date()) => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const dayDate = (week, d) => { const x = new Date(week); x.setDate(x.getDate() + d); return x; };
const pairId = (owner, friend) => `${owner}__${friend}`;
const slotStart = (r) => FROM + r * 30;
const busyAt = (list, d, r) => (list ?? []).filter((b) => b.d === d && Math.max(b.s, slotStart(r)) < Math.min(b.e, slotStart(r) + 30));

let box = null;
let toast = () => {};
let S = null;

// My week, from «Mi horario» (the definitive one, or the draft in use), as blocks {d, s, e, n}.
async function myBlocks() {
  const sched = await loadSchedule(uid()).catch(() => null);
  const o = sched?.mine?.classes?.length ? sched.mine : sched?.options?.[sched?.active ?? 0];
  return (o?.classes ?? []).flatMap((c) => (c.slots ?? []).map((x) => ({ d: Number(x.d), s: Number(x.s), e: Number(x.e), n: String(c.name ?? '').slice(0, 40) })))
    .filter((b) => Number.isInteger(b.d) && b.d >= 0 && b.d < 7 && b.s < b.e).slice(0, 80);
}
const shareOf = (blocks, share) => blocks.map(({ d, s, e, n }) => (share === 'detail' ? { d, s, e, n } : { d, s, e }));

async function load() {
  const start = monday(); if ([0, 6].includes(new Date().getDay())) start.setDate(start.getDate() + 7);
  S = { friends: [], mine: {}, theirs: {}, blocks: [], pick: new Set(), len: 2, week: start, weekShift: 0, sel: null, quedadas: [], error: '', title: 'Estudiar juntos' };
  try {
    const [friends, blocks] = await Promise.all([listFriends(), myBlocks()]);
    S.friends = friends; S.blocks = blocks;
    await Promise.all(friends.map(async (f) => {
      const [out, inn] = await Promise.all([getDoc(doc(db, 'horarioAmigos', pairId(uid(), f.uid))).catch(() => null), getDoc(doc(db, 'horarioAmigos', pairId(f.uid, uid()))).catch(() => null)]);
      S.mine[f.uid] = out?.exists() ? out.data().share : 'none';
      if (inn?.exists()) { S.theirs[f.uid] = { share: inn.data().share, busy: inn.data().busy ?? [] }; S.pick.add(f.uid); }
      // What a friend sees follows «Mi horario»: when it changed, their copy is brought up to date.
      if (out?.exists()) {
        const now = shareOf(blocks, out.data().share);
        if (JSON.stringify(now) !== JSON.stringify(out.data().busy ?? [])) await saveShare(f.uid, out.data().share).catch(() => {});
      }
    }));
    const q = await getDocs(query(collection(db, 'quedadas'), where('para', 'array-contains', uid())));
    S.quedadas = q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => `${a.date}${a.s}`.localeCompare(`${b.date}${b.s}`));
  } catch (e) { console.warn('juntos', e); S.error = 'No pude cargar los horarios de tus amigos. Recarga la página.'; }
}
async function saveShare(friend, share) {
  const ref = doc(db, 'horarioAmigos', pairId(uid(), friend));
  if (share === 'none') { await deleteDoc(ref); return; }
  await setDoc(ref, { owner: uid(), friend, share, busy: shareOf(S.blocks, share), updated: serverTimestamp() });
}

const nameOf = (u) => (u === uid() ? 'Tú' : S.friends.find((f) => f.uid === u)?.name ?? 'Alguien');
const people = () => [uid(), ...[...S.pick].filter((u) => S.theirs[u])];
const blocksOf = (u) => (u === uid() ? S.blocks : S.theirs[u]?.busy ?? []);
const past = (d, r) => { const at = dayDate(S.week, d); at.setMinutes(slotStart(r)); return at < new Date(); };
// For each half hour: who is free and who is busy (and with what, when they shared their classes).
function cell(d, r) {
  const free = []; const busy = [];
  for (const u of people()) { const b = busyAt(blocksOf(u), d, r); (b.length ? busy : free).push({ u, n: b.find((x) => x.n)?.n ?? '' }); }
  return { free, busy };
}
function best() {
  const n = people().length;
  const res = [];
  for (let d = 0; d < 6; d += 1) {
    for (let r = 0; r + S.len <= ROWS; r += 1) {
      if (past(d, r)) continue;
      const k = Math.min(...Array.from({ length: S.len }, (_, i) => cell(d, r + i).free.length));
      if (k === n) res.push({ d, r });
    }
  }
  // The first free hours of each day, spread over the week: at most three, never two that overlap.
  const picked = [];
  for (const o of res) { if (picked.length >= 3) break; if (!picked.some((p) => p.d === o.d)) picked.push(o); }
  return picked;
}
const when = (d, r, len) => `${DAYS[d]} ${dayDate(S.week, d).getDate()} · ${hhmm(slotStart(r))}–${hhmm(slotStart(r + len))}`;

function shareHTML() {
  if (!S.friends.length) return '';
  return `<div class="hj-share"><h3>Quién ve tu horario</h3>
    <p class="fine">Tu horario es privado: cada amigo ve solo lo que eliges aquí, y lo deja de ver si dejan de ser amigos. ${S.blocks.length ? '' : 'Aún no tienes clases en <a href="#/horario">Mi horario</a>: tus amigos verían la semana libre.'}</p>
    <ul class="hj-list">${S.friends.map((f) => `<li><b class="no-i18n">${esc(f.name)}</b>
      <select data-hj-share="${esc(f.uid)}" aria-label="Qué ve ${esc(f.name)} de tu horario">${Object.entries(SHARES).map(([k, v]) => `<option value="${k}" ${S.mine[f.uid] === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <small>${S.theirs[f.uid] ? `Te compartió ${S.theirs[f.uid].share === 'detail' ? 'sus clases' : 'sus horas ocupadas'}` : 'No te ha compartido su horario'}</small></li>`).join('')}</ul></div>`;
}
function gridHTML() {
  const n = people().length;
  const sel = S.sel;
  return `<div class="hj-grid" role="grid" aria-label="Semana: horas libres en común">
    <span></span>${SHORT.map((d, i) => `<b>${d}<small>${dayDate(S.week, i).getDate()}</small></b>`).join('')}
    ${Array.from({ length: ROWS }, (_, r) => `<span class="hj-h">${r % 2 ? '' : hhmm(slotStart(r))}</span>${Array.from({ length: 6 }, (_, d) => {
    const c = cell(d, r);
    const k = c.free.length / Math.max(1, n);
    const on = sel && sel.d === d && r >= sel.r && r < sel.r + S.len;
    const tip = [`${DAYS[d]} ${hhmm(slotStart(r))}`, c.free.length === n ? 'todos libres' : `libres: ${c.free.map((x) => nameOf(x.u)).join(', ') || 'nadie'}`,
      c.busy.length ? `ocupados: ${c.busy.map((x) => (x.n ? `${nameOf(x.u)} (${x.n})` : nameOf(x.u))).join(', ')}` : ''].filter(Boolean).join(' · ');
    return `<i data-hj-cell="${d}.${r}" class="${k === 1 ? 'all' : ''} ${past(d, r) ? 'past' : ''} ${on ? 'sel' : ''}" style="--k:${k.toFixed(2)}" title="${esc(tip)}"></i>`;
  }).join('')}`).join('')}</div>`;
}
function quedadaHTML(q) {
  const all = q.para.every((u) => (q.si ?? []).includes(u));
  const added = (prefs.get().deadlines ?? []).some((d) => d.date === q.date && d.time === hhmm(q.s).padStart(5, '0') && d.text === q.title);
  const [y, m, d] = q.date.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  return `<li class="hj-q ${all ? 'fixed' : ''}"><div><b>${esc(q.title)}</b> · ${esc(DAYS[(day.getDay() + 6) % 7].toLowerCase())} ${day.getDate()}, ${hhmm(q.s)}–${hhmm(q.e)}
      <br><small>${all ? '✓ Todos pueden' : `Pueden: ${(q.si ?? []).map(nameOf).map(esc).join(', ') || 'nadie aún'}${(q.no ?? []).length ? ` · No: ${q.no.map(nameOf).map(esc).join(', ')}` : ''}`} · propuso ${esc(nameOf(q.by))}</small></div>
    <span class="hj-vote">${all
    ? (added ? '<small>✓ En tus fechas</small>' : `<button type="button" class="button primary small" data-hj="add" data-id="${esc(q.id)}">Agregar a mis fechas</button>`)
    : `<button type="button" class="button small ${(q.si ?? []).includes(uid()) ? 'primary' : 'ghost'}" data-hj="si" data-id="${esc(q.id)}">Puedo</button><button type="button" class="button small ${(q.no ?? []).includes(uid()) ? 'red' : 'ghost'}" data-hj="no" data-id="${esc(q.id)}">No puedo</button>`}
    ${q.by === uid() ? `<button type="button" class="link mut" data-hj="drop" data-id="${esc(q.id)}">Cancelar</button>` : ''}</span></li>`;
}
function html() {
  if (S.error) return `<section class="hj-panel glass"><h2>Tu horario con tus amigos</h2><p class="tj-warn" role="alert">${esc(S.error)}</p></section>`;
  if (!S.friends.length) return '';
  const shared = S.friends.filter((f) => S.theirs[f.uid]);
  const top = best();
  const sel = S.sel;
  const upcoming = S.quedadas.filter((q) => q.date >= iso(new Date()));
  return `<section class="hj-panel glass" aria-labelledby="hj-title">
    <h2 id="hj-title">Tu horario con tus amigos</h2>
    ${shareHTML()}
    <div class="hj-when"><h3>¿Cuándo podemos todos?</h3>
    ${!shared.length ? '<p class="fine">Cuando un amigo te comparta su horario, aquí verás las horas en que todos están libres. Compártele el tuyo primero: así se anima.</p>'
    : `<p class="fine">Con tu horario y el de quienes te lo compartieron. Elige con quiénes, y cuánto dura.</p>
      <div class="hj-who">${shared.map((f) => `<label class="chip"><input type="checkbox" data-hj-pick="${esc(f.uid)}" ${S.pick.has(f.uid) ? 'checked' : ''}><span class="no-i18n">${esc(f.name)}</span></label>`).join('')}
        <label class="hj-len">Dura <select data-hj-len>${LENS.map(([v, l]) => `<option value="${v}" ${S.len === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <span class="hj-week"><button type="button" class="link" data-hj="prev" ${S.weekShift ? '' : 'disabled'} aria-label="Semana anterior">‹</button> Semana del ${dayDate(S.week, 0).getDate()} <button type="button" class="link" data-hj="next" ${S.weekShift >= 3 ? 'disabled' : ''} aria-label="Semana siguiente">›</button></span></div>
      ${top.length ? `<p class="hj-best">Todos libres: ${top.map((o) => `<button type="button" class="chip" data-hj="pick-best" data-at="${o.d}.${o.r}">${esc(when(o.d, o.r, S.len))}</button>`).join(' ')}</p>`
    : '<p class="hj-best fine">Esta semana no hay una hora en que todos estén libres por ese tiempo. Prueba con menos tiempo, con menos personas o con la semana siguiente.</p>'}
      ${gridHTML()}
      <p class="fine hj-legend"><i class="all"></i> todos libres <i style="--k:.5"></i> algunos libres · pulsa una hora para proponerla</p>
      ${sel ? `<form class="hj-propose" data-hj-form><b>${esc(when(sel.d, sel.r, S.len))}</b>
        <label class="field"><span>Para qué</span><input name="title" maxlength="80" value="${esc(S.title)}"></label>
        <button type="submit" class="button primary small">Proponerla a ${people().length - 1 === 1 ? esc(nameOf(people()[1])) : `${people().length - 1} amigos`}</button>
        <button type="button" class="link" data-hj="unsel">Cancelar</button></form>` : ''}`}
    </div>
    ${upcoming.length ? `<div class="hj-props"><h3>Reuniones propuestas</h3><ul>${upcoming.map(quedadaHTML).join('')}</ul></div>` : ''}
  </section>`;
}
const paint = () => { if (box?.isConnected) box.innerHTML = html(); };

export async function renderJuntos(el) {
  box = el;
  if (!uid()) { el.innerHTML = ''; return; }
  await load();
  paint();
}
// When a friendship ends: what this person shared with the other one goes away with it.
export async function forgetFriend(other) {
  await deleteDoc(doc(db, 'horarioAmigos', pairId(uid(), other))).catch(() => {});
  await deleteDoc(doc(db, 'horarioAmigos', pairId(other, uid()))).catch(() => {});
}

export function mountJuntos(t) {
  toast = t;
  document.addEventListener('change', async (e) => {
    if (!box?.contains(e.target) || !S) return;
    const share = e.target.closest('[data-hj-share]');
    if (share) {
      const f = share.dataset.hjShare; const v = share.value; share.disabled = true;
      try { await saveShare(f, v); S.mine[f] = v; toast(v === 'none' ? 'Ya no ve tu horario.' : v === 'detail' ? 'Ahora ve tus clases.' : 'Ahora ve tus horas ocupadas, sin las materias.'); } catch (err) { console.warn(err); toast('No se pudo guardar. Inténtalo otra vez.'); }
      paint(); return;
    }
    const pick = e.target.closest('[data-hj-pick]');
    if (pick) { if (pick.checked) S.pick.add(pick.dataset.hjPick); else S.pick.delete(pick.dataset.hjPick); S.sel = null; paint(); return; }
    if (e.target.closest('[data-hj-len]')) { S.len = Number(e.target.value) || 2; S.sel = null; paint(); }
  });
  document.addEventListener('click', async (e) => {
    if (!box?.contains(e.target) || !S) return;
    const c = e.target.closest('[data-hj-cell]');
    if (c && !c.classList.contains('past')) { const [d, r] = c.dataset.hjCell.split('.').map(Number); S.sel = { d, r: Math.min(r, ROWS - S.len) }; paint(); box.querySelector('[data-hj-form] input')?.focus(); return; }
    const b = e.target.closest('[data-hj]');
    if (!b) return;
    const kind = b.dataset.hj;
    if (kind === 'unsel') { S.sel = null; paint(); return; }
    if (kind === 'pick-best') { const [d, r] = b.dataset.at.split('.').map(Number); S.sel = { d, r }; paint(); return; }
    if (kind === 'prev' || kind === 'next') { const k = kind === 'next' ? 1 : -1; S.weekShift += k; S.week = dayDate(S.week, 7 * k); S.sel = null; paint(); return; }
    const q = S.quedadas.find((x) => x.id === b.dataset.id);
    if (!q) return;
    b.disabled = true;
    try {
      if (kind === 'si' || kind === 'no') {
        const other = kind === 'si' ? 'no' : 'si';
        const has = (q[kind] ?? []).includes(uid());
        await updateDoc(doc(db, 'quedadas', q.id), { [kind]: has ? arrayRemove(uid()) : arrayUnion(uid()), [other]: arrayRemove(uid()) });
        q[kind] = has ? q[kind].filter((u) => u !== uid()) : [...(q[kind] ?? []), uid()];
        q[other] = (q[other] ?? []).filter((u) => u !== uid());
      } else if (kind === 'add') {
        const list = prefs.get().deadlines ?? [];
        prefs.set({ deadlines: [...list, { id: `q${Date.now().toString(36)}`, text: q.title, date: q.date, time: hhmm(q.s).padStart(5, '0'), kind: 'reunion' }] });
        toast('Agregada a tus fechas.');
      } else if (kind === 'drop') {
        await deleteDoc(doc(db, 'quedadas', q.id));
        S.quedadas = S.quedadas.filter((x) => x.id !== q.id);
        toast('Propuesta cancelada.');
      }
    } catch (err) { console.warn(err); toast('No se pudo: inténtalo otra vez.'); }
    paint();
  });
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest?.('[data-hj-form]');
    if (!form || !S?.sel) return;
    e.preventDefault();
    const title = String(form.title.value || 'Estudiar juntos').trim().slice(0, 80) || 'Estudiar juntos';
    const { d, r } = S.sel;
    const q = { by: uid(), para: people().slice(0, 8), title, date: iso(dayDate(S.week, d)), s: slotStart(r), e: slotStart(r + S.len), si: [uid()], no: [] };
    form.querySelector('button[type=submit]').disabled = true;
    try {
      const ref = await addDoc(collection(db, 'quedadas'), { ...q, created: serverTimestamp() });
      S.quedadas = [...S.quedadas, { id: ref.id, ...q }].sort((a, b) => `${a.date}${a.s}`.localeCompare(`${b.date}${b.s}`));
      S.sel = null; S.title = title;
      toast('Propuesta enviada: tus amigos la ven en su Comunidad.');
    } catch (err) { console.warn(err); toast('No se pudo proponer. Inténtalo otra vez.'); }
    paint();
  });
}
