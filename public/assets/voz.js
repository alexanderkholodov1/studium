// The browser's own voice (Web Speech API): free, with no account, on every device (his words, 2026-11-29: the guides
// can be listened to; the browser's voice first, Gemini and a local voice by the bridge later). Each device has its
// own voices, so the choice is kept on the device. The most human ones first: those marked natural or online (Edge on
// Windows has neural voices; Chrome on Android, Google's), Spanish before any other language.
const KEY = 'studium-voz';
const RATE = 'studium-voz-rate';
export const supported = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
const score = (v) => (/natural|neural|online|premium|enhanced|mejorad/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0) + (v.localService ? 0 : 1) + (/^es-(419|MX|US|CO|EC|AR|CL|PE)/i.test(v.lang) ? 1 : 0);
export function voices() {
  if (!supported()) return [];
  const all = speechSynthesis.getVoices();
  const es = all.filter((v) => /^es\b|^es-/i.test(v.lang));
  return (es.length ? es : all).slice().sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}
// The voices arrive a moment after the page opens on some browsers.
export function whenVoices() {
  if (!supported()) return Promise.resolve([]);
  if (speechSynthesis.getVoices().length) return Promise.resolve(voices());
  return new Promise((done) => {
    const t = setTimeout(() => done(voices()), 2500);
    speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); done(voices()); }, { once: true });
  });
}
export const chosenName = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
export const choose = (name) => { try { localStorage.setItem(KEY, name); } catch { /* this time */ } };
export const rate = () => { try { return Number(localStorage.getItem(RATE)) || 1; } catch { return 1; } };
export const setRate = (r) => { try { localStorage.setItem(RATE, String(r)); } catch { /* this time */ } };
export const voice = () => { const list = voices(); return list.find((v) => v.name === chosenName()) ?? list[0] ?? null; };
export const label = (v) => `${v.name.replace(/^Microsoft |^Google /, '').replace(/ - .*$/, '').replace(/\s*\(.*\)$/, '')}${/natural|neural|online/i.test(v.name) ? ' · natural' : ''} (${v.lang})`;

// Long texts are said sentence by sentence: some browsers stop a long utterance after about 15 seconds.
const pieces = (text) => String(text).replace(/\s+/g, ' ').trim().match(/[^.!?¿¡…:;]+[.!?…:;]*\s*|[¿¡][^?!]*[?!]\s*/g)?.reduce((out, s) => {
  if (out.length && (out[out.length - 1] + s).length < 220) out[out.length - 1] += s; else out.push(s);
  return out;
}, []) ?? [];
let speaking = 0;
// Says a text; resolves when it ends, or when stop() is called. The pitch stays natural; the speed is the person's.
export function say(text, { onPiece } = {}) {
  if (!supported()) return Promise.reject(new Error('Este navegador no tiene voz.'));
  const id = ++speaking;
  const list = pieces(text);
  return new Promise((done) => {
    let i = 0;
    const next = () => {
      if (id !== speaking || i >= list.length) { done(id === speaking); return; }
      const u = new SpeechSynthesisUtterance(list[i]);
      const v = voice();
      u.lang = v?.lang || 'es-ES';
      try { if (v) u.voice = v; } catch { /* the browser keeps its own voice for the language */ }
      u.rate = rate();
      u.onend = () => { i += 1; next(); };
      u.onerror = () => { i += 1; next(); };
      onPiece?.(list[i]);
      speechSynthesis.speak(u);
    };
    next();
  });
}
export function stop() { speaking += 1; if (supported()) speechSynthesis.cancel(); }
export const pause = () => supported() && speechSynthesis.pause();
export const resume = () => supported() && speechSynthesis.resume();
