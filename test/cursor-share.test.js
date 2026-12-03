'use strict';
// lib/cursor-share.js: copies Cursor's own sign-in (an entry in a project's mcp-auth.json) into the Cursor project of
// the folder an agent starts in, by the Cursor CLI's own rules for finding that project.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SHARED, projectRoot, projectSlug, projectDir, findSource, share, unshare } = require('../lib/cursor-share');

function tmp(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cshare-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const ENTRY = (n) => ({ tokens: { access_token: `A${n}`, refresh_token: `R${n}` }, clientInfo: { client_id: 'c' } });
// A home with ~/.cursor/mcp.json and some project files: { slug: { content, mtime } }.
function world(t, { servers = { 'cursor-outlook': { url: 'u' }, azure: {} }, projects = {} } = {}) {
  const home = tmp(t);
  const opts = { home, env: {} };
  if (servers !== null) {
    fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(home, '.cursor', 'mcp.json'), typeof servers === 'string' ? servers : JSON.stringify({ mcpServers: servers }));
  }
  for (const [slug, p] of Object.entries(projects)) {
    const dir = path.join(home, '.cursor', 'projects', slug);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'mcp-auth.json');
    fs.writeFileSync(f, typeof p.content === 'string' ? p.content : JSON.stringify(p.content));
    if (p.mtime) fs.utimesSync(f, p.mtime, p.mtime);
  }
  const fileOf = (dir) => path.join(projectDir(projectRoot(dir), opts), 'mcp-auth.json');
  return { home, opts, fileOf, read: (f) => JSON.parse(fs.readFileSync(f, 'utf8')) };
}

test('SHARED names are the Cursor connectors', () => {
  assert.deepEqual(SHARED, ['cursor-teams', 'cursor-outlook', 'cursor-outlook-calendar']);
});

test('projectRoot is the folder itself with no .git above it', (t) => {
  const d = tmp(t);
  const c = path.join(d, 'a', 'b');
  fs.mkdirSync(c, { recursive: true });
  assert.equal(projectRoot(c), c);
});

test('projectRoot stops at the nearest .git folder or file', (t) => {
  const d = tmp(t);
  const a = path.join(d, 'a');
  fs.mkdirSync(path.join(a, 'b', 'c'), { recursive: true });
  fs.mkdirSync(path.join(a, '.git'));
  assert.equal(projectRoot(path.join(a, 'b', 'c')), a);
  fs.writeFileSync(path.join(a, 'b', '.git'), 'gitdir: elsewhere');
  assert.equal(projectRoot(path.join(a, 'b', 'c')), path.join(a, 'b'));
});

test("projectSlug matches Cursor's", () => {
  assert.equal(projectSlug('/vault/Home/1. life/03-boiler'), 'vault-Home-1-life-03-boiler');
  assert.equal(projectSlug('/tmp/v/Home/1. life/03-boiler'), 'tmp-v-Home-1-life-03-boiler');
  assert.equal(projectSlug('/home/vaultos'), 'home-vaultos');
  assert.equal(projectSlug('/vault/Café/x'), 'vault-Caf-x');
});

test('projectDir honours CURSOR_DATA_DIR', () => {
  assert.equal(projectDir('/vault/a', { home: '/h', env: { CURSOR_DATA_DIR: '/x' } }), '/x/projects/vault-a');
  assert.equal(projectDir('/vault/a', { home: '/h', env: {} }), '/h/.cursor/projects/vault-a');
  assert.equal(projectDir('/vault/a', { home: '/h', env: { CURSOR_DATA_DIR: '  ' } }), '/h/.cursor/projects/vault-a');
});

test("findSource picks the newest file's entry by exact name", (t) => {
  const { opts } = world(t, {
    projects: {
      one: { content: { 'cursor-outlook': ENTRY(1) }, mtime: 1000 },
      two: { content: { 'cursor-outlook': ENTRY(2) }, mtime: 2000 },
      cal: { content: { 'cursor-outlook-calendar': ENTRY(3) }, mtime: 3000 },
      bare: { content: { 'cursor-outlook': { clientInfo: {} } }, mtime: 4000 },
      junk: { content: 'not json', mtime: 5000 },
    },
  });
  const got = findSource('cursor-outlook', opts);
  assert.deepEqual(got, ENTRY(2));
  got.tokens.access_token = 'changed';
  assert.deepEqual(findSource('cursor-outlook', opts), ENTRY(2));
});

test('findSource with no projects folder is null', (t) => {
  const { opts } = world(t);
  assert.equal(findSource('cursor-outlook', opts), null);
});

test("share copies the entry into the folder's project and keeps other entries", (t) => {
  const w = world(t, { projects: { src: { content: { 'cursor-outlook': ENTRY(1), 'cursor-teams': ENTRY(9) } } } });
  const dir = path.join(w.home, 'card');
  fs.mkdirSync(dir);
  const f = w.fileOf(dir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ other: { tokens: {} } }));
  assert.deepEqual(share(dir, w.opts), { shared: ['cursor-outlook'], skipped: [] });
  const j = w.read(f);
  assert.deepEqual(Object.keys(j).sort(), ['cursor-outlook', 'other']);
  assert.deepEqual(j['cursor-outlook'], ENTRY(1));
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test("share creates the project folder 0700 when Cursor hasn't yet", (t) => {
  const w = world(t, { projects: { src: { content: { 'cursor-outlook': ENTRY(1) } } } });
  const dir = path.join(w.home, 'new card');
  fs.mkdirSync(dir);
  share(dir, w.opts);
  const f = w.fileOf(dir);
  assert.equal(fs.statSync(path.dirname(f)).mode & 0o777, 0o700);
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.deepEqual(w.read(f), { 'cursor-outlook': ENTRY(1) });
});

test('share skips an equal entry without rewriting', (t) => {
  const w = world(t, { projects: { src: { content: { 'cursor-outlook': ENTRY(1) }, mtime: 1000 } } });
  const dir = path.join(w.home, 'card');
  fs.mkdirSync(dir);
  share(dir, w.opts);
  const f = w.fileOf(dir);
  fs.utimesSync(f, 500, 500);
  assert.deepEqual(share(dir, w.opts), { shared: [], skipped: ['cursor-outlook'] });
  assert.equal(fs.statSync(f).mtimeMs, 500000);
});

test("share leaves a file it can't read alone", (t) => {
  for (const bad of ['{"half', '[]']) {
    const w = world(t, { projects: { src: { content: { 'cursor-outlook': ENTRY(1) }, mtime: 1000 } } });
    const dir = path.join(w.home, 'card');
    fs.mkdirSync(dir);
    const f = w.fileOf(dir);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, bad);
    assert.deepEqual(share(dir, w.opts), { shared: [], skipped: ['cursor-outlook'] });
    assert.equal(fs.readFileSync(f, 'utf8'), bad);
  }
});

test('share does nothing without ~/.cursor/mcp.json, or with a broken one', (t) => {
  for (const servers of [null, '{ nope']) {
    const w = world(t, { servers, projects: { src: { content: { 'cursor-outlook': ENTRY(1) } } } });
    const dir = path.join(w.home, 'card');
    fs.mkdirSync(dir);
    assert.deepEqual(share(dir, w.opts), { shared: [], skipped: [] });
    assert.equal(fs.existsSync(w.fileOf(dir)), false);
  }
});

test('share with names copies just those, whatever mcp.json says', (t) => {
  const w = world(t, { projects: { src: { content: { 'cursor-outlook': ENTRY(1), 'cursor-teams': ENTRY(2) } } } });
  const dir = path.join(w.home, 'check');
  fs.mkdirSync(dir);
  assert.deepEqual(share(dir, { ...w.opts, names: ['cursor-teams'] }), { shared: ['cursor-teams'], skipped: [] });
  assert.deepEqual(w.read(w.fileOf(dir)), { 'cursor-teams': ENTRY(2) });
});

test('share skips a name with no saved sign-in', (t) => {
  const w = world(t, { servers: { 'cursor-outlook': {}, 'cursor-teams': {} }, projects: { src: { content: { 'cursor-outlook': ENTRY(1) } } } });
  const dir = path.join(w.home, 'card');
  fs.mkdirSync(dir);
  assert.deepEqual(share(dir, w.opts), { shared: ['cursor-outlook'], skipped: ['cursor-teams'] });
});

test('unshare removes the name from every project and keeps the rest', (t) => {
  const w = world(t, {
    projects: {
      a: { content: { 'cursor-outlook': ENTRY(1), other: ENTRY(5) } },
      b: { content: { 'cursor-outlook': ENTRY(2) } },
      c: { content: { other: ENTRY(6) } },
      junk: { content: '{"half' },
    },
  });
  assert.equal(unshare('cursor-outlook', w.opts), 2);
  const p = (s) => path.join(w.home, '.cursor', 'projects', s, 'mcp-auth.json');
  assert.deepEqual(w.read(p('a')), { other: ENTRY(5) });
  assert.deepEqual(w.read(p('b')), {});
  assert.deepEqual(w.read(p('c')), { other: ENTRY(6) });
  assert.equal(fs.readFileSync(p('junk'), 'utf8'), '{"half');
});

test("unshare with except keeps that project's entry", (t) => {
  const w = world(t, { projects: { home: { content: { 'cursor-outlook': ENTRY(1) } }, card: { content: { 'cursor-outlook': ENTRY(0), other: ENTRY(5) } } } });
  const keep = path.join(w.home, '.cursor', 'projects', 'home');
  assert.equal(unshare('cursor-outlook', { ...w.opts, except: keep }), 1);
  assert.deepEqual(w.read(path.join(keep, 'mcp-auth.json')), { 'cursor-outlook': ENTRY(1) });
  assert.deepEqual(w.read(path.join(w.home, '.cursor', 'projects', 'card', 'mcp-auth.json')), { other: ENTRY(5) });
});

test('findSource and share with from take the entry from that project only', (t) => {
  const w = world(t, { projects: { home: { content: { 'cursor-outlook': ENTRY(1) }, mtime: 1000 }, stale: { content: { 'cursor-outlook': ENTRY(0) }, mtime: 2000 } } });
  const from = path.join(w.home, '.cursor', 'projects', 'home');
  assert.deepEqual(findSource('cursor-outlook', w.opts), ENTRY(0));
  assert.deepEqual(findSource('cursor-outlook', { ...w.opts, from }), ENTRY(1));
  const dir = path.join(w.home, 'card');
  fs.mkdirSync(dir);
  share(dir, { ...w.opts, names: ['cursor-outlook'], from });
  assert.deepEqual(w.read(w.fileOf(dir)), { 'cursor-outlook': ENTRY(1) });
});
