'use strict';
// Recent, in the sidebar (2026-12-23): what is remembered per workspace, and how each one reads.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const RC = require('../public/recent-core');

const task = (p, t = p, s = 'backlog') => ({ k: 'task', p, t, s });
const article = (p, t = p) => ({ k: 'article', p, t });
const file = (p) => ({ k: 'file', p });
const store = (v) => ({ getItem: () => (typeof v === 'string' ? v : JSON.stringify(v)) });

test('add: the newest first, and opening one again moves it up instead of listing it twice', () => {
  let l = RC.add([], task('a'));
  l = RC.add(l, article('b'));
  l = RC.add(l, task('a', 'A renamed', 'done'));
  assert.deepEqual(l, [task('a', 'A renamed', 'done'), article('b')]);
  assert.equal(RC.add([task('x')], file('x')).length, 2);   // a card and its file are two things
});
test('add: keeps a short tail, not a history', () => {
  let l = [];
  for (let i = 0; i < 40; i++) l = RC.add(l, file(`f${i}`));
  assert.equal(l.length, RC.KEEP);
  assert.equal(l[0].p, 'f39');
});
test('drop: takes one away by kind and path', () => {
  assert.deepEqual(RC.drop([task('a'), file('a')], 'task', 'a'), [file('a')]);
});
test('rename: a renamed or moved file or folder keeps its place', () => {
  const l = [file('docs/plan.md'), task('docs/job/task.md', 'Job'), file('docs2/x.md')];
  assert.deepEqual(RC.rename(l, 'docs', 'papers').map((x) => x.p), ['papers/plan.md', 'papers/job/task.md', 'docs2/x.md']);
  assert.deepEqual(RC.rename(l, 'docs/plan.md', 'docs/b.md').map((x) => x.p), ['docs/b.md', 'docs/job/task.md', 'docs2/x.md']);
});
test('read: one list per workspace; a blocked, odd or tampered store reads as nothing', () => {
  assert.deepEqual(RC.read(store({ home: [task('a')], work: [file('b')] })), { home: [task('a')], work: [file('b')] });
  for (const bad of ['not json', '[]', 'null', '7']) assert.deepEqual(RC.read(store(bad)), {}, bad);
  assert.deepEqual(RC.read(store({ home: [null, { k: 'task' }, { k: 'odd', p: 'x' }, { k: 'task', p: 5 }, file('ok')], work: 'no' })), { home: [file('ok')] });
  assert.deepEqual(RC.read({ getItem: () => { throw new Error('SecurityError'); } }), {});
  assert.deepEqual(RC.read(null), {});
});

test('view: a card has its status colour as it is now, an article is an article, a file is a file', () => {
  const v = RC.view([task('a', 'Old title', 'backlog'), article('b', 'How it works'), file('notes/budget.xlsx')],
    { tasks: [{ path: 'a', title: 'New boiler', status: 'in-progress' }], label: (s) => ({ 'in-progress': 'In Progress' }[s]) });
  assert.deepEqual(v.map((x) => [x.kind, x.status, x.name, x.tip]), [
    ['task', 'in-progress', 'New boiler', 'New boiler\nCard · In Progress'],
    ['article', '', 'How it works', 'How it works\nKnowledge Base'],
    ['file', '', 'budget.xlsx', 'notes/budget.xlsx\nFile'],
  ]);
});
test('view: a card that is gone from a freshly read board is left out; until then it stays', () => {
  const l = [task('gone', 'Gone'), task('here', 'Here')];
  const tasks = [{ path: 'here', title: 'Here', status: 'done' }];
  assert.deepEqual(RC.view(l, { tasks, fresh: true }).map((x) => x.name), ['Here']);
  assert.deepEqual(RC.view(l, { tasks, fresh: false }).map((x) => x.name), ['Gone', 'Here']);
  assert.deepEqual(RC.view(l, {}).map((x) => x.name), ['Gone', 'Here']);
});
test('view: a status that is not one of the board\'s words never reaches the page as a colour', () => {
  assert.equal(RC.view([task('a', 'A', 'red;}')], {})[0].status, '');
});
test('view: only what this workspace offers', () => {
  const l = [task('a'), article('b'), file('c')];
  assert.deepEqual(RC.view(l, { allowed: (mode) => mode !== 'board' }).map((x) => x.kind), ['article', 'file']);
});
test('view: "Project: thing" shows the thing, as the agents do, unless two would read the same', () => {
  const names = (...t) => RC.view(t.map((x, i) => task(String(i), x)), {}).map((x) => x.name);
  assert.deepEqual(names('Launch: pricing page', 'Fix the boiler'), ['Pricing page', 'Fix the boiler']);
  assert.deepEqual(names('Shop: deploy', 'Blog: deploy'), ['Shop: deploy', 'Blog: deploy']);
});
test('view: a file whose name says nothing is named by its folder', () => {
  const names = (...p) => RC.view(p.map(file), {}).map((x) => x.name);
  assert.deepEqual(names('Home/12-boiler/task.md', 'site/index.html', 'README.md', 'a/plan.md'), ['12-boiler/task.md', 'site/index.html', 'README.md', 'plan.md']);
});
test('view: while the pointer is on the list nothing moves under it', () => {
  const l = [task('c'), task('a'), task('b')];
  assert.deepEqual(RC.view(l, { max: 3, hold: ['task a', 'task b', 'task c'] }).map((x) => x.id), ['task a', 'task b', 'task c']);
});
test('view: no more than there is room for', () => {
  assert.equal(RC.view('abcdefg'.split('').map((x) => task(x)), { max: 5 }).length, 5);
  assert.equal(RC.view([task('a')], { max: 0 }).length, 0);
});
test('boards: the last ones opened, newest first, each once', () => {
  let l = RC.addBoard([], 'home');
  l = RC.addBoard(l, 'work');
  l = RC.addBoard(l, 'home');
  assert.deepEqual(l, ['home', 'work']);
  for (const k of 'abcdefgh') l = RC.addBoard(l, k);
  assert.equal(l.length, RC.KEEP_BOARDS);
  assert.equal(l[0], 'h');
});
test('boards: an unreadable store is null (never kept), which is not the same as an empty list', () => {
  assert.deepEqual(RC.readBoards(store(['home', 5, '', 'work'])), ['home', 'work']);
  assert.deepEqual(RC.readBoards(store([])), []);
  for (const bad of ['not json', '{}', 'null', '7']) assert.equal(RC.readBoards(store(bad)), null, bad);
  assert.equal(RC.readBoards({ getItem: () => { throw new Error('SecurityError'); } }), null);
  assert.equal(RC.readBoards(null), null);
});
test('boardRows: the two before this one, by name; never the one on screen, a hidden one or one that has gone', () => {
  const known = [{ key: 'home', label: 'Home' }, { key: 'work', label: 'Work' }, { key: 'trip', label: 'Trip' }, { key: 'club', label: 'Club' }];
  const rows = RC.boardRows(['home', 'hidden', 'work', 'trip', 'club'], { current: 'home', known });
  assert.deepEqual(rows, [
    { id: 'board work', kind: 'board', path: 'work', status: '', name: 'Work', tip: 'Work\nWorkspace' },
    { id: 'board trip', kind: 'board', path: 'trip', status: '', name: 'Trip', tip: 'Trip\nWorkspace' },
  ]);
  assert.deepEqual(RC.boardRows(null, { current: 'home', known }), []);
  assert.deepEqual(RC.boardRows(['work'], {}), []);   // the list of workspaces hasn't arrived
});
test('fit: as many rows as the gap holds, up to two boards and five things, and none rather than one', () => {
  const o = { head: 24, row: 31 };
  assert.equal(RC.fit(400, o), RC.BOARDS + RC.SHOW);
  assert.equal(RC.fit(24 + 31 * 3, o), 3);
  assert.equal(RC.fit(24 + 31 * 2 - 1, o), 0);   // a heading over a single row is more frame than list
  assert.equal(RC.fit(-50, o), 0);
});
