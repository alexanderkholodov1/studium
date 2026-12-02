// «Grupos de estudio» (plan §5, his choice: by invitation, without chat). A group is a room with a code, the same kind
// of code as friends', renewable by its creator, who can also remove a member. It has a shared focus timer (the home's,
// for everyone), shared music (musica.js), who is here and who is studying now, fixed positive reactions, and «¿A
// quién le toca?» (decidir.js) among who is here. There is no free text in a group.
// Live updates: the rest of Studium reads with firestore-lite (no listeners); an OPEN group listens with the full
// Firestore SDK, loaded only then, to two things: the group's document and its members (his decision, 2026-12-01,
// as recommended). Presence is written on real events (opening the room, starting the timer, a reaction, leaving),
// never on a timer; a page that shows a countdown only redraws itself.
// Reads, a group of six for two hours: opening, 1 + 6 per person (42); each change is read once by each listener:
// ~40 timer, music and presence changes and ~40 reactions → ~80 × 6 = 480; about 520 reads in all, well inside the
// free 50,000 a day. Data: grupos/{gid} {name, owner, code, members[≤12], created, updated, timer, music, joined?};
// grupos/{gid}/miembros/{uid} {name, here, studying, seen, react}; grupoCodes/{code} {gid, name, updated}.
import {
  doc, getDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, arrayUnion, arrayRemove,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { app, db, auth } from './data.js';
import { myName, codeIn } from './amigos.js';
import { prefs } from './prefs.js';
import { sfx } from './sfx.js';
import { burst } from './play.js';
import { joinGroupMusic, leaveGroupMusic, setLead, applyGroup } from './musica.js';
import { decideAmong } from './decidir.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, r = document) => r.querySelector(s);
const uid = () => auth.currentUser?.uid ?? '';
const CODE = /^[A-Za-z0-9_-]{24,64}$/;
export const MAX_MEMBERS = 12;
// Fixed, positive reactions (no free text in a group). The same ids as the rules.
export const REACTIONS = [['aplauso', '👏', '¡Bien!'], ['fuerza', '💪', '¡Tú puedes!'], ['fuego', '🔥', '¡Imparable!'], ['cafe', '☕', 'Pausa merecida'], ['estrella', '⭐', '¡Lo lograste!']];
const STALE = 4 * 3600e3; // someone marked «here» but not seen for four hours has gone

const rand = (n) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const linkOf = (code) => `${location.origin}${location.pathname}#/grupos/${code}`;

/* ---------- the live SDK, only for an open group ---------- */
let F = null;
async function live() {
  if (F) return F;
  const m = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore.js');
  const fdb = m.getFirestore(app);
  const emu = globalThis.STUDIUM_EMULATORS;
  if (emu) { try { m.connectFirestoreEmulator(fdb, '127.0.0.1', emu.firestore); } catch { /* already */ } }
  F = { m, db: fdb };
  return F;
}

/* ---------- groups, read and written with lite ---------- */
export async function myGroups() {
  if (!uid()) return [];
  const s = await getDocs(query(collection(db, 'grupos'), where('members', 'array-contains', uid())));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
}
export async function createGroup(name) {
  const gid = rand(12); const code = rand(24); const me = await myName();
  const b = writeBatch(db);
  b.set(doc(db, 'grupos', gid), { name, owner: uid(), code, members: [uid()], created: serverTimestamp(), updated: serverTimestamp() });
  b.set(doc(db, 'grupoCodes', code), { gid, name, updated: serverTimestamp() });
  b.set(doc(db, 'grupos', gid, 'miembros', uid()), { name: me, here: false, studying: false, seen: serverTimestamp() });
  await b.commit();
  return gid;
}
export async function codeInfo(code) {
  if (!CODE.test(code)) return null;
  const s = await getDoc(doc(db, 'grupoCodes', code)).catch(() => null);
  return s?.exists() ? { code, ...s.data() } : null;
}
// Joining with the code: the person adds only themselves, proving the code (the rules compare it with the group's).
export async function join(code) {
  const g = await codeInfo(code);
  if (!g) throw new Error('Ese enlace de grupo ya no sirve: pide uno nuevo a quien lo creó.');
  const b = writeBatch(db);
  b.update(doc(db, 'grupos', g.gid), { members: arrayUnion(uid()), joined: code, updated: serverTimestamp() });
  b.set(doc(db, 'grupos', g.gid, 'miembros', uid()), { name: await myName(), here: false, studying: false, seen: serverTimestamp() });
  await b.commit().catch((e) => { throw new Error(/permission/i.test(e.message) ? 'No pude unirte: el grupo está lleno o el enlace cambió.' : 'No pude unirte. Inténtalo otra vez.'); });
  return g;
}
export async function leave(gid) {
  const b = writeBatch(db);
  b.update(doc(db, 'grupos', gid), { members: arrayRemove(uid()), updated: serverTimestamp() });
  b.delete(doc(db, 'grupos', gid, 'miembros', uid()));
  await b.commit();
}
async function removeMember(g, other) {
  const b = writeBatch(db);
  b.update(doc(db, 'grupos', g.id), { members: arrayRemove(other), updated: serverTimestamp() });
  b.delete(doc(db, 'grupos', g.id, 'miembros', other));
  await b.commit();
}
async function renewCode(g) {
  const code = rand(24);
  const b = writeBatch(db);
  b.update(doc(db, 'grupos', g.id), { code, updated: serverTimestamp() });
  b.delete(doc(db, 'grupoCodes', g.code));
  b.set(doc(db, 'grupoCodes', code), { gid: g.id, name: g.name, updated: serverTimestamp() });
  await b.commit();
  return code;
}
async function closeGroup(g) {
  const ms = await getDocs(collection(db, 'grupos', g.id, 'miembros'));
  const b = writeBatch(db);
  for (const m of ms.docs) b.delete(m.ref);
  b.delete(doc(db, 'grupoCodes', g.code));
  b.delete(doc(db, 'grupos', g.id));
  await b.commit();
}

/* ---------- the panel ---------- */
let box = null;
let toast = () => {};
const S = { list: [], offer: null, error: '', note: '', busy: false, room: null };
// room: { id, g (group doc), members: Map uid → member, unsub: [], lastReact: Map, tick }

const hereNow = (m) => m?.here && (!m.seen || Date.now() - m.seen < STALE);
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function left(t) {
  if (!t) return null;
  return t.run ? Math.max(0, Math.round((t.ends - Date.now()) / 1000)) : t.left;
}

function listHTML() {
  return `<h2>Grupos de estudio</h2>
    <p class="muted">Una sala para estudiar con otros: el mismo temporizador, la misma música, quién está estudiando y reacciones. Sin chat: aquí se estudia.</p>
    ${S.offer ? offerHTML() : ''}
    ${S.error ? `<p class="msg bad" role="alert">${esc(S.error)}</p>` : ''}${S.note ? `<p class="msg" role="status">${esc(S.note)}</p>` : ''}
    ${S.list.length ? `<ul class="gr-list">${S.list.map((g) => `<li><div><b>${esc(g.name)}</b><small>${g.members.length} ${g.members.length === 1 ? 'persona' : 'personas'}${g.owner === uid() ? ' · lo creaste tú' : ''}</small></div><button type="button" class="button primary small" data-gr="open" data-id="${esc(g.id)}">Entrar</button></li>`).join('')}</ul>` : '<p class="fine">Aún no estás en ningún grupo.</p>'}
    <div class="gr-new">
      <form data-gr-form="create"><label class="field"><span>Crear un grupo</span><input name="name" maxlength="60" required placeholder="Ej.: Cálculo II, para el parcial"></label><button class="button primary small">Crear</button></form>
      <form data-gr-form="join"><label class="field"><span>Unirte con un enlace</span><input name="code" autocomplete="off" required placeholder="Pega el enlace del grupo"></label><button class="button ghost small">Unirme</button></form>
    </div>`;
}
function offerHTML() {
  const o = S.offer;
  if (o.bad) return '<div class="gr-offer"><p>Ese enlace de grupo ya no sirve: pide uno nuevo a quien lo creó.</p><button type="button" class="link" data-gr="offer-close">Cerrar</button></div>';
  if (o.member) return `<div class="gr-offer"><p>Ya estás en <b>${esc(o.name)}</b>.</p><button type="button" class="button primary small" data-gr="open" data-id="${esc(o.gid)}">Entrar</button></div>`;
  return `<div class="gr-offer"><p>Te invitaron al grupo de estudio <b>${esc(o.name)}</b>. Sus miembros verán el nombre con el que te llaman tus amigos, si estás en la sala y si estás estudiando.</p>
    <div class="actions"><button type="button" class="button primary" data-gr="join" ${S.busy ? 'disabled' : ''}>Unirme</button><button type="button" class="button ghost" data-gr="offer-close">Ahora no</button></div></div>`;
}

function roomHTML() {
  const r = S.room; const g = r.g;
  if (!g) return '<p class="status">Entrando al grupo…</p>';
  const mine = g.owner === uid();
  const t = g.timer;
  const l = left(t);
  const total = t?.total ?? (prefs.get().focus?.study ?? 25) * 60;
  const ms = [...r.members.entries()].filter(([u]) => g.members.includes(u));
  const here = ms.filter(([, m]) => hereNow(m));
  const studying = t?.run && t.mode === 'study';
  return `<div class="gr-room-head"><button type="button" class="link" data-gr="close">← Mis grupos</button><h2>${esc(g.name)}</h2><span class="gr-here">${here.length} en la sala</span></div>
    <div class="gr-room">
      <section class="gr-timer ${t?.run ? 'run' : ''} ${t?.mode === 'rest' ? 'rest' : ''}" aria-label="Temporizador del grupo">
        <span class="gr-mode">${t?.mode === 'rest' ? 'Descanso' : 'Estudio'}</span>
        <b class="gr-clock" data-gr-clock>${fmt(l ?? total)}</b>
        <div class="gr-bar"><i style="width:${Math.max(0, Math.min(100, 100 - ((l ?? total) / total) * 100))}%"></i></div>
        <div class="actions">${t?.run ? '<button type="button" class="button ghost small" data-gr="pause">Pausar para todos</button>' : `<button type="button" class="button primary small" data-gr="start">${t && l > 0 && l < total ? 'Seguir' : 'Empezar'} para todos</button>`}
          <button type="button" class="link small" data-gr="mode">${t?.mode === 'rest' ? 'Pasar a estudio' : 'Pasar a descanso'}</button></div>
        <p class="fine">${t?.by && r.members.get(t.by) ? `Lo movió ${esc(r.members.get(t.by).name)}.` : 'Cualquiera del grupo lo mueve, y cambia para todos.'}</p>
      </section>
      <section class="gr-people" aria-label="Quién está">
        <ul>${ms.map(([u, m]) => `<li class="${hereNow(m) ? 'here' : ''} ${hereNow(m) && studying ? 'studying' : ''}" data-gr-person="${esc(u)}"><span class="gr-av" aria-hidden="true">${esc((m.name || '?').slice(0, 1).toUpperCase())}</span><span><b>${esc(m.name)}${u === uid() ? ' (tú)' : ''}</b><small>${hereNow(m) ? (studying ? 'estudiando' : 'en la sala') : 'no está'}${u === g.owner ? ' · creó el grupo' : ''}</small></span>${mine && u !== uid() ? `<button type="button" class="link small" data-gr="remove" data-uid="${esc(u)}">Quitar</button>` : ''}${r.bubble?.[u] ? `<em class="gr-bubble">${r.bubble[u]}</em>` : ''}</li>`).join('')}</ul>
        <div class="gr-reacts" role="group" aria-label="Reaccionar">${REACTIONS.map(([k, e, label]) => `<button type="button" data-gr-react="${k}" title="${esc(label)}" aria-label="${esc(label)}">${e}</button>`).join('')}</div>
        <div class="actions"><button type="button" class="button ghost small" data-gr="turn" ${here.length < 2 ? 'disabled title="Hacen falta dos en la sala"' : ''}>¿A quién le toca?</button></div>
      </section>
    </div>
    <details class="gr-admin"><summary>Invitar y ajustes del grupo</summary>
      <p>Pasa este enlace solo a quien quieras en el grupo (hasta ${MAX_MEMBERS} personas):</p>
      <div class="gr-link"><input readonly value="${esc(linkOf(g.code))}" aria-label="Enlace del grupo"><button type="button" class="button small" data-gr="copy">Copiar</button></div>
      <div class="actions">${mine ? '<button type="button" class="button ghost small" data-gr="renew">Hacer un enlace nuevo (el anterior deja de servir)</button>' : ''}
        ${mine ? (r.closing ? '<button type="button" class="button danger small" data-gr="close-group">Pulsa otra vez para cerrar el grupo para todos</button>' : '<button type="button" class="button ghost small" data-gr="close-ask">Cerrar el grupo</button>') : (r.leaving ? '<button type="button" class="button danger small" data-gr="leave">Pulsa otra vez para salir del grupo</button>' : '<button type="button" class="button ghost small" data-gr="leave-ask">Salir del grupo</button>')}</div>
    </details>`;
}
function paint() {
  if (!box?.isConnected) return;
  box.className = 'gr-panel glass';
  box.innerHTML = S.room ? roomHTML() : listHTML();
}

export async function renderGrupos(el, offerCode = '') {
  box = el;
  if (S.room) { paint(); return; }
  S.error = ''; S.note = ''; S.offer = null;
  box.className = 'gr-panel glass';
  box.innerHTML = '<p class="status">Cargando tus grupos…</p>';
  try { S.list = await myGroups(); } catch (e) { console.warn('grupos', e); S.error = 'No pude cargar tus grupos. Recarga la página.'; }
  if (offerCode) {
    const g = await codeInfo(offerCode);
    S.offer = !g ? { bad: true } : S.list.some((x) => x.id === g.gid) ? { ...g, member: true } : g;
  }
  paint();
  if (offerCode) box.scrollIntoView?.({ block: 'start' });
}

/* ---------- the open room ---------- */
async function me(fields) {
  const r = S.room; if (!r || !F) return;
  await F.m.setDoc(F.m.doc(F.db, 'grupos', r.id, 'miembros', uid()), { ...fields, seen: F.m.serverTimestamp() }, { merge: true }).catch((e) => console.warn('grupo', e));
}
async function shared(fields) {
  const r = S.room; if (!r || !F) return;
  await F.m.updateDoc(F.m.doc(F.db, 'grupos', r.id), { ...fields, updated: F.m.serverTimestamp() }).catch((e) => { console.warn('grupo', e); toast('No se pudo guardar en el grupo. Revisa tu internet.'); });
}
function clockTick() {
  const r = S.room;
  if (!r) return;
  const t = r.g?.timer;
  const el = box && $('[data-gr-clock]', box);
  if (el && t) {
    const l = left(t);
    el.textContent = fmt(l);
    const bar = $('.gr-bar i', box); if (bar) bar.style.width = `${Math.max(0, Math.min(100, 100 - (l / t.total) * 100))}%`;
    // The end is noticed by each page on its own; only the first to notice writes the next phase (the rules accept
    // the same change twice), so nobody's clock writes on a timer.
    if (t.run && l === 0 && !r.ended) { r.ended = true; sfx.chime?.(); nextPhase(t); }
  }
  r.tick = setTimeout(clockTick, 500);
}
function nextPhase(t) {
  const f = prefs.get().focus ?? { study: 25, rest: 5 };
  const mode = t.mode === 'study' ? 'rest' : 'study';
  const total = (mode === 'study' ? f.study : f.rest) * 60;
  shared({ timer: { mode, run: false, ends: 0, left: total, total, by: uid() } });
  if (mode === 'rest') me({ studying: false });
}
function memberOf(m) { return { name: String(m.name ?? '?'), here: !!m.here, studying: !!m.studying, seen: m.seen?.toMillis?.() ?? 0, react: m.react ?? null }; }

async function openRoom(id) {
  closeRoom(false);
  S.room = { id, g: null, members: new Map(), unsub: [], bubble: {}, seenReact: new Map() };
  paint();
  try { await live(); } catch { S.room = null; S.error = 'No pude abrir la sala: revisa tu internet.'; paint(); return; }
  const r = S.room; if (!r || r.id !== id) return;
  const gref = F.m.doc(F.db, 'grupos', id);
  r.unsub.push(F.m.onSnapshot(gref, (snap) => {
    if (!S.room || S.room.id !== id) return;
    if (!snap.exists() || !snap.data().members?.includes(uid())) { toast('Ya no estás en ese grupo.'); closeRoom(); return; }
    const before = r.g;
    r.g = { id, ...snap.data() };
    if (before?.timer?.ends !== r.g.timer?.ends || before?.timer?.run !== r.g.timer?.run) r.ended = false;
    const lead = r.g.music?.by === uid();
    setLead(lead, r.members.get(r.g.music?.by)?.name ?? '', r.g.name);
    if (r.g.music) applyGroup(r.g.music);
    if (!r.focusIn || !box?.contains(document.activeElement)) paint();
  }, (e) => { console.warn('grupo', e); toast('Se cortó la conexión con el grupo.'); }));
  r.unsub.push(F.m.onSnapshot(F.m.collection(F.db, 'grupos', id, 'miembros'), (snap) => {
    if (!S.room || S.room.id !== id) return;
    for (const c of snap.docChanges()) {
      if (c.type === 'removed') { r.members.delete(c.doc.id); continue; }
      const m = memberOf(c.doc.data());
      r.members.set(c.doc.id, m);
      // A reaction that arrived now (not one from before opening) floats over that person for a few seconds.
      const at = m.react?.t ?? 0; const was = r.seenReact.get(c.doc.id);
      r.seenReact.set(c.doc.id, at);
      if (was !== undefined && at > was && m.react?.k) floatReact(c.doc.id, m.react.k);
    }
    if (r.g?.music?.by) setLead(r.g.music.by === uid(), r.members.get(r.g.music.by)?.name ?? '');
    paint();
  }));
  joinGroupMusic({
    name: '', lead: false,
    tell: (s) => shared({ music: { kind: s.kind, ref: s.ref, title: s.title ?? '', playing: !!s.playing, at: Math.round((s.at ?? 0) * 10) / 10, index: s.index ?? 0, t: s.t ?? Date.now(), by: uid() } }),
    take: () => { const m = S.room?.g?.music; setLead(true); shared({ music: { ...(m ?? { kind: '', ref: '', title: '', playing: false, at: 0, index: 0 }), t: Date.now(), by: uid() } }); },
    refresh: () => { const m = S.room?.g?.music; if (m) applyGroup(m); },
  });
  await me({ name: await myName(), here: true, studying: false });
  clockTick();
  sfx.open?.();
}
function closeRoom(markGone = true) {
  const r = S.room;
  if (!r) return;
  clearTimeout(r.tick);
  for (const u of r.unsub) { try { u(); } catch { /* gone */ } }
  if (markGone && F) F.m.setDoc(F.m.doc(F.db, 'grupos', r.id, 'miembros', uid()), { here: false, studying: false, seen: F.m.serverTimestamp() }, { merge: true }).catch(() => {});
  leaveGroupMusic();
  S.room = null;
  paint();
}
function floatReact(who, k) {
  const r = S.room; if (!r) return;
  const e = REACTIONS.find((x) => x[0] === k)?.[1]; if (!e) return;
  r.bubble[who] = e;
  setTimeout(() => { if (S.room === r && r.bubble[who] === e) { delete r.bubble[who]; paint(); } }, 4000);
  paint();
  const el = box && $(`[data-gr-person="${who}"]`, box);
  const b = el?.getBoundingClientRect();
  if (b && prefs.get().ambience !== 'enfoque') burst(b.left + 24, b.top + b.height / 2, 8);
  sfx.pop?.();
}

export function mountGrupos(t) {
  toast = t ?? toast;
  // Leaving the page: «here» goes false (best effort: a closed tab may not finish it; four hours later it counts as gone).
  addEventListener('pagehide', () => { if (S.room && F) F.m.setDoc(F.m.doc(F.db, 'grupos', S.room.id, 'miembros', uid()), { here: false, studying: false, seen: F.m.serverTimestamp() }, { merge: true }).catch(() => {}); });
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest?.('[data-gr], [data-gr-react]');
    if (!b || !box?.contains(b)) return;
    if (b.dataset.grReact) {
      const k = b.dataset.grReact;
      if (S.room?.last && Date.now() - S.room.last < 1500) return; // one reaction at a time
      S.room.last = Date.now();
      floatReact(uid(), k);
      me({ react: { k, t: Date.now() } });
      return;
    }
    const kind = b.dataset.gr;
    const r = S.room; const g = r?.g;
    const work = async (fn) => { S.busy = true; b.disabled = true; try { await fn(); } catch (e) { console.warn(e); S.error = e.message || 'No se pudo: inténtalo otra vez.'; } finally { S.busy = false; if (!S.room) S.list = await myGroups().catch(() => S.list); paint(); } };
    if (kind === 'open') { S.offer = null; history.replaceState(null, '', `${location.pathname}#/comunidad`); await openRoom(b.dataset.id); return; }
    if (kind === 'close') { closeRoom(); S.list = await myGroups().catch(() => S.list); paint(); return; }
    if (kind === 'offer-close') { S.offer = null; history.replaceState(null, '', `${location.pathname}#/comunidad`); paint(); return; }
    if (kind === 'join') { await work(async () => { const j = await join(S.offer.code); S.offer = null; history.replaceState(null, '', `${location.pathname}#/comunidad`); toast(`Ahora estás en ${j.name}.`); await openRoom(j.gid); }); return; }
    if (!g) return;
    if (kind === 'start') {
      const f = prefs.get().focus ?? { study: 25, rest: 5 };
      const t = g.timer; const mode = t?.mode ?? 'study';
      const total = t?.total ?? (mode === 'study' ? f.study : f.rest) * 60;
      const l = t && t.left > 0 ? t.left : total;
      sfx.toggle?.(true);
      await shared({ timer: { mode, run: true, ends: Date.now() + l * 1000, left: l, total, by: uid() } });
      me({ studying: mode === 'study', here: true });
      return;
    }
    if (kind === 'pause') { sfx.toggle?.(false); await shared({ timer: { ...g.timer, run: false, left: left(g.timer), ends: 0, by: uid() } }); me({ studying: false }); return; }
    if (kind === 'mode') { const f = prefs.get().focus ?? { study: 25, rest: 5 }; const mode = g.timer?.mode === 'rest' ? 'study' : 'rest'; const total = (mode === 'study' ? f.study : f.rest) * 60; await shared({ timer: { mode, run: false, ends: 0, left: total, total, by: uid() } }); me({ studying: false }); return; }
    if (kind === 'turn') { decideAmong([...r.members.entries()].filter(([u, m]) => g.members.includes(u) && hereNow(m)).map(([, m]) => m.name)); return; }
    if (kind === 'copy') { await navigator.clipboard.writeText(linkOf(g.code)).then(() => toast('Enlace copiado. Pásalo solo a quien quieras en el grupo.'), () => toast('No pude copiarlo: selecciónalo y cópialo a mano.')); return; }
    if (kind === 'renew') { await work(async () => { await renewCode(g); toast('Listo: el enlace anterior ya no sirve.'); }); return; }
    if (kind === 'remove') { await work(() => removeMember(g, b.dataset.uid)); return; }
    if (kind === 'leave-ask') { r.leaving = true; paint(); return; }
    if (kind === 'close-ask') { r.closing = true; paint(); return; }
    if (kind === 'leave') { await work(async () => { const id = g.id; closeRoom(false); await leave(id); toast('Saliste del grupo.'); }); return; }
    if (kind === 'close-group') { await work(async () => { const gg = g; closeRoom(false); await closeGroup(gg); toast('El grupo se cerró.'); }); }
  });
  document.addEventListener('submit', async (ev) => {
    const f = ev.target.closest?.('[data-gr-form]');
    if (!f || !box?.contains(f)) return;
    ev.preventDefault();
    const btn = f.querySelector('button');
    btn.disabled = true; S.error = ''; S.note = '';
    try {
      if (f.dataset.grForm === 'create') {
        const name = f.name.value.trim().slice(0, 60);
        if (!name) return;
        const gid = await createGroup(name);
        sfx.pop?.();
        toast('Grupo creado. Invita a los tuyos con su enlace (abajo, en «Invitar»).');
        await openRoom(gid);
      } else {
        const code = codeIn(f.code.value);
        const g = await codeInfo(code);
        if (!g) { S.error = 'Ese enlace de grupo no sirve: pide uno nuevo a quien lo creó.'; paint(); return; }
        S.offer = S.list.some((x) => x.id === g.gid) ? { ...g, member: true } : g;
        paint();
      }
    } catch (e) { console.warn(e); S.error = 'No se pudo. Inténtalo otra vez.'; paint(); } finally { btn.disabled = false; }
  });
  // Typing in the room (the link field) is not interrupted by a redraw.
  document.addEventListener('focusin', (e) => { if (S.room && box?.contains(e.target)) S.room.focusIn = true; });
  document.addEventListener('focusout', (e) => { if (S.room && box?.contains(e.target)) S.room.focusIn = false; });
}
export const inGroup = () => S.room?.g?.name ?? '';
