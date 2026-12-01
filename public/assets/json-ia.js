// Reading the JSON an AI wrote, the same for every engine (Estudiar, Trabajos).
// First the text as it is; only if that is not JSON, a ```json fence around the whole answer, or the span from the first
// brace to the last. Never the first ``` found anywhere: a guide carries code blocks INSIDE its strings («```c…»), and
// cutting there broke valid chapters (his report, 2026-11-30: five chapters of a trabajo lost to «Unexpected token»).
export function parseJSON(text) {
  const t = String(text ?? '').trim();
  try { return JSON.parse(t); } catch { /* not bare JSON */ }
  const whole = t.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/);
  if (whole) { try { return JSON.parse(whole[1].trim()); } catch { /* not a fenced answer either */ } }
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error('Tu IA no devolvió JSON.');
  const end = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  return JSON.parse(t.slice(start, end + 1));
}
