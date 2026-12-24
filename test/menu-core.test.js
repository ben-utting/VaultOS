'use strict';
// The right-click menus (2026-12-24): what each one offers, and that the page is wired to them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MC = require('../public/menu-core');

const show = (items) => items.map((x) => (x.sep ? '-' : x.head ? `# ${x.head}` : x.label));
const LIST = [{ key: 'home', label: 'Home', dir: 'Home' }, { key: 'work', label: 'Work', dir: 'Work' }];
const COLS = [{ key: 'backlog', label: 'Backlog' }, { key: 'review', label: 'Review' }];

test('tidy: a line never leads, trails or doubles when items are left out', () => {
  assert.deepEqual(show(MC.tidy([MC.SEP, null, { label: 'a' }, MC.SEP, false, MC.SEP, { label: 'b' }, MC.SEP])), ['a', '-', 'b']);
  assert.deepEqual(MC.tidy([MC.SEP, undefined]), []);
});
test('board: the workspaces with the one showing marked, then Done and the way to manage them', () => {
  const m = MC.board({ list: LIST, current: 'work', onBoard: true, hasDone: true, canManage: true });
  assert.deepEqual(show(m), ['# Switch board', 'Home', 'Work', '-', 'Hide Done', 'Manage workspaces…']);
  assert.deepEqual(m.filter((x) => 'checked' in x).map((x) => [x.id, x.checked]), [['ws:home', false], ['ws:work', true]]);
  assert.ok(show(MC.board({ list: LIST, onBoard: true, hasDone: true, hideDone: true })).includes('Show Done'));
});
test('board: Done is offered only on the Board, and only when there is some; one workspace is no choice', () => {
  assert.deepEqual(show(MC.board({ list: LIST, current: 'home', hasDone: true })), ['# Switch board', 'Home', 'Work']);
  assert.deepEqual(show(MC.board({ list: LIST, current: 'home', onBoard: true })), ['# Switch board', 'Home', 'Work']);
  assert.deepEqual(show(MC.board({ list: LIST.slice(0, 1), current: 'home', canManage: true })), ['Manage workspaces…']);
  assert.deepEqual(MC.board({ list: LIST.slice(0, 1) }), []);   // nothing to offer: the browser's own menu stays
});
test('card: everything it can do, with the columns one step in', () => {
  const m = MC.card({ agent: 'start', agentName: 'Claude', article: true, status: 'review', statuses: COLS });
  assert.deepEqual(show(m), ['Open', 'Start Claude', 'Move to', '-', 'Read the article', 'Show in Files', 'Copy vault path']);
  assert.deepEqual(m[2].items, [
    { id: 'st:backlog', label: 'Backlog', dot: 'backlog', checked: false }, { id: 'st:review', label: 'Review', dot: 'review', checked: true }]);
});
test('card: an agent already on it is gone to, never started twice; what does not apply is left out', () => {
  assert.equal(show(MC.card({ agent: 'go', agentName: 'Claude' }))[1], 'Go to agent');
  assert.deepEqual(show(MC.card({ files: false })), ['Open', '-', 'Copy vault path']);
});
test('article: Mark as read only while it is unread', () => {
  assert.deepEqual(show(MC.article({ unread: true })), ['Open', 'Mark as read', '-', 'Show in Files', 'Copy vault path']);
  assert.deepEqual(show(MC.article({ files: false })), ['Open', '-', 'Copy vault path']);
});
test('recent: the thing\'s own menu, and Remove from Recent', () => {
  assert.deepEqual(show(MC.recent(MC.file())).slice(-2), ['-', 'Remove from Recent']);
  assert.deepEqual(show(MC.recent([{ id: 'open', label: 'Open' }])), ['Open', '-', 'Remove from Recent']);
});
test('agent and terminals', () => {
  assert.deepEqual(show(MC.agent({ card: true, folder: true })), ['Go to it', 'Open its card', 'Open its folder']);
  assert.deepEqual(show(MC.agent()), ['Go to it']);
  assert.deepEqual(show(MC.terminals({ agentName: 'Claude', settings: true })), ['New Claude', 'New terminal', '-', 'Terminal settings…']);
  assert.deepEqual(show(MC.terminals()), ['New terminal']);
});
test('workspaceOf: by folder, the longest that holds the path', () => {
  const l = [{ key: 'a', dir: 'Work' }, { key: 'b', dir: 'Work/Client' }, { key: 'c', dir: 'Workshop' }];
  assert.equal(MC.workspaceOf(l, 'Work/Client/1. x/task.md').key, 'b');
  assert.equal(MC.workspaceOf(l, 'Workshop/task.md').key, 'c');
  assert.equal(MC.workspaceOf(l, 'Other/task.md'), null);
});
test('every icon an item names is one menus.js has', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/menus.js'), 'utf8');
  const has = new Set([...src.slice(src.indexOf('const ICON = {'), src.indexOf('\n  };', src.indexOf('const ICON = {'))).matchAll(/(\w+): /g)].map((m) => m[1]));
  const all = [MC.board({ list: LIST, onBoard: true, hasDone: true, canManage: true }), MC.board({ list: LIST, onBoard: true, hasDone: true, hideDone: true }),
    MC.card({ agent: 'go', article: true, statuses: COLS }), MC.article({ unread: true }), MC.recent(MC.file()), MC.agent({ card: true, folder: true }), MC.terminals({ agentName: 'x', settings: true })].flat();
  for (const x of all) if (x.icon) assert.ok(has.has(x.icon), x.icon);
});
