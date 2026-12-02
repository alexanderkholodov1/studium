// Tests the changelog module (public/assets/changelog.js): versions in order, every beta and patch grouped under its
// main version, and what each person has not seen yet, with the real data/changelog.json too.
// node tools/test-changelog.mjs
import { readFileSync } from 'node:fs';
import { byMain, compare, groupOf, isSeen, mainOf, whatIsNew } from '../public/assets/changelog.js';

const results = [];
const test = (name, fn) => { try { fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); } };
const check = (cond, what) => { if (!cond) throw new Error(what); };

test('versions sort as releases do: betas, their patches, the release, the next one', () => {
  const order = ['0.5.3', '0.6.0-beta.1', '0.6.0-beta.4', '0.6.0-beta.4.1', '0.6.0-beta.4.2', '0.6.0-beta.5', '0.6.0', '0.6.1', '0.10.0'];
  const shuffled = [...order].reverse();
  const sorted = shuffled.sort(compare);
  check(JSON.stringify(sorted) === JSON.stringify(order), sorted.join(' < '));
  check(compare('v0.6.0-beta.4', '0.6.0-beta.4') === 0, 'a leading v is the same version');
});
test('a beta or a patch belongs to its main version', () => {
  check(mainOf('0.6.0-beta.4.1') === '0.6.0' && mainOf('0.6.0') === '0.6.0' && mainOf('v1.2.3-beta.9') === '1.2.3', 'mainOf');
});
const log = [
  { version: '0.6.0-beta.5', new: ['aún no'] },
  { version: '0.6.0-beta.4.1', fixed: ['un arreglo'] },
  { version: '0.6.0-beta.4', new: ['mucho'], highlights: [{ title: 'Algo', text: 'nuevo', href: '#/' }] },
  { version: '0.5.3', new: ['antes'] },
];
test('the live main version groups its betas and patches up to this build, newest first; never one not out yet', () => {
  check(groupOf(log, '0.6.0-beta.4.1').map((x) => x.version).join() === '0.6.0-beta.4.1,0.6.0-beta.4', 'group');
  const g = byMain(log, '0.6.0-beta.4.1');
  check(g.map((x) => x.main).join() === '0.6.0,0.5.3' && g[0].entries.length === 2, JSON.stringify(g.map((x) => [x.main, x.entries.length])));
});
test('a patch shows to someone who dismissed the beta it fixes (the old «0.6.0» mark too)', () => {
  for (const seen of [['0.6.0-beta.4'], ['0.6.0'], ['', '0.6.0']]) {
    const w = whatIsNew(log, '0.6.0-beta.4.1', seen);
    check(w.unseen.map((x) => x.version).join() === '0.6.0-beta.4.1' && w.seen.map((x) => x.version).join() === '0.6.0-beta.4', `${seen}: ${JSON.stringify(w.unseen.map((x) => x.version))}`);
  }
});
test('dismissing the patch hides it until the next beta or patch; a new person sees everything', () => {
  check(!whatIsNew(log, '0.6.0-beta.4.1', ['0.6.0-beta.4.1']).unseen.length, 'still shown after dismissing');
  check(whatIsNew(log, '0.6.0-beta.5', ['0.6.0-beta.4.1']).unseen.map((x) => x.version).join() === '0.6.0-beta.5', 'the next beta');
  check(whatIsNew(log, '0.6.0-beta.4.1', []).unseen.length === 2, 'a new person');
  check(!isSeen({ version: '0.6.0-beta.4' }, ['0.5.3']), 'another main version covers nothing');
});
test('a bare release number dismissed covers that release and everything before it, once the changelog has it', () => {
  const out = [{ version: '0.6.0', new: ['final'], highlights: [{ title: 'x', text: 'y', href: '#/' }] }, ...log];
  check(!whatIsNew(out, '0.6.0', ['0.6.0']).unseen.length, JSON.stringify(whatIsNew(out, '0.6.0', ['0.6.0']).unseen.map((x) => x.version)));
});
test('the real changelog: every version is valid, and the live main version is grouped', () => {
  const real = JSON.parse(readFileSync(new URL('../public/data/changelog.json', import.meta.url), 'utf8')).versions;
  const { VERSION } = { VERSION: readFileSync(new URL('../public/assets/config.js', import.meta.url), 'utf8').match(/export const VERSION = '([^']+)'/)[1] };
  check(real.every((x) => mainOf(x.version) && /^\d+\.\d+\.\d+/.test(x.version)), 'a version without a number');
  const g = groupOf(real, VERSION);
  check(g.length && g[0].version === VERSION, `the live version ${VERSION} has no entry, or is not first: ${g.map((x) => x.version).join()}`);
});

for (const [ok, name] of results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
