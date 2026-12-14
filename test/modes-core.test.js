'use strict';
// Which modes a workspace offers (spec 2026-12-14): the ids, what a settings entry may list, and later the
// decisions the page makes from it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const MC = require('../public/modes-core');

test('MODE_IDS: the eight modes, in sidebar order', () => {
  assert.deepEqual(MC.MODE_IDS, ['today', 'board', 'calendar', 'files', 'kb', 'notes', 'learn', 'automations']);
});

test('validModes accepts a list that names a known mode and includes board, kb or files', () => {
  assert.equal(MC.validModes(['kb', 'files']), null);
  assert.equal(MC.validModes(['files']), null);
  assert.equal(MC.validModes(['board', 'calendar', 'today']), null);
});

test('validModes refuses anything else with a plain message', () => {
  for (const bad of [[], 'kb', null, 7, {}, ['kb', 'kb'], ['kb', 'knowledge'], ['today', 'calendar'], [1], ['KB']]) {
    const msg = MC.validModes(bad);
    assert.equal(typeof msg, 'string', JSON.stringify(bad));
    assert.ok(msg.length > 10, JSON.stringify(bad));
  }
  assert.match(MC.validModes(['kb', 'knowledge']), /knowledge/);
  assert.match(MC.validModes([]), /at least one/i);
});
