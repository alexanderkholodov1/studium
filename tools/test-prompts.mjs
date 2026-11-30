// The instructions a trabajo sends carry their formats whole (2026-11-30: a renamed sentence left the chapter format of
// the whole-guide and adjustment prompts empty, so the AI invented one and the page dropped it).
// Usage: node tools/test-prompts.mjs
import { wholePrompt, adjustPrompt, milestonePrompt, outlinePrompt } from '../public/assets/trabajo-prompts.js';

const results = [];
const ok = (name, cond, detail = '') => { results.push(cond); console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !detail ? '' : ` — ${detail}`}`); };
const STEP = ['"objetivo"', '"tu_turno"', '"comprueba"', '"defensa"'];

const whole = wholePrompt({ parts: 3, course: 'Sistemas Operativos', deadline: '', prefs: {} });
const B = whole.slice(whole.indexOf('FORMATO B'));
ok('the whole-guide prompt carries the chapter format', STEP.every((k) => B.includes(k)), B.slice(0, 120));
const A = whole.slice(whole.indexOf('FORMATO A'), whole.indexOf('FORMATO B'));
ok('…and the outline format', A.includes('"hitos"') && A.length > 1000, `${A.length} characters`);
const adj = adjustPrompt({ outline: { hitos: [] }, chapters: [], changes: [], prefs: {}, files: [] });
ok('the adjustment prompt carries the chapter format', STEP.every((k) => adj.includes(k)));
ok('the chapter prompt asks for its steps', STEP.every((k) => milestonePrompt({ milestone: { id: 'H1', titulo: 'x' }, outline: null, prefs: {} }).includes(k)));
ok('the outline prompt asks for the milestones', outlinePrompt({ parts: 2, course: '', deadline: '', prefs: {} }).includes('"hitos"'));

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
