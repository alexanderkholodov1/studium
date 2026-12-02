// Usage: node tools/e2e/grafo.mjs <account.json> <folder for screenshots> [port of the page, 5191]
// Needs: the emulators, node tools/dev.mjs --port <port> --emulators, and a member (node tools/seed-emulators.mjs <file>).
// «Sumar al grafo de conocimiento» (plan §12b): the owner of a study guide turns it on in «Compartir»; its anonymous
// summary (the course as the university has it, its topics, its glossary) becomes a contribution of the graph, with
// no material, chapter or name of the person; turned off, the contribution goes and the maps drop it.
import { readFileSync, mkdirSync } from 'node:fs';
import { open } from './cdp.mjs';

const [, , ACCOUNT, SHOTS, PORT = '5191'] = process.argv;
mkdirSync(SHOTS, { recursive: true });
const A = JSON.parse(readFileSync(ACCOUNT, 'utf8'));
const B = await open({ shots: SHOTS });
const results = [];
const ok = (name, cond, detail = '') => { results.push(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}/studium/`;
const outline = { formato: 'libro', titulo: 'Segundo parcial', curso: 'Redes de Computadores', hilo: 'Cómo viaja un paquete.', evaluacion: '', ojo: [], fuentes: [], saber_hacer: [], simulacro: { formato: '', preguntas: [] }, razonamiento: '', preguntas: [],
  temas: [{ id: 'T1', titulo: 'Enrutamiento estático', por_que: '', peso: '', secciones: [{ id: 'T1.1', titulo: 'Tablas' }] }, { id: 'T2', titulo: 'Subredes', por_que: '', peso: '', secciones: [{ id: 'T2.1', titulo: 'Máscaras' }] }],
  glosario: [{ termino: 'Máscara de subred', siglas: '', en: 'subnet mask', definicion: 'Dice qué parte de una IP es la red.' }, { termino: 'TTL', siglas: 'Time To Live', en: '', definicion: 'Saltos que le quedan a un paquete.' }] };
const T1 = { id: 'T1', secciones: [{ id: 'T1.1', bloques: [{ tipo: 'texto', md: 'MATERIAL-PRIVADO del estudiante.' }] }] };
const contribution = (id) => B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, gunzip } = await import('/studium/assets/data.js');
  const d = await F.getDoc(F.doc(db, 'contributions', ${JSON.stringify(id)})).catch((e) => null); if (!d?.exists()) return null; const x = d.data();
  return { ...x, body: JSON.parse(await gunzip(x.body.toUint8Array())), updated: null };`);
const prefsOf = (gid) => B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); return (await F.getDoc(F.doc(db, 'trabajos', ${JSON.stringify(gid)}))).data().prefs;`);
try {
  await B.go(`${BASE}#/entrar`);
  await B.wait(`document.querySelector('input[type=password]')?.offsetParent`, 30000);
  await B.js(`const f = [...document.querySelectorAll('input')].filter((i) => i.offsetParent); const em = f.find((i) => i.type === 'email' || /mail/i.test(i.name)); const pw = f.find((i) => i.type === 'password'); em.value = ${JSON.stringify(A.email)}; pw.value = ${JSON.stringify(A.password)}; (pw.form ?? document.querySelector('form')).requestSubmit(); return 1;`);
  await B.wait(`document.querySelector('#nav')?.dataset.mode === 'member'`, 30000); await W(1000);
  await B.js(`sessionStorage.setItem('studium-onboarded', '1'); localStorage.setItem('studium-lang', 'es'); const { prefs } = await import('/studium/assets/prefs.js'); const { shownVersion } = await import('/studium/assets/news.js'); prefs.set({ lang: 'es', newsSeen: shownVersion() }); const { setLang } = await import('/studium/assets/i18n.js'); setLang('es'); return 1;`);
  const gid = await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db, auth, gzip } = await import('/studium/assets/data.js');
    const u = auth.currentUser.uid; const pack = async (v) => F.Bytes.fromUint8Array(await gzip(JSON.stringify(v)));
    const ref = F.doc(F.collection(db, 'trabajos')); const code = 'g'.repeat(32); const b = F.writeBatch(db);
    b.set(ref, { title: 'Segundo parcial', course: 'Redes de Computadores', clase: { kind: 'laboratorio', prof: 'Profesora Prueba', term: '202610', nrc: '3730' }, group: '', deadline: '', prefs: { kind: 'estudio' }, parts: 1, owner: u, code, statement: F.Bytes.fromUint8Array(await gzip('MATERIAL-PRIVADO')), outline: await pack(${JSON.stringify(outline)}), encoding: 'gzip', created: F.serverTimestamp(), updated: F.serverTimestamp() });
    b.set(F.doc(db, 'trabajos', ref.id, 'miembros', u), { name: 'Dueño', code, joined: F.serverTimestamp() }); await b.commit();
    await F.setDoc(F.doc(db, 'trabajos', ref.id, 'hitos', 'T1'), { data: await pack(${JSON.stringify(T1)}), encoding: 'gzip', by: u, updated: F.serverTimestamp() });
    const mine = await F.getDoc(F.doc(db, 'misTrabajos', u)); await F.setDoc(F.doc(db, 'misTrabajos', u), { ids: [...(mine.exists() ? mine.data().ids : []), ref.id].slice(-60), updated: F.serverTimestamp() });
    return ref.id;`);
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-share')?.offsetWidth > 60`, 20000);
  await B.js(`document.querySelector('.lb-share').click(); return 1;`); await W(400);
  const opt = await B.js(`const c = document.querySelector('.lb-sharepop [data-es="grafo"]'); return c ? { checked: c.checked, text: c.closest('label').innerText } : null`);
  ok('a guide made before the option is out of the graph, and «Compartir» offers to add it', opt && !opt.checked && /grafo de conocimiento/.test(opt.text), JSON.stringify(opt));
  await B.shot('grafo-opcion');
  await B.js(`document.querySelector('.lb-sharepop [data-es="grafo"]').click(); return 1;`);
  for (let i = 0; i < 40 && !(await prefsOf(gid))?.grafo; i += 1) await W(500);
  const p1 = await prefsOf(gid);
  ok('turned on, the guide remembers it and its contribution', p1?.alGrafo === true && /^[A-Za-z0-9]{20}$/.test(p1?.grafo ?? ''), JSON.stringify(p1));
  const c = p1?.grafo ? await contribution(p1.grafo) : null;
  const names = (c?.body?.concepts ?? []).map((x) => x.name);
  ok('…the contribution is a summary of the course as the university has it: lab, professor, semester', c && c.kind === 'summary' && c.course === 'Redes de Computadores' && c.professor === 'Profesora Prueba' && c.term === '202610' && c.stage === 'Laboratorio' && c.visibility === 'public', JSON.stringify(c && { kind: c.kind, course: c.course, professor: c.professor, term: c.term, stage: c.stage, visibility: c.visibility }));
  ok('…with its glossary (and definitions) and its topics as concepts', ['Máscara de subred', 'TTL', 'Enrutamiento estático', 'Subredes'].every((n) => names.includes(n)) && c.body.concepts.find((x) => x.name === 'TTL')?.aka?.includes('Time To Live') && /IP es la red/.test(c.body.concepts[0].summary ?? ''), JSON.stringify(names));
  ok('…and nothing of the person: no material, chapter or name', c && !/MATERIAL-PRIVADO|Dueño/.test(JSON.stringify(c)), '');
  await B.js(`location.hash = '#/grafo'; return 1;`); await W(4000);
  const inMap = await B.js(`const { loadAll } = await import('/studium/assets/data.js'); const { auth } = await import('/studium/assets/data.js'); const all = await loadAll(auth.currentUser.uid); return (all.contributions ?? []).some((x) => x.id === ${JSON.stringify(p1?.grafo ?? '')});`).catch((e) => String(e));
  ok('…and the graph loads it with the others', inMap === true, String(inMap));
  // Off again.
  await B.js(`location.hash = '#/estudio/${gid}'; return 1;`);
  await B.wait(`document.querySelector('.lb-share')?.offsetWidth > 60`, 20000);
  await B.js(`document.querySelector('.lb-share').click(); return 1;`); await W(400);
  await B.js(`document.querySelector('.lb-sharepop [data-es="grafo"]').click(); return 1;`); await W(3500);
  const p2 = await prefsOf(gid);
  const gone = p1?.grafo ? await contribution(p1.grafo) : 'none';
  const removed = p1?.grafo ? await B.js(`const F = await import('https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js'); const { db } = await import('/studium/assets/data.js'); return (await F.getDoc(F.doc(db, 'removed', ${JSON.stringify(p1.grafo)}))).exists();`).catch((e) => String(e)) : null;
  ok('turned off, its contribution goes and the maps are told to drop it', p2?.alGrafo === false && !p2?.grafo && gone === null && removed === true, JSON.stringify({ p2, gone: !!gone, removed }));
} catch (e) {
  ok('the run finished', false, e.stack ?? String(e));
} finally {
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('ok')).length}/${results.length} passed`);
  await B.close();
  process.exit(0);
}
