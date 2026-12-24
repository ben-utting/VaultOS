'use strict';
// Reference pages (spec 2026-12-14): living pages for an app or a box, one .md file each, marked by `type: reference`
// in the frontmatter. This module reads their fields, works out whether `verified` has gone stale, and decides cheaply
// whether a file is one. The scan in server.js and the search index use it; nothing here touches the Board.
const fsp = require('node:fs/promises');
const { frontmatter } = require('./search');

// Enough for any real page's frontmatter; a page whose frontmatter does not close inside it is not read as a reference.
const HEAD_BYTES = 8192;
const STALE_DAYS = 90;

// The field names the estate design fixes. Read exactly as written.
const LIST_FIELDS = ['services', 'ports', 'data_paths', 'log_paths', 'alerts', 'secret_refs'];
const TEXT_FIELDS = ['type', 'app', 'title', 'box', 'ip', 'dns', 'tier', 'health_check', 'access_user', 'upstream', 'verified'];

const stripBom = (raw) => (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);

// { meta, body } for a page whose frontmatter says `type: reference`, else null.
function parseReferencePage(raw) {
  const { meta, body } = frontmatter(stripBom(String(raw)));
  return typeof meta.type === 'string' && meta.type.trim().toLowerCase() === 'reference' ? { meta, body } : null;
}

// Every field the design names: text as a string ('' when blank or missing), lists as arrays of strings.
function referenceFields(meta) {
  const out = {};
  for (const k of TEXT_FIELDS) out[k] = typeof meta[k] === 'string' ? meta[k].trim() : '';
  for (const k of LIST_FIELDS) {
    const v = meta[k];
    out[k] = Array.isArray(v) ? v.map(String) : (typeof v === 'string' && v.trim() ? [v.trim()] : []);
  }
  return out;
}

// Whole days from the `verified` date to `today` (both YYYY-MM-DD, counted in UTC so a clock change is not a day).
// A missing, blank or impossible date is stale with no age; a date in the future counts as 0 days old.
function verifiedStatus(verified, today) {
  const day = (s) => {
    const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim()) : null;
    if (!m) return null;
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(ms);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? ms : null;
  };
  const v = day(verified);
  const t = day(today);
  if (v === null || t === null) return { stale: true, ageDays: null };
  const ageDays = Math.max(0, Math.round((t - v) / 864e5));
  return { stale: ageDays > STALE_DAYS, ageDays };
}

// Is this file a reference page? Asked of every candidate .md on every KB scan, so the answer is remembered by path with
// the file's mtime and size: a file that has not changed costs one lstat, not a read. A symlink is never one.
function createReferenceProbe({ fsp: fs = fsp } = {}) {
  const cache = new Map();   // full path -> { mtimeMs, size, yes }
  async function isReference(full) {
    let st;
    try { st = await fs.lstat(full); } catch { cache.delete(full); return false; }
    if (!st.isFile()) return false;
    const hit = cache.get(full);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.yes;
    let yes = false;
    let fh;
    try {
      fh = await fs.open(full, 'r');
      const buf = Buffer.alloc(Math.min(HEAD_BYTES, st.size));
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      yes = parseReferencePage(buf.subarray(0, bytesRead).toString('utf8')) !== null;
    } catch { yes = false; } finally { if (fh) await fh.close().catch(() => {}); }
    cache.set(full, { mtimeMs: st.mtimeMs, size: st.size, yes });
    return yes;
  }
  return { isReference };
}

module.exports = { HEAD_BYTES, STALE_DAYS, parseReferencePage, referenceFields, verifiedStatus, createReferenceProbe };
