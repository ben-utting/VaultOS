'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/settings-core');

test('a row escapes every word and says whether it is open', () => {
  const html = S.rowHtml({ id: 'a"b', mark: '<svg></svg>', name: '<b>x</b>', by: '<i>', status: '<u>', tone: 'ok', open: true, panel: 'p' });
  assert.doesNotMatch(html, /<b>|<i>|<u>/);
  assert.match(html, /data-id="a&quot;b" aria-expanded="true" aria-controls="p"/);
  assert.match(html, /ss-item-s ok">&lt;u&gt;/);
  assert.match(S.rowHtml({ id: 'x', name: 'X' }), /aria-expanded="false">/);
});

test('a quiet status is read out, not shown', () => {
  assert.match(S.rowHtml({ id: 'x', name: 'X', status: 'Connected', quiet: true, tone: 'ok' }), /<span class="su-sr">Connected<\/span>/);
});

test('arrow keys stop at the ends; other keys are not ours', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(S.moveRow(ids, 'a', 'ArrowDown'), 'b');
  assert.equal(S.moveRow(ids, 'c', 'ArrowDown'), 'c');
  assert.equal(S.moveRow(ids, 'a', 'ArrowUp'), 'a');
  assert.equal(S.moveRow(ids, 'b', 'Home'), 'a');
  assert.equal(S.moveRow(ids, 'b', 'End'), 'c');
  assert.equal(S.moveRow(ids, 'b', 'Enter'), null);
});

test('a redraw scrolls by however far the row moved', () => {
  let top = 300;
  const box = { scrollTop: 100 };
  const host = { querySelector: () => ({ getBoundingClientRect: () => ({ top }) }), closest: () => box };
  S.keepPlace(host, '.row', () => { top = 120; });
  assert.equal(box.scrollTop, -80);
  S.keepPlace(host, '', () => { top = 500; });
  assert.equal(box.scrollTop, -80, 'nothing to keep in place');
  S.keepPlace({ querySelector: () => null }, '.row', () => {});   // the row isn't there, and neither is a page
});

const LABEL = { backlog: 'Backlog', blocked: 'Blocked', review: 'Review', scheduled: 'Scheduled', done: 'Done' };
const view = (counts, more = {}) => S.columnsView(Object.keys(LABEL), { label: (s) => LABEL[s], count: (s) => counts[s] || 0, ...more });

test('the board summary: columns with cards are chips, empty ones are named', () => {
  const v = view({ backlog: 4, blocked: 2, done: 3 });
  assert.deepEqual(v.chips.map((c) => [c.label, c.count]), [['Backlog', 4], ['Blocked', 2], ['Done', 3]]);
  assert.deepEqual(v.notes, ['Empty columns hide until a card moves in: Review and Scheduled right now.']);
});

test('the board summary: a hidden Done is left to its switch', () => {
  const v = view({ backlog: 1, blocked: 1, review: 1, scheduled: 1, done: 3 }, { hideDone: true });
  assert.ok(!v.chips.some((c) => c.label === 'Done'));
  assert.deepEqual(v.notes, []);
});

test('the board summary: cards folded into parents are never just missing', () => {
  const folded = (s) => ({ review: 1, backlog: 1 }[s] || 0);
  let v = view({ backlog: 4, review: 1 }, { folded });
  assert.deepEqual(v.chips.map((c) => [c.label, c.count, c.folded]), [['Backlog', 4, 1]]);
  assert.equal(v.notes[0], 'Review (1) is folded into parent cards, which show the status.');
  v = view({ backlog: 1, review: 1 }, { folded, foldStatus: false });
  assert.equal(v.notes[0], 'No columns to show: this board has no cards in view.');
  assert.equal(v.notes[1], 'Backlog (1) and Review (1) are folded into parent cards.');
});

const ITEMS = [
  { label: 'Appearance', section: '', words: 'dark light sepia theme' },
  { label: 'Theme', section: 'Appearance' },
  { label: 'Agent sound', section: 'Terminals and sounds', words: 'A chime when an agent finishes' },
  { label: 'Focus timer sound', section: 'Terminals and sounds' },
  { label: 'GitHub', section: 'Connectors', words: 'Repos' },
];
const names = (q, max) => S.findSettings(ITEMS, q, max).map((x) => x.label);

test('Find: a label that starts with the text first, then one holding it, then the rest', () => {
  assert.deepEqual(names('theme'), ['Theme', 'Appearance']);
  assert.deepEqual(names('sound'), ['Agent sound', 'Focus timer sound']);
  assert.deepEqual(names('chime'), ['Agent sound']);
  assert.deepEqual(names('GITHUB'), ['GitHub']);
});

test('Find: every word must match, in any order; blank finds nothing', () => {
  assert.deepEqual(names('sound focus'), ['Focus timer sound']);
  assert.deepEqual(names('sound github'), []);
  assert.deepEqual(names('   '), []);
  assert.equal(names('a', 2).length, 2);
});

test('opening a row scrolls just far enough to show it, and never past the row', () => {
  globalThis.matchMedia = () => ({ matches: true });
  const run = (rowTop, panelBottom, open = 'true') => {
    const by = [];
    const box = { getBoundingClientRect: () => ({ top: 0, bottom: 800 }), scrollBy: (o) => by.push(o.top) };
    const row = { getBoundingClientRect: () => ({ top: rowTop }), getAttribute: () => open, nextElementSibling: { getBoundingClientRect: () => ({ bottom: panelBottom }) } };
    S.reveal({ querySelector: () => row, closest: () => box }, '.row');
    return by;
  };
  assert.deepEqual(run(700, 950), [150]);
  assert.deepEqual(run(100, 2000), [84], 'taller than the page: the row stays 16px from the top');
  assert.deepEqual(run(100, 500), [], 'already in view');
  assert.deepEqual(run(700, 950, 'false'), [], 'shut');
  delete globalThis.matchMedia;
});
