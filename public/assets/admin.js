// The admin panel (#/admin), for accounts with the admin role. Everything is fetched when a section opens or when
// «Actualizar» is pressed, and every action runs when it is pressed: nothing here runs by itself on a timer.
// Two levels:
// - the database, through the admin claim in the rules: settings, communities, switches, the announcement, counts,
//   presence, moderation, the easter eggs' counters and the audit log;
// - Google Cloud, with the admin's own Google sign-in, straight from the browser (no server, no key in the page):
//   the accounts and what can be done to them, Firestore's usage against the free quota, the live rules and the
//   e-mail configuration. It needs an OAuth client ID, set from the panel.
import {
  collection, query, where, orderBy, limit, getDocs, getCount, doc, writeBatch, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore-lite.js';
import { db, auth, compilePacks, packInfo, versionsOf, restoreVersion } from './data.js';
import { firebaseConfig, mailFrom } from './config.js';
import { settings, normalize, domainOf } from './settings.js';
import { EGGS } from './eggs.js';
import { rise } from './fx.js';
import * as ai from './ai.js';
import { KINDS as FB_KINDS } from './feedback.js';
import { IDEAS } from './comunidad.js';
import * as radioData from './radio.js';
import * as lessons from './aprendizajes.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n = (v) => (v == null ? '—' : Number(v).toLocaleString('es'));
const PROJECT = firebaseConfig.projectId;
const SECTIONS = {
  resumen: 'Resumen', metricas: 'Métricas', feedback: 'Feedback', aprendizajes: 'Aprendizajes', acceso: 'Acceso y comunidades', pagina: 'La página', cuentas: 'Cuentas', contenido: 'Contenido',
  uso: 'Uso de Firebase', eggs: 'Easter eggs', radio: 'Radio', correo: 'Correo', registro: 'Registro',
};
// Firestore's free daily quota (Spark plan) and storage.
const QUOTA = { reads: 50_000, writes: 20_000, deletes: 20_000, storage: 1024 ** 3 };
let ctx = null;
let section = 'resumen';
let draft = null;
let accounts = null; // the list from Google Cloud, once loaded
let contentKind = 'guides';

const millis = (v) => (v?.toMillis ? v.toMillis() : v instanceof Date ? v.getTime() : typeof v === 'string' ? (Number(v) || Date.parse(v) || 0) : Number(v) || 0);
function when(v) {
  const ms = millis(v);
  if (!ms) return '—';
  const d = Date.now() - ms;
  if (d < 60_000) return 'hace un momento';
  if (d < 3_600_000) return `hace ${Math.round(d / 60_000)} min`;
  if (d < 86_400_000) return `hace ${Math.round(d / 3_600_000)} h`;
  if (d < 30 * 86_400_000) return `hace ${Math.round(d / 86_400_000)} días`;
  return new Date(ms).toLocaleDateString('es-EC', { day: 'numeric', month: 'short', year: 'numeric' });
}
const bytes = (b) => (b == null ? '—' : b < 1024 ** 2 ? `${(b / 1024).toFixed(1)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(2)} GB`);
const stat = (label, value, note = '') => `<div class="stat"><span>${esc(label)}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
const meter = (label, used, max, fmt = n) => {
  const p = used == null ? 0 : Math.min(100, (used / max) * 100);
  return `<div class="meter ${p > 80 ? 'high' : p > 50 ? 'mid' : ''}"><div class="meter-head"><span>${esc(label)}</span><b>${used == null ? '—' : fmt(used)} <small>de ${fmt(max)}</small></b></div>
    <i style="--pct:${p.toFixed(1)}%"></i></div>`;
};
const email = () => auth.currentUser?.email ?? '';

// Every admin action leaves a line in the audit log.
async function audit(action, detail = '') {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'audit')), { action: action.slice(0, 60), detail: String(detail).slice(0, 2000), by: email(), at: serverTimestamp() });
  await batch.commit();
}

/* ---------- Google Cloud, with the admin's own sign-in ---------- */
const SCOPES = ['https://www.googleapis.com/auth/identitytoolkit', 'https://www.googleapis.com/auth/monitoring.read',
  'https://www.googleapis.com/auth/firebase.readonly'].join(' ');
const google = { token: '', expires: 0 };
class GoogleError extends Error { constructor(status, message) { super(message); this.status = status; } }
function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('No se pudo cargar el inicio de sesión de Google.'));
    document.head.append(s);
  });
}
const connected = () => !!google.token && Date.now() < google.expires - 60_000;
// Opens Google's window; call it from a click.
async function connect() {
  const clientId = settings.get().googleClientId;
  if (!clientId) throw new Error('Falta el ID de cliente de Google: pégalo en «Conexión con Google Cloud».');
  await loadGis();
  await new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPES,
      callback: (r) => { if (r.error) reject(new Error(r.error_description || r.error)); else { google.token = r.access_token; google.expires = Date.now() + Number(r.expires_in) * 1000; resolve(); } },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? 'Se cerró la ventana de Google.' : e?.message || 'Google no respondió.')),
    });
    client.requestAccessToken();
  });
}
async function gapi(method, url, body) {
  if (!connected()) throw new GoogleError(401, 'Conéctate con Google para ver esto.');
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${google.token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const hint = r.status === 403 ? ' Tu cuenta de Google necesita acceso al proyecto con ese permiso (por ejemplo, Propietario, o Lector de Monitoring y Administrador de Firebase Authentication).' : '';
    throw new GoogleError(r.status, `${data.error?.message ?? `HTTP ${r.status}`}.${hint}`);
  }
  return data;
}
const IDT = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}`;
function googleCard() {
  const s = settings.get();
  if (!s.googleClientId) {
    return `<section class="set glass google-setup"><h2>Conexión con Google Cloud</h2>
      <p>Las cuentas y el uso de Firebase se leen con tu propio inicio de sesión de Google, en el momento, sin servidor. Hace falta un ID de cliente OAuth, una sola vez:</p>
      <ol class="howto">
        <li>En <a href="https://console.cloud.google.com/apis/credentials?project=${esc(PROJECT)}" target="_blank" rel="noopener noreferrer">Google Cloud → Credenciales</a>, «Crear credenciales» → «ID de cliente de OAuth» → «Aplicación web».</li>
        <li>En «Orígenes autorizados de JavaScript», agrega <code>https://alexanderkholodov.web.app</code> (y <code>http://localhost:5173</code> para probar).</li>
        <li>Si te lo pide, configura la pantalla de consentimiento como «Externa», en modo de prueba, con tu correo como usuario de prueba.</li>
        <li>Copia el ID de cliente (termina en <code>.apps.googleusercontent.com</code>) y pégalo aquí.</li>
      </ol>
      <form class="inline-form" id="adm-gclient"><input name="clientId" placeholder="123456789-abc.apps.googleusercontent.com" required aria-label="ID de cliente de Google"><button class="button primary">Guardar</button></form>
      <p class="fine">El ID de cliente es público por diseño, como la clave web de Firebase. La cuenta de Google con la que te conectes necesita acceso al proyecto ${esc(PROJECT)}.</p></section>`;
  }
  return `<section class="set glass google-link"><div><h2>Conexión con Google Cloud</h2>
      <p class="muted">${connected() ? 'Conectado. La conexión dura una hora.' : 'Para ver cuentas y uso de Firebase, conéctate con una cuenta de Google con acceso al proyecto.'}</p></div>
    <div class="actions">${connected() ? '<button class="button ghost" data-adm-disconnect>Desconectar</button>' : '<button class="button primary" data-adm-connect>Conectar con Google</button>'}
      <button class="link" data-adm-clientid>Cambiar el ID de cliente</button></div></section>`;
}

/* ---------- sections ---------- */
async function summary() {
  const now = Date.now();
  const pres = collection(db, 'presence');
  const since = (ms) => getCount(query(pres, where('at', '>=', new Date(now - ms))));
  const count = (col, vis) => getCount(vis ? query(collection(db, col), where('visibility', '==', vis)) : collection(db, col)).then((r) => r.data().count).catch(() => null);
  const s = settings.get();
  const [all, live, day, week, month, ...rest] = await Promise.all([
    getCount(pres), since(10 * 60_000), since(86_400_000), since(7 * 86_400_000), since(30 * 86_400_000),
    count('catalog', 'public'), count('catalog', 'private'), count('contributions', 'public'), count('contributions', 'private'),
    count('library'), count('tips'), count('kudos'), count('sources'),
    ...s.communities.map((c) => getCount(query(pres, where('community', '==', c.id))).then((r) => r.data().count).catch(() => null)),
  ]);
  const [gPub, gPriv, cPub, cPriv, docs, tips, kudos, sources, ...byCommunity] = rest;
  const v = (r) => r.data().count;
  // What members wrote and what they wait for in Comunidad.
  const fbCount = (...w) => getCount(query(collection(db, 'feedback'), ...w)).then((r) => r.data().count).catch(() => null);
  const [fbNew, fbUrgent, fbAll, wants] = await Promise.all([
    fbCount(where('status', '==', 'nuevo')), fbCount(where('status', '==', 'nuevo'), where('kind', '==', 'urgente')), fbCount(),
    getDocs(collection(db, 'wants')).then((q) => q.docs.map((d) => [d.id, d.data().count ?? 0]).sort((a, b) => b[1] - a[1])).catch(() => []),
  ]);
  const IDEA_NAMES = Object.fromEntries(IDEAS.map((i) => [i.id, i.title]));
  const version = await fetch('version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const latest = await fetch('https://api.github.com/repos/alexanderkholodov1/studium/releases/latest').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return `<div class="stats">
      ${stat('Personas vistas', n(v(all)), 'desde v0.5.0')}${stat('Activas ahora', n(v(live)), 'últimos 10 min')}
      ${stat('Hoy', n(v(day)), 'últimas 24 h')}${stat('Esta semana', n(v(week)), '7 días')}${stat('Este mes', n(v(month)), '30 días')}
    </div>
    <section class="set glass"><h2>Por comunidad</h2><div class="stats">${s.communities.map((c, i) => stat(c.name, n(byCommunity[i]), c.active ? `${c.domains.length} ${c.domains.length === 1 ? 'dominio' : 'dominios'}` : 'apagada')).join('')}</div></section>
    <section class="set glass"><h2>Feedback <small><a href="#/admin/feedback">Abrir</a></small></h2><div class="stats">
      ${stat('Sin leer', n(fbNew))}${stat('Urgentes sin leer', fbUrgent ? `<span class="bad">${n(fbUrgent)}</span>` : n(fbUrgent))}${stat('En total', n(fbAll))}</div></section>
    <section class="set glass"><h2>Lo que esperan en Comunidad <small>«Yo quiero»</small></h2><div class="stats">
      ${wants.length ? wants.map(([id, c]) => stat(IDEA_NAMES[id] ?? id, n(c))).join('') : '<p class="muted">Nadie pulsó «Yo quiero» todavía.</p>'}</div></section>
    <section class="set glass"><h2>Contenido</h2><div class="stats">
      ${stat('Guías públicas', n(gPub))}${stat('Guías privadas', n(gPriv))}${stat('Aportes públicos', n(cPub))}${stat('Aportes privados', n(cPriv))}
      ${stat('Documentos', n(docs))}${stat('Datos de profes', n(tips))}${stat('Agradecimientos', n(kudos))}${stat('Fuentes', n(sources))}</div></section>
    <section class="set glass"><h2>Estado</h2><div class="stats">
      ${stat('Confirmar el correo', s.confirmEmail ? 'Exigido' : 'Apagado')}
      ${stat('Comunidades activas', n(s.communities.filter((c) => c.active).length), `de ${s.communities.length}`)}
      ${stat('Anuncio', s.announcement.on ? 'Visible' : 'Apagado')}
      ${stat('Versión en este sitio', version ? `v${esc(version.version)}` : 'desarrollo', version ? esc(when(version.builtAt)) : '')}
      ${stat('Último release', latest ? esc(latest.tag_name) : '—', latest ? esc(when(latest.published_at)) : '')}
      ${stat('Ajustes cambiados', esc(when(s.updated)), s.by ? esc(s.by) : '')}</div></section>`;
}

function accessSection() {
  draft ??= structuredClone(settings.get());
  return `<section class="set glass"><h2>Confirmar el correo</h2>
      <label class="toggle"><input type="checkbox" data-adm-confirm ${draft.confirmEmail ? 'checked' : ''}><span class="knob"></span>Exigir que cada cuenta confirme su correo antes de entrar</label>
      <p class="fine">Apagado desde v0.4.5: Microsoft 365 (el correo de la USFQ) retiene los correos de confirmación. Si lo enciendes, las reglas lo exigen de inmediato.</p></section>
    <section class="set glass"><h2>Comunidades <small>Quién puede entrar, según el dominio de su correo</small></h2>
      <div class="communities">${draft.communities.map((c, i) => `<article class="community ${c.active ? '' : 'off'}" data-i="${i}">
        <div class="grid3">
          <label class="field"><span>Nombre corto</span><input data-c="name" maxlength="40" value="${esc(c.name)}"></label>
          <label class="field"><span>Nombre completo</span><input data-c="full" maxlength="120" value="${esc(c.full)}"></label>
          <label class="field"><span>Identificador</span><input data-c="id" maxlength="30" value="${esc(c.id)}" ${settings.get().communities.some((x) => x.id === c.id) ? 'readonly title="No cambia una vez creada"' : ''}></label>
        </div>
        <div class="domains"><span class="fine">Dominios aceptados</span><div class="chips">${c.domains.map((d) => `<span class="chip on">@${esc(d)}<button class="x" data-c-remove="${esc(d)}" aria-label="Quitar ${esc(d)}">×</button></span>`).join('')}
          <form class="inline-form" data-c-add><input name="domain" placeholder="estud.universidad.edu" aria-label="Nuevo dominio"><button class="button ghost small">Agregar</button></form></div></div>
        <div class="actions"><label class="toggle"><input type="checkbox" data-c="active" ${c.active ? 'checked' : ''}><span class="knob"></span>Activa</label>
          ${draft.communities.length > 1 ? '<button class="link danger" data-c-delete>Eliminar comunidad</button>' : ''}</div>
      </article>`).join('')}</div>
      <div class="actions"><button class="button ghost" data-c-new>Agregar una comunidad</button></div></section>
    ${saveBar()}`;
}

function pageSection() {
  draft ??= structuredClone(settings.get());
  const f = draft.flags;
  const sw = (key, label, hint) => `<label class="toggle"><input type="checkbox" data-flag="${key}" ${f[key] !== false ? 'checked' : ''}><span class="knob"></span><span>${esc(label)}<small class="fine"> · ${esc(hint)}</small></span></label>`;
  const a = draft.announcement;
  return `<section class="set glass"><h2>Funciones de la página</h2><div class="switches">
      ${sw('hints', 'Pistas', 'las burbujas de «¿Sabías que…?»')}
      ${sw('eggs', 'Easter eggs', 'los secretos de la página')}
      ${sw('radio', 'La radio', 'el easter egg de la radio')}
      ${sw('bubbles', 'Burbujas del modo juguetón', 'apagadas por defecto')}</div></section>
    <section class="set glass"><h2>Proveedores de IA que se ofrecen</h2><div class="switches">
      ${[['anthropic', 'Claude (Anthropic)'], ['openai', 'ChatGPT (OpenAI)'], ['gemini', 'Gemini (Google)']].map(([k, label]) => `<label class="toggle"><input type="checkbox" data-provider="${k}" ${draft.providers.includes(k) ? 'checked' : ''}><span class="knob"></span>${esc(label)}</label>`).join('')}
      ${sw('bridge', 'El puente', 'la suscripción de cada uno, desde su computadora')}
      ${sw('openrouter', 'OpenRouter', 'modelos gratis, con un clic')}
      ${sw('puter', 'Puter', 'un servicio aparte, con un clic')}</div></section>
    <section class="set glass"><h2>Anuncio <small>Arriba de la página, para todos los miembros</small></h2>
      <label class="toggle"><input type="checkbox" data-ann="on" ${a.on ? 'checked' : ''}><span class="knob"></span>Mostrar el anuncio</label>
      <label class="field"><span>Texto</span><textarea data-ann="text" maxlength="280" rows="2" class="plain">${esc(a.text)}</textarea></label>
      <fieldset class="seg"><legend>Tono</legend>${[['info', 'Aviso'], ['good', 'Buena noticia'], ['warn', 'Importante']].map(([k, l]) => `<label><input type="radio" name="ann-level" data-ann="level" value="${k}" ${a.level === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
      ${a.text ? `<div class="announce ${esc(a.level)} preview">${esc(a.text)}</div>` : ''}</section>
    ${saveBar()}`;
}
function saveBar() {
  const before = JSON.stringify(normalize(settings.get())); const after = JSON.stringify(normalize(draft));
  return `<div class="save-bar ${before === after ? '' : 'dirty'}"><span>${before === after ? 'Sin cambios' : 'Hay cambios sin guardar'}</span>
    <button class="button ghost" data-adm-discard ${before === after ? 'disabled' : ''}>Descartar</button><button class="button primary" data-adm-save ${before === after ? 'disabled' : ''}>Guardar</button></div>`;
}
// What changed, in words, for the audit log.
function changes(a, b) {
  const out = [];
  if (a.confirmEmail !== b.confirmEmail) out.push(`confirmar el correo: ${b.confirmEmail ? 'exigido' : 'apagado'}`);
  const ids = new Set([...a.communities, ...b.communities].map((c) => c.id));
  for (const id of ids) {
    const x = a.communities.find((c) => c.id === id); const y = b.communities.find((c) => c.id === id);
    if (!x) out.push(`comunidad nueva ${y.name} (${y.domains.join(', ')})`);
    else if (!y) out.push(`comunidad eliminada ${x.name}`);
    else {
      if (x.active !== y.active) out.push(`${y.name}: ${y.active ? 'activada' : 'apagada'}`);
      const add = y.domains.filter((d) => !x.domains.includes(d)); const del = x.domains.filter((d) => !y.domains.includes(d));
      if (add.length) out.push(`${y.name}: + ${add.join(', ')}`);
      if (del.length) out.push(`${y.name}: − ${del.join(', ')}`);
      if (x.name !== y.name || x.full !== y.full) out.push(`${y.name}: nombre`);
    }
  }
  for (const k of Object.keys({ ...a.flags, ...b.flags })) if (a.flags[k] !== b.flags[k]) out.push(`${k}: ${b.flags[k] ? 'encendido' : 'apagado'}`);
  if (a.providers.join() !== b.providers.join()) out.push(`proveedores: ${b.providers.join(', ') || 'ninguno'}`);
  if (JSON.stringify(a.announcement) !== JSON.stringify(b.announcement)) out.push(`anuncio: ${b.announcement.on ? `«${b.announcement.text}»` : 'apagado'}`);
  if (a.googleClientId !== b.googleClientId) out.push('ID de cliente de Google');
  return out.join('; ');
}

async function accountsSection() {
  if (!settings.get().googleClientId || !connected()) return googleCard();
  if (!accounts) {
    const list = [];
    let token = '';
    do {
      const page = await gapi('GET', `${IDT}/accounts:batchGet?maxResults=1000${token ? `&nextPageToken=${encodeURIComponent(token)}` : ''}`);
      list.push(...(page.users ?? []));
      token = page.nextPageToken ?? '';
    } while (token && list.length < 20_000);
    accounts = list;
  }
  const s = settings.get();
  const community = (u) => s.communities.find((c) => c.domains.includes(domainOf(u.email)))?.name ?? '—';
  const isAdmin = (u) => JSON.parse(u.customAttributes || '{}').admin === true;
  const week = Date.now() - 7 * 86_400_000;
  return `${googleCard()}
    <div class="stats">${stat('Cuentas', n(accounts.length))}${stat('Nuevas esta semana', n(accounts.filter((u) => Number(u.createdAt) > week).length))}
      ${stat('Entraron esta semana', n(accounts.filter((u) => Number(u.lastLoginAt) > week).length))}${stat('Confirmadas', n(accounts.filter((u) => u.emailVerified).length))}
      ${stat('Desactivadas', n(accounts.filter((u) => u.disabled).length))}${stat('Admins', n(accounts.filter(isAdmin).length))}</div>
    <section class="set glass"><div class="table-tools"><input type="search" id="adm-q" placeholder="Buscar por correo" aria-label="Buscar cuentas"></div>
      <div class="table-wrap"><table class="adm-table" id="adm-accounts"><thead><tr><th>Correo</th><th>Comunidad</th><th>Creada</th><th>Último ingreso</th><th>Estado</th><th></th></tr></thead><tbody>
      ${[...accounts].sort((a, b) => Number(b.lastLoginAt ?? 0) - Number(a.lastLoginAt ?? 0)).map((u) => `<tr data-uid="${esc(u.localId)}" data-email="${esc(u.email ?? '')}">
        <td><strong>${esc(u.email ?? '(sin correo)')}</strong>${isAdmin(u) ? ' <span class="badge">admin</span>' : ''}</td><td>${esc(community(u))}</td>
        <td>${esc(when(Number(u.createdAt)))}</td><td>${esc(when(Number(u.lastLoginAt)))}</td>
        <td>${u.disabled ? '<span class="badge bad">desactivada</span>' : u.emailVerified ? '<span class="badge ok">confirmada</span>' : '<span class="badge">sin confirmar</span>'}</td>
        <td class="row-actions"><button class="link" data-acc="${u.disabled ? 'enable' : 'disable'}">${u.disabled ? 'Activar' : 'Desactivar'}</button>
          <button class="link" data-acc="${isAdmin(u) ? 'unadmin' : 'admin'}">${isAdmin(u) ? 'Quitar admin' : 'Hacer admin'}</button>
          <button class="link danger" data-acc="delete">Borrar</button></td></tr>`).join('')}
      </tbody></table></div></section>`;
}

const KINDS = { guides: 'Guías', contributions: 'Aportes', library: 'Documentos', tips: 'Datos de profes' };
// A whole collection, the most recent first. Some entries published with the admin tools have no «updated», so the
// sorting happens here rather than in the query, which would leave them out.
async function recent(name) {
  const snap = await getDocs(collection(db, name));
  const at = (d) => millis(d.data().updated ?? d.data().updatedAt);
  return { docs: [...snap.docs].sort((a, b) => at(b) - at(a)).slice(0, 300), empty: snap.empty };
}
// What a member marked «Solo yo» is shown to admins only behind this switch, off by default and for this browser
// session; turning it on or off is written to the audit log (his decision, 2026-11-21: a filter that can be switched,
// but the admin may look if needed).
let seePrivate = (() => { try { return sessionStorage.getItem('studium-adm-private') === '1'; } catch { return false; } })();
const hidden = (d) => d.visibility === 'private' && !seePrivate;
const sealed = '<em class="muted">Contenido privado</em><small> · prende «Ver lo privado» para leerlo</small>';
async function contentSection() {
  const privateSwitch = `<label class="check adm-private"><input type="checkbox" data-adm-private ${seePrivate ? 'checked' : ''}> Ver lo privado <small>(lo que cada persona marcó «Solo yo»; queda en el registro)</small></label>`;
  const tabs = privateSwitch + `<div class="seg adm-sub">${Object.entries(KINDS).map(([k, l]) => `<label><input type="radio" name="adm-kind" value="${k}" ${k === contentKind ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
  const row = (cells, id, actions) => `<tr data-id="${esc(id)}">${cells.map((c) => `<td>${c}</td>`).join('')}<td class="row-actions">${actions}</td></tr>`;
  const vis = (d) => (d.visibility === 'private' ? '<span class="badge">privada</span>' : '<span class="badge ok">pública</span>');
  let body = '';
  let packCard = '';
  if (contentKind === 'guides') {
    const snap = await recent('catalog');
    body = `<thead><tr><th>Guía</th><th>Materia</th><th>Fecha</th><th>Visibilidad</th><th>Cambiada</th><th></th></tr></thead><tbody>${snap.docs.map((d) => { const g = d.data(); return row([
      hidden(g) ? sealed : `<a href="#/guia/${encodeURIComponent(d.id)}"><strong>${esc(g.title)}</strong></a>${g.by ? `<small> · ${esc(g.by)}</small>` : ''}`, hidden(g) ? '' : esc(g.course), hidden(g) ? '' : esc(g.date ?? ''), vis(g), esc(when(g.updated))], d.id,
      `<button class="link" data-mod="${g.visibility === 'private' ? 'show' : 'hide'}" data-kind="guides">${g.visibility === 'private' ? 'Mostrar' : 'Ocultar'}</button><button class="link" data-adm-history>Historial</button><button class="link danger" data-mod="delete" data-kind="guides">Borrar</button>`); }).join('')}</tbody>`;
  } else if (contentKind === 'contributions') {
    const [snap, pack] = await Promise.all([recent('contributions'), packInfo().catch(() => null)]);
    packCard = `<section class="set glass"><h2>Paquetes del grafo <small>${pack ? `compilados ${esc(when(pack.built))}` : 'todavía no hay'}</small></h2>
      <div class="stats">${stat('Aportes en el paquete', n(pack?.count))}${stat('Partes', n(pack?.parts))}${stat('Publicados después', n(pack?.since))}</div>
      <p class="fine">Cada visita lee el paquete (unos pocos documentos, guardados en el navegador) y solo lo que se publicó después, en lugar de una lectura por aporte. Compílalo después de subir muchos aportes; lo que se borra u oculta desaparece del grafo al instante aunque siga en el paquete.</p>
      <div class="actions"><button class="button primary" data-compile>Compilar ahora</button></div></section>`;
    body = `<thead><tr><th>Aporte</th><th>Materia</th><th>Tipo</th><th>Visibilidad</th><th>Cambiado</th><th></th></tr></thead><tbody>${snap.docs.map((d) => { const c = d.data(); return row([
      hidden(c) ? sealed : `<strong>${esc(c.title)}</strong><small> · ${n(c.questions)} preguntas${c.stage ? ` · ${esc(c.stage)}` : ''}${c.source ? ` · ${esc(c.source)}` : ''}</small>`, hidden(c) ? '' : esc(c.course), hidden(c) ? '' : esc(c.kind), vis(c), esc(when(c.updated))], d.id,
      `<button class="link" data-mod="${c.visibility === 'private' ? 'show' : 'hide'}" data-kind="contributions">${c.visibility === 'private' ? 'Mostrar' : 'Ocultar'}</button><button class="link" data-adm-history>Historial</button><button class="link danger" data-mod="delete" data-kind="contributions">Borrar</button>`); }).join('')}</tbody>`;
  } else if (contentKind === 'library') {
    const snap = await recent('library');
    body = `<thead><tr><th>Documento</th><th>Materia</th><th>Tipo</th><th>Enlace</th><th>Cambiado</th><th></th></tr></thead><tbody>${snap.docs.map((d) => { const x = d.data(); return row([
      `<strong>${esc(x.title)}</strong>${x.by ? `<small> · ${esc(x.by)}</small>` : ''}`, esc(x.course), esc(x.kind), `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(new URL(x.url).host)}</a>`, esc(when(x.updated))], d.id,
      '<button class="link danger" data-mod="delete" data-kind="library">Borrar</button>'); }).join('')}</tbody>`;
  } else {
    const snap = await recent('tips');
    body = `<thead><tr><th>Profe</th><th>Materia</th><th>Etiquetas</th><th>Cambiado</th><th></th></tr></thead><tbody>${snap.docs.map((d) => { const x = d.data(); return row([
      `<strong>${esc(x.professor)}</strong>`, esc(x.course ?? ''), `<span class="fine">${esc((x.tags ?? []).join(', '))}</span>`, esc(when(x.updated))], d.id,
      '<button class="link danger" data-mod="delete" data-kind="tips">Borrar</button>'); }).join('')}</tbody>`;
  }
  return `${tabs}${packCard}<section class="set glass"><div class="table-wrap"><table class="adm-table">${body}</table></div>
    <p class="fine">Lo más reciente primero. Ocultar deja el contenido solo para quien lo publicó; borrar no se deshace.</p></section>`;
}

// Firestore's usage against the free quota, from Cloud Monitoring. The quota resets at midnight in California.
function sinceMidnightPacific() {
  const now = new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return new Date(now - ((+p.hour * 3600 + +p.minute * 60 + +p.second) * 1000));
}
async function metric(types, start, end, reducer = 'ALIGN_SUM', period = null) {
  for (const type of types) {
    const seconds = period ?? Math.max(60, Math.ceil((end - start) / 1000));
    const q = new URLSearchParams({ filter: `metric.type="${type}"`, 'interval.startTime': start.toISOString(), 'interval.endTime': end.toISOString(),
      'aggregation.alignmentPeriod': `${seconds}s`, 'aggregation.perSeriesAligner': reducer, 'aggregation.crossSeriesReducer': 'REDUCE_SUM' });
    const r = await gapi('GET', `https://monitoring.googleapis.com/v3/projects/${PROJECT}/timeSeries?${q}`);
    const points = r.timeSeries?.[0]?.points ?? [];
    if (points.length) return points.map((pt) => ({ at: pt.interval.endTime, value: Number(pt.value.int64Value ?? pt.value.doubleValue ?? 0) }));
  }
  return [];
}
async function usageSection() {
  if (!settings.get().googleClientId || !connected()) return googleCard();
  const end = new Date(); const start = sinceMidnightPacific();
  const READS = ['firestore.googleapis.com/document/read_ops_count', 'firestore.googleapis.com/document/read_count'];
  const WRITES = ['firestore.googleapis.com/document/write_ops_count', 'firestore.googleapis.com/document/write_count'];
  const DELETES = ['firestore.googleapis.com/document/delete_ops_count', 'firestore.googleapis.com/document/delete_count'];
  const sum = (pts) => pts.reduce((s, p) => s + p.value, 0);
  const [reads, writes, deletes, storage, week, users, rules] = await Promise.all([
    metric(READS, start, end), metric(WRITES, start, end), metric(DELETES, start, end),
    metric(['firestore.googleapis.com/storage/data_and_index_storage_bytes'], new Date(end - 2 * 86_400_000), end, 'ALIGN_MAX', 86_400).catch(() => []),
    metric(READS, new Date(end - 7 * 86_400_000), end, 'ALIGN_SUM', 86_400),
    gapi('POST', `${IDT}/accounts:query`, { returnUserInfo: false }).catch(() => null),
    gapi('GET', `https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases/cloud.firestore`).catch(() => null),
  ]);
  const max = Math.max(1, ...week.map((p) => p.value));
  return `${googleCard()}
    <section class="set glass"><h2>Hoy <small>desde la medianoche de California, cuando se reinicia la cuota gratis</small></h2>
      ${meter('Lecturas', sum(reads), QUOTA.reads)}${meter('Escrituras', sum(writes), QUOTA.writes)}${meter('Borrados', sum(deletes), QUOTA.deletes)}
      ${meter('Almacenamiento', storage.length ? storage[storage.length - 1].value : null, QUOTA.storage, bytes)}
      <p class="fine">Plan gratuito de Firebase (Spark): 50.000 lecturas, 20.000 escrituras y 20.000 borrados por día, y 1 GB guardado. Monitoring publica los datos con unos minutos de retraso.</p></section>
    <section class="set glass"><h2>Lecturas de los últimos 7 días</h2>
      <div class="bars">${week.slice().reverse().map((p) => `<div class="bar" style="--h:${((p.value / max) * 100).toFixed(1)}%" title="${n(p.value)}"><i></i><span>${esc(new Date(p.at).toLocaleDateString('es-EC', { weekday: 'short' }))}</span></div>`).join('') || '<p class="muted">Sin datos todavía.</p>'}</div></section>
    <div class="stats">${stat('Cuentas en Firebase Authentication', n(users?.recordsCount))}${stat('Reglas en vivo', rules ? esc(when(rules.updateTime)) : '—', rules ? esc(rules.rulesetName.split('/').pop()) : '')}</div>`;
}

async function eggsSection() {
  const snap = await getDocs(collection(db, 'eggs')).catch(() => null);
  const counts = Object.fromEntries((snap?.docs ?? []).map((d) => [d.id, d.data().count]));
  const f = settings.get().flags;
  return `<section class="set glass"><h2>Los easter eggs <small>${f.eggs === false ? 'apagados en «La página»' : 'encendidos'}</small></h2>
    <div class="table-wrap"><table class="adm-table"><thead><tr><th>Secreto</th><th>Cómo se encuentra</th><th>Qué pasa</th><th>Lo encontraron</th></tr></thead><tbody>
    ${EGGS.map((e) => `<tr><td><strong>${esc(e.name)}</strong></td><td>${esc(e.how)}</td><td>${esc(e.what)}</td><td><b>${n(counts[e.id] ?? 0)}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="fine">Cada navegador cuenta una vez por secreto, sin decir quién. Los sonidos, los dibujos y la música son originales.</p></section>`;
}

async function mailSection() {
  const s = settings.get();
  let live = '';
  if (s.googleClientId && connected()) {
    const cfg = await gapi('GET', `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config`).catch((e) => ({ error: e.message }));
    const send = cfg.notification?.sendEmail ?? {};
    live = cfg.error ? `<p class="msg">${esc(cfg.error)}</p>` : `<div class="stats">${stat('Envío', send.method === 'CUSTOM_SMTP' ? 'Gmail (SMTP propio)' : 'Firebase')}${stat('Remitente', esc(send.smtp?.senderEmail ?? 'noreply@' + PROJECT + '.firebaseapp.com'))}${stat('Los enlaces abren', esc(new URL(send.callbackUri || `https://${PROJECT}.firebaseapp.com`).host))}</div>`;
  }
  return `${s.googleClientId ? googleCard() : ''}
    <section class="set glass"><h2>Correos de la cuenta</h2>
      <div class="stats">${stat('Confirmar el correo', s.confirmEmail ? 'Exigido' : 'Apagado')}${stat('Remitente esperado', esc(mailFrom))}</div>
      ${live}
      <p>Microsoft 365 (el correo de la USFQ) retiene los correos con enlaces a <code>${esc(PROJECT)}.firebaseapp.com</code>, y Firebase no deja cambiar el texto ni el destino de esos enlaces en este proyecto. Studium ya abre los enlaces de confirmar el correo y de cambiar la contraseña por sí mismo; falta que el correo los lleve, con un envío propio.</p></section>`;
}

/* ---------- metrics: what Studium holds, counted from what the page already loaded (no extra reads but presence) ---------- */
const tally = (list, key) => Object.entries(list.reduce((m, x) => { const k = key(x); if (k) m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
const table = (title, rows, note = '') => `<section class="set glass"><h2>${esc(title)}${note ? ` <small>${esc(note)}</small>` : ''}</h2>${rows.length ? `<table class="metric"><tbody>${rows.slice(0, 15).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${n(v)}</td></tr>`).join('')}</tbody></table>${rows.length > 15 ? `<p class="fine">y ${rows.length - 15} más</p>` : ''}` : '<p class="muted">Nada todavía.</p>'}</section>`;
async function metricsSection() {
  const st = ctx.state ?? {};
  const guides = st.catalog ?? [];
  const contribs = (st.contributions ?? []).filter((c) => c.kind !== 'curriculum');
  const library = st.library ?? [];
  const pres = collection(db, 'presence');
  const now = Date.now();
  // Last visit of each person, by day, the last 14 days (presence keeps one date per person: their last visit).
  const days = await Promise.all(Array.from({ length: 14 }, (_, i) => {
    const end = new Date(now - i * 86_400_000); const start = new Date(end.getTime() - 86_400_000);
    return getCount(query(pres, where('at', '>=', start), where('at', '<', end))).then((r) => [start.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' }), r.data().count]).catch(() => [start.toLocaleDateString('es'), null]);
  }));
  const month = (x) => { const d = x.updated?.toDate?.() ?? (x.date ? new Date(x.date) : null); return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('es', { month: 'long', year: 'numeric' }) : ''; };
  const AI = { anthropic: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', other: 'Otra IA' };
  return `<div class="stats">${stat('Guías', n(guides.length), 'las que ve el panel')}${stat('Aportes', n(contribs.length))}${stat('Documentos', n(library.length))}${stat('Preguntas en aportes', n(contribs.reduce((a, c) => a + (c.questions ?? 0), 0)))}${stat('Conceptos en el grafo', n(st.graph?.nodes?.length ?? st.graph?.concepts?.length))}</div>
    ${table('Última visita, por día', days.map(([d, c]) => [d, c]), 'cada persona cuenta en el día de su última visita')}
    <div class="metric-grid">
    ${table('Guías por materia', tally(guides, (g) => g.course))}
    ${table('Guías por nivel', tally(guides, (g) => g.level))}
    ${table('Guías por IA', tally(guides, (g) => (g.ai ? `${AI[g.ai.provider] ?? g.ai.provider}${g.ai.model ? ` · ${g.ai.model}` : ''}` : 'Sin decir')))}
    ${table('Guías por mes', tally(guides, month))}
    ${table('Aportes por tipo', tally(contribs, (c) => c.kind))}
    ${table('Aportes por materia', tally(contribs, (c) => c.course))}
    ${table('Aportes por profe', tally(contribs, (c) => c.professor))}
    ${table('Documentos por tipo', tally(library, (d) => d.kind ?? d.type))}
    </div>`;
}

/* ---------- feedback: what members wrote, urgent first; answered here; analysed by the admin's own AI on demand ---------- */
let fbKind = '';
let fbList = [];
const FB_STATUS = { nuevo: 'Nuevo', visto: 'Visto', resuelto: 'Resuelto', descartado: 'Descartado' };
const FB_SYSTEM = `Eres el asistente del administrador de Studium, una web de estudio para universitarios (sitio estático con Firebase; módulos en public/assets: app.js, ai.js, estudia.js, contribute.js, queue.js, bridge.mjs, space.js, feedback.js…).
Recibes mensajes de feedback de los miembros (sin datos personales): su tipo, su texto, la página, la versión, y a veces el registro de su IA y los errores de la página.
Responde en español, en Markdown breve:
1. Lo urgente primero (alertas, posibles cobros, datos expuestos), cada uno con por qué es urgente.
2. Errores agrupados: los que parecen la misma causa juntos, cuántos mensajes, la causa más probable según los registros, y un arreglo concreto (qué módulo o función revisar y qué cambiar).
3. Sugerencias y funcionalidades pedidas, agrupadas, con cuántas personas las piden.
4. Agradecimientos, en una línea.
No inventes: si el registro no basta para saber la causa, dilo y di qué dato faltaría.`;
const fbText = (list) => list.map((x, i) => `### Mensaje ${i + 1} · ${FB_KINDS[x.kind] ?? x.kind} · ${x.status} · ${x.page ?? ''} · v${x.version ?? ''}
${x.text}${x.errors ? `\nErrores de la página:\n${x.errors.slice(0, 3000)}` : ''}${x.log ? `\nRegistro de su IA:\n${x.log.slice(0, 6000)}` : ''}`).join('\n\n');
async function feedbackSection() {
  const snap = await getDocs(query(collection(db, 'feedback'), orderBy('created', 'desc'), limit(300)));
  fbList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const open = fbList.filter((x) => x.status === 'nuevo' || x.status === 'visto');
  const urgentNew = (x) => (x.kind === 'urgente' && x.status === 'nuevo' ? 1 : 0);
  const shown = fbList.filter((x) => !fbKind || x.kind === fbKind).sort((a, b) => urgentNew(b) - urgentNew(a));
  const count = (k) => fbList.filter((x) => x.kind === k).length;
  return `<div class="stats">${stat('Sin resolver', n(open.length))}${stat('Urgentes nuevas', n(fbList.filter(urgentNew).length))}${stat('Errores', n(count('error') + count('ia')))}${stat('Ideas y funcionalidades', n(count('sugerencia') + count('funcion')))}${stat('Gracias', n(count('gracias')))}</div>
    <section class="set glass"><h2>Analizar con tu IA <small>Solo cuando lo pides; lee los mensajes sin resolver, sin nombres ni correos</small></h2>
      ${ai.connected().length ? `${ai.pickerHTML('feedback')}${ai.promptHTML(FB_SYSTEM, '', `más los ${open.length} mensajes sin resolver: tipo, texto, página, versión, errores y registro de la IA`)}
      <div class="actions"><button type="button" class="button small" data-fb-analyze ${open.length ? '' : 'disabled'}>Analizar ${open.length} sin resolver</button></div><div data-fb-analysis></div>` : '<p class="muted">Conecta tu IA en Ajustes.</p>'}</section>
    <section class="set glass"><h2>Mensajes</h2>
      <div class="actions fb-filter"><label class="field"><span>Tipo</span><select name="fb-kind"><option value="">Todos (${fbList.length})</option>${Object.entries(FB_KINDS).map(([k, v]) => `<option value="${k}" ${k === fbKind ? 'selected' : ''}>${esc(v)} (${count(k)})</option>`).join('')}</select></label></div>
      ${shown.length ? shown.map((x) => `<article class="fb-item ${esc(x.kind)}" data-fb-id="${esc(x.id)}">
        <p class="fine"><b>${esc(FB_KINDS[x.kind] ?? x.kind)}</b> · ${esc(x.from ?? '')} · ${esc(x.created?.toDate?.().toLocaleString('es') ?? '')} · ${esc(x.page ?? '')} · v${esc(x.version ?? '')}</p>
        <p>${esc(x.text)}</p>
        ${x.errors ? `<details class="prompt"><summary>Errores de la página</summary><pre>${esc(x.errors)}</pre></details>` : ''}
        ${x.log ? `<details class="prompt"><summary>Registro de su IA</summary><pre>${esc(x.log)}</pre></details>` : ''}
        ${x.shot ? `<details class="prompt"><summary>Imagen</summary><img src="${esc(x.shot)}" alt="Captura adjunta" style="max-width:100%"></details>` : ''}
        ${x.agent ? `<p class="fine muted">${esc(x.agent)}</p>` : ''}
        <label class="field"><span>Respuesta (la ve quien lo envió)</span><textarea rows="2" maxlength="5000" data-fb-answer>${esc(x.answer ?? '')}</textarea></label>
        <div class="actions"><select data-fb-status aria-label="Estado">${Object.entries(FB_STATUS).map(([k, v]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <button type="button" class="button small" data-fb-save>Guardar</button><button type="button" class="button ghost small" data-fb-delete>Borrar</button></div>
      </article>`).join('') : '<p class="muted">Nada por aquí todavía.</p>'}</section>`;
}
async function fbSave(card) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'feedback', card.dataset.fbId), { status: $('[data-fb-status]', card).value, answer: $('[data-fb-answer]', card).value.trim(), answered: serverTimestamp() });
  await batch.commit();
  await audit('Feedback respondido', card.dataset.fbId);
  ctx.toast('Guardado.');
}
async function fbDelete(card) {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'feedback', card.dataset.fbId));
  await batch.commit();
  await audit('Feedback borrado', card.dataset.fbId);
  card.remove();
}
async function fbAnalyze(btn) {
  const box = $('[data-fb-analysis]');
  const open = fbList.filter((x) => x.status === 'nuevo' || x.status === 'visto');
  btn.disabled = true; btn.textContent = 'Tu IA está leyendo…';
  try {
    const res = await ai.run({ system: FB_SYSTEM, text: fbText(open), maxTokens: 6000, task: 'feedback', use: ai.picked('feedback', $('#view-admin')), label: 'Analizar el feedback' });
    box.innerHTML = `<p class="fine">Con ${esc(res.model)}.</p><pre class="fb-analysis">${esc(res.text)}</pre>`;
  } catch (e) { box.innerHTML = `<p class="msg">${esc(e.message)}</p>`; }
  finally { btn.disabled = false; btn.textContent = `Analizar ${open.length} sin resolver`; }
}

const admKept = new Map();
async function showHistory(row) {
  const next = row.nextElementSibling;
  if (next?.classList.contains('adm-history')) { next.remove(); return; }
  const list = await versionsOf(row.dataset.id);
  for (const v of list) admKept.set(v.vid, v);
  const ACTION = { replaced: 'antes de un reemplazo', deleted: 'antes de borrarlo', restored: 'antes de una restauración' };
  const shown = list.filter((v) => v.col !== 'guides');
  const sealedHistory = !seePrivate && row.querySelector('.badge')?.textContent === 'privada';
  row.insertAdjacentHTML('afterend', `<tr class="adm-history"><td colspan="9">${shown.length ? `<ul>${shown.map((v) => `<li>${sealedHistory ? 'Versión privada' : esc(v.data?.title ?? v.of)} · ${esc(ACTION[v.action] ?? v.action)} · ${esc(v.at?.toDate?.().toLocaleString('es') ?? '')} <button class="link" data-adm-restore="${esc(v.vid)}">Restaurar esta versión</button></li>`).join('')}</ul>` : '<p class="muted">Sin versiones guardadas: nunca se cambió desde que existe el historial.</p>'}</td></tr>`);
}

async function logSection() {
  const snap = await getDocs(query(collection(db, 'audit'), orderBy('at', 'desc'), limit(150)));
  return `<section class="set glass"><h2>Registro <small>Cada cambio hecho desde este panel</small></h2>
    ${snap.empty ? '<p class="muted">Todavía no hay cambios.</p>' : `<ol class="audit">${snap.docs.map((d) => { const x = d.data(); return `<li><time>${esc(when(x.at))}</time><div><strong>${esc(x.action)}</strong>${x.detail ? `<p>${esc(x.detail)}</p>` : ''}<small>${esc(x.by)}</small></div></li>`; }).join('')}</ol>`}</section>`;
}

/* ---------- the radio: its stations ---------- */
// Each station: its name, where it sits on the dial, the secret that opens it, and what it plays: a tune generated
// live, a YouTube upload (with or without a caption under the radio), or an audio file uploaded here, played in a
// seamless loop with no window. «Probar» plays it right here.
const GEN_NAMES = { bossa: 'Bossa para estudiar', lofi: 'Lluvia y lo-fi', chip: '8 bits', andina: 'Andina' };
const OPENS = [['radio', 'La radio (desde el principio)'], ...EGGS.filter((e) => e.id !== 'radio').map((e) => [e.id, e.name]), ['all', 'Todos los secretos']];
const mb = (b) => `${(b / 1e6).toFixed(1)} MB`;
function stationCard(st, isNew = false) {
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  return `<form class="st-card glass" data-station="${esc(st.id)}" data-kind="${esc(st.kind)}" ${isNew ? 'data-new' : ''}>
    <div class="st-row">
      <label class="field st-name"><span>Nombre</span><input name="name" maxlength="80" value="${esc(st.name)}" required></label>
      <label class="field st-freq"><span>En el dial</span><input name="freq" type="number" min="88" max="108" step="0.1" value="${esc(Number(st.freq).toFixed(1))}" required></label>
      <label class="field"><span>Se abre con</span><select name="opens">${OPENS.map(([v, l]) => opt(v, l, st.opens)).join('')}</select></label>
      <label class="toggle st-on"><input type="checkbox" name="on" ${st.on !== false ? 'checked' : ''}><span class="knob"></span>Al aire</label>
    </div>
    <fieldset class="seg st-kinds"><legend class="sr">Qué suena</legend>
      ${[['gen', 'Música generada'], ['youtube', 'YouTube'], ['audio', 'Archivo de audio']].map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${st.kind === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
    <div class="st-k k-gen"><label class="field"><span>Música</span><select name="gen">${Object.entries(GEN_NAMES).map(([v, l]) => opt(v, l, st.gen ?? 'bossa')).join('')}</select></label></div>
    <div class="st-k k-youtube"><label class="field"><span>Link de YouTube</span><input name="video" placeholder="https://www.youtube.com/watch?v=…" value="${st.video ? `https://youtu.be/${esc(st.video)}` : ''}"></label></div>
    <div class="st-k k-audio">
      <p class="st-file">${st.audio ? `Archivo: <strong>${esc(st.audio.name)}</strong> · ${mb(st.audio.size)}` : 'Todavía sin archivo.'}</p>
      <label class="field"><span>${st.audio ? 'Cambiar el archivo' : 'Subir un archivo'} <small>(mp3, ogg, wav, m4a; hasta ${mb(radioData.MAX_AUDIO)})</small></span><input name="file" type="file" accept="audio/*"></label>
      <p class="fine">Suena en loop continuo: el final se une con el principio sin silencio.</p>
    </div>
    <div class="st-k k-youtube k-audio">
      <label class="check"><input type="checkbox" name="showCaption" ${st.showCaption ? 'checked' : ''}> Mostrar un texto bajo la radio</label>
      <label class="field st-caption"><span>Texto</span><textarea name="caption" rows="2" maxlength="400" placeholder="Por ejemplo, el nombre de la canción y su autor">${esc(st.caption ?? '')}</textarea></label>
    </div>
    <div class="actions"><button type="button" class="button ghost small k-audio-btn" data-st-try>Probar</button>${st.video ? `<a class="link k-yt-link" href="https://www.youtube.com/watch?v=${esc(st.video)}" target="_blank" rel="noopener">Abrir en YouTube ↗</a>` : ''}
      <span class="st-msg" role="status"></span>
      <button type="button" class="link danger" data-st-delete>${isNew ? 'Descartar' : 'Borrar'}</button><button type="submit" class="button primary small">Guardar</button></div>
  </form>`;
}
async function radioSection() {
  await radioData.loadStations();
  const list = radioData.allStations();
  return `<section class="set glass adm-radio"><h2>La radio <small>${list.length} ${list.length === 1 ? 'estación' : 'estaciones'}</small></h2>
    <p>Cada estación se abre con un secreto. Las de archivo suenan en loop continuo y sin ninguna ventana; las de YouTube se ven en la radio, con su texto si lo pones.</p>
    ${radioData.isConfigured() ? '' : '<p class="fine">Por ahora suenan las estaciones de siempre. Al guardar cualquier cambio, todas quedan guardadas aquí.</p>'}
    <div class="stations-list">${list.map((st) => stationCard(st)).join('')}</div>
    <div class="actions"><button type="button" class="button primary" data-st-new>Agregar una estación</button></div></section>
    ${await soundsSection()}`;
}
// The secrets' sounds: an audio file replaces the page's own sound (the shout of «¡Médico!»); «Quitar» goes back to it.
async function soundsSection() {
  const have = await radioData.loadSounds();
  return `<section class="set glass adm-radio"><h2>Sonidos de los secretos</h2>
    <p>Si subes un audio, suena en lugar del sonido de la página. Sin audio, suena el de siempre.</p>
    <div class="stations-list">${Object.entries(radioData.SOUND_SLOTS).map(([id, slot]) => `<form class="st-card glass" data-sound="${esc(id)}" data-kind="audio">
      <h3>${esc(slot.name)}</h3>
      <p class="st-file">${have[id] ? `Ahora: <strong>${esc(have[id].name)}</strong> · ${mb(have[id].size)}` : `Ahora: ${esc(slot.fallback)}.`}</p>
      <label class="field"><span>${have[id] ? 'Cambiar el audio' : 'Subir un audio'} <small>(hasta 2.7 MB)</small></span><input name="file" type="file" accept="audio/*"></label>
      <div class="actions"><button type="button" class="button ghost small" data-st-try>Probar</button><span class="st-msg" role="status"></span>
        ${have[id] ? '<button type="button" class="link danger" data-snd-delete>Quitar (volver al de siempre)</button>' : ''}<button type="submit" class="button primary small">Guardar</button></div>
    </form>`).join('')}</div></section>`;
}
// «Probar»: the chosen file (or the one saved) in a loop, right here; pressed again, it stops.
const trial = { ctx: null, src: null, form: null };
function stopTrial() { try { trial.src?.stop(); } catch { /* ended */ } trial.src = null; if (trial.form) { const b = trial.form.querySelector('[data-st-try]'); if (b) b.textContent = 'Probar'; } trial.form = null; }
async function tryStation(form) {
  if (trial.form === form) { stopTrial(); return; }
  stopTrial();
  const msg = form.querySelector('.st-msg');
  const file = form.querySelector('input[name="file"]').files[0];
  const isSound = form.dataset.sound !== undefined;
  try {
    msg.textContent = 'Cargando…';
    const bytes = file ? await file.arrayBuffer() : isSound ? await radioData.soundBytes(form.dataset.sound) : await radioData.audioOf(form.dataset.station);
    trial.ctx ??= new AudioContext();
    const buffer = await trial.ctx.decodeAudioData(bytes.slice(0));
    const src = trial.ctx.createBufferSource(); src.buffer = buffer; src.loop = !isSound; src.connect(trial.ctx.destination); src.start();
    Object.assign(trial, { src, form });
    form.querySelector('[data-st-try]').textContent = 'Detener';
    msg.textContent = isSound ? `${buffer.duration.toFixed(1)} s` : `${buffer.duration.toFixed(1)} s en loop`;
    if (isSound) src.onended = () => { if (trial.src === src) stopTrial(); };
  } catch { msg.textContent = file ? 'Este archivo no se pudo leer como audio.' : 'Todavía no hay un archivo guardado.'; }
}
async function saveStationForm(form) {
  const f = new FormData(form);
  const msg = form.querySelector('.st-msg');
  const old = radioData.allStations().find((x) => x.id === form.dataset.station);
  const kind = String(f.get('kind'));
  const st = {
    id: form.dataset.station, name: String(f.get('name')).trim(), freq: Math.min(108, Math.max(88, Number(f.get('freq')) || 99)),
    opens: String(f.get('opens')), on: f.get('on') === 'on', kind, gen: String(f.get('gen') ?? 'bossa'),
    video: radioData.videoId(f.get('video')), caption: String(f.get('caption') ?? '').trim(), showCaption: f.get('showCaption') === 'on', audio: old?.audio,
  };
  const file = form.querySelector('input[name="file"]').files[0] ?? null;
  if (!st.name) { msg.textContent = 'Ponle un nombre.'; return; }
  if (kind === 'youtube' && !st.video) { msg.textContent = 'Pega un link de YouTube válido.'; return; }
  if (kind === 'audio' && !file && !old?.audio) { msg.textContent = 'Elige un archivo de audio.'; return; }
  const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
  try {
    await radioData.saveStation(st, file, (k) => { msg.textContent = file ? `Subiendo… ${Math.round(k * 100)} %` : 'Guardando…'; });
    await audit('Radio', `${form.dataset.new !== undefined ? 'Estación nueva' : 'Estación cambiada'}: ${st.name} (${st.freq.toFixed(1)})${file ? `, archivo ${file.name}` : ''}`);
    ctx.toast(`«${st.name}» guardada.`);
    renderAdmin('radio');
  } catch (err) { msg.textContent = err.message || 'No se pudo guardar.'; btn.disabled = false; }
}
function bindRadio(view) {
  view.addEventListener('change', (e) => {
    const form = e.target.closest('.st-card');
    if (!form) return;
    if (e.target.name === 'kind') form.dataset.kind = e.target.value;
    if (e.target.name === 'file' && trial.form === form) stopTrial();
  });
  view.addEventListener('submit', async (e) => {
    const form = e.target.closest('.st-card');
    if (!form) return;
    e.preventDefault();
    if (form.dataset.sound === undefined) { saveStationForm(form); return; }
    const file = form.querySelector('input[name="file"]').files[0];
    const msg = form.querySelector('.st-msg');
    if (!file) { msg.textContent = 'Elige un audio.'; return; }
    try {
      await radioData.saveSound(form.dataset.sound, file, (k) => { msg.textContent = `Subiendo… ${Math.round(k * 100)} %`; });
      await audit('Sonidos', `${radioData.SOUND_SLOTS[form.dataset.sound].name}: ${file.name}`);
      ctx.toast('Sonido guardado.'); renderAdmin('radio');
    } catch (err) { msg.textContent = err.message || 'No se pudo guardar.'; }
  });
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.stTry !== undefined) tryStation(b.closest('.st-card'));
    if (b.dataset.sndDelete !== undefined) {
      if (!armed(b, '¿Seguro? Pulsa otra vez')) return;
      const id = b.closest('.st-card').dataset.sound;
      try { await radioData.deleteSound(id); await audit('Sonidos', `${radioData.SOUND_SLOTS[id].name}: de vuelta al de siempre`); ctx.toast('Volvió el sonido de siempre.'); renderAdmin('radio'); } catch (err) { b.closest('.st-card').querySelector('.st-msg').textContent = err.message || 'No se pudo quitar.'; }
    }
    if (b.dataset.stNew !== undefined) {
      const used = new Set(radioData.allStations().map((x) => Math.round(x.freq * 10)));
      let f = 999; while (used.has(f) && f < 1080) f += 4;
      const id = `est-${Date.now().toString(36)}`;
      $('.stations-list').insertAdjacentHTML('beforeend', stationCard({ id, name: 'Estación nueva', freq: f / 10, opens: 'radio', kind: 'audio', on: true, showCaption: false, caption: '' }, true));
      $('.stations-list').lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (b.dataset.stDelete !== undefined) {
      const form = b.closest('.st-card');
      if (form.dataset.new !== undefined) { form.remove(); return; }
      if (!armed(b, '¿Seguro? Pulsa otra vez')) return;
      const name = form.querySelector('input[name="name"]').value;
      try { await radioData.deleteStation(form.dataset.station); await audit('Radio', `Estación borrada: ${name}`); ctx.toast(`«${name}» borrada.`); renderAdmin('radio'); } catch (err) { form.querySelector('.st-msg').textContent = err.message || 'No se pudo borrar.'; }
    }
  });
  addEventListener('hashchange', () => { if (!location.hash.startsWith('#/admin/radio')) stopTrial(); });
}

// What the guide writers learned from the students' corrections (aprendizajes.js): each one read, edited, worded again
// by an AI, approved (it goes into the prompts of every writer of that kind of guide) or rejected.
let apStatus = 'pendiente';
let apList = [];
const AP_KIND = { estudio: 'Guías de estudio', trabajo: 'Guías de trabajo' };
async function lessonsSection() {
  apList = await lessons.allLessons();
  const count = (s) => apList.filter((x) => x.status === s).length;
  const shown = apList.filter((x) => !apStatus || x.status === apStatus);
  return `<div class="stats">${stat('Por revisar', n(count('pendiente')))}${stat('Aprobados', n(count('aprobado')))}${stat('Rechazados', n(count('rechazado')))}</div>
    <section class="set glass"><h2>Aprendizajes <small>Lo que la IA aprendió de cada corrección. Solo los aprobados llegan a las instrucciones de quien escribe guías de ese tipo.</small></h2>
      <div class="actions"><label class="field"><span>Mostrar</span><select name="ap-status">${[['pendiente', 'Por revisar'], ['aprobado', 'Aprobados'], ['rechazado', 'Rechazados'], ['', 'Todos']].map(([k, v]) => `<option value="${k}" ${k === apStatus ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
      ${ai.connected().length ? `<details class="prompt"><summary>Con qué IA se redactan</summary>${ai.pickerHTML('feedback')}</details>` : ''}
      ${shown.length ? shown.map((x) => `<article class="fb-item ap-item" data-ap-id="${esc(x.id)}">
        <p class="fine"><b>${esc(AP_KIND[x.kind] ?? x.kind)}</b> · ${esc(lessons.STATUS[x.status] ?? x.status)} · ${esc(x.created?.toDate?.().toLocaleString('es') ?? '')}${x.titulo ? ` · de «${esc(x.titulo)}»` : ''}</p>
        <label class="field"><span>El criterio</span><textarea rows="3" maxlength="1200" data-ap-texto>${esc(x.texto)}</textarea></label>
        <label class="field"><span>Por qué</span><textarea rows="2" maxlength="1500" data-ap-porque>${esc(x.porque ?? '')}</textarea></label>
        ${x.de ? `<details class="prompt"><summary>Lo que dijo el estudiante</summary><pre>${esc(x.de)}</pre></details>` : ''}
        <div class="actions"><button type="button" class="button small" data-ap-set="aprobado">${x.status === 'aprobado' ? 'Guardar' : 'Aprobar'}</button>
          ${x.status === 'pendiente' ? '<button type="button" class="button ghost small" data-ap-set="pendiente">Guardar sin aprobar</button>' : ''}
          ${ai.connected().length ? '<button type="button" class="button ghost small" data-ap-reword>Pedir a una IA que lo redacte</button>' : ''}
          ${x.status === 'rechazado' ? '' : '<button type="button" class="button ghost small" data-ap-set="rechazado">Rechazar</button>'}
          <button type="button" class="button ghost small" data-ap-delete>Borrar</button><span class="fine" data-ap-msg></span></div>
      </article>`).join('') : '<p class="muted">Nada por aquí.</p>'}</section>`;
}
async function apAction(t, card) {
  const id = card.dataset.apId;
  const texto = $('[data-ap-texto]', card).value.trim();
  const porque = $('[data-ap-porque]', card).value.trim();
  if (t.dataset.apSet) {
    if (!texto) { ctx.toast('Escribe el criterio.'); return; }
    await lessons.reviewLesson(id, { texto, porque, status: t.dataset.apSet });
    await audit('Aprendizaje', `${lessons.STATUS[t.dataset.apSet]}: ${texto.slice(0, 120)}`);
    ctx.toast(t.dataset.apSet === 'aprobado' ? 'Aprobado: ya llega a quien escribe guías.' : t.dataset.apSet === 'rechazado' ? 'Rechazado.' : 'Guardado.');
    renderAdmin('aprendizajes');
  }
  if (t.dataset.apReword !== undefined) {
    const msg = $('[data-ap-msg]', card);
    t.disabled = true; msg.textContent = 'Tu IA lo redacta…';
    try {
      const x = apList.find((y) => y.id === id);
      const res = await ai.run({ system: lessons.REWORD, text: `Criterio: ${texto}\nPor qué: ${porque}\nLo que dijo el estudiante: ${String(x?.de ?? '').slice(0, 6000)}`, maxTokens: 1200, task: 'feedback', use: ai.picked('feedback', $('#view-admin')), label: 'Redactar un aprendizaje' });
      $('[data-ap-texto]', card).value = String(res.text ?? '').trim().replace(/^["«]|["»]$/g, '').slice(0, 1200);
      msg.textContent = `Redactado con ${res.model}. Revísalo y apruébalo, o cámbialo.`;
    } catch (e) { msg.textContent = e.message; } finally { t.disabled = false; }
  }
  if (t.dataset.apDelete !== undefined && armed(t, '¿Borrar? Pulsa otra vez')) { await lessons.removeLesson(id); await audit('Aprendizaje borrado', texto.slice(0, 120)); card.remove(); }
}

const RENDER = { resumen: summary, metricas: metricsSection, feedback: feedbackSection, aprendizajes: lessonsSection, acceso: accessSection, pagina: pageSection, cuentas: accountsSection, contenido: contentSection, uso: usageSection, eggs: eggsSection, radio: radioSection, correo: mailSection, registro: logSection };

export async function renderAdmin(which = section) {
  section = SECTIONS[which] ? which : 'resumen';
  $('#adm-tabs').innerHTML = Object.entries(SECTIONS).map(([k, l]) => `<a href="#/admin/${k}" aria-current="${k === section}">${esc(l)}</a>`).join('');
  $('#adm-refreshed').textContent = '';
  const body = $('#adm-body');
  body.innerHTML = '<p class="status">Cargando…</p>';
  try {
    body.innerHTML = await RENDER[section]();
    $('#adm-refreshed').textContent = `Actualizado ${new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}`;
    rise(body, ':scope > *');
  } catch (error) {
    console.error(error);
    body.innerHTML = `<section class="set glass"><p class="msg">${esc(error.message || 'No se pudo cargar.')}</p>${error instanceof GoogleError ? googleCard() : ''}</section>`;
  }
}

/* ---------- actions ---------- */
async function saveSettings() {
  const before = settings.get();
  const what = changes(normalize(before), normalize(draft));
  if (!what) return;
  await settings.save(draft, email(), 'Ajustes', what);
  draft = null;
  ctx.toast('Ajustes guardados.');
  renderAdmin();
}
async function accountAction(kind, uid, mail) {
  const u = accounts?.find((x) => x.localId === uid);
  const claims = JSON.parse(u?.customAttributes || '{}');
  if (kind === 'delete') await gapi('POST', `${IDT}/accounts:delete`, { localId: uid });
  if (kind === 'disable' || kind === 'enable') await gapi('POST', `${IDT}/accounts:update`, { localId: uid, disableUser: kind === 'disable' });
  if (kind === 'admin' || kind === 'unadmin') {
    if (kind === 'admin') claims.admin = true; else delete claims.admin;
    await gapi('POST', `${IDT}/accounts:update`, { localId: uid, customAttributes: JSON.stringify(claims) });
  }
  const words = { delete: 'Cuenta borrada', disable: 'Cuenta desactivada', enable: 'Cuenta activada', admin: 'Admin nuevo', unadmin: 'Admin quitado' };
  await audit(words[kind], mail);
  accounts = null;
  ctx.toast(`${words[kind]}: ${mail}`);
  renderAdmin('cuentas');
}
async function moderate(kind, id, action) {
  const batch = writeBatch(db);
  if (action === 'delete') {
    if (kind === 'guides') { batch.delete(doc(db, 'catalog', id)); batch.delete(doc(db, 'guides', id)); batch.delete(doc(db, 'owners', id)); }
    else if (kind === 'contributions' || kind === 'library') { batch.delete(doc(db, kind, id)); batch.delete(doc(db, 'owners', id)); }
    else batch.delete(doc(db, kind, id));
  } else {
    const visibility = action === 'hide' ? 'private' : 'public';
    if (kind === 'guides') { batch.update(doc(db, 'catalog', id), { visibility, updated: serverTimestamp() }); batch.update(doc(db, 'guides', id), { visibility, updated: serverTimestamp() }); }
    else batch.update(doc(db, kind, id), { visibility, updated: serverTimestamp() });
  }
  // A contribution that stops being public leaves every map at once, even while it is still in the pack.
  if (kind === 'contributions' && action !== 'show') batch.set(doc(db, 'removed', id), { at: serverTimestamp() });
  batch.set(doc(collection(db, 'audit')), { action: { delete: 'Contenido borrado', hide: 'Contenido ocultado', show: 'Contenido mostrado' }[action], detail: `${KINDS[kind]}: ${id}`, by: email(), at: serverTimestamp() });
  await batch.commit();
  ctx.toast({ delete: 'Borrado.', hide: 'Ocultado.', show: 'Visible otra vez.' }[action]);
  await ctx.refresh?.();
  renderAdmin('contenido');
}
// A destructive button asks once more before acting.
function armed(button, label) {
  if (button.dataset.armed === '1') return true;
  button.dataset.armed = '1';
  const before = button.textContent;
  button.textContent = label;
  setTimeout(() => { if (button.isConnected) { button.dataset.armed = ''; button.textContent = before; } }, 4000);
  return false;
}

export function mountAdmin(context) {
  ctx = context;
  const view = $('#view-admin');
  bindRadio(view);
  $('#adm-refresh').addEventListener('click', () => { accounts = null; renderAdmin(); });
  view.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.admConnect !== undefined) { await connect(); accounts = null; renderAdmin(); }
      if (t.dataset.admDisconnect !== undefined) { globalThis.google?.accounts?.oauth2?.revoke?.(google.token); google.token = ''; accounts = null; renderAdmin(); }
      if (t.dataset.admClientid !== undefined) { draft = structuredClone(settings.get()); draft.googleClientId = ''; await settings.save(draft, email(), 'Ajustes', 'ID de cliente de Google quitado'); draft = null; renderAdmin(); }
      if (t.dataset.admSave !== undefined) await saveSettings();
      // The history of anyone's item: its kept versions; an admin restores exactly one of them (the rules check it).
      if (t.dataset.admHistory !== undefined && t.closest('tr')) await showHistory(t.closest('tr'));
      if (t.dataset.admRestore && admKept.has(t.dataset.admRestore) && armed(t, '¿Restaurar esta versión? Pulsa otra vez')) {
        t.disabled = true;
        const v = admKept.get(t.dataset.admRestore);
        await restoreVersion(v, { asAdmin: true });
        await audit('Versión restaurada', `${v.col}: ${v.of} (${v.vid})`);
        ctx.toast('Restaurada. La versión que había quedó guardada en su historial.');
        renderAdmin('contenido');
      }
      const fb = t.closest('[data-fb-id]');
      if (fb && t.dataset.fbSave !== undefined) await fbSave(fb);
      if (fb && t.dataset.fbDelete !== undefined && armed(t, '¿Borrar? Pulsa otra vez')) await fbDelete(fb);
      if (t.dataset.fbAnalyze !== undefined) await fbAnalyze(t);
      const ap = t.closest('[data-ap-id]');
      if (ap) await apAction(t, ap);
      if (t.dataset.admDiscard !== undefined) { draft = null; renderAdmin(); }
      if (t.dataset.cNew !== undefined) { draft.communities.push({ id: `comunidad-${draft.communities.length + 1}`, name: 'Nueva', full: '', domains: [], active: false }); renderAdmin(); }
      const card = t.closest('.community');
      if (card && t.dataset.cRemove) { const c = draft.communities[Number(card.dataset.i)]; c.domains = c.domains.filter((d) => d !== t.dataset.cRemove); renderAdmin(); }
      if (card && t.dataset.cDelete !== undefined && armed(t, '¿Eliminarla? Pulsa otra vez')) { draft.communities.splice(Number(card.dataset.i), 1); renderAdmin(); }
      const row = t.closest('tr');
      if (row && t.dataset.acc && (t.dataset.acc !== 'delete' || armed(t, '¿Borrar? Pulsa otra vez'))) { t.disabled = true; await accountAction(t.dataset.acc, row.dataset.uid, row.dataset.email); }
      if (row && t.dataset.mod && (t.dataset.mod !== 'delete' || armed(t, '¿Borrar? Pulsa otra vez'))) { t.disabled = true; await moderate(t.dataset.kind, row.dataset.id, t.dataset.mod); }
      if (t.dataset.compile !== undefined) {
        t.disabled = true;
        const r = await compilePacks(email(), (step) => { t.textContent = step; });
        await audit('Paquetes compilados', `${r.count} aportes en ${r.parts} partes (${Math.round(r.bytes / 1000)} KB)`);
        ctx.toast(`Listo: ${r.count} aportes en ${r.parts} ${r.parts === 1 ? 'parte' : 'partes'}.`);
        renderAdmin('contenido');
      }
    } catch (error) { t.disabled = false; ctx.toast(error.message || ctx.explain(error)); }
  });
  view.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      if (form.id === 'adm-gclient') {
        const id = form.querySelector('[name="clientId"]').value.trim();
        if (!/\.apps\.googleusercontent\.com$/.test(id)) { ctx.toast('Ese no parece un ID de cliente de Google.'); return; }
        const next = structuredClone(settings.get()); next.googleClientId = id;
        await settings.save(next, email(), 'Ajustes', 'ID de cliente de Google'); renderAdmin();
      }
      if (form.dataset.cAdd !== undefined) {
        const input = form.querySelector('[name="domain"]');
        const d = input.value.trim().toLowerCase().replace(/^@/, '');
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) { ctx.toast('Escribe un dominio, como estud.universidad.edu'); return; }
        const c = draft.communities[Number(form.closest('.community').dataset.i)];
        if (!c.domains.includes(d)) c.domains.push(d);
        renderAdmin();
      }
    } catch (error) { ctx.toast(error.message || ctx.explain(error)); }
  });
  view.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'adm-kind') { contentKind = t.value; renderAdmin('contenido'); return; }
    if (t.dataset.admPrivate !== undefined) {
      seePrivate = t.checked;
      try { sessionStorage.setItem('studium-adm-private', seePrivate ? '1' : ''); } catch { /* this view only */ }
      audit(seePrivate ? 'Vio el contenido privado' : 'Dejó de ver el contenido privado').catch(() => {});
      renderAdmin('contenido'); return;
    }
    if (t.name === 'fb-kind') { fbKind = t.value; renderAdmin('feedback'); return; }
    if (t.name === 'ap-status') { apStatus = t.value; renderAdmin('aprendizajes'); return; }
    if (!draft) return;
    if (t.dataset.admConfirm !== undefined) draft.confirmEmail = t.checked;
    if (t.dataset.flag) draft.flags[t.dataset.flag] = t.checked;
    if (t.dataset.provider) draft.providers = t.checked ? [...new Set([...draft.providers, t.dataset.provider])] : draft.providers.filter((p) => p !== t.dataset.provider);
    if (t.dataset.ann) draft.announcement[t.dataset.ann] = t.type === 'checkbox' ? t.checked : t.value;
    const card = t.closest('.community');
    if (card && t.dataset.c) draft.communities[Number(card.dataset.i)][t.dataset.c] = t.type === 'checkbox' ? t.checked : t.value;
    const bar = $('.save-bar', view);
    if (bar) bar.outerHTML = saveBar();
  });
  view.addEventListener('input', (e) => {
    const q = e.target.id === 'adm-q' ? e.target.value.trim().toLowerCase() : null;
    if (q !== null) for (const tr of view.querySelectorAll('#adm-accounts tbody tr')) tr.hidden = !!q && !tr.dataset.email.toLowerCase().includes(q);
  });
}
