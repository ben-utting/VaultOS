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

const ALL = ['today', 'board', 'calendar', 'files', 'kb', 'notes', 'learn', 'automations'];
const ESTATE = { key: 'estate', modes: ['kb', 'files'] };

test('restricted and allowed: no list means every mode', () => {
  assert.equal(MC.restricted(undefined), false);
  assert.equal(MC.restricted({ key: 'work' }), false);
  assert.equal(MC.restricted(ESTATE), true);
  for (const id of ALL) assert.equal(MC.allowed(undefined, id), true, id);
  for (const id of ALL) assert.equal(MC.allowed({ key: 'work' }, id), true, id);
  assert.deepEqual(ALL.filter((id) => MC.allowed(ESTATE, id)), ['files', 'kb']);
});

test('landing: the first mode in the list that is available, else the old home mode', () => {
  assert.equal(MC.landing(ESTATE, ALL), 'kb');                                          // array order, not sidebar order
  assert.equal(MC.landing({ modes: ['files', 'kb'] }, ALL), 'files');
  assert.equal(MC.landing({ modes: ['calendar', 'kb'] }, ['board', 'kb', 'files']), 'kb');   // calendar is off
  assert.equal(MC.landing({ modes: ['today', 'kb'] }, ['board', 'kb', 'files']), 'kb');
  assert.equal(MC.landing({ modes: ['board', 'kb'] }, ['board', 'kb', 'files']), 'board');
  assert.equal(MC.landing(undefined, ALL), 'today');
  assert.equal(MC.landing({ key: 'work' }, ['board', 'kb', 'files']), 'board');
  assert.equal(MC.landing(undefined, ['board', 'kb', 'files', 'calendar']), 'board');
});

test('landing never returns a mode that is off, even for a list that names only one', () => {
  assert.equal(MC.landing({ modes: ['learn', 'files'] }, ['board', 'kb', 'files']), 'files');
  assert.equal(MC.landing({ modes: ['notes', 'kb'] }, ['board', 'kb', 'files']), 'kb');
});
