'use strict';
// Removed connectors (Cursor's own Teams and Outlook): their records go at start, and so do the sign-ins VaultOS copied
// into Cursor's projects. Cursor's own entries that VaultOS didn't write stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { forgetRemoved, REMOVED_IDS } = require('../lib/connector-cleanup');
const { createStore } = require('../lib/connector-store');
const { createConnectorService } = require('../lib/connector-service');
const { entryHash } = require('../lib/connector-agents');
const { CONNECTORS } = require('../lib/connectors');

const known = (id) => Object.hasOwn(CONNECTORS, id);
const SIGNIN = { tokens: { access_token: 'at', refresh_token: 'rt' }, clientInfo: { client_id: 'c' } };

function home(t) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-clean-'));
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  return h;
}
function seedStore(h, connectors, written = {}) {
  fs.mkdirSync(path.join(h, '.vaultos'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(h, '.vaultos', 'connectors.json'), JSON.stringify({ version: 1, relayKey: 'k'.repeat(64), connectors, written }), { mode: 0o600 });
}
function seedProject(h, slug, obj) {
  const dir = path.join(h, '.cursor', 'projects', slug);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'mcp-auth.json');
  fs.writeFileSync(f, JSON.stringify(obj), { mode: 0o644 });
  return f;
}
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('REMOVED_IDS names the three Cursor connectors', () => {
  assert.deepEqual(REMOVED_IDS, ['cursor-teams', 'cursor-outlook', 'cursor-outlook-calendar']);
});

test('drops unknown records and strips the three keys from every Cursor project', async (t) => {
  const h = home(t);
  seedStore(h, { 'cursor-outlook': { method: 'cursor', signedIn: true, needsSignIn: true }, azure: { method: 'device-code', account: 'a@example.com' } });
  const a = seedProject(h, 'home-vaultos', { 'cursor-outlook': SIGNIN, 'cursor-teams': SIGNIN, 'other-server': SIGNIN });
  const b = seedProject(h, 'vault-Work-card', { 'cursor-outlook-calendar': SIGNIN, 'other-server': SIGNIN });
  const store = createStore({ home: h });
  await store.load();
  const res = await forgetRemoved({ store, home: h, env: {}, known, log: () => {} });
  assert.deepEqual(res, { records: ['cursor-outlook'], files: 2 });
  for (const f of [a, b]) {
    assert.deepEqual(Object.keys(read(f)), ['other-server']);
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  }
  assert.deepEqual(Object.keys(store.get().connectors), ['azure']);
});

test('CURSOR_DATA_DIR moves where the projects are', async (t) => {
  const h = home(t);
  const data = path.join(h, 'elsewhere');
  seedStore(h, { 'cursor-teams': { method: 'cursor' } });
  const dir = path.join(data, 'projects', 'p');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mcp-auth.json'), JSON.stringify({ 'cursor-teams': SIGNIN }));
  const store = createStore({ home: h });
  await store.load();
  const res = await forgetRemoved({ store, home: h, env: { CURSOR_DATA_DIR: data }, known, log: () => {} });
  assert.equal(res.files, 1);
  assert.deepEqual(read(path.join(dir, 'mcp-auth.json')), {});
});

test("does nothing to Cursor's files when no removed connector was on", async (t) => {
  const h = home(t);
  seedStore(h, { azure: { method: 'device-code', account: 'a@example.com' } });
  const f = seedProject(h, 'home-vaultos', { 'cursor-outlook': SIGNIN });
  const before = fs.readFileSync(f, 'utf8');
  const store = createStore({ home: h });
  await store.load();
  const res = await forgetRemoved({ store, home: h, env: {}, known, log: () => {} });
  assert.deepEqual(res, { records: [], files: 0 });
  assert.equal(fs.readFileSync(f, 'utf8'), before);
});

test('an unreadable project file is logged, not thrown', async (t) => {
  const h = home(t);
  seedStore(h, { 'cursor-outlook': { method: 'cursor' } });
  const good = seedProject(h, 'good', { 'cursor-outlook': SIGNIN });
  const bad = seedProject(h, 'bad', { 'cursor-outlook': SIGNIN });
  fs.chmodSync(path.dirname(bad), 0o500); // the folder can't take the rewritten file
  t.after(() => { try { fs.chmodSync(path.dirname(bad), 0o700); } catch { /* already removed */ } });
  const logs = [];
  const store = createStore({ home: h });
  await store.load();
  const res = await forgetRemoved({ store, home: h, env: {}, known, log: (m) => logs.push(m) });
  assert.deepEqual(read(good), {});
  if (process.getuid && process.getuid() !== 0) { // root writes anywhere: the refusal can't be staged
    assert.equal(res.files, 1);
    assert.equal(logs.length, 1);
    assert.doesNotMatch(logs[0], /rt|at\b/);
  }
});

test("at start the service forgets them: Cursor's VaultOS-written entry goes, a foreign one stays, nothing needs attention", async (t) => {
  const h = home(t);
  const ours = { url: 'https://api.cursor.com/rest-mcp/outlook/mcp' };
  const foreign = { url: 'https://api.cursor.com/rest-mcp/teams/mcp' };
  seedStore(h, { 'cursor-outlook': { method: 'cursor', signedIn: true, needsSignIn: true } }, { cursor: { 'cursor-outlook': entryHash(ours) } });
  fs.mkdirSync(path.join(h, '.cursor'), { recursive: true });
  fs.writeFileSync(path.join(h, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { 'cursor-outlook': ours, 'cursor-teams': foreign } }));
  const svc = createConnectorService({
    home: h, port: 8080, env: {}, fetch: async () => { throw new Error('no network'); },
    run: async () => ({ code: 1, stdout: '', stderr: '' }), installedAgents: async () => ['cursor'],
  });
  await svc.init();
  const servers = read(path.join(h, '.cursor', 'mcp.json')).mcpServers;
  assert.ok(!Object.hasOwn(servers, 'cursor-outlook'));
  assert.deepEqual(servers['cursor-teams'], foreign);
  assert.equal(svc.needsAttention(), false);
  assert.ok(!(await svc.view()).connectors.some((c) => c.id.startsWith('cursor-')));
});
