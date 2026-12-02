// A new version reaches everyone by itself. Each deploy writes /studium/version.json (production: tools/pack.sh; the
// beta: tools/beta.mjs), which is never kept by the browser, while the page (/studium/) may be kept for an hour after a
// release (the hosting's default for HTML): his report, 2026-12-02, after 0.6.0-beta.4.1 went live he still got
// 0.6.0-beta.4. The code runs from assets/<version>/, so the page knows which version it is.
// - Opening an old page: it updates itself at once, before the person does anything (it asks the server for the page
//   again and reloads), once per tab; no button (his words: «NO DEBE SER MANUAL»).
// - A page left open while a version comes out: it says so, with a button, because reloading by itself could lose
//   what is being written (his words, 2026-11-24: people with the page open must be told to reload). It is read every
//   five minutes and when the tab comes back.
// Locally there is no version.json, and nothing happens.
import { VERSION } from './config.js';

const SOURCE = new URL('/studium/version.json', location.origin);
// The version this page runs: its assets' folder (tools/pack.sh), or the one written in config.js.
const MINE = import.meta.url.match(/\/assets\/([^/]+)\/update\.js/)?.[1] ?? VERSION;
const TRIED = 'studium-updated-to';
const opened = Date.now();
let first = null;
let shown = false;
let last = 0;

async function check() {
  if (shown || Date.now() - last < 15_000) return;
  last = Date.now();
  let v;
  try {
    const r = await fetch(`${SOURCE.href}?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    v = await r.json();
  } catch { return; }
  if (!v || typeof v.version !== 'string') return;
  const key = `${v.version}|${v.commit ?? ''}|${v.builtAt ?? ''}`;
  if (first === null) {
    first = key;
    if (v.version !== MINE && !(await updateNow(v))) show(v);
    return;
  }
  if (key !== first) show(v);
}
// Just opened and already old: the browser's copy of the page is asked again from the server, and the page reloads.
// Once per tab and version, so it can never loop.
async function updateNow(v) {
  if (Date.now() - opened > 20_000) return false;
  try { if (sessionStorage.getItem(TRIED) === v.version) return false; sessionStorage.setItem(TRIED, v.version); } catch { return false; }
  await Promise.all(['/studium/', '/studium/index.html'].map((p) => fetch(new URL(p, location.origin), { cache: 'reload' }).catch(() => null)));
  location.reload();
  return true;
}

function show(v) {
  shown = true;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'alert');
  bar.innerHTML = `<p><b>Studium recibió una nueva actualización.</b> Recarga la página para usarla. <small>Si después de recargar sigue igual, pulsa Ctrl+Shift+R (en Mac, Cmd+Shift+R).</small></p>
    <p class="update-acts"><button type="button" class="button primary small" data-update-reload>Recargar ahora</button> <button type="button" class="button ghost small" data-update-later>Más tarde</button></p>`;
  bar.querySelector('[data-update-reload]').addEventListener('click', () => location.reload());
  bar.querySelector('[data-update-later]').addEventListener('click', () => bar.remove());
  bar.dataset.version = v.version;
  document.body.append(bar);
}

export function watchUpdates() {
  check(); // at once: an old page updates itself before anything is done in it
  setInterval(() => { last = 0; check(); }, 5 * 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
