// The changelog module: what each version brought, read from data/changelog.json and nothing else (his words,
// 2026-12-02: «NO DEBE SER MANUAL ESTA ACTUALIZACIÓN EN LA PÁGINA, PARA ESO DEBE HABER UN MÓDULO DE CHANGELOGS»).
// Writing a version's entry in changelog.json, which the release already requires (its notes come from it), is all
// it takes: «Novedades» and the window of what is new group every beta and patch under its main version, by
// themselves. Pure functions, no page and no imports, so tools/test-changelog.mjs checks them in Node.

// A version as its parts: «0.6.0-beta.4.1» → main [0, 6, 0], pre ['beta', 4, 1]. A release with no «-…» comes after
// all of its betas and patches.
export function parse(v) {
  const m = String(v ?? '').replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x)) : [] };
}
// Semantic order: -1, 0 or 1. Numbers as numbers, a number before a word, a longer pre-release after its prefix.
export function compare(a, b) {
  const x = parse(a); const y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < 3; i += 1) if (x.main[i] !== y.main[i]) return x.main[i] < y.main[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i]; const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}
// The main version a beta or a patch belongs to: «0.6.0-beta.4.1» → «0.6.0».
export const mainOf = (v) => { const p = parse(v); return p ? p.main.join('.') : String(v ?? ''); };

// The entries of the main version that is live, up to this build, newest first: beta 4, its patch 4.1… never one
// not released yet.
export function groupOf(versions, current) {
  return (versions ?? []).filter((x) => mainOf(x.version) === mainOf(current) && compare(x.version, current) <= 0)
    .sort((a, b) => compare(b.version, a.version));
}
// Every main version with its entries, the live one first (for «Novedades»); entries after this build are left out.
export function byMain(versions, current) {
  const groups = new Map();
  for (const v of [...(versions ?? [])].filter((x) => compare(x.version, current) <= 0).sort((a, b) => compare(b.version, a.version))) {
    const k = mainOf(v.version);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  return [...groups].map(([main, entries]) => ({ main, entries }));
}

// Has this person seen an entry? «seen» holds what was dismissed: the exact version («0.6.0-beta.4.1», since
// 2026-12-02), which covers it and every earlier entry of its main version. A bare «0.6.0» is that release itself when
// the changelog has it; written before 2026-12-02, during the betas, it meant only «the betas' highlights», so it
// never hides a patch that came after.
export function isSeen(entry, seen = [], versions = []) {
  return seen.filter(Boolean).some((s) => {
    if (mainOf(s) !== mainOf(entry.version)) return false;
    const exact = !!parse(s)?.pre.length || (versions ?? []).some((x) => x.version === s);
    return exact ? compare(entry.version, s) <= 0 : !!entry.highlights?.length;
  });
}
// What the window of what is new shows: the live main version's entries, those not seen yet apart.
export function whatIsNew(versions, current, seen = []) {
  const group = groupOf(versions, current);
  return { group, unseen: group.filter((x) => !isSeen(x, seen, versions)), seen: group.filter((x) => isSeen(x, seen, versions)) };
}
