// Usage: node tools/e2e/secretos.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// The secrets of Studium (his ideas for 0.6.0, 2026-11-30): every secret is a card in «Tus secretos» (Ajustes), its
// back while not found, its face (shinier by rarity) once found; typing «sombrerero» finds «La merienda loca», which
// dresses Specter as a hatter and leaves the hat on Inicio; the hint wheel comes after Specter's explanation, turns
// once per account, tells how to find a COMMON secret not found yet, and is remembered by the account.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B = await open({ shots: SHOTS });
await B.send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36', acceptLanguage: 'es-EC,es' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const type = (word) => B.js(`for (const k of ${JSON.stringify([...word])}) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); return 1;`);
try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1000);
  // A person who found nothing yet, with the wheel unspun, in Spanish.
  await B.js(`localStorage.removeItem('studium-eggs'); localStorage.removeItem('studium-specter-skin'); localStorage.setItem('studium-lang', 'es');
    const { prefs } = await import('/studium/assets/prefs.js'); prefs.set({ lang: 'es', ruleta: null, tiles: [] }); sessionStorage.setItem('studium-onboarded', '1'); return 1;`);
  await W(1500);
  await B.js(`location.hash = '#/ajustes';`);
  await B.wait(`document.querySelector('#set-secrets .egg-cards')`, 15000); await W(600);
  const first = await B.js(`const s = document.querySelector('#set-secrets'); return { backs: s.querySelectorAll('.egg-card.back').length, faces: s.querySelectorAll('.egg-card.face').length, spin: !!s.querySelector('[data-ruleta-spin]'), info: !!s.querySelector('[data-explain="secretos"]'), rar: [...s.querySelectorAll('.egg-card.back .egg-rarity')].map((x) => x.textContent) }`);
  ok('with nothing found, «Tus secretos» shows every secret as the back of a card, with its rarity', first.backs === 8 && first.faces === 0 && first.rar.includes('Secreta') && first.rar.includes('Común'), JSON.stringify(first));
  ok('…the wheel\'s button and an «i» are there', first.spin && first.info);
  await B.js(`document.querySelector('#set-secrets').scrollIntoView({ block: 'start' });`); await W(500);
  await B.shot('01-cartas-por-detras');

  // The Hatter: typed anywhere outside a field.
  await type('sombrerero');
  await B.wait(`document.querySelector('.egg-hatter')`, 8000);
  await W(1200);
  await B.shot('02-merienda-loca');
  const hat = await B.js(`const f = JSON.parse(localStorage.getItem('studium-eggs') ?? '[]'); const c = document.querySelector('.egg-hatter canvas[data-prop="specter"]'); return { found: f, skin: c?.dataset.skin, bubble: document.querySelector('.egg-hatter .bubble')?.textContent }`);
  ok('typing «sombrerero» finds «La merienda loca»: Specter jumps up as a hatter', hat.found.includes('hatter') && hat.skin === 'sombrerero' && /Taza limpia/.test(hat.bubble), JSON.stringify(hat));
  await W(3500);
  const card = await B.js(`const s = document.querySelector('#set-secrets'); const f = s.querySelector('.egg-card.face'); return { faces: s.querySelectorAll('.egg-card.face').length, cls: f?.className, name: f?.querySelector('strong')?.textContent, drawn: !!f?.querySelector('canvas[data-prop][data-on]'), skins: [...s.querySelectorAll('[data-specter-skin]')].map((i) => i.value) }`);
  ok('…its card turns face up at once, a secret one, with Specter in his hat drawn on it', card.faces === 1 && /r-secreta/.test(card.cls) && card.name === 'La merienda loca' && card.drawn, JSON.stringify(card));
  ok('…and «Cómo se viste Specter» offers «De sombrerero»', card.skins.includes('sombrerero'), JSON.stringify(card.skins));
  await B.js(`document.querySelector('#set-secrets').scrollIntoView({ block: 'start' });`); await W(800);
  await B.shot('03-carta-secreta');

  // The wheel: Specter explains first; his last button goes to the wheel.
  await B.js(`document.querySelector('[data-ruleta-spin]').click();`);
  await B.wait(`document.querySelector('.tour .tour-card')`, 5000); await W(400);
  const steps = await B.js(`return document.querySelector('.tour-count').textContent`);
  for (let i = 0; i < 12 && !(await B.js(`return document.querySelector('[data-tour-next]')?.textContent === 'Ir a la ruleta'`)); i += 1) { await B.js(`document.querySelector('[data-tour-next]').click();`); await W(250); }
  ok('Specter explains the secrets step by step, and his last button is «Ir a la ruleta»', /de 6/.test(steps) && await B.js(`return document.querySelector('[data-tour-next]').textContent === 'Ir a la ruleta'`), steps);
  await B.shot('04-specter-explica');
  await B.js(`document.querySelector('[data-tour-next]').click();`);
  await B.wait(`document.querySelector('dialog.ruleta-dlg[open] .ruleta-disc')`, 5000); await W(700);
  const wheel = await B.js(`const d = document.querySelector('.ruleta-dlg'); return { slices: d.querySelectorAll('.ruleta-disc b').length, go: !!d.querySelector('[data-ruleta-go]') }`);
  ok('…then the wheel opens, six slices or more, with «Girar»', wheel.slices >= 6 && wheel.go, JSON.stringify(wheel));
  await B.shot('05-ruleta');
  await B.js(`document.querySelector('[data-ruleta-go]').click();`);
  await W(1500);
  await B.shot('06-ruleta-girando');
  await B.wait(`document.querySelector('.ruleta-dlg.done .ruleta-out .egg-card')`, 9000); await W(600);
  const got = await B.js(`const { prefs } = await import('/studium/assets/prefs.js'); const { EGGS } = await import('/studium/assets/eggs.js'); const r = prefs.get().ruleta; const e = EGGS.find((x) => x.id === r?.egg);
    const f = JSON.parse(localStorage.getItem('studium-eggs') ?? '[]'); return { r, rarity: e?.rarity, foundIt: f.includes(r?.egg), shown: document.querySelector('.ruleta-out strong')?.textContent, name: e?.name, how: document.querySelector('.ruleta-out .egg-card span:last-child')?.textContent }`);
  ok('it tells how to find a COMMON secret not found yet, and the account keeps it (one spin used)', got.r?.n === 1 && got.rarity === 'comun' && !got.foundIt && got.shown === got.name && /Escribir|código/.test(got.how), JSON.stringify(got));
  await B.shot('07-ruleta-pista');
  await B.js(`document.querySelector('.ruleta-dlg [data-ruleta-close]').click();`); await W(600);
  const hint = await B.js(`const h = document.querySelector('#set-secrets .ruleta-hint'); return { text: h?.textContent.replace(/\\s+/g, ' ').trim(), again: !!h?.querySelector('[data-ruleta-spin]') }`);
  ok('«Tus secretos» keeps the hint written, with no second spin', new RegExp(got.name).test(hint.text) && !hint.again, JSON.stringify(hint));

  // Remembered by the account: a new browser profile would read it too; here, after a reload, from the account.
  await W(1500); // the profile is saved a moment later
  await B.js(`localStorage.removeItem('studium-prefs'); location.reload();`); await W(3500);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000);
  await B.js(`location.hash = '#/ajustes';`);
  await B.wait(`document.querySelector('#set-secrets .ruleta-hint')`, 15000); await W(500);
  const kept = await B.js(`const { prefs } = await import('/studium/assets/prefs.js'); return { r: prefs.get().ruleta, text: document.querySelector('#set-secrets .ruleta-hint').textContent }`);
  ok('…and after reloading with this browser\'s copy gone, the account still has the spin and its hint', kept.r?.n === 1 && kept.r?.egg === got.r?.egg && new RegExp(got.name).test(kept.text), JSON.stringify(kept.r));

  // Inicio: the hat, to put on Specter.
  await B.js(`location.hash = '#/';`);
  await B.wait(`document.querySelector('#dash')`, 15000);
  await B.js(`const { prefs } = await import('/studium/assets/prefs.js'); prefs.set({ tiles: ['shelf@0.0.6.4'] }); location.reload(); return 1;`).catch(() => {});
  await W(3500);
  await B.wait(`document.querySelector('#dash [data-costume="sombrerero"]')`, 15000); await W(1200);
  await B.js(`document.querySelector('#dash [data-costume="sombrerero"]').click();`); await W(800);
  const worn = await B.js(`return { skin: localStorage.getItem('studium-specter-skin'), pressed: document.querySelector('#dash [data-costume="sombrerero"]')?.getAttribute('aria-pressed') }`);
  ok('on Inicio the hat is there: pressed, Specter wears it', worn.skin === 'sombrerero' && worn.pressed === 'true', JSON.stringify(worn));
  await B.shot('08-inicio-sombrero');
} catch (e) {
  ok('ran to the end', false, e.message);
  await B.shot('99-error').catch(() => {});
} finally {
  const errs = B.logs.filter((l) => /EXCEPTION|ERROR/.test(l) && !/favicon|net::ERR|Failed to load resource/.test(l));
  ok('no exceptions on the page', !errs.length, errs.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
