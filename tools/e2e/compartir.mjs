// Usage: node tools/e2e/compartir.mjs <account.json> <account-2.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators, node tools/dev.mjs --port <port> --emulators, and two members (node tools/seed-emulators.mjs <file>).
// Sharing a study guide (his report, 2026-11-29: he shared a guide «para todos» and his friend got «Esa guía no existe»;
// the button was hard to find; the ⋯ of the list should set who sees it too): the owner shares from a visible button,
// copies the link; another account opens it (read only) and finds it among the others' guides; a change the owner saves
// reaches the copy; the list's ⋯ sets who sees it; made private, the friend no longer reads it.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, ACCOUNT2, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const A = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B2 = JSON.parse(readFileSync(ACCOUNT2, 'utf8'));
const B = await open({ shots: SHOTS });
await B.send('Emulation.setLocaleOverride', { locale: 'es-EC' }).catch(() => {});
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const text = (sel = '#tjg-body') => B.js(`return document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
const click = (sel) => B.js(`const e = document.querySelector(${JSON.stringify(sel)}); e?.click(); return !!e;`);
const signIn = async ({ email, password }) => {
  await B.js(`try { const { auth } = await import('/studium/assets/data.js'); await auth.signOut(); } catch {} location.hash = '#/entrar'; return 1;`); await W(1500);
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(email)}; pw.value = ${JSON.stringify(password)}; em.dispatchEvent(new Event('input', { bubbles: true })); pw.dispatchEvent(new Event('input', { bubbles: true })); pw.form.requestSubmit();`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 20000); await W(1200);
  await B.js(`localStorage.setItem('studium-lang', 'es'); return 1;`);
};
const outline = { formato: 'libro', titulo: 'Guía para compartir', curso: 'Redes', hilo: 'HILO-COMPARTIDO', evaluacion: '', temas: [{ id: 'T1', titulo: 'Tema uno', por_que: '', peso: '', secciones: [{ id: 'T1.1', titulo: 'Sección uno' }] }], ojo: [], glosario: [], fuentes: [], saber_hacer: [], simulacro: { formato: '', preguntas: [] }, razonamiento: '', preguntas: [] };
const T1 = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'TEXTO-ORIGINAL de la guía.' }] }] };
try {
  await signIn(A);
  const gid = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js');
    const u = auth.currentUser.uid; const pack = async (v) => F.Bytes.fromUint8Array(await gzip(JSON.stringify(v)));
    const ref = F.doc(F.collection(db, 'trabajos')); const code = 'c'.repeat(32); const b = F.writeBatch(db);
    b.set(ref, { title: 'Guía para compartir', course: 'Redes', group: '', deadline: '', prefs: { kind: 'estudio' }, parts: 1, owner: u, code, statement: F.Bytes.fromUint8Array(await gzip('x')), outline: await pack(${JSON.stringify(outline)}), encoding: 'gzip', created: F.serverTimestamp(), updated: F.serverTimestamp() });
    b.set(F.doc(db, 'trabajos', ref.id, 'miembros', u), { name: 'Dueño', code, joined: F.serverTimestamp() }); await b.commit();
    await F.setDoc(F.doc(db, 'trabajos', ref.id, 'hitos', 'T1'), { data: await pack(${JSON.stringify(T1)}), encoding: 'gzip', by: u, updated: F.serverTimestamp() });
    const mine = await F.getDoc(F.doc(db, 'misTrabajos', u)); await F.setDoc(F.doc(db, 'misTrabajos', u), { ids: [...(mine.exists() ? mine.data().ids : []), ref.id].slice(-60), updated: F.serverTimestamp() });
    return ref.id;`);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-share')?.offsetWidth > 60`, 20000);
  const btn = await B.js(`const b = document.querySelector('.lb-share'); const r = b.getBoundingClientRect(); return { t: b.innerText, seen: r.top < 60 && r.width > 60, top: r.top, w: r.width }`);
  ok('the owner sees a «Compartir» button in the guide\'s top bar', /Compartir|Share/.test(btn.t) && btn.seen, JSON.stringify(btn));
  await click('.lb-share'); await W(300);
  const pop = await B.js(`const p = document.querySelector('.lb-sharepop'); return p ? [...p.querySelectorAll('.lb-visopt')].map((x) => x.innerText.replace(/\\s+/g, ' ')) : null`);
  ok('…it says who sees it, in words: only you, with the link, everyone in Studium', pop?.length === 3 && /Solo tú|Only you/.test(pop[0]) && /Con el enlace/.test(pop[1]) && /Todo Studium/.test(pop[2]), JSON.stringify(pop));
  await click('.lb-sharepop [data-v="public"]');
  await B.wait(`document.querySelector('.lb-sharepop .lb-sharelink input')`, 10000).catch(() => {});
  const link = await B.js(`return document.querySelector('.lb-sharepop .lb-sharelink input')?.value ?? ''`);
  ok('…shared with everyone, it shows the link to copy', link.endsWith(`#/estudio/${gid}`), link);
  await B.shot('compartir-boton');
  // His friend.
  await signIn(B2);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-app .lb-open h1') || /no existe/.test(document.querySelector('#tjg-body')?.innerText ?? '')`, 20000).catch(() => {});
  await W(800);
  const friend = await text();
  ok('another account opens the shared guide (his friend got «no existe»)', /TEXTO-ORIGINAL/.test(friend) && !/no existe/.test(friend) && !(await B.js(`return !!document.querySelector('.lb-share, .lb-ask')`)), friend.slice(0, 160));
  // Reactions (his words, 2026-11-30: «un corazoncito, o estrella… y en la página de guías eso se debe reflejar»).
  await B.wait(`document.querySelector('.lb-reac [data-kudo="gracias"]')`, 10000).catch(() => {});
  await click('.lb-reac [data-kudo="gracias"]'); await W(1500);
  const reac = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); const d = await F.getDoc(F.doc(db, 'kudos', '${gid}__' + auth.currentUser.uid)); return { pressed: document.querySelector('.lb-reac [data-kudo="gracias"]')?.getAttribute('aria-pressed'), kinds: d.exists() ? d.data().kinds : null }`);
  ok('the friend thanks the guide with the heart at its end, and it is saved', reac.pressed === 'true' && reac.kinds?.includes('gracias'), JSON.stringify(reac));
  await B.shot('compartir-amiga');
  await B.js(`location.hash = '#/estudiar'; return 1;`);
  await B.wait(`document.querySelector('.es-others, .es-empty')`, 20000).catch(() => {}); await W(1200);
  ok('…and finds it among the guides of other students', await B.js(`return [...document.querySelectorAll('.es-other')].some((a) => a.textContent.includes('Guía para compartir'))`), '');
  await B.js(`location.hash = '#/guias'; return 1;`);
  await B.wait(`document.querySelector('#gallery .gcard')`, 20000).catch(() => {}); await W(800);
  const card = await B.js(`const a = [...document.querySelectorAll('#gallery .gcard')].find((x) => x.getAttribute('href')?.endsWith('${gid}')); return a ? { text: a.innerText.replace(/\\s+/g, ' '), heart: a.querySelector('.kudos-row use[href="#k-gracias"]')?.closest('span')?.innerText ?? '' } : null`);
  ok('…the shared guide is listed in Guías, with its heart counted', card && /Guía de estudio/.test(card.text) && card.heart.trim() === '1', JSON.stringify(card));
  await B.shot('compartir-guias');
  await B.js(`location.hash = '#/'; return 1;`); await W(3000);
  const news = await B.js(`const t = document.querySelector('#dash [data-tile="news"]'); return (t?.innerText ?? '') + ' AREA ' + (t?.style.gridArea ?? '') + ' H ' + (t?.querySelector('.tile-body')?.clientHeight ?? 0)`);
  ok('…and in «Lo nuevo en tu comunidad», with who shared it', /Guía para compartir/.test(news) && /Guía de estudio/.test(news), news.replace(/\s+/g, ' ').slice(0, 200));
  // The owner changes it: the copy follows.
  await signIn(A);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-share')`, 20000);
  await B.wait(`/1/.test(document.querySelector('.lb-reac .kudos-tally')?.innerText ?? '')`, 10000).catch(() => {});
  const tally = await B.js(`return document.querySelector('.lb-reac')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  ok('the owner sees how many reacted, and the choice to show the number', /1 Gracias/.test(tally) && /Mostrar cuántas reacciones/.test(tally), tally.slice(0, 160));
  await click('.lb-reac [data-es="reac"]'); await W(1500);
  const hidden = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth } = await import('/studium/assets/data.js'); const d = await F.getDoc(F.doc(db, 'publicas', '${gid}')); return d.data()?.reacciones`);
  ok('…unchecked, the shared copy says the number is hidden', hidden === false, String(hidden));
  await B.js(`const V = await import('/studium/assets/versiones.js'); return 1;`);
  // A saved change through the engine: going back is a version (the same code path as any change).
  await B.js(`document.querySelector('.lb-more').open = true; document.querySelector('.lb-menu [data-es="hist-open"]').click(); return 1;`); await W(400);
  // No version yet: write one by asking the engine to restore the stored tree with a new text.
  await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js'); const V = await import('/studium/assets/versiones.js');
    const t = await V.stored('${gid}'); t.hitos.T1 = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'TEXTO-CAMBIADO por el dueño.' }] }] };
    await V.commit('${gid}', null, t, { tipo: 'cambio', etiqueta: 'prueba' }); return 1;`);
  // The engine re-publishes the copy on its own saves; a commit made outside it is published by sharing again from the list.
  await B.js(`location.hash = '#/estudiar'; return 1;`);
  await B.wait(`document.querySelector('[data-tj="vis-set"][data-id="${gid}"]')`, 20000).catch(() => {});
  const menu = await B.js(`return [...document.querySelectorAll('[data-tj="vis-set"][data-id="${gid}"]')].map((b) => b.textContent)`);
  ok('the ⋯ of the list sets who sees it, the current one marked', menu.length === 3 && menu.some((x) => /Todo Studium ✓/.test(x)), JSON.stringify(menu));
  await B.js(`document.querySelector('[data-tj="vis-set"][data-id="${gid}"][data-v="link"]').click(); return 1;`); await W(2500);
  const after = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); const d = await F.getDoc(F.doc(db, 'publicas', '${gid}')); const { gunzip } = await import('/studium/assets/data.js'); const h = await F.getDoc(F.doc(db, 'publicas', '${gid}', 'hitos', 'T1')); return { vis: d.data()?.visibility, reac: d.data()?.reacciones, text: h.exists() ? await gunzip(h.data().data.toUint8Array()) : '' }`);
  ok('…set from the list to «Con el enlace», the copy is written again, with the latest text', after.vis === 'link' && after.reac === false && /TEXTO-CAMBIADO/.test(after.text), JSON.stringify({ vis: after.vis, reac: after.reac, t: after.text.slice(0, 60) }));
  await B.js(`document.querySelector('[data-tj="vis-set"][data-id="${gid}"][data-v="private"]').click(); return 1;`); await W(2500);
  await signIn(B2);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`); await W(3500);
  ok('made private, the friend no longer reads it, and is told why', /no la compartió contigo/.test(await text()), (await text()).slice(0, 160));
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
