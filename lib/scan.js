'use strict';
// Reading a whole folder tree. The vault can sit on a network share where each folder costs several milliseconds
// (392 folders one after another took 2 s), so the walk reads several at once.
const fsp = require('node:fs/promises');

const WIDTH = 16;

// visit(dir, entries) returns the subfolders to go into, as full paths; it may be async, and its folder counts as in
// flight until it settles. A folder that can't be read is skipped. The order of visits is not defined.
function walkTree(root, visit, { width = WIDTH, readdir = (d) => fsp.readdir(d, { withFileTypes: true }) } = {}) {
  return new Promise((resolve, reject) => {
    const queue = [root];
    let active = 0;
    let failed = false;
    const one = async (dir) => {
      let entries;
      try { entries = await readdir(dir); } catch { return []; }
      return (await visit(dir, entries)) || [];
    };
    const next = () => {
      if (failed) return;
      if (!queue.length && !active) { resolve(); return; }
      while (active < width && queue.length) {
        active++;
        one(queue.shift()).then((subs) => { active--; queue.push(...subs); next(); }, (err) => { failed = true; reject(err); });
      }
    };
    next();
  });
}

// The last scan of each folder, handed back while it is younger than maxAge (counted from when it began, so it can't
// claim to be newer than it is). note() keeps a scan someone else just made.
function createRecent(scan, { maxAge = 15000, now = Date.now } = {}) {
  const last = new Map();   // dir -> { at, value }
  function note(dir, value, at = now()) { last.set(dir, { at, value }); }
  async function get(dir, { fresh = false } = {}) {
    const hit = last.get(dir);
    if (!fresh && hit && now() - hit.at <= maxAge) return hit.value;
    const at = now();
    const value = await scan(dir);
    note(dir, value, at);
    return value;
  }
  return { get, note };
}

module.exports = { walkTree, createRecent };
