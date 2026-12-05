// The code of a programming guide (his words, 2026-12-04: «recorrerías desde el problema inicial hasta el entendimiento
// completo y TÚ MISMO escribiendo el código, en una barra lateral … que debe guardarse con cada usuario, y debes ser capaz
// de ejecutarlo y correr contra los test cases»). A guide whose outline carries «programa» (estudio-libro.js), or a guide
// brought as an HTML page whose problem shows its examples (Input/Output, read by guia.html), gets this panel beside the
// book: the person's code in Python, C++ or Java (his choice of languages), «Ejecutar» with an input of their own, and
// «Probar con los casos» (each case's output compared with the expected one). The code is the person's own, also on
// someone else's guide: kept in this browser at once and in their account (codigos/{uid}/guias/{guide}), never in the
// guide. It runs from ejecutar.html (sandboxed, without Studium's origin): Python inside the browser, in a Worker that a
// loop that never ends cannot freeze; C++ and Java in Wandbox, a free public service, said with an ⓘ (his words: «la
// opción B para otros lenguajes con un botón de información que aclare el servicio que se usa»).
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth } from './data.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => auth.currentUser?.uid ?? '';
const RUNNER = import.meta.url.replace(/\/assets\/.*$/, '/ejecutar.html');
export const LANGS = { python: 'Python', cpp: 'C++', java: 'Java' };
const REMOTE = new Set(['cpp', 'java']); // run in Wandbox, not in the browser
const MAX = 200000; // characters of one person's code in one language (the rule says the same)
// The code a language starts with when the guide brings none for it: reading the input, nothing of the solution.
const START = {
  python: 'import sys\n\nlineas = sys.stdin.read().splitlines()\n# Escribe tu solución aquí\n',
  cpp: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // Escribe tu solución aquí\n    return 0;\n}\n',
  java: 'import java.util.*;\nimport java.io.*;\n\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n        // Escribe tu solución aquí\n    }\n}\n',
};
const LANG_ALIAS = { python: 'python', python3: 'python', py: 'python', 'c++': 'cpp', cpp: 'cpp', 'c++17': 'cpp', java: 'java' };
const langOf = (s) => LANG_ALIAS[String(s ?? '').trim().toLowerCase()] ?? '';

/* ---------- the problem, as the guide carries it ---------- */
const S = (v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
// One text per language: a map { python, cpp, java }, or one text in the guide's language.
function perLang(map, one, lenguaje) {
  const out = {};
  if (map && typeof map === 'object') for (const [k, v] of Object.entries(map)) { const l = langOf(k); if (l && S(v)) out[l] = S(v); }
  if (S(one) && !out[lenguaje]) out[lenguaje] = S(one);
  return out;
}
// What the AI or a page wrote is never trusted: cleaned, and nothing dropped in silence (a case without its input is kept
// and said as such).
export function cleanPrograma(p) {
  if (!p || typeof p !== 'object') return null;
  const casos = (Array.isArray(p.casos) ? p.casos : []).slice(0, 50).map((c, i) => ({ nombre: S(c?.nombre).trim().slice(0, 80) || `Caso ${i + 1}`, entrada: S(c?.entrada), salida: S(c?.salida), explica: S(c?.explica).trim() }));
  const lenguaje = langOf(p.lenguaje) || 'python';
  return {
    lenguaje, limite_ms: Math.max(200, Math.min(60000, Number(p.limite_ms) || 2000)), casos,
    plantillas: perLang(p.plantillas, p.plantilla, lenguaje), soluciones: perLang(p.soluciones, p.solucion, lenguaje),
    enunciado: S(p.enunciado), desde: p.desde === 'pagina' ? 'pagina' : '',
  };
}
export const hasPrograma = (o) => !!(o?.programa && (o.programa.casos?.length || o.programa.plantilla || o.programa.solucion || o.programa.plantillas || o.programa.soluciones));

// Outputs are compared line by line, ignoring only spaces at the end of a line and empty lines at the end (what judges
// such as CodeVita's ignore too); anything else must be equal.
export const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '');
export const same = (a, b) => norm(a) === norm(b);
// Where two outputs first differ, said in words.
export function firstDiff(got, want) {
  const g = norm(got).split('\n'); const w = norm(want).split('\n');
  for (let i = 0; i < Math.max(g.length, w.length); i++) {
    if (g[i] !== w[i]) return { line: i + 1, got: g[i] ?? '(nada)', want: w[i] ?? '(nada)' };
  }
  return null;
}
// Java in Wandbox lives in a file named prog.java: a top-level «public class Main» would not compile there, so its
// «public» goes (nothing else changes; the class keeps its name and its main).
export const forWandbox = (lenguaje, code) => (lenguaje === 'java' ? String(code).replace(/^public\s+((?:final\s+|abstract\s+)*)(class|interface|enum|record)\b/gm, '$1$2') : String(code));

/* ---------- where the person's code is kept ---------- */
const LOCAL = (gid) => `studium-codigo-${gid}`;
const cRef = (gid) => doc(db, 'codigos', uid(), 'guias', gid);
function readLocal(gid) { try { const v = JSON.parse(localStorage.getItem(LOCAL(gid)) ?? 'null'); return v && typeof v.codes === 'object' ? v : null; } catch { return null; } }
function writeLocal(gid, v) { try { localStorage.setItem(LOCAL(gid), JSON.stringify(v)); } catch { /* full or blocked: the account keeps it */ } }
const cleanCodes = (c) => Object.fromEntries(Object.entries(c && typeof c === 'object' ? c : {}).filter(([k, v]) => LANGS[k] && typeof v === 'string').map(([k, v]) => [k, v.slice(0, MAX)]));
// The newest of this browser and the account: a person who wrote on their phone finds it on the laptop.
async function load(gid) {
  const local = readLocal(gid);
  let remote = null;
  if (uid()) {
    try { const s = await getDoc(cRef(gid)); if (s.exists()) { const d = s.data(); remote = { codes: cleanCodes(d.codes), lenguaje: langOf(d.lenguaje), at: d.updated?.toMillis?.() ?? 0 }; } } catch (e) { console.warn('codigo', e); }
  }
  // Newer here than in the account (written offline, or the page closed before saving): the account gets it now.
  if (local && (!remote || (local.at ?? 0) > remote.at)) return { codes: cleanCodes(local.codes), lenguaje: langOf(local.lenguaje), pending: !!uid() };
  return remote;
}

/* ---------- the panel ---------- */
let P = null; // the panel open now: { gid, prog, codes, lenguaje, el, timer, runs }
export function closeCode() {
  if (P) { clearTimeout(P.timer); clearTimeout(P.stopTimer); flush(); window.removeEventListener('message', onMessage); P.frame?.remove(); P.host?.classList.remove('cd-with', 'cd-closed'); }
  P = null;
}
export const isOpen = () => !!P;
const secs = (ms) => (ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`);
const startOf = (prog, l) => prog.plantillas[l] ?? START[l];
// What «where it runs» says, by language: Python in the browser; C++ and Java in Wandbox, and what that means.
function whereHTML(l, prog) {
  if (!REMOTE.has(l)) return `<p class="cd-fine">Python corre en tu navegador, aislado de tu cuenta: nada sale de tu computadora. Cada caso tiene ${secs(prog.limite_ms)}, como en el problema.</p>`;
  return `<details class="cd-where"><summary><span class="cd-i" aria-hidden="true">i</span> ${LANGS[l]} corre en Wandbox, un servicio gratuito externo</summary>
    <p>Tu navegador no puede compilar ${LANGS[l]}, así que Studium envía <b>tu código y la entrada del caso</b> a <a href="https://wandbox.org" target="_blank" rel="noopener">wandbox.org</a>, un compilador en línea gratuito y público, y te muestra lo que responde. Se envía desde una página aislada: sin tu nombre, tu correo ni tu cuenta. No pegues ahí nada secreto.</p>
    <p>Compila con ${l === 'cpp' ? 'GCC 13 (C++17, <code>-O2</code>)' : 'OpenJDK 22 (tu clase puede llamarse como quieras)'}. El tiempo que ves incluye compilar y viajar por internet, así que no es el del juez: el límite del problema (${secs(prog.limite_ms)}) no se puede medir exacto ahí. Si Wandbox no responde, Python sigue corriendo en tu navegador.</p></details>`;
}

export function codePanelHTML(prog) {
  return `<aside class="cd-panel no-export no-i18n" aria-label="Tu código" data-open="1">
    <header class="cd-head"><b>Tu código</b>
      <span class="cd-langs" role="radiogroup" aria-label="Lenguaje">${Object.entries(LANGS).map(([k, n]) => `<button type="button" role="radio" class="cd-lang" data-cd="lang" data-v="${k}" aria-checked="false">${esc(n)}</button>`).join('')}</span>
      <span class="cd-save" aria-live="polite"></span>
      <button type="button" class="cd-x" data-cd="toggle" aria-label="Plegar tu código" title="Plegar">⟩</button></header>
    <div class="cd-body">
      ${prog.desde === 'pagina' ? `<p class="cd-fine">Studium leyó ${prog.casos.length === 1 ? 'un ejemplo' : `${prog.casos.length} ejemplos`} de la página («Input» y «Output»).</p>` : ''}
      <textarea class="cd-editor" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="Tu código" maxlength="${MAX}"></textarea>
      <div class="cd-actions">
        <button type="button" class="btn primary" data-cd="tests" ${prog.casos.length ? '' : 'disabled'}>Probar con los casos${prog.casos.length ? ` (${prog.casos.length})` : ''}</button>
        <button type="button" class="btn" data-cd="run">Ejecutar</button>
        <button type="button" class="link mut" data-cd="stop" hidden>Detener</button>
      </div>
      <details class="cd-input"><summary>Tu propia entrada, para «Ejecutar»</summary>
        <textarea class="cd-stdin" spellcheck="false" rows="4" placeholder="Lo que tu programa lee de la entrada">${esc(prog.casos[0]?.entrada ?? '')}</textarea></details>
      <div class="cd-out" aria-live="polite"></div>
      <div class="cd-whereslot"></div>
      <p class="cd-fine">Se guarda solo, en tu cuenta: es tuyo, nadie más lo ve, tampoco quien hizo la guía. Cada lenguaje guarda su propio código.
        <button type="button" class="link" data-cd="reset">Volver al código de inicio</button></p>
    </div></aside>
    <button type="button" class="cd-fab no-export" data-cd="toggle" aria-label="Abrir tu código">Tu código</button>`;
}

// The full solution, folded at the end of the book: the person writes the code; this is to compare once they tried.
export function solutionHTML(prog) {
  const sols = Object.entries(prog?.soluciones ?? {});
  if (!sols.length) return '';
  return `<section class="lb-final cd-sol no-i18n"><details><summary><b>La solución completa</b> <span class="lb-mut">ábrela cuando ya lo hayas intentado tú</span></summary>
    ${sols.map(([l, code]) => `${sols.length > 1 ? `<p class="cd-lbl">${esc(LANGS[l])}</p>` : ''}<pre class="cd-solcode"><code>${esc(code)}</code></pre>`).join('')}</details></section>`;
}

// Draws the panel's state into the book that was just painted. Called after every paint of the reader.
export async function mountCode(host, { gid, prog }) {
  const el = host.querySelector('.cd-panel');
  if (!el) return;
  const again = P?.gid === gid;
  if (!again) {
    closeCode();
    P = { gid, prog, codes: null, lenguaje: prog.lenguaje, runs: 0, pyRuns: 0, waiting: null, stopTimer: null };
    // On a phone the panel would cover the book: it starts folded there, a tap away.
    if (matchMedia('(max-width: 980px)').matches) P.closed = true;
    window.addEventListener('message', onMessage);
  }
  P.prog = prog; P.el = el; P.host = host;
  host.classList.add('cd-with');
  const ed = el.querySelector('.cd-editor');
  wire(el, ed);
  if (P.codes == null) {
    ed.value = 'Cargando tu código…'; ed.disabled = true;
    const got = await load(gid);
    if (P?.gid !== gid || P.el !== el) return;
    P.codes = got?.codes ?? {};
    if (got?.lenguaje) P.lenguaje = got.lenguaje;
    if (got?.pending) { P.dirty = true; schedule(); }
  }
  ed.disabled = false;
  paintLang();
  if (P.out) el.querySelector('.cd-out').innerHTML = P.out;
  if (P.closed) collapse(true);
  ensureRunner();
}
const codeNow = () => P.codes[P.lenguaje] ?? startOf(P.prog, P.lenguaje);
function paintLang() {
  const el = P.el; const ed = el.querySelector('.cd-editor');
  ed.value = codeNow();
  ed.setAttribute('aria-label', `Tu código en ${LANGS[P.lenguaje]}`);
  for (const b of el.querySelectorAll('[data-cd="lang"]')) b.setAttribute('aria-checked', String(b.dataset.v === P.lenguaje));
  el.querySelector('.cd-whereslot').innerHTML = whereHTML(P.lenguaje, P.prog);
  el.querySelector('.cd-stdin').placeholder = P.lenguaje === 'python' ? 'Lo que tu programa lee con input() o sys.stdin' : P.lenguaje === 'cpp' ? 'Lo que tu programa lee con cin' : 'Lo que tu programa lee de System.in';
}
function wire(el, ed) {
  ed.addEventListener('input', () => { P.codes[P.lenguaje] = ed.value; touched(); });
  // Tab writes four spaces; Shift+Tab takes them back; Ctrl+Enter runs the cases.
  ed.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab' && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      const { selectionStart: a, selectionEnd: b, value: v } = ed;
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      if (ev.shiftKey) {
        const n = (v.slice(lineStart).match(/^ {1,4}/) ?? [''])[0].length;
        ed.value = v.slice(0, lineStart) + v.slice(lineStart + n); ed.selectionStart = ed.selectionEnd = Math.max(lineStart, a - n);
      } else { ed.value = v.slice(0, a) + '    ' + v.slice(b); ed.selectionStart = ed.selectionEnd = a + 4; }
      ed.dispatchEvent(new Event('input'));
    } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); runTests(); }
    else if (ev.key === 'Escape') ed.blur();
  });
  el.parentElement.querySelectorAll('[data-cd]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.cd;
    if (k === 'toggle') collapse(!P.closed);
    else if (k === 'lang') setLang(b.dataset.v);
    else if (k === 'run') runOnce();
    else if (k === 'tests') runTests();
    else if (k === 'stop') stop('Lo detuviste.');
    else if (k === 'reset') resetCode(b);
  }));
}
function touched() {
  P.dirty = true;
  writeLocal(P.gid, { codes: P.codes, lenguaje: P.lenguaje, at: Date.now() });
  said('Sin guardar en tu cuenta…'); schedule();
}
// Changing the language keeps what was written in the other one; a run in course is stopped first.
function setLang(l) {
  if (!LANGS[l] || l === P.lenguaje) return;
  if (P.waiting) stop('Cambiaste de lenguaje.');
  P.lenguaje = l; P.out = '';
  P.el.querySelector('.cd-out').innerHTML = '';
  paintLang(); touched();
}
function collapse(closed) {
  P.closed = closed;
  P.el.dataset.open = closed ? '0' : '1';
  P.host.classList.toggle('cd-closed', closed);
}
function resetCode(b) {
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `¿Seguro? Tu código en ${LANGS[P.lenguaje]} se reemplaza (toca otra vez)`; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = 'Volver al código de inicio'; } }, 4000); return; }
  const ed = P.el.querySelector('.cd-editor');
  ed.value = startOf(P.prog, P.lenguaje); ed.dispatchEvent(new Event('input'));
  b.dataset.sure = ''; b.textContent = 'Volver al código de inicio';
}
function said(t) { const s = P?.el?.querySelector('.cd-save'); if (s) s.textContent = t; }
function schedule() { clearTimeout(P.timer); P.timer = setTimeout(flush, 1500); }
async function flush() {
  if (!P?.dirty || !uid()) return;
  const { gid } = P; P.dirty = false;
  try {
    await setDoc(cRef(gid), { codes: cleanCodes(P.codes), lenguaje: P.lenguaje, updated: serverTimestamp() });
    if (P?.gid === gid && !P.dirty) said('Guardado');
  } catch (e) { console.warn('codigo', e); if (P?.gid === gid) { P.dirty = true; said('Guardado en este navegador; tu cuenta no respondió'); } }
}
// Before leaving the page, what is in this browser is already there; the account gets it on the next visit.
addEventListener('pagehide', () => { if (P?.dirty) flush(); });

/* ---------- running ---------- */
function ensureRunner() {
  if (P.frame?.isConnected) return;
  const f = document.createElement('iframe');
  f.className = 'cd-runner'; f.hidden = true; f.title = 'Donde corre tu código';
  f.setAttribute('sandbox', 'allow-scripts');
  f.src = RUNNER;
  P.ready = false;
  document.body.appendChild(f); // outside the book: a repaint never throws Python away
  P.frame = f;
}
function onMessage(ev) {
  if (!P?.frame || ev.source !== P.frame.contentWindow) return;
  const d = ev.data ?? {};
  if (d.studiumRunner === 'ready') { P.ready = true; if (P.queued) { const q = P.queued; P.queued = null; send(q); } return; }
  const r = d.studiumRun;
  if (!r || !P.waiting || (r.id !== P.waiting.id && r.id !== -1)) return;
  // The first Python run loads Python: the time limit counts from when it is ready.
  if (r.loaded) { P.waiting.loaded = true; if (!P.waiting.remote) armLimit(); return; }
  const w = P.waiting; P.waiting = null; clearTimeout(P.stopTimer);
  w.done(r);
}
function send(msg) { if (!P.ready) { P.queued = msg; return; } P.frame.contentWindow.postMessage({ studiumRun: msg }, '*'); }
function armLimit() {
  clearTimeout(P.stopTimer);
  const w = P.waiting;
  P.stopTimer = setTimeout(() => { if (P?.waiting === w) stop(`Pasó el límite de ${secs(P.prog.limite_ms)}: ¿un bucle que nunca termina, o una solución muy lenta?`, true); }, P.prog.limite_ms);
}
function stop(why, timeout = false) {
  if (!P?.waiting) return;
  const w = P.waiting; P.waiting = null; clearTimeout(P.stopTimer);
  P.frame.contentWindow.postMessage({ studiumStop: true }, '*');
  w.done({ ok: false, out: '', err: why, timeout, stopped: true });
}
// One run: Python in the browser, with the problem's limit; C++ and Java in Wandbox, which stops a program by itself
// after about 30 s (a «limit» there is the service's, said as such).
function runCode(code, input) {
  return new Promise((done) => {
    const id = ++P.runs;
    const lenguaje = P.lenguaje;
    const remote = REMOTE.has(lenguaje);
    P.waiting = { id, done, loaded: false, remote };
    send({ id, code: remote ? forWandbox(lenguaje, code) : code, input, lenguaje });
    if (remote) P.stopTimer = setTimeout(() => { if (P?.waiting?.id === id) stop('Wandbox no respondió en 60 s (¿sin internet, o el servicio está caído?). Prueba otra vez, o usa Python, que corre en tu navegador.'); }, 60000);
    // Loading Python the first time takes a few seconds; a run that never even starts is said, not waited forever.
    else P.stopTimer = setTimeout(() => { if (P?.waiting?.id === id && !P.waiting.loaded) stop('Python no terminó de cargar (¿sin internet?). Prueba otra vez.'); }, 60000);
  });
}
function busy(on, what = '') {
  P.el.querySelectorAll('[data-cd="run"],[data-cd="tests"]').forEach((b) => { b.disabled = on || (b.dataset.cd === 'tests' && !P.prog.casos.length); });
  P.el.querySelector('[data-cd="stop"]').hidden = !on;
  if (on) show(`<p class="cd-wait">${esc(what)}</p>`);
}
function show(html) { P.out = html; const o = P.el.querySelector('.cd-out'); if (o) o.innerHTML = html; }
const pre = (t, cls = '') => `<pre class="cd-pre ${cls}">${esc(t)}</pre>`;
const firstPy = () => P.lenguaje === 'python' && !P.pyRuns;
const waitingText = () => (firstPy() ? 'Preparando Python (la primera vez tarda unos segundos)…' : REMOTE.has(P.lenguaje) ? 'Compilando y ejecutando en Wandbox…' : 'Ejecutando…');
const timeText = (r) => (r.ms == null ? '' : REMOTE.has(P.lenguaje) ? `${r.ms} ms con compilar y la red` : `${r.ms} ms`);
async function runOnce() {
  if (P.waiting) return;
  const input = P.el.querySelector('.cd-stdin')?.value ?? '';
  busy(true, waitingText());
  const r = await runCode(codeNow(), input);
  if (!P) return;
  if (P.lenguaje === 'python') P.pyRuns += 1;
  busy(false);
  show(`<p class="cd-verdict ${r.ok ? 'ok' : 'bad'}">${r.ok ? `Terminó${r.ms != null ? ` (${timeText(r)})` : ''}` : r.stopped ? 'Detenido' : r.compile ? 'No compiló' : 'Terminó con un error'}</p>
    ${r.out ? `<p class="cd-lbl">Lo que imprimió</p>${pre(r.out)}` : r.compile ? '' : '<p class="cd-lbl">No imprimió nada.</p>'}
    ${r.err ? `<p class="cd-lbl">${r.compile ? 'Lo que dijo el compilador' : 'Error'}</p>${pre(r.err, 'err')}` : ''}`);
}
async function runTests() {
  if (P.waiting || !P.prog.casos.length) return;
  const rows = [];
  for (const [i, c] of P.prog.casos.entries()) {
    busy(true, `${waitingText()} Caso ${i + 1} de ${P.prog.casos.length}`);
    const r = await runCode(codeNow(), c.entrada);
    if (!P) return;
    if (P.lenguaje === 'python') P.pyRuns += 1;
    rows.push({ c, r, pass: r.ok && same(r.out, c.salida) });
    // Code that does not compile fails every case the same way: said once.
    if (r.compile) break;
    if (r.stopped && !r.timeout) break; // stopped by the person
  }
  busy(false);
  if (rows.length && rows[0].r.compile) {
    show(`<p class="cd-verdict bad">No compiló</p><p class="cd-lbl">Lo que dijo el compilador</p>${pre(rows[0].r.err, 'err')}`);
    return;
  }
  const passed = rows.filter((x) => x.pass).length;
  const all = P.prog.casos.length;
  show(`<p class="cd-verdict ${passed === all ? 'ok' : 'bad'}">${passed === all ? `¡Pasa ${all === 1 ? 'el caso' : `los ${all} casos`}!` : `Pasa ${passed} de ${all} casos`}</p>
    <ol class="cd-cases">${rows.map(({ c, r, pass }) => {
      const d = pass || !r.ok ? null : firstDiff(r.out, c.salida);
      return `<li class="${pass ? 'ok' : 'bad'}"><details ${pass ? '' : 'open'}><summary><span class="cd-mark" aria-hidden="true">${pass ? '✓' : '✗'}</span> ${esc(c.nombre)} <small>${pass ? timeText(r) : r.timeout ? 'se pasó del tiempo' : r.stopped ? 'detenido' : !r.ok ? 'error' : 'salida distinta'}</small></summary>
        ${c.entrada ? `<p class="cd-lbl">Entrada</p>${pre(c.entrada)}` : '<p class="cd-lbl">Este caso no trae entrada (la página no la mostraba como texto).</p>'}
        <p class="cd-lbl">Se espera</p>${pre(c.salida)}
        ${pass ? '' : `<p class="cd-lbl">Tu programa imprimió</p>${pre(r.out || '(nada)')}`}
        ${d ? `<p class="cd-diff">Primera diferencia, en la línea ${d.line}: se espera <code>${esc(d.want)}</code> y salió <code>${esc(d.got)}</code>.</p>` : ''}
        ${r.err ? `<p class="cd-lbl">Error</p>${pre(r.err, 'err')}` : ''}
        ${c.explica ? `<p class="cd-fine">${esc(c.explica)}</p>` : ''}</details></li>`;
    }).join('')}</ol>`);
}
// For the e2e: what the panel holds now.
export const _state = () => (P ? { gid: P.gid, lenguaje: P.lenguaje, codes: P.codes, dirty: !!P.dirty, ready: !!P.ready, casos: P.prog.casos.length } : null);
