'use strict';
// Files dropped or pasted onto a terminal: POST /api/term/upload and GET /api/term/drop-target.
// The server picks the folder from the terminal it holds: the card's data/ or screenshots/, else _inbox/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, login, seedVault } = require('./helpers/server');
const { openTerm } = require('./helpers/term');
const { writePassword } = require('../lib/password');

const PASSWORD = 'correct horse battery';
const JOB = 'Work/1. job/01-thing';

async function ready(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-term-upload-'));
  const d = { vault: path.join(root, 'vault'), data: path.join(root, 'data'), home: path.join(root, 'home') };
  fs.mkdirSync(d.vault);
  fs.mkdirSync(d.home);
  seedVault(d.vault, {
    '.vaultos/settings.json': JSON.stringify({
      version: 1, setupDone: true,
      boards: [{ key: 'work', dir: 'Work', label: 'Work', hidden: false }],
      features: { today: false }, today: { dir: 'Work/Today', timezone: 'Europe/London' },
    }),
    'Work/_tasks/Board.md': '---\n\nkanban-plugin: board\n\n---\n',
    [`${JOB}/task.md`]: '---\ntitle: Thing\nstatus: todo\n---\n',
  });
  writePassword(d.data, PASSWORD);
  const srv = await startServer({ vault: d.vault, data: d.data, home: d.home, env: { TERMINAL: '1' } });
  const open = [];
  t.after(async () => { for (const x of open) x.close(); await srv.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const base = srv.base;
  const cookie = await login(base, PASSWORD);
  const term = async (o) => { const x = await openTerm({ base, cookie }, o); open.push(x); return x; };
  const upload = async (id, name, body, { kind = 'file', auth = cookie } = {}) => {
    const q = new URLSearchParams({ id, name, kind });
    const res = await fetch(`${base}/api/term/upload?${q}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', origin: base, ...(auth ? { cookie: auth } : {}) }, body,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const target = async (id) => {
    const res = await fetch(`${base}/api/term/drop-target?id=${encodeURIComponent(id)}`, { headers: { cookie } });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const file = (rel) => path.join(d.vault, ...rel.split('/'));
  const read = (rel) => fs.readFileSync(file(rel), 'utf8');
  const has = (rel) => fs.existsSync(file(rel));
  return { base, term, upload, target, read, has, file, vault: d.vault };
}

test('a terminal on a card saves a dropped file to the card\'s data/ folder', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term({ query: { cwd: JOB } });
  const r = await s.upload(tm.id, 'notes.txt', 'hello');
  assert.equal(r.status, 200);
  assert.equal(r.body.path, `${JOB}/data/notes.txt`);
  assert.equal(r.body.abs, s.file(`${JOB}/data/notes.txt`));
  assert.equal(r.body.renamed, false);
  assert.equal(s.read(`${JOB}/data/notes.txt`), 'hello');
});

test('a pasted screenshot goes to the card\'s screenshots/ folder', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term({ query: { cwd: JOB } });
  const r = await s.upload(tm.id, 'screenshot-2026-12-17-143205.png', 'PNGDATA', { kind: 'screenshot' });
  assert.equal(r.status, 200);
  assert.equal(r.body.path, `${JOB}/screenshots/screenshot-2026-12-17-143205.png`);
  assert.equal(s.read(`${JOB}/screenshots/screenshot-2026-12-17-143205.png`), 'PNGDATA');
});

test('a terminal on no card saves to _inbox/ at the vault root', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term();
  const r = await s.upload(tm.id, 'loose.txt', 'x');
  assert.equal(r.status, 200);
  assert.equal(r.body.path, '_inbox/loose.txt');
  const shot = await s.upload(tm.id, 'shot.png', 'y', { kind: 'screenshot' });
  assert.equal(shot.body.path, '_inbox/shot.png');
});

test('a taken name gets a number and the first file is kept', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term({ query: { cwd: JOB } });
  assert.equal((await s.upload(tm.id, 'notes.txt', 'first')).status, 200);
  const again = await s.upload(tm.id, 'notes.txt', 'second');
  assert.equal(again.status, 200);
  assert.equal(again.body.path, `${JOB}/data/notes (2).txt`);
  assert.equal(again.body.renamed, true);
  assert.equal(s.read(`${JOB}/data/notes.txt`), 'first');
  assert.equal(s.read(`${JOB}/data/notes (2).txt`), 'second');
});

test('a card moved by /done is followed', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term({ query: { cwd: JOB } });
  fs.mkdirSync(s.file('Work/1. job/_done'));
  fs.renameSync(s.file(JOB), s.file('Work/1. job/_done/01-thing'));
  const r = await s.upload(tm.id, 'after.txt', 'z');
  assert.equal(r.status, 200);
  assert.equal(r.body.path, 'Work/1. job/_done/01-thing/data/after.txt');
});

test('drop-target names the folder for each kind', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const onCard = await s.term({ query: { cwd: JOB } });
  assert.deepEqual((await s.target(onCard.id)).body, { file: `${JOB}/data`, screenshot: `${JOB}/screenshots` });
  const loose = await s.term();
  assert.deepEqual((await s.target(loose.id)).body, { file: '_inbox', screenshot: '_inbox' });
  assert.equal(s.has('_inbox'), false, 'asking where does not create the folder');
});

test('bad names, sub-folders, unknown terminals and signed-out callers are refused', { timeout: 30000 }, async (t) => {
  const s = await ready(t);
  const tm = await s.term({ query: { cwd: JOB } });
  for (const bad of ['../x.txt', '.env', 'sub/a.txt', '']) {
    const r = await s.upload(tm.id, bad, 'x');
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal(s.has(`${JOB}/data`), false, 'nothing was written');
  assert.equal((await s.upload('nosuchterminal1', 'a.txt', 'x')).status, 404);
  assert.equal((await s.target('nosuchterminal1')).status, 404);
  assert.equal((await s.upload(tm.id, 'a.txt', 'x', { auth: null })).status, 401);
  assert.equal(s.has(`${JOB}/data/a.txt`), false);
});
