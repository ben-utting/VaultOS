'use strict';
// Files dropped or pasted onto a terminal (lib/term-upload.js): where they go, what they may be called,
// and the free name picked when one is taken.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dropFolder, uploadSegs, freeName, INBOX } = require('../lib/term-upload');

test('a terminal on a card saves files to its data/ and screenshots to its screenshots/', () => {
  const task = 'Work/1. job/01-thing/task.md';
  assert.equal(dropFolder({ task, kind: 'file' }), 'Work/1. job/01-thing/data');
  assert.equal(dropFolder({ task, kind: 'screenshot' }), 'Work/1. job/01-thing/screenshots');
});

test('a terminal on no card saves both kinds to the vault inbox', () => {
  assert.equal(INBOX, '_inbox');
  assert.equal(dropFolder({ task: '', kind: 'file' }), '_inbox');
  assert.equal(dropFolder({ task: '', kind: 'screenshot' }), '_inbox');
  assert.equal(dropFolder({ kind: 'file' }), '_inbox');
});

test('an unknown kind is a file', () => {
  assert.equal(dropFolder({ task: 'Work/a/task.md', kind: 'weird' }), 'Work/a/data');
});

test('uploadSegs keeps ordinary names and the sub-folders of a dropped folder', () => {
  assert.deepEqual(uploadSegs('Q3 report (final).pdf'), ['Q3 report (final).pdf']);
  assert.deepEqual(uploadSegs('Photos/2026/a.jpg'), ['Photos', '2026', 'a.jpg']);
  assert.deepEqual(uploadSegs('Photos\\b.jpg'), ['Photos', 'b.jpg']);
});

test('uploadSegs refuses names that could leave the folder or hide in it', () => {
  for (const bad of ['', '/', '../x.txt', 'a/../b', '.env', 'sub/.git/x', 'node_modules/x', 'a\u0007b', 'x'.repeat(256)]) {
    assert.throws(() => uploadSegs(bad), /File name not allowed|Missing file name/, JSON.stringify(bad));
  }
});

test('uploadSegs with folders: false refuses a sub-folder', () => {
  assert.deepEqual(uploadSegs('a.txt', { folders: false }), ['a.txt']);
  assert.throws(() => uploadSegs('sub/a.txt', { folders: false }), /File name not allowed/);
});

test('freeName keeps a free name and numbers a taken one', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-freename-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(await freeName(dir, 'report.pdf'), 'report.pdf');
  fs.writeFileSync(path.join(dir, 'report.pdf'), 'a');
  assert.equal(await freeName(dir, 'report.pdf'), 'report (2).pdf');
  fs.writeFileSync(path.join(dir, 'report (2).pdf'), 'b');
  assert.equal(await freeName(dir, 'report.pdf'), 'report (3).pdf');
  fs.writeFileSync(path.join(dir, 'Makefile'), 'c');
  assert.equal(await freeName(dir, 'Makefile'), 'Makefile (2)');
  fs.mkdirSync(path.join(dir, 'notes.txt'));   // a folder takes the name too
  assert.equal(await freeName(dir, 'notes.txt'), 'notes (2).txt');
});
