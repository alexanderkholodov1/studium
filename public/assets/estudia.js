// «Estudia»: one place to drop anything you have for a course (files, folders, photos, links).
// What it does with a drop, in sight:
// - each folder is opened on the table and its things come out; a software project (or a repository) is one thing:
//   its files go back into it, it closes, and the whole folder goes to its place;
// - each thing flies to its pile; piles appear only when something arrives, and they are not fixed: the person's AI may
//   name a new one;
// - the folders' order and names are kept (Semana 1, Semana 2…, Deber 3/…): they travel as context to the graph, so
//   what was organized by weeks keeps that order and structure;
// - keys, passwords and certificates never reach the AI: files that are keys stay out, and any text has its keys
//   hidden before anything else reads it (secrets.js, and again in ai.run).
// Then the course, asked only when it cannot be deduced, and «¿Qué hacemos con esto?»: «Sumar al grafo de
// conocimiento» (on by default; only the anonymous summary leaves) and «Generar una guía de estudio».
// Everything dropped stays on this device (IndexedDB), on the desk of its course.
import { tape } from './wip.js';
import { startTour } from './tour.js';
import { keyOf } from './themes.js';
import { sfx } from './sfx.js';
import * as ai from './ai.js';
import { SECRET_FILE, redact } from './secrets.js';
import { parseContribution } from './prompts.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const natural = (a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });

// The piles Studium knows; others are made when the person's AI names one.
export const PILES = {
  syllabus: { name: 'Sílabo', color: 'var(--red)' },
  prof: { name: 'Material del profe', color: 'var(--blue)' },
  notes: { name: 'Tus apuntes', color: 'var(--butter)' },
  homework: { name: 'Deberes', color: 'var(--teal)' },
  lab: { name: 'Laboratorios', color: '#5b6cff' },
  project: { name: 'Proyectos', color: '#e8590c' },
  exam: { name: 'Exámenes', color: 'var(--peach)' },
  book: { name: 'Libros', color: 'var(--sky)' },
  code: { name: 'Código y repos', color: '#4b5563' },
  web: { name: 'Páginas web', color: '#0ea5e9' },
};
const custom = new Map(); // key → { name, color } named by the AI in this visit
const pileOf = (k) => PILES[k] ?? custom.get(k) ?? { name: k, color: '#64748b' };
// The kind of material of the knowledge graph each pile is sent as.
const GRAPH_KIND = { syllabus: 'syllabus', prof: 'slides', notes: 'notes', homework: 'homework', lab: 'lab', project: 'other', exam: 'exam', book: 'book', code: 'other', web: 'other' };

/* ---------- what each thing is, from its name and its folders ---------- */
const RULES = [
  ['syllabus', /s[ií]labo|syllab|programa[ _-]?(anal[ií]tico|de[ _-]la[ _-]materia)|course[ _-]?outline/],
  ['exam', /\b(examen|ex[aá]menes|parcial|final|quiz|prueba|midterm|exam)\b|parcial[ _-]?\d|examen[ _-]?\d|quiz[ _-]?\d/],
  ['homework', /\b(deber|tarea|taller|homework|assignment|pset|problem[ _-]?set|ejercicios)\b|deber[ _-]?\d|tarea[ _-]?\d|hw[ _-]?\d/],
  ['lab', /laborator|\blab\b|lab[ _-]?\d|\binforme\b|evidencia|pr[aá]ctica/],
  ['project', /\bproyecto|\bproject\b/],
  ['notes', /apunte|\bnotas?\b|\bnotes\b|cuaderno|resumen|summary|cheat|formulario/],
  ['book', /\blibro\b|\bbook\b|edici[oó]n|edition|cap[ií]tulos? completos|textbook/],
  ['prof', /\bclase\b|clase[ _-]?\d|lecture|slides|diapositiva|cap[ií]tulo|chapter|\btema\b|unidad|semana[ _-]?\d|week[ _-]?\d|presentaci[oó]n/],
];
const CODE = /\.(py|c|cc|cpp|h|hpp|java|js|jsx|ts|tsx|ipynb|rs|go|rb|kt|swift|m|r|sql|cs|php|css|scss|vue|svelte)$/;
const SLIDES = /\.(ppt|pptx|key|odp)$/;
const PHOTO = /\.(jpe?g|png|heic|heif|webp)$/;
const TEXTISH = /\.(txt|md|json|ya?ml|properties|xml|toml|ini|conf|cfg|sh|ps1|env|example|http|sql|py|js|ts|java|kt|go|rs|rb|php|cs|c|cpp|h|gradle|html?|css|csv|b64)$/i;
// The name decides first; then the folders, from the nearest one up (a file in «Deber 3/capturas» is homework).
export function classify(name, path = '', size = 0) {
  const own = name.toLowerCase();
  if (/github\.com\//.test(own)) return { kind: 'code', sure: true };
  if (/^https?:\/\//.test(own)) return { kind: 'web', sure: true };
  for (const [kind, re] of RULES) if (re.test(own)) return { kind, sure: true };
  const dirs = path.toLowerCase().split('/').filter(Boolean).reverse();
  for (const d of dirs) for (const [kind, re] of RULES) if (kind !== 'prof' && re.test(d)) return { kind, sure: true };
  if (CODE.test(own)) return { kind: 'code', sure: true };
  if (SLIDES.test(own)) return { kind: 'prof', sure: true };
  for (const d of dirs) if (RULES.at(-1)[1].test(d)) return { kind: 'prof', sure: true };
  if (PHOTO.test(own)) return { kind: 'notes', sure: false };
  if (/\.pdf$/i.test(own) && size > 20_000_000) return { kind: 'book', sure: false };
  return { kind: '', sure: false };
}
// «Semana 3», «Week 03», «Unidad 2», «Clase 5»: the place of a thing in the course, from its folders and name.
const PLACE = /(semana|week|unidad|unit|cap[ií]tulo|chapter|tema|clase|lecture|m[oó]dulo|module)[ _-]?0*(\d{1,3})/i;
// The tool a lab or a practice is done with, from its files.
const TOOLS = [[/\.(pkt|pka)$/i, 'Packet Tracer'], [/\.(pcap|pcapng)$/i, 'Wireshark'], [/\.ipynb$/i, 'Google Colab o Jupyter'], [/\.(gns3|gns3project)$/i, 'GNS3'], [/\.(circ)$/i, 'Logisim'], [/\.(m|mlx)$/i, 'MATLAB'], [/\.(rmd)$/i, 'RStudio']];
const toolOf = (files, project) => { for (const [re, name] of TOOLS) if (files.some((f) => re.test(f.name))) return name; return project ? 'GitHub o un repositorio' : ''; };
const placeOf = (path, name) => { for (const s of [...path.split('/').reverse(), name]) { const m = s.match(PLACE); if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}`; } return ''; };

/* ---------- what is left out: build output, git's history, keys ---------- */
const JUNK_DIRS = new Set(['.git', 'target', 'node_modules', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', '.idea', '.vscode', '.gradle', '.next', '.venv', 'venv']);
const JUNK = /\.(class|jar|war|lst|original|pyc|pyo|o|obj|exe|dll|so|dylib|lock|log)$|^(\.ds_store|thumbs\.db|desktop\.ini)$/i;
// A folder with one of these is a software project: one thing, not hundreds of files.
const PROJECT = /^(pom\.xml|package\.json|build\.gradle(\.kts)?|settings\.gradle|cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|composer\.json|gemfile|makefile|cmakelists\.txt|[^/]+\.sln|[^/]+\.csproj|dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i;
const relOf = (f) => (f.webkitRelativePath || f.relativePath || '').replace(/^\/+/, '');
// A copy of a file with its keys hidden, keeping its place in the folders.
const cleaned = (f, text) => { const c = new File([text], f.name, { type: f.type || 'text/plain', lastModified: f.lastModified }); Object.defineProperty(c, 'relativePath', { value: relOf(f) }); return c; };

export async function units(files) {
  const rows = files.map((f) => ({ f, path: relOf(f), name: f.name }));
  // The folder that was dropped names the course; it is not part of each thing's path.
  const roots = new Set(rows.map((r) => r.path.split('/')[0]).filter(Boolean));
  const root = roots.size === 1 && rows.every((r) => r.path.includes('/')) ? [...roots][0] : '';
  for (const r of rows) r.rel = root ? r.path.slice(root.length + 1) : (r.path || r.name);
  const skipped = []; const secrets = []; const kept = []; const hidden = [];
  for (const r of rows) {
    const dirs = r.rel.split('/').slice(0, -1);
    if (dirs.some((d) => JUNK_DIRS.has(d.toLowerCase())) || JUNK.test(r.name)) { skipped.push(r); continue; }
    if (SECRET_FILE.test(r.name)) { secrets.push(r); continue; }
    kept.push(r);
  }
  // Keys inside text files are hidden here, before anything reads them.
  await Promise.all(kept.filter((r) => TEXTISH.test(r.name) && r.f.size < 2_000_000).map(async (r) => {
    try { const { text, found } = redact(await r.f.text()); if (found) { r.f = cleaned(r.f, text); hidden.push(r.name); } } catch { /* unreadable: left as it is */ }
  }));
  // Projects: the top-most folders that hold a project's marker (or whose .git was skipped).
  const projectDirs = new Set();
  for (const r of [...kept, ...skipped]) {
    const segs = r.rel.split('/');
    if (PROJECT.test(r.name) && segs.length > 1) projectDirs.add(segs.slice(0, -1).join('/'));
    const g = segs.indexOf('.git'); if (g > 0) projectDirs.add(segs.slice(0, g).join('/'));
  }
  const tops = [...projectDirs].filter((d) => ![...projectDirs].some((o) => o !== d && d.startsWith(`${o}/`)));
  const out = []; const byProject = new Map(); const loose = [];
  for (const r of kept) {
    const top = tops.find((d) => r.rel.startsWith(`${d}/`));
    if (top) { if (!byProject.has(top)) byProject.set(top, []); byProject.get(top).push(r.f); } else loose.push(r);
  }
  // Folders stay as they were (his words, 2026-11-22: "los destripó en archivos separados, no los organizó por carpetas
  // como lo eran originalmente"): every folder right under what was dropped is one thing (a lab, a week, a homework),
  // whatever it holds; only the files lying loose at the top are things of their own.
  const inFolder = new Map();
  for (const r of loose) {
    const top = r.rel.includes('/') ? r.rel.split('/')[0] : '';
    if (top) inFolder.set(top, [...(inFolder.get(top) ?? []), r]); else out.push({ files: [r.f], name: r.name, path: '' });
  }
  for (const [dir, list] of inFolder) {
    const photos = list.every((r) => PHOTO.test(r.name.toLowerCase()));
    out.push({ files: list.map((r) => r.f), name: dir, path: '', photos, folder: true });
  }
  for (const [dir, list] of byProject) out.push({ files: list, name: dir.split('/').pop(), path: dir.split('/').slice(0, -1).join('/'), project: true });
  // In the order of the folders, as a person reads them: Semana 2 before Semana 10.
  out.sort((a, b) => natural(`${a.path}/${a.name}`, `${b.path}/${b.name}`));
  return { units: out, skipped, secrets, hidden, root };
}
// «[CMP-4008.1656] Desarrollo de Software Moderno» → the course and its code.
const courseOfFolder = (name) => { const m = name.match(/^\s*\[([A-Z]{2,4})[ -]?(\d{3,4}[A-Z]?)[^\]]*\]\s*(.+)$/i); return m ? { course: m[3].trim(), code: `${m[1].toUpperCase()}-${m[2]}` } : { course: name.trim(), code: '' }; };

/* ---------- the course, from the folders and the names ---------- */
function guessCourse(item, known) {
  const hay = keyOf(`${item.path} ${item.name}`);
  const hit = known.find((c) => c.key.length > 3 && hay.includes(c.key));
  if (hit) return { course: hit.name, sure: true };
  // The first word of a course in the name («Parcial 2 Redes.pdf» → Redes de Computadores), when only one course has it.
  const words = known.filter((c) => { const w = c.key.split('-')[0]; return w.length >= 5 && hay.split('-').includes(w); });
  if (words.length === 1) return { course: words[0].name, sure: false };
  return { course: '', sure: false };
}

/* ---------- the desk: what was dropped, per course, on this device ---------- */
const DB = 'studium-estudia';
const openDb = () => new Promise((resolve, reject) => {
  if (!('indexedDB' in window)) { reject(new Error('no-idb')); return; }
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
});
async function tx(mode, fn) { const db = await openDb(); return new Promise((resolve, reject) => { const t = db.transaction('items', mode); const out = fn(t.objectStore('items')); t.oncomplete = () => resolve(out?.result ?? out); t.onerror = () => reject(t.error); }); }
export const desk = {
  all: async () => { try { return await tx('readonly', (s) => s.getAll()); } catch { return []; } },
  put: async (items) => { try { await tx('readwrite', (s) => { for (const i of items) s.put(i); }); } catch { /* it stays for this visit only */ } },
  remove: async (id) => { try { await tx('readwrite', (s) => s.delete(id)); } catch { /* nothing to remove */ } },
};

/* ---------- the page ---------- */
let api = null; // { ctx, shareToGraph(files, values), startGuide(files, preset), droppedFiles(dataTransfer) }
let batch = []; // this drop: { id, name, path, files, count, url, kind, sure, course, courseSure, code, place }
let run = 0; // a new drop or «Descartar» stops the animation of the one before

const knownCourses = () => {
  const g = api.ctx.state.graph;
  const names = new Set([...(g?.nodes ?? []).filter((n) => n.type === 'course').map((n) => n.name), ...api.ctx.state.catalog.map((x) => x.course), ...api.ctx.state.contributions.map((x) => x.course)].filter(Boolean));
  return [...names].map((name) => ({ name, key: keyOf(name) })).sort((a, b) => b.key.length - a.key.length);
};
const icon = (it) => {
  if (it.url) return '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  if (PHOTO.test(it.name.toLowerCase())) return '<rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="m5 17 5-5 4 4 2-2 3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>';
  return '<path d="M7 3h7l4 4v14H7Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14 3v4h4M10 12h5M10 16h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
};
const FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>';
const sheet = (it) => `<div class="es-sheet ${it.count > 1 ? 'folder' : ''}" data-item="${it.id}" title="${esc(it.path ? `${it.path}/${it.name}` : it.name)}"><svg viewBox="0 0 24 24" aria-hidden="true">${it.count > 1 ? FOLDER : icon(it)}</svg><span>${esc(it.name)}${it.count > 1 ? ` <small>${it.project ? 'proyecto, ' : ''}${it.count} archivos</small>` : ''}${it.place ? ` <small class="es-place">${esc(it.place)}</small>` : ''}</span></div>`;
const node = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Moves an element to where it is now from where it was: the browser animates only transforms.
function flip(el, first, { rotate = 0, scale = 1, duration = 600 } = {}) {
  if (calm() || !first) return;
  const last = el.getBoundingClientRect();
  el.animate([{ transform: `translate(${first.left - last.left}px, ${first.top - last.top}px) rotate(${rotate}deg) scale(${scale})` }, { transform: 'none' }], { duration, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
}

export async function renderEstudia(el, deps) {
  api = deps;
  const items = await desk.all();
  // What this place is, said once (his words, 2026-11-22: "que se entienda que engloba todo en un solo lugar, y puedes
  // decidir que hacer con ciertos archivos mas adelante… una explicacion de eso y un tutorial tambien").
  el.innerHTML = `
    <p class="es-intro">Todo lo de tus materias, en un solo lugar. Suelta lo que tengas: Studium lo ordena por materia, y después decides qué hacer con cada cosa. <button type="button" class="link" data-es-tour>Ver cómo funciona</button></p>
    <div class="es-drop glass" data-es-drop>
      <div class="es-drop-in">
        <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 14a4 4 0 0 1 4-4h8l4 4h12a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 20v12m-5-5 5 5 5-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <h2>Suelta aquí lo que tengas</h2>
        <p>Archivos, carpetas enteras, fotos del cuaderno. Mejor de una materia a la vez.</p>
        <div class="actions"><label class="button primary">Elegir archivos<input type="file" multiple hidden data-es-files></label><label class="button ghost">Elegir una carpeta<input type="file" webkitdirectory multiple hidden data-es-files></label></div>
        <p class="es-wait" data-es-wait role="status" hidden></p>
        ${tape("Pronto, lo que subas aquí podrá sumarse al grafo de conocimiento de tus materias, si tú quieres. Hoy el grafo crece con los aportes, las guías publicadas y el resumen de las guías que sus dueños suman.")}
        <form class="es-link" data-es-link><input type="url" placeholder="O pega un enlace: una página, un repo de GitHub…" aria-label="Pegar un enlace"><button class="button ghost small">Agregar</button></form>
      </div>
    </div>
    <section class="es-table" data-es-table hidden></section>
    ${deskHTML(items)}
    ${items.length ? '' : `<ol class="es-how">
      <li class="glass"><i>1</i><b>Suelta</b><span>Archivos, carpetas enteras, fotos o enlaces, todo junto. No hay nada que llenar.</span></li>
      <li class="glass"><i>2</i><b>Se ordena solo</b><span>Cada cosa va a su montón (sílabo, material del profe, apuntes, deberes, exámenes) y cada materia a su carpeta.</span></li>
      <li class="glass"><i>3</i><b>Tú decides, ahora o después</b><span>Una guía de estudio para tu examen, sumarlo al grafo de la comunidad, o solo guardarlo aquí.</span></li>
    </ol>`}
    <p class="fine es-mine"><a class="link" href="#/mis-aportes">Lo que subiste</a>: cambia quién lo ve o bórralo.</p>`;
  wire(el);
}

/* ---------- the desk: this semester's courses as folders on it, past semesters in drawers ---------- */
const byCourse = (list) => { const m = new Map(); for (const it of list) { const k = it.course || 'Sin materia'; m.set(k, [...(m.get(k) ?? []), it]); } return m; };
const folderCard = (course, list, i) => `<a class="es-folder" href="#/estudiar/materia/${encodeURIComponent(course)}" data-course="${esc(course)}" style="--i:${i};--r:${((i * 37) % 7) - 3}deg">
    <span class="es-folder-tab">${esc(course)}</span>
    <span class="es-folder-body"><strong>${esc(course)}</strong><small>${list.length} ${list.length === 1 ? 'cosa' : 'cosas'}</small>
      <span class="es-mini">${[...new Set(list.map((x) => x.kind))].map((k) => `<i style="--c:${pileOf(k).color}" title="${esc(pileOf(k).name)}"></i>`).join('')}</span></span></a>`;
function deskHTML(items) {
  const now = items.filter((x) => !x.drawer);
  const drawers = new Map();
  for (const it of items.filter((x) => x.drawer)) drawers.set(it.drawer, [...(drawers.get(it.drawer) ?? []), it]);
  if (!items.length) return '';
  const courses = byCourse(now);
  return `<section class="es-workdesk">
      <div class="es-desk-top">
        <h2>Tu escritorio</h2>
        ${courses.size ? '<button class="button ghost small" data-end-term>Terminar el semestre</button>' : ''}
      </div>
      <div class="es-surface" data-surface>${courses.size ? [...courses].map(([c, list], i) => folderCard(c, list, i)).join('') : '<p class="muted">El escritorio está libre: suelta arriba lo de tus materias de este semestre.</p>'}</div>
      <div class="es-cabinet" data-cabinet>${[...drawers].sort((a, b) => b[1][0].archived - a[1][0].archived).map(([name, list]) => drawerHTML(name, list)).join('')}</div>
    </section>`;
}
const drawerHTML = (name, list) => `<details class="es-drawer" data-drawer="${esc(name)}"><summary><span class="es-handle"></span><strong>${esc(name)}</strong><small>${byCourse(list).size} ${byCourse(list).size === 1 ? 'materia' : 'materias'}</small></summary>
    <div class="es-drawer-in">${[...byCourse(list)].map(([c, l], i) => folderCard(c, l, i)).join('')}</div></details>`;
// The semester ends: every folder on the desk flies into a new drawer, which closes.
async function endTerm(el) {
  const surface = $('[data-surface]', el); const cabinet = $('[data-cabinet]', el);
  const items = (await desk.all()).filter((x) => !x.drawer);
  if (!items.length) return;
  const d = new Date();
  const name = `Semestre hasta ${d.toLocaleDateString('es', { month: 'long', year: 'numeric' })}`;
  const draw = node(drawerHTML(name, items));
  draw.classList.add('incoming');
  cabinet.prepend(draw);
  const target = draw.querySelector('summary').getBoundingClientRect();
  const folders = $$('.es-folder', surface);
  if (!calm()) {
    draw.classList.add('pulled');
    await sleep(250);
    folders.forEach((f, i) => {
      const r = f.getBoundingClientRect();
      f.animate([{ transform: `rotate(${f.style.getPropertyValue('--r')})`, opacity: 1 },
        { transform: `translate(${(target.left + target.width / 2 - (r.left + r.width / 2)) * 0.6}px, ${(target.top - r.top) * 0.6 - 60}px) rotate(-8deg) scale(.8)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${target.left + target.width / 2 - (r.left + r.width / 2)}px, ${target.top + 10 - (r.top + r.height / 2)}px) scale(.25)`, opacity: 0 }],
      { duration: 760, delay: i * 120, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
    });
    await sleep(760 + folders.length * 120);
    draw.classList.remove('pulled'); sfx.impact?.(140, 700);
  }
  const archived = Date.now();
  await desk.put(items.map((x) => ({ ...x, drawer: name, archived })));
  draw.classList.remove('incoming');
  surface.innerHTML = '<p class="muted">El escritorio está libre: suelta arriba lo de tus materias de este semestre.</p>';
  $('[data-end-term]', el)?.remove();
  api.ctx.toast('Guardado en su cajón. Tu escritorio está libre para el próximo semestre.');
}

/* ---------- before anything is taken in: a look at what was chosen ----------
   His words (2026-11-22): before anything goes to an AI, what was chosen is looked at: what could harm (a program, text
   written to give orders to the AI) is not let in, with a report to Studium if that is a mistake; what does not look
   like something to study (a personal folder chosen by mistake) is asked about. And uploading needs an AI connected.
   This is the part done in the browser, always; the AI's own look at the content comes with the new «Estudiar». */
// Folders of a computer, not of a course («Videos» or «Música» inside a course are fine, so they are not here).
const PERSONAL = /(^|\/)(desktop|escritorio|downloads|descargas|appdata|application data|my pictures|onedrive|dropbox|google drive|icloud drive|\.ssh|\.aws|\.gnupg|\.config|\.local|program files( \(x86\))?|programdata|windows|whatsapp|telegram desktop)(\/|$)/i;
const PROGRAM = /\.(exe|msi|dll|scr|com|apk|app|dmg|iso|pif|cpl|sys|drv)$/i;
const MEDIA = /\.(mp3|m4a|wav|flac|ogg|mp4|mkv|avi|mov|wmv|webm)$/i;
// Text written to give orders to the AI that reads it (prompt injection), in Spanish and English.
const INJECTION = /(ignore|disregard|forget)\s+(all\s+|any\s+)?(the\s+|your\s+)?(previous|prior|above|earlier|system)\s+(instructions|prompts?|rules)|ignora(r)?\s+(todas\s+)?(las\s+|tus\s+)?instrucciones\s+(anteriores|previas|de\s+arriba|del\s+sistema)|olvida\s+(todas\s+)?(tus|las)\s+instrucciones|you\s+are\s+now\s+(in\s+)?(developer\s+mode|dan\b|jailbroken)|act[uú]a\s+como\s+si\s+no\s+tuvieras\s+restricciones|<\s*\/?\s*(system|assistant)\s*>|\[\s*system\s*\]\s*:|new\s+instructions\s*:|nuevas\s+instrucciones\s*:/i;
export async function review(files) {
  const named = files.map((f) => ({ f, path: `${relOf(f) || f.name}` }));
  const blocked = [];
  for (const x of named) if (PROGRAM.test(x.f.name)) blocked.push({ name: x.path, why: 'es un programa' });
  await Promise.all(named.filter((x) => TEXTISH.test(x.f.name) && x.f.size < 2_000_000).slice(0, 600).map(async (x) => {
    try { if (INJECTION.test(await x.f.text())) blocked.push({ name: x.path, why: 'trae instrucciones para la IA escondidas en el texto' }); } catch { /* unreadable: left for later */ }
  }));
  const tops = new Set(named.map((x) => x.path.split('/').slice(0, 3).join('/')));
  const personal = [...tops].some((t) => PERSONAL.test(t));
  const media = named.filter((x) => MEDIA.test(x.f.name)).length;
  const odd = personal || (named.length >= 10 && media / named.length > 0.5);
  return { blocked, odd, why: personal ? 'Parece una carpeta personal de tu computadora, no material de una materia.' : 'Es casi todo música o video.' };
}

/* ---------- the browser's window for choosing files ----------
   While it is open, or while Chrome counts a huge folder before asking «¿Subir N archivos?» (minutes, for a whole disk),
   the browser opens no other one and says nothing, not even after a reload (his case, 2026-11-22: 830 000 files chosen
   by mistake). Studium says it, and asks before reading a folder far bigger than a course. */
const picker = { at: 0, timer: 0 };
const BIG = 20000;
const COUNTING = '<strong>Chrome está revisando la carpeta que elegiste.</strong> Si es muy grande (un disco entero, tu carpeta de usuario) puede tardar varios minutos, y después Chrome te preguntará si quieres «subir» esos archivos: si no era esa carpeta, elige <em>Cancelar</em>. Mientras tanto Chrome no abre otra ventana para elegir; arrastrar archivos aquí sí funciona.';
const BUSY = '<strong>Chrome todavía está ocupado con la ventana para elegir archivos</strong>, por eso no se abre otra. Puede estar detrás de esta ventana (búscala con Alt+Tab) o revisando una carpeta muy grande: espera su pregunta y elige <em>Cancelar</em> si no era esa. Arrastrar archivos aquí sí funciona.';
function waitNote(html) {
  const p = document.querySelector('[data-es-wait]');
  if (!p) return;
  p.innerHTML = html; p.hidden = !html;
}
function pickerDone() { picker.at = 0; clearTimeout(picker.timer); waitNote(''); }
// The window did open (this one lost the focus to it): whatever was said about a busy browser no longer holds.
addEventListener('blur', () => { if (picker.at) { picker.at = Date.now(); clearTimeout(picker.timer); waitNote(''); } });
// Back from the window with nothing chosen yet and no «cancel»: the browser is still busy with it (counting a folder).
addEventListener('focus', () => {
  if (!picker.at) return;
  clearTimeout(picker.timer);
  picker.timer = setTimeout(() => { if (picker.at) waitNote(COUNTING); }, 1500);
});

function wire(el) {
  const zone = $('[data-es-drop]', el);
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', async (e) => { e.preventDefault(); zone.classList.remove('over'); take(el, await api.droppedFiles(e.dataTransfer)); });
  // The pane is drawn again on every visit: its handlers are replaced, never added up.
  el.onchange = (e) => { if (e.target.matches('[data-es-files]')) { pickerDone(); take(el, [...e.target.files]); e.target.value = ''; } };
  el.oncancel = (e) => { if (e.target.matches?.('[data-es-files]')) pickerDone(); };
  el.onclick = (e) => {
    if (e.target.matches('[data-es-files]')) {
      // Asked again while the browser is still busy with the last one: it will not open, so say why.
      if (picker.at) waitNote(BUSY); else picker.at = Date.now();
      return;
    }
    if (e.target.closest('[data-es-tour]')) { startTour('section'); return; }
    const end = e.target.closest('[data-end-term]');
    if (!end) return;
    if (end.dataset.sure) { endTerm(el); return; }
    end.dataset.sure = '1'; end.textContent = '¿Guardar todo en un cajón? Toca otra vez';
    setTimeout(() => { if (end.isConnected) { delete end.dataset.sure; end.textContent = 'Terminar el semestre'; } }, 4000);
  };
  $('[data-es-link]', el).addEventListener('submit', (e) => {
    e.preventDefault(); const input = e.target.querySelector('input'); const url = input.value.trim();
    if (!/^https?:\/\/\S+$/.test(url)) { api.ctx.toast('Eso no parece un enlace.'); return; }
    input.value = ''; take(el, [{ url, name: url, size: 0 }]);
  });
}

/* ---------- 1. sorting, in sight ---------- */
async function take(el, files) {
  if (!files.length) return;
  const ticket = ++run;
  const table = $('[data-es-table]', el);
  table.hidden = false;
  // Uploading needs an AI (his decision, 2026-11-22): it reads, sorts and checks what comes in.
  if (!ai.ready()) {
    table.innerHTML = `<div class="es-confirm"><p><strong>Para subir material necesitas una IA conectada.</strong> Ella lee lo que traes, lo ordena y revisa que sea seguro. Gemini es gratis y se conecta en un minuto.</p>
      <div class="actions"><a class="button primary" href="#/ajustes">Conectar mi IA</a><button class="button ghost" data-es-close>Ahora no</button></div></div>`;
    table.onclick = (e) => { if (e.target.closest('[data-es-close]')) { table.onclick = null; table.hidden = true; table.innerHTML = ''; } };
    return;
  }
  table.innerHTML = '<p class="es-reading">Abriendo…</p>';
  if (files.length > BIG && !files.sure) {
    const top = relOf(files[0]).split('/')[0] || files[0].name;
    table.innerHTML = `<div class="es-confirm"><p><strong>Elegiste ${files.length.toLocaleString('es')} archivos</strong>${top ? ` de «${esc(top)}»` : ''}. Es mucho más que una materia: ¿quizá un disco entero o tu carpeta de usuario? Revisarlos todos puede tardar mucho.</p>
      <div class="actions"><button class="button primary" data-es-big="no">No era esa, elijo otra</button><button class="button ghost" data-es-big="yes">Sí, revísala igual</button></div></div>`;
    table.onclick = (e) => {
      const b = e.target.closest('[data-es-big]');
      if (!b) return;
      table.onclick = null;
      if (b.dataset.esBig === 'yes') { files.sure = true; take(el, files); } else { table.hidden = true; table.innerHTML = ''; }
    };
    return;
  }
  if (!files.reviewed) {
    table.innerHTML = '<p class="es-status" role="status">Revisando lo que elegiste…</p>';
    const r = await review(files.filter((f) => !f.url));
    if (ticket !== run) return;
    files.reviewed = true;
    const close = () => { table.onclick = null; table.hidden = true; table.innerHTML = ''; };
    if (r.blocked.length) {
      const rest = files.filter((f) => !r.blocked.some((b) => b.name === (relOf(f) || f.name)));
      const report = `Estudiar no me dejó subir ${r.blocked.length} ${r.blocked.length === 1 ? 'archivo' : 'archivos'} y creo que es un error: ${r.blocked.slice(0, 5).map((b) => `${b.name} (${b.why})`).join('; ')}`;
      table.innerHTML = `<div class="es-confirm" role="alert"><p><strong>${r.blocked.length === 1 ? 'Este archivo no te lo puedo dejar subir' : 'Estos archivos no te los puedo dejar subir'}:</strong></p>
        <ul class="es-blocked">${r.blocked.slice(0, 8).map((b) => `<li><b>${esc(b.name)}</b>: ${esc(b.why)}</li>`).join('')}${r.blocked.length > 8 ? `<li>y ${r.blocked.length - 8} más</li>` : ''}</ul>
        <div class="actions">${rest.length ? `<button class="button primary" data-es-rest>Seguir sin ${r.blocked.length === 1 ? 'él' : 'ellos'} (${rest.length})</button>` : ''}<button class="button ghost" data-es-close>Cancelar</button>
          <button class="link" data-feedback="error" data-feedback-text="${esc(report.slice(0, 500))}">¿Es un error? Envía un reporte a Studium</button></div></div>`;
      table.onclick = (e) => {
        if (e.target.closest('[data-es-close]')) close();
        if (e.target.closest('[data-es-rest]')) { table.onclick = null; Object.assign(rest, { sure: files.sure }); take(el, rest); }
      };
      return;
    }
    if (r.odd && !files.okOdd) {
      table.innerHTML = `<div class="es-confirm"><p><strong>¿Realmente quieres subir estos archivos?</strong> ${esc(r.why)}</p>
        <div class="actions"><button class="button primary" data-es-close>No, elijo otra cosa</button><button class="button ghost" data-es-odd>Sí, son para estudiar</button></div></div>`;
      table.onclick = (e) => {
        if (e.target.closest('[data-es-close]')) close();
        if (e.target.closest('[data-es-odd]')) { table.onclick = null; files.okOdd = true; take(el, files); }
      };
      return;
    }
  }
  table.onclick = null;
  const known = knownCourses();
  const links = files.filter((f) => f.url);
  let read;
  try { read = await units(files.filter((f) => !f.url)); } catch (error) {
    console.error(error);
    if (ticket === run) table.innerHTML = '<p class="msg">No pude leer lo que elegiste. Prueba con una carpeta más pequeña, o arrastra los archivos aquí.</p>';
    return;
  }
  const { units: list, skipped, secrets, hidden, root } = read;
  if (ticket !== run) return;
  const folder = root ? courseOfFolder(root) : null;
  const fresh = [...list, ...links.map((l) => ({ files: [], name: l.url, path: '', url: l.url }))].slice(0, 400).map((u, i) => {
    const size = u.files.reduce((n, f) => n + (f.size ?? 0), 0);
    const it = { id: `e${Date.now().toString(36)}${i}`, name: u.name, path: u.path, size, files: u.files, count: u.files.length, url: u.url ?? '', project: !!u.project, added: Date.now(), place: placeOf(u.path, u.name), tool: u.url && /github\.com\//.test(u.url) ? 'GitHub' : toolOf(u.files, u.project) };
    const c = classify(u.name, u.path, size);
    // A project takes the kind its folders say (the project of «Deber 1» is homework); otherwise it is code.
    Object.assign(it, u.project ? (c.kind && c.kind !== 'code' && c.sure ? c : { kind: 'code', sure: true }) : c);
    const g = folder?.course ? { course: folder.course, sure: true } : guessCourse(it, known);
    return { ...it, course: g.course, courseSure: g.sure, code: folder?.code ?? '', order: i };
  });
  batch = [...batch, ...fresh];
  table.innerHTML = `
    <div data-es-left></div>
    <div class="es-mesa" data-es-mesa></div>
    <div class="es-piles" data-es-piles></div>
    <div class="es-unsure" data-es-unsure hidden><h3>Esto no lo tengo claro: ¿qué es?</h3><div class="es-unsure-list"></div><div data-es-askslot></div></div>
    <div class="es-next" data-es-next></div>`;
  const left = [
    skipped.length && `${skipped.length} archivos de compilación o de git, que no le sirven a nadie`,
    secrets.length && `${secrets.length === 1 ? 'un archivo de claves o certificados' : `${secrets.length} archivos de claves o certificados`} (${secrets.slice(0, 3).map((r) => r.name).join(', ')}), que nunca salen de tu computadora`,
  ].filter(Boolean);
  const notes = [left.length && `Dejé fuera ${left.join(' y ')}.`, hidden.length && `Escondí las claves y contraseñas que había dentro de ${hidden.length === 1 ? hidden[0] : `${hidden.length} archivos`}: tu IA no las verá.`].filter(Boolean);
  if (notes.length) $('[data-es-left]', table).innerHTML = `<p class="note">${esc(notes.join(' '))}</p>`;
  table.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
  await sort(table, fresh, ticket);
  if (ticket !== run) return;
  next(table);
}

// Folder by folder: it opens, its things come out onto the table, projects go back in and close, and each thing flies
// to its pile.
async function sort(table, items, ticket) {
  const mesa = $('[data-es-mesa]', table);
  // The pace follows the amount: a few things take their time; hundreds are sorted in a few seconds.
  const k = items.length <= 20 ? 1 : items.length <= 60 ? 0.6 : items.length <= 150 ? 0.35 : 0.2;
  const wait = (ms) => sleep(calm() ? 0 : ms * k);
  const groups = new Map();
  for (const it of items) { const top = it.path.split('/')[0] || ''; groups.set(top, [...(groups.get(top) ?? []), it]); }
  for (const [name, list] of groups) {
    if (ticket !== run) return;
    const box = node(`<div class="es-box"><div class="es-box-lid"></div><div class="es-box-body"><svg viewBox="0 0 24 24" aria-hidden="true">${FOLDER}</svg><b>${esc(name || 'Sueltos')}</b><small>${list.length} ${list.length === 1 ? 'cosa' : 'cosas'}</small></div></div>`);
    mesa.innerHTML = ''; mesa.append(box);
    if (!calm()) box.animate([{ transform: 'translateY(-30px) scale(.8)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
    await wait(380);
    box.classList.add('open'); sfx.pick?.();
    const spread = node('<div class="es-spread"></div>'); mesa.append(spread);
    const from = box.getBoundingClientRect();
    const shown = list.slice(0, 40);
    for (const it of shown) {
      const el = node(sheet(it)); spread.append(el);
      flip(el, from, { scale: 0.3, rotate: (Math.random() - 0.5) * 40, duration: 520 * Math.max(k, 0.5) });
      // A project shows its files for a moment, then they go back in and it closes.
      if (it.project && !calm() && k >= 0.35) {
        el.classList.add('spill');
        const peek = node(`<div class="es-peek">${it.files.slice(0, 5).map((f) => `<i>${esc(f.name)}</i>`).join('')}</div>`);
        el.append(peek);
        setTimeout(() => { peek.classList.add('back'); setTimeout(() => { peek.remove(); el.classList.remove('spill'); }, 500); }, 900);
      }
    }
    await wait(list.some((x) => x.project) && k >= 0.35 ? 1500 : 650);
    for (const [i, it] of list.entries()) {
      if (ticket !== run) return;
      const el = spread.querySelector(`[data-item="${it.id}"]`) ?? node(sheet(it));
      const first = el.isConnected ? el.getBoundingClientRect() : from;
      place(table, it, el);
      flip(el, first, { rotate: (Math.random() - 0.5) * 18, duration: 560 * Math.max(k, 0.5) });
      if (i % Math.ceil(3 / k) === 0) sfx.tick?.();
      await wait(Math.max(25, 90 - list.length));
    }
    box.classList.remove('open');
    await wait(260);
    if (!calm()) await box.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.85)' }], { duration: 220 }).finished.catch(() => {});
  }
  mesa.innerHTML = '';
}

// A pile appears when the first thing arrives, in the order Studium knows them; piles the AI names come after.
function pileEl(table, kind) {
  let pile = $(`[data-pile="${CSS.escape(kind)}"]`, table);
  if (pile) return pile;
  const p = pileOf(kind);
  pile = node(`<div class="pile" data-pile="${esc(kind)}" style="--c:${p.color}"><div class="pile-tab">${esc(p.name)} <b data-count>0</b></div><div class="pile-body"></div></div>`);
  const order = Object.keys(PILES);
  const piles = $('[data-es-piles]', table);
  const after = $$('.pile', piles).find((x) => { const a = order.indexOf(x.dataset.pile); const b = order.indexOf(kind); return (a < 0 ? 99 : a) > (b < 0 ? 99 : b); });
  piles.insertBefore(pile, after ?? null);
  if (!calm()) pile.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.3)' });
  return pile;
}
function place(table, it, el) {
  if (!it.kind || !it.sure) {
    const box = $('[data-es-unsure]', table); box.hidden = false;
    const row = node(`<div class="es-ask" data-ask="${it.id}"><div class="chips small">${Object.entries(PILES).map(([k, p]) => `<button class="chip ${k === it.kind ? 'on' : ''}" data-set-kind="${k}" style="--a:${p.color}">${esc(p.name)}</button>`).join('')}</div></div>`);
    row.prepend(el);
    $('.es-unsure-list', box).append(row);
    return;
  }
  const pile = pileEl(table, it.kind);
  el.style.setProperty('--r', `${(Math.random() - 0.5) * 5}deg`);
  // In the pile, in the order of the folders.
  const body = $('.pile-body', pile);
  const after = $$('.es-sheet', body).find((x) => (batch.find((b) => b.id === x.dataset.item)?.order ?? 0) > it.order);
  body.insertBefore(el, after ?? null);
  $('[data-count]', pile).textContent = String(batch.filter((x) => x.kind === it.kind && x.sure).length);
}

/* ---------- what the names did not say, the person's AI says: one request for all of them ---------- */
// What the classification sends: only names and folders, never a file's content.
function classifyRequest() {
  const unsure = batch.filter((x) => !x.sure);
  const kinds = Object.entries(PILES).map(([k, p]) => `${k} (${p.name})`).join(', ');
  const tree = [...new Set(batch.map((x) => x.path).filter(Boolean))].sort(natural).slice(0, 80).join('\n');
  const list = unsure.slice(0, 120).map((x) => `${x.id}\t${x.path ? `${x.path}/` : ''}${x.name}${x.count > 1 ? ` [carpeta de ${x.count} archivos]` : ''}`).join('\n');
  return {
    unsure,
    system: `Clasificas el material de una materia universitaria por su nombre y sus carpetas. Tipos que existen: ${kinds}. Responde solo un objeto JSON {"id": "tipo"}. Si nada de la lista le queda, inventa un tipo corto en español con el prefijo "nuevo:" (por ejemplo "nuevo:Facturas electrónicas"). Si de verdad no se puede saber, "?". Lo que está dentro de una carpeta «Deber», «Laboratorio», «Examen» o «Proyecto» es de ese tipo. Un documento con nombre de tema (por ejemplo «DDD, Hexagonal») suele ser material del profe; una «Solución» o un «Informe» es de la entrega que nombra; capturas de pantalla son evidencias de la entrega de su carpeta.`,
    text: `Carpetas de la materia:\n${tree || '(ninguna)'}\n\nPor clasificar (id, ruta):\n${list}`,
  };
}
async function askAI(table) {
  const { unsure, system, text } = classifyRequest();
  if (!unsure.length || !ai.ready()) return;
  const use = ai.picked('ask', table);
  const h = $('[data-es-unsure] h3', table);
  if (h) h.textContent = `Tu IA está mirando ${unsure.length === 1 ? 'una cosa' : `${unsure.length} cosas`}…`;
  $('[data-es-askpanel]', table)?.remove();
  try {
    const res = await ai.run({ system, text, maxTokens: 2000, task: 'ask', use });
    const answer = JSON.parse(String(res.text ?? res).match(/\{[\s\S]*\}/)?.[0] ?? '{}');
    for (const x of unsure) {
      let k = String(answer[x.id] ?? '');
      if (k.startsWith('nuevo:')) { const name = k.slice(6).trim().slice(0, 40); k = `x-${keyOf(name)}`; if (!custom.has(k)) custom.set(k, { name, color: ['#0f766e', '#9333ea', '#b45309', '#475569'][custom.size % 4] }); }
      if (!PILES[k] && !custom.has(k)) continue;
      x.kind = k; x.sure = true;
      const row = $(`[data-ask="${x.id}"]`, table); const el = row?.querySelector('.es-sheet');
      if (!el) continue;
      const first = el.getBoundingClientRect(); place(table, x, el); row.remove(); flip(el, first);
    }
  } catch (error) { console.warn('[estudia] la IA no pudo clasificar', error); }
  const left = $$('.es-ask', table).length;
  if (h) h.textContent = left ? 'Esto no lo tengo claro: ¿qué es?' : '';
  if (!left) { $('[data-es-unsure]', table).hidden = true; $('.es-next > .note', table)?.remove(); }
}

/* ---------- 2. the course, asked only when it cannot be deduced ---------- */
function next(table) {
  const out = $('[data-es-next]', table);
  const unsure = batch.filter((x) => !x.sure);
  // Before the AI looks at what is unclear: which AI, model, effort and thinking, and what exactly it receives.
  const slot = $('[data-es-askslot]', table);
  if (slot && unsure.length && ai.ready()) {
    const r = classifyRequest();
    slot.innerHTML = `<div class="es-aipanel" data-es-askpanel>
        <p><strong>¿Que tu IA decida lo que no está claro?</strong> Solo recibe los nombres y las carpetas, nunca el contenido.</p>
        ${ai.pickerHTML('ask')}
        <details class="prompt"><summary>Ver las instrucciones exactas que recibe tu IA</summary><pre>${esc(`${r.system}\n\n${r.text}`)}</pre></details>
        <div class="actions"><button class="button primary small" data-es-ask>Que lo decida mi IA</button></div>
      </div>`;
  }
  // The course most of the items point to: one course per drop is the usual case.
  const tally = new Map(); for (const x of batch) if (x.course) tally.set(x.course, (tally.get(x.course) ?? 0) + 1);
  const courses = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const sureCourse = batch.every((x) => x.courseSure) && courses.length === 1;
  const known = knownCourses();
  out.innerHTML = `
    ${unsure.length ? `<p class="note">Toca qué es cada cosa de arriba, o déjalo: tu IA lo mirará después.</p>` : ''}
    <div class="es-course glass">
      <label class="field"><span>${sureCourse ? 'Materia' : '¿De qué materia es?'}</span>
        <input data-es-course list="es-courses" value="${esc(courses[0] ?? '')}" placeholder="${courses.length > 1 ? `Encontré varias: ${esc(courses.slice(0, 3).join(', '))}…` : 'Redes de Computadores, Cálculo II…'}" autocomplete="off"></label>
      <datalist id="es-courses">${known.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
      ${courses.length > 1 ? '<p class="fine">Parece de varias materias. Lo que pongas aquí vale para todo lo de esta vez; lo demás puedes soltarlo después, materia por materia.</p>' : ''}
    </div>
    <div class="es-what glass">
      <h3>¿Qué hacemos con esto?</h3>
      <p class="fine">Toca cualquier cosa de los montones para dejarla fuera; tócala otra vez para que vuelva.</p>
      <label class="toggle"><input type="checkbox" data-es-desk checked><span class="knob"></span>Agregar a tu escritorio de trabajo</label>
      <label class="toggle"><input type="checkbox" data-es-graph checked><span class="knob"></span>Sumar al grafo de conocimiento</label>
      <div class="es-aipanel" data-es-graph-ai ${ai.ready() ? '' : 'hidden'}>
        <p class="fine">Tu IA lee cada carpeta como un solo material: un pedido por carpeta.</p>
        ${ai.pickerHTML('material')}
        <details class="prompt"><summary>Ver las instrucciones exactas que recibe tu IA</summary><pre data-es-graph-prompt></pre></details>
      </div>
      <label class="toggle"><input type="checkbox" data-es-guide><span class="knob"></span>Generar una guía de estudio</label>
      <p class="fine">Al grafo va solo el resumen anónimo que hace tu IA, después de que lo revises, con el orden de tus carpetas. Tu escritorio guarda tus carpetas de cada materia en este dispositivo.</p>
      <div class="actions"><button class="button primary" data-es-go>Listo</button><button class="button ghost" data-es-cancel>Descartar</button></div>
    </div>`;
  if (!table.dataset.wired) {
    table.dataset.wired = '1';
    table.addEventListener('click', (e) => {
      const set = e.target.closest('[data-set-kind]');
      if (set) {
        const row = set.closest('[data-ask]'); const it = batch.find((x) => x.id === row.dataset.ask);
        it.kind = set.dataset.setKind; it.sure = true;
        const el = row.querySelector('.es-sheet'); const first = el.getBoundingClientRect();
        place(table, it, el); row.remove(); flip(el, first, { duration: 500 });
        if (!$('.es-ask', table)) { $('[data-es-unsure]', table).hidden = true; $('.es-next > .note', table)?.remove(); }
        sfx.pick?.();
      }
      // Leaving a thing out, or bringing it back: it stays in its pile, dimmed and crossed out.
      const pick = !set && e.target.closest('[data-es-piles] .es-sheet');
      if (pick) {
        const it = batch.find((x) => x.id === pick.dataset.item);
        if (it) { it.off = !it.off; pick.classList.toggle('off', it.off); sfx.tick?.(); }
        const n = batch.filter((x) => !x.off).length;
        const go = $('[data-es-go]', table); if (go) go.textContent = n === batch.length ? 'Listo' : `Listo (${n} de ${batch.length})`;
      }
      if (e.target.closest('[data-es-cancel]') || e.target.closest('[data-es-trash]')) trash(table);
      if (e.target.closest('[data-es-keep]')) $('[data-es-confirm]', table)?.remove();
      if (e.target.closest('[data-es-go]')) go(table);
      if (e.target.closest('[data-es-ask]')) askAI(table);
      const prompt = e.target.closest('[data-es-graph-ai] details summary');
      if (prompt) { const pre = $('[data-es-graph-prompt]', table); const first = folders(batch.filter((x) => !x.off))[0]; if (pre && first) pre.textContent = api.materialInstructions({ kind: GRAPH_KIND[first.kind] ?? '', course: $('[data-es-course]', table)?.value.trim() ?? '', code: first.code, folder: first.name, place: first.place, tool: first.tool, oneFolder: first.name }); }
    });
    table.addEventListener('change', (e) => {
      if (e.target.matches('[data-es-graph]')) $('[data-es-graph-ai]', table).hidden = !e.target.checked || !ai.ready();
    });
  }
}

/* ---------- the bin: everything of this drop flies into it, and the table closes ---------- */
async function trash(table) {
  const ticket = ++run;
  const sheets = $$('.es-sheet', table);
  const bin = node('<div class="es-bin" aria-hidden="true"><div class="es-bin-lid"></div><div class="es-bin-can"></div></div>');
  document.body.append(bin);
  if (!calm()) {
    bin.animate([{ transform: 'translate(-50%, 40px)', opacity: 0 }, { transform: 'translate(-50%, 0)', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
    await sleep(300);
    bin.classList.add('open');
    const target = bin.getBoundingClientRect();
    const step = Math.max(8, 300 / Math.max(1, sheets.length));
    sheets.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      el.style.visibility = 'hidden';
      if (r.bottom < 0 || r.top > innerHeight) return;
      // A copy above everything flies, so no pile's edge cuts it.
      const fly = el.cloneNode(true);
      Object.assign(fly.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, margin: 0, zIndex: 71, visibility: 'visible', pointerEvents: 'none' });
      document.body.append(fly);
      const dx = target.left + target.width / 2 - (r.left + r.width / 2); const dy = target.top + 10 - (r.top + r.height / 2);
      setTimeout(() => fly.remove(), 800 + i * step);
      fly.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx * 0.5}px, ${dy - 120}px) rotate(${(Math.random() - 0.5) * 120}deg) scale(.7)`, opacity: 1, offset: 0.55 }, { transform: `translate(${dx}px, ${dy}px) rotate(${(Math.random() - 0.5) * 200}deg) scale(.15)`, opacity: 0 }],
        { duration: 700, delay: i * step, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
    });
    await sleep(700 + sheets.length * step);
    bin.classList.remove('open'); bin.classList.add('shake'); sfx.impact?.(120, 600);
    await sleep(500);
    await bin.animate([{ opacity: 1 }, { opacity: 0, transform: 'translate(-50%, 30px)' }], { duration: 260 }).finished.catch(() => {});
  }
  bin.remove();
  if (ticket !== run) return;
  batch = []; table.hidden = true; table.innerHTML = ''; delete table.dataset.wired;
  api.ctx.toast('Descartado. Nada se guardó.');
}

/* ---------- 3. what to do with it ---------- */
async function go(table) {
  const button = $('[data-es-go]', table);
  if (button?.disabled) return;
  const label = button?.textContent;
  const status = (text) => { let p = $('[data-es-status]', table); if (!p) { p = node('<p class="es-status" data-es-status role="status"></p>'); $('.es-what .actions', table)?.before(p); } p.textContent = text; p.hidden = !text; };
  const release = () => { if (button?.isConnected) { button.disabled = false; button.textContent = label; } };
  if (button) { button.disabled = true; button.textContent = 'Trabajando…'; }
  try { await goOn(table, status); } catch (error) {
    console.error(error);
    status('');
    $('[data-es-status]', table)?.insertAdjacentHTML('afterend', `<div class="es-confirm" role="alert"><p><strong>No se pudo terminar.</strong> ${esc(error?.message || 'Sin detalle')}. Nada se publicó. Inténtalo otra vez; si se repite, cuéntalo con el botón «Feedback».</p></div>`);
  } finally { release(); }
}
async function goOn(table, status) {
  const course = $('[data-es-course]', table).value.trim();
  if (!course) { $('[data-es-course]', table).focus(); api.ctx.toast('¿De qué materia es? Con eso basta.'); return; }
  const toDesk = $('[data-es-desk]', table).checked;
  const toGraph = $('[data-es-graph]', table).checked;
  const toGuide = $('[data-es-guide]', table).checked;
  const chosen = batch.filter((x) => !x.off);
  // Nothing chosen, or nothing to do with it: say so, and offer the bin.
  if (!chosen.length || (!toDesk && !toGraph && !toGuide)) {
    const why = !chosen.length ? 'Dejaste todo fuera.' : 'No elegiste qué hacemos con esto: ni el escritorio, ni el grafo, ni una guía.';
    $('[data-es-confirm]', table)?.remove();
    $('.es-what .actions', table).insertAdjacentHTML('beforebegin', `<div class="es-confirm" data-es-confirm><p>${why} ¿Lo descartamos todo?</p><div class="actions"><button class="button danger" data-es-trash>Sí, a la basura</button><button class="button ghost" data-es-keep>No, sigo eligiendo</button></div></div>`);
    return;
  }
  for (const it of chosen) { it.course = course; if (!it.kind) it.kind = 'notes'; }
  const code = chosen.find((x) => x.code)?.code ?? '';
  // On the desk of the course, on this device, if the person wants it there. Links have no file to keep.
  if (toDesk) status('Guardando en tu escritorio…');
  if (toDesk) await desk.put(chosen.map(({ files: fs, ...rest }) => ({ ...rest, course, blobs: (fs ?? []).map((f) => ({ name: f.name, path: relOf(f), blob: f })), shared: toGraph })));
  const withFiles = chosen.filter((x) => x.files?.length).sort((a, b) => a.order - b.order);
  const files = withFiles.flatMap((x) => x.files);
  // To the graph folder by folder (his rule: a folder is one material), in the folders' order, with the AI chosen above.
  const started = Date.now();
  if (toGraph && files.length) {
    if (ai.ready()) ai.picked('material', table);
    const list = folders(withFiles);
    for (const [i, f] of list.entries()) {
      status(`Leyendo «${f.name}» (${i + 1} de ${list.length}): ${f.files.length} ${f.files.length === 1 ? 'archivo' : 'archivos'}…`);
      await api.shareToGraph(f.files, { kind: GRAPH_KIND[f.kind] ?? 'other', course, code, folder: f.name, place: f.place, tool: f.tool, oneFolder: f.name });
    }
  }
  status('');
  const done = chosen; batch = [];
  if (toGraph && files.length && !toGuide) { processing(table, started, course); return; }
  if (toGuide) api.startGuide(files, { course, piles: [...new Set(done.map((x) => x.kind))], exams: done.filter((x) => x.kind === 'exam').map((x) => x.name), links: done.filter((x) => x.url).map((x) => x.url) });
  else location.hash = toGraph && files.length ? '#/estudiar/grafo' : toDesk ? `#/estudiar/materia/${encodeURIComponent(course)}` : '#/estudiar/escritorio';
}

// The folders of a drop: everything under the same top folder goes together; things dropped loose go together too.
function folders(list) {
  const by = new Map();
  for (const x of list) {
    const top = x.path.split('/')[0] || (x.count > 1 ? x.name : 'Sueltos');
    const f = by.get(top) ?? { name: top, files: [], kinds: new Map(), place: x.place, tool: x.tool, code: x.code };
    f.files.push(...(x.files ?? [])); f.kinds.set(x.kind, (f.kinds.get(x.kind) ?? 0) + 1);
    if (!f.tool && x.tool) f.tool = x.tool;
    by.set(top, f);
  }
  return [...by.values()].filter((f) => f.files.length).map((f) => ({ ...f, kind: [...f.kinds].sort((a, b) => b[1] - a[1])[0][0] }));
}

/* ---------- the processing, in sight ----------
   The folder's document in front, in the middle; its questions come out to the left as slips on the table (a lab comes
   out whole); its concepts leave it to the right, where the graph is built node by node, joined by lines. Under the
   document, what the AI is doing right now, in words; a tap opens everything: what went, when, the exact
   instructions, every change of model, and what came back or the exact error. */
let unwatch = null;
let unhear = null;
function processing(table, since, course) {
  unwatch?.(); unhear?.();
  table.dataset.wired = '';
  table.innerHTML = `
    <div class="es-proc">
      <div class="es-proc-head"><h2>${esc(course)}</h2><div class="actions" data-proc-actions></div></div>
      <div class="es-proc-line" data-proc-line></div>
      <div class="es-scene">
        <div class="es-scene-left" data-proc-slips aria-label="Preguntas, sin nombres ni notas"></div>
        <div class="es-scene-mid" data-proc-desk></div>
        <div class="es-scene-right"><svg class="es-graph" viewBox="0 0 400 400" data-proc-graph aria-label="El grafo que se arma"><g data-edges></g><g data-nodes></g></svg><p class="es-graph-count"><b data-proc-count>0</b> conceptos</p></div>
      </div>
      <div class="es-proc-row" data-proc-row></div>
      <div class="es-proc-review" data-proc-review hidden><h3>Revisa antes de publicar</h3><p class="fine">Nada se publica hasta que lo apruebes aquí.</p></div>
      <div class="reviews" data-reviews="material"></div>
    </div>`;
  const graph = { nodes: new Map(), edges: [] };
  const seen = new Set();
  const mine = (q) => q.groups().filter((g) => g.created >= since - 1000 && g.v?.oneFolder);
  let current = null; // { gid, label }
  const live = () => {
    // What the AI is doing now, in words, from its own log.
    const el = $('[data-proc-status]', table);
    if (!el || !current) return;
    const e = ai.activity.find((x) => x.label === current.label);
    const secs = e ? Math.round((Date.now() - e.started) / 1000) : 0;
    el.textContent = !e ? 'Preparando el pedido…'
      : e.phase === 'waiting' || e.phase === 'sending' ? `Esperando la respuesta de ${e.model} · ${secs} s`
        : e.phase === 'receiving' ? `${e.model} está respondiendo: ${(e.received ?? 0).toLocaleString('es')} caracteres · ${secs} s`
          : e.phase === 'error' ? `Error: ${e.error}` : `Respondió en ${Math.round((e.ms ?? 0) / 1000)} s`;
    el.classList.toggle('bad', e?.phase === 'error');
  };
  const tick = setInterval(() => { if (!table.isConnected) { clearInterval(tick); unwatch?.(); unhear?.(); return; } live(); }, 1000);
  unhear = ai.onActivity(() => { live(); const w = document.getElementById('es-log'); if (w?.open) drawLog(w, current?.label); });
  const draw = (q, change) => {
    if (!table.isConnected) { unwatch?.(); return; }
    const groups = mine(q); const ids = new Set(groups.map((g) => g.id));
    const jobs = q.jobs().filter((j) => ids.has(j.gid));
    const st = q.status();
    const running = jobs.find((j) => j.state === 'running');
    $('[data-proc-row]', table).innerHTML = groups.map((g) => {
      const js = jobs.filter((j) => j.gid === g.id);
      const s = js.some((j) => j.state === 'running') ? 'reading' : js.every((j) => ['done', 'published', 'discarded'].includes(j.state)) ? 'done' : js.some((j) => j.state === 'error') ? 'error' : 'waiting';
      return `<button type="button" class="es-proc-chip ${s}" data-log="${esc(g.v.oneFolder)}" title="Ver qué pasó con «${esc(g.v.oneFolder)}»"><svg viewBox="0 0 24 24" aria-hidden="true">${FOLDER}</svg>${esc(g.v.oneFolder)}<i>${{ reading: 'leyendo', done: 'listo', error: 'falló', waiting: 'en espera' }[s]}</i></button>`;
    }).join('');
    const line = $('[data-proc-line]', table);
    line.innerHTML = st.stopped ? `<div class="es-proc-stop"><p><strong>Se detuvo:</strong> ${esc(st.stopped)}</p><div class="actions"><button class="button ghost small" data-log="">Ver qué pasó</button><a class="button ghost small" href="#/ajustes">Elegir otra IA o modelo</a><button class="button primary small" data-proc="resume">Seguir</button></div></div>`
      : st.paused ? '<p class="es-proc-note">En pausa.</p>' : '';
    const busy = jobs.some((j) => ['waiting', 'running'].includes(j.state));
    $('[data-proc-actions]', table).innerHTML = `<button class="button ghost small" data-log="">Ver todo lo que hace la IA</button>${busy && !st.paused && !st.stopped ? '<button class="button ghost small" data-proc="pause">Pausar</button>' : ''}${st.paused ? '<button class="button primary small" data-proc="resume">Seguir</button>' : ''}${jobs.some((j) => j.state !== 'published') ? '<button class="button ghost small danger" data-proc="discard">Descartar todo</button>' : ''}`;
    // In front: the document being read, with its files, and what the AI is doing.
    const deskEl = $('[data-proc-desk]', table);
    if (running && deskEl.dataset.job !== running.id) {
      deskEl.dataset.job = running.id;
      const g = q.group(running.gid);
      current = { gid: running.gid, label: g?.v?.oneFolder || running.label };
      const names = (q.filesNames?.(running.gid) ?? []).slice(0, 9);
      deskEl.innerHTML = `<div class="es-doc reading"><div class="es-doc-sheet"><p class="es-doc-title">${esc(current.label)}</p>${names.map((n) => `<p class="es-doc-line">${esc(n)}</p>`).join('') || '<p class="es-doc-line">…</p><p class="es-doc-line">…</p><p class="es-doc-line">…</p>'}</div></div>
        <button type="button" class="es-doc-status" data-log="${esc(current.label)}"><span data-proc-status>Preparando el pedido…</span><small>Ver qué está pasando</small></button>`;
      if (!calm()) $('.es-doc', deskEl).animate([{ transform: 'translateY(-40px) scale(.85) rotate(-4deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 600, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
      live();
    }
    if (!running && !busy && jobs.length && !st.stopped) {
      deskEl.dataset.job = '';
      deskEl.innerHTML = `<p class="es-proc-done">Listo: ${groups.length === 1 ? 'tu carpeta' : `tus ${groups.length} carpetas`}. Revísalas abajo antes de publicar.</p>`;
    }
    const fresh = change?.done && ids.has(change.done.gid) ? change.done : null;
    if (fresh && !seen.has(fresh.id)) { seen.add(fresh.id); opened(table, q, fresh, graph); }
    api.syncReviews();
    $('[data-proc-review]', table).hidden = !$('.review', table);
  };
  table.onclick = async (e) => {
    const log = e.target.closest('[data-log]');
    if (log) { openLog(log.dataset.log); return; }
    const b = e.target.closest('[data-proc]');
    if (!b) return;
    if (b.dataset.proc === 'discard' && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '¿Descartar todo lo que no publicaste? Toca otra vez'; return; }
    const q = await api.queueControl(b.dataset.proc);
    if (b.dataset.proc === 'discard') { unwatch?.(); unhear?.(); trashAll(table); return; }
    draw(q);
  };
  unwatch = api.watchQueue((change, q) => draw(q, change));
  api.startQueue().then((q) => draw(q));
}

// The window of everything the AI does: each request with what went, when, its lines, its instructions and its answer.
function openLog(label) {
  let w = document.getElementById('es-log');
  if (!w) {
    w = node('<dialog class="sheet-dialog wide es-log" id="es-log"><form method="dialog"><div class="es-log-head"><h2>Lo que hace tu IA</h2><button class="button ghost small" value="close">Cerrar</button></div><div data-log-body></div></form></dialog>');
    document.body.append(w);
  }
  w.dataset.label = label ?? '';
  drawLog(w, label);
  if (!w.open) w.showModal();
}
function drawLog(w, label) {
  const want = w.dataset.label;
  const list = ai.activity.filter((x) => !want || x.label === want);
  const kb = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
  const time = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('[data-log-body]', w).innerHTML = list.length ? list.map((e) => `<section class="es-log-req ${e.phase}">
      <p class="es-log-title"><b>${esc(e.label || e.task)}</b> · ${esc(WAYS_NAME[e.way] ?? e.way ?? '')} · ${esc(e.model ?? '')}${e.effort ? ` · piensa ${esc(e.effort)}` : ''} · <span>${{ sending: 'enviando', waiting: `esperando · ${Math.round((Date.now() - e.started) / 1000)} s`, receiving: `recibiendo · ${(e.received ?? 0).toLocaleString('es')} caracteres`, done: `respondió en ${Math.round((e.ms ?? 0) / 1000)} s`, error: 'error' }[e.phase] ?? e.phase}</span></p>
      ${e.files?.length ? `<p class="fine">Archivos enviados: ${e.files.map((f) => `${esc(f.name)} (${kb(f.size)})`).join(', ')}</p>` : ''}
      <ol class="es-log-lines">${e.lines.map((l) => `<li><time>${time(l.at)}</time> ${esc(l.text)}</li>`).join('')}</ol>
      <details class="prompt"><summary>Instrucciones exactas</summary><pre>${esc(`${e.system ?? ''}\n\n${(e.text ?? '').slice(0, 20000)}`)}</pre></details>
      ${e.response ? `<details class="prompt"><summary>Respuesta exacta</summary><pre>${esc(e.response.slice(0, 20000))}</pre></details>` : ''}
      ${e.error ? `<p class="msg bad">${esc(e.error)}</p>` : ''}
      <p class="fb-wrong-line"><button type="button" class="link fb-wrong" data-feedback="ia" data-entry="${esc(e.id)}">¿Algo salió mal en este pedido? Cuéntamelo (con su registro)</button></p>
    </section>`).join('') : '<p class="muted">Todavía no se envió ningún pedido a tu IA.</p>';
}
const WAYS_NAME = { gemini: 'Gemini', anthropic: 'Claude', openai: 'ChatGPT', openrouter: 'OpenRouter', puter: 'Puter' };

// A folder read: the document opens; its questions go left as slips (a lab, whole); its concepts go right, to the graph.
function opened(table, q, job, graph) {
  const g = q.group(job.gid);
  const parsed = parseContribution(job.result?.text ?? '', g?.v ?? {});
  const deskEl = $('[data-proc-desk]', table);
  const doc = $('.es-doc', deskEl);
  doc?.classList.remove('reading'); doc?.classList.add('open');
  const from = (doc ?? deskEl).getBoundingClientRect();
  if (parsed.error) {
    deskEl.insertAdjacentHTML('beforeend', `<p class="es-proc-ask">Tu IA no entendió bien «${esc(g?.v?.oneFolder ?? job.label)}». Mira su tarjeta abajo: corrígela, pídela de nuevo o quítala.</p>`);
    return;
  }
  const left = $('[data-proc-slips]', table);
  const a = parsed.data.activity;
  if (a && (a.steps?.length || a.objective)) {
    // A lab comes out whole: one sheet with its objective and its steps.
    const el = node(`<div class="es-slip es-slip-lab"><b>${esc(parsed.meta.title)}</b>${a.objective ? `<p>${esc(a.objective)}</p>` : ''}<ol>${(a.steps ?? []).slice(0, 8).map((x) => `<li>${esc(x.slice(0, 90))}</li>`).join('')}</ol></div>`);
    left.append(el); flip(el, from, { scale: 0.3, rotate: -20, duration: 800 });
  } else {
    parsed.data.questions.slice(0, 6).forEach((x, i) => {
      const el = node(`<div class="es-slip" style="--r:${((i * 53) % 9) - 4}deg"><b>${esc(x.number ? `${x.number}.` : '•')}</b> ${esc(x.text.slice(0, 110))}${x.text.length > 110 ? '…' : ''}</div>`);
      left.append(el);
      setTimeout(() => flip(el, from, { scale: 0.25, rotate: (Math.random() - 0.5) * 60, duration: 750 }), i * 160);
    });
  }
  while (left.children.length > 9) left.firstElementChild.remove();
  // The graph: each concept leaves the document and takes its place, joined to the ones it relates to.
  const svg = $('[data-proc-graph]', table);
  const concepts = parsed.data.concepts.slice(0, 16);
  const keyOfName = (n) => n.toLowerCase();
  const nodesG = $('[data-nodes]', svg); const edgesG = $('[data-edges]', svg);
  const svgBox = svg.getBoundingClientRect();
  const fromX = ((from.left + from.width / 2 - svgBox.left) / svgBox.width) * 400; const fromY = ((from.top + from.height / 2 - svgBox.top) / svgBox.height) * 400;
  let prev = null;
  concepts.forEach((c, i) => {
    const k = keyOfName(c.name);
    if (!graph.nodes.has(k)) {
      const n = graph.nodes.size; const angle = n * 2.399963; const r = 26 + 13 * Math.sqrt(n);
      const pos = { x: 200 + Math.cos(angle) * Math.min(r, 175), y: 200 + Math.sin(angle) * Math.min(r, 175), h: (n * 47) % 360 };
      graph.nodes.set(k, pos);
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      el.setAttribute('class', 'es-gnode'); el.style.setProperty('--h', pos.h);
      el.innerHTML = `<circle r="7"></circle><text y="-11">${esc(c.name.slice(0, 22))}</text>`;
      el.style.transform = `translate(${fromX}px, ${fromY}px) scale(.3)`; el.style.opacity = '0';
      nodesG.append(el);
      setTimeout(() => { el.style.transform = `translate(${pos.x}px, ${pos.y}px)`; el.style.opacity = '1'; }, 300 + i * 140);
    }
    // Joined to what it relates to, or to the one before it in the same material.
    const targets = (c.related ?? []).map((r) => keyOfName(r.to ?? '')).filter((t) => graph.nodes.has(t));
    for (const t of (targets.length ? targets : prev ? [prev] : [])) {
      const A = graph.nodes.get(k); const B = graph.nodes.get(t);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', A.x); line.setAttribute('y1', A.y); line.setAttribute('x2', B.x); line.setAttribute('y2', B.y);
      line.setAttribute('class', 'es-gedge'); line.style.animationDelay = `${0.5 + i * 0.14}s`;
      edgesG.append(line);
    }
    prev = k;
  });
  $('[data-proc-count]', table).textContent = String(graph.nodes.size);
  sfx.release?.(700, 50);
}
// «Descartar todo» during the processing: the folders on the row fly into the bin.
async function trashAll(table) {
  const row = $('[data-proc-row]', table);
  await trash(table);
  row?.remove();
}

/* ---------- the desk of a course ---------- */
export async function renderDesk(el, course, deps) {
  api = deps;
  const items = (await desk.all()).filter((x) => (x.course || 'Sin materia') === course).sort((a, b) => natural(`${a.path}/${a.name}`, `${b.path}/${b.name}`));
  const { catalog, contributions } = api.ctx.state;
  const mine = [...catalog.map((x) => ({ ...x, type: 'guide' })), ...contributions].filter((x) => x.mine && keyOf(x.course) === keyOf(course));
  const kinds = [...new Set(items.map((x) => x.kind))].sort((a, b) => { const o = Object.keys(PILES); return (o.indexOf(a) + 1 || 99) - (o.indexOf(b) + 1 || 99); });
  el.innerHTML = `
    <p class="kicker"><a class="link" href="#/estudiar/escritorio">← Tu escritorio</a></p>
    <h2 class="es-desk-title">${esc(course)}</h2>
    <div class="es-piles desk">${kinds.map((k) => `<div class="pile" style="--c:${pileOf(k).color}"><div class="pile-tab">${esc(pileOf(k).name)} <b>${items.filter((x) => x.kind === k).length}</b></div><div class="pile-body">${items.filter((x) => x.kind === k).map((it) => sheet(it).replace('<div class="es-sheet', `<div data-open="${it.id}" class="es-sheet`)).join('')}</div></div>`).join('') || '<p class="muted">Este escritorio está vacío en este dispositivo.</p>'}</div>
    <div class="actions"><button class="button primary" data-desk-guide>Generar una guía con esto</button><a class="button ghost" href="#/estudiar/escritorio">Soltar más</a></div>
    ${mine.length ? `<h3>Lo que hiciste de esta materia</h3><ul class="es-made">${mine.map((x) => `<li>${x.type === 'guide' ? `<a href="#/guia/${encodeURIComponent(x.id)}">${esc(x.title)}</a> <small class="muted">guía</small>` : `${esc(x.title)} <small class="muted">en el grafo</small>`}</li>`).join('')}</ul>` : ''}`;
  el.onclick = (e) => {
    const open = e.target.closest('[data-open]');
    if (open) { const it = items.find((x) => x.id === open.dataset.open); const b = it?.blobs?.[0]?.blob ?? it?.blob; if (it?.url) window.open(it.url, '_blank', 'noopener'); else if (b && (it.count ?? 1) <= 1) window.open(URL.createObjectURL(b), '_blank', 'noopener'); }
    if (e.target.closest('[data-desk-guide]')) {
      api.startGuide(items.flatMap((x) => (x.blobs ?? (x.blob ? [{ name: x.name, blob: x.blob }] : [])).map((b) => new File([b.blob], b.name, { type: b.blob.type }))), { course, piles: [...new Set(items.map((x) => x.kind))], exams: items.filter((x) => x.kind === 'exam').map((x) => x.name), links: items.filter((x) => x.url).map((x) => x.url) });
    }
  };
}
