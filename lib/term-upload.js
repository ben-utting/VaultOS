'use strict';
// Receiving an uploaded file: the Files mode upload (/api/fs/upload) and files dropped or pasted onto a terminal
// (/api/term/upload) both stream the request body through receiveFile(). For a terminal, dropFolder() says
// where it goes: the card's data/ (a file) or screenshots/ (a pasted image), or the vault inbox when the
// terminal is on no card. No server state here; server.js passes in its paths and checks.
const fs = require('fs');
const path = require('path');

const INBOX = '_inbox';
const NAME_MAX = 255;
const SKIP = new Set(['node_modules']);

// The vault-relative folder a terminal's upload lands in. task: the terminal's vault-relative task.md, or ''.
function dropFolder({ task = '', kind = 'file' } = {}) {
  if (!task) return INBOX;
  return path.posix.join(path.posix.dirname(task), kind === 'screenshot' ? 'screenshots' : 'data');
}

// A file name as sent, split into the segments it would create. A dropped folder sends "Photos/2026/a.jpg";
// with folders: false only a plain name is allowed. No `..`, no dot-names (.git, .obsidian, .claude),
// no node_modules, no control characters.
function uploadSegs(name, { folders = true } = {}) {
  const segs = String(name || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!segs.length) throw new Error('Missing file name');
  if ((!folders && segs.length > 1) || segs.some((s) => s === '..' || s.startsWith('.') || SKIP.has(s) || /[\x00-\x1f]/.test(s) || s.length > NAME_MAX)) {
    throw new Error('File name not allowed');
  }
  return segs;
}

const taken = (full) => fs.promises.lstat(full).then(() => true, () => false);

// `name` if nothing in dir has it, else "name (2).ext", "name (3).ext"… A folder takes a name as much as a file.
async function freeName(dir, name) {
  if (!(await taken(path.join(dir, name)))) return name;
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let n = 2; n < 1000; n++) {
    const next = `${stem} (${n})${ext}`;
    if (!(await taken(path.join(dir, next)))) return next;
  }
  throw new Error('Too many files with that name');
}

function fail(message, status, extra = {}) {
  return Object.assign(new Error(message), { status }, extra);
}

// Streams req's body into dir/segs. Content-Length is required and capped at max. Parent folders are created;
// checkParent(fullParent) runs after that (the server re-checks the realpath, so a symlinked sub-folder can't
// lead out). An existing file is refused (status 409, exists: true, target) unless overwrite; with unique, a
// free name is picked instead. Bytes go to a dot-named temp file (hidden from the tree) renamed into place, so a
// half-finished upload never appears as the file. Resolves { target, replaced, renamed }.
async function receiveFile(req, { dir, segs, max, overwrite = false, unique = false, checkParent = async () => {} }) {
  let tmp = null;
  try {
    const size = Number(req.get('content-length'));
    if (!Number.isFinite(size)) throw fail('Missing Content-Length', 400);
    if (size > max) throw fail(`Too large (max ${max / 1024 / 1024} MB)`, 413);
    let target = path.resolve(dir, ...segs);
    if (!target.startsWith(dir + path.sep)) throw fail('Path outside folder', 400);
    const parent = path.dirname(target);
    await fs.promises.mkdir(parent, { recursive: true });
    await checkParent(parent);
    let renamed = false;
    if (unique) {
      const name = await freeName(parent, path.basename(target));
      renamed = name !== path.basename(target);
      target = path.join(parent, name);
    }
    const exists = await fs.promises.lstat(target).then((s) => s, () => null);
    if (exists && !exists.isFile()) throw fail('A folder with that name already exists', 400);
    if (exists && !overwrite) throw fail('File already exists', 409, { exists: true, target });
    tmp = path.join(parent, `.${path.basename(target)}.upload-${process.pid}-${Date.now()}`);
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmp, { flags: 'wx' });
      let got = 0;
      req.on('data', (c) => { got += c.length; if (got > max) req.destroy(new Error('Too large')); });
      req.on('aborted', () => reject(new Error('Upload aborted')));
      req.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => (got === size ? resolve() : reject(new Error('Upload incomplete'))));
      req.pipe(out);
    });
    // A unique upload never replaces: if the name was taken while the bytes came in, take the next one.
    if (unique && await taken(target)) {
      target = path.join(parent, await freeName(parent, path.basename(target)));
      renamed = true;
    }
    await fs.promises.rename(tmp, target);
    tmp = null;
    return { target, replaced: !!exists, renamed, size };
  } finally {
    if (tmp) fs.promises.unlink(tmp).catch(() => {});
  }
}

module.exports = { INBOX, dropFolder, uploadSegs, freeName, receiveFile };
