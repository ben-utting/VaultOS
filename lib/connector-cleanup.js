'use strict';
// Connectors VaultOS no longer has are forgotten at start. Cursor's own Teams and Outlook connectors (removed
// 2026-12-11) also left Microsoft sign-ins that VaultOS copied into Cursor's projects
// (${CURSOR_DATA_DIR || ~/.cursor}/projects/<project>/mcp-auth.json, keyed by server name): those entries go too, so a
// token that can send mail isn't left lying in a card folder's project. Cursor's other entries are left exactly as
// they are. The Cursor config entries VaultOS wrote for them are removed by the next agent sync, because the store's
// `written` list still names them and nothing wants them. Tokens are never read into a message or a log.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REMOVED_IDS = ['cursor-teams', 'cursor-outlook', 'cursor-outlook-calendar'];
const FILE = 'mcp-auth.json';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function projectFiles({ home, env }) {
  const d = env && typeof env.CURSOR_DATA_DIR === 'string' && env.CURSOR_DATA_DIR.trim() ? env.CURSOR_DATA_DIR : path.join(home, '.cursor');
  const base = path.join(d, 'projects');
  let names;
  try { names = fs.readdirSync(base); } catch { return []; }
  return names.map((n) => path.join(base, n, FILE));
}

function readObj(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(j) ? j : null; } catch { return null; }
}

// Written through a temporary file in the same folder, so Cursor never reads half a file. Always 0600.
function writeObj(file, obj) {
  const tmp = path.join(path.dirname(file), `.${FILE}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* gone */ }
    throw e;
  }
}

// Deletes every stored record whose connector is unknown; when one of them was a removed Cursor connector, takes the
// removed names out of every Cursor project file. Never throws for a project file: a failing one is passed to log.
async function forgetRemoved({ store, home, env = process.env, known, log = () => {} }) {
  const gone = Object.keys(store.get().connectors).filter((id) => !known(id));
  if (!gone.length) return { records: [], files: 0 };
  await store.update((d) => { for (const id of gone) delete d.connectors[id]; });
  let files = 0;
  if (gone.some((id) => REMOVED_IDS.includes(id))) {
    for (const f of projectFiles({ home, env })) {
      const j = readObj(f);
      if (!j || !REMOVED_IDS.some((n) => Object.hasOwn(j, n))) continue;
      for (const n of REMOVED_IDS) delete j[n];
      try { writeObj(f, j); files++; } catch (e) { log(`couldn't remove an old Cursor sign-in from ${f}: ${(e && e.code) || 'write failed'}`); }
    }
  }
  return { records: gone, files };
}

module.exports = { REMOVED_IDS, forgetRemoved };
