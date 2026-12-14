'use strict';
// The page's wiring for per-workspace modes (spec 2026-12-14). app.js has no unit seam, so this pins the pieces by
// reading the files; scripts/estate-e2e.js drives the real page against a scratch vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const html = read('index.html');
const css = read('styles.css');
const app = read('app.js');

test('modes-core.js loads before the sidebar and app scripts', () => {
  const at = (name) => html.indexOf(`<script src="${name}"></script>`);
  assert.ok(at('modes-core.js') > 0);
  assert.ok(at('modes-core.js') < at('sidebar.js'));
  assert.ok(at('modes-core.js') < at('app.js'));
});

test('a mode a workspace does not offer is hidden by an attribute that cannot be undone by the feature switches', () => {
  assert.match(css, /\[data-ws-off\]\s*\{\s*display:\s*none\s*!important/);
});

test('the phone tab bar has a Knowledge Base tab, hidden until a restricted workspace shows it', () => {
  const nav = html.slice(html.indexOf('id="mobile-nav"'), html.indexOf('id="more-scrim"'));
  assert.match(nav, /<button[^>]*id="mnav-kb"[^>]*data-for="mode-kb"[^>]*class="hidden"|<button[^>]*id="mnav-kb"[^>]*class="hidden"[^>]*data-for="mode-kb"/);
  assert.ok(nav.indexOf('id="mnav-kb"') < nav.indexOf('id="mnav-more"'));
});

test('setMode sends a mode the workspace does not allow to the landing mode, before anything else', () => {
  const body = app.slice(app.indexOf('function setMode(mode) {'));
  const first = body.split('\n')[1];
  assert.match(first, /ModesCore\.allowed\(currentEntry\(\), mode\)/);
  assert.match(first, /mode = homeMode\(\)/);
});

test('the home mode is the workspace landing mode', () => {
  assert.match(app, /const homeMode = \(\) => ModesCore\.landing\(currentEntry\(\), availableModes\(\)\)/);
});

test('every mode button is switched together: sidebar, tab bar and More sheet', () => {
  const fn = app.slice(app.indexOf('function applyWorkspaceModes()'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /#mode-\$\{id\}/);
  assert.match(body, /#mobile-nav \[data-for="mode-\$\{id\}"\]/);
  assert.match(body, /#more-sheet \[data-for="mode-\$\{id\}"\]/);
  assert.match(body, /data-ws-off|wsOff/);
  assert.match(body, /mnav-kb/);
});

test('start skips the Board scan when the workspace has no Board, and still shows the app', () => {
  const start = app.slice(app.indexOf('async function start('), app.indexOf("document.addEventListener('DOMContentLoaded'"));
  assert.match(start, /ModesCore\.allowed\(currentEntry\(\), 'board'\)\) await load\(\)/);
  assert.match(start, /else \$\('app'\)\.classList\.remove\('hidden'\)/);
});

test('switching workspace lands on an allowed mode and does not scan a Board that is not there', () => {
  const fn = app.slice(app.indexOf('function setWorkspace(key) {'), app.indexOf('// Settings: boards, features'));
  assert.match(fn, /applyWorkspaceModes\(\)/);
  assert.match(fn, /!ModesCore\.allowed\(currentEntry\(\), STATE\.mode\)\) setMode\(homeMode\(\)\)/);
  assert.match(fn, /ModesCore\.allowed\(currentEntry\(\), 'board'\)\) load\(\)/);
});

test('reference-core.js loads before app.js, and the KB view words its counts and chips through it', () => {
  assert.ok(html.indexOf('<script src="reference-core.js"></script>') > 0);
  assert.ok(html.indexOf('reference-core.js') < html.indexOf('<script src="app.js"></script>'));
  assert.match(app, /ReferenceCore\.count\(STATE\.kb\.articles\)/);
  assert.match(app, /ReferenceCore\.chips\(a\)/);
  assert.match(app, /id="kb-edit-ref"/);
  assert.match(css, /\.chip-stack\.ref-warn/);
});

test('the search panel offers a Reference tab and opens a reference hit in the Knowledge Base', () => {
  const panel = read('search-panel.js');
  assert.match(panel, /\['reference', 'Reference'\]/);
  assert.match(panel, /r\.kind === 'article' \|\| r\.kind === 'reference'/);
});
