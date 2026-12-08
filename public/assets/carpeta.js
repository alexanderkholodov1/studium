// «Recoger lo que hizo tu IA» from the folder where it worked (his rule, 2026-12-08): the files on his computer are the
// truth, not a copy the bridge kept when a request ended. A request cut, another session, or his own edits leave the
// newest guide only there. He picks the folder once per guide; this browser keeps it (its handle, in IndexedDB) and
// reads it again each time he presses the button, so the newest files are applied every time, the same way.
//
// What the bridge leaves in a lent folder: <folder>/.studium/run-<hex>/salida/{esquema.json, T1.json…, H1.json…,
// guia.html, aprendizajes.json, LISTO}, with the request's .studium-run.json beside «salida»; a session continued in
// the same run folder moves the earlier one to run-<hex>/anteriores/<time>/. Any of these levels may be picked: the
// course's folder, «.studium», one run, its «salida», or any folder holding the guide's files.

const DB = 'studium-carpetas';
const STORE = 'handles';
const GUIDE_FILE = /^(esquema\.json|[TH]\w{0,4}\.json|aprendizajes\.json|guia\.html|RESPUESTA\.md)$/;
const MAX_BYTES = 30_000_000;

const idb = () => new Promise((resolve, reject) => {
  const q = indexedDB.open(DB, 1);
  q.onupgradeneeded = () => q.result.createObjectStore(STORE);
  q.onsuccess = () => resolve(q.result);
  q.onerror = () => reject(q.error);
});
async function idbDo(mode, fn) {
  const db = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const q = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(q?.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const savedHandle = (key) => idbDo('readonly', (s) => s.get(key)).catch(() => null);
const keepHandle = (key, h) => idbDo('readwrite', (s) => s.put(h, key)).catch(() => {});
export const forgetFolder = (key) => idbDo('readwrite', (s) => s.delete(key)).catch(() => {});

// Chrome and Edge keep a folder between visits; elsewhere the folder is asked each time (an <input webkitdirectory>).
export const keepsFolder = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
export async function folderName(key) { return keepsFolder() ? (await savedHandle(key))?.name ?? '' : ''; }

// The folder of this guide, asked only when there is none or it must be changed. Call it from the click itself (the
// browser asks for the person's gesture); throws { name: 'AbortError' } when the person closes the dialog.
export async function openFolder(key, { change = false } = {}) {
  if (!keepsFolder()) return viaInput();
  let h = change ? null : await savedHandle(key);
  if (h) {
    let p = await h.queryPermission?.({ mode: 'read' });
    if (p !== 'granted') p = await h.requestPermission?.({ mode: 'read' });
    if (p !== 'granted') h = null;
  }
  if (!h) {
    h = await window.showDirectoryPicker({ id: 'studium-ia', mode: 'read' });
    await keepHandle(key, h);
  }
  return wrapHandle(h);
}

// One shape for both ways: { name, dirs: Map(name → dir), files: Map(name → { text(), size, lastModified }) }.
async function wrapHandle(h) {
  const dirs = new Map(); const files = new Map();
  for await (const [name, e] of h.entries()) {
    if (e.kind === 'directory') dirs.set(name, { load: () => wrapHandle(e) });
    else files.set(name, { get: () => e.getFile() });
  }
  return { name: h.name, dirs, files };
}
function viaInput() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const list = [...(input.files ?? [])];
      input.remove();
      if (!list.length) { reject(Object.assign(new Error('Sin carpeta'), { name: 'AbortError' })); return; }
      const tree = { name: list[0].webkitRelativePath.split('/')[0], dirs: new Map(), files: new Map() };
      for (const f of list) {
        const parts = f.webkitRelativePath.split('/').slice(1);
        let at = tree;
        for (const d of parts.slice(0, -1)) {
          if (!at.dirs.has(d)) { const n = { name: d, dirs: new Map(), files: new Map() }; at.dirs.set(d, { node: n, load: async () => n }); }
          at = at.dirs.get(d).node;
        }
        at.files.set(parts.at(-1), { get: async () => f });
      }
      resolve(tree);
    });
    input.addEventListener('cancel', () => { input.remove(); reject(Object.assign(new Error('Sin carpeta'), { name: 'AbortError' })); });
    document.body.append(input);
    input.click();
  });
}

// Every place in the folder where an AI left a guide, each with its files read, newest first.
export async function readRuns(root) {
  const found = [];
  const looksGuide = (node) => [...node.files.keys()].some((n) => n === 'esquema.json' || n === 'guia.html' || /^[TH]\w{0,4}\.json$/.test(n));
  const meta = async (node) => {
    const f = node?.files.get('.studium-run.json');
    if (!f) return {};
    try { return JSON.parse(await (await f.get()).text()); } catch { return {}; }
  };
  const take = async (out, run, where) => {
    let newest = 0; let bytes = 0;
    const files = {};
    for (const [name, f] of out.files) {
      const file = await f.get();
      newest = Math.max(newest, file.lastModified || 0);
      if (!GUIDE_FILE.test(name) || bytes + file.size > MAX_BYTES) continue;
      bytes += file.size;
      files[name] = await file.text();
    }
    if (!Object.keys(files).length) return;
    const m = await meta(run);
    found.push({
      where, files, newest, done: out.files.has('LISTO'),
      // The AI's window may still be writing: its process file is there and its exit file is not.
      maybeRunning: !!run?.files.has('.claude-code-pid') && !run?.files.has('.claude-code-exit'),
      id: String(m.id ?? ''), label: String(m.label ?? ''), session: String(m.session ?? ''), model: String(m.model ?? ''), effort: String(m.effort ?? ''),
    });
  };
  // A run folder (or one of its «anteriores»): its «salida».
  const runDir = async (node, where) => {
    const out = node.dirs.get('salida');
    if (out) await take(await out.load(), node, `${where}/salida`);
    const before = node.dirs.get('anteriores');
    if (before) {
      const b = await before.load();
      for (const [n, d] of b.dirs) await runDir(await d.load(), `${where}/anteriores/${n}`);
    }
  };
  const studium = async (node, where) => { for (const [n, d] of node.dirs) if (n.startsWith('run-')) await runDir(await d.load(), `${where}/${n}`); };
  if (root.dirs.has('.studium')) await studium(await root.dirs.get('.studium').load(), `${root.name}/.studium`);
  if (root.name === '.studium' || [...root.dirs.keys()].some((n) => n.startsWith('run-'))) await studium(root, root.name);
  if (root.dirs.has('salida') || root.dirs.has('anteriores')) await runDir(root, root.name);
  if (!found.length && looksGuide(root)) await take(root, null, root.name);
  return found.sort((a, b) => b.newest - a.newest);
}

// The title of the guide a run wrote, from its esquema.json, if it has one.
export function runTitle(run) {
  try { const j = JSON.parse(String(run.files['esquema.json'] ?? '').replace(/^\uFEFF/, '')); return String(j?.titulo ?? j?.title ?? ''); } catch { return ''; }
}
// Its newest change, in words («lun 8 dic, 08:52»).
export const whenOf = (ms) => (ms ? new Date(ms).toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
// A fingerprint of what a run has now: the same files, unchanged, are not applied twice.
export const stampOf = (run) => `${run.where}|${run.newest}|${Object.entries(run.files).map(([n, t]) => `${n}:${t.length}`).join(',')}`;
