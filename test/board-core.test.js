'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { relDate, cardLine } = require('../public/board-core.js');

test('relDate says how long ago in the fewest words', () => {
  const today = '2026-12-22';
  for (const [day, want] of [
    ['2026-12-22', 'today'], ['2026-12-21', 'yesterday'], ['2026-12-20', '2d ago'], ['2026-12-16', '6d ago'],
    ['2026-12-15', '1w ago'], ['2026-12-08', '2w ago'], ['2026-11-24', '4w ago'], ['2026-10-28', '7w ago'],
    ['2026-10-23', '2mo ago'], ['2026-06-22', '6mo ago'], ['2025-12-30', '11mo ago'], ['2025-12-22', '1y ago'], ['2024-06-01', '2y ago'],
  ]) assert.equal(relDate(day, today), want, day);
});

test('relDate across a clock change, a future date and nonsense', () => {
  assert.equal(relDate('2026-03-28', '2026-03-30'), '2d ago');   // the UK clocks went forward on the 29th
  assert.equal(relDate('2026-12-24', '2026-12-22'), 'today');     // a file dated ahead (another time zone, a typo)
  assert.equal(relDate('2026-12-20T09:00', '2026-12-22'), '2d ago');
  for (const bad of ['', null, undefined, 'soon', '2026-13-45']) assert.equal(relDate(bad, '2026-12-22'), '');
});

test('a card has one bottom line, and only what it knows', () => {
  const t = (o) => ({ area: 'apps', updated: '2026-12-08', checklist: { done: 3, total: 8 }, ...o });
  assert.deepEqual(cardLine(t(), '2026-12-22').map((x) => x.text), ['apps', '3/8', '2w ago']);
  assert.deepEqual(cardLine(t({ checklist: { done: 0, total: 0 } }), '2026-12-22').map((x) => x.text), ['apps', '2w ago']);
  assert.deepEqual(cardLine(t({ area: '', updated: '' }), '2026-12-22').map((x) => x.text), ['3/8']);
  const [, steps, when] = cardLine(t(), '2026-12-22');
  assert.equal(steps.title, '3 of 8 steps done');
  assert.equal(when.title, 'Updated 2026-12-08');
});

test('a card has no priority label and no progress bar', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const card = app.slice(app.indexOf('\nfunction card(t) {'), app.indexOf('const statusLabel ='));
  assert.match(card, /BoardCore\.cardLine\(t\)/);
  assert.doesNotMatch(card, /priority|class="bar"/);
});
