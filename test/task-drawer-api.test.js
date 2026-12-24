'use strict';
// What the drawer and Files get over HTTP: a card's batch comes from a recent scan with that batch's own cards read
// again, an article opens from a recent scan and is itself read again, and empty crash files are left out of Files.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, login, seedVault } = require('./helpers/server');
const { writePassword } = require('../lib/password');
const S = require('../lib/settings');

async function boot(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-drawer-'));
  const d = { vault: path.join(root, 'vault'), data: path.join(root, 'data'), home: path.join(root, 'home') };
  for (const x of Object.values(d)) fs.mkdirSync(x);
  seedVault(d.vault, { '.vaultos/settings.json': JSON.stringify({ ...S.addBoard(S.defaults(), 'Work').settings, setupDone: true }), ...files });
  writePassword(d.data, 'correct horse');
  const srv = await startServer(d);
  t.after(async () => { await srv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const cookie = await login(srv.base, 'correct horse');
  const get = async (url) => { const r = await fetch(srv.base + url, { headers: { cookie } }); assert.equal(r.status, 200, url); return r.json(); };
  return { ...d, get };
}
const md = (fm, body = '- [ ] one\n- [x] two\n') => `---\n${Object.entries(fm).map(([k, v]) => `${k}: "${v}"`).join('\n')}\n---\n\n## Goal\nGo.\n\n## Plan\n${body}`;

test('opening a card lists its batch as it is on disk now', async (t) => {
  const d = await boot(t, {
    'Work/1. a/01-parent/task.md': md({ id: 'big', title: 'Parent', status: 'in-progress' }),
    'Work/1. a/02-kid/task.md': md({ id: 'k1', title: 'Kid', status: 'backlog', batch: 'big' }),
    'Work/1. a/data/03-hidden/task.md': md({ id: 'no', title: 'In a skipped folder', status: 'backlog', batch: 'big' }),
  });
  const { get } = d;

  const board = await get('/api/tasks?ws=work');
  assert.deepEqual(board.tasks.map((x) => x.title), ['Parent', 'Kid']);

  const parent = '/api/task?ws=work&path=' + encodeURIComponent('Work/1. a/01-parent/task.md');
  assert.deepEqual((await get(parent)).subtasks.map((x) => [x.title, x.status]), [['Kid', 'backlog']]);

  // Changed on disk since the scan: the row says so without a new scan.
  fs.writeFileSync(path.join(d.vault, 'Work/1. a/02-kid/task.md'), md({ id: 'k1', title: 'Kid', status: 'done', batch: 'big' }, '- [x] one\n- [x] two\n'));
  const again = await get(parent);
  assert.deepEqual(again.subtasks.map((x) => [x.status, x.checklist.done]), [['done', 2]]);

  // A card that left the batch, or was deleted, drops out; the kid still finds its parent.
  assert.equal((await get('/api/task?ws=work&path=' + encodeURIComponent('Work/1. a/02-kid/task.md'))).parent.title, 'Parent');
  fs.rmSync(path.join(d.vault, 'Work/1. a/02-kid'), { recursive: true });
  assert.deepEqual((await get(parent)).subtasks, []);

  // A brand new subtask: a fresh read finds it at once.
  seedVault(d.vault, { 'Work/1. a/04-new/task.md': md({ id: 'k2', title: 'New', status: 'backlog', batch: 'big' }) });
  assert.deepEqual((await get(parent + '&fresh=1')).subtasks.map((x) => x.title), ['New']);
});

test('an article opens as it is on disk now, and one written since the last scan is found', async (t) => {
  const art = (title, body) => `---\ntype: article\ntitle: "${title}"\nupdated: 2026-12-01\n---\n\n> TL;DR short.\n\n${body}\n`;
  const d = await boot(t, { 'Work/1. a/01-x/article.md': art('First', 'Old words.'), 'Work/1. a/02-y/article.md': art('Second', 'See [[First]].') });
  assert.deepEqual((await d.get('/api/kb?ws=work')).articles.map((a) => a.title), ['First', 'Second']);
  const one = '/api/kb/article?ws=work&path=' + encodeURIComponent('Work/1. a/01-x/article.md');
  fs.writeFileSync(path.join(d.vault, 'Work/1. a/01-x/article.md'), art('First', 'New words.'));
  const got = await d.get(one);
  assert.match(got.html, /New words/);
  assert.deepEqual(got.related.map((r) => r.title), ['Second']);
  seedVault(d.vault, { 'Work/1. a/03-z/article.md': art('Third', 'Fresh.') });
  assert.equal((await d.get('/api/kb/article?ws=work&path=' + encodeURIComponent('Work/1. a/03-z/article.md'))).title, 'Third');
});

test('Files leaves out empty crash files, and shows one with something in it', async (t) => {
  const d = await boot(t, { 'core.4711': '', 'core.12': 'a real dump', 'core.md': 'a note', 'core.x': '' });
  const names = (await d.get('/api/fs/tree?path=')).items.filter((i) => !i.dir).map((i) => i.name);
  assert.ok(names.includes('core.12') && names.includes('core.md') && names.includes('core.x'), names.join());
  assert.ok(!names.includes('core.4711'));
});
