'use strict';
// public/termdrop.js's pure parts: the screenshot name, how saved paths are typed at the prompt,
// and what a paste or a drop hands over for saving.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const TD = require('../public/termdrop');

const at = new Date(2026, 11, 7, 9, 5, 3);   // local time: 7 Dec 2026, 09:05:03

test('a screenshot is named by the local time, with the image type\'s extension', () => {
  assert.equal(TD.screenshotName(at, 'image/png'), 'screenshot-2026-12-07-090503.png');
  assert.equal(TD.screenshotName(at, 'image/jpeg'), 'screenshot-2026-12-07-090503.jpg');
  assert.equal(TD.screenshotName(at, 'image/webp'), 'screenshot-2026-12-07-090503.webp');
  assert.equal(TD.screenshotName(at, ''), 'screenshot-2026-12-07-090503.png');
});

test('a plain path is typed bare; one with spaces or quotes is single-quoted', () => {
  assert.equal(TD.quotePath('/vault/_inbox/a.png'), '/vault/_inbox/a.png');
  assert.equal(TD.quotePath('/vault/Work/1. job/data/a b.pdf'), "'/vault/Work/1. job/data/a b.pdf'");
  assert.equal(TD.quotePath("/vault/_inbox/it's here.txt"), "'/vault/_inbox/it'\\''s here.txt'");
  assert.equal(TD.quotePath('/vault/_inbox/$(rm -rf).txt'), "'/vault/_inbox/$(rm -rf).txt'");
});

test('saved paths are typed space-separated with a trailing space, never a newline', () => {
  assert.equal(TD.pastedLine(['/v/a.png', '/v/b c.png']), "/v/a.png '/v/b c.png' ");
  assert.ok(!TD.pastedLine(['/v/a\nb']).includes('\r'));
});

// A minimal stand-in for a DataTransfer / clipboardData.
function clip({ text = '', files = [] } = {}) {
  return {
    getData: (t) => (t === 'text/plain' ? text : ''),
    items: files.map((f) => ({ kind: 'file', getAsFile: () => f })),
    files,
  };
}
const file = (name, type) => ({ name, type });

test('a paste with text pastes the text, whatever else rides along', () => {
  assert.deepEqual(TD.clipboardUploads(clip({ text: 'A1\tB1', files: [file('image.png', 'image/png')] }), at), []);
  assert.deepEqual(TD.clipboardUploads(clip({ text: 'hello' }), at), []);
  assert.deepEqual(TD.clipboardUploads(null, at), []);
});

test('a bare clipboard image is a screenshot; a copied file keeps its name', () => {
  const snip = file('image.png', 'image/png');
  assert.deepEqual(TD.clipboardUploads(clip({ files: [snip] }), at), [{ file: snip, name: 'screenshot-2026-12-07-090503.png', kind: 'screenshot' }]);
  const unnamed = file('', 'image/jpeg');
  assert.equal(TD.clipboardUploads(clip({ files: [unnamed] }), at)[0].kind, 'screenshot');
  const photo = file('holiday.jpg', 'image/jpeg');
  const pdf = file('report.pdf', 'application/pdf');
  assert.deepEqual(TD.clipboardUploads(clip({ files: [photo, pdf] }), at), [
    { file: photo, name: 'holiday.jpg', kind: 'file' },
    { file: pdf, name: 'report.pdf', kind: 'file' },
  ]);
});

test('a drop keeps files and sets folders aside', () => {
  const a = file('a.txt', 'text/plain');
  const dt = {
    items: [
      { kind: 'file', getAsFile: () => a, webkitGetAsEntry: () => ({ isDirectory: false, name: 'a.txt' }) },
      { kind: 'file', getAsFile: () => null, webkitGetAsEntry: () => ({ isDirectory: true, name: 'Photos' }) },
      { kind: 'string', getAsFile: () => null },
    ],
    files: [a],
  };
  assert.deepEqual(TD.dropItems(dt), { items: [{ file: a, name: 'a.txt', kind: 'file' }], folders: ['Photos'] });
  // No items list (an older browser): the files list is used.
  assert.deepEqual(TD.dropItems({ files: [a] }), { items: [{ file: a, name: 'a.txt', kind: 'file' }], folders: [] });
});

test('the drop hint names the folder, and the inbox as the vault root\'s', () => {
  assert.equal(TD.hint('Work/1. job/01-thing/data'), 'Drop to save to Work/1. job/01-thing/data');
  assert.equal(TD.hint('_inbox'), 'Drop to save to _inbox (no card: vault inbox)');
  assert.equal(TD.hint(''), 'Drop to save');
});

test('the result line says where the files went, and what was renamed or refused', () => {
  assert.equal(TD.resultLine([{ path: 'W/j/data/a.txt', folder: 'W/j/data', renamed: false }], []), 'Saved a.txt to W/j/data');
  assert.equal(TD.resultLine([
    { path: 'W/j/data/a.txt', folder: 'W/j/data', renamed: false },
    { path: 'W/j/data/b (2).txt', folder: 'W/j/data', renamed: true },
  ], []), 'Saved 2 files to W/j/data · b (2).txt was renamed (name taken)');
  assert.equal(TD.resultLine([], ['x.bin: Too large (max 500 MB)']), 'Not saved: x.bin: Too large (max 500 MB)');
});
