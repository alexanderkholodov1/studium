// «Novedades» and the window of what is new: drawn from the changelog module (changelog.js), which reads
// data/changelog.json (the same text as the GitHub release notes). Nothing here is written per version: a new entry in
// changelog.json, beta or patch, shows by itself, grouped under its main version (0.6.0: its betas and their patches).
import { VERSION } from './config.js';
import { byMain, mainOf, whatIsNew } from './changelog.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SEEN = 'studium-news-seen';
let log = null;
async function load() {
  if (log) return log;
  // From the mount's root, not from this file: a release moves the assets into assets/<version>/ (tools/pack.sh).
  const r = await fetch(import.meta.url.replace(/\/assets\/.*$/, '/data/changelog.json'), { cache: 'no-cache' });
  log = await r.json();
  return log;
}
// The main version this build belongs to (0.6.0), and the version as people should read it: a beta says it is a beta,
// and a patch says its whole number (his words, 2026-11-30: «NUNCA DES PROMESAS DE LO QUE NO ESTÁ»).
export const baseVersion = (v = VERSION) => mainOf(v);
export const shownVersion = (v = VERSION) => (String(v).replace(/^v/, '').match(/^\d+\.\d+\.\d+(?:-beta\.\d+(?:\.\d+)?)?/) ?? [String(v)])[0];

const date = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : 'en camino');
const list = (title, items, cls) => (items?.length ? `<h3 class="${cls}">${title}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const entry = (v) => `<header><span class="news-v">v${esc(v.version)}</span><span class="news-date">${esc(date(v.date))}</span></header>
  ${v.title ? `<h2>${esc(v.title)}</h2>` : ''}${list('Nuevo', v.new, 'n')}${list('Mejoras', v.improved, 'm')}${list('Arreglos', v.fixed, 'a')}`;

// «Novedades»: the live main version whole, every beta and patch of it in order, newest first; earlier main versions
// folded, each with its own.
export async function renderNews(el) {
  el.innerHTML = '<p class="status">Cargando las novedades…</p>';
  try {
    const { versions, earlier, about } = await load();
    const [now, ...before] = byMain(versions, shownVersion());
    const group = (g, cls) => `<section class="news-main"><h2 class="news-main-v">Versión ${esc(g.main)}</h2>${g.entries.map((v) => `<article class="news-entry ${cls}">${entry(v)}</article>`).join('')}</section>`;
    el.innerHTML = `<p class="lede-small">${esc(about)}</p>
      ${now ? group(now, 'glass') : ''}
      ${before.length ? `<details class="news-older"><summary>Versiones anteriores</summary>${before.map((g) => group(g, '')).join('')}${earlier ? `<p class="fine">${esc(earlier)}</p>` : ''}</details>` : ''}`;
  } catch {
    el.innerHTML = '<p class="status">No se pudieron cargar las novedades. Revisa tu conexión.</p>';
  }
}

// What is new, in a window of its own and of another color (his words, 2026-11-29: as part of Inicio «no se entiende
// nada de qué es a primera vista»), for whoever has not dismissed it. Every beta and patch of the live main version, in
// one window: what this person has not seen yet first (a part with highlights has a big button to review it, and
// Specter shows it; a patch says what it fixed), what was seen before folded below. «Descartar» keeps the exact version
// on every device (profile newsSeen), so the next beta or patch brings it back with only what is new. Closed without
// dismissing («Más tarde», ×, Esc), it shows again on the next visit (not again in this tab).
const LATER = 'studium-news-later';
let prefsNow = null;
let setPref = null;
const seenList = () => { try { return [localStorage.getItem(SEEN) ?? '', prefsNow?.().newsSeen ?? '']; } catch { return []; } };
const laterNow = () => { try { return sessionStorage.getItem(LATER) === shownVersion(); } catch { return false; } };
export function newsWith(prefs) { prefsNow = () => prefs.get(); setPref = (v) => prefs.set({ newsSeen: v }); }
const highlight = (h) => `<li><div><b>${esc(h.title)}</b><span>${esc(h.text)}</span></div>
  <div class="nw-acts"><button type="button" class="nw-go" data-news-tour="1" data-href="${esc(h.href)}">Revisarlo con Specter →</button>${h.doc ? `<a class="nw-doc" href="#/como-funciona/${esc(h.doc)}">Leer cómo funciona</a>` : ''}</div></li>`;
const notes = (v) => {
  const items = [...(v.new ?? []).map((x) => ['n', x]), ...(v.improved ?? []).map((x) => ['m', x]), ...(v.fixed ?? []).map((x) => ['a', x])];
  return items.length ? `<ul class="nw-notes">${items.map(([k, x]) => `<li class="${k}">${esc(x)}</li>`).join('')}</ul>` : '';
};
// One version inside the window: its number and title, then its highlights or, without them (a patch), its notes.
const part = (v) => `<section class="nw-ver"><h3><span class="nw-vnum">v${esc(v.version)}</span>${v.title ? ` ${esc(v.title)}` : ''}</h3>
  ${v.highlights?.length ? `<ul class="nw-list">${v.highlights.map(highlight).join('')}</ul>` : notes(v)}</section>`;
export async function newsWindow({ force = false } = {}) {
  if (!force && (laterNow() || document.querySelector('dialog.news-window'))) return;
  try {
    const { versions } = await load();
    const { group, unseen, seen } = whatIsNew(versions, shownVersion(), seenList());
    if (!group.length || (!force && !unseen.length)) return;
    const fresh = force && !unseen.length ? group : unseen;
    const old = force && !unseen.length ? [] : seen;
    const d = document.createElement('dialog');
    d.className = 'news-window';
    d.setAttribute('aria-labelledby', 'news-window-title');
    d.innerHTML = `<div class="nw-head"><h2 id="news-window-title">Novedades de la versión ${esc(shownVersion())}</h2>
        <p class="nw-lede">Esto es lo nuevo desde tu última visita. Revisa cada parte: Studium te lleva a ella y Specter te la muestra.</p>
        <button type="button" class="nw-x" data-nw-later aria-label="Cerrar; me lo recuerdas después">×</button></div>
      ${fresh.map(part).join('')}
      ${old.length ? `<details class="nw-seen"><summary>Lo que ya viste de la versión ${esc(baseVersion())}</summary>${old.map(part).join('')}</details>` : ''}
      <div class="nw-foot"><a class="nw-all" href="#/novedades">Todo lo nuevo de la versión ${esc(baseVersion())}</a><span></span>
        <button type="button" class="nw-later" data-nw-later>Más tarde</button><button type="button" class="nw-dismiss" data-nw-dismiss>Descartar</button></div>`;
    document.body.append(d);
    const later = () => { try { sessionStorage.setItem(LATER, shownVersion()); } catch { /* this time */ } };
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-nw-dismiss]')) { try { localStorage.setItem(SEEN, shownVersion()); } catch { /* the account keeps it */ } setPref?.(shownVersion()); d.close(); return; }
      if (e.target.closest('[data-nw-later]') || e.target === d) { later(); d.close(); return; }
      // Going to review a part: the window closes for now and comes back on the next visit until it is dismissed.
      if (e.target.closest('[data-news-tour], a')) { later(); d.close(); }
    });
    d.addEventListener('cancel', later);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  } catch { /* the page works without it */ }
}
