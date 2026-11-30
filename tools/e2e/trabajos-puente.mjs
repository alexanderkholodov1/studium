// Usage: node tools/e2e/trabajos-puente.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// A trabajo written whole through the bridge (his report, 2026-11-30: «Faltan 5 capítulos por escribir» when the AI had
// written them all, because the prompt reached it with its chapter format empty). Here a simulated bridge, inside the
// page, answers the whole-guide request with the outline and three chapters, one of them in the shape an AI used
// when it got no format; the guide must show every chapter, with its content, and never «Faltan».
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

const esquema = {
  titulo: 'Planificador de procesos', curso: 'Sistemas Operativos', resumen: 'Dos políticas de planificación en xv6.',
  hitos: [
    { id: 'H0', titulo: 'Leer xv6', pasos: [{ id: 'H0.1', titulo: 'La tabla de procesos', parte: 'A' }] },
    { id: 'H1', titulo: 'Stride', pasos: [{ id: 'H1.1', titulo: 'El pase', parte: 'A' }, { id: 'H1.2', titulo: 'La zancada', parte: 'B' }] },
    { id: 'H2', titulo: 'Lotería', pasos: [{ id: 'H2.1', titulo: 'Los boletos', parte: 'B' }] },
  ],
};
const H0 = { id: 'H0', pasos: [{ id: 'H0.1', objetivo: 'Ubicar la tabla de procesos', clave: 'CLAVE-H0', teoria: 'TEORIA-H0 ' + 'x'.repeat(9000), tu_turno: ['Abrir proc.c'], comprueba: [{ pregunta: '¿Dónde está?', respuesta: 'En proc.c' }], defensa: [] }] };
// Code blocks inside its strings (his chapters of 2026-11-30 broke on «```c»): the chapter must still be read.
const H1 = { id: 'H1', pasos: [{ id: 'H1.1', objetivo: 'Sumar el pase', teoria: 'TEORIA-H1\n\n```c\nint pass = 0;\n```\n\nY en la terminal:\n```\ncd /work\n```', tu_turno: ['Editar sched'] }, { id: 'H1.2', objetivo: 'La zancada', teoria: 'TEORIA-H1B', tu_turno: ['Calcular'] }] };
// The shape an AI made up when it got no chapter format: its content must survive.
const H2 = { id: 'H2', pasos: [{ id: 'H2.1', titulo: 'Los boletos', parte: 'B', texto: 'TEXTO-INVENTADO-H2', comprobar: 'COMPROBAR-H2' }] };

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
    window.__runs = []; window.__outputs = ${JSON.stringify({ 'esquema.json': JSON.stringify(esquema), 'H0.json': JSON.stringify(H0), 'H1.json': JSON.stringify(H1), 'H2.json': JSON.stringify(H2) })};
    window.__f0 ??= window.fetch; const J = (o, st = 200) => Promise.resolve(new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } }));
    window.fetch = (u, o) => { const url = String(u); if (!/127\\.0\\.0\\.1:41799/.test(url)) return window.__f0(u, o); const path = new URL(url).pathname;
      if (path === '/v1/hello') return J({ name: 'studium-bridge', version: ai.BRIDGE_VERSION });
      if (path === '/v1/status') return J({ version: ai.BRIDGE_VERSION, cwd: '', engines });
      if (path === '/v1/folders') return J({ folders: [], modes: {} });
      if (path === '/v1/tools') return J({});
      if (path === '/v1/progress') return J({ total: 1, events: [{ kind: 'Write', target: 'salida/H2.json' }] });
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
  await next(); await next();
  await B.js(`[...document.querySelectorAll('#tj-body button')].find((b) => /pegar el texto/.test(b.textContent))?.click(); return 1;`); await W(300);
  await B.js(`const p = document.querySelector('#tj-body textarea'); p.value = 'Implementar stride y lotería en xv6.'; p.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  const seen = [];
  for (let i = 0; i < 14; i += 1) { const h = await head(); seen.push(h); if (/Todo listo/.test(h)) break; await next(); }
  ok('the questions include «¿Tienen que citar el uso de IA?»', seen.some((h) => /citar el uso de IA/.test(h)), seen.join(' | '));
  ok('…and reach «Todo listo»', /Todo listo/.test(seen.at(-1)), seen.at(-1));
  await B.js(`[...document.querySelectorAll('#tj-body button[type=submit]')].find((b) => b.offsetParent)?.click(); return 1;`);
  await B.wait(`window.__runs?.length && document.querySelector('#tjg-body .tjg-app')`, 30000).catch(() => {});
  await B.wait(`document.querySelectorAll('#tjg-body [id^="cap-H"]').length >= 3 || /Faltan/.test(document.querySelector('#tjg-body')?.innerText ?? '')`, 30000).catch(() => {});
  await W(1500);
  const sys = await B.js(`return window.__runs?.[0]?.system ?? ''`);
  const fmtB = sys.slice(sys.indexOf('FORMATO B'));
  ok('the whole-guide request carries the chapter format (FORMATO B with each field)', ['"objetivo"', '"tu_turno"', '"comprueba"'].every((k) => fmtB.includes(k)), `${fmtB.length} characters`);
  const page = await B.js(`const g = document.querySelector('#tjg-body'); return { caps: [...g.querySelectorAll('[id^="cap-H"]')].map((s) => s.id), text: g.innerText }`);
  ok('every chapter the AI wrote is in the guide', ['cap-H0', 'cap-H1', 'cap-H2'].every((c) => page.caps.includes(c)), page.caps.join(','));
  ok('…with nothing said missing', !/Faltan|Falta un capítulo/.test(page.text), page.text.match(/Falta[^\n]*/)?.[0] ?? '');
  ok('…its content whole, nothing cut (a theory of 9 000 characters)', page.text.includes('TEORIA-H0') && (page.text.match(/x{100,}/)?.[0].length ?? 0) >= 9000, `${page.text.match(/x{100,}/)?.[0].length ?? 0}`);
  ok('…a chapter with code blocks inside its text is read whole', page.text.includes('int pass = 0') && page.text.includes('cd /work'));
  ok('…and a chapter written in another shape keeps its text and what to check', page.text.includes('TEXTO-INVENTADO-H2') && page.text.includes('COMPROBAR-H2'));
  // Taking it out, with the citation of AI use at the end (asked when it was created).
  const exported = await B.js(`let got = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { got = b; return orig.call(URL, b); }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () {};
    document.querySelector('.tj-export')?.setAttribute('open', ''); document.querySelector('[data-tj="export-html"]')?.click();
    for (let i = 0; i < 50 && !got; i += 1) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click; const t = got ? await got.text() : '';
    return { size: t.length, theory: t.includes('TEORIA-H1'), cite: t.includes('Uso de inteligencia artificial'), buttons: (t.match(/<button/g) || []).length };`);
  ok('«Exportar» → «En HTML» has the guide and, as asked, the citation of AI use, without buttons', exported.size > 20000 && exported.theory && exported.cite && exported.buttons === 0, JSON.stringify(exported));
  await B.shot('01-trabajo-completo');
  // «Recoger lo que escribió tu IA»: the guide's own answer first, with what it brings by chapter title.
  await B.js(`[...document.querySelectorAll('button')].find((b) => /Pedir un cambio a tu IA/.test(b.textContent))?.click(); await new Promise((r) => setTimeout(r, 600)); document.querySelectorAll('details.tj-more').forEach((d) => { d.open = true; }); document.querySelector('[data-tj="collect-open"]')?.click(); return 1;`);
  await B.wait(`document.querySelector('.tj-collectitems li')`, 15000).catch(() => {});
  const col = await B.js(`const li = document.querySelector('.tj-collectitems li'); return li ? { ours: li.classList.contains('ours'), prev: li.querySelector('.tj-collectprev')?.textContent ?? '' } : null`);
  ok('«Recoger» lists the answer of this guide first, with a preview by chapter title', col?.ours && /Stride|Lotería|Leer xv6/.test(col.prev), JSON.stringify(col));
  const ex = B.logs.filter((l) => /EXCEPTION/.test(l));
  ok('no exceptions on the page', !ex.length, ex.join(' | '));
} catch (e) {
  ok('ran to the end', false, e.message);
} finally {
  console.log(results.join('\n'));
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
