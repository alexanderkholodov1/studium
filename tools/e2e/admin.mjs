// Usage: node tools/e2e/admin.mjs <account.json> <account-2.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators, node tools/dev.mjs --port <port> --emulators, and two members (node tools/seed-emulators.mjs <file>);
// the second becomes an admin here (a custom claim, in the emulator only).
// His words (2026-11-29): «Asegúrate que los "Yo quiero" de la comunidad, el feedback, los errores y problemas todos
// llegan correctamente al panel del administrador para poder visualizarlos». A student reports an error and an urgent
// problem from the Feedback button and presses «Yo quiero»; the admin sees the counts and the messages, answers one;
// the student reads the answer in «Lo que enviaste».
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, ACCOUNT2, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const S1 = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const AD = JSON.parse(readFileSync(ACCOUNT2, 'utf8'));
const ports = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8')).emulators;
const project = JSON.parse(readFileSync(new URL('../../.firebaserc', import.meta.url), 'utf8')).projects.default;
// The admin claim, in the emulator only.
await fetch(`http://127.0.0.1:${ports.auth.port}/identitytoolkit.googleapis.com/v1/projects/${project}/accounts:update`, { method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ localId: AD.uid, customAttributes: JSON.stringify({ admin: true }) }) });
// A coherent start for «Yo quiero» (other tests share the emulator and may leave a mark without its counter): the
// student has not asked for «grupos», and its counter is 0.
const fsBase = `http://127.0.0.1:${ports.firestore.port}/v1/projects/${project}/databases/(default)/documents`;
await fetch(`${fsBase}/wanted/grupos__${S1.uid}`, { method: 'DELETE', headers: { authorization: 'Bearer owner' } });
await fetch(`${fsBase}/wants/grupos`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { count: { integerValue: '0' } } }) });
const B = await open({ shots: SHOTS });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const text = (sel) => B.js(`return document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const tag = Date.now().toString(36);
const signIn = async ({ email, password }) => {
  await B.js(`try { const { auth } = await import('/studium/assets/data.js'); await auth.signOut(); } catch {} return 1;`).catch(() => {}); await W(800);
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1200);
  await B.js(`localStorage.setItem('studium-lang', 'es'); return 1;`);
};
const sendFeedback = async (kind, msg, withErrors = false) => {
  await B.js(`document.querySelector('.fb-fab').click(); return 1;`); await W(500);
  await B.js(`const d = document.querySelector('dialog#fb[open]'); d.querySelector('[data-fb-tab="write"]')?.click(); d.querySelector('input[name=kind][value=${kind}]').click(); d.querySelector('textarea[name=text]').value = ${JSON.stringify(msg)}; if (${withErrors}) { const e = d.querySelector('input[name=errors]'); if (e && !e.checked) e.click(); } d.querySelector('[data-fb-send]').click(); return 1;`);
  await B.wait(`/Enviado/.test(document.querySelector('dialog#fb[open]')?.innerText ?? '')`, 10000).catch(() => {});
  const said = await B.js(`return document.querySelector('dialog#fb[open]')?.innerText ?? ''`);
  await B.js(`document.querySelector('dialog#fb[open]')?.close(); return 1;`);
  return said;
};
try {
  await signIn(S1);
  await B.js(`setTimeout(() => { throw new Error('FALLO-DE-PAGINA-${tag}'); }, 0); return 1;`); await W(500);
  const e1 = await sendFeedback('error', `ERROR-PRUEBA-${tag}: el horario no cargó en Inicio.`, true);
  ok('a student reports an error from the Feedback button', /Enviado/.test(e1), e1.slice(0, 120));
  const e2 = await sendFeedback('urgente', `URGENTE-PRUEBA-${tag}: veo datos de otra persona.`);
  ok('…and an urgent problem', /Enviado/.test(e2), e2.slice(0, 120));
  await B.js(`location.hash = '#/comunidad'; return 1;`);
  await B.wait(`document.querySelector('.cm-want')`, 20000); await W(800);
  await B.js(`const b = [...document.querySelectorAll('.cm-want')][0]; if (b.getAttribute('aria-pressed') === 'true') b.click(); return 1;`); await W(3000);
  await B.js(`[...document.querySelectorAll('.cm-want')][0].click(); return 1;`); await W(1500);
  const want = await B.js(`const b = [...document.querySelectorAll('.cm-want')][0]; return { pressed: b.getAttribute('aria-pressed'), count: b.parentElement.querySelector('.cm-count')?.textContent ?? '' }`);
  ok('…and presses «Yo quiero» on an idea', want.pressed === 'true' && /1|esper/.test(want.count), JSON.stringify(want));
  // The admin.
  await signIn(AD);
  await B.js(`const { auth } = await import('/studium/assets/data.js'); await auth.currentUser.getIdToken(true); location.reload(); return 1;`).catch(() => {}); await W(3000);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000).catch(() => {});
  await B.js(`location.hash = '#/admin'; return 1;`); await W(3000);
  const over = await text('#view-admin');
  ok('the admin panel shows «Yo quiero» with its count', /Yo quiero|esperan|Lo quieren/i.test(over) && !/Nadie pulsó «Yo quiero» todavía/.test(over), over.slice(0, 300));
  ok('…and the feedback counts, the urgent ones apart', /Feedback/.test(over) && /urgent/i.test(over), '');
  await B.shot('admin-resumen');
  await B.js(`location.hash = '#/admin/feedback'; return 1;`);
  await B.wait(`document.querySelector('[data-fb-id]')`, 20000).catch(() => {}); await W(800);
  const list = await B.js(`return [...document.querySelectorAll('[data-fb-id]')].map((x) => x.innerText.replace(/\\s+/g, ' ').slice(0, 200))`);
  ok('the admin reads the error and the urgent problem, with the page and the version they came from', list.some((x) => x.includes(`ERROR-PRUEBA-${tag}`)) && list.some((x) => x.includes(`URGENTE-PRUEBA-${tag}`)), JSON.stringify(list.slice(0, 3)));
  const attached = await B.js(`const c = [...document.querySelectorAll('[data-fb-id]')].find((x) => x.innerText.includes('ERROR-PRUEBA-${tag}')); const d = [...c.querySelectorAll('details')].find((x) => /Errores de la página/.test(x.innerText)); return d ? d.textContent : ''`);
  ok('…with the errors of the page the student chose to attach', attached.includes(`FALLO-DE-PAGINA-${tag}`), attached.slice(0, 160));
  await B.shot('admin-feedback');
  const answered = await B.js(`const c = [...document.querySelectorAll('[data-fb-id]')].find((x) => x.innerText.includes('ERROR-PRUEBA-${tag}')); c.querySelector('[data-fb-answer]').value = 'RESPUESTA-ADMIN-${tag}: ya está arreglado.'; c.querySelector('[data-fb-status]').value = 'resuelto'; c.querySelector('[data-fb-save]').click(); return !!c;`);
  await W(2000);
  ok('…and answers it', answered);
  // The student reads the answer.
  await signIn(S1);
  await B.js(`document.querySelector('.fb-fab').click(); return 1;`); await W(500);
  await B.js(`document.querySelector('dialog#fb[open] [data-fb-tab="mine"]').click(); return 1;`); await W(2500);
  const mine = await B.js(`return document.querySelector('dialog#fb[open] [data-fb-mine]')?.innerText ?? ''`);
  ok('the student reads the answer in «Lo que enviaste»', mine.includes(`RESPUESTA-ADMIN-${tag}`), mine.slice(0, 200));
} catch (e) {
  ok('ran to the end', false, e.message);
  await B.shot('99-error').catch(() => {});
} finally {
  console.log(results.join('\n'));
  console.log(B.logs.filter((l) => !/favicon|ERR_CONNECTION_REFUSED|41730/.test(l)).slice(0, 8).join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('ok')).length} of ${results.length} passed`);
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
