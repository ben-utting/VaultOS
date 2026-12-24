'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBoardCache } = require('../public/board-cache.js');

function fakeStorage(limit = Infinity) {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (v.length > limit) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k) => m.delete(k),
    dump: () => [...m.keys()].sort(),
  };
}
const board = (title = 'One') => ({ statuses: ['backlog', 'done'], projects: [{ name: 'p', count: 1 }], tasks: [{ path: 'W/a/task.md', title, status: 'backlog', checklist: { done: 0, total: 2 } }] });

test('a board comes back as it was kept, per workspace', () => {
  const c = createBoardCache(fakeStorage());
  c.write('tasks', 'work', board('Work card'));
  c.write('tasks', 'home', board('Home card'));
  assert.equal(c.read('tasks', 'work').tasks[0].title, 'Work card');
  assert.equal(c.read('tasks', 'home').tasks[0].title, 'Home card');
  assert.equal(c.read('kb', 'work'), null);
});

test('anything that is not a board reads as nothing', () => {
  const s = fakeStorage();
  const c = createBoardCache(s);
  c.write('tasks', 'work', board());
  const key = s.dump()[0];
  for (const bad of ['{', 'null', '[]', '{"v":1}', JSON.stringify({ v: 1, data: { tasks: 'x' } }), JSON.stringify({ v: 999, data: board() }),
    JSON.stringify({ v: 1, data: { statuses: [], projects: [], tasks: [{ title: 'no path or checklist' }] } })]) {
    s.setItem(key, bad);
    assert.equal(c.read('tasks', 'work'), null, bad);
  }
});

test('the Knowledge Base list has its own shape', () => {
  const c = createBoardCache(fakeStorage());
  c.write('kb', 'work', { collections: [], articles: [{ path: 'W/a/article.md', title: 'A' }] });
  assert.equal(c.read('kb', 'work').articles.length, 1);
  c.write('kb', 'work', { collections: 'x', articles: [] });
  assert.equal(c.read('kb', 'work'), null);
});

test('clear removes every kept copy and nothing else', () => {
  const s = fakeStorage();
  s.setItem('vaultboard.theme', 'light');
  const c = createBoardCache(s);
  c.write('tasks', 'work', board());
  c.write('kb', 'home', { collections: [], articles: [] });
  c.clear();
  assert.deepEqual(s.dump(), ['vaultboard.theme']);
});

test('a full or missing storage never throws, and an old copy does not outlive a failed write', () => {
  const s = fakeStorage(400);
  const c = createBoardCache(s);
  c.write('tasks', 'work', board('Old'));
  c.write('tasks', 'work', board('N'.repeat(1000)));
  assert.equal(c.read('tasks', 'work'), null);
  const none = createBoardCache(null);
  none.write('tasks', 'work', board());
  assert.equal(none.read('tasks', 'work'), null);
  none.clear();
});

test('workspaces: the ones with a kept copy, which are the ones opened here', () => {
  const s = fakeStorage();
  const c = createBoardCache(s);
  s.setItem('vaultboard.theme', 'dark');
  c.write('tasks', 'work', board());
  c.write('kb', 'work', { collections: [], articles: [] });
  c.write('kb', 'estate', { collections: [], articles: [] });
  assert.deepEqual(c.workspaces().sort(), ['estate', 'work']);
  assert.deepEqual(createBoardCache(null).workspaces(), []);
});
