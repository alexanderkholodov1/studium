// Serves public/ at http://localhost:<port>/studium/ as the portfolio mounts it.
// Usage: node tools/dev.mjs [--port 5173] [--emulators | --beta]
// With --emulators the app talks to the local Firebase emulators of firebase.json (firebase emulators:start).
// With --beta it talks to the test project studium-beta (its own accounts, database and rules), never to production.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 5173;
const emulators = args.includes('--emulators')
  ? JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8')).emulators : null;
const beta = args.includes('--beta') && !emulators
  ? (({ about, ...c }) => c)(JSON.parse(await readFile(new URL('./beta-project.json', import.meta.url), 'utf8'))) : null;
const root = path.resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === '/studium') { res.writeHead(302, { location: '/studium/' }); res.end(); return; }
  if (!url.pathname.startsWith('/studium/')) { res.writeHead(404); res.end('Not found'); return; }
  const rel = decodeURIComponent(url.pathname.slice('/studium/'.length)) || 'index.html';
  // The emulators' ports, as a script file of its own: the page's content policy allows no inline script.
  if (rel === 'emulators.js' && emulators) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    // The test member of tools/seed-emulators.mjs (it exists only in the emulators): one button on «Entrar» signs in
    // with it, so trying the page by hand needs no file opened. Served only here, never packed.
    let test = null;
    try { const a = JSON.parse(await readFile(new URL('../private/emulator-account.json', import.meta.url), 'utf8')); test = { email: a.email, password: a.password }; } catch { /* no test member yet */ }
    res.end(`globalThis.STUDIUM_EMULATORS = ${JSON.stringify({ auth: emulators.auth.port, firestore: emulators.firestore.port })};
${test ? `(() => {
  const T = ${JSON.stringify(test)};
  const add = () => {
    const form = document.getElementById('auth-form');
    if (!form || form.querySelector('[data-dev-test]')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'button ghost'; b.style.whiteSpace = 'normal'; b.dataset.devTest = ''; b.textContent = 'Entrar con la cuenta de prueba (solo en localhost)';
    b.addEventListener('click', () => {
      document.getElementById('tab-in')?.click();
      const e = document.getElementById('email'); const p = document.getElementById('password');
      e.value = T.email; p.value = T.password;
      e.dispatchEvent(new Event('input', { bubbles: true })); p.dispatchEvent(new Event('input', { bubbles: true }));
      form.requestSubmit();
    });
    form.append(b);
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', add) : add();
})();` : ''}`);
    return;
  }
  if (rel === 'proyecto.js' && beta) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`globalThis.STUDIUM_PROJECT = ${JSON.stringify(beta)};`);
    return;
  }
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); res.end(); return; }
  try {
    let body = await readFile(file);
    if (rel === 'index.html' && beta) {
      body = Buffer.from(body.toString('utf8').replace('<script src="/studium/assets/boot.js"></script>', '<script src="/studium/proyecto.js"></script>\n<script src="/studium/assets/boot.js"></script>'));
    }
    if (rel === 'index.html' && emulators) {
      body = Buffer.from(body.toString('utf8').replace('<script src="/studium/assets/boot.js"></script>', '<script src="/studium/emulators.js"></script>\n<script src="/studium/assets/boot.js"></script>'));
    }
    res.writeHead(200, { 'content-type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}).listen(port, () => console.log(`Studium at http://localhost:${port}/studium/${emulators ? ' (emulators)' : beta ? ' (studium-beta, the test project)' : ''}`));
