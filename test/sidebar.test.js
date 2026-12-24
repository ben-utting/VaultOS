'use strict';
// The sidebar's pure decisions (spec 2026-11-19 §5): first state, storage, phone width, when Ctrl+B may toggle,
// tooltip text, and what each count slot shows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const SC = require('../public/sidebar-core');

test('initialState: the stored choice wins, else the width default', () => {
  assert.equal(SC.initialState(1440, null), 'open');
  assert.equal(SC.initialState(1280, null), 'open');
  assert.equal(SC.initialState(1279, null), 'rail');
  assert.equal(SC.initialState(701, null), 'rail');
  assert.equal(SC.initialState(1440, 'rail'), 'rail');
  assert.equal(SC.initialState(900, 'open'), 'open');
  assert.equal(SC.initialState(1440, 'junk'), 'open');
});
test('readStored: a blocked or odd storage reads as nothing', () => {
  assert.equal(SC.readStored({ getItem: () => 'rail' }), 'rail');
  assert.equal(SC.readStored({ getItem: () => 'wide' }), null);
  assert.equal(SC.readStored({ getItem: () => { throw new Error('SecurityError'); } }), null);
  assert.equal(SC.readStored(undefined), null);
});
test('isPhone at the existing 700px breakpoint', () => {
  assert.equal(SC.isPhone(700), true);
  assert.equal(SC.isPhone(701), false);
});
test('shortcutAllowed: never while typing or in a terminal', () => {
  const el = (tagName, { editable = false, inside = [] } = {}) => ({ tagName, isContentEditable: editable, closest: (s) => (s.split(',').some((x) => inside.includes(x.trim())) ? {} : null) });
  assert.equal(SC.shortcutAllowed(el('BODY')), true);
  assert.equal(SC.shortcutAllowed(el('BUTTON')), true);
  for (const t of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(SC.shortcutAllowed(el(t)), false, t);
  assert.equal(SC.shortcutAllowed(el('DIV', { editable: true })), false);
  assert.equal(SC.shortcutAllowed(el('DIV', { inside: ['.xterm'] })), false);
  assert.equal(SC.shortcutAllowed(el('DIV', { inside: ['#term-area'] })), false);
  assert.equal(SC.shortcutAllowed(null), true);
});
test('tipText: name, then status when there is one', () => {
  assert.equal(SC.tipText('Calendar', '2 due'), 'Calendar · 2 due');
  assert.equal(SC.tipText('Files', ''), 'Files');
  assert.equal(SC.tipText('Terminals', null), 'Terminals');
});
test('constants', () => {
  assert.equal(SC.STORE_KEY, 'vaultboard.sidebar');
  assert.equal(SC.OPEN_MIN, 1280);
  assert.equal(SC.PHONE_MAX, 700);
});
test('countView: what each slot shows, expanded and in the rail', () => {
  assert.deepEqual(SC.countView('board', 15), { text: '15', dot: false, status: '15 open' });
  assert.deepEqual(SC.countView('board', 0), { text: '', dot: false, status: '' });
  // Spec §3: the rail shows a dot while agents run, in the alert colour when one needs you.
  // No text beside Terminals: the agents are listed under it (agentView).
  assert.deepEqual(SC.countView('terminals', 2, ''), { text: '', dot: true, status: '2 agents' });
  assert.deepEqual(SC.countView('terminals', 1, ''), { text: '', dot: true, status: '1 agent' });
  assert.deepEqual(SC.countView('terminals', 1, 'blocked'), { text: '', dot: true, status: '1 needs you' });
  // The status counts the agents that need you, not every agent running.
  assert.deepEqual(SC.countView('terminals', 3, 'blocked', 1), { text: '', dot: true, status: '1 needs you' });
  assert.deepEqual(SC.countView('terminals', 3, 'blocked', 2), { text: '', dot: true, status: '2 need you' });
  assert.deepEqual(SC.countView('terminals', 0, ''), { text: '', dot: false, status: '' });
  assert.deepEqual(SC.countView('nonsense', 3), { text: '', dot: false, status: '' });
});

// ---------- The agents listed under Terminals (2026-12-22) ----------
const ag = (id, state, name = id, extra = {}) => ({ id, state, name, who: 'Claude', age: '4m', ...extra });

test('agentView: in the order given, each with its word (a working one shows how long)', () => {
  const list = [ag('a', 'working', 'Pricing page'), ag('b', 'blocked', 'Landing page'), ag('c', 'done', 'Dark mode'), ag('d', 'idle', 'Notes')];
  const v = SC.agentView(list, { order: ['b', 'c', 'a', 'd'], max: 5 });
  assert.deepEqual(v.items.map((x) => [x.id, x.name, x.note]), [['b', 'Landing page', 'needs you'], ['c', 'Dark mode', 'done'], ['a', 'Pricing page', '4m'], ['d', 'Notes', 'idle']]);
  assert.equal(v.more, 0);
  assert.equal(v.items[0].tip, 'Landing page\nneeds you · Claude · 4m');
  assert.equal(v.items[2].tip, 'Pricing page\nworking · Claude · 4m');
});
test('agentView: past the limit the rest are counted, and never "1 more"', () => {
  const list = 'abcdefgh'.split('').map((x) => ag(x, 'working'));
  const order = list.map((x) => x.id);
  let v = SC.agentView(list, { order, max: 5 });
  assert.deepEqual([v.items.length, v.more, v.moreAlert], [5, 3, false]);
  v = SC.agentView(list.slice(0, 6), { order, max: 5 });
  assert.deepEqual([v.items.length, v.more], [6, 0]);   // a "1 more" row would take the room the agent itself needs
  v = SC.agentView(list, { order, max: 5, all: true });
  assert.deepEqual([v.items.length, v.more, v.canFold], [8, 0, true]);
  v = SC.agentView(list.slice(0, 5), { order, max: 5, all: true });
  assert.equal(v.canFold, false);
  v = SC.agentView(list, { order, max: 0 });
  assert.deepEqual([v.items.length, v.more], [0, 0]);   // no room at all: the dot on Terminals says it instead
});
test('agentView: a hidden agent that needs you marks the "more" row', () => {
  const list = 'abcdefg'.split('').map((x) => ag(x, 'blocked'));
  assert.equal(SC.agentView(list, { order: list.map((x) => x.id), max: 5 }).moreAlert, true);
});
test('agentView: agents with the same name are numbered by the server list, so a change of order never renames one', () => {
  const list = [ag('a', 'working', 'Launch'), ag('b', 'working', 'Launch'), ag('c', 'idle', 'Other')];
  const names = (order) => Object.fromEntries(SC.agentView(list, { order, max: 5 }).items.map((x) => [x.id, x.name + x.num]));
  assert.deepEqual(names(['a', 'b', 'c']), { a: 'Launch', b: 'Launch2', c: 'Other' });
  assert.deepEqual(names(['b', 'c', 'a']), { a: 'Launch', b: 'Launch2', c: 'Other' });
  assert.equal(SC.agentView(list, { order: ['b'], max: 5 }).items[0].tip, 'Launch 2\nworking · Claude · 4m');
});
test('agentView: a "Project: thing" card shows the thing, with the whole title in its tooltip', () => {
  const name = (...titles) => SC.agentView(titles.map((t, i) => ag(String(i), 'done', t, { card: true })), { max: 9 }).items.map((x) => x.name);
  assert.deepEqual(name('Launch: pricing page', 'App — dark mode', 'App - photo uploads', 'Fix the boiler'), ['Pricing page', 'Dark mode', 'Photo uploads', 'Fix the boiler']);
  assert.deepEqual(name('Shop: deploy', 'Blog: deploy', 'Blog: theme'), ['Shop: deploy', 'Blog: deploy', 'Theme']);   // short names that would clash stay whole
  assert.deepEqual(name('Call at 10:30 today', 'Well-known ports', 'A very long opening clause here: end', 'Plan: B'), ['Call at 10:30 today', 'Well-known ports', 'A very long opening clause here: end', 'Plan: B']);
  const v = SC.agentView([ag('a', 'done', 'Launch: pricing page', { card: true }), ag('b', 'done', 'Mine: as typed')], { max: 5 });
  assert.equal(v.items[0].tip, 'Launch: pricing page\ndone · Claude · 4m');
  assert.equal(v.items[1].name, 'Mine: as typed');   // a name someone typed is never shortened
});
test('agentView: while the pointer is on the list nothing moves under it; new ones join at the end', () => {
  const list = [ag('a', 'working'), ag('b', 'blocked'), ag('c', 'working')];
  const v = SC.agentView(list, { order: ['b', 'a', 'c'], max: 5, hold: ['a', 'gone', 'b'] });
  assert.deepEqual(v.items.map((x) => x.id), ['a', 'b', 'c']);
});
test('agentView: nothing running, junk and a missing name', () => {
  assert.deepEqual(SC.agentView([], { order: [], max: 5 }), { items: [], more: 0, moreAlert: false, canFold: false });
  assert.deepEqual(SC.agentView(null, {}).items, []);
  const v = SC.agentView([{ id: 'x', state: 'odd', name: '' }], { order: ['x'], max: 5 });
  assert.deepEqual([v.items[0].name, v.items[0].note, v.items[0].tip], ['Terminal', '', 'Terminal']);
});
test('agentMax: five when there is room; the icon rail gives way on a short window', () => {
  assert.equal(SC.agentMax('open', 600), 5);   // the open sidebar scrolls
  assert.equal(SC.agentMax('rail', 900), 5);
  assert.equal(SC.agentMax('rail', 700), 3);
  assert.equal(SC.agentMax('rail', 600), 0);
});

// ---------- The page's shape ----------
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
const side = html.slice(html.indexOf('<aside id="sidebar"'), html.indexOf('</aside>', html.indexOf('<aside id="sidebar"')));

test('the sidebar: the modes, then the agents, Recent, and the foot', () => {
  const order = ['search-btn', 'capture-btn', 'mode-today', 'mode-board', 'mode-calendar', 'mode-files', 'mode-kb', 'mode-notes', 'mode-learn', 'mode-automations', 'termbtn', 'nv-agents', 'nv-recent', 'setbtn', 'cal-bell', 'sb-toggle'];
  const at = order.map((id) => side.indexOf(`id="${id}"`));
  assert.ok(at.every((n) => n > 0), JSON.stringify(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  const groups = side.split('class="nv-group"').slice(1).map((g) => [...g.split('</div>\n        <div').at(0).matchAll(/id="(mode-\w+|termbtn)"/g)].map((m) => m[1]));
  assert.deepEqual(groups, [['mode-today', 'mode-board', 'mode-calendar'], ['mode-files', 'mode-kb', 'mode-notes', 'mode-learn'], ['mode-automations', 'termbtn']]);
});
test('the sidebar has no wordmark and no workspace button: Settings, Recent and the phone\'s More sheet switch boards', () => {
  assert.doesNotMatch(side, /class="brand/);
  assert.doesNotMatch(html + css, /ws-chip/);
  const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</section>', html.indexOf('id="more-sheet"')));
  assert.match(sheet, /<button[^>]*id="more-ws"[^>]*aria-controls="ws-menu"/);
});
test('the closed sidebar keeps Recent, as marks with tooltips, where there is a mouse to read them', () => {
  assert.match(css, /body\.sb-rail \.nv-rc-h \{ display: none; \}/);
  const js = fs.readFileSync(path.join(__dirname, '../public/recent.js'), 'utf8');
  assert.match(js, /\(hover: none\)/);
});
test('the Terminals window\'s own sidebar has no wordmark either', () => {
  for (const f of ['termside.js', 'termui.js']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../public', f), 'utf8'), /brand/, f);
});
test('the open/close button shares the foot with Settings, open and closed', () => {
  const foot = side.slice(side.indexOf('class="nv-foot"'));
  assert.match(foot, /id="setbtn"[\s\S]*id="sb-toggle"/);
  assert.equal(side.match(/id="sb-toggle"/g).length, 1);
});
test('Search is off in the sidebar until Settings turns it on; its keys and the phone\'s More row do not depend on it', () => {
  assert.match(css, /body:not\(\.sb-search\) \.sidebar #search-btn \{ display: none; \}/);
  const row = /<input[^>]*id="side-search"[^>]*>/.exec(html);
  assert.ok(row, 'the switch');
  assert.match(row[0], /role="switch"/);
  assert.doesNotMatch(row[0], /\bchecked\b/);
  const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</section>', html.indexOf('id="more-sheet"')));
  assert.match(sheet, /data-for="search-btn"/);
});
test('no title row at any width: the page\'s name and count are for screen readers only', () => {
  const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  assert.doesNotMatch(header, /brand/);
  assert.doesNotMatch(html, /search-btn-m/);
  assert.match(header, /<h1 id="mode-title"/);
  const base = css.slice(css.indexOf('/* ---------- Header ---------- */'), css.indexOf('/* ---------- Mobile nav, and no header'));
  assert.match(/\nheader \{([^}]*)\}/.exec(base)[1], /height: 0;/);
  assert.match(base, /\nheader > :is\(\.mode-title, \.count:not\(\.stale\)\) \{ position: absolute; width: 1px; height: 1px;/);
  assert.doesNotMatch(css, /header > \.mode-title \{ position: static/);
});
test('the row comes back for a filter, Clear, a timer, old cards, and Calendar\'s dates', () => {
  const at = css.indexOf('header:has(> :where(');
  const rule = css.slice(at, css.indexOf('{', at));
  for (const part of ['#search-chip', '.today-chip', '.clear-filters', '.count.stale', 'body[data-mode="calendar"] header']) assert.ok(rule.includes(part), part);
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const paint = app.slice(app.indexOf('function paintBoardCount'), app.indexOf('function render()'));
  assert.match(paint, /classList\.toggle\('stale', /);
});
test('the reminders bell is in the sidebar\'s foot, never the top row, and hidden until Calendar is on', () => {
  const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  assert.doesNotMatch(header, /cal-bell/);
  assert.doesNotMatch(css, /header[^{}]*cal-bell/);   // a due reminder never brings the row back
  const foot = side.slice(side.indexOf('class="nv-foot"'));
  assert.match(foot, /<button[^>]*id="cal-bell"[^>]*class="[^"]*\bhidden\b[^"]*"[^>]*aria-controls="cal-due"/);
  const due = fs.readFileSync(path.join(__dirname, '../public/calendar-due.js'), 'utf8');
  assert.match(due, /\$\('cal-bell'\), \$\('more-due'\)\]\) el\.classList\.toggle\('hidden', !on\)/);
});
test('the foot\'s tooltips open upwards by class, so the rail\'s placement beside the icon still wins', () => {
  assert.match(css, /\n\.sidebar :is\(\.nv-toggle, \.cal-bell\)::after \{ top: auto;/);
  assert.doesNotMatch(css, /#cal-bell[^{}]*::after \{[^}]*\b(top|bottom|left|right):/);
});
test('on a phone the bell is a row in More, and More carries the count', () => {
  const nav = html.slice(html.indexOf('id="mobile-nav"'), html.indexOf('</nav>', html.indexOf('id="mobile-nav"')));
  assert.match(nav, /id="mnav-more"[^\n]*class="cal-bell-n hidden"/);
  const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</section>', html.indexOf('id="more-sheet"')));
  assert.match(sheet, /<button[^>]*id="more-due"[^>]*class="more-row hidden"[^>]*data-for="cal-bell"[^\n]*class="cal-bell-n hidden"/);
});
test('the sidebar\'s own setting is not offered on a phone, which has no sidebar', () => {
  assert.match(html, /<h4 class="ss-bh ss-wide">Sidebar<\/h4>\s*<div class="ss-box ss-wide">/);
  assert.match(css, /@media \(max-width: 700px\) \{ \.ss-wide \{ display: none; \} \}/);
});
test('the header\'s height is measured even when it is nothing', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const ro = app.slice(app.indexOf("const HEADER_EL"), app.indexOf('// ---------- Settings sheet'));
  assert.doesNotMatch(ro, /if \(h\)/);
  assert.match(ro, /offsetWidth/);
  assert.match(ro, /observe\(HEADER_EL, \{ box: 'border-box' \}\)/);   // a notch is padding, which the default box ignores
});
test('Refresh left the top bar for Settings, and the phone\'s More sheet reaches it', () => {
  const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  assert.doesNotMatch(header, /id="refresh"/);
  const nav = html.slice(html.indexOf('id="ss-nav"'), html.indexOf('</nav>', html.indexOf('id="ss-nav"')));
  assert.match(nav, /id="refresh"/);
  const sheet = html.slice(html.indexOf('id="more-sheet"'), html.indexOf('</section>', html.indexOf('id="more-sheet"')));
  assert.match(sheet, /data-for="refresh"/);
});
test('the sidebar sits on the page: no panel colour and no edge line of its own', () => {
  const rule = /\n\.sidebar \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /background:\s*var\(--bg\)/);
  assert.doesNotMatch(rule, /border-right:\s*1px solid var\(--line\)/);
});
test('Search keeps its tooltip slot: the ripple is on ::before, since [data-tip] draws on ::after', () => {
  assert.doesNotMatch(css, /#search-btn(\.sb-go)?::after/);
  assert.match(css, /#search-btn\.sb-go::before/);
});
test('"needs you" reads as small text in both themes, on the page and under the mouse', () => {
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const sel of [':root {', ':root[data-theme="light"] {']) {
    const block = css.slice(css.indexOf(sel), css.indexOf('\n}', css.indexOf(sel)));
    const val = (k) => { const v = new RegExp(`--${k}:\\s*([^;]+);`).exec(block)[1]; const ref = /^var\(--([\w-]+)\)$/.exec(v); return ref ? val(ref[1]) : v; };
    for (const bg of ['bg', 'panel']) assert.ok(ratio(val('review-ink'), val(bg)) >= 4.5, `${sel} on --${bg}: ${ratio(val('review-ink'), val(bg)).toFixed(2)}`);
  }
});
