// Gives the guides shared before the library (v0.6.0-beta.4.2) what the library finds and sizes them by: their search
// words (buscar), topics (temas) and sections (secciones), read from their own outline, as estudio.js writes them when a
// guide is shared now. Without them an older guide still lists, but a search does not find it.
//
// Usage: node tools/buscar-publicas.mjs --project <id> [--escribir]
// Without --escribir it only says what it would change. It runs with your gcloud login (an owner of the project);
// production (studium101) only with his yes.
import { execSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { buscarDe } from '../public/assets/buscar.js';

const args = process.argv.slice(2);
const project = args[args.indexOf('--project') + 1];
if (!project || project.startsWith('--')) { console.error('Usage: node tools/buscar-publicas.mjs --project <id> [--escribir]'); process.exit(2); }
const write = args.includes('--escribir');
const token = execSync('gcloud auth print-access-token').toString().trim();
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const DOCS = `projects/${project}/databases/(default)/documents`;
const api = (path) => `https://firestore.googleapis.com/v1/${path}`;

const str = (v) => v?.stringValue ?? '';
function outlineOf(f) {
  try {
    const raw = f.outline?.bytesValue ? Buffer.from(f.outline.bytesValue, 'base64') : null;
    if (!raw) return null;
    return JSON.parse(str(f.encoding) === 'gzip' ? gunzipSync(raw).toString('utf8') : raw.toString('utf8'));
  } catch { return null; }
}

let pageToken = '';
let seen = 0; let todo = 0; let done = 0; let unreadable = 0;
do {
  const r = await (await fetch(api(`${DOCS}/publicas?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}`), { headers: H })).json();
  if (r.error) { console.error(r.error.message); process.exit(1); }
  const writes = [];
  for (const d of r.documents ?? []) {
    seen++;
    const f = d.fields ?? {};
    if (f.buscar && f.temas && f.secciones) continue;
    const o = outlineOf(f);
    if (!o) unreadable++;
    const temas = (o?.temas ?? o?.hitos ?? []).filter((t) => !t?.extra);
    const buscar = buscarDe({ title: str(f.title), course: str(f.course), ownerName: str(f.ownerName), temas: temas.map((t) => t.titulo ?? '') });
    const secciones = temas.reduce((n, t) => n + (t.secciones ?? t.pasos ?? []).length, 0);
    todo++;
    console.log(`${d.name.split('/').pop()}  «${str(f.title).slice(0, 60)}»  ${temas.length} temas, ${secciones} secciones, ${buscar.length} palabras${o ? '' : ' (esquema ilegible: solo título, materia y autor)'}`);
    // Only these three fields change (updateMask): the guide, its owner and its date stay as they are.
    writes.push({ update: { name: d.name, fields: { buscar: { arrayValue: { values: buscar.map((w) => ({ stringValue: w })) } }, temas: { integerValue: String(Math.min(temas.length, 500)) }, secciones: { integerValue: String(Math.min(secciones, 5000)) } } },
      updateMask: { fieldPaths: ['buscar', 'temas', 'secciones'] }, currentDocument: { exists: true } });
  }
  if (write && writes.length) {
    const c = await fetch(api(`${DOCS}:commit`), { method: 'POST', headers: H, body: JSON.stringify({ writes }) });
    if (!c.ok) { console.error((await c.json()).error?.message); process.exit(1); }
    done += writes.length;
  }
  pageToken = r.nextPageToken ?? '';
} while (pageToken);
console.log(`\n${project}: ${seen} guías compartidas, ${todo} sin palabras de búsqueda${unreadable ? ` (${unreadable} con el esquema ilegible)` : ''}. ${write ? `Escritas: ${done}.` : 'Nada escrito: agrega --escribir para escribirlas.'}`);
