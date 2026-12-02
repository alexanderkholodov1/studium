// Usage: node tools/e2e/i18n-audit.mjs <account.json> <folder for the report> [port of the page, 5191]
// Needs: the emulators, node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs.
// English, checked (plan: «translation comes last»): with the page in English, every section is opened and every text
// and label still in Spanish is listed (the dictionary, en.js, and its patterns had nothing for it). Course names,
// professors, guides and what people wrote are data and stay as written; this lists what the interface says.
// Writes i18n-missing.json (text → the sections where it showed) and prints how many per section.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { open } from './cdp.mjs';

const [, , ACCOUNT, OUT, PORT = '5191'] = process.argv;
mkdirSync(OUT, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const APP = `http://localhost:${PORT}/studium/`;
const W = (ms) => new Promise((r) => setTimeout(r, ms));

// In the page: the visible texts and labels that look Spanish and are not translated.
const COLLECT = `const { t } = await import('/studium/assets/i18n.js');
  const SKIP = 'script, style, textarea, code, pre, iframe, .no-i18n, #guide-frame, #preview-frame, #edit-preview, [hidden], .lb-book, .tjg-app .wrap';
  const spanish = (s) => /[áéíóúñ¿¡]/i.test(s) || /\\b(de|la|el|los|las|tu|tus|para|con|una|un|que|por|del|sin|más|aquí|esto|cada|ya|no|sí)\\b/i.test(s);
  const out = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const s = n.nodeValue.trim().replace(/\\s+/g, ' ');
    if (s.length < 2 || !/[a-záéíóúñ]{2}/i.test(s) || n.parentElement?.closest(SKIP) || !n.parentElement?.offsetParent && getComputedStyle(n.parentElement).position !== 'fixed') continue;
    if (spanish(s)) out.add(s.slice(0, 200));
  }
  for (const el of document.querySelectorAll('[placeholder], [title], [aria-label]')) {
    if (el.closest(SKIP) || !el.offsetParent) continue;
    for (const a of ['placeholder', 'title', 'aria-label']) { const s = (el.getAttribute(a) ?? '').trim(); if (s && spanish(s)) out.add(s.slice(0, 200)); }
  }
  return [...out];`;

const ROUTES = ['#/inicio', '#/horario', '#/malla', '#/guia-estudiante', '#/estudiar', '#/estudiar/escritorio', '#/guias', '#/trabajos', '#/grafo', '#/grafo/documentos', '#/clases', '#/comunidad', '#/ajustes', '#/novedades', '#/como-funciona', '#/acerca', '#/fuentes'];
const B = await open({ port: 9370, shots: OUT });
const missing = new Map();
const add = (route, list) => { for (const s of list) { if (!missing.has(s)) missing.set(s, []); missing.get(s).push(route); } };
const counts = {};
try {
  // Signed out: the landing and the sign-in, in English.
  await B.go(`${APP}#/`);
  await B.wait(`document.querySelector('#view-landing:not([hidden]) .hero2')`, 30000);
  await B.js(`localStorage.setItem('studium-lang', 'en'); const { setLang } = await import('/studium/assets/i18n.js'); setLang('en'); return 1;`);
  for (const r of ['#/', '#/entrar']) {
    await B.js(`location.hash = ${JSON.stringify(r)}; return 1;`); await W(2500);
    const l = await B.js(COLLECT); add(`out ${r}`, l); counts[`out ${r}`] = l.length;
  }
  await B.go(`${APP}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; (pw.form ?? document.querySelector('form')).requestSubmit(); return 1;`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 30000);
  await B.js(`sessionStorage.setItem('studium-onboarded', '1'); const { prefs } = await import('/studium/assets/prefs.js'); const { shownVersion } = await import('/studium/assets/news.js'); prefs.set({ lang: 'en', newsSeen: shownVersion() }); const { setLang } = await import('/studium/assets/i18n.js'); setLang('en'); return 1;`);
  for (const r of ROUTES) {
    await B.js(`location.hash = ${JSON.stringify(r)}; return 1;`); await W(3000);
    const l = await B.js(COLLECT); add(r, l); counts[r] = l.length;
  }
  // The study guide's questions, a few steps in.
  await B.js(`location.hash = '#/estudiar/guia'; return 1;`); await W(3000);
  for (let i = 0; i < 6; i += 1) {
    const l = await B.js(COLLECT); add('#/estudiar/guia', l); counts['#/estudiar/guia'] = (counts['#/estudiar/guia'] ?? 0) + l.length;
    await B.js(`const i = document.querySelector('#eg-body input[name="course"], #eg-body input[name="v"]'); if (i && !i.value) { i.value = 'Física I'; i.dispatchEvent(new Event('input', { bubbles: true })); } [...document.querySelectorAll('#eg-body button')].find((b) => /Siguiente|Next/.test(b.textContent))?.click(); return 1;`);
    await W(900);
  }
} finally {
  const list = Object.fromEntries([...missing].sort((a, b) => b[1].length - a[1].length));
  writeFileSync(path.join(OUT, 'i18n-missing.json'), JSON.stringify(list, null, 1));
  console.log(counts);
  console.log(`${missing.size} texts still in Spanish → ${path.join(OUT, 'i18n-missing.json')}`);
  await B.close();
  process.exit(0);
}
