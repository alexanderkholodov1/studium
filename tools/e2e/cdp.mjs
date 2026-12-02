// A small Chrome DevTools Protocol driver: headless Chrome with its own profile, nothing downloaded.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// Profiles of earlier runs that ended without closing (more than an hour old): removed.
function dropOld() {
  for (const n of readdirSync(tmpdir()).filter((x) => x.startsWith('studium-e2e-'))) {
    const p = path.join(tmpdir(), n);
    try { if (Date.now() - statSync(p).mtimeMs > 3600_000) rmSync(p, { recursive: true, force: true }); } catch { /* in use */ }
  }
}
// gpu: draw with this computer's GPU instead of software (the lag measure, closer to a real laptop).
export async function open({ port = 9333, width = 1463, height = 746, shots = '.', gpu = false } = {}) {
  dropOld();
  const profile = mkdtempSync(path.join(tmpdir(), 'studium-e2e-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--lang=es-EC', '--accept-lang=es-EC,es', '--no-first-run', '--no-default-browser-check', ...(gpu ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : []), 'about:blank'], { stdio: 'ignore' });
  let list = null;
  for (let i = 0; i < 60 && !list; i += 1) { await new Promise((r) => setTimeout(r, 250)); list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => null); }
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const waiting = new Map();
  const logs = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { const { resolve, reject } = waiting.get(msg.id); waiting.delete(msg.id); if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result); }
    if (msg.method === 'Runtime.exceptionThrown') logs.push(`EXCEPTION ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) logs.push(`${msg.params.type.toUpperCase()} ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
  });
  // sessionId: a target attached with flatten (an iframe that runs in a process of its own, as a sandboxed frame).
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { id += 1; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  // The person's real bridge (port 41730) may be open on this computer while the tests run: the page would find it
  // and choose it, and the result would depend on the machine. Tests use fake bridges on ports of their own.
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://127.0.0.1:41730/*', 'http://localhost:41730/*'] });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const wait = async (cond, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(`return !!(${cond});`).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 200)); } throw new Error(`timed out waiting for ${cond}`); };
  const go = async (url) => { await send('Page.navigate', { url }); await new Promise((r) => setTimeout(r, 800)); };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); const file = path.join(shots, `${name}.png`); writeFileSync(file, Buffer.from(r.data, 'base64')); return file; };
  const setFiles = async (selector, files) => {
    const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`no ${selector}`);
    await send('DOM.setFileInputFiles', { nodeId, files });
  };
  // The test's Chrome profile is removed when it closes (his rule: what an agent leaves behind is cleaned up). The
  // tests exit right after close(), so the profile is removed once Chrome has exited, and again, synchronously, when
  // the test process ends; profiles left by an earlier crashed run are removed when the next run opens.
  const drop = () => { try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* in use */ } };
  process.on('exit', () => { try { chrome.kill(); } catch { /* gone */ } drop(); });
  const close = () => new Promise((done) => {
    try { ws.close(); } catch { /* gone */ }
    if (chrome.exitCode != null) { drop(); done(); return; }
    chrome.once('exit', () => { setTimeout(() => { drop(); done(); }, 300); });
    chrome.kill();
  });
  return { send, js, wait, go, shot, setFiles, logs, close };
}
