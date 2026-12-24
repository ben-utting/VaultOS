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

const nav = html.slice(html.indexOf('id="mobile-nav"'), html.indexOf('id="more-scrim"'));
const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</section>', html.indexOf('id="more-sheet"')));
test('the phone tab bar: Today, Board, Calendar, Knowledge Base, More; Files is in More', () => {
  const tabs = [...nav.matchAll(/<button[^>]*>/g)].map(([b]) => (/data-for="([\w-]+)"/.exec(b) || /id="([\w-]+)"/.exec(b))[1]);
  assert.deepEqual(tabs, ['mode-today', 'mode-board', 'mode-calendar', 'mode-files', 'mode-kb', 'mnav-more']);
  assert.doesNotMatch(/<button[^>]*data-for="mode-kb"[^>]*>/.exec(nav)[0], /hidden/);
  assert.match(sheet, /data-for="mode-files"/);
  assert.doesNotMatch(sheet, /data-for="mode-kb"/);
});
test('the Files tab stays hidden unless the workspace has files and no Knowledge Base', () => {
  assert.match(/<button[^>]*id="mnav-files"[^>]*>/.exec(nav)[0], /class="hidden"/);
  assert.match(app, /const filesTab = ModesCore\.allowed\(entry, 'files'\) && !ModesCore\.allowed\(entry, 'kb'\)/);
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
  assert.match(body, /mnav-files/);
});

test('start skips the Board scan when the workspace has no Board, and still shows the app', () => {
  const start = app.slice(app.indexOf('async function start('), app.indexOf("document.addEventListener('DOMContentLoaded'"));
  assert.match(start, /ModesCore\.allowed\(currentEntry\(\), 'board'\)\) loadBoard\(\)/);
  assert.match(start, /^  \$\('app'\)\.classList\.remove\('hidden'\);$/m);
  // The app shows before the cards are read, and nothing waits for them (a scan can take seconds on a network share).
  assert.ok(start.indexOf("$('app').classList.remove('hidden')") < start.indexOf('loadBoard()'));
  assert.doesNotMatch(start, /await load(Board)?\(/);
});

test('switching workspace lands on an allowed mode and does not scan a Board that is not there', () => {
  const fn = app.slice(app.indexOf('function setWorkspace(key'), app.indexOf('// Settings: boards, features'));
  assert.match(fn, /applyWorkspaceModes\(\)/);
  // setMode() itself sends a mode the workspace does not offer to the landing mode (pinned above).
  assert.match(fn, /!ModesCore\.allowed\(currentEntry\(\), mode\)\) setMode\(mode\)/);
  assert.match(fn, /ModesCore\.allowed\(currentEntry\(\), 'board'\)\) loadBoard\(\)/);
});

test('picking a workspace from the menu opens its Board, whatever mode was showing; Today stays', () => {
  const at = app.indexOf("$('ws-menu').addEventListener('click'");
  const click = app.slice(at, app.indexOf('\n});', at));
  assert.match(click, /setWorkspace\(b\.dataset\.ws, \{ mode: STATE\.mode === 'today' \? 'today' : 'board' \}\)/);
  const fn = app.slice(app.indexOf('function setWorkspace(key'), app.indexOf('// Settings: boards, features'));
  assert.match(fn, /Recent\.visit\(STATE\.workspace, key\);\n  STATE\.workspace = key;/);   // the board left and the one opened
  assert.match(fn, /^function setWorkspace\(key, \{ mode = STATE\.mode \} = \{\}\) \{/);   // every other caller keeps the mode on screen
  assert.match(fn, /if \(mode !== STATE\.mode \|\| /);
});

test('Open in Settings > Workspaces goes to that board, and is there for every board but a hidden one', () => {
  const at = app.indexOf("$('bd-list').addEventListener('click'");
  const click = app.slice(at, app.indexOf('\n});', at));
  assert.match(click, /if \(act === 'open'\) \{ closeSheet\(\); openBoard\(key\); return; \}/);
  assert.match(app, /function openBoard\(key\) \{\n  if \(key === STATE\.workspace\) setMode\('board'\); else setWorkspace\(key, \{ mode: 'board' \}\);/);
  const rows = app.slice(app.indexOf('function renderBoardSettings()'), app.indexOf('function renameBoard('));
  assert.match(rows, /b\.hidden \? '<span><\/span>'/);
  assert.match(rows, /data-act="open"/);
});

test('the kept copies are cleared when the login shows, and board-cache.js loads before app.js', () => {
  const login = app.slice(app.indexOf('function showLogin() {'), app.indexOf("$('login-form').addEventListener"));
  assert.match(login, /BoardCache\.clear\(\)/);
  assert.ok(html.indexOf('<script src="board-cache.js"></script>') > 0);
  assert.ok(html.indexOf('board-cache.js') < html.indexOf('<script src="app.js"></script>'));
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
