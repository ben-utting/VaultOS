'use strict';
// The timing gate for reference pages (spec 2026-12-14): what the KB scan costs on a real vault, with and without the
// look for reference pages. Mirrors walkKB in server.js (same skipped folders), read-only.
//
//   node scripts/estate-timing.js <vaultDir> before|after [passes]
//
// "before" is the old walk, which only picks article.md. "after" also probes every .md file that sits in a folder with no
// task.md and no article.md (lib/reference.js). Run each in its own process so the first pass is cold for that process
// (the operating system's own cache is not something a script can empty). Pass 1 is cold, later passes are warm.
const fsp = require('fs/promises');
const path = require('path');
const { createReferenceProbe } = require('../lib/reference');

const [vaultDir, which, passesArg] = process.argv.slice(2);
if (!vaultDir || !['before', 'after'].includes(which)) { console.error('usage: node scripts/estate-timing.js <vaultDir> before|after [passes]'); process.exit(2); }
const SKIP_DIRS = new Set(['_tasks', '_Templates', 'archive', 'correspondence', 'data', 'Scripts', '_cancelled']);
const NOT_A_PAGE = new Set(['task.md', 'article.md', 'board.md']);
const probe = createReferenceProbe();
let probed = 0;

async function walk(dir, out, withRefs) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  const jobFolder = entries.some((e) => e.name === 'task.md' || e.name === 'article.md');
  const candidates = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(full, out, withRefs); }
    else if (e.name === 'article.md') out.articles.push(full);
    else if (withRefs && !jobFolder && e.isFile() && e.name.toLowerCase().endsWith('.md') && !NOT_A_PAGE.has(e.name.toLowerCase())) candidates.push(full);
  }
  probed += candidates.length;
  const yes = await Promise.all(candidates.map((f) => probe.isReference(f)));
  candidates.forEach((f, i) => { if (yes[i]) out.refs.push(f); });
  return out;
}

(async () => {
  const settings = JSON.parse(await fsp.readFile(path.join(vaultDir, '.vaultos', 'settings.json'), 'utf8'));
  const dirs = settings.boards.map((b) => b.dir);
  const passes = Number(passesArg) || 3;
  for (let i = 1; i <= passes; i++) {
    probed = 0;
    const t0 = process.hrtime.bigint();
    const per = [];
    for (const d of dirs) {
      const t1 = process.hrtime.bigint();
      const out = await walk(path.join(vaultDir, d), { articles: [], refs: [] }, which === 'after');
      per.push(`${d} ${Number(process.hrtime.bigint() - t1) / 1e6 | 0}ms (${out.articles.length} articles, ${out.refs.length} references)`);
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(`${which} pass ${i} (${i === 1 ? 'cold' : 'warm'}): ${ms.toFixed(0)} ms, ${probed} files probed | ${per.join('; ')}`);
  }
})();
