// «Novedades»: what each version brought, from data/changelog.json (the same text as the GitHub release notes). The
// current version in full; the earlier ones folded. After an update, «Novedades de la vX» once, in this browser.
import { VERSION } from './config.js';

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
const date = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : 'en camino');
const list = (title, items, cls) => (items?.length ? `<h3 class="${cls}">${title}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const entry = (v) => `<header><span class="news-v">v${esc(v.version)}</span><span class="news-date">${esc(date(v.date))}</span></header>
  ${v.title ? `<h2>${esc(v.title)}</h2>` : ''}${list('Nuevo', v.new, 'n')}${list('Mejoras', v.improved, 'm')}${list('Arreglos', v.fixed, 'a')}`;

export async function renderNews(el) {
  el.innerHTML = '<p class="status">Cargando las novedades…</p>';
  try {
    const { versions, earlier, about } = await load();
    const [now, ...before] = versions;
    el.innerHTML = `<p class="lede-small">${esc(about)}</p>
      <article class="news-entry glass">${entry(now)}</article>
      ${before.length ? `<details class="news-older"><summary>Versiones anteriores</summary>${before.map((v) => `<article class="news-entry">${entry(v)}</article>`).join('')}${earlier ? `<p class="fine">${esc(earlier)}</p>` : ''}</details>` : ''}`;
  } catch {
    el.innerHTML = '<p class="status">No se pudieron cargar las novedades. Revisa tu conexión.</p>';
  }
}

// What is new in this version, in a window of its own and of another color (his words, 2026-11-29: as part of Inicio
// «no se entiende nada de qué es a primera vista»), for whoever has not dismissed this version's news. Each new part
// with a big button to review it (its section, and Specter shows it) and one to read how it works. Each beta has its own
// news: dismissing the beta 4's does not hide the beta 5's. «Descartar» hides it
// for this version on every device (profile newsSeen); it comes back with the next version. Closed without dismissing
// («Más tarde», ×, Esc), it shows again on the next visit (not again in this tab). A beta build counts as its version.
export const baseVersion = (v = VERSION) => String(v).replace(/-.*$/, '');
// The version as people should read it: a beta says it is a beta (his words, 2026-11-30: «estás gritando NOVEDADES DE
// LA 0.6.0, PERO ES LA 0.6.0-BETA.4, NUNCA DES PROMESAS DE LO QUE NO ESTÁ»).
export const shownVersion = (v = VERSION) => (String(v).replace(/^v/, '').match(/^\d+\.\d+\.\d+(?:-beta\.\d+(?:\.\d+)?)?/) ?? [String(v)])[0];
const LATER = 'studium-news-later';
let prefsNow = null;
let setPref = null;
const seenNow = () => { try { return [localStorage.getItem(SEEN) ?? '', prefsNow?.().newsSeen ?? ''].includes(shownVersion()); } catch { return false; } };
const laterNow = () => { try { return sessionStorage.getItem(LATER) === shownVersion(); } catch { return false; } };
export function newsWith(prefs) { prefsNow = () => prefs.get(); setPref = (v) => prefs.set({ newsSeen: v }); }
export async function newsWindow({ force = false } = {}) {
  if (!force && (seenNow() || laterNow() || document.querySelector('dialog.news-window'))) return;
  try {
    const { versions } = await load();
    const v = versions.find((x) => x.version === shownVersion()) ?? versions.find((x) => x.version === baseVersion());
    if (!v?.highlights?.length || (!force && seenNow())) return;
    const d = document.createElement('dialog');
    d.className = 'news-window';
    d.setAttribute('aria-labelledby', 'news-window-title');
    d.innerHTML = `<div class="nw-head"><h2 id="news-window-title">Novedades de la versión ${esc(shownVersion())}</h2>
        <p class="nw-lede">Esto es lo nuevo desde tu última visita. Revisa cada parte: Studium te lleva a ella y Specter te la muestra.</p>
        <button type="button" class="nw-x" data-nw-later aria-label="Cerrar; me lo recuerdas después">×</button></div>
      <ul class="nw-list">${v.highlights.map((h) => `<li><div><b>${esc(h.title)}</b><span>${esc(h.text)}</span></div>
        <div class="nw-acts"><button type="button" class="nw-go" data-news-tour="1" data-href="${esc(h.href)}">Revisarlo con Specter →</button>${h.doc ? `<a class="nw-doc" href="#/como-funciona/${esc(h.doc)}">Leer cómo funciona</a>` : ''}</div></li>`).join('')}</ul>
      <div class="nw-foot"><a class="nw-all" href="#/novedades">Todo lo nuevo de la versión ${esc(shownVersion())}</a><span></span>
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
