'use strict';
// VaultOS asks its own questions (public/dialog.js): nothing calls the browser's pop-ups, and both pages have the file
// before anything that asks. How it behaves is checked by the browser scenarios (scripts/e2e-dialogs.js answers them).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PUBLIC = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');

test('nothing uses the browser\'s confirm, prompt or alert', () => {
  const uses = [];
  for (const f of fs.readdirSync(PUBLIC).filter((x) => /\.(js|html)$/.test(x) && x !== 'purify.min.js')) {
    read(f).split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/Dialog\.(confirm|prompt)\(/g, '');
      if (/(^|[^.\w])(window\.)?(confirm|prompt|alert)\(/.test(code)) uses.push(`${f}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(uses, []);
});

test('both pages load dialog.js before the scripts that ask', () => {
  for (const [page, users] of [['index.html', ['termui.js', 'app.js', 'today.js', 'workbench.js', 'notes.js', 'automations.js', 'text-edit.js', 'sheet-files.js']], ['terminal.html', ['termui.js']]]) {
    const html = read(page);
    const at = html.indexOf('src="dialog.js"');
    assert.ok(at > 0, page);
    for (const u of users) assert.ok(at < html.indexOf(`src="${u}"`), `${page}: ${u}`);
  }
});

test('an answer is always awaited: a promise is truthy, so a bare check would always go ahead', () => {
  const bare = [];
  for (const f of fs.readdirSync(PUBLIC).filter((x) => x.endsWith('.js') && x !== 'purify.min.js' && x !== 'dialog.js')) {
    read(f).split('\n').forEach((line, i) => {
      if (/Dialog\.(confirm|prompt|ask)\(/.test(line) && !/await Dialog\.|return (.*\|\| )?Dialog\./.test(line)) bare.push(`${f}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(bare, []);
});
