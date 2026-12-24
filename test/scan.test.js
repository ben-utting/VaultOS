'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { walkTree, createRecent } = require('../lib/scan');

function tree(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-scan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), '');
  }
  return root;
}

test('walkTree visits every folder the visitor asks for, once', async (t) => {
  const root = tree(t, ['a/task.md', 'a/b/task.md', 'a/b/c/x.txt', 'skip/task.md', 'd/task.md']);
  const seen = [];
  await walkTree(root, (dir, entries) => {
    seen.push(path.relative(root, dir));
    return entries.filter((e) => e.isDirectory() && e.name !== 'skip').map((e) => path.join(dir, e.name));
  });
  assert.deepEqual(seen.sort(), ['', 'a', 'a/b', 'a/b/c', 'd']);
});

test('walkTree reads several folders at once, never more than its width', async () => {
  let now = 0, most = 0;
  const kids = { '/r': Array.from({ length: 20 }, (_, i) => `/r/${i}`) };
  const readdir = async () => { now++; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 3)); now--; return []; };
  await walkTree('/r', (dir) => kids[dir] || [], { width: 5, readdir });
  assert.equal(most, 5);
});

test('a folder that cannot be read is skipped, and an async visitor is waited for', async () => {
  const done = [];
  const readdir = async (d) => { if (d === '/r/bad') throw new Error('EACCES'); return []; };
  await walkTree('/r', async (dir) => {
    await new Promise((r) => setTimeout(r, 2));
    done.push(dir);
    return dir === '/r' ? ['/r/bad', '/r/ok'] : [];
  }, { readdir });
  assert.deepEqual(done.sort(), ['/r', '/r/ok']);
});

test('a visitor that throws rejects the walk', async () => {
  await assert.rejects(walkTree('/r', () => { throw new Error('boom'); }, { readdir: async () => [] }), /boom/);
});

test('createRecent hands back a scan while it is young, then scans again', async () => {
  let clock = 1000, scans = 0;
  const recent = createRecent(async (dir) => { scans++; return [`${dir}#${scans}`]; }, { maxAge: 100, now: () => clock });
  assert.deepEqual(await recent.get('/a'), ['/a#1']);
  clock += 100;
  assert.deepEqual(await recent.get('/a'), ['/a#1']);
  assert.deepEqual(await recent.get('/b'), ['/b#2'], 'each folder has its own');
  clock += 1;
  assert.deepEqual(await recent.get('/a'), ['/a#3']);
  assert.deepEqual(await recent.get('/a', { fresh: true }), ['/a#4']);
});

test('createRecent counts age from when the scan began', async () => {
  let clock = 0, scans = 0;
  const recent = createRecent(async () => { clock += 80; return ++scans; }, { maxAge: 100, now: () => clock });
  assert.equal(await recent.get('/a'), 1);
  clock += 30;   // 110 after it began
  assert.equal(await recent.get('/a'), 2);
});

test('a failed scan is not kept', async () => {
  let n = 0;
  const recent = createRecent(async () => { if (!n++) throw new Error('gone'); return 'ok'; });
  await assert.rejects(recent.get('/a'), /gone/);
  assert.equal(await recent.get('/a'), 'ok');
});
