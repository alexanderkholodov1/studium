// Usage: node tools/e2e/estudio.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// End to end, as a person, at his screen (1463×746): Guías → «Hacer una guía» → every question of a study guide with
// a file of notes → «Crear la guía y escribirla después» (no AI in the emulators) → the guide not written yet, opened
// by the study engine (its reader is tested by libro.mjs); «Tus guías» lists it; a draft left with «Guardar y salir»
// waits there and comes back with «Seguir».
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191', READER = ''] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B = await open({ shots: SHOTS });
await B.send('Network.enable');
await B.send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36', acceptLanguage: 'es-EC,es' });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const head = () => B.js(`return document.querySelector('#eg-body .tj-wizard h1')?.textContent ?? ''`);
const click = (text) => B.js(`const b = [...document.querySelectorAll('#eg-body .tj-wizard button')].find((x) => x.offsetParent && x.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b;`);
const type = (sel, v) => B.js(`const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await W(2500);
  // No AI connected at the start, whatever an earlier run left on this account (keys follow the account; this test
  // connects a fake Gemini key further down).
  await B.js(`const ai = await import('/studium/assets/ai.js'); for (const w of ai.connected()) ai.forget(w.startsWith('bridge:') ? 'bridge' : w); return 1;`);
  await W(800);
  await B.js(`localStorage.setItem('studium-lang', 'es');`);

  // Estudiar: the same page as Trabajos — a title, «Empezar una guía nueva», no tabs, no «en construcción» tape
  await B.js(`location.hash = '#/estudiar';`);
  await B.wait(`document.querySelector('#view-estudio:not([hidden]) [data-tj="study-new"]')`);
  const page = await B.js(`const v = document.querySelector('#view-estudio'); return { h1: v.querySelector('.page-head h1')?.textContent, tape: !!document.querySelector('#view-estudio .wip-tape, #view-catalog .wip-tape'), tabs: !!document.querySelector('.subtabs'), desk: !!v.querySelector('a[href="#/estudiar/escritorio"]'), trabajosLike: !!v.querySelector('.page-head .button.primary') && !!v.querySelector('.tj-lede') }`);
  ok('Estudiar opens as Trabajos: title, «Empezar una guía nueva», no tabs, no tape', page.h1 === 'Estudiar' && page.trabajosLike && !page.tape && !page.tabs && page.desk, JSON.stringify(page));
  await B.shot('01-estudiar');
  await B.js(`location.hash = '#/trabajos';`); await W(1500); await B.shot('01b-trabajos');
  await B.js(`location.hash = '#/estudiar';`); await W(1500);
  await B.js(`document.querySelector('#eg-body [data-tj="study-new"]').click();`);
  await B.wait(`document.querySelector('#eg-body .tj-wizard h1')`);
  ok('1 · asks what to study', /Qué vas a estudiar/.test(await head()), await head());
  await B.shot('02-materia');
  await click('Siguiente');
  await W(300);
  ok('the course is needed', /para seguir/.test(await B.js(`return document.querySelector('#eg-body .tj-warn')?.textContent ?? ''`)));
  // The course as the university has it (his words, 2026-12-01): «Cálculo II Ejercicios» is the course and its class.
  ok('…with which of its classes, the professor, the semester and the NRC', await B.js(`return ['kind', 'prof', 'term', 'nrc'].every((n) => document.querySelector('#eg-body [name="' + n + '"]'))`));
  await type('#eg-body input[name="course"]', 'Cálculo II Ejercicios');
  await click('Siguiente'); await W(300);
  ok('2 · for which evaluation', /Para qué evaluación/.test(await head()), await head());
  await type('#eg-body input[name="v"]', 'Examen 2');
  await click('Siguiente'); await W(300);
  ok('3 · when', /Cuándo es/.test(await head()), await head());
  await B.js(`const d = document.querySelector('#eg-body input[name="date"]'); d.value = '2026-12-04'; d.dispatchEvent(new Event('input', { bubbles: true }));`);
  await click('Siguiente'); await W(300);
  ok('4 · the material', /Trae tu material/.test(await head()), await head());
  const skipWord = await B.js(`return [...document.querySelectorAll('#eg-body [data-tj="skip"]')].map((b) => b.textContent.trim()).join('|')`);
  ok('with nothing brought, «No tengo material»', /No tengo material/.test(skipWord), skipWord);
  const notes = path.resolve(SHOTS, 'apuntes-calculo.txt');
  writeFileSync(notes, 'Semana 9: derivadas parciales. Semana 10: gradiente y derivada direccional. Semana 11: multiplicadores de Lagrange.\nEjercicio del examen 1: hallar el máximo de f(x,y)=xy sujeto a x+y=10.\n');
  await B.setFiles('#eg-body input[name="files"]', [notes]);
  await B.wait(`document.querySelector('#eg-body .tj-files li')`);
  await B.shot('03-material');
  await click('Siguiente'); await W(300);
  ok('5 · what enters', /Qué entra/.test(await head()), await head());
  await type('#eg-body textarea[name="scope"]', 'Desde derivadas parciales hasta Lagrange.');
  await B.shot('04-que-entra');
  await click('Siguiente'); await W(300);
  // One question per screen (his rule): the kind of questions has its own step.
  ok('5b · how the questions are, a screen of its own', /Cómo son las preguntas/.test(await head()), await head());
  await B.js(`document.querySelector('#eg-body input[name="p-style"][value="problems"]').click();`);
  await W(300);
  await click('Siguiente'); await W(300);
  ok('6 · how to study', /Cómo quieres estudiar/.test(await head()), await head());
  await B.js(`document.querySelector('#eg-body input[name="goal"][value="practice"]').click();`);
  await W(300);
  await B.shot('05-como-estudias');
  await click('Siguiente'); await W(300);
  ok('7 · the AI', /Tu IA para esta guía/.test(await head()), await head());
  await B.shot('06-tu-ia');
  await click('Siguiente'); await W(300);
  ok('8 · how the guide should be', /Cómo quieres la guía/.test(await head()), await head());
  await B.shot('07-como-la-quieres');
  await click('Siguiente'); await W(300);
  ok('9 · all set', /Todo listo/.test(await head()), await head());
  const sentence = await B.js(`return document.querySelector('#eg-body .tj-sentence')?.textContent ?? ''`);
  ok('the last screen says what will happen', /Cálculo II/.test(sentence) && /Examen 2/.test(sentence) && /1 archivo/.test(sentence), sentence);
  const prompt = await B.js(`return document.querySelector('#eg-body details pre, #eg-body .ai-prompt pre')?.textContent ?? ''`);
  ok('the instructions are a study guide\'s', /guía de estudio/.test(prompt) && /Problemas|problemas para resolver/.test(prompt) && /practicar mucho/.test(prompt), prompt.slice(0, 120));
  await B.shot('08-todo-listo');
  await click('Crear la guía');
  await B.wait(`/^#\\/estudio\\/[\\w-]{10,}/.test(location.hash)`, 20000);
  ok('created; opens #/estudio/<id>', true, await B.js('return location.hash'));
  // The guide is opened by the study engine (estudio.js; tools/e2e/libro.mjs tests its reader and its changes).
  await B.wait(`document.querySelector('#tjg-body .lb-app')`);
  const empty = await B.js(`return document.querySelector('#tjg-body')?.innerText ?? ''`);
  // With no AI connected (this test), the button leads to connecting one instead of an error (the audit of 2026-11-30);
  // the page keeps the reader's bar with its way back.
  ok('not written yet: the study engine offers to write it, from the material', /Conectar una IA/.test(empty) && /tu material/.test(empty) && !/Pide a un amigo/.test(empty) && /^\s*Estudiar/.test(empty), empty.slice(0, 200));
  await B.shot('09-sin-escribir');

  // «Tus guías» and a draft, in Estudiar as in Trabajos
  await B.js(`location.hash = '#/estudiar';`);
  await B.wait(`document.querySelector('#eg-body .tj-card a[href^="#/estudio/"]')`);
  ok('Estudiar lists the guide, with the ⋯ menu', /Examen 2/.test(await B.js(`return document.querySelector('#eg-body')?.innerText ?? ''`)) && await B.js(`return !!document.querySelector('#eg-body .tj-card .tj-menu')`));
  await B.js(`document.querySelector('#eg-body [data-tj="study-new"]').click();`);
  await B.wait(`/Qué vas a estudiar/.test(document.querySelector('#eg-body .tj-wizard h1')?.textContent)`);
  await type('#eg-body input[name="course"]', 'Física I');
  // A reload while creating it brings it back (his report, 2026-12-01: «si reinicias la página… solo se borra»).
  await W(800);
  await B.js(`location.reload();`); await W(3500);
  await B.wait(`document.querySelector('#eg-body .tj-wizard h1')`, 20000);
  ok('a reload while creating a guide brings back the same question, with what was written', await B.js(`return document.querySelector('#eg-body input[name="course"]')?.value`) === 'Física I');
  await click('Guardar y salir');
  await B.wait(`location.hash === '#/estudiar' && document.querySelector('#eg-body .tj-draft')`, 15000);
  ok('«Guardar y salir» keeps it as a draft in Estudiar', /Física I/.test(await B.js(`return document.querySelector('#eg-body')?.innerText ?? ''`)));
  await B.shot('13-tus-guias');
  await B.js(`document.querySelector('#eg-body [data-tj="draft-resume"]').click();`);
  await B.wait(`document.querySelector('#eg-body .tj-wizard h1')`);
  ok('«Seguir» brings it back where it was', await B.js(`return document.querySelector('#eg-body input[name="course"]')?.value`) === 'Física I');
  // «Descartar»: nothing of it is kept (asked once more).
  await click('Descartar'); await W(200);
  ok('«Descartar» asks once more', /Pulsa otra vez/.test(await B.js(`return document.querySelector('#eg-body [data-tj="discard"]')?.textContent ?? ''`)));
  await B.js(`document.querySelector('#eg-body [data-tj="discard"]').click();`);
  await B.wait(`location.hash === '#/estudiar' && !document.querySelector('#eg-body .tj-wizard')`, 15000); await W(800);
  ok('…and the draft is gone', !/Física I/.test(await B.js(`return document.querySelector('#eg-body')?.innerText ?? ''`)));

  // Trabajos does not show study guides
  await B.js(`location.hash = '#/trabajos';`); await W(2000);
  ok('Trabajos does not list study guides', !/Examen 2/.test(await B.js(`return document.querySelector('#tj-body')?.innerText ?? ''`)));
} catch (e) {
  ok('ran to the end', false, e.message);
  console.log('STATE', await B.js(`return JSON.stringify({ hash: location.hash, wiz: document.querySelector('#eg-body #tj-wizard')?.dataset.d, list: document.querySelector('#eg-body')?.innerText.slice(0, 300) })`).catch((x) => x.message));
  console.log(B.logs.slice(-8).join(' | '));
  await B.shot('99-error').catch(() => {});
} finally {
  const errs = B.logs.filter((l) => /EXCEPTION|ERROR/.test(l) && !/favicon|net::ERR|Failed to load resource/.test(l));
  ok('no exceptions on the page', !errs.length, errs.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
