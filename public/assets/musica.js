// «Música para estudiar» (plan §7, his choice): YouTube in full, with Studium's own controls on YouTube's IFrame Player
// API (no key), for the songs and playlists a person pastes (YouTube or YouTube Music; no search: it needs the Data API
// and its quota); Spotify through its embedded player, for the track, album or playlist pasted. In a study group
// (grupos.js) YouTube plays in sync: one person leads and the rest follow play, pause, seek and the track; the
// browser allows sound only after a tap, so a follower presses «Escuchar con el grupo» once. Spotify is not
// synchronized: its Jams have no public API, and its Web API admits only a few hand-approved users for a small app.
// The player lives in its own dock (#mu-dock, outside what Comunidad redraws), so it keeps playing while the person
// studies in another section.
import { youtube, YT_ERRORS } from './eggs.js';
import { sfx } from './sfx.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, r = document) => r.querySelector(s);
const LAST = 'studium-musica';

// What a pasted link is: { kind: 'youtube', ref: 'v:ID' | 'l:LIST' | 'v:ID|l:LIST' } or { kind: 'spotify', ref:
// 'playlist/ID' }, or null. The ref is what the rules accept ([A-Za-z0-9_:/|.-]).
export function parseLink(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const ok = (id) => /^[A-Za-z0-9_-]{6,64}$/.test(id ?? '');
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const v = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0] : u.searchParams.get('v') ?? (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] ?? '');
    const l = u.searchParams.get('list') ?? '';
    const parts = [ok(v) ? `v:${v}` : '', ok(l) ? `l:${l}` : ''].filter(Boolean);
    return parts.length ? { kind: 'youtube', ref: parts.join('|') } : null;
  }
  if (host === 'open.spotify.com') {
    const m = u.pathname.replace(/^\/intl-[a-z-]+/, '').match(/^\/(track|album|playlist|episode|show)\/([A-Za-z0-9]{10,40})/);
    return m ? { kind: 'spotify', ref: `${m[1]}/${m[2]}` } : null;
  }
  return null;
}
const refParts = (ref) => Object.fromEntries(String(ref ?? '').split('|').map((p) => p.split(':')).filter((p) => p.length === 2));
export const linkOf = (m) => {
  if (!m?.ref) return '';
  if (m.kind === 'spotify') return `https://open.spotify.com/${m.ref}`;
  const p = refParts(m.ref);
  return p.v ? `https://www.youtube.com/watch?v=${p.v}${p.l ? `&list=${p.l}` : ''}` : `https://www.youtube.com/playlist?list=${p.l}`;
};

/* ---------- the dock and its player ---------- */
const M = {
  now: null, // { kind, ref, title }
  yt: null, ready: false, playing: false, status: '',
  group: null, // { name, lead: bool, leader: name, listening: bool, apply(state), tell(state) } set by grupos.js
};
let dock = null;

function head() {
  const g = M.group;
  return `<div class="mu-head"><h2>Música para estudiar</h2>${g ? `<span class="mu-group">${g.lead ? 'Tú pones la música del grupo' : `Con el grupo ${esc(g.name)}${g.leader ? ` · la pone ${esc(g.leader)}` : ''}`}</span>` : ''}</div>`;
}
function paintDock() {
  if (!dock) return;
  const g = M.group;
  const m = M.now;
  const canPaste = !g || g.lead || !m;
  dock.querySelector('.mu-top').innerHTML = `${head()}
    <p class="muted small">${g ? (m?.kind === 'spotify' ? 'Spotify no se sincroniza: cada quien le da play en su propio reproductor.' : 'En YouTube suena igual para todo el grupo: quien la pone la controla, y los demás la siguen.') : 'Pega un enlace de YouTube, YouTube Music o Spotify: una canción o una lista.'}</p>
    ${canPaste ? `<form class="mu-form" data-mu-form><input name="link" inputmode="url" autocomplete="off" placeholder="https://music.youtube.com/playlist?list=…" aria-label="Enlace de la música"><button class="button primary small">${g ? 'Poner para el grupo' : 'Poner'}</button></form>` : ''}
    ${g && !g.lead && m?.kind === 'youtube' ? `<div class="mu-follow">${g.listening ? '<span class="mu-on">♪ Escuchando con el grupo</span> <button type="button" class="button ghost small" data-mu-solo>Dejar de escucharla</button>' : '<button type="button" class="button primary" data-mu-listen>Escuchar con el grupo</button>'} <button type="button" class="link" data-mu-lead>Poner yo la música</button></div>` : ''}
    <p class="mu-status" role="status" ${M.status ? '' : 'hidden'}>${esc(M.status)}</p>
    ${m ? `<div class="mu-ctrl">${m.kind === 'youtube' ? `<button type="button" class="mu-btn" data-mu-prev aria-label="Anterior">⏮</button><button type="button" class="mu-btn big" data-mu-play aria-label="${M.playing ? 'Pausar' : 'Reproducir'}">${M.playing ? '❚❚' : '▶'}</button><button type="button" class="mu-btn" data-mu-next aria-label="Siguiente">⏭</button>` : ''}
      <a class="link small" href="${esc(linkOf(m))}" target="_blank" rel="noopener">Abrir en ${m.kind === 'spotify' ? 'Spotify' : 'YouTube'}</a>${!g || g.lead ? ' <button type="button" class="link small" data-mu-stop>Quitar</button>' : ''}</div>` : ''}`;
  const ctrl = $('.mu-ctrl', dock);
  // A follower does not drive the group's player: the buttons show what plays.
  if (ctrl && g && !g.lead && m?.kind === 'youtube') ctrl.querySelectorAll('.mu-btn').forEach((b) => { b.disabled = true; });
}
function say(text) { M.status = text; const p = dock && $('.mu-status', dock); if (p) { p.textContent = text; p.hidden = !text; } }

export function renderMusica() {
  dock = $('#mu-dock');
  if (!dock) return;
  if (!dock.dataset.ready) {
    dock.dataset.ready = '1';
    dock.className = 'mu-dock glass';
    dock.innerHTML = '<div class="mu-top"></div><div class="mu-screen" hidden><div class="mu-yt"></div><div class="mu-sp"></div></div>';
    try { const last = JSON.parse(localStorage.getItem(LAST) ?? 'null'); if (last?.kind && !M.now) M.now = last; } catch { /* nothing kept */ }
    if (M.now && !M.group) mountMedia(M.now, { autoplay: false });
  }
  paintDock();
}

function playingNow(on) {
  if (M.playing === on) return;
  M.playing = on;
  dispatchEvent(new CustomEvent('studium-radio', { detail: { on, el: dock } }));
  const b = dock && $('[data-mu-play]', dock);
  if (b) { b.textContent = on ? '❚❚' : '▶'; b.setAttribute('aria-label', on ? 'Pausar' : 'Reproducir'); }
}
function destroy() {
  try { M.yt?.destroy(); } catch { /* gone */ }
  M.yt = null; M.ready = false; playingNow(false);
  const scr = dock && $('.mu-screen', dock);
  if (scr) { scr.hidden = true; scr.innerHTML = '<div class="mu-yt"></div><div class="mu-sp"></div>'; }
}
// The player for what is set now. YouTube: Studium's buttons drive it; Spotify: its own embedded player.
function mountMedia(m, { autoplay = true, start = 0, index = 0 } = {}) {
  destroy();
  if (!dock || !m) return Promise.resolve();
  const scr = $('.mu-screen', dock);
  scr.hidden = false;
  if (m.kind === 'spotify') {
    $('.mu-sp', scr).innerHTML = `<iframe title="Spotify" src="https://open.spotify.com/embed/${esc(m.ref)}?utm_source=studium" width="100%" height="152" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe><p class="fine">Lo que Spotify deja sonar aquí depende de tu cuenta de Spotify en este navegador.</p>`;
    return Promise.resolve();
  }
  say('Abriendo el reproductor de YouTube…');
  const p = refParts(m.ref);
  return youtube().then((YT) => new Promise((resolve) => {
    if (M.now?.ref !== m.ref) { resolve(); return; }
    const vars = { autoplay: autoplay ? 1 : 0, playsinline: 1, rel: 0, origin: location.origin, ...(p.l ? { listType: 'playlist', list: p.l, index } : {}), ...(start ? { start: Math.floor(start) } : {}) };
    M.yt = new YT.Player($('.mu-yt', scr), {
      host: 'https://www.youtube.com', width: '100%', height: '200', ...(p.v ? { videoId: p.v } : {}), playerVars: vars,
      events: {
        onReady: (e) => {
          M.ready = true; say('');
          if (start) e.target.seekTo(start, true);
          if (autoplay) { e.target.playVideo(); setTimeout(() => { if (M.yt === e.target && e.target.getPlayerState?.() !== 1 && (!M.group || M.group.lead || M.group.listening)) say('Tu navegador pide un toque: pulsa ▶.'); }, 2500); }
          resolve();
        },
        onStateChange: (e) => {
          if (e.data === 1) { say(''); playingNow(true); } else if (e.data === 2 || e.data === 0) playingNow(false);
          // The leader tells the group what changed: play, pause, a seek (it plays again) or another track.
          if (M.group?.lead && [0, 1, 2].includes(e.data)) M.group.tell(stateNow());
        },
        onError: (e) => { say(YT_ERRORS[e.data] ?? 'YouTube no pudo reproducir esto.'); playingNow(false); resolve(); },
      },
    });
  })).catch(() => say('No se pudo cargar el reproductor de YouTube. Revisa tu internet.'));
}
// What the leader's player is doing, for the group (grupos.js writes it).
function stateNow() {
  const y = M.yt;
  return { kind: M.now?.kind ?? '', ref: M.now?.ref ?? '', title: (M.now?.title ?? '').slice(0, 120), playing: y?.getPlayerState?.() === 1, at: Math.max(0, Number(y?.getCurrentTime?.() ?? 0)), index: Math.max(0, Number(y?.getPlaylistIndex?.() ?? 0) || 0), t: Date.now() };
}

async function setMusic(m) {
  M.now = m;
  try { if (!M.group) localStorage.setItem(LAST, JSON.stringify(m)); } catch { /* only now */ }
  paintDock();
  await mountMedia(m, { autoplay: true });
  if (M.group?.lead || (M.group && m.kind === 'spotify')) M.group.tell(m.kind === 'youtube' ? stateNow() : { ...m, playing: false, at: 0, index: 0, t: Date.now() });
}

/* ---------- in a group (grupos.js) ---------- */
// grupos.js opens and closes the group's music: lead (this person sets it) or follow (applies the group's state).
export function joinGroupMusic(g) { M.group = { listening: false, ...g }; renderMusica(); }
export function leaveGroupMusic() { if (!M.group) return; M.group = null; destroy(); M.now = null; try { M.now = JSON.parse(localStorage.getItem(LAST) ?? 'null'); } catch { /* none */ } paintDock(); }
export function setLead(lead, leader = '', name = '') { if (!M.group) return; M.group.lead = lead; M.group.leader = leader; if (name) M.group.name = name; paintDock(); }
// The group's music changed (a snapshot): a follower who is listening makes its player match it.
export async function applyGroup(s) {
  if (!M.group || M.group.lead) return;
  const changed = !M.now || M.now.ref !== s.ref || M.now.kind !== s.kind;
  if (!s.ref) { if (M.now) { M.now = null; destroy(); paintDock(); } return; }
  if (changed) { M.now = { kind: s.kind, ref: s.ref, title: s.title }; paintDock(); }
  if (s.kind === 'spotify') { if (changed) await mountMedia(M.now, { autoplay: false }); return; }
  if (!M.group.listening) { if (changed) destroy(); return; }
  const target = s.at + (s.playing ? Math.max(0, (Date.now() - s.t) / 1000) : 0);
  if (changed || !M.yt) { await mountMedia(M.now, { autoplay: s.playing, start: target, index: s.index }); return; }
  const y = M.yt;
  if (!M.ready) return;
  if (refParts(s.ref).l && (y.getPlaylistIndex?.() ?? 0) !== s.index) { y.playVideoAt(s.index); if (target > 1) setTimeout(() => y.seekTo(target, true), 600); return; }
  if (Math.abs((y.getCurrentTime?.() ?? 0) - target) > 2.5) y.seekTo(target, true);
  if (s.playing && y.getPlayerState?.() !== 1) y.playVideo();
  if (!s.playing && y.getPlayerState?.() === 1) y.pauseVideo();
}

export function mountMusica() {
  document.addEventListener('submit', (e) => {
    const f = e.target.closest?.('[data-mu-form]');
    if (!f) return;
    e.preventDefault();
    const m = parseLink(f.link.value);
    if (!m) { say('Ese enlace no es de YouTube, YouTube Music ni Spotify. Copia el enlace de la canción o de la lista.'); return; }
    sfx.pop?.();
    if (M.group && !M.group.lead) M.group.take?.();
    setMusic({ ...m, title: '' });
  });
  document.addEventListener('click', (e) => {
    if (!dock?.contains(e.target)) return;
    const y = M.yt;
    if (e.target.closest('[data-mu-play]') && y && M.ready) { if (y.getPlayerState?.() === 1) y.pauseVideo(); else y.playVideo(); sfx.tick?.(); return; }
    if (e.target.closest('[data-mu-next]') && y && M.ready) { y.nextVideo?.(); return; }
    if (e.target.closest('[data-mu-prev]') && y && M.ready) { y.previousVideo?.(); return; }
    if (e.target.closest('[data-mu-stop]')) {
      M.now = null; destroy(); try { if (!M.group) localStorage.removeItem(LAST); } catch { /* fine */ }
      if (M.group?.lead) M.group.tell({ kind: '', ref: '', title: '', playing: false, at: 0, index: 0, t: Date.now() });
      paintDock(); return;
    }
    if (e.target.closest('[data-mu-listen]') && M.group) { M.group.listening = true; paintDock(); M.group.refresh?.(); sfx.tick?.(); return; }
    if (e.target.closest('[data-mu-solo]') && M.group) { M.group.listening = false; destroy(); paintDock(); return; }
    if (e.target.closest('[data-mu-lead]') && M.group) { M.group.take?.(); }
  });
}
