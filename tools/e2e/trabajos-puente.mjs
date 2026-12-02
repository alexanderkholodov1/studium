// Usage: node tools/e2e/trabajos-puente.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// A trabajo written whole through the bridge, in the book (his decision, 2026-11-30: «todo al libro»: Trabajos and
// Estudiar share one engine; only the form and the instructions differ). A simulated bridge, inside the page, answers
// the whole-guide request with a trabajo's outline and two topics; the book shows every topic whole (also code blocks
// inside the text), who does each step, what to do, the commit, the meeting, the defense and the group. Then an older
// trabajo (milestones and steps, as Trabajos wrote them until today) opens in the same book with nothing lost.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B = await open({ shots: SHOTS });
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;

// The book of a trabajo, as the AI writes it now.
const esquema = {
  formato: 'libro', tipo: 'trabajo', titulo: 'Planificador de procesos', curso: 'Sistemas Operativos', hilo: 'HILO-TRABAJO: dos políticas de planificación en xv6.', evaluacion: 'Rúbrica de 10 puntos.',
  temas: [
    { id: 'T1', titulo: 'Leer xv6', entregable: 'ENTREGABLE-T1', secciones: [{ id: 'T1.1', titulo: 'La tabla de procesos', parte: 'A' }] },
    { id: 'T2', titulo: 'Stride', secciones: [{ id: 'T2.1', titulo: 'El pase', parte: 'A' }, { id: 'T2.2', titulo: 'La zancada', parte: 'B', reunion: 'REUNION-T2' }] },
  ],
  partes: [{ letra: 'A', resumen: 'PARTE-A-RESUMEN' }, { letra: 'B', resumen: 'PARTE-B-RESUMEN' }],
  reglas: { entregables: ['ENTREGA-ZIP'], calificacion: ['Stride 5/10'], modalidad: 'grupo', defensa: 'oral', fechas: [] },
  requisitos: [{ id: 'R1', texto: 'REQUISITO-1', cita: 'implementar stride', peso: '5/10' }], avisos: ['AVISO-1'],
  glosario: [{ termino: 'quantum', definicion: 'tiempo de CPU' }], fuentes: [], ojo: [], saber_hacer: [],
  simulacro: { formato: 'Defensa oral', preguntas: [{ forma: 'desarrollo', pregunta: 'DEFENSA-1', respuestas: ['Porque…'] }] },
};
const T1 = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'TEORIA-T1 ' + 'x'.repeat(9000) }, { tipo: 'tarea', parte: 'A', pasos: ['Abrir proc.c'], esperado: 'ESPERADO-T1' }] }] };
// Code blocks inside its strings (his chapters of 2026-11-30 broke on «```c»): the topic must still be read.
const T2 = { id: 'T2', secciones: [{ id: 'T2.1', bloques: [{ tipo: 'texto', md: 'TEORIA-T2\n\n```c\nint pass = 0;\n```\n\nY en la terminal:\n```\ncd /work\n```' }, { tipo: 'commit', mensaje: '[T2.1] el pase' }] }, { id: 'T2.2', bloques: [{ tipo: 'texto', md: 'TEORIA-T2B' }, { tipo: 'tarea', parte: 'B', pasos: ['Calcular la zancada'] }] }] };
// An older trabajo, as Trabajos wrote it until today (milestones and steps), one step in a shape of its own.
const viejo = {
  titulo: 'Trabajo viejo', curso: 'SO', resumen: 'Un trabajo de antes.', partes: [{ letra: 'A', resumen: 'VIEJA-PARTE-A' }],
  reglas: { entregables: ['VIEJO-ENTREGABLE'] }, avisos: ['VIEJO-AVISO'],
  hitos: [{ id: 'H0', titulo: 'Leer', pasos: [{ id: 'H0.1', titulo: 'La tabla', parte: 'A' }, { id: 'H0.2', titulo: 'Raro', parte: 'A' }] }],
};
const H0 = { id: 'H0', pasos: [{ id: 'H0.1', teoria: 'VIEJA-TEORIA', tu_turno: ['VIEJO-TU-TURNO'], esperado: 'VIEJO-ESPERADO', comprueba: [{ pregunta: 'VIEJA-COMPRUEBA', respuesta: 'r' }], commit: '[H0.1] VIEJO-COMMIT', reunion: 'VIEJA-REUNION' }, { id: 'H0.2', texto: 'TEXTO-INVENTADO-H0', comprobar: 'COMPROBAR-H0' }] };

try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const e = document.getElementById('email'); const p = document.getElementById('password'); e.value = ${JSON.stringify(email)}; p.value = ${JSON.stringify(password)}; document.getElementById('auth-form').requestSubmit(); return 1;`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1200);
  await B.js(`document.querySelector('dialog.news-window [data-nw-later]')?.click(); localStorage.setItem('studium-lang', 'es'); (await import('/studium/assets/prefs.js')).prefs.set({ lang: 'es' }); (await import('/studium/assets/i18n.js')).setLang('es'); return 1;`);
  // The simulated bridge, paired and ready, answering the whole guide at once.
  await B.js(`const v = await import('/studium/assets/vault.js'); const ai = await import('/studium/assets/ai.js'); await v.set({ ...v.get(), bridge: 'prueba' });
    const raw = JSON.parse(localStorage.getItem('studium-ai') ?? '{}');
    const engines = [{ id: 'claude', name: 'Claude Code', ready: true, models: [{ id: 'claude-sonnet-5-5' }], accounts: [{ id: 'claude-a', email: 'a@prueba.ec', plan: 'pro', ready: true }] }];
    raw.bridge = { at: Date.now(), port: 41799, version: ai.BRIDGE_VERSION, cwd: '', account: 'claude-a', folders: [], engines }; localStorage.setItem('studium-ai', JSON.stringify(raw));
    ai.setDefault('bridge:claude'); ai.setChoice('solution', { provider: 'bridge:claude', model: '', effort: '' }); ai.setWatchTerminal(false);
    window.__runs = []; window.__outputs = ${JSON.stringify({ 'esquema.json': JSON.stringify(esquema), 'T1.json': JSON.stringify(T1), 'T2.json': JSON.stringify(T2) })};
    window.__f0 ??= window.fetch; const J = (o, st = 200) => Promise.resolve(new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } }));
    window.fetch = (u, o) => { const url = String(u); if (!/127\\.0\\.0\\.1:41799/.test(url)) return window.__f0(u, o); const path = new URL(url).pathname;
      if (path === '/v1/hello') return J({ name: 'studium-bridge', version: ai.BRIDGE_VERSION });
      if (path === '/v1/status') return J({ version: ai.BRIDGE_VERSION, cwd: '', engines });
      if (path === '/v1/folders') return J({ folders: [], modes: {} });
      if (path === '/v1/tools') return J({});
      if (path === '/v1/progress') return J({ total: 1, events: [{ kind: 'Write', target: 'salida/T2.json' }] });
      if (path === '/v1/result') return J({ unknown: true });
      if (path === '/v1/run') { window.__runs.push(JSON.parse(o.body)); return new Promise((res) => setTimeout(() => res(new Response(JSON.stringify({ text: 'Listo.', outputs: window.__outputs, model: 'claude-sonnet-5-5', way: 'bridge:claude' }), { status: 200, headers: { 'content-type': 'application/json' } })), 600)); }
      return J({}); };
    await ai.checkBridge?.(); return 1;`);
  // A new trabajo, through the questions.
  await B.js(`location.hash = '#/trabajos'; return 1;`); await W(1200);
  await B.js(`document.querySelector('[data-tj="new"]').click(); return 1;`); await W(600);
  const head = () => B.js(`return [...document.querySelectorAll('#tj-body h1, #tj-body h2')].find((e) => e.offsetParent)?.textContent.trim() ?? ''`);
  const next = async () => { await B.js(`[...document.querySelectorAll('#tj-body button')].find((b) => b.offsetParent && /^Siguiente|Todavía no sabemos/.test(b.textContent.trim()))?.click(); return 1;`); await W(500); };
  await B.js(`const i = document.querySelector('#tj-body .tj-input'); i.value = 'Planificador de procesos'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  for (let i = 0; i < 8 && !/Trae el enunciado/.test(await head()); i += 1) await next();
  await B.js(`[...document.querySelectorAll('#tj-body button')].find((b) => /pegar el texto/.test(b.textContent))?.click(); return 1;`); await W(300);
  await B.js(`const p = document.querySelector('#tj-body textarea'); p.value = 'Implementar stride y lotería en xv6.'; p.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  const seen = [];
  for (let i = 0; i < 14; i += 1) { const h = await head(); seen.push(h); if (/Todo listo/.test(h)) break; await next(); }
  ok('the questions include «¿Tienen que citar el uso de IA?»', seen.some((h) => /citar el uso de IA/.test(h)), seen.join(' | '));
  ok('…and reach «Todo listo»', /Todo listo/.test(seen.at(-1)), seen.at(-1));
  await B.js(`[...document.querySelectorAll('#tj-body button[type=submit]')].find((b) => b.offsetParent)?.click(); return 1;`);
  await B.wait(`window.__runs?.length && document.querySelector('#tjg-body .lb-app')`, 30000).catch(() => {});
  await B.wait(`document.querySelector('#tjg-body #lb-T2 .lb-sec')`, 40000).catch(() => {});
  await W(1500);
  const sys = await B.js(`return window.__runs?.[0]?.system ?? ''`);
  ok('the whole-guide request is the book\'s, for a trabajo (FORMATO B with «tarea» and «commit», parts)', /guía de solución/.test(sys) && /FORMATO B/.test(sys) && /"tarea"/.test(sys) && /"commit"/.test(sys) && /"partes"/.test(sys), `${sys.length} characters`);
  const page = await B.js(`const g = document.querySelector('#tjg-body'); return { book: !!g.querySelector('.lb-app'), topics: [...g.querySelectorAll('.lb-topic')].map((s) => s.id), text: g.innerText }`);
  ok('the trabajo opens in the book, with every topic the AI wrote', page.book && ['lb-T1', 'lb-T2'].every((c) => page.topics.includes(c)), page.topics.join(','));
  ok('…with nothing said missing', !/todavía no está escrito|Faltan/.test(page.text), page.text.match(/(todavía no está escrito|Faltan)[^\n]*/)?.[0] ?? '');
  ok('…its content whole, nothing cut (a text of 9 000 characters)', page.text.includes('TEORIA-T1') && (page.text.match(/x{100,}/)?.[0].length ?? 0) >= 9000, `${page.text.match(/x{100,}/)?.[0].length ?? 0}`);
  ok('…a topic with code blocks inside its text is read whole', page.text.includes('int pass = 0') && page.text.includes('cd /work'));
  ok('…the opening says what is delivered, the warnings, who does what and what is asked', ['ENTREGA-ZIP', 'AVISO-1', 'PARTE-A-RESUMEN', 'PARTE-B-RESUMEN', 'ENTREGABLE-T1'].every((t) => page.text.includes(t)), '');
  ok('…each step says who does it, what to do and what to expect, the commit and the meeting', /Persona A/.test(page.text) && /Persona B/.test(page.text) && page.text.includes('Abrir proc.c') && page.text.includes('ESPERADO-T1') && page.text.includes('[T2.1] el pase') && page.text.includes('REUNION-T2'), '');
  ok('…the end is the defense, then the group (parts to take, progress, the citation); the meeting sits in the step done together', /La defensa/.test(page.text) && page.text.includes('DEFENSA-1') && await B.js(`return !!document.querySelector('#lb-grupo [data-tj="take"]') && !!document.querySelector('#lb-grupo [data-tj="cite"]') && !!document.querySelector('[id="lb-T2.2"] #cap-reunion')`), '');
  await B.shot('01-trabajo-libro');
  const wide = await B.js(`const sc = document.querySelector('#view-trabajo'); const w = sc.clientWidth; const over = [...sc.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > w + 2 && getComputedStyle(e).position !== 'fixed').slice(0, 5).map((e) => (e.id ? '#' + e.id : '') + '.' + String(e.className).split(' ').slice(0, 2).join('.') + ':' + Math.round(e.getBoundingClientRect().right)); return { scroll: sc.scrollWidth - w, over, back: document.querySelector('.lb-back')?.textContent.trim() }`);
  ok('…no sideways scroll, and the way back says «Trabajos»', wide.scroll <= 1 && wide.back === 'Trabajos', JSON.stringify(wide));
  // Taking a part: the group's buttons still work inside the book, and «Solo los míos» shows only that part's steps.
  await B.js(`document.querySelector('#lb-grupo [data-tj="take"][data-part="A"]').click(); return 1;`);
  await B.wait(`/Es la mía/.test(document.querySelector('#lb-grupo')?.innerText ?? '') === false || document.querySelector('[data-es="solo"]')`, 10000).catch(() => {}); await W(1200);
  const took = await B.js(`return { solo: !!document.querySelector('[data-es="solo"]'), mine: document.querySelector('#lb-T1\\\\.1 .lb-parte')?.textContent ?? '' }`);
  ok('«Es la mía» takes part A inside the book, and the step says it is yours', took.solo && /Persona A ·/.test(took.mine), JSON.stringify(took));
  await B.js(`document.getElementById('lb-grupo').scrollIntoView(); return 1;`); await W(400); await B.shot('01b-grupo');
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="solo"][data-v="1"]').click(); return 1;`); await W(800);
  const solo = await B.js(`const v = (id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; }; return { a: v('lb-T2.1'), b: v('lb-T2.2') }`);
  ok('«Solo los míos» hides the steps of part B', solo.a && !solo.b, JSON.stringify(solo));
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('[data-es="solo"][data-v=""]').click(); return 1;`); await W(500);
  // Taking it out, with the citation of AI use at the end (asked when it was created).
  const exported = await B.js(`let got = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { got = b; return orig.call(URL, b); }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
    document.querySelector('.lb-more').open = true; document.querySelector('[data-es="export-html"]')?.click();
    for (let i = 0; i < 50 && !got; i += 1) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click; const t = got ? await got.text() : '';
    return { size: t.length, theory: t.includes('TEORIA-T2'), cite: t.includes('Uso de inteligencia artificial'), buttons: (t.match(/<button/g) || []).length };`);
  ok('«Descargar en HTML» has the guide and, as asked, the citation of AI use, without buttons', exported.size > 20000 && exported.theory && exported.cite && exported.buttons === 0, JSON.stringify(exported));
  // An older trabajo opens in the same book, with what each person did kept.
  const old = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js');
    const u = auth.currentUser.uid; const pack = async (v) => F.Bytes.fromUint8Array(await gzip(JSON.stringify(v)));
    const ref = F.doc(F.collection(db, 'trabajos')); const code = 'c'.repeat(32); const b = F.writeBatch(db);
    b.set(ref, { title: 'Trabajo viejo', course: 'SO', group: '', deadline: '', prefs: {}, parts: 1, owner: u, code, statement: F.Bytes.fromUint8Array(await gzip('x')), outline: await pack(${JSON.stringify(viejo)}), encoding: 'gzip', created: F.serverTimestamp(), updated: F.serverTimestamp() });
    b.set(F.doc(db, 'trabajos', ref.id, 'miembros', u), { name: 'Yo', code, joined: F.serverTimestamp() }); await b.commit();
    await F.setDoc(F.doc(db, 'trabajos', ref.id, 'hitos', 'H0'), { data: await pack(${JSON.stringify(H0)}), encoding: 'gzip', by: u, updated: F.serverTimestamp() });
    const mine = await F.getDoc(F.doc(db, 'misTrabajos', u)); await F.setDoc(F.doc(db, 'misTrabajos', u), { ids: [...(mine.exists() ? mine.data().ids : []), ref.id].slice(-60), updated: F.serverTimestamp() });
    return ref.id;`);
  await B.js(`location.hash = '#/trabajos/${old}'; return 1;`);
  await B.wait(`/VIEJA-TEORIA/.test(document.querySelector('#tjg-body')?.innerText ?? '')`, 20000).catch(() => {}); await W(800);
  const vt = await B.js(`return document.querySelector('#tjg-body')?.innerText ?? ''`);
  ok('an older trabajo opens in the book, with what to do, what to expect, the checks, the commit and the meeting', ['VIEJA-TEORIA', 'VIEJO-TU-TURNO', 'VIEJO-ESPERADO', 'VIEJA-COMPRUEBA', 'VIEJO-COMMIT', 'VIEJA-REUNION'].every((t) => vt.includes(t)) && !!(await B.js(`return document.querySelector('#tjg-body .lb-app')`)), ['VIEJA-TEORIA', 'VIEJO-TU-TURNO', 'VIEJO-ESPERADO', 'VIEJA-COMPRUEBA', 'VIEJO-COMMIT', 'VIEJA-REUNION'].filter((t) => !vt.includes(t)).join(','));
  ok('…its rules and parts at the opening, and a step in a shape of its own keeps its text', ['VIEJO-ENTREGABLE', 'VIEJO-AVISO', 'VIEJA-PARTE-A', 'TEXTO-INVENTADO-H0', 'COMPROBAR-H0'].every((t) => vt.includes(t)), ['VIEJO-ENTREGABLE', 'VIEJO-AVISO', 'VIEJA-PARTE-A', 'TEXTO-INVENTADO-H0', 'COMPROBAR-H0'].filter((t) => !vt.includes(t)).join(','));
  await B.shot('02-trabajo-viejo');
  const ex = B.logs.filter((l) => /EXCEPTION/.test(l));
  ok('no exceptions on the page', !ex.length, ex.join(' | '));
} catch (e) {
  ok('ran to the end', false, e.message);
} finally {
  console.log(results.join('\n'));
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
