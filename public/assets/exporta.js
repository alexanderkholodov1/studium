// Taking a guide or a trabajo out of Studium (his words, 2026-11-30: «tanto en las guías como en los trabajos, hay que
// dejar la opción de exportarlos (en HTML, en PDF, etc.)»):
// - HTML: one file that opens on its own, with Studium's look (its styles inlined), the figures as sandboxed frames of
//   their own (srcdoc), the canvases as pictures and every folded part open. Buttons and forms are left out: it is
//   for reading, printing or handing in.
// - PDF: the browser's own «Guardar como PDF», with a print style that keeps only the guide (no bars, no buttons, no
//   floating things) and opens what is folded while it prints.
// - Text (Markdown or plain): handed over as is (the citation of AI use).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const slug = (s) => String(s ?? 'guia').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'guia';

export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// What is only for using the page here, never for reading it elsewhere.
const DROP = '[hidden], .lb-histpanel, .lb-sharepop, button, input, select, textarea, dialog, script, nav.top, .lb-top, .lb-side, .lb-ask, .lb-askpanel, .lb-hist, .lb-live, .tj-live, .tj-tray, .tj-adjpop, .fb-fab, .tour-help, [data-export="skip"], .no-export';

let cssCache = '';
async function studiumCSS() {
  if (cssCache) return cssCache;
  cssCache = await fetch(new URL('./studium.css', import.meta.url)).then((r) => r.text()).catch(() => '');
  return cssCache;
}
const toDataURL = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(''); r.readAsDataURL(blob); });

// root: the reader's element; frameHTML(iframe) gives the page a figure frame shows (or null to leave a note).
export async function exportHTML({ root, title, frameHTML = () => null, extra = '' }) {
  if (!root) return;
  const live = [...root.querySelectorAll('canvas')];
  const clone = root.cloneNode(true);
  // Canvases are drawn now, as pictures (a cloned canvas is blank).
  [...clone.querySelectorAll('canvas')].forEach((c, i) => {
    let src = ''; try { src = live[i]?.toDataURL('image/png') ?? ''; } catch { /* a tainted canvas */ }
    if (src) c.replaceWith(Object.assign(document.createElement('img'), { src, alt: live[i]?.getAttribute('aria-label') ?? '' }));
  });
  // Figures: their own page, kept whole and isolated; a frame with nothing to carry says where it lives.
  for (const f of clone.querySelectorAll('iframe')) {
    const html = frameHTML(f);
    if (html) {
      const n = document.createElement('iframe');
      n.setAttribute('sandbox', 'allow-scripts');
      n.setAttribute('srcdoc', html);
      n.setAttribute('style', `width:100%;border:0;min-height:${Math.max(240, f.getBoundingClientRect?.().height || f.offsetHeight || 360)}px`);
      f.replaceWith(n);
    } else f.replaceWith(Object.assign(document.createElement('p'), { className: 'lb-mut', textContent: 'Una figura interactiva: se ve en Studium.' }));
  }
  for (const d of clone.querySelectorAll('details')) d.setAttribute('open', '');
  for (const el of clone.querySelectorAll(DROP)) el.remove();
  // Pictures of this site travel inside the file.
  for (const img of clone.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src');
    if (/^(data:|https?:\/\/(?!localhost|127\.))/i.test(src) && !src.startsWith(location.origin)) continue;
    try { img.src = await toDataURL(await (await fetch(new URL(src, location.href))).blob()); } catch { /* left as it was */ }
  }
  const fonts = [...document.querySelectorAll('link[rel="stylesheet"], link[rel="preconnect"]')].map((l) => `<link rel="${l.rel}" href="${esc(l.href)}"${l.crossOrigin ? ' crossorigin' : ''}>`).join('\n');
  const theme = document.documentElement.dataset.theme ?? '';
  const html = `<!doctype html>
<html lang="${esc(document.documentElement.lang || 'es')}"${theme ? ` data-theme="${esc(theme)}"` : ''}>
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="generator" content="Studium (alexanderkholodov.web.app/studium)">
${fonts}
<style>${await studiumCSS()}</style>
<style>
  body.exported { margin: 0; background: var(--bg, #f6f3ec); }
  body.exported > .exported-in { max-width: 1100px; margin: 0 auto; padding: 24px 20px 60px; }
  body.exported .tjg-app nav.top, body.exported .lb-top { display: none !important; }
  .exported-foot { margin-top: 40px; font-size: 13px; opacity: .7; }
  @media print { body.exported > .exported-in { padding: 0; } }
</style>
</head>
<body class="exported">
<div class="exported-in">
${clone.outerHTML}
${extra}
<p class="exported-foot">Exportado de Studium el ${esc(new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }))}.</p>
</div>
</body>
</html>`;
  download(`${slug(title)}.html`, html, 'text/html');
}

// PDF: the browser's print dialog, where the person chooses «Guardar como PDF». While it prints, only the guide shows and
// what is folded is open; afterwards everything goes back as it was.
export function exportPDF(root) {
  if (!root) return;
  const closed = [...root.querySelectorAll('details:not([open])')];
  closed.forEach((d) => { d.open = true; });
  root.classList.add('print-root');
  document.documentElement.classList.add('printing');
  const done = () => {
    closed.forEach((d) => { d.open = false; });
    root.classList.remove('print-root');
    document.documentElement.classList.remove('printing');
    removeEventListener('afterprint', done);
  };
  addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}
