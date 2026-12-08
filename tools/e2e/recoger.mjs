// Usage: node tools/e2e/recoger.mjs <account.json> <folder for screenshots> <a course folder's .studium> [port, 5191]
// Needs: the emulators (auth, firestore), node tools/dev.mjs --port <port> --emulators, node tools/seed-emulators.mjs,
// and a real «.studium» folder left by the bridge with at least two runs of one guide (each run-*/salida with
// esquema.json and T*.json, and .studium-run.json beside it). Nothing in it is changed: its files are copied into the
// test browser's own private folder (OPFS), a real folder the browser keeps between visits, as it keeps his.
// «Recoger lo que hizo tu IA», as he uses it (his rule, 2026-12-08): the guide holds an older version; pressing the
// button asks for the folder once, reads it and applies the newest run of this guide (not the bridge's copy, not another
// guide's run); pressed again with nothing new it saves nothing; a file he edits is applied on the next press; after
// a reload the folder is remembered; «Deshacer el último cambio» goes back.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, STUDIUM, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const { email, password } = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;

// The runs of the real folder, oldest first by their newest file (as the page will order them).
const runs = readdirSync(STUDIUM).filter((n) => n.startsWith('run-') && existsSync(path.join(STUDIUM, n, 'salida'))).map((n) => {
  const out = path.join(STUDIUM, n, 'salida');
  const names = readdirSync(out);
  const files = Object.fromEntries(names.filter((x) => x !== 'LISTO').map((x) => [x, readFileSync(path.join(out, x), 'utf8')]));
  const meta = existsSync(path.join(STUDIUM, n, '.studium-run.json')) ? readFileSync(path.join(STUDIUM, n, '.studium-run.json'), 'utf8') : '';
  return { name: n, files, listo: names.includes('LISTO'), meta, newest: Math.max(...names.map((x) => statSync(path.join(out, x)).mtimeMs)) };
}).sort((a, b) => a.newest - b.newest);
const withOutline = runs.filter((r) => r.files['esquema.json']);
const older = withOutline[0];
const newest = runs.at(-1);
if (!older || !newest.files['esquema.json'] || older === newest) throw new Error('The folder needs an older run with esquema.json and a newer one with esquema.json.');
const title = JSON.parse(newest.meta || '{}').label?.match(/«(.+)»/)?.[1] ?? 'Examen final';
const J = (s) => JSON.parse(String(s).replace(/^\uFEFF/, ''));
// A block title only the newest run has: seen on the page once it is applied.
const titled = (x, acc = []) => { if (x && typeof x === 'object') { if (typeof x.titulo === 'string') acc.push(x); for (const v of Object.values(x)) titled(v, acc); } return acc; };
const titlesOf = (files) => Object.entries(files).filter(([n]) => /^T\d+\.json$/.test(n)).flatMap(([, t]) => titled(J(t)).map((b) => b.titulo));
const oldText = Object.values(older.files).join(' ');
const fresh = titlesOf(newest.files).find((t) => t.length > 12 && t.length < 90 && !oldText.includes(t) && !/[*$`_<>\\]/.test(t));
if (!fresh) throw new Error('The newest run has no block title the older one lacks.');

const B = await open({ shots: SHOTS });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const pageText = () => B.js(`return document.querySelector('.lb-app')?.innerText ?? ''`);
const panel = () => B.js(`return document.querySelector('.lb-collectpanel [data-folder]')?.innerText ?? ''`);
const versions = (gid) => B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); return (await F.getDocs(F.collection(db, 'trabajos', ${JSON.stringify(gid)}, 'versiones'))).size;`).catch(() => -1);
// The test's own picker: the browser's private folder, a real directory handle; it counts how often it is asked.
const STUB = `window.__picks = 0; window.showDirectoryPicker = async () => { window.__picks += 1; return (await navigator.storage.getDirectory()).getDirectoryHandle('Machine Learning'); }; window.__picksKept = Number(sessionStorage.getItem('picks') || 0);`;
try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await W(2500);
  await B.js(`localStorage.setItem('studium-lang', 'es'); localStorage.removeItem('studium-lb-recogido'); indexedDB.deleteDatabase('studium-carpetas'); return 1;`);

  // His folder, copied into the browser's private folder: oldest run first, so each file's time follows the real order.
  const write = async (dir, name, text) => B.js(`const root = await navigator.storage.getDirectory(); let d = root; for (const p of ${JSON.stringify(dir.split('/'))}) d = await d.getDirectoryHandle(p, { create: true }); const w = await (await d.getFileHandle(${JSON.stringify(name)}, { create: true })).createWritable(); await w.write(${JSON.stringify(text)}); await w.close(); return 1;`);
  await B.js(`const root = await navigator.storage.getDirectory(); await root.removeEntry('Machine Learning', { recursive: true }).catch(() => {}); return 1;`);
  for (const r of runs) {
    const dir = `Machine Learning/.studium/${r.name}`;
    if (r.meta) await write(dir, '.studium-run.json', r.meta);
    for (const [n, t] of Object.entries(r.files)) await write(`${dir}/salida`, n, t);
    if (r.listo) await write(`${dir}/salida`, 'LISTO', '');
    await W(1100); // a later run has later files
  }
  // Another guide's run, newer than all: never applied to this one.
  await write('Machine Learning/.studium/run-otra/salida', 'esquema.json', JSON.stringify({ ...J(newest.files['esquema.json']), titulo: 'Otra guía' }));
  await write('Machine Learning/.studium/run-otra', '.studium-run.json', JSON.stringify({ id: 'rotra', label: 'Guía completa de «Otra guía»' }));
  // A file in the course folder itself, as there are many: never read.
  await write('Machine Learning', 'Clase 1.txt', 'apuntes');

  // The guide, as it was before: the older run's outline and topics.
  const chapters = Object.fromEntries(Object.entries(older.files).filter(([n]) => /^T\d+\.json$/.test(n)).map(([n, t]) => [n.slice(0, -5), J(t)]));
  const gid = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js');
    const L = await import('/studium/assets/estudio-libro.js');
    const u = auth.currentUser.uid; const pack = async (v) => F.Bytes.fromUint8Array(await gzip(JSON.stringify(v)));
    const o = L.cleanOutline(${JSON.stringify(J(older.files['esquema.json']))});
    const ref = F.doc(F.collection(db, 'trabajos')); const code = 'c'.repeat(32);
    const b = F.writeBatch(db);
    b.set(ref, { title: ${JSON.stringify(title)}, course: 'Machine Learning', group: '', prefs: { kind: 'estudio' }, parts: 1, owner: u, code, statement: F.Bytes.fromUint8Array(await gzip('Material.')), outline: await pack(o), encoding: 'gzip', created: F.serverTimestamp(), updated: F.serverTimestamp() });
    b.set(F.doc(db, 'trabajos', ref.id, 'miembros', u), { name: 'Prueba', code, joined: F.serverTimestamp() });
    await b.commit();
    const ch = ${JSON.stringify(chapters)};
    for (const [id, raw] of Object.entries(ch)) { const def = o.temas.find((t) => t.id === id); if (def) await F.setDoc(F.doc(db, 'trabajos', ref.id, 'hitos', id), { data: await pack(L.cleanTopic(raw, def)), encoding: 'gzip', by: u, updated: F.serverTimestamp() }); }
    const mine = await F.getDoc(F.doc(db, 'misTrabajos', u)); await F.setDoc(F.doc(db, 'misTrabajos', u), { ids: [...(mine.exists() ? mine.data().ids : []), ref.id].slice(-60), updated: F.serverTimestamp() });
    return ref.id;`);
  ok('the guide is created with the older run', !!gid, `«${title}», ${Object.keys(chapters).length} topics`);

  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-top')`, 30000);
  await W(1500);
  await B.js(STUB);
  ok('before: the guide does not have the newest text', !(await pageText()).includes(fresh), fresh);

  // 1. «Pedir un cambio a tu IA» shows the button; pressing it asks for the folder and applies the newest run.
  await B.js(`document.querySelector('.lb-app [data-es="ask-open"]').click(); return 1;`);
  await W(600);
  const line = await B.js(`const b = document.querySelector('.lb-askpanel:not([hidden]) [data-es="collect-open"]'); return b ? b.offsetParent !== null && b.textContent : ''`);
  ok('«Pedir un cambio a tu IA» shows «Recoger lo que hizo tu IA»', line === 'Recoger lo que hizo tu IA', String(line));
  await B.js(`document.querySelector('.lb-askpanel [data-es="collect-open"]').click(); return 1;`);
  await B.wait(`/Aplicado lo más reciente|No se pudo|No pude|no hay nada/.test(document.querySelector('.lb-collectpanel [data-folder]')?.innerText ?? '')`, 30000).catch(() => {});
  await W(800);
  const p1 = await panel();
  ok('the folder is asked once and the newest run is applied', /Aplicado lo más reciente/.test(p1) && (await B.js('return window.__picks')) === 1, p1.replace(/\s+/g, ' ').slice(0, 260));
  ok('the panel names the newest run (its request and time) and where it is', p1.includes(title) && p1.includes(newest.name), '');
  ok('the guide now shows the newest text', (await pageText()).includes(fresh), fresh);
  ok('another guide\'s newer run was not applied', !(await pageText()).includes('Otra guía') || (await B.js(`return document.querySelector('.lb-app h1')?.textContent ?? ''`)) !== 'Otra guía');
  const v1 = await versions(gid);
  await B.shot('01-aplicado');

  // 2. Pressed again from ⋯ with nothing new: nothing is saved, the folder is not asked again.
  await B.js(`document.querySelector('[data-es="collect-close"]')?.click(); document.querySelector('.lb-more summary').click(); return 1;`);
  await W(400);
  await B.js(`document.querySelector('.lb-menu [data-es="collect-open"]').click(); return 1;`);
  await B.wait(`/ya tiene lo más reciente|Aplicado/.test(document.querySelector('.lb-collectpanel [data-folder]')?.innerText ?? '')`, 20000).catch(() => {});
  const p2 = await panel();
  ok('⋯ → «Recoger lo que hizo tu IA…» again: «ya tiene lo más reciente», nothing saved', /ya tiene lo más reciente/.test(p2) && (await versions(gid)) === v1 && (await B.js('return window.__picks')) === 1, `${p2.replace(/\s+/g, ' ').slice(0, 160)} · versions ${v1}`);

  // 3. He edits a file of the newest run: the next press applies his edit.
  const t1 = J(newest.files['T1.json']);
  const mark = 'Sección editada a mano para la prueba';
  titled(t1.secciones)[0].titulo = mark;
  await write(`Machine Learning/.studium/${newest.name}/salida`, 'T1.json', JSON.stringify(t1));
  await B.js(`document.querySelector('.lb-collectpanel [data-es="collect-open"], .lb-collectpanel [data-es="collect-change"]') ; document.querySelector('[data-es="collect-close"]')?.click(); document.querySelector('.lb-more summary').click(); return 1;`);
  await W(400);
  await B.js(`document.querySelector('.lb-menu [data-es="collect-open"]').click(); return 1;`);
  await B.wait(`/Aplicado lo más reciente/.test(document.querySelector('.lb-collectpanel [data-folder]')?.innerText ?? '')`, 20000).catch(() => {});
  await W(600);
  ok('a file he edited is applied on the next press', (await pageText()).includes(mark) && (await versions(gid)) === v1 + 1, `versions ${await versions(gid)}`);

  // 4. After a reload, the folder is remembered: the button reads it again without asking.
  await B.go(`${BASE}#/estudio/${gid}`);
  await B.wait(`document.querySelector('.lb-app .lb-top')`, 30000);
  await W(1500);
  await B.js(STUB);
  await B.js(`document.querySelector('.lb-more summary').click(); return 1;`);
  await W(300);
  await B.js(`document.querySelector('.lb-menu [data-es="collect-open"]').click(); return 1;`);
  const t4 = Date.now();
  await B.wait(`/ya tiene lo más reciente|Aplicado|Para recoger|No pude/.test(document.querySelector('.lb-collectpanel [data-folder]')?.innerText ?? '')`, 90000).catch(() => {});
  const p4 = `${await panel()} (${Date.now() - t4} ms)`;
  ok('after a reload the folder is remembered (not asked) and nothing new is applied', /ya tiene lo más reciente/.test(p4) && (await B.js('return window.__picks')) === 0, p4.replace(/\s+/g, ' ').slice(0, 160));

  // 5. «Elegir otra carpeta» asks again.
  await B.js(`document.querySelector('.lb-collectpanel [data-es="collect-change"]').click(); return 1;`);
  await W(1500);
  ok('«Elegir otra carpeta» asks for the folder', (await B.js('return window.__picks')) === 1);

  // 6. «Deshacer el último cambio» goes back to the version before his edit.
  await B.js(`document.querySelector('[data-es="collect-close"]')?.click(); document.querySelector('.lb-more summary').click(); return 1;`);
  await W(300);
  await B.js(`document.querySelector('.lb-menu [data-es="undo"]').click(); return 1;`);
  await W(3000);
  const after = await pageText();
  ok('«Deshacer el último cambio» undoes the last one collected', !after.includes(mark) && after.includes(fresh));
  await B.shot('02-deshecho');
} catch (e) {
  ok('ran to the end', false, e.message);
  await B.shot('99-error').catch(() => {});
} finally {
  await B.js(`const root = await navigator.storage.getDirectory(); await root.removeEntry('Machine Learning', { recursive: true }).catch(() => {}); return 1;`).catch(() => {});
  console.log(results.join('\n'));
  console.log(B.logs.filter((l) => !/favicon|ERR_CONNECTION_REFUSED|41730/.test(l)).slice(0, 12).join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('ok')).length} of ${results.length} passed`);
  await B.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
