// Studium: what it is (open to anyone), sign-in for the members of a community, the person's own space, the guides,
// the knowledge map, professors, contributing and the viewer. Guides and contributions live only in the database;
// nothing of their content is in this bundle.
import {
  onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, applyActionCode, verifyPasswordResetCode, confirmPasswordReset,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-auth.js';
import { mailFrom } from './config.js';
import { auth, loadAll, loadGuide, loadLibrary, loadSharedGuides, markPresence } from './data.js';
import { settings, communityOf, communityLabel, flag } from './settings.js';
import { keyOf, themeStyle, courseThemes } from './themes.js';
import { LEVELS } from './prompts.js';
import { buildGraph } from './graph.js';
import { mountMap, openMap, refreshMap } from './mapui.js';
import { showGuide, showAnchor } from './viewer.js';
import { startScene, tilt, glassLight, transition, rise, restOffscreen } from './fx.js';
import { mountContribute, renderPane, presetGuide, startQueue, studyGraph } from './contribute.js';
import { prefs } from './prefs.js';
import { sfx } from './sfx.js';
import { play, springLetters, celebrate } from './play.js';
import { mountSpace, unlocked, renderHome, refreshTile, renderSettings, renderAmbiences, remember, soonLabel, daysTo, pairBridge } from './space.js';
import { mountCommunity, loadCommunity, kudosRow, renderKudos, renderProfes } from './community.js';
import { mountDemos } from './demos.js';
import { mountScenes } from './scenes.js';
import { renderSchedule, mountSchedule } from './schedule.js';
import { renderStudentGuide } from './student.js';
import { renderMalla, mountMalla } from './malla.js';
import { mountLibrary, renderLibrary } from './library.js';
import { mountEditor, openEditor } from './editor.js';
import * as ai from './ai.js';
import { setLang, t } from './i18n.js';
import { mountHints } from './hints.js';
import { mountEggs } from './eggs.js';
import { mountTour, offerTour, startTour } from './tour.js';
import { renderNews, newsWindow, newsWith } from './news.js';
import { renderDocs } from './docs.js';
import { VERSION } from './config.js';
import { watchUpdates } from './update.js';
import { markWip, markBeta, BETA } from './wip.js';
import { mountAdmin, renderAdmin } from './admin.js';
import { mountFeedback } from './feedback.js';
import * as vault from './vault.js';
import { mountComunidad, renderComunidad } from './comunidad.js';
import { mountTrabajos, renderTrabajos, renderStudy, renderStudyHome, useGraph } from './trabajos.js';
import { mountEstudio, openEstudio } from './estudio.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// An address of an active community (settings/app). Admins are members whatever their address.
const allowed = (email) => typeof email === 'string' && email.indexOf('@') > 0 && !!communityOf(email);
const role = { admin: false };
const confirmEmail = () => settings.get().confirmEmail;
// Where the e-mail links send the person back: this page, without the route.
const returnUrl = () => location.href.split('#')[0];
const root = document.documentElement;

/* ---------- the shared pieces of the landing and the about page ---------- */
for (const slot of document.querySelectorAll('[data-template]')) slot.replaceWith($(`#tpl-${slot.dataset.template}`).content.cloneNode(true));

startScene();
tilt();
glassLight();
play.start($('#play'), $('#fx-top'));
springLetters($('#wordmark'));
mountDemos();
mountScenes();
mountSchedule();
mountMalla();
restOffscreen();
mountHints();
for (const el of document.querySelectorAll('[data-ambience-picker]')) renderAmbiences(el);

/* ---------- the person's choices, applied everywhere ---------- */
let shownLang = '';
function applyPrefs(p) {
  if (p.lang !== shownLang) { shownLang = p.lang; setLang(p.lang); }
  sfx.enable(p.sound);
  play.setAmbience(p.ambience);
  play.setBubbles(p.bubbles && flag('bubbles'));
  for (const b of document.querySelectorAll('[data-sound-toggle]')) b.setAttribute('aria-pressed', String(p.sound));
}
applyPrefs(prefs.get());
prefs.on((p) => applyPrefs(p));
document.querySelectorAll('[data-sound-toggle]').forEach((b) => b.addEventListener('click', () => {
  const on = !prefs.get().sound;
  prefs.set({ sound: on });
  if (on) sfx.toggle(true);
  toast(on ? 'Sonidos activados.' : 'Sonidos apagados.');
}));
document.querySelectorAll('[data-lang-toggle]').forEach((b) => b.addEventListener('click', () => {
  prefs.set({ lang: prefs.get().lang === 'en' ? 'es' : 'en' });
  sfx.tick();
}));
document.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  prefs.set({ theme: dark ? 'light' : 'dark' });
  sfx.tick();
}));
/* ---------- the sound of the pointer ---------- */
// Arriving on a panel (a card, a tile, a section) is a deep breath, barely there, once per panel: moving onto a button
// inside it, or around it, makes no sound. Pressing makes a soft tap. Not in the calm ambiences.
const PANELS = '[data-tilt], .tile, .gcard, .doc, .prof, .set, .step, .mini-guide, .amb, .pick, .way, .community, .review, .creator-card, .duo-card, .demo';
let hovered = null;
const calmAmbience = () => ['sereno', 'enfoque'].includes(root.dataset.ambience);
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || !sfx.on || calmAmbience()) return;
  const panel = e.target instanceof Element ? e.target.closest(PANELS) : null;
  if (panel === hovered) return;
  hovered = panel;
  if (!panel) return;
  const r = panel.getBoundingClientRect();
  sfx.hover(Math.sqrt(r.width * r.height));
}, { passive: true });
document.addEventListener('pointerdown', (e) => {
  if (!sfx.on || calmAmbience() || !(e.target instanceof Element)) return;
  if (e.target.closest('button, .button, a[href], .chip, [role="tab"], .seg label, .toggle')) sfx.press();
}, { passive: true });

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-scroll]');
  if (!a) return;
  e.preventDefault();
  document.getElementById(a.dataset.scroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* ---------- views ---------- */
const VIEWS = ['boot', 'landing', 'auth', 'verify', 'denied', 'home', 'horario', 'malla', 'student', 'catalog', 'map', 'library', 'profes', 'contribute', 'comunidad', 'trabajos', 'trabajo', 'estudio', 'settings', 'about', 'news', 'docs', 'sources', 'guide', 'admin'];
const TABS = { home: 'home', horario: 'home', malla: 'home', catalog: 'contribute', comunidad: 'comunidad', trabajos: 'trabajos', trabajo: 'trabajos', estudio: 'contribute', map: 'map', library: 'map', profes: 'profes', contribute: 'contribute', landing: 'landing', about: 'about', news: 'about', docs: 'about', admin: 'admin' };
const PUBLIC = ['landing', 'auth', 'about', 'news', 'docs', 'denied', 'verify'];
let current = 'boot';
function show(view) {
  const swap = () => {
    for (const v of VIEWS) $(`#view-${v}`).hidden = v !== view;
    markWip(view);
    const member = isMember(auth.currentUser);
    const nav = $('#nav');
    nav.dataset.mode = member ? 'member' : 'public';
    nav.hidden = view === 'boot' || view === 'guide' || view === 'trabajo';
    $('#tabbar').hidden = !member || PUBLIC.includes(view) && !['about', 'news', 'docs'].includes(view) || view === 'guide' || view === 'trabajo' || view === 'boot';
    $('#foot').hidden = ['guide', 'trabajo', 'map', 'boot'].includes(view);
    // Inside a guide, Specter goes with the person in the playful and lively ambiences (his words, 2026-12-01: «Specter
    // no vive dentro de las guías, aunque en modo Juguetón y Vivo debería seguirte hasta allá también»); the bubbles
    // stay out of the reading.
    const lively = ['jugueton', 'vivo'].includes(root.dataset.ambience);
    const quiet = view === 'map' || view === 'guide' || (view === 'trabajo' && !lively);
    root.classList.toggle('quiet', quiet);
    root.classList.toggle('reading-with-specter', view === 'trabajo' && lively);
    root.classList.toggle('in-tjg', view === 'trabajo'); // a guide's own environment: its own «Pedir un cambio a tu IA» in place of the tutorial
    play.setQuiet(quiet);
    for (const a of document.querySelectorAll('[data-tab]')) a.setAttribute('aria-current', String(a.dataset.tab === TABS[view]));
    // On a phone the bar scrolls sideways when its tabs do not fit: the current one is kept in sight.
    $('#tabbar [aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    const user = auth.currentUser;
    $('#who-email').textContent = user?.email ?? '';
    $('#initial').textContent = (prefs.get().nickname || user?.email || '?')[0].toUpperCase();
    for (const a of document.querySelectorAll('#view-landing a[href="#/entrar"]')) a.textContent = t(member ? 'Ir a mi inicio' : 'Entrar');
    for (const el of document.querySelectorAll('[data-community]')) el.textContent = t(communityLabel(user?.email));
    current = view;
    requestAnimationFrame(moveDrop);
  };
  if (view === current) swap(); else { if (current !== 'boot' && !calmAmbience()) sfx.open(); transition(swap); if (view !== 'map' && view !== 'guide') scrollTo({ top: 0, behavior: 'instant' }); }
}
// The tab indicator: a drop of glass that slides to the current tab.
function moveDrop() {
  for (const tabs of document.querySelectorAll('#nav .tabs')) {
    const tab = tabs.querySelector('[aria-current="true"]');
    const drop = tabs.querySelector('.drop');
    if (!tab || !drop) { if (drop) drop.style.opacity = '0'; continue; }
    drop.style.opacity = '1';
    // Measured from the tab's real box, relative to the bar: offsetLeft already counts the bar's padding (it was
    // taken off again, so the light sat 4 px to the left), and the width changes when the web font arrives.
    const bar = tabs.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    drop.style.width = `${box.width}px`;
    drop.style.transform = `translateX(${box.left - bar.left - (parseFloat(getComputedStyle(tabs).borderLeftWidth) || 0)}px)`;
  }
}
addEventListener('resize', moveDrop);
// The tabs change width when the fonts load, the language changes or the bar shrinks: the light follows them.
document.fonts?.ready.then(moveDrop);
if ('ResizeObserver' in window) { const ro = new ResizeObserver(() => moveDrop()); for (const t of document.querySelectorAll('#nav .tabs, #nav .tabs a')) ro.observe(t); }

const MESSAGES = {
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'Correo o contraseña incorrectos.',
  'auth/invalid-email': 'Ese correo no es válido.',
  'auth/email-already-in-use': 'Ya existe una cuenta con ese correo. Entra con tu contraseña o usa «Olvidé mi contraseña».',
  'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
  'auth/password-does-not-meet-requirements': 'La contraseña debe tener al menos 6 caracteres.',
  'auth/too-many-requests': 'Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.',
  'auth/network-request-failed': 'Sin conexión. Revisa tu internet y vuelve a probar.',
  'auth/user-disabled': 'Esta cuenta está desactivada.',
  'permission-denied': 'Tu cuenta no tiene permiso para esto. Recarga la página; si sigue igual, sal y vuelve a entrar.',
  unavailable: 'Sin conexión. Revisa tu internet y vuelve a probar.',
  'resource-exhausted': 'Studium llegó por hoy al límite gratis de su base de datos. Lo que tienes en este navegador sigue aquí; vuelve a probar más tarde.',
  'deadline-exceeded': 'La base de datos tardó demasiado en responder. Vuelve a probar en un momento.',
  'auth/user-token-expired': 'Tu sesión ya no es válida (cambió tu contraseña o tu cuenta). Vuelve a entrar.',
  'auth/requires-recent-login': 'Por seguridad, vuelve a entrar con tu contraseña y repite esto.',
};
const explain = (error) => MESSAGES[error?.code] ?? 'Algo falló. Vuelve a intentarlo en un momento.';

let toastTimer = 0;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  el.classList.remove('out');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.add('out'); setTimeout(() => { el.hidden = true; }, 400); }, 3600);
}

/* ---------- account menu ---------- */
const menu = $('#account-menu');
$('#account').addEventListener('click', () => { menu.hidden = !menu.hidden; $('#account').setAttribute('aria-expanded', String(!menu.hidden)); });
document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.account')) { menu.hidden = true; $('#account').setAttribute('aria-expanded', 'false'); } });
menu.addEventListener('click', (e) => { if (e.target.closest('a, button')) menu.hidden = true; });

/* ---------- sign in / create an account ---------- */
// Members of a community know which address to use; the page never names the domain.
const NOT_MEMBER = 'Ese correo no pertenece a ninguna comunidad de Studium. Si tu universidad ya está, entra con tu correo de estudiante.';
let mode = 'in';
function setMode(next) {
  mode = next;
  $('#tab-in').setAttribute('aria-selected', String(mode === 'in'));
  $('#tab-up').setAttribute('aria-selected', String(mode === 'up'));
  $('#auth-submit').textContent = mode === 'in' ? 'Entrar' : 'Crear cuenta';
  $('#password').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  $('#pw-hint').hidden = mode === 'in';
  $('#forgot').hidden = mode === 'up';
  $('#auth-lead').textContent = mode === 'in'
    ? 'Entra con el correo de tu comunidad.'
    : `Crea tu cuenta con el correo de tu comunidad.${confirmEmail() ? ' Te enviaremos un enlace para confirmar que es tuyo.' : ''}`;
  $('#auth-msg').textContent = '';
}
$('#tab-in').addEventListener('click', () => setMode('in'));
$('#tab-up').addEventListener('click', () => setMode('up'));
setMode('in');

const say = (sel, text, ok = false) => { const el = $(sel); el.textContent = text; el.classList.toggle('ok', ok); };
async function busy(button, work) {
  button.disabled = true;
  try { await work(); } finally { button.disabled = false; }
}
$('#auth-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const email = $('#email').value.trim();
  const password = $('#password').value;
  // The accepted domains are read only after signing in, so that the page never reveals them: a new account is
  // checked right after it is created, and deleted at once when its address belongs to no community.
  if (!email) { $('#email').focus(); return say('#auth-msg', 'Escribe tu correo.'); }
  if (password.length < 6) { $('#password').focus(); return say('#auth-msg', 'La contraseña debe tener al menos 6 caracteres.'); }
  say('#auth-msg', '');
  busy($('#auth-submit'), async () => {
    try {
      // The password also opens the person's keys in their account (vault.js): derived here, never sent.
      if (mode === 'in') { const { user } = await signInWithEmailAndPassword(auth, email, password); vault.signedIn(user.uid, password); }
      else {
        const { user } = await createUserWithEmailAndPassword(auth, email, password);
        await settings.load();
        if (!allowed(email)) { await user.delete().catch(() => signOut(auth)); say('#auth-msg', NOT_MEMBER); return; }
        vault.signedIn(user.uid, password);
        if (confirmEmail()) await sendConfirmation(user);
      }
    } catch (error) { say('#auth-msg', explain(error)); }
  });
});
$('#forgot').addEventListener('click', () => {
  const email = $('#email').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return say('#auth-msg', 'Escribe arriba tu correo y vuelve a pulsar «Olvidé mi contraseña».');
  busy($('#forgot'), async () => {
    try {
      await sendPasswordResetEmail(auth, email, { url: returnUrl() });
      say('#auth-msg', `Si existe una cuenta con ${email}, te llegará un enlace para elegir una contraseña nueva.`, true);
    } catch (error) { say('#auth-msg', explain(error)); }
  });
});

/* ---------- confirm the address ---------- */
// The account exists as soon as it is created, so the app has already moved to the confirmation screen when the
// e-mail is sent: a failure is reported there, and kept so that a re-render does not wipe it.
let verifyNote = '';
async function sendConfirmation(user) {
  try { await sendEmailVerification(user, { url: returnUrl() }); verifyNote = ''; }
  catch (error) { verifyNote = `No pudimos enviar el enlace: ${explain(error)} Pulsa «Reenviar enlace».`; }
  say('#verify-msg', verifyNote);
}
// Firebase only writes email_verified into a new ID token: after the link is opened, reload the user and refresh it.
async function recheck() {
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload();
  if (!user.emailVerified) return false;
  await user.getIdToken(true);
  await route();
  return true;
}
$('#verify-check').addEventListener('click', () => busy($('#verify-check'), async () => {
  try { if (!await recheck()) say('#verify-msg', 'Todavía no aparece confirmado. Abre el enlace del correo y vuelve a pulsar.'); }
  catch (error) { say('#verify-msg', explain(error)); }
}));
$('#verify-resend').addEventListener('click', () => busy($('#verify-resend'), async () => {
  try { await sendEmailVerification(auth.currentUser, { url: returnUrl() }); verifyNote = ''; say('#verify-msg', 'Listo: enviamos otro enlace.', true); }
  catch (error) { verifyNote = explain(error); say('#verify-msg', verifyNote); }
}));
// Coming back from the e-mail tab is the usual moment the address has just been confirmed.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('#view-verify').hidden) recheck().catch(() => {});
});

// Signing out forgets the keys on this device; the account keeps them encrypted, and signing in brings them back.
// Leaving empties the sign-in form: on a shared computer the next person never finds the password typed (the audit of
// 2026-11-30).
const leave = () => vault.signedOut().catch(() => {}).then(() => signOut(auth)).then(() => { prefs.detach(); $('#auth-form')?.reset(); say('#auth-msg', ''); location.hash = '#/'; });
for (const id of ['#sign-out', '#verify-other', '#denied-out']) $(id).addEventListener('click', leave);

/* ---------- data ---------- */
const state = { catalog: [], shared: [], contributions: [], sources: [], tips: [], library: [], graph: null, themes: new Map(), loaded: false };
let loading = null;
async function load(force = false) {
  if (state.loaded && !force) return state;
  loading ??= (async () => {
    const [data, library, shared] = await Promise.all([loadAll(auth.currentUser?.uid), loadLibrary(auth.currentUser?.uid).catch(() => []), loadSharedGuides(auth.currentUser?.uid).catch(() => []), loadCommunity(force)]);
    Object.assign(state, data, {
      library, shared,
      graph: buildGraph({ ...data, library }),
      themes: courseThemes([...data.catalog, ...data.contributions.filter((c) => c.kind !== 'curriculum')]),
      loaded: true,
    });
    return state;
  })().finally(() => { loading = null; });
  return loading;
}
async function refresh() {
  await load(true);
  if (current === 'catalog') renderCatalog();
  if (current === 'home') renderHome();
  if (current === 'profes') renderProfes();
  refreshMap();
}
await Promise.all([ai.initKeys(), ai.loadVerified()]);
const context = { state, get user() { return { uid: auth.currentUser?.uid, email: auth.currentUser?.email ?? '' }; }, refresh, toast, explain, presetGuide };
mountMap(context);
mountSpace(context);
mountTour();
watchUpdates();
$('#foot-version').textContent = `${BETA ? 'Studium beta · ' : ''}v${VERSION} · Novedades`;
markBeta();
mountEggs({ toast, onFound: (id, fresh) => { unlocked(fresh); if (current === 'home') { if (fresh) renderHome(); else refreshTile('shelf'); } } });
mountAdmin(context);
mountFeedback();
mountComunidad(context);
mountTrabajos(context);
mountEstudio(context);
// «Que Specter me lo muestre» on the news card: the section, then its tour.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-news-tour]');
  if (!b) return;
  location.hash = b.dataset.href;
  setTimeout(() => startTour('section'), 1200);
});
useGraph(studyGraph(state));
mountCommunity(context);
mountLibrary(context);
mountEditor();

/* ---------- guides ---------- */
const day = (d) => (d ? new Date(`${d}T12:00:00`) : null);
function guideCard(g) {
  const theme = state.themes.get(keyOf(g.course)) ?? g.theme;
  const date = day(g.date);
  const soon = soonLabel(g.date);
  const n = daysTo(g.date);
  const done = prefs.get().progress[g.id] === 'done';
  return `<a class="gcard" data-tilt="6" href="#/guia/${encodeURIComponent(g.id)}" style="${themeStyle(theme)}">
    <div class="art" aria-hidden="true"></div>
    ${soon ? `<span class="soon ${n <= 2 ? 'hot' : ''}">${esc(soon)}</span>` : ''}
    ${date ? `<span class="when d" style="--d:34"><b>${date.getDate()}</b><small>${date.toLocaleDateString('es-EC', { month: 'short' }).replace('.', '')}</small></span>` : ''}
    <div class="body d" style="--d:16">
      <p class="course">${esc([g.code, g.course].filter(Boolean).join(' · '))}</p>
      <h3>${esc(g.title)}</h3>
      <p class="who">${esc([g.professor, g.term].filter(Boolean).join(' · '))}</p>
      <div class="flags">${g.level ? `<span class="level">${esc(LEVELS[g.level])}</span>` : ''}${g.visibility === 'private' ? '<span class="level private">Solo tú</span>' : ''}${g.mine ? '<span class="level private">Tuya</span>' : ''}${done ? '<span class="level done">La terminaste</span>' : ''}</div>
      ${g.by || g.ai?.provider ? `<p class="made">${g.by ? `Por <strong>${esc(g.by)}</strong>` : ''}${g.by && g.ai?.provider ? ' · ' : ''}${g.ai?.provider ? `Hecha con ${esc(ai.PROVIDERS[g.ai.provider]?.name ?? 'otra IA')}${g.ai.model ? ` <span class="model">${esc(g.ai.model)}</span>` : ''}${g.ai.effort ? `, esfuerzo ${esc((ai.EFFORTS[g.ai.effort] ?? g.ai.effort).toLowerCase())}` : ''}` : ''}</p>` : ''}
      <div class="tags">${(g.topics?.length ? g.topics : g.concepts ?? []).slice(0, 5).map((t) => `<span>${esc(t)}</span>`).join('')}</div>
      ${kudosRow(g.id)}
    </div>
  </a>`;
}
// A study or trabajo guide its owner made public (publicas): opened in its own reader. The reactions show when the
// owner lets them (and always to the owner).
function sharedCard(g) {
  const theme = state.themes.get(keyOf(g.course));
  const date = day(g.date);
  const soon = soonLabel(g.date);
  const n = daysTo(g.date);
  return `<a class="gcard" data-tilt="6" href="#/${g.kind === 'trabajo' ? 'trabajos' : 'estudio'}/${encodeURIComponent(g.id)}" style="${themeStyle(theme)}">
    <div class="art" aria-hidden="true"></div>
    ${soon ? `<span class="soon ${n <= 2 ? 'hot' : ''}">${esc(soon)}</span>` : ''}
    ${date ? `<span class="when d" style="--d:34"><b>${date.getDate()}</b><small>${date.toLocaleDateString('es-EC', { month: 'short' }).replace('.', '')}</small></span>` : ''}
    <div class="body d" style="--d:16">
      <p class="course">${esc(g.course)}</p>
      <h3>${esc(g.title)}</h3>
      <div class="flags"><span class="kind">${g.kind === 'trabajo' ? 'Guía de un trabajo' : 'Guía de estudio'}</span>${g.mine ? '<span class="level private">Tuya</span>' : ''}</div>
      ${g.by ? `<p class="made">Por <strong>${esc(g.by)}</strong></p>` : ''}
      ${g.reacciones || g.mine ? kudosRow(g.id) : ''}
    </div>
  </a>`;
}
function renderCatalog() {
  const q = keyOf($('#q').value);
  const filter = document.querySelector('#g-filter input:checked')?.value ?? 'all';
  const progress = prefs.get().progress;
  let list = [...state.catalog, ...(state.shared ?? [])].filter((g) => !q || keyOf(JSON.stringify([g.course, g.title, g.professor, g.term, g.topics, g.concepts, g.code, g.by])).includes(q));
  if (filter === 'soon') list = list.filter((g) => (daysTo(g.date) ?? -1) >= 0);
  if (filter === 'mine') list = list.filter((g) => g.mine);
  if (filter === 'done') list = list.filter((g) => progress[g.id] === 'done');
  // What is coming goes first, the closest at the top; then the rest, newest first.
  const rank = (g) => { const n = daysTo(g.date); return n !== null && n >= 0 ? n : 1e6 - (day(g.date)?.getTime() ?? 0) / 1e9; };
  list.sort((a, b) => rank(a) - rank(b));
  $('#gallery').innerHTML = list.length ? list.map((g) => (g.shared ? sharedCard(g) : guideCard(g))).join('') : `<div class="empty glass">${state.catalog.length || state.shared?.length
    ? `<h2>Nada por aquí</h2><p>${filter === 'all' ? 'Prueba con otra materia, tema o profe.' : 'Cambia el filtro para ver más guías.'}</p>`
    : '<h2>Studium está empezando</h2><p>Aporta tus exámenes, deberes o apuntes: con ellos se arma el grafo y se crean las guías.</p><a class="button primary" href="#/estudiar/escritorio">Soltar material en Estudiar</a>'}</div>`;
  rise($('#gallery'));
}
$('#q').addEventListener('input', renderCatalog);
$('#g-filter').addEventListener('change', () => { sfx.tick(); renderCatalog(); });

/* ---------- sources and credits ---------- */
function renderSources() {
  const el = $('#sources');
  if (!state.sources.length) { el.innerHTML = '<div class="empty glass"><h2>Todavía no hay fuentes registradas</h2><p>Cuando el grafo reciba material de una colección compartida, aparecerá aquí con su reconocimiento.</p></div>'; return; }
  el.innerHTML = state.sources.map((src) => {
    const items = state.contributions.filter((c) => c.source === src.id);
    const courses = new Set(items.map((c) => keyOf(c.course)));
    const paras = (text) => String(text ?? '').split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');
    return `<article class="source glass" style="${themeStyle(src.theme ?? 'estrellas')}">
      <div class="course-art" aria-hidden="true"></div>
      ${src.by ? `<p class="course-code">${esc(src.by)}</p>` : ''}
      <h2>${esc(src.name)}</h2>
      ${src.thanks ? `<div class="thanks">${paras(src.thanks)}</div>` : ''}
      ${paras(src.description)}
      <p class="muted">${items.length ? `En Studium: ${items.length} ${items.length === 1 ? 'aporte' : 'aportes'} de ${courses.size} ${courses.size === 1 ? 'materia' : 'materias'}.` : 'Su material se está incorporando al grafo.'}</p>
      ${src.url ? `<div class="actions"><a class="button primary" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.linkLabel ?? 'Ver la fuente original')}</a></div>` : ''}
    </article>`;
  }).join('');
  rise(el);
}

/* ---------- map ---------- */
// The map lives in mapui.js (its controls) and graph.js (the graph and its drawing).

/* ---------- guide viewer ---------- */
const guides = new Map();
let openGuide = '';
$('#guide-full').addEventListener('click', () => $('#guide-frame').requestFullscreen?.());
function syncDone() {
  const done = prefs.get().progress[openGuide] === 'done';
  $('#guide-done').setAttribute('aria-pressed', String(done));
  $('#guide-done').textContent = done ? 'Terminada ✓' : 'La terminé';
}
$('#guide-done').addEventListener('click', (e) => {
  const progress = { ...prefs.get().progress };
  const done = progress[openGuide] !== 'done';
  progress[openGuide] = done ? 'done' : 'reading';
  // A goal tied to this guide is met with it.
  const goals = prefs.get().goals.map((g) => (g.guide === openGuide ? { ...g, done } : g));
  prefs.set({ progress, goals });
  syncDone();
  if (done) {
    const r = e.currentTarget.getBoundingClientRect();
    celebrate(r.left + r.width / 2, r.bottom, goals.length > 0 && goals.every((g) => g.done));
    toast('¡Guía terminada!');
  }
});

$('#guide-edit').addEventListener('click', () => {
  const entry = state.catalog.find((g) => g.id === openGuide);
  const guide = guides.get(openGuide);
  if (!entry || !guide) return;
  openEditor({
    id: openGuide, entry, html: guide.html, uid: auth.currentUser?.uid, toast,
    onSaved: (html, anchor) => {
      guides.set(openGuide, { ...guide, html });
      const frame = $('#guide-frame');
      showGuide(frame, html, anchor);
      load(true).catch(() => {});
    },
  });
});

/* ---------- the admins' announcement ---------- */
// Shown to members while it is on; closing it hides that text for the rest of the visit.
function showAnnouncement() {
  const a = settings.get().announcement;
  const el = $('#announce');
  const closed = sessionStorage.getItem('studium-announce-closed') === a.text;
  el.hidden = !(a.on && a.text && !closed && isMember(auth.currentUser));
  root.classList.toggle('has-announce', !el.hidden);
  el.className = `announce ${a.level}`;
  $('#announce-text').textContent = a.text;
}
$('#announce-close').addEventListener('click', () => { sessionStorage.setItem('studium-announce-closed', settings.get().announcement.text); $('#announce').hidden = true; root.classList.remove('has-announce'); });

/* ---------- routing ---------- */
const isMember = (user) => !!user && (role.admin || (allowed(user.email) && (!confirmEmail() || user.emailVerified)));
let routing = 0;
let pending = '';
let lastPage = null;
async function route() {
  const ticket = ++routing;
  const user = auth.currentUser;
  const [, page = '', ...rest] = location.hash.replace(/^#\/?/, '#/').split('/');
  const arg = rest.map(decodeURIComponent);
  // A window left open does not follow the person to another page (the audit of 2026-11-30: Feedback opened on Mi malla
  // stayed over Inicio). What is new closes itself when it sends you somewhere.
  if (page !== lastPage) for (const d of document.querySelectorAll('dialog[open]')) if (!d.matches('.news-window')) d.close();
  lastPage = page;
  root.style.removeProperty('--a');
  if (!user) {
    document.title = 'Studium';
    if (page === 'entrar') { document.title = `${t('Entrar')} · Studium`; show('auth'); }
    else if (page === 'acerca') { document.title = `${t('Acerca')} · Studium`; show('about'); }
    else if (page === 'novedades') { document.title = 'Novedades · Studium'; show('news'); renderNews($('#news')); }
    else if (page === 'como-funciona') { document.title = 'Cómo funciona · Studium'; show('docs'); renderDocs($('#docs-page'), arg[0]); }
    else if (!page || page === 'bienvenida') show('landing');
    // A link to something inside: sign in first, then go there.
    else { pending = location.hash; show('auth'); }
    return;
  }
  if (!role.admin && !allowed(user.email)) {
    $('#denied-text').textContent = `Esta sesión es de ${user.email ?? 'otra cuenta'}, que no pertenece a ninguna comunidad de Studium. Se entra con el correo de estudiante de tu universidad.`;
    show('denied'); return;
  }
  if (!role.admin && confirmEmail() && !user.emailVerified) { $('#verify-email').textContent = user.email; $('#verify-from').textContent = mailFrom; say('#verify-msg', verifyNote); show('verify'); return; }
  if (pending) { const to = pending; pending = ''; if (location.hash !== to) { location.hash = to; return; } }
  if (page === 'entrar' || (page === 'admin' && !role.admin)) { location.hash = '#/'; return; }
  // The old names of 0.5: «Mapa» is «Grafo», and «Biblioteca» lives inside it as «Documentos». Shared links still work.
  // «Aportar» (0.5) and «Crea tu guía» are «Estudia» now: the old links land on it.
  if (page === 'aportar' || page === 'crear') { history.replaceState(null, '', `${location.pathname}#/estudiar${rest[0] === 'guia' ? `/${rest.join('/')}` : rest[0] === 'grafo' ? '/grafo' : ''}`); return route(); }
  if (page === 'estudia') { history.replaceState(null, '', `${location.pathname}#/estudiar${rest.length ? `/${rest.join('/')}` : ''}`); return route(); }
  if (page === 'estudiar' && arg[0] === 'guias') { history.replaceState(null, '', `${location.pathname}#/guias`); return route(); }
  if (page === 'mapa' || page === 'biblioteca') {
    history.replaceState(null, '', `${location.pathname}#/grafo${page === 'biblioteca' ? '/documentos' : rest.length ? `/${rest.join('/')}` : ''}`);
    return route();
  }
  // The link the local bridge prints: pair it, then show the settings.
  const bridgeLink = location.hash.match(/^#\/ajustes\?puente=([\w.-]+)$/);
  // Once paired, back to where the person was when they went to connect it («Trabajos» keeps that place).
  if (bridgeLink) {
    history.replaceState(null, '', `${location.pathname}#/ajustes`);
    pairBridge(bridgeLink[1]).then((ok) => { const back = sessionStorage.getItem('studium-return'); if (ok && back) { sessionStorage.removeItem('studium-return'); location.hash = back; } });
    return route();
  }
  showAnnouncement();
  try {
    if (page === 'guia' && arg[0]) {
      const id = arg[0];
      openGuide = id;
      show('guide');
      const known = state.catalog.find((g) => g.id === id);
      $('#guide-title').textContent = known ? `${known.course}: ${known.title}` : '';
      $('#guide-edit').hidden = !known?.mine;
      $('#guide-map').href = `#/grafo/guide:${encodeURIComponent(id)}`;
      $('#guide-status').textContent = 'Abriendo la guía…'; $('#guide-status').hidden = false;
      remember(id);
      if (!prefs.get().progress[id]) prefs.set({ progress: { ...prefs.get().progress, [id]: 'reading' } });
      syncDone();
      load().then(() => { if (openGuide === id) renderKudos(id); }).catch(() => {});
      const guide = guides.get(id) ?? await loadGuide(id);
      if (ticket !== routing) return;
      if (!guide) { $('#guide-status').textContent = 'Esa guía no existe o ya no está publicada.'; $('#guide-frame').removeAttribute('src'); return; }
      guides.set(id, guide);
      if (!known) $('#guide-title').textContent = guide.title;
      if (known) $('#view-guide').setAttribute('style', themeStyle(state.themes.get(keyOf(known.course)) ?? known.theme));
      document.title = `${$('#guide-title').textContent} · Studium`;
      $('#guide-status').hidden = true;
      const frame = $('#guide-frame');
      if (frame.dataset.guide !== id) {
        frame.dataset.guide = id;
        showGuide(frame, guide.html, arg[1]);
      } else showAnchor(frame, arg[1]);
      return;
    }
    const views = {
      // «Agregar un examen» (Inicio) lands on the form that adds it, not on top of the page (the audit of 2026-11-30).
      horario: ['horario', 'Mi horario', () => Promise.resolve(renderSchedule()).then(() => {
        if (arg[0] !== 'examen') return;
        const f = document.querySelector('#horario [data-event-add]');
        if (!f) return;
        f.scrollIntoView({ block: 'center', behavior: 'instant' });
        if (f.kind) f.kind.value = [...f.kind.options].find((o) => /exam/i.test(o.value))?.value ?? f.kind.value;
        f.text?.focus({ preventScroll: true });
      })],
      malla: ['malla', 'Mi malla', renderMalla],
      'guia-estudiante': ['student', 'Guía del estudiante', () => renderStudentGuide(arg[0])],
      grafo: arg[0] === 'documentos' ? ['library', 'Documentos', renderLibrary] : ['map', 'Grafo', () => openMap(arg.join('/'))],
      fuentes: ['sources', 'Fuentes', renderSources],
      // «Clases» (his words, 2026-11-29): classes and professors as students tell them; #/profes still opens it.
      clases: ['profes', 'Clases', () => renderProfes(arg)],
      profes: ['profes', 'Clases', () => renderProfes(['profes'])],
      ajustes: ['settings', 'Ajustes', renderSettings],
      acerca: ['about', 'Acerca', null],
      novedades: ['news', 'Novedades', () => renderNews($('#news'))],
      'como-funciona': ['docs', 'Cómo funciona', () => renderDocs($('#docs-page'), arg[0])],
      // Guías: the person's own study guides on top («Tus guías»), then everyone's.
      // Guías de la comunidad (the person's own study guides live in Estudiar, as Trabajos keeps its own).
      guias: ['catalog', 'Guías', renderCatalog],
      // A study guide opens apart from Studium's page, in its own engine (estudio.js), like a book.
      estudio: ['trabajo', 'Guía de estudio', () => openEstudio(arg[0])],
      comunidad: ['comunidad', 'Comunidad', renderComunidad],
      // A friend's link (amigos.js): Comunidad, with the friend's proposal on top.
      amigos: ['comunidad', 'Comunidad', () => renderComunidad(arg)],
      // A study group's link (grupos.js): Comunidad, with the invitation on top.
      grupos: ['comunidad', 'Comunidad', () => renderComunidad([], { group: arg[0] ?? '' })],
      // A trabajo's guide opens apart from Studium's page, as a guide does; the list and a new one stay inside.
      trabajos: [arg[0] && arg[0] !== 'unirse' ? 'trabajo' : 'trabajos', 'Trabajos', () => renderTrabajos(arg)],
      // The logo: the public page, also for members, who reach their own space from «Inicio».
      bienvenida: ['landing', 'Qué es', null],
      admin: ['admin', 'Admin', () => renderAdmin(arg[0])],
      '': ['home', 'Inicio', () => { renderHome(); newsWith(prefs); newsWindow(); offerTour(); }],
    };
    // «Estudia»: drop anything, sorted in sight; the desk of each course; a guide or the graph from what was dropped.
    // «Lo que subiste» (what was published, to change who sees it or delete it) is reached from «Estudiar».
    // «Hacer una guía»: one question per screen, written by the person's AI with Trabajos' engine (trabajos.js).
    // The older guide (a page the AI writes, to publish in Guías) stays at #/estudiar/guia-html.
    // «Estudiar» works as «Trabajos» (his words, 2026-11-23: one way of working): its page lists the study guides, with
    // «Empezar una guía nueva»; the questions of a guide show there too. The material desk is #/estudiar/escritorio.
    if (page === 'estudiar' && !arg[0]) {
      document.title = `${t('Estudiar')} · Studium`;
      if (!$('#eg-body #tj-wizard')) $('#eg-body').innerHTML = '<p class="status">Cargando…</p>';
      show('estudio');
      await load();
      if (ticket !== routing) return;
      await renderStudyHome();
      return;
    }
    if (page === 'estudiar' && arg[0] === 'guia') {
      document.title = `${t('Empezar una guía nueva')} · Studium`;
      // Never the previous guide's last screen; the questions of this draft stay if they are already there.
      if (!$('#eg-body #tj-wizard')) $('#eg-body').innerHTML = '<p class="status">Cargando…</p>';
      show('estudio');
      await load();
      if (ticket !== routing) return;
      await renderStudy(arg.slice(1));
      return;
    }
    if (page === 'estudiar' || page === 'mis-aportes') {
      const mine = page === 'mis-aportes';
      const pane = mine ? 'mine' : arg[0] === 'guia-html' ? 'guide' : arg[0] === 'grafo' ? 'material' : arg[0] === 'materia' ? 'desk' : 'estudia'; // #/estudiar/escritorio
      const title = mine ? 'Lo que subiste' : pane === 'desk' ? arg[1] : 'Estudiar';
      document.title = `${mine ? t(title) : title === 'Estudiar' ? t('Estudiar') : title} · Studium`;
      $('#c-title').textContent = mine ? t('Lo que subiste') : pane === 'estudia' ? t('Tu escritorio') : t('Estudiar');
      for (const a of document.querySelectorAll('#view-contribute .subtabs a')) a.setAttribute('aria-current', String(a.dataset.sub === ({ mine: 'mine', guide: 'guia' }[pane] ?? 'material')));
      $('#c-anon').hidden = pane !== 'estudia';
      show('contribute');
      await load();
      if (ticket !== routing) return;
      mountContribute(context);
      renderPane(pane, pane === 'desk' ? { course: arg[1] ?? '' } : undefined);
      return;
    }
    const [view, title, render] = views[page] ?? views[''];
    document.title = `${t(title)} · Studium`;
    show(view);
    if (!render) return;
    if (!state.loaded && view === 'catalog') $('#gallery').innerHTML = '<p class="status">Cargando…</p>';
    if (!state.loaded && view === 'home') $('#dash').innerHTML = '<p class="status" style="grid-column:1/-1">Cargando tu espacio…</p>';
    await load();
    if (ticket !== routing) return;
    await render();
  } catch (error) {
    if (ticket !== routing) return;
    console.error(error);
    const where = page === 'guia' ? '#guide-status' : page === 'grafo' ? '#map-empty' : page === 'estudiar' ? (arg[0] === 'grafo' ? '#pane-material' : arg[0] === 'guia' ? '#pane-guide' : '#pane-estudia') : page === 'guias' ? '#gallery' : page === 'profes' ? '#profs' : '#dash';
    $(where).hidden = false;
    $(where).textContent = explain(error);
  }
}

// The guide's bar can be hidden; the choice is remembered on this device.
function bareReader(on) {
  $('#view-guide').classList.toggle('bare', on);
  $('#guide-show').hidden = !on;
  try { localStorage.setItem('studium-reader-bare', on ? '1' : ''); } catch { /* not remembered */ }
}
$('#guide-hide').addEventListener('click', () => bareReader(true));
$('#guide-show').addEventListener('click', () => bareReader(false));
try { bareReader(localStorage.getItem('studium-reader-bare') === '1'); } catch { /* the bar stays */ }

document.querySelectorAll('[data-pane]').forEach((b) => b.addEventListener('click', () => {
  location.hash = { material: '#/estudiar/grafo', guide: '#/estudiar/guia', mine: '#/mis-aportes' }[b.dataset.pane];
}));
/* ---------- the links of the account e-mails ---------- */
// They open Studium itself (?mode=…&oobCode=…), on the site students already use: confirming the address happens
// here, and so does choosing a new password.
async function handleEmailLink() {
  const q = new URLSearchParams(location.search);
  const mode = q.get('mode'); const code = q.get('oobCode');
  if (!mode || !code) return;
  history.replaceState(null, '', location.pathname + location.hash);
  try {
    if (mode === 'verifyEmail') {
      await applyActionCode(auth, code);
      toast('Correo confirmado. Bienvenido a Studium.');
      await auth.authStateReady?.();
      const user = auth.currentUser;
      if (user) { await user.reload(); await user.getIdToken(true); await route(); } else location.hash = '#/entrar';
    } else if (mode === 'resetPassword') {
      const email = await verifyPasswordResetCode(auth, code);
      $('#reset-email').textContent = email;
      $('#reset-msg').textContent = '';
      $('#reset-form').dataset.code = code;
      $('#reset-form').dataset.email = email;
      $('#reset-dialog').showModal();
    }
  } catch (error) {
    toast(['auth/invalid-action-code', 'auth/expired-action-code'].includes(error.code) ? 'Ese enlace ya se usó o venció. Pide otro desde Studium.' : explain(error));
  }
}
$('#reset-form').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault();
  const form = e.target;
  const password = form.password.value;
  const button = $('#reset-save');
  button.disabled = true;
  try {
    await confirmPasswordReset(auth, form.dataset.code, password);
    const { user } = await signInWithEmailAndPassword(auth, form.dataset.email, password);
    await vault.signedIn(user.uid, password);
    $('#reset-dialog').close();
    toast('Listo: tienes contraseña nueva.');
  } catch (error) { say('#reset-msg', explain(error)); } finally { button.disabled = false; }
});
handleEmailLink();
// Back from OpenRouter's sign-in: its code becomes this browser's key.
ai.finishOpenRouter().then((message) => { if (message) toast(message); });

addEventListener('hashchange', () => route());
onAuthStateChanged(auth, async (user) => {
  Object.assign(state, { catalog: [], shared: [], contributions: [], tips: [], graph: null, loaded: false });
  guides.clear();
  role.admin = false;
  if (user) {
    const claims = (await user.getIdTokenResult()).claims;
    role.admin = claims.admin === true;
    await settings.load();
    play.setBubbles(prefs.get().bubbles && flag('bubbles'));
    // A token minted before the address was confirmed still says email_verified=false: refresh it once.
    if (confirmEmail() && user.emailVerified && !claims.email_verified) await user.getIdToken(true);
  }
  document.documentElement.classList.toggle('is-admin', role.admin);
  document.documentElement.classList.toggle('is-member', isMember(user));
  // A member's queue of material resumes wherever they land: it lives in this browser.
  if (isMember(user)) { await prefs.attach(user.uid); vault.attach(user.uid); seen(); startQueue(context); } else prefs.detach();
  await route();
});
// Presence, on real events only: signing in (above), changing page and coming back to the tab.
function seen() {
  const user = auth.currentUser;
  if (isMember(user)) markPresence(user.uid, role.admin && !allowed(user.email) ? 'admin' : communityOf(user.email)?.id).catch(() => {});
}
addEventListener('hashchange', seen);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') seen(); });
