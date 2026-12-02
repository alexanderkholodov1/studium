// Tests the local bridge (public/assets/bridge.mjs) with fake CLIs, never the real ones: on Windows they are .cmd
// shims, as npm installs them, so the shim resolution is tested too. Each fake writes what it received (arguments,
// working folder, input, the files of its folder) to a log, so the tests see exactly how the bridge called it.
// node tools/test-bridge.mjs
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WIN = platform() === 'win32';
const BRIDGE = path.resolve('public/assets/bridge.mjs');
const PORT = 42000 + Math.floor(Math.random() * 2000);
const SITE = 'https://alexanderkholodov.web.app';
const results = [];
const check = (cond, what) => { if (!cond) throw new Error(what); };

// The bridge reads the course offering with its own copy of the bookmark's reader (lector.js): they must be the same.
{
  const fn = (file, head) => { const s = readFileSync(file, 'utf8'); const i = s.indexOf(head); return s.slice(i + head.length, s.indexOf('\n}\n', i) + 2).replace(/\s+/g, ' '); };
  if (fn('public/assets/lector.js', 'export function catalogReader(') !== fn(BRIDGE, '\nfunction catalogReader(')) { console.error('✗ the bridge\'s catalog reader differs from lector.js: copy it again'); process.exit(1); }
  console.log('✓ the bridge\'s catalog reader is the same as the bookmark\'s');
}

/* ---------- fake CLIs ---------- */
const fakes = mkdtempSync(path.join(tmpdir(), 'bridge-fakes-'));
const log = path.join(fakes, 'calls.jsonl');
// Every fake: records its call, then behaves as the scenario file says (scenario.json, rewritten by each test).
const common = `
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
const args = process.argv.slice(2);
const scenario = JSON.parse(readFileSync(${JSON.stringify(path.join(fakes, 'scenario.json'))}, 'utf8'));
let input = '';
const record = () => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cli: CLI, args, cwd: process.cwd(), input, files: readdirSync(process.cwd()), instructions: (() => { try { return readFileSync('INSTRUCCIONES.md', 'utf8'); } catch { return ''; } })() }) + '\\n');
const s = scenario[CLI] ?? {};
const out = (x) => process.stdout.write(typeof x === 'string' ? x : JSON.stringify(x));
`;
const scripts = {
  claude: `const CLI = 'claude';${common}
if (args[0] === 'auth') { out({ loggedIn: s.signedIn !== false, authMethod: 'claude.ai', ...(s.plan ? { subscriptionType: s.plan } : {}) }); process.exit(0); }
record();
if (!args.includes('-p')) {
  // The official CLI in its own window: it keeps its transcript, writes its answer to «salida» and says LISTO.
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const sid = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : args[args.indexOf('--session-id') + 1];
  const tdir = join(process.env.CLAUDE_CONFIG_DIR ?? join(process.env.USERPROFILE ?? process.env.HOME, '.claude'), 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(tdir, { recursive: true });
  writeFileSync(join(tdir, sid + '.jsonl'), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'enunciado.txt' } }] } }) + '\\n');
  if (s.saysLimit) { const { appendFileSync: add } = await import('node:fs'); add(join(tdir, sid + '.jsonl'), JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'You\\'ve hit your 5-hour limit · resets 1:30pm (America/Guayaquil)' }] } }) + '\\n'); }
  if (!s.neverDone && !s.saysLimit && s.exitCode === undefined) { mkdirSync('salida', { recursive: true }); writeFileSync(join('salida', 'RESPUESTA.md'), 'desde la ventana'); writeFileSync(join('salida', 'LISTO'), ''); }
  setTimeout(() => process.exit(s.exitCode ?? 0), s.exitCode !== undefined ? 300 : (s.windowOpen ?? 3000));
} else {
if (s.writes) { const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync('salida', { recursive: true }); for (const [n, t] of Object.entries(s.writes)) writeFileSync('salida/' + n, t); }
if (s.delay) await new Promise((r) => setTimeout(r, s.delay));
if (s.sleep) { setTimeout(() => {}, s.sleep); } else {
  if (s.error) { out({ type: 'result', subtype: 'success', is_error: true, result: s.error }); process.exit(1); }
  if (s.limit) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1894614400' }); process.exit(1); }
  if (s.steps) { out({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Primero leo el enunciado.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'enunciado.txt' } }, { type: 'text', text: 'La guía.' }] } }); out('\\n'); }
  // Its session: the one resumed, or a new one, kept in Claude Code's record for this folder (as the real CLI does).
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs'); const { join: jn } = await import('node:path');
  const sess = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : 'ses-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const td = jn(process.env.CLAUDE_CONFIG_DIR ?? jn(process.env.USERPROFILE ?? process.env.HOME, '.claude'), 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
  mk(td, { recursive: true }); wf(jn(td, sess + '.jsonl'), '{}' + String.fromCharCode(10), { flag: 'a' });
  out({ type: 'result', subtype: 'success', is_error: false, result: s.answer ?? 'respuesta de claude', session_id: sess }); process.exit(0);
}
}`,
  codex: `const CLI = 'codex';${common}
if (args[0] === 'login') { process.stderr.write(s.signedIn === false ? 'Not logged in\\n' : 'Logged in using ChatGPT\\n'); process.exit(s.signedIn === false ? 1 : 0); }
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  record();
  out({ type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'Model metadata for x not found.' } }); out('\\n');
  if (s.refuse) { out({ type: 'turn.failed', error: { message: "The 'x' model is not supported when using Codex with a ChatGPT account." } }); process.exit(1); }
  out({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: s.answer ?? 'respuesta de codex' } }); out('\\n');
  out({ type: 'turn.completed' }); process.exit(0);
});`,
  agy: `const CLI = 'agy';${common}
if (args[0] === 'models') { process.stderr.write('Fetching available models...\\n'); out('gemini-3.8-flash-low\\tGemini 3.8 Flash (Low)\\nclaude-opus-4-6-thinking\\tClaude Opus 4.6 (Thinking)\\n'); process.exit(0); }
record();
if (s.quota) { out({ status: 'ERROR', response: '', error: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 68h22m9s.' }); process.exit(3); }
out({ status: 'SUCCESS', response: s.answer ?? 'respuesta de antigravity' }); process.exit(0);`,
  gh: `const CLI = 'gh';${common}
record();
if (s.loggedOut) { process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\\n'); process.exit(4); }
if (s.exists) { process.stderr.write('GraphQL: Name already exists on this account (createRepository)\\n'); process.exit(1); }
out('https://github.com/fake-user/' + args[2] + '\\n'); process.exit(0);`,
};
for (const [name, body] of Object.entries(scripts)) {
  const impl = path.join(fakes, `${name}-impl.mjs`);
  writeFileSync(impl, body);
  if (WIN) writeFileSync(path.join(fakes, `${name}.cmd`), `@ECHO off\r\nnode "${impl}" %*\r\n`);
  else { const p = path.join(fakes, name); writeFileSync(p, `#!/bin/sh\nexec node "${impl}" "$@"\n`); chmodSync(p, 0o755); }
}
const scenario = (s) => { writeFileSync(path.join(fakes, 'scenario.json'), JSON.stringify(s)); rmSync(log, { force: true }); };
const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/* ---------- the bridge ---------- */
// The fakes must have a scenario before the bridge first looks at them.
scenario({});
const home = mkdtempSync(path.join(tmpdir(), 'bridge-home-'));
const temp = mkdtempSync(path.join(tmpdir(), 'bridge-temp-'));
// Only the fakes on the PATH (plus the folder of node itself), so a real CLI can never be called.
const PATH = [fakes, path.dirname(process.execPath), ...(WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'])].join(path.delimiter);
// Never the person's own Claude Code settings (CLAUDE_CONFIG_DIR): the tests have a home of their own.
const { CLAUDE_CONFIG_DIR: _own, ...outside } = process.env;
const env = { ...outside, PATH, Path: PATH, HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, STUDIUM_BRIDGE_NO_WINDOW: '1' };
let printed = '';
const bridge = spawn(process.execPath, [BRIDGE, '--port', String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
bridge.stdout.on('data', (d) => { printed += d; });
bridge.stderr.on('data', (d) => { printed += d; });
const token = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`the bridge did not start:\n${printed}`)), 20000);
  const look = () => { const m = printed.match(/puente=\d+\.([\w-]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } };
  bridge.stdout.on('data', look);
  bridge.on('exit', (code) => { clearTimeout(timer); reject(new Error(`the bridge exited (${code}):\n${printed}`)); });
});

function call(method, url, { body, auth = token, origin = SITE, raw = null, port = PORT } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (auth) headers.authorization = `Bearer ${auth}`;
    if (origin) headers.origin = origin;
    const payload = raw ?? (body === undefined ? null : JSON.stringify(body));
    if (payload) headers['content-type'] = 'application/json';
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString(); let data = t; try { data = JSON.parse(t); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, data }); });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
const run = (body, opts) => call('POST', '/v1/run', { body: { system: 'Instrucciones de Studium', text: 'Procesa el material', files: [], ...body }, ...opts });
const pdf = Buffer.from('%PDF-1.4 fake').toString('base64');
const leftovers = () => readdirSync(temp).filter((n) => n.startsWith('studium-run-'));

async function test(name, fn) {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); }
}
// «Ver a Claude Code trabajando» is a Windows console of its own (bridge.mjs: `body.watch && WIN`); elsewhere a
// request with «watch» runs as any other. Those tests run where the window exists, and say so where it does not.
const skipped = [];
const windowTest = (name, fn) => (process.platform === 'win32' ? test(name, fn) : (skipped.push(name), Promise.resolve()));

await test('it prints a pairing link and keeps the code in the home folder', async () => {
  check(printed.includes(`${SITE}/studium/#/ajustes?puente=${PORT}.${token}`), 'no pairing link');
  check(JSON.parse(readFileSync(path.join(home, '.studium-bridge.json'), 'utf8')).token === token, 'code not kept');
});
await test('hello answers without the code, with CORS for Studium', async () => {
  const r = await call('GET', '/v1/hello', { auth: null });
  check(r.status === 200 && r.data.name === 'studium-bridge', `status ${r.status}`);
  check(r.headers['access-control-allow-origin'] === SITE, 'no CORS header');
});
await test('another origin is refused, without CORS headers', async () => {
  const r = await call('GET', '/v1/status', { origin: 'https://evil.example' });
  check(r.status === 403 && r.data.error.code === 'origin', `status ${r.status}`);
  check(!r.headers['access-control-allow-origin'], 'CORS header leaked');
  const pre = await call('OPTIONS', '/v1/run', { origin: 'https://studium101.web.app.evil.example' });
  check(pre.status === 403, `preflight ${pre.status}`);
  // Another repository's preview on the portfolio's project is not Studium.
  check((await call('GET', '/v1/status', { origin: 'https://alexanderkholodov--pr-25-abcd1234.web.app' })).status === 403, 'another preview');
});
await test('a preview channel and the local preview are allowed', async () => {
  for (const origin of ['https://alexanderkholodov--studium-pr-16-i3n9iohk.web.app', 'https://studium101--v0-6-0-abc123.web.app', 'http://localhost:5173']) {
    const r = await call('GET', '/v1/hello', { origin, auth: null });
    check(r.headers['access-control-allow-origin'] === origin, origin);
  }
});
await test('the preflight says what Chrome needs', async () => {
  const r = await call('OPTIONS', '/v1/run', { auth: null });
  check(r.status === 204, `status ${r.status}`);
  check(r.headers['access-control-allow-private-network'] === 'true', 'no private-network header');
  check(/authorization/.test(r.headers['access-control-allow-headers']), 'authorization not allowed');
});
await test('a wrong or missing code is refused', async () => {
  check((await call('GET', '/v1/status', { auth: 'x'.repeat(43) })).status === 401, 'wrong code');
  check((await call('GET', '/v1/status', { auth: null })).status === 401, 'missing code');
});
await test('status lists the three CLIs, signed in, without calling a model', async () => {
  scenario({});
  const r = await call('GET', '/v1/status');
  const by = Object.fromEntries(r.data.engines.map((e) => [e.id, e]));
  check(by.claude.ready && by.claude.reads.pdf && by.claude.models.length === 3, 'claude');
  check(by.codex.ready && !by.codex.reads.pdf && by.codex.models[0].id === 'default', 'codex');
  check(by.antigravity.ready && by.antigravity.models.some((m) => m.id === 'claude-opus-4-6-thinking' && m.tier === 'strong'), 'antigravity models');
  check(by.antigravity.efforts.length === 0, 'antigravity must not take --effort');
  check(!by.claude.efforts.includes('max'), 'max cannot be recorded in a guide');
  check(calls().length === 0, 'a model was called during detection');
});
await test('claude runs read-only in a folder with the material and the instructions', async () => {
  scenario({ claude: { answer: '{"concepts":[]}' } });
  const r = await run({ engine: 'claude', model: 'claude-haiku-5-5', effort: 'low', files: [{ name: 'examen.pdf', type: 'application/pdf', data: pdf }, { name: 'notas.txt', type: 'text/plain', text: 'hola' }] });
  check(r.status === 200 && r.data.text === '{"concepts":[]}', JSON.stringify(r.data));
  const [c] = calls();
  check(c.files.includes('examen.pdf') && c.files.includes('notas.txt') && c.files.includes('INSTRUCCIONES.md'), c.files.join());
  check(c.instructions.includes('Instrucciones de Studium') && c.instructions.includes('Procesa el material'), 'instructions');
  check(c.args.includes('--allowedTools') && c.args[c.args.indexOf('--allowedTools') + 1] === 'Read(./**)', 'Read only, and only its own folder');
  for (const tool of ['Bash', 'WebFetch']) check(c.args.includes(tool), `${tool} not disallowed`);
  { const allowed = c.args.slice(c.args.indexOf('--allowedTools') + 1, c.args.indexOf('--disallowedTools')); check(allowed.every((t) => t === 'Read(./**)' || /^(Write|Edit)\(\.\/salida\/\*\*\)$/.test(t)), `writes only in salida: ${allowed.join(' ')}`); }
  check(c.args.includes('claude-haiku-5-5') && c.args.includes('low'), 'model or effort');
  check(!c.args.includes('--bare'), '--bare breaks macOS sign-in');
  check(leftovers().length > 0, 'the bridge deleted the run folder');
});
await test('links brought as a source: Claude Code may open only those sites, never search, and is told to keep a copy', async () => {
  scenario({ claude: { answer: '{}' } });
  const r = await run({ engine: 'claude', model: 'claude-haiku-5-5', effort: 'low', links: ['https://profe.usfq.edu.ec/clases/redes', 'https://github.com/alguien/repo', 'javascript:alert(1)', 'file:///C:/secreto.txt', 'https://x'] });
  check(r.status === 200, JSON.stringify(r.data));
  const [c] = calls();
  const allowed = c.args.slice(c.args.indexOf('--allowedTools') + 1, c.args.indexOf('--disallowedTools'));
  const denied = c.args.slice(c.args.indexOf('--disallowedTools') + 1);
  const web = allowed.filter((t) => t.startsWith('WebFetch'));
  check(web.length === 3 && web.includes('WebFetch(domain:profe.usfq.edu.ec)') && web.includes('WebFetch(domain:github.com)') && web.includes('WebFetch(domain:raw.githubusercontent.com)'), `sites: ${web.join(' ')}`);
  check(!allowed.includes('WebFetch') && !allowed.includes('WebSearch'), 'a WebFetch without a site, or WebSearch, allowed');
  check(denied.includes('WebSearch') && denied.includes('Task') && !denied.includes('WebFetch'), `denied: ${denied.join(' ')}`);
  check(['Read(./**/.env)', 'Read(./**/*.pem)', 'Read(./**/*adminsdk*.json)', 'Edit(./**/.env)', 'Write(./**/id_rsa*)'].every((t) => denied.includes(t)), 'files with keys are not denied');
  const ask = c.args[c.args.indexOf('-p') + 1] ?? '';
  check(ask.includes('fuentes.json') && ask.includes('https://profe.usfq.edu.ec/clases/redes') && !ask.includes('javascript:') && !ask.includes('file:'), 'the prompt names only the valid links and asks for fuentes.json');
  scenario({ claude: { answer: '{}' } });
  await run({ engine: 'claude', model: 'claude-haiku-5-5', effort: 'low' });
  const [d] = calls();
  check(d.args.slice(d.args.indexOf('--disallowedTools') + 1).includes('WebFetch') && !d.args.some((t) => String(t).startsWith('WebFetch(')), 'without links, no internet at all');
});
await test('claude works in a folder of the person, with the tools of its permission, and its run stays in .studium', async () => {
  const work = mkdtempSync(path.join(tmpdir(), 'bridge-work-'));
  writeFileSync(path.join(work, 'notebook.ipynb'), '{}');
  const cfg = path.join(home, '.studium-bridge.json');
  const before = JSON.parse(readFileSync(cfg, 'utf8'));
  const soon = new Date(Date.now() + 3600_000).toISOString();
  writeFileSync(cfg, JSON.stringify({ ...before, folders: [{ id: 'leer', path: work, mode: 'read', expires: soon }, { id: 'git', path: work, mode: 'git', expires: soon }, { id: 'vieja', path: work, mode: 'read', expires: '2020-01-01T00:00:00Z' }] }));
  try {
    scenario({ claude: { answer: 'hecho' } });
    const r = await run({ engine: 'claude', model: 'claude-haiku-5-5', folder: 'leer', files: [{ name: 'notas.txt', type: 'text/plain', text: 'hola' }] });
    check(r.status === 200 && r.data.text === 'hecho', JSON.stringify(r.data));
    const [c] = calls();
    const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    check(same(c.cwd, work) || c.cwd.toLowerCase().endsWith(path.basename(work).toLowerCase()), `ran in ${c.cwd}`);
    check(c.files.includes('notebook.ipynb'), 'sees the folder');
    const allowed = c.args.slice(c.args.indexOf('--allowedTools') + 1, c.args.indexOf('--disallowedTools'));
    check(allowed.includes('Read(./**)') && !allowed.some((t) => /^(Edit|Write|Bash)/.test(t) && !/\/salida\/\*\*\)$/.test(t)), `read mode allowed ${allowed.join(' ')}`);
    for (const tool of ['Bash', 'Edit', 'Write', 'WebFetch']) check(c.args.includes(tool), `${tool} not disallowed`);
    check(readdirSync(work).includes('.studium'), 'the bridge deleted the run in .studium');
    scenario({ claude: { answer: 'hecho' } });
    await run({ engine: 'claude', model: 'claude-haiku-5-5', folder: 'git' });
    const [g] = calls();
    const gAllowed = g.args.slice(g.args.indexOf('--allowedTools') + 1, g.args.indexOf('--disallowedTools'));
    check(gAllowed.includes('Edit(./**)') && gAllowed.includes('Bash(git commit:*)') && !gAllowed.includes('Bash'), `git mode allowed ${gAllowed.join(' ')}`);
    check(g.args.includes('WebFetch'), 'git mode still has no web');
    const old = await run({ engine: 'claude', model: 'claude-haiku-5-5', folder: 'vieja' });
    check(old.status === 403 && old.data.error.code === 'expired', `expired access: ${old.status}`);
    scenario({ claude: { answer: 'hecho' } });
    const live = await run({ engine: 'claude', model: 'claude-haiku-5-5', folder: 'leer', runId: 'prueba-123' });
    const prog = await call('GET', '/v1/progress?id=prueba-123');
    check(live.status === 200 && prog.status === 200 && prog.data.done === true, `progress ${JSON.stringify(prog.data)}`);
    const gone = await run({ engine: 'claude', model: 'claude-haiku-5-5', folder: 'nope' });
    check(gone.status === 404, `unknown folder: ${gone.status}`);
    const list = await call('GET', '/v1/folders');
    check(list.status === 200 && list.data.folders.length === 3 && list.data.folders[0].label === 'solo leer' && list.data.folders[2].expired === true, JSON.stringify(list.data));
  } finally {
    writeFileSync(cfg, JSON.stringify(before));
    rmSync(work, { recursive: true, force: true });
  }
});
await test('a second request on the same guide continues its Claude Code session, in the same folder', async () => {
  scenario({ claude: { answer: 'la guía' } });
  const first = await run({ engine: 'claude', model: 'claude-haiku-5-5' });
  const [c1] = calls();
  check(first.status === 200 && first.data.session, `first: ${first.status} ${JSON.stringify(first.data).slice(0, 200)}`);
  scenario({ claude: { answer: 'ajustada' } });
  const second = await run({ engine: 'claude', model: 'claude-haiku-5-5', continue: first.data.session });
  const [c2] = calls();
  check(second.status === 200 && second.data.continued === true, `continued: ${JSON.stringify(second.data).slice(0, 200)}`);
  check(c2.args.includes('--resume') && c2.args[c2.args.indexOf('--resume') + 1] === first.data.session, `args ${c2.args.join(' ').slice(0, 200)}`);
  check(c1.cwd.toLowerCase() === c2.cwd.toLowerCase(), `same folder: ${c1.cwd} vs ${c2.cwd}`);
  const unknown = await run({ engine: 'claude', model: 'claude-haiku-5-5', continue: 'no-existe-12345' });
  check(unknown.status === 200 && unknown.data.continued === false && /Sesión nueva/.test(unknown.data.note), `unknown: ${JSON.stringify(unknown.data).slice(0, 200)}`);
});
await test('«la carpeta donde abriste el puente» is lent without the folder dialog', async () => {
  const r = await call('POST', '/v1/folders/pick', { body: { mode: 'read', hours: 1, here: true } });
  check(r.status === 200 && r.data.folder && path.resolve(r.data.folder.path ?? '') === path.resolve(process.cwd()), `here: ${r.status} ${JSON.stringify(r.data)}`);
  if (r.data.folder?.id) await call('POST', '/v1/folders/change', { body: { id: r.data.folder.id, remove: true } });
});
await test('an answer that talks about limits is an answer, not a usage limit', async () => {
  scenario({ claude: { answer: 'El límite de una función: usage limit reached en la nota del profe' } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
  check(r.status === 200, `status ${r.status}: ${JSON.stringify(r.data)}`);
});
await test('a usage limit of Claude is a 429 with its reset time', async () => {
  scenario({ claude: { limit: true } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
  check(r.status === 429 && r.data.error.code === 'limit', `status ${r.status}`);
  check(r.data.error.resetsAt === new Date(1894614400 * 1000).toISOString(), `resetsAt ${r.data.error.resetsAt}`);
  check(leftovers().length > 0, 'the bridge deleted the run folder');
});
await test('a weekly limit that says «out of usage credits» is a limit, not a request for credits', async () => {
  // His real message, 2026-11-22: the account ran out of its week; nothing was charged.
  scenario({ claude: { error: "You've hit your weekly limit · resets Nov 24, 8pm (America/Guayaquil) · out of usage credits" } });
  const r = await run({ engine: 'claude', model: 'claude-opus-5-5' });
  check(r.status === 429 && r.data.error.code === 'limit', `status ${r.status} ${JSON.stringify(r.data)}`);
  check(/Nov 24, 8pm/.test(r.data.error.message) && /No se cobró nada/.test(r.data.error.message), r.data.error.message);
});
await test('a real request for credits is still «paid»', async () => {
  scenario({ claude: { error: 'This model requires usage credits. Switch to extra usage to continue.' } });
  const r = await run({ engine: 'claude', model: 'claude-opus-5-5' });
  check(r.status === 402 && r.data.error.code === 'paid', `status ${r.status}`);
});
await test('codex is paused until its cost is verified, and never called', async () => {
  scenario({});
  const r = await run({ engine: 'codex', model: 'default' });
  check(r.status === 503 && r.data.error.code === 'paid', `status ${r.status}: ${JSON.stringify(r.data)}`);
  check(!calls().length, 'a paused CLI must never be called');
});
await test('codex with a named model is paused too', async () => {
  scenario({});
  const r = await run({ engine: 'codex', model: 'gpt-x' });
  check(r.status === 503 && r.data.error.code === 'paid', `status ${r.status}: ${JSON.stringify(r.data)}`);
  check(!calls().length, 'a paused CLI must never be called');
});
await test('antigravity is paused until its cost is verified, and never called', async () => {
  scenario({});
  const r = await run({ engine: 'antigravity', model: 'gemini-3.8-flash-low' });
  check(r.status === 503 && r.data.error.code === 'paid', `status ${r.status}: ${JSON.stringify(r.data)}`);
  check(!calls().length, 'a paused CLI must never be called');
});
await test('Claude without a model, or with Fable, is refused before any call', async () => {
  scenario({});
  for (const model of [undefined, '', 'default', 'fable', 'claude-fable-5-2', 'opus']) {
    const r = await run({ engine: 'claude', ...(model === undefined ? {} : { model }) });
    check(r.status === 400 && r.data.error.code === 'paid', `${model}: status ${r.status}`);
  }
  check(!calls().length, 'Claude Code must not be called without an included model');
});
await test('the allowed Claude models follow the plan table of the last full check', async () => {
  const row = (id, plans) => ({ id, table: true, checkedAt: 'x', plans, quote: id, source: 'https://claude.com/pricing' });
  writeFileSync(path.join(home, '.studium-bridge-catalog.json'), JSON.stringify({ providers: { claude: { models: [
    row('Fable', { Free: 'no', Pro: 'creditos', Max: 'incluido' }), row('Opus', { Free: 'no', Pro: 'incluido', Max: 'incluido' }),
    row('Sonnet', { Free: 'incluido', Pro: 'incluido', Max: 'incluido' }), row('Haiku', { Free: 'incluido', Pro: 'incluido', Max: 'incluido' }),
  ] } } }));
  try {
    scenario({ claude: { plan: 'free' } });
    const opus = await run({ engine: 'claude', model: 'claude-opus-5-5' });
    check(opus.status === 400 && opus.data.error.code === 'paid', `Opus on Free: status ${opus.status}`);
    check(!calls().length, 'a model the plan does not include must never be called');
    const sonnet = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
    check(sonnet.status === 200, `Sonnet on Free: status ${sonnet.status}`);
    scenario({ claude: { plan: 'max' } });
    const fable = await run({ engine: 'claude', model: 'claude-fable-5-2' });
    check(fable.status === 400, `Fable on Max is never used in -p: status ${fable.status}`);
    const st = await call('GET', '/v1/status');
    const c = st.data.engines.find((e) => e.id === 'claude');
    check(c.plan === 'max' && !c.models.some((m) => /fable/.test(m.id)), `the status offers no Fable: ${JSON.stringify(c.models)}`);
  } finally { rmSync(path.join(home, '.studium-bridge-catalog.json'), { force: true }); }
});
await test('an answer that asks for usage credits stops, as «paid», without retrying', async () => {
  scenario({ claude: { error: 'Fable 5.2 requires usage credits. Switch to another model, or manage usage credits at https://claude.ai/settings/usage' } });
  const r = await run({ engine: 'claude', model: 'claude-opus-5-5' });
  check(r.status === 402 && r.data.error.code === 'paid', `status ${r.status}: ${JSON.stringify(r.data)}`);
  check(calls().length === 1, 'it must not retry');
});
await test('a hostile file name stays inside the folder', async () => {
  scenario({});
  const names = ['../../escape.txt', '..\\..\\escape2.txt', 'CON', 'a:b?.txt', '', 'INSTRUCCIONES.md'];
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', files: names.map((name) => ({ name, type: 'text/plain', text: 'x' })) });
  check(r.status === 200, `status ${r.status}`);
  const [c] = calls();
  check(c.files.filter((f) => f !== 'salida' && !f.startsWith('.')).length === names.length + 1, `files ${c.files.join(' | ')}`);
  check(c.files.every((f) => !f.includes('..') && !/[\\/:?]/.test(f)), c.files.join(' | '));
  check(c.instructions.includes('Instrucciones de Studium'), 'a file overwrote the instructions');
  check(!existsSync(path.join(temp, 'escape.txt')) && !existsSync(path.join(path.dirname(temp), 'escape.txt')), 'escaped');
});
await test('an agent has no time limit: a «timeoutMs» does not cut it, and its folder stays', async () => {
  scenario({ claude: { delay: 6500, answer: 'sin prisa' } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', timeoutMs: 5000 });
  check(r.status === 200 && r.data.text === 'sin prisa', `status ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  check(leftovers().length > 0, 'the bridge deleted the run folder');
});
await test('two runs of the same AI go at the same time, not one after the other', async () => {
  scenario({ claude: { delay: 2500, answer: 'a la vez' } });
  const t0 = Date.now();
  const [a, b] = await Promise.all([run({ engine: 'claude', model: 'claude-sonnet-5-5' }), run({ engine: 'claude', model: 'claude-sonnet-5-5' })]);
  const ms = Date.now() - t0;
  check(a.status === 200 && b.status === 200, `status ${a.status} ${b.status}`);
  check(ms < 4500, `took ${ms} ms: they waited for each other`);
});
await test('what the AI writes in «salida» comes back to Studium', async () => {
  scenario({ claude: { writes: { 'esquema.json': '{"a":1}', 'H1.json': '{"b":2}' }, answer: 'listo' } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
  check(r.status === 200 && r.data.outputs?.['esquema.json'] === '{"a":1}' && r.data.outputs?.['H1.json'] === '{"b":2}', JSON.stringify(r.data.outputs));
  const allowed = calls()[0].args.slice(calls()[0].args.indexOf('--allowedTools') + 1, calls()[0].args.indexOf('--disallowedTools'));
  check(allowed.includes('Write(./salida/**)') && !allowed.includes('Write') && !allowed.includes('Bash'), `allowed ${allowed.join(' ')}`);
});
await test('the bridge keeps each result, and Studium collects it again by its request id (also after a failure)', async () => {
  scenario({ claude: { writes: { 'H2.json': '{"c":3}' }, answer: 'listo' } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', runId: 'rkeep0001', label: 'Ajustes a «Quiz»' });
  check(r.status === 200, `status ${r.status}`);
  const got = await call('GET', '/v1/result?id=rkeep0001');
  check(got.status === 200 && got.data.outputs?.['H2.json'] === '{"c":3}' && got.data.text === 'listo' && got.data.label === 'Ajustes a «Quiz»', JSON.stringify(got.data).slice(0, 200));
  const list = await call('GET', '/v1/results');
  check(list.data.results?.some((x) => x.id === 'rkeep0001' && x.files.includes('H2.json')), JSON.stringify(list.data).slice(0, 200));
  check((await call('GET', '/v1/result?id=rnadie0001')).data.unknown === true, 'an unknown id is unknown');
  check((await call('GET', '/v1/result?id=../../x')).data.unknown === true, 'a path is not an id');
  check((await call('GET', '/v1/result?id=rkeep0001', { auth: null })).status === 401, 'without the code it is refused');
  // a request that fails after writing: what it wrote is kept, with the error
  scenario({ claude: { writes: { 'H3.json': '{"d":4}' }, error: 'falló a medias' } });
  const t = await run({ engine: 'claude', model: 'claude-sonnet-5-5', runId: 'rkeep0002' });
  const kept = await call('GET', '/v1/result?id=rkeep0002');
  check(t.status !== 200 && kept.data.outputs?.['H3.json'] === '{"d":4}' && /falló a medias/.test(kept.data.error ?? ''), JSON.stringify(kept.data).slice(0, 200));
});
await windowTest('«ver a Claude Code trabajando» opens the official CLI with the request, follows it live, and gets its answer', async () => {
  scenario({ claude: {} });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', runId: 'ventana-123', watch: true });
  const prog = await call('GET', '/v1/progress?id=ventana-123');
  const c = calls()[0];
  check(r.status === 200 && r.data.text === 'desde la ventana', `${r.status} ${JSON.stringify(r.data).slice(0, 200)} || ${printed.split(/\r?\n/).filter((l) => /PS(OUT|ERR)/.test(l)).join(' / ').slice(0, 1500)}`);
  check(!c.args.includes('-p') && c.args.includes('--session-id') && /LISTO/.test(c.args[0]), `args ${c.args.slice(0, 3).join(' | ')}`);
  check(prog.data.events?.some((e) => e.kind === 'Read'), `progress ${JSON.stringify(prog.data)}`);
  check(/claude --resume/.test(r.data.resume), 'resume');
  // The window starts from the drive's root (as «start» does with a long OneDrive folder) and moves to the work folder
  // itself: Claude Code must never work in C:\ (his report, 2026-11-23).
  check(c.cwd && path.parse(c.cwd).root !== c.cwd && !/^[A-Z]:\?$/i.test(c.cwd), `the window's Claude Code ran in ${c.cwd}`);
});
await windowTest('a limit said inside the Claude Code window comes back as a limit, not as «you closed it»', async () => {
  scenario({ claude: { saysLimit: true, windowOpen: 4000 } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', watch: true });
  check(r.status === 429 && /límite/.test(r.data.error.message) && !/cerr/i.test(r.data.error.message), `${r.status} ${JSON.stringify(r.data)}`);
});
await windowTest('Claude Code ending with an error in its window is an error, not «you closed it»', async () => {
  scenario({ claude: { exitCode: 1 } });
  const r = await run({ engine: 'claude', model: 'claude-sonnet-5-5', watch: true });
  check(r.status === 502 && !/cerr/i.test(r.data.error.message), `${r.status} ${JSON.stringify(r.data)}`);
});
// His rule (2026-12-02): the bridge never cuts an agent. A closed connection (page reloaded, laptop asleep) leaves it
// working; only «Detener», by the request's id, stops it.
const openRun = (body, port = PORT) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/v1/run', method: 'POST', headers: { authorization: `Bearer ${token}`, origin: SITE, 'content-type': 'application/json' } });
  req.on('error', () => {});
  req.end(JSON.stringify({ model: 'claude-sonnet-5-5', system: 'x', text: 'y', files: [], ...body }));
  return req;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function keptOf(id, ms = 30000, port = PORT) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(500)) {
    const r = await call('GET', `/v1/result?id=${id}`, { port }).catch(() => null);
    if (r && !r.data.unknown) return r.data;
  }
  return null;
}
await windowTest('closing the page leaves the Claude Code window working; «Detener» closes it', async () => {
  scenario({ claude: { neverDone: true, windowOpen: 60000 } });
  const req = openRun({ engine: 'claude', watch: true, runId: 'ventana-stop1' });
  await wait(3000);
  req.destroy();
  await wait(2000);
  check(!/se cerró la ventana de Claude Code/.test(printed), 'closing the connection closed the window');
  const c = await call('POST', '/v1/cancel', { body: { id: 'ventana-stop1' } });
  check(c.status === 200 && c.data.stopped === true, `cancel ${c.status} ${JSON.stringify(c.data)}`);
  const kept = await keptOf('ventana-stop1', 8000);
  check(/se cerró la ventana de Claude Code/.test(printed), '«Detener» did not close it');
  check(/detuviste/i.test(kept?.error ?? ''), `kept ${JSON.stringify(kept).slice(0, 200)}`);
  scenario({ claude: { answer: 'después' } });
  const next = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
  check(next.status === 200, `next ${next.status}`);
});
await test('closing the page does not stop the AI: it ends its work and the bridge keeps the result by its id', async () => {
  scenario({ claude: { delay: 4000, writes: { 'H9.json': '{"e":5}' }, answer: 'terminé solo' } });
  const before = printed.length;
  const req = openRun({ engine: 'claude', runId: 'rhuerfano01', label: 'Guía completa de «Prueba»' });
  await wait(1500);
  req.destroy();
  const kept = await keptOf('rhuerfano01', 15000);
  check(kept?.text === 'terminé solo' && kept.outputs?.['H9.json'] === '{"e":5}' && !kept.error, `kept ${JSON.stringify(kept).slice(0, 300)}`);
  check(!/detuviste|canceló/i.test(printed.slice(before)), 'the bridge stopped it');
});
await test('«Detener» (POST /v1/cancel) stops the AI, and the next request does not wait', async () => {
  scenario({ claude: { sleep: 60000 } });
  const pending = run({ engine: 'claude', model: 'claude-sonnet-5-5', runId: 'rdetener01' });
  await wait(2500);
  const c = await call('POST', '/v1/cancel', { body: { id: 'rdetener01' } });
  const r = await pending;
  check(c.data.stopped === true && r.status === 499, `cancel ${JSON.stringify(c.data)} run ${r.status}`);
  check(/Lo detuviste desde Studium/.test(printed), 'the bridge did not say it stopped');
  scenario({ claude: { answer: 'después' } });
  const t0 = Date.now();
  const next = await run({ engine: 'claude', model: 'claude-sonnet-5-5' });
  check(next.status === 200 && Date.now() - t0 < 15000, `next ${next.status} after ${Date.now() - t0} ms`);
  check((await call('POST', '/v1/cancel', { body: { id: '../x' } })).status === 400, 'a path is not an id');
});
await test('the bridge closes while the AI works: the AI goes on, and the next bridge collects what it did', async () => {
  scenario({ claude: { delay: 5000, writes: { 'H7.json': '{"f":6}' }, answer: 'sin puente' } });
  const other = (port) => spawn(process.execPath, [BRIDGE, '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const ready = (p) => new Promise((resolve) => { p.stdout.on('data', (d) => { if (/puente=/.test(String(d))) resolve(); }); });
  const first = other(PORT + 2);
  await ready(first);
  openRun({ engine: 'claude', runId: 'rsinpuente1' }, PORT + 2);
  await wait(2500);
  first.kill();
  await wait(4000);
  const second = other(PORT + 3);
  try {
    await ready(second);
    const kept = await keptOf('rsinpuente1', 30000, PORT + 3);
    check(kept?.text === 'sin puente' && kept.outputs?.['H7.json'] === '{"f":6}', `kept ${JSON.stringify(kept).slice(0, 300)}`);
  } finally { second.kill(); }
});
await test('a new private repository is created with gh, and its problems are said plainly', async () => {
  scenario({});
  const ok = await call('POST', '/v1/repo', { body: { name: 'trabajo-redes', description: 'Lab 3' } });
  check(ok.status === 200 && ok.data.url === 'https://github.com/fake-user/trabajo-redes', JSON.stringify(ok.data));
  const c = calls().find((x) => x.cli === 'gh');
  check(c && c.args.join(' ') === 'repo create trabajo-redes --private --add-readme --description Lab 3', c?.args.join(' '));
  check((await call('POST', '/v1/repo', { body: { name: 'mal nombre; rm' } })).status === 400, 'bad name');
  scenario({ gh: { loggedOut: true } });
  const out = await call('POST', '/v1/repo', { body: { name: 'x' } });
  check(out.status === 424 && /gh auth login/.test(out.data.error.message), JSON.stringify(out.data));
  scenario({ gh: { exists: true } });
  const dup = await call('POST', '/v1/repo', { body: { name: 'x' } });
  check(dup.status === 424 && /Ya tienes/.test(dup.data.error.message), JSON.stringify(dup.data));
  check((await call('POST', '/v1/repo', { body: { name: 'x' }, auth: 'mal' })).status === 401, 'needs the code');
});
await test('two runs at once take turns', async () => {
  scenario({});
  const [a, b] = await Promise.all([run({ engine: 'claude', model: 'claude-sonnet-5-5' }), run({ engine: 'claude', model: 'claude-sonnet-5-5' })]);
  check(a.status === 200 && b.status === 200, `${a.status} ${b.status}`);
  check(calls().length === 2, 'both ran');
});
await test('a body over 64 MB, a malformed body and an unknown CLI are refused', async () => {
  const big = await call('POST', '/v1/run', { raw: `{"engine":"claude","model":"claude-sonnet-5-5","text":"${'x'.repeat(65 * 1024 * 1024)}"}` }).catch((e) => ({ status: 413, error: e }));
  check(big.status === 413, `big ${big.status}`);
  check((await call('POST', '/v1/run', { raw: '{nope' })).status === 400, 'malformed');
  check((await run({ engine: 'gemini-cli' })).status === 400, 'unknown CLI');
});
await test('a CLI that is not signed in is a 424 before any run', async () => {
  scenario({ claude: { signedIn: false } });
  // The detection is kept for a minute: a new bridge reads it fresh.
  const fresh = spawn(process.execPath, [BRIDGE, '--port', String(PORT + 1)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve) => { fresh.stdout.on('data', (d) => { if (/puente=/.test(String(d))) resolve(); }); });
    const r = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: PORT + 1, path: '/v1/run', method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, (res) => {
        let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(t) }));
      });
      req.on('error', reject);
      req.end(JSON.stringify({ engine: 'claude', model: 'claude-sonnet-5-5', text: 'x' }));
    });
    check(r.status === 424 && r.data.error.code === 'not-signed-in', `status ${r.status}`);
    check(calls().length === 0, 'it ran anyway');
  } finally { fresh.kill(); }
});

bridge.kill();
// A Claude Code window the tests left open on purpose (a limit) may still hold its folder for a moment.
for (const dir of [fakes, home, temp]) { try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); } catch (e) { console.log(`(could not remove ${dir} yet: ${e.code})`); } }
for (const [ok, name] of results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
if (skipped.length) console.log(`${skipped.length} only on Windows (the Claude Code window), not run here: ${skipped.join('; ')}`);
process.exit(failed ? 1 : 0);
