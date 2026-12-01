// The hint wheel (his idea, 2026-11-30): after Specter explains the secrets (docs.js, entry «secretos»), the account
// spins a wheel, once by default. It tells how to find one COMMON secret the person has not found yet; rare and secret
// ones never come out of it (eggs.js RARITIES). Every slice of the wheel is one of those common secrets, so what it
// shows is what it can give. The spin and its hint are kept in the account (prefs «ruleta»), the secrets themselves in
// this browser (eggs.js).
import { EGGS, RARITIES, found } from './eggs.js';
import { prefs } from './prefs.js';
import { explain } from './docs.js';
import { sfx } from './sfx.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Spins per account, by default.
export const SPINS = 1;
export const ruleta = () => prefs.get().ruleta ?? null;
export const spinsLeft = () => Math.max(0, SPINS - (ruleta()?.n ?? 0));
export const hint = () => EGGS.find((e) => e.id === ruleta()?.egg) ?? null;
const candidates = () => { const f = found(); return EGGS.filter((e) => e.rarity === 'comun' && !f.has(e.id)); };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.ambience === 'enfoque';

// Its place in «Tus secretos» (Ajustes): the button to hear Specter and spin, or the hint it gave.
export function ruletaHTML() {
  const h = hint();
  if (h) {
    const got = found().has(h.id);
    return `<div class="ruleta-hint" data-ruleta><strong>Tu pista de la ruleta: «${esc(h.name)}»</strong>
      <span>${got ? 'Ya lo encontraste.' : esc(h.how)}</span>
      ${spinsLeft() ? '<button type="button" class="button ghost small" data-ruleta-spin>Girar otra vez</button>' : ''}</div>`;
  }
  if (!candidates().length) return '<p class="fine" data-ruleta>Ya encontraste todos los secretos comunes: la ruleta de pistas no tiene nada que decirte. Los demás se buscan solos.</p>';
  return `<div class="ruleta-hint" data-ruleta><strong>La ruleta de pistas</strong>
    <span>Specter te cuenta cómo funcionan los secretos y, al final, giras una ruleta que te dice cómo encontrar uno común. Tu cuenta tiene ${SPINS === 1 ? 'un giro' : `${SPINS} giros`}.</span>
    <button type="button" class="button primary small" data-ruleta-spin>Escuchar a Specter y girar</button></div>`;
}

// Specter explains first; his last button spins.
export function startRuleta(at = null) {
  explain('secretos', at, { last: 'Ir a la ruleta', done: openWheel });
}

const COLORS = ['#ff5a7a', '#ffc53d', '#2fd39a', '#4b86ff', '#ff8f3d', '#b07cff', '#21c4d6', '#ff6bd0'];
function wheelHTML(slices) {
  const n = slices.length;
  const seg = 360 / n;
  const conic = slices.map((_, i) => `${COLORS[i % COLORS.length]} ${i * seg}deg ${(i + 1) * seg}deg`).join(', ');
  return `<div class="ruleta" style="--slices:${n}">
      <div class="ruleta-rim" aria-hidden="true">${Array.from({ length: 16 }, (_, i) => `<i style="--a:${i * 22.5}deg"></i>`).join('')}</div>
      <div class="ruleta-disc" style="background:conic-gradient(${conic})">
        ${slices.map((_, i) => `<b style="--a:${(i + 0.5) * seg}deg">?</b>`).join('')}
      </div>
      <div class="ruleta-shine" aria-hidden="true"></div>
      <div class="ruleta-hub" aria-hidden="true"></div>
      <div class="ruleta-pointer" aria-hidden="true"></div>
    </div>`;
}

export function openWheel() {
  document.querySelector('.ruleta-dlg')?.remove();
  const pool = candidates();
  const dlg = document.createElement('dialog');
  dlg.className = 'ruleta-dlg';
  dlg.setAttribute('aria-label', 'La ruleta de pistas');
  if (!spinsLeft() || !pool.length) {
    const h = hint();
    dlg.innerHTML = `<h2>La ruleta de pistas</h2>
      <p>${!pool.length ? 'Ya encontraste todos los secretos comunes. Los demás se buscan solos.' : `Tu cuenta ya usó ${SPINS === 1 ? 'su giro' : 'sus giros'}.${h ? ` Tu pista: «${esc(h.name)}»: ${esc(h.how)}` : ''}`}</p>
      <div class="actions"><button type="button" class="button primary" data-ruleta-close>Cerrar</button></div>`;
  } else {
    // Six slices or more, each one a common secret the person has not found (repeated when there are few).
    const slices = Array.from({ length: Math.max(6, pool.length) }, (_, i) => pool[i % pool.length]);
    dlg.innerHTML = `<h2>La ruleta de pistas</h2>
      <p class="fine">Cada casilla es un secreto común que aún no tienes. ${spinsLeft() === 1 ? 'Tienes un giro.' : `Tienes ${spinsLeft()} giros.`}</p>
      ${wheelHTML(slices)}
      <div class="ruleta-out" aria-live="polite"></div>
      <div class="actions"><button type="button" class="button primary" data-ruleta-go>Girar</button><button type="button" class="button ghost" data-ruleta-close>Ahora no</button></div>`;
    dlg._slices = slices;
  }
  document.body.append(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-ruleta-close]') || e.target === dlg) { dlg.close(); return; }
    const go = e.target.closest('[data-ruleta-go]');
    if (go) spin(dlg, go);
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function spin(dlg, button) {
  const slices = dlg._slices;
  if (!slices || !spinsLeft()) return;
  const k = Math.floor(Math.random() * slices.length);
  const egg = slices[k];
  // Kept before it turns: closing the page while it spins does not give another spin.
  prefs.set({ ruleta: { egg: egg.id, n: (ruleta()?.n ?? 0) + 1 } });
  button.disabled = true;
  dlg.querySelector('[data-ruleta-close]').textContent = 'Cerrar';
  const seg = 360 / slices.length;
  // The slice k ends under the pointer, at the top; somewhere inside it, never on a line.
  const inside = (Math.random() - 0.5) * seg * 0.6;
  const end = 360 * 6 - ((k + 0.5) * seg + inside);
  const disc = dlg.querySelector('.ruleta-disc');
  const ms = still() ? 0 : 4600;
  sfx.whoosh?.();
  if (ms) {
    disc.animate([{ transform: 'rotate(0deg)' }, { transform: `rotate(${end}deg)` }], { duration: ms, easing: 'cubic-bezier(.12,.72,.18,1)', fill: 'forwards' });
    // The clicks of the pegs, quick at first and slower toward the end.
    for (let i = 1; i <= 26; i += 1) setTimeout(() => sfx.tick(), ms * (1 - (1 - i / 26) ** 0.45));
  } else disc.style.transform = `rotate(${end}deg)`;
  setTimeout(() => {
    sfx.fanfare?.();
    const out = dlg.querySelector('.ruleta-out');
    out.innerHTML = `<article class="egg-card face r-${egg.rarity}"><span class="egg-rarity">${esc(RARITIES[egg.rarity])}</span>
      <strong>${esc(egg.name)}</strong><span>${esc(egg.how)}</span></article>
      <p>Pruébalo cuando quieras: queda escrito en «Tus secretos».</p>`;
    dlg.classList.add('done');
    dispatchEvent(new CustomEvent('studium-ruleta', { detail: { egg: egg.id } }));
  }, ms + 200);
}

// The button in «Tus secretos», wherever it is drawn.
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-ruleta-spin]');
    if (!b) return;
    e.preventDefault();
    // A spin left after the first: straight to the wheel. The first: Specter explains first.
    if (hint()) openWheel(); else startRuleta(b.closest('.ruleta-hint') ?? b);
  });
}
