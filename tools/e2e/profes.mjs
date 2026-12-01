// Usage: node tools/e2e/profes.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// «Clases» (all he asked for this section, 2026-11-16 to 2026-11-29): Clases and Profes inside; telling about a class
// with its professor, the class alone or the professor alone; simple (recommend + your words) and deeper if wanted (marks
// like the university's evaluation, wider; tags, critical too); anonymous unless signed with your own public name;
// post-its colored by recommendation; a counted summary; how much a class depends on the professor (variability, from
// what students say and from their marks); no question bank (it belongs to the knowledge graph).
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
const tag = Date.now().toString(36).replace(/[0-9]/g, (d) => 'abcdefghij'[d]);
const keyOf = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const PROF = `Docente Prueba ${tag}`;
const PROF2 = `Otra Docente ${tag}`;
const COURSE = `Cosmos ${tag}`;
const ck = keyOf(COURSE);

// Other students' opinions, written straight to the emulator (bypassing the rules): the class with two professors, very
// different between them (so its marks show a high variability), and the first professor on his own.
const F = (v) => (typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map(F) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, F(x)])) } });
const put = (path, data) => fetch(`http://127.0.0.1:${ports.firestore.port}/v1/projects/${project}/databases/(default)/documents/${path}`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: { ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, F(v)])), updated: { timestampValue: new Date().toISOString() } } }) });
const P1 = keyOf(PROF); const P2 = keyOf(PROF2);
await put(`tips/${P1}__otro1${tag}`, { prof: P1, professor: PROF, course: COURSE, tags: ['explica-claro'], rec: 'si', notas: { claridad: 5 }, comment: 'Explica muy bien, con ejemplos.' });
await put(`clases/${ck}__${P1}__otro2${tag}`, { ck, course: COURSE, prof: P1, professor: PROF, rec: 'si', notas: { interes: 5, disfrute: 5, depende: 5 }, tags: ['salidas', 'cambia-profe'], comment: 'Con este profe hay salidas al observatorio.', term: '202610' });
await put(`clases/${ck}__${P1}__otro3${tag}`, { ck, course: COURSE, prof: P1, professor: PROF, rec: 'si', notas: { interes: 5, disfrute: 4, depende: 4 }, term: '202610' });
await put(`clases/${ck}__${P2}__otro4${tag}`, { ck, course: COURSE, prof: P2, professor: PROF2, rec: 'no', notas: { interes: 1, disfrute: 1, depende: 5 }, comment: 'Solo lecturas, nada de lo que cuentan otros.', term: '202520' });
await put(`clases/${ck}__${P2}__otro5${tag}`, { ck, course: COURSE, prof: P2, professor: PROF2, rec: 'no', notas: { interes: 2, disfrute: 1 }, term: '202520' });

const card = (kind, name) => B.js(`const c = [...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(name)}); if (!c) return null; return { text: c.innerText, sum: c.querySelector('.prof-sum')?.innerText ?? '', rec: c.querySelector('.prof-rec p')?.innerText ?? '', vari: c.querySelector('.vari')?.innerText ?? '', postits: [...c.querySelectorAll('.postit')].map((p) => ({ cls: p.className, t: p.innerText })), byProf: [...c.querySelectorAll('.by-prof li')].map((l) => l.innerText.replace(/\\s+/g, ' ')), marks: [...c.querySelectorAll('.prof-marks > div')].map((d) => d.innerText.replace(/\\s+/g, ' ')) }`);
try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1200);
  await B.js(`localStorage.setItem('studium-lang', 'es'); return 1;`);
  const nav = await B.js(`return [...document.querySelectorAll('[data-tab="profes"]')].map((a) => a.textContent.trim() + ' ' + a.getAttribute('href'))`);
  ok('the section is «Clases», at #/clases', nav.length && nav.every((x) => /Clases|Classes/.test(x) && /#\/clases/.test(x)), JSON.stringify(nav));
  await B.js(`location.hash = '#/clases'; return 1;`);
  await B.wait(`document.querySelector('[data-clases-tab]')`, 20000); await W(1800);
  const c1 = await card('clase', COURSE);
  ok('Clases: a class card with its summary, counted without AI', /Opiniones divididas: 2 la recomiendan, 2 no la recomiendan/.test(c1?.sum ?? '') && /Destacan/.test(c1?.sum ?? ''), JSON.stringify(c1?.sum));
  ok('…how much it depends on the professor: high, from what students say and from their marks', /Variabilidad/.test(c1?.vari ?? '') && /Alta/.test(c1?.vari ?? '') && /Lo que dicen: 4\.7 de 5/.test(c1?.vari ?? '') && /se explica por el profe \(2 profes, 4 opiniones\)/.test(c1?.vari ?? ''), c1?.vari);
  ok('…each professor of the class, with how it went with each', c1?.byProf.length === 2 && c1.byProf.some((x) => x.includes(PROF) && /2 opiniones/.test(x)) && c1.byProf.some((x) => x.includes(PROF2)), JSON.stringify(c1?.byProf));
  ok('…post-its colored by recommendation, anonymous', c1?.postits.some((p) => /p-si/.test(p.cls) && /observatorio/.test(p.t) && /Anónimo/.test(p.t)) && c1?.postits.some((p) => /p-no/.test(p.cls) && /Solo lecturas/.test(p.t)), JSON.stringify(c1?.postits));
  ok('…and «Resumir con tu IA» is under construction', /Resumir con tu IA/.test(c1?.text ?? ''));
  await B.js(`[...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(COURSE)})?.scrollIntoView({ block: 'start' }); return 1;`); await W(400);
  await B.shot('clases-clase');
  // Telling: simple by default (recommend + your words), the rest folded.
  await B.js(`document.querySelector('#tip-new').click(); return 1;`); await W(400);
  const form = await B.js(`const d = document.querySelector('#tip-dialog'); return { open: d.open, modes: [...d.querySelectorAll('input[name=mode]')].map((i) => i.value), recs: d.querySelectorAll('input[name=rec]').length, folded: !d.querySelector('.tip-more').open, marks: d.querySelectorAll('.tip-mark').length, critical: !!d.querySelector('input[value="explica-poco"]'), classTag: !!d.querySelector('input[value="salidas"]'), sign: d.querySelector('.tip-sign')?.innerText ?? '' }`);
  ok('«Contar»: a class with its professor, the class alone or the professor alone; recommend + your words, the rest folded', form.open && form.modes.join() === 'ambos,clase,profe' && form.recs === 3 && form.folded && form.critical && form.classTag, JSON.stringify(form));
  ok('…marks like the university\'s evaluation, wider: grading, syllabus, help, flexibility, and how much it depends on the professor', form.marks >= 12, String(form.marks));
  ok('…anonymous unless you sign with your public name', /Firmar con mi nombre público/.test(form.sign) && /anónimo/.test(form.sign), form.sign);
  await B.js(`const f = document.querySelector('#tip-form'); f.course.value = ${JSON.stringify(COURSE)}; f.professor.value = ${JSON.stringify(PROF2)}; f.course.dispatchEvent(new Event('change')); return 1;`); await W(200);
  await B.js(`const f = document.querySelector('#tip-form'); f.querySelector('input[name=rec][value=depende]').click(); f.comment.value = 'Con ella fue otra clase: muchas lecturas, sin salidas.'; f.querySelector('.tip-more').open = true; f.querySelector('input[name="m-depende"][value="5"]').click(); f.querySelector('input[name="m-justicia"][value="2"]').click(); f.querySelector('input[value="lecturas"]').click(); f.querySelector('input[value="califica-duro"]').click(); return 1;`);
  await B.js(`document.querySelector('#tip-save').click(); return 1;`);
  await B.wait(`!document.querySelector('#tip-dialog').open`, 10000).catch(() => {}); await W(800);
  const c2 = await card('clase', COURSE);
  ok('your opinion of the class with its professor joins the class card', c2?.postits.some((p) => /otra clase: muchas lecturas/.test(p.t) && /p-depende/.test(p.cls) && p.t.includes(PROF2)) && c2.byProf.some((x) => x.includes(PROF2) && /3 opiniones/.test(x)), JSON.stringify(c2?.byProf));
  // Profes: the same opinion counts for the professor (marks and tags of the professor), plus opinions of them alone.
  await B.js(`document.querySelector('[data-clases-tab="profes"]').click(); return 1;`); await W(800);
  const p2 = await card('prof', PROF2);
  ok('Profes: the professor\'s card gathers what was told of them in a class too', /Califica con mucha dureza/.test(p2?.text ?? '') && p2?.marks.some((m) => /Qué tan bien califica/.test(m)) && p2?.postits.some((p) => /otra clase: muchas lecturas/.test(p.t) && p.t.includes(COURSE)), JSON.stringify({ marks: p2?.marks, n: p2?.postits.length }));
  const p1 = await card('prof', PROF);
  ok('…and the opinion of a professor alone', p1?.postits.some((p) => /Explica muy bien/.test(p.t)) && /3 lo recomiendo/.test(p1?.rec ?? ''), JSON.stringify(p1?.rec));
  ok('no question bank here (it belongs to the knowledge graph)', !/Banco de preguntas/.test(await text('#profs')) && !(await B.js(`return !!document.getElementById('bank-dialog')`)));
  await B.js(`[...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF2)})?.scrollIntoView({ block: 'start' }); return 1;`); await W(400);
  await B.shot('clases-profe');
  // A comment with contact data is stopped; telling about a professor alone goes to Profes.
  await B.js(`document.querySelector('#tip-new').click(); return 1;`); await W(300);
  await B.js(`const f = document.querySelector('#tip-form'); f.querySelector('input[name=mode][value=profe]').click(); return 1;`); await W(200);
  await B.js(`const f = document.querySelector('#tip-form'); f.professor.value = ${JSON.stringify(PROF)}; f.professor.dispatchEvent(new Event('change')); return 1;`); await W(200);
  await B.js(`const f = document.querySelector('#tip-form'); f.querySelector('input[name=rec][value=no]').click(); f.comment.value = 'escríbele a profe@x.com'; document.querySelector('#tip-save').click(); return 1;`); await W(400);
  ok('a comment with contact data is stopped, with the reason', /enlaces, correos o números/.test(await text('#tip-msg')), await text('#tip-msg'));
  await B.js(`const f = document.querySelector('#tip-form'); f.comment.value = 'Prohíbe salir de clase, y eso no entra en ninguna categoría.'; document.querySelector('#tip-save').click(); return 1;`);
  await B.wait(`!document.querySelector('#tip-dialog').open`, 10000).catch(() => {}); await W(800);
  const p1b = await card('prof', PROF);
  ok('…telling about the professor alone, in your words, shows in Profes', p1b?.postits.some((p) => /Prohíbe salir de clase/.test(p.t) && /p-no/.test(p.cls)), JSON.stringify(p1b?.postits.map((p) => p.t.slice(0, 30))));
  // Kept in the account: after reloading, it is yours to change.
  await B.js(`location.reload(); return 1;`); await W(2500);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000);
  await B.js(`location.hash = '#/clases/profes'; return 1;`); await W(2500);
  const again = await B.js(`const c = [...document.querySelectorAll('.prof')].find((x) => x.querySelector('h3')?.textContent === ${JSON.stringify(PROF)}); return c?.querySelector('[data-tip-for]')?.textContent ?? ''`);
  ok('it is kept: after reloading, #/clases/profes opens Profes and the card offers to change what you told', /Cambiar lo que conté|Change what I shared/.test(again), again);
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
