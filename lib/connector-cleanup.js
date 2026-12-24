'use strict';
// Cursor's own Teams and Outlook connectors (removed 2026-12-11) are forgotten at start. A record for any other id this
// version doesn't know is left alone: it is a newer release's, kept so rolling forward again needs no new sign-in.
// The removed connectors also left Microsoft sign-ins that VaultOS copied into Cursor's projects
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

// While a removed Cursor connector's record is stored, takes the removed names out of every Cursor project file, and
// deletes those records only once every file was rewritten: a file that fails is passed to log, and the record stays
// so the next start tries again. Never throws for a project file.
async function forgetRemoved({ store, home, env = process.env, known, log = () => {}, write = writeObj }) {
  const gone = Object.keys(store.get().connectors).filter((id) => REMOVED_IDS.includes(id) && !known(id));
  if (!gone.length) return { records: [], files: 0 };
  let files = 0;
  let failed = false;
  for (const f of projectFiles({ home, env })) {
    const j = readObj(f);
    if (!j || !REMOVED_IDS.some((n) => Object.hasOwn(j, n))) continue;
    for (const n of REMOVED_IDS) delete j[n];
    try { write(f, j); files++; } catch (e) { failed = true; log(`couldn't remove an old Cursor sign-in from ${f}: ${(e && e.code) || 'write failed'}`); }
  }
  if (failed) return { records: [], files };
  await store.update((d) => { for (const id of gone) delete d.connectors[id]; });
  return { records: gone, files };
}

module.exports = { REMOVED_IDS, forgetRemoved };
