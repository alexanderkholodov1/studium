// Usage: node tools/e2e/lag.mjs <account.json> <folder for the report> [port of the page, 5191] [--idle <seconds, 120>]
// Needs: the emulators, node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// The lag, measured (plan §1: «measure before touching anything»), in headless Chrome at 1463×746, at full speed and
// with the CPU slowed four times (a phone-class CPU): for the landing, Inicio, Estudiar, Comunidad and the Grafo, the
// time until the page is usable, frames per second while scrolling (the Grafo: while it animates), the long tasks
// (over 50 ms) and the JavaScript memory; then the memory of Inicio left open, to see whether it grows.
// Headless Chrome draws without the GPU of a real laptop, so frames are pessimistic: compare runs with each other, not
// with 60. Writes lag-<date>.json and prints a table.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { open } from './cdp.mjs';

const args = process.argv.slice(2);
const [ACCOUNT, OUT, PORT = '5191'] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--idle');
const IDLE = Number(args[args.indexOf('--idle') + 1]) || 120;
mkdirSync(OUT, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const APP = `http://localhost:${PORT}/studium/`;
const W = (ms) => new Promise((r) => setTimeout(r, ms));

// In the page: long tasks from now on, and a measured scroll (or, where nothing scrolls, frames while it animates).
const OBSERVE = `window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch {} return 1;`;
const SCROLL = (ms, scroll) => `const sc = [document.scrollingElement, ...document.querySelectorAll('main:not([hidden]), main:not([hidden]) *')].find((e) => e && e.scrollHeight - e.clientHeight > 400 && getComputedStyle(e).overflowY !== 'hidden') ?? document.scrollingElement;
  const max = sc.scrollHeight - sc.clientHeight; const frames = []; const t0 = performance.now(); let last = t0;
  window.__lt = [];
  await new Promise((done) => { const step = (t) => { frames.push(t - last); last = t; const k = (t - t0) / ${ms}; if (${scroll}) { const y = k < .5 ? k * 2 : 2 - k * 2; sc.scrollTop = Math.round(max * Math.min(1, y)); } if (t - t0 < ${ms}) requestAnimationFrame(step); else done(); }; requestAnimationFrame(step); });
  frames.shift(); frames.sort((a, b) => a - b);
  const p = (q) => frames[Math.min(frames.length - 1, Math.floor(frames.length * q))] ?? 0;
  return { fps: Math.round(frames.length / (${ms} / 1000)), p50: Math.round(p(.5)), p95: Math.round(p(.95)), janky: frames.filter((f) => f > 50).length, long: window.__lt.length, longMs: Math.round(window.__lt.reduce((a, b) => a + b, 0)), scrolled: max, heap: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) };`;

async function signIn(B) {
  await B.go(`${APP}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; (pw.form ?? document.querySelector('form')).requestSubmit(); return 1;`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 30000);
  await B.js(`sessionStorage.setItem('studium-onboarded', '1'); const { prefs } = await import('/studium/assets/prefs.js'); const { shownVersion } = await import('/studium/assets/news.js'); prefs.set({ lang: 'es', newsSeen: shownVersion() }); return 1;`);
}

const PAGES = [
  { name: 'Landing', hash: '#/', ready: `document.querySelector('#view-landing:not([hidden]) .hero2')`, out: true, scroll: true },
  { name: 'Inicio', hash: '#/inicio', ready: `document.querySelector('#view-home:not([hidden])')`, scroll: true },
  { name: 'Estudiar', hash: '#/estudiar', ready: `document.querySelector('#view-estudio:not([hidden]) #eg-body > :not(.status)')`, scroll: true },
  { name: 'Comunidad', hash: '#/comunidad', ready: `document.querySelector('#gr-panel h2')`, scroll: true },
  { name: 'Grafo', hash: '#/grafo', ready: `document.querySelector('#view-map:not([hidden]) canvas')`, scroll: false },
];

const report = { at: new Date().toISOString(), idle: IDLE, runs: [] };
for (const rate of [1, 4]) {
  const B = await open({ port: 9350 + rate, shots: OUT });
  try {
    await B.send('Emulation.setCPUThrottlingRate', { rate });
    for (const pg of PAGES.filter((x) => x.out)) {
      const t0 = Date.now();
      await B.go(`${APP}${pg.hash}`);
      await B.wait(pg.ready, 60000);
      const usable = Date.now() - t0;
      await W(1500);
      await B.js(OBSERVE);
      const m = await B.js(SCROLL(5000, pg.scroll));
      report.runs.push({ rate, page: pg.name, usable, ...m });
      console.log(`${rate}x ${pg.name}: usable ${usable} ms`, m);
    }
    await B.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await signIn(B);
    await B.send('Emulation.setCPUThrottlingRate', { rate });
    for (const pg of PAGES.filter((x) => !x.out)) {
      const t0 = Date.now();
      await B.js(`location.hash = ${JSON.stringify(pg.hash)}; return 1;`);
      await B.wait(pg.ready, 60000);
      const usable = Date.now() - t0;
      await W(2000);
      await B.js(OBSERVE);
      const m = await B.js(SCROLL(5000, pg.scroll));
      report.runs.push({ rate, page: pg.name, usable, ...m });
      console.log(`${rate}x ${pg.name}: usable ${usable} ms`, m);
    }
    // Inicio left open: does the memory grow?
    if (rate === 1) {
      await B.js(`location.hash = '#/inicio'; return 1;`); await W(3000);
      await B.send('HeapProfiler.collectGarbage').catch(() => {});
      const before = await B.js(`return Math.round(performance.memory.usedJSHeapSize / 1048576)`);
      await W(IDLE * 1000);
      await B.send('HeapProfiler.collectGarbage').catch(() => {});
      const after = await B.js(`return Math.round(performance.memory.usedJSHeapSize / 1048576)`);
      report.memory = { page: 'Inicio', seconds: IDLE, beforeMB: before, afterMB: after };
      console.log(`Inicio open ${IDLE} s: ${before} MB → ${after} MB`);
    }
    report.errors = [...(report.errors ?? []), ...B.logs.filter((l) => /EXCEPTION/.test(l)).slice(0, 10)];
  } finally { await B.close(); }
}
const file = path.join(OUT, `lag-${report.at.slice(0, 16).replace(/[:T]/g, '-')}.json`);
writeFileSync(file, JSON.stringify(report, null, 2));
console.log('\npage        cpu  usable  fps  p50  p95  >50ms  long  longMs  heapMB');
for (const r of report.runs) console.log(`${r.page.padEnd(11)} ${String(r.rate).padStart(2)}x ${String(r.usable).padStart(7)} ${String(r.fps).padStart(4)} ${String(r.p50).padStart(4)} ${String(r.p95).padStart(4)} ${String(r.janky).padStart(6)} ${String(r.long).padStart(5)} ${String(r.longMs).padStart(7)} ${String(r.heap).padStart(7)}`);
console.log(`\n${file}`);
process.exit(0);
