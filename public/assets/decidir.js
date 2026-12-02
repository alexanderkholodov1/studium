// «Decídelo» (plan §11, his idea): for when you do not know what to choose (what to study first, whose turn it is).
// Studium's own design from the notebook, not someone else's character: a paper fortune teller (comecocos) folded from a
// notebook page, a coin and a die drawn in the margin, and «¿A quién le toca?» among the people there. Every option has
// the same chance (crypto.getRandomValues, never Math.random), and the page says so. Nothing is saved: a decision is
// for now. Motion respects «reduce motion»: the answer comes at once.
import { prefs } from './prefs.js';
import { sfx } from './sfx.js';
import { burst } from './play.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (s, r = document) => r.querySelector(s);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, still() ? 0 : ms));
// A fair pick in [0, n): rejection sampling, so no option is a hair likelier than another.
export function fair(n) {
  if (!(n > 0)) return 0;
  const lim = Math.floor(0x100000000 / n) * n;
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n;
}

const MAX = 8;
const S = { tab: 'comecocos', options: [], names: [], busy: false, result: null, coin: 0, die: 1, lit: null, people: null };
let box = null;
let source = null; // () => Promise<{ classes: string[], todos: string[], friends: string[] }>

const TABS = [['comecocos', 'Comecocos'], ['moneda', 'Moneda'], ['dado', 'Dado'], ['turno', '¿A quién le toca?']];

function optionsHTML(list, kind) {
  return `<ul class="dc-chips" aria-label="${kind === 'names' ? 'Personas' : 'Opciones'}">${list.map((o, i) => `<li><span>${esc(o)}</span><button type="button" class="dc-x" data-dc-del="${kind}:${i}" aria-label="Quitar ${esc(o)}">×</button></li>`).join('')}</ul>
    ${list.length < MAX ? `<form class="dc-add" data-dc-add="${kind}"><input name="v" maxlength="60" placeholder="${kind === 'names' ? 'Un nombre' : 'Una opción'}" aria-label="${kind === 'names' ? 'Agregar un nombre' : 'Agregar una opción'}" autocomplete="off"><button class="button ghost small">Agregar</button></form>` : `<p class="fine">Hasta ${MAX}.</p>`}`;
}

// The fortune teller: four corners of a folded notebook page; it opens and closes as many times as the number picked,
// then one flap unfolds with the answer.
function comecocosHTML() {
  const o = S.options;
  const faces = ['blue', 'red', 'teal', 'butter'];
  return `<div class="dc-pane">
    <p>Escribe entre 2 y ${MAX} opciones (o trae tus materias o tus pendientes), elige un número y el comecocos decide.</p>
    <div class="dc-take">${S.people?.classes?.length ? '<button type="button" class="button ghost small" data-dc-take="classes">Mis materias</button>' : ''}${S.people?.todos?.length ? '<button type="button" class="button ghost small" data-dc-take="todos">Mis pendientes</button>' : ''}</div>
    ${optionsHTML(o, 'options')}
    <div class="dc-stage">
      <div class="dc-teller ${S.busy ? 'is-busy' : ''}" aria-hidden="true">${faces.map((c, i) => `<span class="dc-q q${i}" style="--c:var(--${c})"><i>${i + 1}</i></span>`).join('')}<span class="dc-paper">${S.tab === 'comecocos' && S.result != null ? esc(S.result) : ''}</span></div>
      <div class="dc-nums" role="group" aria-label="Elige un número">${[3, 4, 5, 6, 7, 8].map((n) => `<button type="button" class="dc-num" data-dc-teller="${n}" ${o.length < 2 || S.busy ? 'disabled' : ''}>${n}</button>`).join('')}</div>
    </div>
    <p class="dc-answer" role="status" aria-live="polite">${S.tab === 'comecocos' && S.result != null ? `El comecocos dice: <b>${esc(S.result)}</b>` : o.length < 2 ? 'Faltan opciones.' : 'Elige un número.'}</p>
  </div>`;
}
function monedaHTML() {
  return `<div class="dc-pane"><p>Cara o sello, dibujada en el margen.</p>
    <div class="dc-stage"><div class="dc-coin" style="--turns:${S.coin}" aria-hidden="true"><span class="dc-face cara">Cara</span><span class="dc-face sello">Sello</span></div>
    <button type="button" class="button primary" data-dc-coin ${S.busy ? 'disabled' : ''}>Lanzar la moneda</button></div>
    <p class="dc-answer" role="status" aria-live="polite">${S.tab === 'moneda' && S.result != null ? `Salió <b>${esc(S.result)}</b>.` : ''}</p></div>`;
}
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
function dadoHTML() {
  const face = (n) => `<span class="dc-side s${n}">${Array.from({ length: 9 }, (_, i) => `<i class="${PIPS[n].includes(i + 1) ? 'on' : ''}"></i>`).join('')}</span>`;
  return `<div class="dc-pane"><p>Un dado de seis caras.</p>
    <div class="dc-stage"><div class="dc-die show${S.die}" aria-hidden="true">${[1, 2, 3, 4, 5, 6].map(face).join('')}</div>
    <button type="button" class="button primary" data-dc-die ${S.busy ? 'disabled' : ''}>Lanzar el dado</button></div>
    <p class="dc-answer" role="status" aria-live="polite">${S.tab === 'dado' && S.result != null ? `Salió <b>${S.result}</b>.` : ''}</p></div>`;
}
function turnoHTML() {
  const n = S.names;
  return `<div class="dc-pane"><p>Para elegir quién empieza, quién presenta o a quién le toca: los nombres de quienes están ahí.</p>
    <div class="dc-take">${S.people?.friends?.length ? '<button type="button" class="button ghost small" data-dc-take="friends">Mis amigos</button>' : ''}${S.people?.group?.length ? '<button type="button" class="button ghost small" data-dc-take="group">Los del grupo que están</button>' : ''}</div>
    ${optionsHTML(n, 'names')}
    <ol class="dc-ring" aria-hidden="true">${n.map((x, i) => `<li class="${S.lit === i ? 'lit' : ''}">${esc(x)}</li>`).join('')}</ol>
    <div class="actions"><button type="button" class="button primary" data-dc-turn ${n.length < 2 || S.busy ? 'disabled' : ''}>¿A quién le toca?</button></div>
    <p class="dc-answer" role="status" aria-live="polite">${S.tab === 'turno' && S.result != null ? `Le toca a <b>${esc(S.result)}</b>.` : n.length < 2 ? 'Escribe al menos dos nombres.' : ''}</p></div>`;
}

function paint() {
  if (!box?.isConnected) return;
  const at = document.activeElement?.closest?.('[data-dc-add]')?.dataset.dcAdd;
  box.innerHTML = `<h2>Decídelo</h2>
    <p class="muted">Para cuando no sabes qué elegir. Cada opción tiene la misma probabilidad.</p>
    <div class="dc-tabs" role="tablist">${TABS.map(([k, v]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-dc-tab="${k}">${v}</button>`).join('')}</div>
    ${S.tab === 'comecocos' ? comecocosHTML() : S.tab === 'moneda' ? monedaHTML() : S.tab === 'dado' ? dadoHTML() : turnoHTML()}`;
  if (at) $(`[data-dc-add="${at}"] input`, box)?.focus();
}

export async function renderDecidir(el, from) {
  box = el; source = from ?? source;
  box.classList.add('dc-panel', 'glass');
  paint();
  try { S.people = await source?.(); } catch { S.people = null; }
  paint();
}
// A group fills «¿A quién le toca?» with who is there (grupos.js).
export function decideAmong(names) { S.tab = 'turno'; S.names = [...new Set(names)].slice(0, MAX); S.result = null; paint(); box?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' }); }

function celebrate(sel) { const r = $(sel, box)?.getBoundingClientRect(); if (r && prefs.get().ambience !== 'enfoque') burst(r.left + r.width / 2, r.top + r.height / 2, 12); sfx.chime?.(); }

async function teller(n) {
  S.busy = true; S.result = null; paint();
  const t = $('.dc-teller', box);
  for (let i = 0; i < n; i += 1) { t?.classList.toggle('wide', i % 2 === 0); t?.classList.toggle('tall', i % 2 === 1); sfx.tick?.(); await wait(260); }
  t?.classList.remove('wide', 'tall');
  S.result = S.options[fair(S.options.length)];
  S.busy = false; paint();
  $('.dc-teller', box)?.classList.add('open');
  celebrate('.dc-teller');
}
async function coin() {
  S.busy = true; S.result = null;
  const heads = fair(2) === 0;
  // Whole turns plus the side it lands on: the coin's angle only grows, so it always spins forward.
  S.coin = Math.ceil(S.coin / 2) * 2 + 8 + (heads ? 0 : 1);
  // The same coin turns (a redraw would make a new one, with nothing to animate).
  $('.dc-coin', box)?.style.setProperty('--turns', S.coin); $('[data-dc-coin]', box)?.setAttribute('disabled', ''); sfx.whoosh?.();
  await wait(1300);
  S.busy = false; S.result = heads ? 'cara' : 'sello'; paint(); sfx.impact?.(20, 200); celebrate('.dc-coin');
}
async function die() {
  S.busy = true; S.result = null; paint();
  const d = $('.dc-die', box);
  S.die = fair(6) + 1;
  d?.classList.add('rolling'); sfx.shake?.(0.6);
  await wait(900);
  // It lands on the face drawn, turning from where the roll left it.
  if (d) { d.className = `dc-die show${S.die}`; await wait(600); }
  S.busy = false; S.result = S.die; paint(); sfx.impact?.(30, 260); celebrate('.dc-die');
}
async function turn() {
  S.busy = true; S.result = null;
  const n = S.names.length; const win = fair(n);
  // The light runs around the names and slows down, landing on the one drawn (decided before it starts).
  const steps = still() ? 0 : n * 2 + win;
  for (let i = 0; i <= steps; i += 1) { S.lit = steps ? i % n : win; paint(); sfx.tick?.(); await wait(70 + (i / Math.max(1, steps)) ** 2 * 260); }
  S.lit = win; S.busy = false; S.result = S.names[win]; paint(); celebrate('.dc-ring .lit');
}

export function mountDecidir() {
  document.addEventListener('click', (e) => {
    if (!box?.contains(e.target)) return;
    const tab = e.target.closest('[data-dc-tab]');
    if (tab && !S.busy) { S.tab = tab.dataset.dcTab; S.result = null; S.lit = null; sfx.tick?.(); paint(); return; }
    const del = e.target.closest('[data-dc-del]');
    if (del && !S.busy) { const [k, i] = del.dataset.dcDel.split(':'); S[k].splice(Number(i), 1); S.result = null; paint(); return; }
    const take = e.target.closest('[data-dc-take]');
    if (take && !S.busy) {
      const k = take.dataset.dcTake; const list = (S.people?.[k] ?? []).slice(0, MAX);
      if (k === 'friends' || k === 'group') S.names = [...new Set(list)]; else S.options = [...new Set(list)];
      S.result = null; sfx.pop?.(); paint(); return;
    }
    const t = e.target.closest('[data-dc-teller]');
    if (t && !S.busy && S.options.length >= 2) { teller(Number(t.dataset.dcTeller)); return; }
    if (e.target.closest('[data-dc-coin]') && !S.busy) { coin(); return; }
    if (e.target.closest('[data-dc-die]') && !S.busy) { die(); return; }
    if (e.target.closest('[data-dc-turn]') && !S.busy && S.names.length >= 2) turn();
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest?.('[data-dc-add]');
    if (!f || !box?.contains(f)) return;
    e.preventDefault();
    const v = f.v.value.trim().slice(0, 60);
    const k = f.dataset.dcAdd;
    if (!v || S[k].length >= MAX || S[k].includes(v)) { f.v.value = ''; return; }
    S[k].push(v); S.result = null; sfx.pop?.(); paint();
  });
}
