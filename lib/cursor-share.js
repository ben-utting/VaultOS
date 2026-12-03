'use strict';
// Cursor's own Microsoft 365 connectors (Teams, Outlook, Outlook calendar) sign in through `agent mcp login`, and the
// Cursor CLI keeps that sign-in per project: an entry under the server's name in
// ~/.cursor/projects/<project>/mcp-auth.json. The vault isn't a git repo, so every card folder is its own project and
// would need its own sign-in. This copies the newest saved sign-in into the project of the folder Cursor starts in,
// by the CLI's own rules (read from its bundle, checked against 2026.11.19 and 2026.12.02):
//   project root = the nearest folder at or above it with a .git entry, never the filesystem root itself; else itself;
//   project folder = ${CURSOR_DATA_DIR || ~/.cursor}/projects/<root with every non-letter/digit run turned into '-'>.
// Tokens are only ever copied between Cursor's own files: never logged, returned to a caller or put in a message.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const SHARED = ['cursor-teams', 'cursor-outlook', 'cursor-outlook-calendar'];
const FILE = 'mcp-auth.json';

const homeOf = (o) => (o && o.home) || os.homedir();
const envOf = (o) => (o && o.env) || process.env;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function projectRoot(dir) {
  const start = path.resolve(dir);
  const top = path.parse(start).root;
  let n = start;
  for (;;) {
    try { if (fs.existsSync(path.join(n, '.git'))) return n; } catch { /* unreadable: keep looking */ }
    const up = path.dirname(n);
    if (up === n || up === top) break;
    n = up;
  }
  return start;
}

const projectSlug = (root) => String(root).replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');

function dataDir(opts) {
  const d = envOf(opts).CURSOR_DATA_DIR;
  return d && d.trim() ? d : path.join(homeOf(opts), '.cursor');
}
const projectDir = (root, opts) => path.join(dataDir(opts), 'projects', projectSlug(root));

// A JSON object from a file, or null for a missing, unreadable or odd one.
function readObj(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return isObj(j) ? j : null; } catch { return null; }
}

function projectFiles(opts) {
  const base = path.join(dataDir(opts), 'projects');
  let names;
  try { names = fs.readdirSync(base); } catch { return []; }
  return names.map((n) => path.join(base, n, FILE));
}

// The entry under exactly `name` in the most recently written project file (Cursor rewrites the file when it
// refreshes, so that one has the newest refresh token), or only in project folder opts.from. A copy, or null.
function findSource(name, opts) {
  let best = null;
  const files = opts && opts.from ? [path.join(opts.from, FILE)] : projectFiles(opts);
  for (const f of files) {
    let mtime;
    try { mtime = fs.statSync(f).mtimeMs; } catch { continue; }
    if (best && mtime <= best.mtime) continue;
    const j = readObj(f);
    const e = j && Object.prototype.hasOwnProperty.call(j, name) ? j[name] : null;
    if (isObj(e) && e.tokens) best = { mtime, entry: e };
  }
  return best ? structuredClone(best.entry) : null;
}

// The Cursor connectors VaultOS has put in Cursor's user config (it writes them only while they're on).
function namesInConfig(opts) {
  const j = readObj(path.join(homeOf(opts), '.cursor', 'mcp.json'));
  const servers = j && isObj(j.mcpServers) ? j.mcpServers : {};
  return SHARED.filter((n) => Object.prototype.hasOwnProperty.call(servers, n));
}

function writeObj(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* gone */ }
    throw e;
  }
}

// Copies each name's saved sign-in into dir's Cursor project. names defaults to the Cursor connectors in Cursor's
// user config; opts.from takes the sign-in from that project folder only. A file it can't read is left exactly as it
// is; nothing here throws.
function share(dir, opts = {}) {
  const out = { shared: [], skipped: [] };
  let names;
  try { names = Array.isArray(opts.names) ? opts.names : namesInConfig(opts); } catch { return out; }
  if (!names.length) return out;
  let file;
  let cur;
  try {
    file = path.join(projectDir(projectRoot(dir), opts), FILE);
    cur = fs.existsSync(file) ? readObj(file) : {};
  } catch { cur = null; }
  if (!cur) { out.skipped.push(...names); return out; }
  const changed = [];
  for (const name of names) {
    const src = findSource(name, opts);
    if (!src || JSON.stringify(cur[name]) === JSON.stringify(src)) { out.skipped.push(name); continue; }
    cur[name] = src;
    changed.push(name);
  }
  if (!changed.length) return out;
  try { writeObj(file, cur); out.shared.push(...changed); } catch { out.skipped.push(...changed); }
  return out;
}

// Takes name's sign-in out of every Cursor project, the one the login wrote included unless it's opts.except (a
// project folder). Answers how many files changed; throws (after trying every file) when one it should change
// couldn't be written, so the caller can say so.
function unshare(name, opts = {}) {
  let n = 0;
  let failed = 0;
  const keep = opts.except ? path.resolve(opts.except) : null;
  for (const f of projectFiles(opts)) {
    if (keep && path.dirname(f) === keep) continue;
    const j = readObj(f);
    if (!j || !Object.prototype.hasOwnProperty.call(j, name)) continue;
    delete j[name];
    try { writeObj(f, j); n++; } catch { failed++; }
  }
  if (failed) throw new Error(`Couldn't remove ${name} from ${failed} Cursor project file${failed === 1 ? '' : 's'}.`);
  return n;
}

module.exports = { SHARED, projectRoot, projectSlug, projectDir, findSource, share, unshare };
