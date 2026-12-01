// Usage: node tools/e2e/libro.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// The study engine (estudio.js), as the person uses it at 1463×746: a guide read like a book (the opening with its
// thread and its list of topics, the optional parts folded, the topics in a side panel on demand, the green bar that
// grows as sections are read, questions answered on the page, a worked example step by step, the simulation graded,
// cards that turn over, the settings under ⋯); an older guide (by steps) shown without the fields he called useless;
// «Pedir un cambio a tu IA» through a simulated bridge: first one topic, then «Seguir con el resto», continuing the same
// Claude Code session, with a lesson proposed for the admins; an older guide converted to the new format; and a guide
// written from nothing with «Escribir la guía».
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B = await open({ shots: SHOTS });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const text = (sel = '#tjg-body') => B.js(`return document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const click = (sel) => B.js(`const e = document.querySelector(${JSON.stringify(sel)}); e?.click(); return !!e;`);

const q = (pregunta, extra) => ({ tipo: 'pregunta', pregunta, explicacion: 'Porque la cola atiende primero al que llegó primero.', ...extra });
const outline = {
  formato: 'libro', titulo: 'Examen de prueba', curso: 'Estructuras de Datos',
  hilo: 'Todo programa guarda cosas y las saca en algún orden. **Ese orden** decide qué estructura usar.',
  evaluacion: 'Escrito, 60 minutos, sin apuntes.',
  temas: [
    { id: 'T1', titulo: 'Colas: el que llega primero sale primero', por_que: 'Empezamos por la estructura más natural: una fila.', peso: 'la mitad del examen', secciones: [{ id: 'T1.1', titulo: 'Una fila de verdad' }, { id: 'T1.2', titulo: 'Encolar y desencolar' }] },
    { id: 'T2', titulo: 'Pilas: el último que llega sale primero', por_que: 'Si la fila se invierte, aparece la pila.', secciones: [{ id: 'T2.1', titulo: 'Una pila de platos' }] },
  ],
  ojo: ['Confundir el frente con el final.'], glosario: [{ termino: 'Cola', siglas: '', en: 'queue', definicion: 'Estructura donde sale primero lo que entró primero.' }, { termino: 'Pila', en: 'stack', definicion: 'Estructura donde sale primero lo último que entró.' }],
  fuentes: [{ id: 'F1', titulo: 'Deber 3', tipo: 'deber', archivo: 'deber3.pdf' }], saber_hacer: ['Simular una cola a mano.'],
  simulacro: { formato: '2 preguntas, 10 puntos', preguntas: [q('¿Qué sale primero de una cola?', { forma: 'opciones', opciones: ['El primero que entró', 'El último'], correcta: 0, puntos: 5, tema: 'T1' }), q('Explica por qué una pila sirve para deshacer.', { forma: 'desarrollo', respuestas: ['Porque deshace lo último que se hizo.'], puntos: 5, tema: 'T2' })] },
  razonamiento: 'Leí el deber 3.', preguntas: [],
};
const T1 = { id: 'T1', secciones: [
  { id: 'T1.1', bloques: [{ tipo: 'texto', md: 'Piensa en la **fila del banco**: quien llega primero es atendido primero.' }, { tipo: 'ojo', texto: 'El frente es donde se atiende.' },
    q('¿Quién sale primero de la fila?', { forma: 'opciones', opciones: ['El último en llegar', 'El primero en llegar'], correcta: 1 }),
    { tipo: 'texto', md: 'Esa regla tiene nombre: primero en entrar, primero en salir.\n\n'.repeat(12) }] },
  { id: 'T1.2', bloques: [{ tipo: 'ejemplo', titulo: 'una cola de tres', fuente: 'F1', enunciado: 'Encolas 1, 2 y 3 y desencolas una vez.', pasos: ['Después de encolar: [1, 2, 3].', 'Desencolar saca el 1.'], respuesta: 'Queda **[2, 3]**.' },
    q('Si encolas 4 y 5 y desencolas, sale el ___.', { forma: 'completar', respuestas: ['4'] }), { tipo: 'texto', md: 'Fin del tema.\n\n'.repeat(10) }] },
] };
const T2 = { id: 'T2', secciones: [{ id: 'T2.1', bloques: [{ tipo: 'texto', md: 'Una **pila de platos**: el último que pones es el primero que sacas.' }] }] };
// An older guide, by steps, with the fields he called useless.
const oldOutline = { titulo: 'Guía vieja', resumen: 'Una guía de antes.', de_que_trata: 'Una guía escrita por pasos.', reglas: { calificacion: ['Examen escrito'] }, avisos: ['Un aviso'], razonamiento: 'x', requisitos: [{ id: 'R1', texto: 'Saber colas' }], glosario: [], fuentes: [], hitos: [{ id: 'H1', titulo: 'Colas', entregable: 'explicar colas', listo_cuando: 'las explicas', pasos: [{ id: 'H1.1', titulo: 'Qué es una cola' }] }, { id: 'H2', titulo: 'Pilas viejas', pasos: [{ id: 'H2.1', titulo: 'Qué es una pila' }] }], avisos2: [] };
const oldH2 = { id: 'H2', pasos: [{ id: 'H2.1', teoria: 'CAPITULO-DOS-VIEJO: una pila apila platos.', defensa: [], ejemplos: [], codigo: [] }] };
const oldH1 = { id: 'H1', pasos: [{ id: 'H1.1', objetivo: 'OBJETIVO-INUTIL', clave: 'clave', teoria: 'Una cola atiende en orden de llegada.', tu_turno: ['TU-TURNO-INUTIL'], comprueba: [{ pregunta: 'COMPRUEBA-INUTIL', respuesta: 'x' }], esperado: 'AL-CORRERLO-INUTIL', defensa: [{ pregunta: '¿Qué es una cola?', respuesta: 'Una fila.' }], ejemplos: [], codigo: [], librerias: [] }] };

try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1500);
  await B.js(`localStorage.setItem('studium-lang', 'es'); localStorage.removeItem('studium-lb-rest'); localStorage.removeItem('studium-lb-first'); return 1;`);

  // The guides, written straight to the emulator as the app keeps them.
  const make = (o, chapters) => B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js');
    const u = auth.currentUser.uid; const pack = async (v) => F.Bytes.fromUint8Array(await gzip(JSON.stringify(v)));
    const ref = F.doc(F.collection(db, 'trabajos')); const code = 'c'.repeat(32);
    const b = F.writeBatch(db);
    b.set(ref, { title: 'Examen de prueba', course: 'Estructuras de Datos', group: '', deadline: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), prefs: { kind: 'estudio' }, parts: 1, owner: u, code, statement: F.Bytes.fromUint8Array(await gzip('Deber 3: colas y pilas.')), ${o ? 'outline: await pack(' + JSON.stringify(o) + '),' : ''} encoding: 'gzip', created: F.serverTimestamp(), updated: F.serverTimestamp() });
    b.set(F.doc(db, 'trabajos', ref.id, 'miembros', u), { name: 'Prueba', code, joined: F.serverTimestamp() });
    await b.commit();
    for (const [id, h] of Object.entries(${JSON.stringify(chapters ?? {})})) await F.setDoc(F.doc(db, 'trabajos', ref.id, 'hitos', id), { data: await pack(h), encoding: 'gzip', by: u, updated: F.serverTimestamp() });
    const mine = await F.getDoc(F.doc(db, 'misTrabajos', u)); await F.setDoc(F.doc(db, 'misTrabajos', u), { ids: [...(mine.exists() ? mine.data().ids : []), ref.id].slice(-60), updated: F.serverTimestamp() });
    return ref.id;`);
  const gid = await make(outline, { T1, T2 });
  ok('a guide in the new format is created', !!gid, gid);

  // --- Reading
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-open h1')`, 20000);
  await W(1200);
  await B.shot('01-apertura');
  const open1 = await B.js(`const a = document.querySelector('.lb-app'); return { h1: a.querySelector('h1').textContent, hilo: a.querySelector('.lb-hilo')?.innerText ?? '', map: [...a.querySelectorAll('.lb-map li')].map((x) => x.innerText.replace(/\\s+/g, ' ')), folds: [...a.querySelectorAll('.lb-folds > details')].map((d) => d.open), side: a.querySelector('.lb-side')?.hidden, bar: !!a.querySelector('.lb-progress'), n: a.querySelector('.lb-progress-n')?.textContent }`);
  ok('the opening: title, the thread and the list of topics', open1.h1 === 'Examen de prueba' && /Ese orden/.test(open1.hilo) && open1.map.length === 2 && /Colas/.test(open1.map[0]), JSON.stringify(open1).slice(0, 300));
  ok('«Ojo con», what to know, the material and how the AI read it are folded', open1.folds.length === 4 && open1.folds.every((x) => x === false), JSON.stringify(open1.folds));
  ok('the topics are in a side panel, closed until asked for', open1.side === true);
  ok('the bar starts empty: nothing understood yet', open1.bar && open1.n.includes('0/3 entendidos'), open1.n);
  const all = await text();
  ok('no «objetivo», «tu turno», «¿lo entendiste?» nor «al correrlo verás»', !/Tu turno|Ahora tú|¿Lo entendiste\?|Al correrlo|Al terminar este tema/.test(all));
  await click('.lb-top [data-es="side"]'); await W(300);
  ok('☰ opens the topics with their sections', await B.js(`const s = document.querySelector('.lb-side'); return !s.hidden && s.querySelectorAll('ol ol a').length === 3`));
  await B.shot('02-temas');
  await B.js(`document.querySelector('.lb-side a[href="#lb-T1.2"]').click(); return 1;`); await W(900);
  ok('a section in the panel takes you to it, and the panel closes', await B.js(`const r = document.getElementById('lb-T1.2').getBoundingClientRect(); return r.top >= 0 && r.top < 200 && document.querySelector('.lb-side').hidden`));

  // His words: the bar follows how far you are, back as well as forward; what you understood grows only with «Lo entendí».
  await B.js(`document.getElementById('lb-T1.2').scrollIntoView({ block: 'start' }); return 1;`); await W(900);
  const p1 = await B.js(`return parseFloat(document.querySelector('.lb-progress').style.getPropertyValue('--lb-pos')) || 0`);
  await B.js(`document.querySelector('#view-trabajo').scrollTo({ top: 0 }); return 1;`); await W(900);
  const p0 = await B.js(`return parseFloat(document.querySelector('.lb-progress').style.getPropertyValue('--lb-pos')) || 0`);
  ok('the bar follows the reading, and goes back when you go back', p1 > 30 && p0 === 0, JSON.stringify({ p1, p0 }));
  await B.js(`document.getElementById('lb-final').scrollIntoView({ block: 'start' }); return 1;`); await W(900);
  const jump = { pos: await B.js(`return parseFloat(document.querySelector('.lb-progress').style.getPropertyValue('--lb-pos')) || 0`), got: await B.js(`return parseFloat(document.querySelector('.lb-progress').style.getPropertyValue('--lb-got')) || 0`), n: await B.js(`return document.querySelector('.lb-progress-n').textContent`) };
  ok('jumping to the end fills how far you got, never what you understood', jump.pos === 100 && jump.got === 0 && jump.n.includes('0/3'), JSON.stringify(jump));
  // Step by step (his words, 2026-11-30): «Lo entendí» at the end of each section counts that section.
  await B.js(`document.querySelector('[data-step-got="T1.1"] [data-es="got-s"]').click(); return 1;`); await W(1200);
  const s1 = { n: await B.js(`return document.querySelector('.lb-progress-n').textContent`), step: await B.js(`return document.querySelector('[data-step-got="T1.1"]')?.innerText ?? ''`), box: await B.js(`return document.querySelector('#lb-T1 .lb-got')?.innerText ?? ''`), saved: await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); await new Promise((r) => setTimeout(r, 900)); const d = await F.getDoc(F.doc(db, 'trabajos', '${gid}', 'avance', auth.currentUser.uid)); return d.exists() ? d.data().steps?.['T1.1']?.u ?? null : null`) };
  ok('«Lo entendí» at the end of a section counts that section, says so, and is saved', s1.n.includes('1/3') && /Entendiste 1\.1/.test(s1.step) && /1 de 2 secciones/.test(s1.box) && s1.saved === true, JSON.stringify(s1));
  await B.js(`document.querySelector('#lb-T1 .lb-got [data-es="got"]').click(); return 1;`); await W(1500);
  const g1 = { got: await B.js(`return parseFloat(document.querySelector('.lb-progress').style.getPropertyValue('--lb-got')) || 0`), n: await B.js(`return document.querySelector('.lb-progress-n').textContent`), box: await B.js(`return document.querySelector('#lb-T1 .lb-got')?.innerText ?? ''`) };
  ok('«Entendí todo el tema» marks the rest of its sections (the bar fills more than linearly)', g1.got > 50 && g1.n.includes('2/3') && /Entendiste el tema 1/.test(g1.box), JSON.stringify(g1));
  const saved = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); const d = await F.getDoc(F.doc(db, 'trabajos', '${gid}', 'avance', auth.currentUser.uid)); return d.exists() ? d.data().steps : {}`);
  ok('what you understood is saved', saved.T1?.u === true, JSON.stringify(saved));

  // A question answered on the page.
  await B.js(`[...document.querySelectorAll('[data-q="T1.1:2"] .lb-opt')][0].click(); return 1;`); await W(300);
  const qa = await B.js(`const q = document.querySelector('[data-q="T1.1:2"]'); return { why: q.querySelector('.lb-why')?.innerText ?? '', ok: !!q.querySelector('.lb-opt.ok'), no: !!q.querySelector('.lb-opt.no') }`);
  ok('a wrong option shows the right one and why', qa.ok && qa.no && /Era:/.test(qa.why) && /primero al que llegó/.test(qa.why), JSON.stringify(qa));
  await B.js(`const i = document.querySelector('[data-q="T1.2:1"] input.lb-blank'); i.value = '4'; document.querySelector('[data-q="T1.2:1"] [data-es="check"]').click(); return 1;`); await W(300);
  ok('a fill-in question is checked', await B.js(`return !!document.querySelector('[data-q="T1.2:1"] input.lb-blank.ok')`));
  // A worked example, step by step.
  await B.js(`document.querySelector('[data-ex="T1.2:0"] [data-es="step"]').click(); return 1;`); await W(250);
  const ex1 = await B.js(`const e = document.querySelector('[data-ex="T1.2:0"]'); return { steps: e.querySelectorAll('.lb-ex-steps li').length, answer: !!e.querySelector('.lb-ex-a'), src: e.querySelector('.lb-src')?.textContent }`);
  await B.js(`document.querySelector('[data-ex="T1.2:0"] [data-es="step"]').click(); return 1;`); await W(250);
  const ex2 = await B.js(`const e = document.querySelector('[data-ex="T1.2:0"]'); return { steps: e.querySelectorAll('.lb-ex-steps li').length, answer: e.querySelector('.lb-ex-a')?.innerText ?? '' }`);
  ok('«Resolvamos juntos» shows one step at a time, then the answer, and names its source', ex1.steps === 1 && !ex1.answer && ex1.src === 'Deber 3' && ex2.steps === 2 && /\[2, 3\]/.test(ex2.answer), JSON.stringify([ex1, ex2]));
  await B.shot('03-preguntas');

  // The simulation and the cards.
  await B.js(`document.getElementById('lb-final').scrollIntoView(); return 1;`); await W(400);
  await B.js(`document.querySelector('[data-q="sim:0"] .lb-opt').click(); document.querySelector('[data-q="sim:1"] textarea').value = 'Deshace lo último.'; document.querySelector('[data-es="sim-grade"]').click(); return 1;`); await W(400);
  const simT = await text('[data-sim]');
  ok('the simulation is graded: what Studium can grade, and a model answer for the rest', /5 de 5/.test(simT) && /Una respuesta completa/.test(simT) && /Deshace lo último/.test(simT), simT.slice(-200));
  await B.js(`document.querySelector('.lb-flip').click(); return 1;`); await W(700);
  const card = await B.js(`const f = document.querySelector('.lb-flip'); return { on: f.classList.contains('on'), back: getComputedStyle(f.querySelector('.back')).transform }`);
  ok('a card turns over', card.on && card.back !== 'none' ? true : card.on, JSON.stringify(card));
  await B.shot('04-simulacro-tarjetas');
  // ⋯: the settings.
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="theme"][data-v="dark"]').click(); return 1;`); await W(400);
  ok('⋯ changes the theme of the guide', await B.js(`return document.querySelector('.lb-app').dataset.theme === 'dark'`));
  await B.shot('05-oscuro');
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="theme"][data-v="light"]').click(); return 1;`); await W(300);
  // Templates (his words, 2026-11-30: the style of a guide is not fixed; students bring their own).
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="tpl"][data-v="pizarra"]').click(); return 1;`); await W(1200);
  const piz = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); const d = await F.getDoc(F.doc(db, 'trabajos', '${gid}')); return { attr: document.querySelector('.lb-app').dataset.plantilla, saved: d.data().prefs?.plantilla, bg: getComputedStyle(document.querySelector('.lb-app')).backgroundColor }`);
  ok('⋯ → Plantilla «Pizarra» changes the look and is saved with the guide', piz.attr === 'pizarra' && piz.saved === 'pizarra' && piz.bg === 'rgb(22, 36, 31)', JSON.stringify(piz));
  await B.shot('05b-pizarra');
  const css = "@import url('https://evil.example/x.css'); @import url('https://fonts.googleapis.com/css2?family=Lora&display=swap'); :root { --lb-bg: rgb(1, 2, 3); } body { background-image: url(https://evil.example/track.png); color: red; } .lb-open h1 { color: rgb(200, 0, 0); } @font-face { font-family: X; src: url(https://evil.example/f.woff); } #nav { display: none; }";
  await B.js(`const input = document.querySelector('[data-es-file="tpl"]'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(css)}], 'Mi tema.css', { type: 'text/css' })); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await B.wait(`(document.querySelector('.lb-app')?.dataset.plantilla ?? '').startsWith('u-')`, 15000).catch(() => {}); await W(800);
  const mine = await B.js(`const st = document.getElementById('studium-plantilla')?.textContent ?? ''; const app = document.querySelector('.lb-app'); return { key: app.dataset.plantilla, bg: getComputedStyle(app).backgroundColor, h1: getComputedStyle(document.querySelector('.lb-open h1')).color, evil: /evil/.test(st) || [...document.querySelectorAll('link')].some((l) => /evil/.test(l.href)), font: [...document.querySelectorAll('link[data-plantilla-font]')].some((l) => /Lora/.test(l.href)), scoped: st.split('}').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('.lb-app[data-plantilla="u-')), chip: !!document.querySelector('[data-es="tpl"].mine') }`);
  ok('«Traer mi plantilla» uses a student\'s CSS inside the guide only, cleaned: no outside address, Google Fonts kept', mine.key.startsWith('u-') && mine.bg === 'rgb(1, 2, 3)' && mine.h1 === 'rgb(200, 0, 0)' && !mine.evil && mine.font && mine.scoped && mine.chip, JSON.stringify(mine));
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="tpl"][data-v="libro"]').click(); return 1;`); await W(800);
  ok('…and «Libro» brings Studium\'s look back', await B.js(`return document.querySelector('.lb-app').dataset.plantilla === 'libro'`));
  // Taking the guide out (his words, 2026-11-30): one HTML file with the guide's text and Studium's look, no buttons.
  const exported = await B.js(`let got = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { got = b; return orig.call(URL, b); }; const click = HTMLAnchorElement.prototype.click; let name = ''; HTMLAnchorElement.prototype.click = function () { name = this.download; };
    document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="export-html"]').click();
    for (let i = 0; i < 50 && !got; i += 1) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click;
    const t = got ? await got.text() : ''; const title = document.querySelector('.lb-open h1, .lb-book h1')?.textContent.trim() ?? '';
    return { name, size: t.length, css: /<style>[\\s\\S]{2000,}/.test(t), buttons: (t.match(/<button/g) || []).length, title: !!title && t.includes(title) };`);
  ok('«Descargar en HTML» gives one page with the guide and the look of Studium, without buttons', exported.name.endsWith('.html') && exported.size > 20000 && exported.css && exported.buttons === 0 && exported.title, JSON.stringify(exported));
  ok('…and «Guardar en PDF» is offered beside it', await B.js(`return !!document.querySelector('.lb-menu [data-es="export-pdf"]')`));

  // --- «Pedir un cambio a tu IA», through a simulated bridge.
  const libroB = { ...outline, hilo: 'NUEVO HILO', temas: outline.temas.map((t) => ({ ...t, titulo: `${t.titulo} (nuevo)` })) };
  const T1b = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'T1 REESCRITO.' }] }] };
  const T2b = { id: 'T2', secciones: [{ id: 'T2.1', bloques: [{ tipo: 'texto', md: 'T2 REESCRITO.' }] }] };
  const bridge = (answers) => B.js(`const v = await import('/studium/assets/vault.js'); const ai = await import('/studium/assets/ai.js'); await v.set({ ...v.get(), bridge: 'prueba' });
    const raw = JSON.parse(localStorage.getItem('studium-ai') ?? '{}');
    const engines = [{ id: 'claude', name: 'Claude Code', ready: true, models: [{ id: 'claude-sonnet-5-5' }], accounts: [{ id: 'claude-a', email: 'a@prueba.ec', plan: 'pro', ready: true }] }];
    raw.bridge = { at: Date.now(), port: 41799, version: ai.BRIDGE_VERSION, cwd: '', account: 'claude-a', folders: [], engines }; localStorage.setItem('studium-ai', JSON.stringify(raw));
    ai.setDefault('bridge:claude'); ai.setWatchTerminal(false);
    window.__runs = []; window.__answers = ${JSON.stringify(answers)};
    window.__f0 ??= window.fetch; const J = (o, st = 200) => Promise.resolve(new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } }));
    window.fetch = (u, o) => { const url = String(u); if (!/127\\.0\\.0\\.1:41799/.test(url)) return window.__f0(u, o); const path = new URL(url).pathname;
      if (path === '/v1/hello') return J({ name: 'studium-bridge', version: ai.BRIDGE_VERSION });
      if (path === '/v1/status') return J({ version: ai.BRIDGE_VERSION, cwd: '', engines });
      if (path === '/v1/folders') return J({ folders: [], modes: {} });
      if (path === '/v1/progress') return J({ total: 2, events: [{ kind: 'Read', target: 'C:/curso/apuntes.pdf' }, { kind: 'Write', target: 'C:/curso/.studium/run/salida/T1.json' }] });
      if (path === '/v1/result') return J(window.__result ?? { unknown: true });
      if (path === '/v1/run') { const body = JSON.parse(o.body); window.__runs.push(body); const a = window.__answers.shift() ?? {}; return new Promise((res) => setTimeout(() => res(new Response(JSON.stringify({ text: 'Listo.', outputs: a, session: 'sess-1234-5678-abcd', continued: !!body.continue }), { status: 200, headers: { 'content-type': 'application/json' } })), window.__slow ?? 600)); }
      return J({}); };
    await ai.checkBridge?.(); return 1;`);
  await bridge([{ 'esquema.json': JSON.stringify(libroB), 'T1.json': JSON.stringify(T1b), 'aprendizajes.json': JSON.stringify([{ texto: 'Ve directo a lo que se enseña; lo que se aprenderá va plegado.', porque: 'El estudiante perdió tiempo leyendo resúmenes.' }]) }, { 'T2.json': JSON.stringify(T2b) }]);
  await B.js(`location.hash = '#/estudiar'; return 1;`); await W(700);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-ask')`, 15000);
  await click('.lb-ask'); await W(300);
  const panel = await B.js(`const p = document.querySelector('.lb-askpanel'); return { shown: !p.hidden, max: p.querySelector('textarea').maxLength, first: p.querySelector('[name=first]').checked }`);
  ok('«Pedir un cambio» takes a long text and, by default, rewrites one topic first', panel.shown && panel.max === 30000 && panel.first, JSON.stringify(panel));
  await B.js(`window.__slow = 4000; const t = document.querySelector('.lb-askpanel textarea'); t.value = ${JSON.stringify('Es demasiado larga y no va directo a enseñar. '.repeat(60))}; document.querySelector('.lb-askpanel [type=submit]').click(); return 1;`);
  // His report: the panel could not be hidden while the AI worked, and Esc did nothing; the page showed nothing.
  await W(2600);
  const working = await B.js(`const log = document.querySelector('.lb-askpanel .lb-live-log')?.innerText ?? ''; document.querySelector('.lb-askpanel textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return { log, hidden: document.querySelector('.lb-askpanel').hidden, fab: document.querySelector('.lb-ask').textContent }`);
  ok('while the AI works, the page shows what it reads and writes', /Lee .*apuntes\.pdf/.test(working.log) && /Escribe .*T1\.json/.test(working.log), working.log);
  ok('…Esc hides the panel and the AI keeps working, said on the floating button', working.hidden && /Tu IA trabaja/.test(working.fab), JSON.stringify(working));
  await B.js(`window.__slow = 600; return 1;`);
  await B.wait(`document.querySelector('.lb-rest')`, 20000).catch(() => {});
  await W(800);
  await B.shot('06-primer-tema');
  const after1 = await B.js(`const a = document.querySelector('.lb-app'); return { rest: a.querySelector('.lb-rest')?.innerText ?? '', hilo: a.querySelector('.lb-hilo')?.innerText ?? '', t1: document.getElementById('lb-T1')?.innerText ?? '', t2old: document.querySelector('#lb-T2.lb-old')?.innerText ?? '', sys: window.__runs[0]?.system ?? '', text: window.__runs[0]?.text ?? '', cont: window.__runs[0]?.continue ?? '' }`);
  ok('the first change rewrites the outline and the first topic only', /NUEVO HILO/.test(after1.hilo) && /T1 REESCRITO/.test(after1.t1) && /pila de platos/.test(after1.t2old), JSON.stringify({ ...after1, sys: after1.sys.length, text: after1.text.length }).slice(0, 300));
  ok('…and offers «Seguir con el resto», «Deshacer» and «Pedir otro cambio»', /Seguir con el resto/.test(after1.rest) && /Deshacer/.test(after1.rest) && /Pedir otro cambio/.test(after1.rest), after1.rest);
  ok('the AI got the student\'s whole text, to apply to the whole guide and to learn from it', /demasiado larga/.test(after1.sys) && /TODA la guía/.test(after1.sys) && /APRENDE de esta corrección/.test(after1.sys) && /SOLO al esquema/.test(after1.sys), `${after1.sys.length} caracteres`);
  const lessonToast = await B.js(`return [...document.querySelectorAll('.toast, [role=status]')].map((x) => x.innerText).join(' | ')`);
  ok('the lesson is kept for the admins (the person is told)', /anotó 1 aprendizaje/.test(lessonToast) || await B.js(`return !!document.body.innerText.match(/anotó 1 aprendizaje/)`), lessonToast.slice(0, 200));
  const sess = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); return (await F.getDoc(F.doc(db, 'trabajos', '${gid}'))).data().session ?? ''`);
  ok('the Claude Code session is kept in the guide itself', sess === 'sess-1234-5678-abcd', sess);
  // His report (2026-11-29): the decision sat at the top, before the topic it is about; it goes right after that topic.
  const place = await B.js(`const box = document.querySelector('.lb-rest'); return { inT1: !!box?.closest('#lb-T1'), afterGot: !!box?.previousElementSibling?.matches('.lb-got'), pointer: document.querySelector('#lb-inicio .lb-rest-note')?.innerText ?? '' }`);
  ok('the decision on the first topic is right after that topic, and the top only points to it', place.inT1 && place.afterGot && /el tema 1/.test(place.pointer), JSON.stringify(place));
  // His report (2026-11-29): the AI rewrote one topic and the rest of the guide was gone. The others stay, marked, and
  // the wait is kept in the guide's history, so a reload (or another device) shows the same.
  ok('the topics not rewritten yet are shown as they were, marked', /sigue como estaba antes de tu cambio/.test(after1.t2old) && /pila de platos/.test(after1.t2old), after1.t2old.slice(0, 160));
  const fsNow = (id) => B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js');
    const vs = (await F.getDocs(F.collection(db, 'trabajos', '${id}', 'versiones'))).docs.map((d) => ({ id: d.id, tipo: d.data().tipo, todo: d.data().pendiente?.todo ?? [], hitos: Object.keys(d.data().hitos) }));
    const hs = (await F.getDocs(F.collection(db, 'trabajos', '${id}', 'hitos'))).docs.map((d) => d.id).sort(); return { vs, hs };`);
  const st1 = await fsNow(gid);
  ok('Firestore keeps every topic, a version of how it was and one of the change', JSON.stringify(st1.hs) === '["T1","T2"]' && st1.vs.length === 2 && st1.vs[0].tipo === 'base' && JSON.stringify(st1.vs[1].todo) === '["T2"]', JSON.stringify(st1));
  const run0 = await B.js(`return window.__runs[0]`);
  await B.js(`location.hash = '#/estudiar'; return 1;`); await W(600);
  await B.js(`localStorage.removeItem('studium-lb-rest'); setTimeout(() => location.reload(), 50); return 1;`); await W(2500);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(800);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app #lb-T2')`, 20000);
  await W(800);
  await bridge([{ 'T2.json': JSON.stringify(T2b) }]);
  await B.js(`window.__runs = [${JSON.stringify(run0)}]; return 1;`); // the request sent before the reload
  const reload = await B.js(`return { t2: document.querySelector('#lb-T2.lb-old')?.innerText ?? '', rest: !!document.querySelector('#lb-T1 .lb-rest [data-es="rest"]') }`);
  ok('…after a reload, the wait and the earlier text are still there', /pila de platos/.test(reload.t2) && reload.rest, JSON.stringify({ ...reload, t2: reload.t2.slice(0, 80) }));
  // The history: every version, what was asked, and a look at an older one without changing anything.
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  const hist = await B.js(`const p = document.querySelector('.lb-histpanel'); return { shown: !p.hidden, items: [...p.querySelectorAll('.lb-vers > li')].map((x) => x.innerText), now: p.querySelector('.lb-vers > li')?.classList.contains('now'), asked: p.querySelector('.lb-vers > li')?.title ?? '' }`);
  ok('«Historial de versiones» lists every version, newest first, with what was asked', hist.shown && hist.items.length === 2 && hist.now && /la actual/.test(hist.items[0]) && /Como estaba/.test(hist.items[1]) && /Lo que pediste: Es demasiado larga/.test(hist.asked), JSON.stringify(hist));
  await B.shot('06c-historial');
  await click('.lb-vers > li:last-child [data-es="hist-see"]');
  await B.wait(`document.querySelector('.lb-viewing')`, 15000).catch(() => {});
  const seen = await B.js(`return { band: document.querySelector('.lb-viewing')?.innerText ?? '', t1: document.getElementById('lb-T1')?.innerText ?? '', ask: !!document.querySelector('.lb-ask') }`);
  ok('…«Ver» shows an older version as it was, read only, with a band that says so', /Estás viendo la versión 1/.test(seen.band) && /Volver a esta versión/.test(seen.band) && /fila del banco/.test(seen.t1) && !seen.ask, JSON.stringify({ ...seen, t1: seen.t1.slice(0, 80) }));
  await B.shot('06d-version-vieja');
  await click('.lb-viewing [data-es="hist-leave"]'); await W(400);
  ok('…and «Volver a la actual» returns to the guide as it is', /T1 REESCRITO/.test(await text('#lb-T1')) && !(await B.js(`return !!document.querySelector('.lb-viewing')`)));
  // The way back to Studium, always in sight (his report: from the guide there was no way back).
  const back = await B.js(`const a = document.querySelector('.lb-top .lb-back'); const r = a?.getBoundingClientRect(); return { href: a?.getAttribute('href') ?? '', text: a?.innerText ?? '', seen: !!r && r.width > 20 && r.left < 120 && r.top < 60 }`);
  ok('a «‹ Estudiar» control is in sight at the top left, back to where the guide was opened', back.seen && back.href === '#/estudiar' && /Estudiar|Study/.test(back.text), JSON.stringify(back));
  // …and «Seguir con el resto» opens the settings first (the AI, the same session or a new one), never runs at once.
  await click('.lb-rest [data-es="rest"]'); await W(400);
  const restPanel = await B.js(`const p = document.querySelector('.lb-askpanel'); return { shown: !p.hidden, mode: p.querySelector('form').dataset.mode, note: p.querySelector('textarea').value, cont: !!p.querySelector('[data-es-cont]'), first: !!p.querySelector('[name=first]'), runs: window.__runs.length, btn: p.querySelector('[type=submit]').textContent }`);
  ok('«Seguir con el resto» opens the settings with the same request, and sends nothing yet', restPanel.shown && restPanel.mode === 'rest' && /demasiado larga/.test(restPanel.note) && restPanel.cont && !restPanel.first && restPanel.runs === 1 && /Seguir con el resto/.test(restPanel.btn), JSON.stringify({ ...restPanel, note: restPanel.note.length }));
  await B.shot('06b-seguir-ajustes');
  await click('.lb-askpanel [type=submit]');
  await B.wait(`!document.querySelector('.lb-rest') && document.getElementById('lb-T2') && !document.querySelector('#lb-T2.lb-missing')`, 20000).catch(() => {});
  const after2 = await B.js(`return { t2: document.getElementById('lb-T2')?.innerText ?? '', rest: !!document.querySelector('.lb-rest'), cont: window.__runs[1]?.continue ?? '', sys: window.__runs[1]?.system ?? '' }`);
  ok('«Seguir con el resto» rewrites the other topics like the approved one', /T2 REESCRITO/.test(after2.t2) && !after2.rest && /lo aprobó/.test(after2.sys), JSON.stringify({ ...after2, sys: after2.sys.length }));
  ok('…continuing the same Claude Code session', after2.cont === 'sess-1234-5678-abcd', after2.cont);
  const st2 = await fsNow(gid);
  ok('…saved as a new version, with nothing waiting', st2.vs.length === 3 && st2.vs[2].tipo === 'resto' && !st2.vs[2].todo.length, JSON.stringify(st2.vs));
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  await click('.lb-vers > li:last-child [data-es="hist-back"]');
  await B.wait(`/fila del banco/.test(document.getElementById('lb-T1')?.innerText ?? '')`, 15000).catch(() => {});
  const st3 = await fsNow(gid);
  const back1 = await B.js(`return { t1: document.getElementById('lb-T1')?.innerText ?? '', t2: document.getElementById('lb-T2')?.innerText ?? '', hilo: document.querySelector('.lb-hilo')?.innerText ?? '' }`);
  ok('«Volver a esta versión» brings the whole guide back, as a new version (nothing erased)', /fila del banco/.test(back1.t1) && /pila de platos/.test(back1.t2) && /Ese orden/.test(back1.hilo) && st3.vs.length === 4 && st3.vs[3].tipo === 'volver', JSON.stringify({ n: st3.vs.length, t: st3.vs.map((v) => v.tipo) }));
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="undo"]').click(); return 1;`);
  await B.wait(`/T2 REESCRITO/.test(document.getElementById('lb-T2')?.innerText ?? '')`, 15000).catch(() => {});
  ok('«Deshacer el último cambio» undoes going back, also after it was saved', /T2 REESCRITO/.test(await text('#lb-T2')) && (await fsNow(gid)).vs.length === 5);
  await B.shot('07-resto');

  // --- An older guide (by steps): read without the useless fields, then converted by «Pedir un cambio».
  const oid = await make(oldOutline, { H1: oldH1, H2: oldH2 });
  await B.js(`location.hash = '#/estudio/${oid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-open h1')`, 20000); await W(800);
  const oldT = await text();
  ok('an older guide opens in the new reader, without its useless fields', /Una cola atiende en orden de llegada/.test(oldT) && !/OBJETIVO-INUTIL|TU-TURNO-INUTIL|COMPRUEBA-INUTIL|AL-CORRERLO-INUTIL/.test(oldT) && /¿Qué es una cola\?/.test(oldT), oldT.slice(0, 200));
  await B.shot('08-guia-vieja');
  await bridge([{ 'esquema.json': JSON.stringify(libroB), 'T1.json': JSON.stringify(T1b) }, { 'T2.json': JSON.stringify(T2b) }]);
  await B.js(`localStorage.setItem('studium-lb-first', 'on'); return 1;`);
  await click('.lb-ask'); await W(300);
  await B.js(`document.querySelector('.lb-askpanel textarea').value = 'Pásala al formato nuevo.'; document.querySelector('.lb-askpanel [type=submit]').click(); return 1;`);
  await B.wait(`document.querySelector('.lb-rest')`, 20000).catch(() => {});
  const conv1 = await B.js(`return { sys: window.__runs[0]?.system ?? '' }`);
  ok('converting an older guide: the AI gets it with the instruction to convert it', /no está en el formato "libro"/.test(conv1.sys) && /OBJETIVO-INUTIL/.test(conv1.sys), `${conv1.sys.length}`);
  // His case (Examen 3): an older guide of several chapters, the first topic rewritten: chapter 2 stays in sight, marked.
  const old2 = await B.js(`return document.querySelector('#lb-T2.lb-old')?.innerText ?? ''`);
  ok('an older guide being converted: chapter 2 is shown as it was, marked', /CAPITULO-DOS-VIEJO/.test(old2) && /sigue como estaba/.test(old2), old2.slice(0, 160));
  const run0b = await B.js(`return window.__runs[0]`);
  await B.js(`location.hash = '#/estudiar'; return 1;`); await W(500);
  await B.js(`setTimeout(() => location.reload(), 50); return 1;`); await W(2500);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(600);
  await B.js(`location.hash = '#/estudio/${oid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app #lb-T2')`, 20000); await W(600);
  await bridge([{ 'T2.json': JSON.stringify(T2b) }]);
  await B.js(`window.__runs = [${JSON.stringify(run0b)}]; return 1;`);
  ok('…and after a reload too', /CAPITULO-DOS-VIEJO/.test(await text('#lb-T2.lb-old')));
  await click('.lb-rest [data-es="rest"]'); await W(300);
  await click('.lb-askpanel [type=submit]');
  await B.wait(`!document.querySelector('.lb-rest')`, 20000).catch(() => {});
  await W(800);
  const left = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); return (await F.getDocs(F.collection(db, 'trabajos', '${oid}', 'hitos'))).docs.map((d) => d.id).sort()`);
  ok('…and once converted whole, the old chapters leave the tree', JSON.stringify(left) === '["T1","T2"]', JSON.stringify(left));
  const leftNote = await text('.lb-left');
  ok('…which is said on the page, with the history at hand (never in silence)', /capítulos del formato anterior/.test(leftNote) && /historial/.test(leftNote), leftNote);

  // --- Branches (his words: «visitar las ramas bifurcadas con este árbol visual») and bringing a topic you liked.
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  await click('.lb-vers > li:last-child [data-es="hist-back"]');
  await B.wait(`/CAPITULO-DOS-VIEJO|Una cola atiende/.test(document.querySelector('.lb-book')?.innerText ?? '')`, 15000).catch(() => {});
  await bridge([{ 'esquema.json': JSON.stringify(libroB), 'T1.json': JSON.stringify({ id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'RAMA NUEVA T1.' }] }] }), 'T2.json': JSON.stringify({ id: 'T2', secciones: [{ id: 'T2.1', bloques: [{ tipo: 'texto', md: 'RAMA NUEVA T2.' }] }] }) }]);
  await B.js(`localStorage.setItem('studium-lb-first', 'off'); return 1;`);
  await click('.lb-ask'); await W(300);
  await B.js(`document.querySelector('.lb-askpanel textarea').value = 'Otra idea.'; document.querySelector('.lb-askpanel [type=submit]').click(); return 1;`);
  await B.wait(`/RAMA NUEVA T2/.test(document.getElementById('lb-T2')?.innerText ?? '')`, 20000).catch(() => {});
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  const tree = await B.js(`const xs = [...document.querySelectorAll('.lb-tree circle')].map((c) => c.getAttribute('cx')); return { lanes: new Set(xs).size, dots: xs.length, rows: document.querySelectorAll('.lb-vers > li').length }`);
  ok('going back and changing again opens a new branch, drawn beside the other', tree.lanes >= 2 && tree.dots === tree.rows, JSON.stringify(tree));
  await B.shot('07b-arbol');
  // Look at the other branch (where T2 was «T2 REESCRITO») and bring that topic into the latest version.
  const other = await B.js(`const li = [...document.querySelectorAll('.lb-vers > li')].find((x) => /siguió con el resto/i.test(x.innerText)); li?.querySelector('[data-es="hist-see"]').click(); return !!li;`);
  await B.wait(`document.querySelector('.lb-viewing') && document.querySelector('#lb-T2 [data-es="bring"]')`, 15000).catch(() => {});
  await click('#lb-T2 [data-es="bring"]');
  await B.wait(`!document.querySelector('.lb-viewing') && /T2 REESCRITO/.test(document.getElementById('lb-T2')?.innerText ?? '')`, 15000).catch(() => {});
  const merged = await B.js(`return { t1: document.getElementById('lb-T1')?.innerText ?? '', t2: document.getElementById('lb-T2')?.innerText ?? '' }`);
  ok('«Traer este tema» brings a topic from another branch, and leaves the rest as it was', other && /T2 REESCRITO/.test(merged.t2) && /RAMA NUEVA T1/.test(merged.t1), JSON.stringify({ t1: merged.t1.slice(0, 80), t2: merged.t2.slice(0, 80) }));
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  ok('…drawn as a dashed line from the version it came from', await B.js(`return !!document.querySelector('.lb-tree path[stroke-dasharray]')`));
  await B.shot('07c-fusion');
  await B.js(`document.querySelector('[data-es="hist-close"]').click(); return 1;`);

  // --- A guide brought as one HTML page (his words: «Bring-your-own-HTML»), with a widget run by its own script.
  const page = `<!doctype html><html><head><title>Mi guía</title><style>:root{--bg:#f6f4ee;--ink:#1b222c}body{background:var(--bg);color:var(--ink)}#side{position:sticky;top:0}</style></head><body>
    <div class="wrap"><nav id="side"><a href="#t1">ÍNDICE-PROPIO</a></nav><main><p class="small">Estructuras de Datos (CMP-2003) · Examen 2 · viernes 4 de diciembre de 2026, 10:00</p><h1>Guía HTML de prueba</h1><p>Intro.</p>
    <h2 id="t1"><span class="n">1</span>Colas en HTML</h2><h3 id="s11">1.1 Fila</h3><p>FILA-HTML con <abbr data-info="<b>FIFO</b> · First In, First Out: sale primero lo que entró primero.">FIFO</abbr>, <abbr data-info="<b>LIFO</b> · Last In, First Out: sale primero lo último.">LIFO</abbr> y <abbr title="Una estructura de datos lineal">Cola</abbr>.</p><p class="ojo">OJO-PRUEBA: el frente no es el final.</p><div id="w"><button id="wb">contar</button><output id="wo">0</output></div>
    <h3 id="s12">1.2 Más</h3><p>${'Texto largo. '.repeat(300)}</p><h2 id="t2">Pilas en HTML</h2><h3>2.1 Platos</h3><p>PLATOS-HTML</p><h2 id="sim">✎ Simulacro</h2><details class="q"><summary><span class="k">1 · Colas</span>PREGUNTA-SIM-1 ¿Qué sale primero? <span class="go">Ver ▸</span></summary><div class="ans">RESPUESTA-MODELO-1</div></details><details class="q"><summary>PREGUNTA-SIM-2</summary><div class="ans">RESPUESTA-MODELO-2</div></details></main></div>
    <script>document.getElementById('wb').onclick = () => { const o = document.getElementById('wo'); o.textContent = String(+o.textContent + 1); };<\/script></body></html>`;
  // His words: «cuando pones crear la guía, te debe dar la opción de traer una propia ya hecha».
  await B.js(`location.hash = '#/estudiar'; return 1;`);
  await B.wait(`document.querySelector('[data-tj="study-new"]')`, 15000);
  await click('[data-tj="study-new"]');
  await B.wait(`document.querySelector('[data-tj-byo]')`, 15000);
  await B.js(`const i = document.querySelector('[data-tj-byo]'); const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(page)}], 'mi-guia.html', { type: 'text/html' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await B.wait(`document.querySelector('#tj-wizard [name="course"]')`, 15000).catch(() => {});
  const byo = await B.js(`const f = document.querySelector('#tj-wizard'); return { course: f.course.value, title: f.title.value, date: f.date.value, time: f.time.value, text: f.innerText }`);
  ok('«Empezar una guía nueva» offers to bring one already made, and reads the course, the evaluation and the date from it (no AI)', byo.course === 'Estructuras de Datos (CMP-2003)' && byo.title === 'Examen 2' && byo.date === '2026-12-04' && byo.time === '10:00' && /no gasta cuota/.test(byo.text), JSON.stringify({ ...byo, text: byo.text.slice(0, 80) }));
  await B.shot('10a-traer-guia');
  await click('#tj-wizard [type="submit"]');
  await B.wait(`document.querySelector('.lb-choose [data-es="modo"]')`, 20000).catch(() => {});
  const choose = await text('.lb-choose');
  ok('«Subir mi guía en HTML» opens it and asks how to see it: adapted to Studium or as it came', /Adaptada a Studium/.test(choose) && /Tal cual/.test(choose) && /no gasta cuota/.test(choose), choose.slice(0, 200));
  await B.shot('10-html-elegir');
  await click('.lb-choose [data-es="modo"][data-v="studium"]');
  await B.wait(`parseInt(document.querySelector('.lb-htmlframe')?.style.height) > 1000`, 20000).catch(() => {});
  await W(1500);
  const hv = await B.js(`const f = document.querySelector('.lb-htmlframe'); return { h: parseInt(f?.style.height) || 0, sandbox: f?.getAttribute('sandbox') ?? '', side: [...document.querySelectorAll('.lb-side > ol > li > a')].map((a) => a.lastChild.textContent.trim()), secs: document.querySelectorAll('.lb-side ol ol a').length }`);
  ok('…adapted: the page runs whole in its own sandboxed frame, as tall as it is', hv.h > 1000 && /allow-scripts/.test(hv.sandbox) && !/allow-same-origin/.test(hv.sandbox), JSON.stringify(hv));
  ok('…its h2 and h3 are Studium\'s index (the leading number dropped)', hv.side.length === 3 && hv.side[0] === 'Colas en HTML' && hv.side[2] === 'Simulacro' && hv.secs === 3, JSON.stringify(hv.side));
  await B.shot('11-html-adaptada');
  // Inside the page's own frame (sandboxed, another document): a world of the test's own, to press its real buttons.
  const inFrame = async (expr) => {
    const { targetInfos } = await B.send('Target.getTargets');
    const t = targetInfos.filter((x) => x.type === 'iframe' && /guia.html/.test(x.url)).pop();
    if (!t) return null;
    const { sessionId } = await B.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    const r = await B.send('Runtime.evaluate', { expression: `(() => { ${expr} })()`, returnByValue: true }, sessionId);
    await B.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    return r.result?.value ?? null;
  };
  // «Lo entendí» inside the page moves Studium's green bar (pressed for real, in the page).
  const pressed = await inFrame(`const b = document.querySelector('.st-got .st-btn'); b?.click(); return !!b;`);
  await B.wait(`/1\\/2/.test(document.querySelector('.lb-progress-n')?.textContent ?? '')`, 8000).catch(() => {});
  ok('…each topic ends with «Lo entendí» in the page, and pressing it fills Studium\'s bar', pressed && /1\/2/.test(await text('.lb-progress-n')), await text('.lb-progress-n'));
  // Studium's sections the page lacked: the list of topics and «Ojo con» at the opening, a simulation to answer and
  // correct, cards of the terms it defines.
  const secs = await inFrame(`const m = document.querySelector('.st-map'); const o = document.querySelector('.st-ojo'); return { map: m ? [...m.querySelectorAll('a')].map((a) => a.innerText.replace(/\\s+/g, ' ')) : [], ojo: o?.textContent ?? '', sim: document.querySelectorAll('.st-simq textarea').length, hidden: [...document.querySelectorAll('details.q')].filter((d) => d.hidden).length, cards: document.querySelectorAll('.st-gloss dt').length, term: document.querySelector('.st-term')?.textContent ?? '' }`);
  ok('…adapted, it gains Studium\'s sections: the topics and «Ojo con» at the opening', secs.map.length === 3 && /Colas en HTML/.test(secs.map[0]) && /OJO-PRUEBA/.test(secs.ojo) && /tema 1/.test(secs.ojo), JSON.stringify(secs));
  ok('…a simulation answered on the page (the model answers wait for «Corregir»)', secs.sim === 2 && secs.hidden === 2, JSON.stringify(secs));
  ok('…and cards of the terms the page defines', secs.cards === 3 && /FIFO|LIFO|Cola/.test(secs.term), JSON.stringify(secs));
  const graded = await inFrame(`const t = document.querySelector('.st-simq textarea'); t.value = 'MI-RESPUESTA'; t.dispatchEvent(new Event('input')); document.querySelector('.st-simbar .st-btn').click(); return { shown: [...document.querySelectorAll('details.q')].filter((d) => !d.hidden && d.open).length, mine: document.querySelector('.st-simq textarea').value, ro: document.querySelector('.st-simq textarea').readOnly, bar: document.querySelector('.st-simbar').innerText }`);
  ok('…«Corregir» shows each model answer next to what you wrote', graded.shown === 2 && graded.mine === 'MI-RESPUESTA' && graded.ro && /Compara/.test(graded.bar), JSON.stringify(graded));
  await B.shot('11a-html-secciones');
  // The theme changes in place: the place and what a widget shows stay (the page is not loaded again).
  await inFrame(`document.getElementById('wb').click(); document.getElementById('wb').click(); return 1;`);
  await B.js(`document.querySelector('.lb-side').hidden = false; document.querySelector('.lb-side a[href="#lb-T2"]').click(); return 1;`); await W(1500);
  const y0 = await B.js(`return document.querySelector('#view-trabajo').scrollTop`);
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="theme"][data-v="dark"]').click(); return 1;`); await W(1500);
  const after = { y: await B.js(`return document.querySelector('#view-trabajo').scrollTop`), w: await inFrame(`return document.getElementById('wo').textContent + '|' + document.documentElement.dataset.theme + '|' + document.querySelector('.st-simq textarea').value`) };
  ok('…the theme changes in place: same place, the widget and your answers keep what they showed', Math.abs(after.y - y0) < 60 && after.w === '2|dark|MI-RESPUESTA', JSON.stringify({ y0, ...after }));
  await B.shot('11b-html-oscuro');
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="theme"][data-v="light"]').click(); return 1;`); await W(500);
  // «Pedir un cambio» on a page: Claude Code gets it as a file, never inside the request (that would spend quota).
  await bridge([{ 'guia.html': page.replace('FILA-HTML', 'PAGINA-CAMBIADA') }]);
  await click('.lb-ask'); await W(300);
  await B.js(`document.querySelector('.lb-askpanel textarea').value = 'Cambia la fila.'; document.querySelector('.lb-askpanel [type=submit]').click(); return 1;`);
  await B.wait(`window.__runs.length === 1 && !document.querySelector('.lb-askpanel .lb-live')`, 20000).catch(() => {});
  await W(2500);
  const asked = await B.js(`const r = window.__runs[0] ?? {}; return { files: (r.files ?? []).map((x) => x.name), inPrompt: /FILA-HTML/.test((r.system ?? '') + (r.text ?? '')), sys: (r.system ?? '').slice(0, 120) }`);
  ok('«Pedir un cambio» on a page sends it as a file to edit, never inside the request', asked.files.includes('guia.html') && !asked.inPrompt, JSON.stringify(asked));
  ok('…and what the AI changed is a new version, shown in the page', /PAGINA-CAMBIADA/.test(await inFrame(`return document.body.innerText`) ?? ''), '');
  // Switching to «tal cual» is a version, and back.
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="modo"][data-v="tal-cual"]').click(); return 1;`);
  await B.wait(`document.querySelector('.lb-htmlbook[data-modo="tal-cual"] .lb-htmlframe')`, 15000).catch(() => {});
  const hid = await B.js(`return location.hash.split('/').pop()`);
  const hs = await fsNow(hid);
  ok('«Tal cual» from ⋯ is saved as a version (upload, adapted, changed by the AI, as it came)', hs.vs.length === 4 && hs.vs[0].tipo === 'subida' && hs.vs[2].tipo === 'cambio' && hs.vs[3].tipo === 'adaptar' && JSON.stringify(hs.hs) === '["X1"]', JSON.stringify(hs.vs.map((v) => v.tipo)));
  await B.shot('12-html-tal-cual');
  // Listening (experimental, his words 2026-11-29): an HTML guide without a script is read from the page itself.
  const stubSpeech = () => B.js(`window.__said = []; speechSynthesis.speak = (u) => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend(), 15); }; speechSynthesis.cancel = () => {}; return 1;`);
  await stubSpeech();
  await click('[data-es="listen"]');
  await B.wait(`document.querySelector('.lb-listen [data-es-listen-go]')`, 8000).catch(() => {});
  await B.js(`const s = document.querySelector('[data-es-listen-go]'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`); await W(400);
  await click('[data-es="listen-play"]');
  await B.wait(`window.__said.join(' ').includes('OJO-PRUEBA')`, 15000).catch(() => {});
  const heardHtml = await B.js(`return window.__said.join(' | ')`);
  ok('listening to an HTML guide reads the section from the page: its text, its warnings', /1\.1\. Fila\./.test(heardHtml) && !/1\.1 Fila/.test(heardHtml) && /PAGINA-CAMBIADA/.test(heardHtml) && /Ojo con esto: OJO-PRUEBA/.test(heardHtml), heardHtml.slice(0, 300));
  await click('[data-es="listen-close"]');

  // --- His report (2026-11-29): with the bridge closed, «Tu IA trabaja» counted for over a minute. Now nothing starts.
  const cid = await make(outline, { T1, T2 });
  await bridge([]);
  await B.js(`location.hash = '#/estudio/${cid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-ask')`, 15000);
  await click('.lb-ask'); await W(300);
  await B.js(`const f0 = window.fetch; window.fetch = (u, o) => (/127\.0\.0\.1:41799/.test(String(u)) ? Promise.reject(new TypeError('Failed to fetch')) : f0(u, o)); document.querySelector('.lb-askpanel textarea').value = 'Más corta.'; document.querySelector('.lb-askpanel [type=submit]').click(); return 1;`);
  await W(3500);
  const closed = await B.js(`const p = document.querySelector('.lb-askpanel [data-live]'); return { text: p?.innerText ?? '', clock: !!p?.querySelector('.lb-live'), runs: window.__runs.length, fab: document.querySelector('.lb-ask').textContent }`);
  ok('with the bridge closed nothing is sent, no clock runs, and the page says what to do', !closed.clock && closed.runs === 0 && /No se envió nada/.test(closed.text) && /cerrado|no responde/.test(closed.text) && !/trabaja/.test(closed.fab), JSON.stringify(closed));
  await B.js(`window.fetch = window.__f0; return 1;`);

  // --- A request whose page was closed while the AI worked: collected afterwards from the bridge, with no new request.
  const pid = await make(outline, { T1, T2 });
  await bridge([]);
  await B.js(`localStorage.setItem('studium-lb-pending', JSON.stringify({ '${pid}': { runId: 'r-cerrada-123', label: 'Cambios en «Examen de prueba»', at: Date.now() - 60000, kind: 'change', note: 'Más corta.', first: false } })); window.__result = { text: 'Listo.', outputs: { 'esquema.json': ${JSON.stringify(JSON.stringify(libroB))}, 'T1.json': ${JSON.stringify(JSON.stringify(T1b))}, 'T2.json': ${JSON.stringify(JSON.stringify(T2b))} }, session: 'sess-1234-5678-abcd', model: 'claude-opus-5-5' }; location.hash = '#/estudio/${pid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-pending [data-es="collect"]')`, 20000).catch(() => {});
  const pendT = await text('.lb-pending');
  ok('a request left without applying is said, with «Buscar lo que escribió»', /quedó sin aplicar/.test(pendT), pendT.slice(0, 160));
  await click('.lb-pending [data-es="collect"]');
  await B.wait(`!document.querySelector('.lb-pending') && /NUEVO HILO/.test(document.querySelector('.lb-hilo')?.innerText ?? '')`, 20000).catch(() => {});
  const coll = await B.js(`return { hilo: document.querySelector('.lb-hilo')?.innerText ?? '', t2: document.getElementById('lb-T2')?.innerText ?? '', runs: window.__runs.length, pend: localStorage.getItem('studium-lb-pending') }`);
  ok('…and what the AI wrote is applied without asking it again', /NUEVO HILO/.test(coll.hilo) && /T2 REESCRITO/.test(coll.t2) && coll.runs === 0 && !/r-cerrada/.test(coll.pend ?? ''), JSON.stringify({ ...coll, t2: coll.t2.slice(0, 40) }));

  // --- His words (2026-11-29): «NO DEBE TENER LIMITACIONES ALGUNAS», «nada debe borrarse en silencio».
  const free = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [
    { tipo: 'figura', titulo: 'Una red dibujada a mano', html: '<svg viewBox="0 0 400 200" width="400" height="200"><path d="M20 180 C 120 0, 280 0, 380 180" stroke="#1e88e5" fill="none" stroke-width="4"/></svg><div id="alto" style="height:0"></div><script>document.getElementById("alto").style.height = "523px";</script>' },
    { tipo: 'escena', escena: { titulo: 'Curva', elementos: [{ tipo: 'camino', id: 'c', d: 'M10 10 Q 100 120 200 10', punta: true, color: '#e53935' }, { tipo: 'nube', id: 'n1' }], pasos: [{ texto: 'Resalta lo que no existe', resaltar: ['fantasma'] }] } },
    { tipo: 'holograma', datos: 'HOLOGRAMA-123' },
    { tipo: 'diagrama', mermaid: 'esto no es mermaid ===> ???' },
    { tipo: 'imagen', archivo: 'diapositivas.pdf', pagina: 4, pie: 'La topología de la clase' },
    { tipo: 'texto', md: 'LARGO '.repeat(5000) },
  ] }] };
  const fid = await make({ ...outline, temas: [outline.temas[0]] }, { T1: free });
  await B.js(`location.hash = '#/estudio/${fid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app iframe[data-figura]')`, 20000).catch(() => {});
  await B.wait(`parseInt(document.querySelector('iframe[data-figura]')?.style.height) > 600`, 15000).catch(() => {});
  await W(2500);
  const nolim = await B.js(`const t = document.getElementById('lb-T1'); return {
    frameH: parseInt(document.querySelector('iframe[data-figura]')?.style.height) || 0,
    sandbox: document.querySelector('iframe[data-figura]')?.getAttribute('sandbox') ?? '',
    curve: !!t.querySelector('.es-path path[d^="M10 10 Q"]'),
    sceneNote: t.querySelector('.es-note')?.innerText ?? '',
    avisos: [...t.querySelectorAll('.lb-aviso')].map((x) => x.innerText.slice(0, 600)),
    img: t.querySelector('.lb-imagen')?.innerText ?? '',
    long: (t.innerText.match(/LARGO/g) ?? []).length }`);
  ok('a figure of the AI\'s own runs its code with no limits, sandboxed, as tall as it needs', nolim.frameH > 600 && /allow-scripts/.test(nolim.sandbox) && !/allow-same-origin/.test(nolim.sandbox), JSON.stringify({ h: nolim.frameH, sandbox: nolim.sandbox }));
  ok('a scene draws curves; what it cannot draw is said under it', nolim.curve && /nube/.test(nolim.sceneNote) && /fantasma/.test(nolim.sceneNote), nolim.sceneNote);
  ok('an unknown block and a broken diagram are shown as they came, never dropped', nolim.avisos.some((x) => /holograma/.test(x) && /HOLOGRAMA-123/.test(x)) && nolim.avisos.some((x) => /diagrama no se pudo dibujar/.test(x) && /esto no es mermaid/.test(x)), JSON.stringify(nolim.avisos));
  ok('a picture of the material that is not on this device is said', /diapositivas\.pdf/.test(nolim.img) && /no está guardado en este navegador/.test(nolim.img), nolim.img);
  ok('no text is cut', nolim.long === 5000, String(nolim.long));
  await B.shot('09b-sin-limites');

  // --- Listening to a guide with its script (his words: «como una historia», gráficas explicadas, pausas, preguntas
  // con tiempo para pensar, seguir donde quedaste en otro dispositivo).
  const guion = { secciones: { 'T1.1': { segmentos: [{ tipo: 'narra', texto: 'GUION-HISTORIA de una fila.' }, { tipo: 'figura', texto: 'GUION-FIGURA: a la izquierda, la fila.' }, { tipo: 'pregunta', texto: 'PREGUNTA-ESCUCHA ¿quién sale primero?', respuesta: 'RESPUESTA-ESCUCHA el primero.', piensa: 40 }] } } };
  const lid = await make(outline, { T1, T2, G1: guion });
  await B.js(`location.hash = '#/estudio/${lid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app [data-es="listen"]')`, 20000);
  const stubSpeech2 = () => B.js(`window.__said = []; speechSynthesis.speak = (u) => { window.__said.push(u.text); setTimeout(() => u.onend && u.onend(), 15); }; speechSynthesis.cancel = () => {}; return 1;`);
  await stubSpeech2();
  await click('[data-es="listen"]');
  await B.wait(`document.querySelector('.lb-listen')`, 8000).catch(() => {});
  const bar = await B.js(`const b = document.querySelector('.lb-listen'); return { xp: !!b.querySelector('.xp-badge'), tape: !!b.querySelector('.wip-tape'), off: b.querySelector('.lb-l-menu .lb-btn')?.disabled, n: b.querySelectorAll('[data-es-listen-go] option').length }`);
  ok('🎧 opens the listening bar, marked experimental; what is not ready has the tape and is disabled', bar.xp && bar.tape && bar.off && bar.n === 5, JSON.stringify(bar));
  await B.js(`const s = document.querySelector('[data-es-listen-go]'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`); await W(300);
  await click('[data-es="listen-play"]');
  await B.wait(`/Piensa tu respuesta/.test(document.querySelector('.lb-l-now')?.textContent ?? '')`, 15000).catch(() => {});
  const think = await B.js(`return { said: window.__said.join(' | '), now: document.querySelector('.lb-l-now').textContent }`);
  ok('a section with a script is told from it, its drawing included; a question waits for you to think', /GUION-HISTORIA/.test(think.said) && /GUION-FIGURA/.test(think.said) && /PREGUNTA-ESCUCHA/.test(think.said) && /Te doy 40 segundos/.test(think.said) && !/RESPUESTA-ESCUCHA/.test(think.said) && /Piensa tu respuesta/.test(think.now), JSON.stringify(think).slice(0, 400));
  await B.shot('13-escuchar-pensando');
  await click('[data-es="listen-skip"]');
  await B.wait(`window.__said.join(' ').includes('Resultado:')`, 15000).catch(() => {});
  const said2 = await B.js(`return window.__said.join(' | ')`);
  ok('«↷» ends the thinking time: the answer, then the next section, read from its blocks (its example step by step)', /RESPUESTA-ESCUCHA/.test(said2) && /1\.2\. Encolar y desencolar/.test(said2) && /Encolas 1, 2 y 3/.test(said2) && /Paso 1\./.test(said2), said2.slice(-300));
  await click('[data-es="listen-play"]'); await W(1500);
  const where = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); return (await F.getDoc(F.doc(db, 'trabajos', '${lid}', 'avance', auth.currentUser.uid))).data()?.steps?.escucha ?? null`);
  ok('where you stopped is kept in your account (another device continues there), with what you already heard', where?.k === 'T1.2' && where.oidos.includes('T1.1'), JSON.stringify(where));
  await click('[data-es="listen-close"]');
  await B.js(`location.hash = '#/estudiar'; return 1;`); await W(500);
  await B.js(`location.hash = '#/estudio/${lid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app [data-es="listen"]')`, 20000);
  await click('[data-es="listen"]'); await W(500);
  ok('…and opening it again offers to continue from there', /Te quedaste en 1\.2/.test(await text('.lb-l-now')) && /✓ 1\.1/.test(await text('[data-es-listen-go]')), await text('.lb-l-now'));
  await click('[data-es="listen-close"]');

  // --- Accessibility in Ajustes: colors, and the voice (what is not ready, taped and disabled).
  await B.js(`location.hash = '#/ajustes'; return 1;`);
  await B.wait(`document.querySelector('#set-vision input[value="deutan"]')`, 15000).catch(() => {});
  await B.js(`document.querySelector('#set-vision input[value="deutan"]').click(); return 1;`); await W(400);
  const vis = await B.js(`return { v: document.documentElement.dataset.vision ?? '', f: getComputedStyle(document.documentElement).filter, svg: !!document.getElementById('st-vision-deutan') }`);
  ok('Ajustes: a mode for seeing colors differently corrects the whole page', vis.v === 'deutan' && /url/.test(vis.f) && vis.svg, JSON.stringify(vis));
  await B.shot('14-ajustes-colores');
  await W(1500);
  const savedVision = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); return (await F.getDoc(F.doc(db, 'profiles', auth.currentUser.uid))).data()?.vision ?? null`);
  ok('…and it is saved in the account (the database accepts it: every preference of the profile is saved)', savedVision === 'deutan', String(savedVision));
  await B.js(`document.querySelector('#set-vision input[value=""]').click(); return 1;`); await W(300);
  const vozSet = await B.js(`const s = document.getElementById('set-voz'); return { xp: !!s.querySelector('.xp-badge'), tape: !!s.querySelector('.wip-tape'), off: [...s.querySelectorAll('.set-off input')].every((i) => i.disabled), store: !!document.querySelector('#set-audio-store .wip-tape') }`);
  ok('…the voice: this device\'s, experimental; Gemini, a local voice and podcasts taped and disabled; where podcasts are kept, taped', vozSet.xp && vozSet.tape && vozSet.off && vozSet.store && !(await B.js(`return document.documentElement.dataset.vision ?? ''`)), JSON.stringify(vozSet));
  await B.shot('15-ajustes-voz');

  // --- A guide written from nothing.
  const nid = await make(null, {});
  await bridge([{ 'esquema.json': JSON.stringify(outline), 'T1.json': JSON.stringify(T1), 'T2.json': JSON.stringify(T2) }]);
  await B.js(`location.hash = '#/estudio/${nid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app [data-es="write"]')`, 20000);
  await click('.lb-app [data-es="write"]');
  await B.wait(`document.querySelector('.lb-app .lb-map')`, 20000).catch(() => {});
  const wrote = await B.js(`return { map: document.querySelectorAll('.lb-map li').length, t2: !!document.querySelector('#lb-T2:not(.lb-missing)'), sys: window.__runs[0]?.system ?? '' }`);
  ok('«Escribir la guía» writes it whole, as a book', wrote.map === 2 && wrote.t2 && /por TEMAS y CONCEPTOS/.test(wrote.sys) && /salida\/T1\.json/.test(wrote.sys), JSON.stringify({ ...wrote, sys: wrote.sys.length }));
  await B.shot('09-escrita');
} catch (e) {
  ok('ran to the end', false, e.message);
  await B.shot('99-error').catch(() => {});
} finally {
  console.log(results.join('\n'));
  console.log(B.logs.filter((l) => !/favicon|ERR_CONNECTION_REFUSED|41730/.test(l)).slice(0, 12).join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('ok')).length} of ${results.length} passed`);
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
