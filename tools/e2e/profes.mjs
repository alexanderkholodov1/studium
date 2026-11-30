// Usage: node tools/e2e/profes.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// Profes (his words, 2026-11-29: «Contar» was only fixed positive tags, «ESTÁ MAL»; the question bank belongs to the
// knowledge graph): a student tells how a professor is, critical included (recommendation, marks from 1 to 5, tags,
// an anonymous comment); the card shows how many said what, the averages and the comments, never who; no question bank.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const ports = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8')).emulators;
const project = JSON.parse(readFileSync(new URL('../../.firebaserc', import.meta.url), 'utf8')).projects.default;
const B = await open({ shots: SHOTS });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const text = (sel) => B.js(`return document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const tag = Date.now().toString(36);
const PROF = `Docente Prueba ${tag.replace(/[0-9]/g, 'x')}`;
const key = PROF.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Another student's opinion, written straight to the emulator (bypassing the rules), so the professor has two.
const other = { prof: key, professor: PROF, course: 'Redes', tags: ['explica-claro'], rec: 'si', notas: { claridad: 5, examenes: 4 }, comment: 'Explica muy bien, con ejemplos del laboratorio.' };
const F = (v) => (typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map(F) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, F(x)])) } });
await fetch(`http://127.0.0.1:${ports.firestore.port}/v1/projects/${project}/databases/(default)/documents/tips/${key}__otro${tag}`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { ...Object.fromEntries(Object.entries(other).map(([k, v]) => [k, F(v)])), updated: { timestampValue: new Date().toISOString() } } }) });

try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1200);
  await B.js(`localStorage.setItem('studium-lang', 'es'); location.hash = '#/profes'; return 1;`);
  await B.wait(`document.querySelector('#tip-new')?.offsetParent`, 20000); await W(1500);
  await B.js(`document.querySelector('#tip-new').click(); return 1;`); await W(400);
  const form = await B.js(`const d = document.querySelector('#tip-dialog'); return { open: d.open, recs: [...d.querySelectorAll('input[name=rec]')].map((i) => i.value), marks: d.querySelectorAll('.tip-mark').length, comment: !!d.querySelector('textarea[name=comment]'), critical: !!d.querySelector('input[value="explica-poco"]') }`);
  ok('«Contar cómo es un profe» asks: recommend or not, five marks from 1 to 5, tags (critical too) and your words', form.open && form.recs.join() === 'si,depende,no' && form.marks === 5 && form.comment && form.critical, JSON.stringify(form));
  await B.js(`const f = document.querySelector('#tip-form'); f.professor.value = ${JSON.stringify(PROF)}; f.professor.dispatchEvent(new Event('change')); return 1;`); await W(200);
  await B.js(`const f = document.querySelector('#tip-form'); f.course.value = 'Redes'; f.querySelector('input[name=rec][value=no]').click(); f.querySelector('input[name="m-claridad"][value="2"]').click(); f.querySelector('input[name="m-examenes"][value="1"]').click(); f.querySelector('input[value="examen-distinto"]').click(); f.comment.value = 'Escribe a profe@x.com'; return 1;`);
  await B.js(`document.querySelector('#tip-save').click(); return 1;`); await W(500);
  ok('a comment with contact data is stopped, with the reason', /enlaces, correos o números/.test(await text('#tip-msg')) && await B.js(`return document.querySelector('#tip-dialog').open`), await text('#tip-msg'));
  await B.js(`document.querySelector('#tip-form').comment.value = 'No lo recomiendo: los exámenes no se parecen a lo visto en clase.'; document.querySelector('#tip-save').click(); return 1;`);
  await B.wait(`!document.querySelector('#tip-dialog').open`, 10000).catch(() => {}); await W(800);
  const card = await B.js(`const c = [...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF)}); return c ? { head: c.querySelector('header .muted').innerText, rec: c.querySelector('.prof-rec p')?.innerText ?? '', marks: [...c.querySelectorAll('.prof-marks > div')].map((d) => d.innerText.replace(/\\s+/g, ' ')), tags: c.innerText.includes('Los exámenes no se parecen a lo visto'), comments: [...c.querySelectorAll('.prof-comments blockquote')].map((b) => b.innerText), bank: /Banco de preguntas/.test(c.innerText), signed: c.innerText.includes(${JSON.stringify(email)}) } : null`);
  ok('the card shows how many recommend or not, the critical included', /1 lo recomiendo/.test(card?.rec ?? '') && /1 no lo recomiendo/.test(card?.rec ?? '') && /2 estudiantes contaron/.test(card?.head ?? ''), JSON.stringify(card));
  ok('…the average of each mark, and how many gave it', card?.marks.some((m) => /Claridad al explicar 3\.5 de 5 · 2/.test(m)) && card?.marks.some((m) => /exámenes.* 2\.5 de 5 · 2/.test(m)), JSON.stringify(card?.marks));
  ok('…the critical tag and both comments, without names', card?.tags && card?.comments.some((c) => /no se parecen/.test(c)) && card?.comments.some((c) => /Explica muy bien/.test(c)) && !card?.signed, JSON.stringify(card?.comments));
  ok('no question bank in Profes (it belongs to the knowledge graph)', !card?.bank && !(await B.js(`return !!document.getElementById('bank-dialog')`)));
  await B.js(`[...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF)})?.scrollIntoView({ block: 'center' }); return 1;`); await W(500);
  await B.shot('profe-tarjeta');
  // Saved in the account: read again from the database.
  await B.js(`location.reload(); return 1;`); await W(2500);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000);
  await B.js(`location.hash = '#/profes'; return 1;`); await W(2500);
  const again = await B.js(`const c = [...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF)}); return c?.querySelector('[data-tip-for]')?.textContent ?? ''`);
  ok('it is kept: after reloading, the card offers «Cambiar lo que conté»', /Cambiar lo que conté|Change what I shared/.test(again), again);
  await B.js(`[...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF)})?.querySelector('[data-tip-for]').click(); return 1;`); await W(500);
  const mine = await B.js(`const f = document.querySelector('#tip-form'); return { rec: f.querySelector('input[name=rec]:checked')?.value, c: f.querySelector('input[name="m-claridad"]:checked')?.value, comment: f.comment.value }`);
  ok('…and opening it shows what you said, to change it', mine.rec === 'no' && mine.c === '2' && /no se parecen/.test(mine.comment), JSON.stringify(mine));
  await B.shot('profe-formulario');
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
