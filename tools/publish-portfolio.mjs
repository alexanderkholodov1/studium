// Puts a packed Studium live at /studium/ of the portfolio's site, and changes nothing else (his decision, 2026-12-01:
// the portfolio live today stays exactly as it is, with no deploy of its own). The version live on the site is cloned
// without /studium/, this build's files are added under /studium/, and the result is released: every other file of the
// portfolio is the same, byte for byte, and its configuration (rewrites, headers) comes with the clone.
// Usage: node tools/publish-portfolio.mjs <folder with the packed app> [--channel <id>] [--message <text>]
//   --channel: release to a preview channel of the portfolio instead of live (created for 7 days if missing), to try it.
// Key: PORTFOLIO_SERVICE_ACCOUNT_JSON (its content, as in CI) or PORTFOLIO_APPLICATION_CREDENTIALS (a path), or
// PORTFOLIO_ACCESS_TOKEN=cli (the signed-in Firebase CLI's token, on his laptop). Never printed.
import { createSign, createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const SITE = 'alexanderkholodov';
const MOUNT = 'studium';
const API = 'https://firebasehosting.googleapis.com/v1beta1';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? '' : args[i + 1] ?? ''; };
const dir = args.find((a, i) => !a.startsWith('--') && !['--channel', '--message'].includes(args[i - 1]));
const channel = opt('channel') || 'live';
if (!dir || !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) { console.error('Usage: node tools/publish-portfolio.mjs <folder with the packed app> [--channel <id>]'); process.exit(2); }
const build = JSON.parse(readFileSync(path.join(dir, 'version.json'), 'utf8'));
const message = opt('message') || `Studium v${build.version} at /${MOUNT}/; the rest of the portfolio unchanged`;

async function token() {
  // On his laptop, where the portfolio's key does not live: the access token of the Firebase CLI he signed in with
  // (PORTFOLIO_ACCESS_TOKEN=cli reads it from the CLI's own store, refreshed by any firebase command run just before).
  if (process.env.PORTFOLIO_ACCESS_TOKEN === 'cli') {
    const home = process.env.USERPROFILE || process.env.HOME;
    const store = JSON.parse(readFileSync(path.join(home, '.config', 'configstore', 'firebase-tools.json'), 'utf8'));
    if (!store.tokens?.access_token || store.tokens.expires_at < Date.now() + 5 * 60e3) throw new Error('The Firebase CLI token is missing or about to expire: run any firebase command first (firebase projects:list)');
    return store.tokens.access_token;
  }
  const raw = process.env.PORTFOLIO_SERVICE_ACCOUNT_JSON
    || (process.env.PORTFOLIO_APPLICATION_CREDENTIALS && readFileSync(process.env.PORTFOLIO_APPLICATION_CREDENTIALS, 'utf8'));
  if (!raw) throw new Error('Set PORTFOLIO_SERVICE_ACCOUNT_JSON or PORTFOLIO_APPLICATION_CREDENTIALS to the portfolio project\'s service-account key');
  const key = JSON.parse(raw);
  if (key.project_id !== SITE) throw new Error(`The key belongs to ${key.project_id}, not to the portfolio's project (${SITE})`);
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600, scope: 'https://www.googleapis.com/auth/firebase.hosting https://www.googleapis.com/auth/cloud-platform' })}`;
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url')}`;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  if (!r.ok) throw new Error(`Token: HTTP ${r.status}`);
  return (await r.json()).access_token;
}
const auth = await token();
async function call(method, url, body, { ok404 = false, raw = false } = {}) {
  const r = await fetch(url.startsWith('http') ? url : `${API}/${url}`, {
    method, headers: { authorization: `Bearer ${auth}`, ...(raw ? { 'content-type': 'application/octet-stream' } : body ? { 'content-type': 'application/json' } : {}) },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  if (ok404 && r.status === 404) return null;
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url.split('?')[0]}: HTTP ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

// 1. What is live on the site now (the source of every file but /studium/).
const live = await call('GET', `sites/${SITE}/channels/live`);
const source = live.release?.version?.name;
if (!source) throw new Error('The site has no live version to start from');
console.log(`Live now: ${source.split('/').pop()} (${live.release.message ?? 'no message'})`);

// 2. A copy of it without /studium/, left open to add this build.
let op = await call('POST', `sites/${SITE}/versions:clone`, { sourceVersion: source, finalize: false, exclude: { regexes: [`^/${MOUNT}/`] } });
for (let i = 0; !op.done; i += 1) {
  if (i > 120) throw new Error('The clone did not finish in 4 minutes');
  await new Promise((r) => setTimeout(r, 2000));
  op = await call('GET', op.name);
}
if (op.error) throw new Error(`Clone: ${JSON.stringify(op.error)}`);
const version = op.response.name;
console.log(`Copied without /${MOUNT}/: ${version.split('/').pop()}`);

// 3. This build's files under /studium/, each gzipped and named by its hash as Hosting expects.
const files = {};
const blobs = new Map();
(function walk(at) {
  for (const name of readdirSync(at)) {
    const full = path.join(at, name);
    if (statSync(full).isDirectory()) { walk(full); continue; }
    const gz = gzipSync(readFileSync(full), { level: 9 });
    const hash = createHash('sha256').update(gz).digest('hex');
    files[`/${MOUNT}/${path.relative(dir, full).split(path.sep).join('/')}`] = hash;
    blobs.set(hash, gz);
  }
})(dir);
if (!files[`/${MOUNT}/index.html`]) throw new Error(`${dir} has no index.html: is it the packed app?`);
const paths = Object.keys(files);
let uploaded = 0;
for (let i = 0; i < paths.length; i += 1000) {
  const part = Object.fromEntries(paths.slice(i, i + 1000).map((p) => [p, files[p]]));
  const need = await call('POST', `${version}:populateFiles`, { files: part });
  for (const hash of need.uploadRequiredHashes ?? []) { await call('POST', `${need.uploadUrl}/${hash}`, blobs.get(hash), { raw: true }); uploaded += 1; }
}
console.log(`/${MOUNT}/: ${paths.length} files (${uploaded} uploaded, the rest already on Hosting)`);

// 4. Closed and released: live, or a preview channel to try it first.
await call('PATCH', `${version}?update_mask=status`, { status: 'FINALIZED' });
if (channel !== 'live' && !(await call('GET', `sites/${SITE}/channels/${channel}`, null, { ok404: true }))) {
  await call('POST', `sites/${SITE}/channels?channelId=${encodeURIComponent(channel)}`, { ttl: `${7 * 24 * 3600}s` });
}
await call('POST', `sites/${SITE}/channels/${channel}/releases?versionName=${encodeURIComponent(version)}`, { message });
const at = (await call('GET', `sites/${SITE}/channels/${channel}`)).url;
console.log(`Released on ${channel}: ${at}/${MOUNT}/ (previous live version, to go back: ${source.split('/').pop()})`);

// 5. What the site serves now is this build.
for (let i = 0; i < 10; i += 1) {
  const served = await fetch(`${at}/${MOUNT}/version.json`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  if (served?.version === build.version) { console.log(`Serving Studium v${build.version}`); process.exit(0); }
  await new Promise((r) => setTimeout(r, 3000));
}
throw new Error(`${at}/${MOUNT}/version.json does not show v${build.version} yet`);
