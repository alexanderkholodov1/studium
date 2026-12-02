// Usage: node tools/e2e/juntos.mjs private/emulator-account.json private/emulator-account-2.json <folder for screenshots> [port, 5191]
// Needs: firebase emulators:start --only auth,firestore; node tools/dev.mjs --port <port> --emulators; two accounts from
// node tools/seed-emulators.mjs <file>.
// Your schedule with friends (docs/v0.6.0.md §6), as two people (two headless Chromes): A and B become friends; nothing
// is shared by default; A shares its classes with B and B its busy hours with A; «¿Cuándo podemos todos?» marks as not
// free the hours of either one's classes and offers hours when both are free; A proposes one, B says «Puedo», and B adds
// it to their dates; ending the friendship takes the shared schedules with it.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACC_A, ACC_B, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const A_ACC = JSON.parse(readFileSync(ACC_A, 'utf8'));
const B_ACC = JSON.parse(readFileSync(ACC_B, 'utf8'));
const APP = `http://localhost:${PORT}/studium/`;
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));

async function signIn(B, { email, password }) {
  await B.go(`${APP}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000);
  await B.js(`localStorage.setItem('studium-lang', 'es'); sessionStorage.setItem('studium-onboarded', '1'); const { prefs } = await import('/studium/assets/prefs.js'); const { shownVersion } = await import('/studium/assets/news.js'); prefs.set({ lang: 'es', newsSeen: shownVersion(), deadlines: [] }); return 1;`);
  await W(1200);
}
// A schedule of one class: d (0 = Monday), from s to e (minutes).
const setSchedule = (B, name, d, s, e) => B.js(`const { saveSchedule, auth } = await import('/studium/assets/data.js');
  await saveSchedule(auth.currentUser.uid, { mine: { id: 'mine', name: 'Mi horario', classes: [{ id: 'k1', name: ${JSON.stringify(name)}, code: 'X', room: 'H1', credits: 3, color: 'blue', slots: [{ d: ${d}, s: ${s}, e: ${e} }] }] }, options: [{ id: 'o1', name: 'Borrador 1', classes: [] }], active: 0, term: '202610' }); return 1;`);
const comunidad = async (B) => { await B.js(`location.hash = '#/inicio'; location.hash = '#/comunidad';`); await B.wait(`document.querySelector('#hj-panel .hj-panel')`, 20000); await W(600); };
const panel = (B) => B.js(`const p = document.querySelector('#hj-panel'); return { text: p.textContent.replace(/\\s+/g, ' '), grid: !!p.querySelector('.hj-grid'), best: p.querySelectorAll('[data-hj="pick-best"]').length, props: p.querySelectorAll('.hj-q').length }`);

const A = await open({ port: 9341, shots: SHOTS });
const B = await open({ port: 9342, shots: SHOTS });
try {
  await signIn(A, A_ACC);
  await signIn(B, B_ACC);
  // A has a class on Thursday 10:00–11:20; B on Friday 10:00–11:20.
  await setSchedule(A, 'Redes de Computadores', 3, 600, 680);
  await setSchedule(B, 'Cálculo Vectorial', 4, 600, 680);
  // Friends, as through the link.
  const code = await A.js(`const { myCode } = await import('/studium/assets/amigos.js'); return (await myCode()).code;`);
  await B.js(`const { accept } = await import('/studium/assets/amigos.js'); await accept(${JSON.stringify(code)}); return 1;`);

  await comunidad(A);
  const a0 = await panel(A);
  ok('in Comunidad, under the friends, «Tu horario con tus amigos»: nothing shared by default', /No ve tu horario/.test(await A.js(`return document.querySelector('[data-hj-share] option:checked').textContent`)) && /No te ha compartido su horario/.test(a0.text) && !a0.grid, a0.text.slice(0, 200));
  await A.shot('01-a-nada-compartido');
  await A.js(`const s = document.querySelector('[data-hj-share]'); s.value = 'detail'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await W(1500);

  await comunidad(B);
  const b0 = await panel(B);
  ok('B sees that A shared its classes, and the week of «¿Cuándo podemos todos?»', /Te compartió sus clases/.test(b0.text) && b0.grid && b0.best >= 1, JSON.stringify({ best: b0.best, grid: b0.grid }));
  const cellA = await B.js(`const c = document.querySelector('[data-hj-cell="3.7"]'); return { all: c.classList.contains('all'), tip: c.title }`);
  ok('…the hour of A\'s class is not free, and says which class (A shared the detail)', !cellA.all && /Redes de Computadores/.test(cellA.tip), JSON.stringify(cellA));
  const cellB = await B.js(`const c = document.querySelector('[data-hj-cell="4.7"]'); return { all: c.classList.contains('all'), tip: c.title }`);
  ok('…and the hour of B\'s own class is not free either', !cellB.all && /ocupados: Tú/.test(cellB.tip), JSON.stringify(cellB));
  await B.shot('02-b-cuando-podemos');
  await B.js(`const s = document.querySelector('[data-hj-share]'); s.value = 'busy'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await W(1500);

  // A proposes the first best hour.
  await comunidad(A);
  const a1 = await panel(A);
  ok('A now sees B\'s busy hours (without the class\'s name) and the best hours', /Te compartió sus horas ocupadas/.test(a1.text) && a1.best >= 1, '');
  const tipB = await A.js(`return document.querySelector('[data-hj-cell="4.7"]').title`);
  ok('…B\'s class shows as busy, with no name', /ocupados: /.test(tipB) && !/Cálculo/.test(tipB), tipB);
  await A.js(`document.querySelector('[data-hj="pick-best"]').click();`); await W(400);
  await A.js(`const f = document.querySelector('[data-hj-form]'); f.title.value = 'Repasar redes'; f.requestSubmit(); return 1;`);
  await W(1800);
  const a2 = await panel(A);
  ok('A proposes the hour: it is listed, with A counted as «Puedo»', a2.props === 1 && /Repasar redes/.test(a2.text) && /Pueden: Tú/.test(a2.text), a2.text.slice(-200));
  await A.shot('03-a-propone');

  await comunidad(B);
  ok('B finds the proposal in its Comunidad', (await panel(B)).props === 1);
  await B.js(`document.querySelector('[data-hj="si"]').click();`); await W(1500);
  const b2 = await panel(B);
  ok('B says «Puedo»: everyone can', /Todos pueden/.test(b2.text), b2.text.slice(-200));
  await B.js(`document.querySelector('[data-hj="add"]').click();`); await W(800);
  const dl = await B.js(`const { prefs } = await import('/studium/assets/prefs.js'); return prefs.get().deadlines.find((d) => d.text === 'Repasar redes') ?? null`);
  ok('…and adds it to its dates, as a meeting with its hour', dl && dl.kind === 'reunion' && /^\d{2}:\d{2}$/.test(dl.time ?? ''), JSON.stringify(dl));
  await B.shot('04-b-en-sus-fechas');

  // Ending the friendship: the shared schedules go with it.
  await A.js(`const { end } = await import('/studium/assets/amigos.js'); const { auth } = await import('/studium/assets/data.js'); const { listFriends } = await import('/studium/assets/amigos.js'); const f = await listFriends(); await end(f[0].uid); return 1;`);
  await W(800);
  const gone = await B.js(`const { listFriends } = await import('/studium/assets/amigos.js'); return { friends: (await listFriends()).length };`);
  ok('after A ends the friendship, B has no friends left', gone.friends === 0, JSON.stringify(gone));
} catch (e) {
  ok('ran to the end', false, e.message);
  await A.shot('99-a-error').catch(() => {});
  await B.shot('99-b-error').catch(() => {});
} finally {
  const errs = [...A.logs, ...B.logs].filter((l) => /EXCEPTION|ERROR/.test(l) && !/favicon|net::ERR|Failed to load resource/.test(l));
  ok('no exceptions on either page', !errs.length, errs.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  await A.close(); await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
