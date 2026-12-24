'use strict';
// Which cards travel on the board, and from where (public/board-motion.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plan } = require('../public/board-motion.js');
const at = (rows) => new Map(rows.map(([path, status, x, y]) => [path, { status, x, y }]));

test('a card that changes column travels from its old place; its old and new neighbours close up', () => {
  const was = at([['a', 'backlog', 0, 0], ['b', 'backlog', 0, 100], ['c', 'review', 300, 0], ['d', 'blocked', 600, 0]]);
  const now = at([['b', 'backlog', 0, 0], ['a', 'review', 300, 0], ['c', 'review', 300, 100], ['d', 'blocked', 600, 0]]);
  assert.deepEqual(plan(was, now), [
    { path: 'a', dx: -300, dy: 0, moved: true },
    { path: 'b', dx: 0, dy: 100, moved: false },
    { path: 'c', dx: 0, dy: -100, moved: false },
  ]);
});

test('a card let go by hand settles from there, not from its old column', () => {
  const was = at([['a', 'backlog', 0, 0]]);
  const now = at([['a', 'review', 300, 0]]);
  assert.deepEqual(plan(was, now, { path: 'a', x: 320, y: 50 }), [{ path: 'a', dx: 20, dy: 50, moved: true }]);
  assert.deepEqual(plan(was, now, { path: 'other', x: 1, y: 1 })[0].dx, -300);
});

test('nothing moves without a change of column, or when many change at once', () => {
  const was = at([['a', 'backlog', 0, 0], ['b', 'backlog', 0, 100]]);
  assert.deepEqual(plan(was, at([['b', 'backlog', 0, 0]])), []);                                  // a search
  assert.deepEqual(plan(was, at([['b', 'backlog', 0, 0], ['a', 'backlog', 0, 100]])), []);        // a new order
  assert.deepEqual(plan(new Map(), was), []);                                                     // the first paint
  const many = [1, 2, 3, 4, 5].map((n) => [`t${n}`, 'backlog', 0, n * 100]);
  assert.deepEqual(plan(at(many), at(many.map(([p, , x, y]) => [p, 'review', x + 300, y]))), []);  // a night's work
});
