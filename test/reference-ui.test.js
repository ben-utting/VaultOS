'use strict';
// What the KB view says about a reference page (spec 2026-12-14): the chips, and the nouns and counts that stop
// saying "articles" when the workspace holds pages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const RC = require('../public/reference-core');

const page = (over = {}) => ({ kind: 'reference', ref: { app: 'kitchenos', box: 'CT 901', tier: 'own-app', verified: '2026-12-04' }, stale: false, ageDays: 10, ...over });

test('chips: app, box, tier and verified, in that order', () => {
  assert.deepEqual(RC.chips(page()), [
    { kind: 'app', label: 'kitchenos', warn: false },
    { kind: 'box', label: 'CT 901', warn: false },
    { kind: 'tier', label: 'own-app', warn: false },
    { kind: 'verified', label: 'verified 2026-12-04', warn: false },
  ]);
});

test('chips: a stale page says so on the verified chip and warns', () => {
  const c = RC.chips(page({ stale: true, ageDays: 120, ref: { app: 'proxy', box: 'CT 100', tier: 'infra', verified: '2026-08-16' } }));
  assert.deepEqual(c[3], { kind: 'verified', label: 'verified 2026-08-16 · stale', warn: true });
});

test('chips: a page that was never verified says so and warns', () => {
  const c = RC.chips(page({ stale: true, ageDays: null, ref: { app: 'wiki', box: '', tier: 'third-party', verified: '' } }));
  assert.deepEqual(c.map((x) => x.kind), ['app', 'tier', 'verified']);   // a blank box is left out
  assert.deepEqual(c[2], { kind: 'verified', label: 'not verified', warn: true });
});

test('chips: an article has none', () => {
  assert.deepEqual(RC.chips({ kind: 'article' }), []);
  assert.deepEqual(RC.chips(undefined), []);
});

test('noun: page when every entry is a reference, article when none is, entry for a mix, article when empty', () => {
  const r = { kind: 'reference' };
  const a = { kind: 'article' };
  assert.equal(RC.noun([r, r]), 'page');
  assert.equal(RC.noun([a, a]), 'article');
  assert.equal(RC.noun([a, r]), 'entry');
  assert.equal(RC.noun([]), 'article');
});

test('count: the number with its noun, plural unless one', () => {
  const r = { kind: 'reference' };
  const a = { kind: 'article' };
  assert.equal(RC.count([r, r, r, r]), '4 pages');
  assert.equal(RC.count([r]), '1 page');
  assert.equal(RC.count([a]), '1 article');
  assert.equal(RC.count([a, a]), '2 articles');
  assert.equal(RC.count([a, r, r]), '3 entries');
  assert.equal(RC.count([]), '0 articles');
});

test('isReference and hasReference', () => {
  assert.equal(RC.isReference({ kind: 'reference' }), true);
  assert.equal(RC.isReference({ kind: 'article' }), false);
  assert.equal(RC.isReference(null), false);
  assert.equal(RC.hasReference([{ kind: 'article' }, { kind: 'reference' }]), true);
  assert.equal(RC.hasReference([{ kind: 'article' }]), false);
});
