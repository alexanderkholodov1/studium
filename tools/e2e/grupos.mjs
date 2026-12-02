// Usage: node tools/e2e/grupos.mjs private/emulator-account.json private/emulator-account-2.json <folder for screenshots> [port, 5191]
// Needs: firebase emulators:start --only auth,firestore; node tools/dev.mjs --port <port> --emulators; two accounts from
// node tools/seed-emulators.mjs <file>.
// Comunidad's new parts as two people (two headless Chromes): A creates a study group (plan §5) and B joins it through
// its link; each sees the other in the room LIVE (the full SDK listens only in an open group); the timer A starts runs
// on B's page; B's reaction floats on A's page; A puts YouTube music for the group and B is offered «Escuchar con el
// grupo» (plan §7); «¿A quién le toca?» picks among who is there; B leaves, A closes the group. Also «Decídelo» (§11:
// the fortune teller, the coin, the die) and the campus in Ajustes (§14), and the links the music accepts.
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
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; (pw.form ?? document.querySelector('form')).requestSubmit(); return 1;`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000);
  await B.js(`localStorage.setItem('studium-lang', 'es'); sessionStorage.setItem('studium-onboarded', '1'); const { prefs } = await import('/studium/assets/prefs.js'); const { shownVersion } = await import('/studium/assets/news.js'); prefs.set({ lang: 'es', newsSeen: shownVersion(), focus: { study: 25, rest: 5 } }); return 1;`);
  await W(1200);
}
const comunidad = async (B, hash = '#/comunidad') => { await B.js(`location.hash = '#/inicio'; await new Promise((r) => setTimeout(r, 200)); location.hash = ${JSON.stringify(hash)}; return 1;`); await B.wait(`document.querySelector('#gr-panel h2')`, 20000); await W(800); };
const room = (B) => B.js(`const p = document.querySelector('#gr-panel'); return { text: p.innerText.replace(/\\s+/g, ' '), here: [...p.querySelectorAll('.gr-people li.here b')].map((b) => b.textContent), clock: p.querySelector('[data-gr-clock]')?.textContent ?? '', run: !!p.querySelector('.gr-timer.run'), bubble: p.querySelector('.gr-bubble')?.textContent ?? '' }`);

const A = await open({ port: 9343, shots: SHOTS });
const B = await open({ port: 9344, shots: SHOTS });
try {
  await signIn(A, A_ACC);
  await signIn(B, B_ACC);

  // The links the music accepts (musica.js parseLink).
  const parsed = await A.js(`const { parseLink } = await import('/studium/assets/musica.js'); return ['https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/playlist?list=PL1234567890', 'https://open.spotify.com/intl-es/playlist/37i9dQZF1DX8NTLI2TtZa6?si=x', 'https://soundcloud.com/a/b'].map((u) => JSON.stringify(parseLink(u)))`);
  ok('the music takes YouTube, YouTube Music and Spotify links, and nothing else', /v:dQw4w9WgXcQ\|l:RDAMVMdQw4w9WgXcQ/.test(parsed[0]) && /"v:dQw4w9WgXcQ"/.test(parsed[1]) && /"l:PL1234567890"/.test(parsed[2]) && /playlist\/37i9dQZF1DX8NTLI2TtZa6/.test(parsed[3]) && parsed[4] === 'null', parsed.join(' | '));

  // A creates a group.
  await comunidad(A);
  ok('Comunidad opens with the reminder on top, then friends, study groups and the music', await A.js(`const t = document.querySelector('#cm-top'); return !!t.querySelector('.cm-note') && !!t.querySelector('#am-panel') && !!t.querySelector('#gr-panel') && !!document.querySelector('#mu-dock h2')`));
  await A.js(`const f = document.querySelector('[data-gr-form="create"]'); f.name.value = 'Cálculo II, para el parcial'; f.requestSubmit(); return 1;`);
  await A.wait(`document.querySelector('.gr-room')`, 20000); await W(2500);
  const a0 = await room(A);
  ok('A creates a group and enters its room, alone there', /Cálculo II, para el parcial/.test(a0.text) && a0.here.length === 1, JSON.stringify(a0.here));
  await A.js(`document.querySelector('#gr-panel').scrollIntoView({ block: 'start' }); scrollBy(0, -90); return 1;`); await A.shot('01-a-sala');
  const link = await A.js(`return document.querySelector('.gr-link input').value`);
  ok('…with a link to invite', /#\/grupos\/[A-Za-z0-9_-]{24,}$/.test(link), link);

  // B opens the link.
  await comunidad(B, `#/grupos/${link.split('/').pop()}`);
  await B.wait(`document.querySelector('.gr-offer [data-gr="join"]')`, 15000);
  ok('B, through the link, is invited by the group\'s name', /Te invitaron al grupo de estudio Cálculo II/.test(await B.js(`return document.querySelector('.gr-offer').innerText`)));
  await B.js(`document.querySelector('.gr-offer [data-gr="join"]').click(); return 1;`);
  await B.wait(`document.querySelector('.gr-room')`, 20000); await W(3000);
  const b0 = await room(B); const a1 = await room(A);
  ok('B joins and sees both in the room', b0.here.length === 2, JSON.stringify(b0.here));
  ok('…and A sees B arrive without reloading (live)', a1.here.length === 2, JSON.stringify(a1.here));

  // The shared timer.
  await A.js(`document.querySelector('[data-gr="start"]').click(); return 1;`);
  await W(3500);
  const b1 = await room(B);
  ok('A starts the timer and it runs on B\'s page', b1.run && /^2[45]:\d\d$/.test(b1.clock) && b1.clock !== '25:00', b1.clock);
  ok('…and both show as studying', await B.js(`return document.querySelectorAll('.gr-people li.studying').length`) === 2);
  await B.js(`document.querySelector('#gr-panel').scrollIntoView({ block: 'start' }); scrollBy(0, -90); return 1;`); await B.shot('02-b-temporizador');
  await B.js(`document.querySelector('[data-gr="pause"]').click(); return 1;`);
  await W(2500);
  ok('B pauses it for everyone', !(await room(A)).run);

  // A reaction.
  await B.js(`document.querySelector('[data-gr-react="aplauso"]').click(); return 1;`);
  await W(1800);
  ok('B\'s reaction floats over B on A\'s page', (await room(A)).bubble === '👏');
  await A.js(`document.querySelector('#gr-panel').scrollIntoView({ block: 'start' }); scrollBy(0, -90); return 1;`); await A.shot('03-a-reaccion');
  ok('there is no free text in the room (no chat)', await A.js(`return [...document.querySelectorAll('#gr-panel .gr-room textarea, #gr-panel .gr-room input[type=text]')].length === 0`));

  // The group's music.
  await A.js(`const f = document.querySelector('[data-mu-form]'); f.link.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'; f.requestSubmit(); return 1;`);
  await W(3500);
  const bm = await B.js(`const d = document.querySelector('#mu-dock'); return { text: d.innerText.replace(/\\s+/g, ' '), listen: !!d.querySelector('[data-mu-listen]') }`);
  ok('A puts YouTube music for the group; B is offered «Escuchar con el grupo»', bm.listen && /la pone/.test(bm.text), bm.text.slice(0, 160));
  ok('…and A is told they lead it', /Tú pones la música del grupo/.test(await A.js(`return document.querySelector('#mu-dock').innerText`)));
  await B.js(`document.querySelector('#mu-dock').scrollIntoView({ block: 'start' }); scrollBy(0, -90); return 1;`); await B.shot('04-b-musica');

  // «¿A quién le toca?» among who is there.
  await A.js(`document.querySelector('[data-gr="turn"]').click(); return 1;`);
  await W(800);
  await A.js(`document.querySelector('[data-dc-turn]').click(); return 1;`);
  await A.wait(`/Le toca a/.test(document.querySelector('#dc-panel .dc-answer')?.textContent ?? '')`, 15000);
  ok('«¿A quién le toca?» picks one of the two who are there', /Le toca a/.test(await A.js(`return document.querySelector('#dc-panel .dc-answer').textContent`)));

  // Leaving and closing.
  await B.js(`document.querySelector('.gr-admin').open = true; document.querySelector('[data-gr="leave-ask"]').click(); return 1;`); await W(300);
  await B.js(`document.querySelector('[data-gr="leave"]').click(); return 1;`);
  await B.wait(`!document.querySelector('.gr-room') && /Aún no estás en ningún grupo/.test(document.querySelector('#gr-panel').innerText)`, 15000);
  ok('B leaves the group', true);
  await W(2500);
  ok('…and A\'s room shows them gone', (await room(A)).here.length === 1);
  await A.js(`document.querySelector('.gr-admin').open = true; document.querySelector('[data-gr="close-ask"]').click(); return 1;`); await W(300);
  await A.js(`document.querySelector('[data-gr="close-group"]').click(); return 1;`);
  await A.wait(`!document.querySelector('.gr-room')`, 15000); await W(1200);
  ok('A closes the group, and it is gone from their list', !/Cálculo II, para el parcial/.test(await A.js(`return document.querySelector('#gr-panel').innerText`)));

  // «Decídelo».
  await A.js(`document.querySelector('[data-dc-tab="moneda"]').click(); return 1;`); await W(200);
  await A.js(`document.querySelector('[data-dc-coin]').click(); return 1;`);
  await A.wait(`/Salió (cara|sello)/.test(document.querySelector('#dc-panel .dc-answer')?.textContent ?? '')`, 8000);
  ok('Decídelo: the coin lands on cara or sello', true);
  await A.js(`document.querySelector('[data-dc-tab="dado"]').click(); return 1;`); await W(200);
  await A.js(`document.querySelector('[data-dc-die]').click(); return 1;`);
  await A.wait(`/Salió [1-6]/.test(document.querySelector('#dc-panel .dc-answer')?.textContent ?? '')`, 8000);
  ok('…the die lands on one of its faces', true);
  await A.js(`document.querySelector('[data-dc-tab="comecocos"]').click(); return 1;`); await W(200);
  for (const o of ['Cálculo', 'Física', 'Redes']) { await A.js(`const f = document.querySelector('[data-dc-add="options"]'); f.v.value = ${JSON.stringify(o)}; f.requestSubmit(); return 1;`); await W(150); }
  await A.js(`document.querySelector('[data-dc-teller="5"]').click(); return 1;`);
  await A.wait(`/El comecocos dice/.test(document.querySelector('#dc-panel .dc-answer')?.textContent ?? '')`, 8000);
  const said = await A.js(`return document.querySelector('#dc-panel .dc-answer b').textContent`);
  ok('…and the fortune teller picks one of the options written', ['Cálculo', 'Física', 'Redes'].includes(said), said);
  await A.shot('05-decidelo');
  const fair = await A.js(`const { fair } = await import('/studium/assets/decidir.js'); const n = [0, 0, 0]; for (let i = 0; i < 3000; i += 1) n[fair(3)] += 1; return n;`);
  ok('…every option with the same chance (3000 draws of three)', fair.every((x) => x > 880 && x < 1120), JSON.stringify(fair));

  // The campus (plan §14).
  await A.js(`location.hash = '#/ajustes'; return 1;`); await A.wait(`document.querySelector('[data-pref="campus"]')`, 15000);
  const campus = await A.js(`const s = document.querySelector('[data-pref="campus"]'); return { v: s.value, options: [...s.options].map((o) => o.textContent) }`);
  ok('Ajustes: the campus, Cumbayá by default, among the university\'s', campus.v === 'cumbaya' && campus.options.join() === 'Cumbayá,Galápagos,Valencia', JSON.stringify(campus));
  const plan = await A.js(`const { generate, campusOf } = await import('/studium/assets/planner.js'); const sec = (nrc, campus) => ({ code: 'MAT 1001', nrc, name: 'Cálculo', kind: 'Teoría', group: '', section: '1', slots: [{ d: 0, s: 600, e: 680 }], credits: 3, campus }); const mine = 'cumbaya'; const away = (s) => { const c = campusOf(s.campus); return !!c && c !== mine; }; const r = generate([{ code: 'MAT 1001', name: 'Cálculo', weight: 3, sections: [sec('111', 'GALÁPAGOS'), sec('222', 'CUMBAYÁ')], why: [] }], { closed: away }); return r[0]?.picks?.[0]?.bundle?.map((s) => s.nrc) ?? []`);
  ok('«Ármalo por mí» leaves out a section given in another campus', plan.join() === '222', JSON.stringify(plan));
} catch (e) {
  ok('ran to the end', false, e.message);
  await A.shot('99-a-error').catch(() => {}); await B.shot('99-b-error').catch(() => {});
} finally {
  console.log(results.join('\n'));
  const failed = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  await A.close?.(); await B.close?.();
  process.exit(failed ? 1 : 0);
}
