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

// What is new in this version, on Inicio (his words, 2026-11-29): a card, not a window, for whoever has not seen this
// version's news yet; each new part with where it is, how it works («Cómo funciona») and a short tour by Specter.
// Dismissed, it does not come back for this version (in the account, so on every device), only with the next one.
// A beta build counts as its version (0.6.0-beta.4-… is 0.6.0).
export const baseVersion = (v = VERSION) => String(v).replace(/-.*$/, '');
const seenNow = () => { try { return [localStorage.getItem(SEEN) ?? '', prefsNow?.().newsSeen ?? ''].includes(baseVersion()); } catch { return false; } };
let prefsNow = null;
let setPref = null;
export function newsWith(prefs) { prefsNow = () => prefs.get(); setPref = (v) => prefs.set({ newsSeen: v }); }
export async function newsCard(el) {
  if (!el) return;
  el.innerHTML = '';
  if (seenNow()) return;
  try {
    const { versions } = await load();
    const v = versions.find((x) => x.version === baseVersion());
    if (!v?.highlights?.length || seenNow()) return;
    el.innerHTML = `<section class="news-card glass" aria-label="Novedades de la versión ${esc(v.version)}">
        <div class="news-card-head"><p class="kicker">Novedades de Studium ${esc(v.version)}</p><h2>${esc(v.title || 'Lo nuevo')}</h2>
          <button type="button" class="link" data-news-dismiss>Ya lo vi</button></div>
        <ul class="news-hl">${v.highlights.map((h) => `<li><a class="news-hl-main" href="${esc(h.href)}"><b>${esc(h.title)}</b><span>${esc(h.text)}</span></a>
          <span class="news-hl-more">${h.tour ? `<button type="button" class="link" data-news-tour="${esc(h.tour)}" data-href="${esc(h.href)}">Que Specter me lo muestre</button>` : ''}${h.doc ? `<a class="link" href="#/como-funciona/${esc(h.doc)}">Cómo funciona</a>` : ''}</span></li>`).join('')}</ul>
        <p class="fine"><a class="link" href="#/novedades">Todo lo nuevo de la ${esc(v.version)}</a> · <a class="link" href="#/como-funciona">Cómo funciona Studium</a></p>
      </section>`;
    el.querySelector('[data-news-dismiss]').onclick = () => { try { localStorage.setItem(SEEN, baseVersion()); } catch { /* the account keeps it */ } setPref?.(baseVersion()); el.innerHTML = ''; };
  } catch { /* the page works without it */ }
}
