'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { startServer, login } = require('./helpers/server');
const { startFake } = require('../scripts/fake-mcp-oauth');

const PASSWORD = 'correct horse';

// fetch won't send a Host of our choosing, so a request that names one goes through http.request.
const rawCall = (base, method, url, { cookie, body, headers }) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = http.request({ host: u.hostname, port: u.port, path: url, method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
    let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; });
    res.on('end', () => {
      let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
      const h = new Headers(); for (const [k, v] of Object.entries(res.headers)) if (k !== 'set-cookie') h.set(k, String(v));
      h.getSetCookie = () => res.headers['set-cookie'] || [];
      resolve({ status: res.statusCode, body: json, text, headers: h });
    });
  });
  req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
});
const call = async (base, method, url, { cookie, body, headers } = {}) => {
  if (headers && headers.host) return rawCall(base, method, url, { cookie, body, headers });
  const res = await fetch(base + url, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json, text, headers: res.headers };
};

// The cookie header after a response that may have rotated the session (the sign-in start stores a nonce in it).
const mergeCookie = (cookie, res) => {
  const jar = new Map(cookie.split('; ').map((c) => c.split(/=(.*)/s).slice(0, 2)));
  for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const [k, v] = kv.split(/=(.*)/s); jar.set(k, v); }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

async function ready(t, { env = {}, host } = {}) {
  const fake = await startFake();
  t.after(() => fake.stop());
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-cx-'));
  const d = { vault: path.join(root, 'vault'), data: path.join(root, 'data'), home: path.join(root, 'home') };
  fs.mkdirSync(d.vault); fs.mkdirSync(d.home);
  const srv = await startServer({ ...d, env: { CONNECTOR_UPSTREAM_ATLASSIAN: fake.base, ...env } });
  t.after(async () => { await srv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = srv.base;
  const headers = host ? { host } : {}; // when the allowlist doesn't name 127.0.0.1, the person's browser uses another name
  assert.equal((await call(base, 'POST', '/api/setup/password', { body: { password: PASSWORD }, headers })).status, 200);
  const lr = await call(base, 'POST', '/api/login', { body: { password: PASSWORD }, headers });
  assert.equal(lr.status, 200);
  const cookie = mergeCookie('', lr);
  assert.equal((await call(base, 'POST', '/api/setup/boards', { cookie, headers, body: { labels: ['Work'], timezone: 'Europe/London' } })).status, 200);
  assert.equal((await call(base, 'POST', '/api/setup/finish', { cookie, headers, body: { today: false } })).status, 200);
  return { ...d, base, cookie, srv, fake, headers };
}

const storeKey = (s) => JSON.parse(fs.readFileSync(path.join(s.home, '.vaultos', 'connectors.json'), 'utf8')).relayKey;
const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

async function signIn(s) {
  const st = await call(s.base, 'POST', '/api/connectors/atlassian/start', { cookie: s.cookie });
  assert.equal(st.status, 200);
  s.cookie = mergeCookie(s.cookie, st); // the browser keeps the session the start route wrote the nonce into
  const hop = await fetch(st.body.url, { redirect: 'manual' });
  assert.equal(hop.status, 302);
  return hop.headers.get('location');
}

test('connectors need a session', async (t) => {
  const s = await ready(t);
  assert.equal((await call(s.base, 'GET', '/api/connectors')).status, 401);
  assert.equal((await call(s.base, 'POST', '/api/connectors/atlassian/start')).status, 401);
});

test('GET /api/connectors lists the sixteen connectors not connected, and six planned', async (t) => {
  const s = await ready(t);
  const r = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.connectors.map((c) => c.id), ['atlassian', 'vantage', 'azure', 'entra', 'transcripts', 'teamschats', 'outlookmail', 'outlookcalendar', 'itadmin', 'workiq', 'azuredevops', 'logicmonitor', 'github', 'mslearn', 'context7']);
  assert.equal(r.body.connectors.find((c) => c.id === 'atlassian').state, 'not-connected');
  assert.notEqual(r.body.connectors.find((c) => c.id === 'azure').state, 'connected');
  assert.equal(r.body.planned.length, 6);
  assert.equal(r.body.attention, false);
});

test('the whole Atlassian sign-in over HTTP', async (t) => {
  const s = await ready(t);
  const loc = await signIn(s);
  const u = new URL(loc);
  assert.equal(u.pathname, '/api/connectors/atlassian/callback');
  const cb = await call(s.base, 'GET', u.pathname + u.search, { cookie: s.cookie });
  assert.equal(cb.status, 200);
  assert.match(cb.text, /Atlassian is connected, you can close this tab\./);
  assert.match(cb.text, /new BroadcastChannel\('vaultos-connectors'\)/);
  assert.doesNotMatch(cb.text, /opener/);
  const r = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.equal(r.body.connectors.find((c) => c.id === 'atlassian').state, 'connected');
  assert.ok(!r.text.includes(storeKey(s)));
  const dis = await call(s.base, 'POST', '/api/connectors/atlassian/disconnect', { cookie: s.cookie });
  assert.equal(dis.status, 200);
  const r2 = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.equal(r2.body.connectors.find((c) => c.id === 'atlassian').state, 'not-connected');
});

test('the relay answers tools/list with the key from the store', async (t) => {
  const s = await ready(t);
  const u = new URL(await signIn(s));
  await call(s.base, 'GET', u.pathname + u.search, { cookie: s.cookie });
  const r = await call(s.base, 'POST', '/mcp/atlassian', { body: rpc, headers: { 'x-vaultos-key': storeKey(s) } });
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('tools'), r.text);
  const bad = await call(s.base, 'POST', '/mcp/atlassian', { body: rpc, headers: { 'x-vaultos-key': 'nope' } });
  assert.equal(bad.status, 403);
  assert.equal((await call(s.base, 'POST', '/mcp/atlassian', { body: rpc })).status, 403);
});

test('the relay refuses a non-loopback peer', async (t) => {
  const s = await ready(t);
  const ext = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!ext) return t.skip('no non-internal IPv4 address');
  const port = new URL(s.base).port;
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: ext.address, port, path: '/mcp/atlassian', method: 'POST', headers: { 'x-vaultos-key': storeKey(s), 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(JSON.stringify(rpc));
  });
  // The server may also bind only loopback; a refused connection is equally "not served".
  assert.equal(status, 403);
});

test("the relay works with a Host the allowlist doesn't name", async (t) => {
  const s = await ready(t, { env: { ALLOWED_HOSTS: 'example.test' }, host: 'example.test' });
  assert.equal((await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie })).status, 421); // Host 127.0.0.1 is refused here
  const r = await call(s.base, 'POST', '/mcp/atlassian', { body: rpc, headers: { 'x-vaultos-key': storeKey(s) } });
  assert.equal(r.status, 200); // not connected yet: a JSON-RPC error, but past the Host check
  assert.match(r.text, /isn't connected yet/);
});

test('callback without a session is 401, and with another session\'s state shows the expired sentence', async (t) => {
  const s = await ready(t);
  assert.equal((await call(s.base, 'GET', '/api/connectors/atlassian/callback?code=x&state=y')).status, 401);
  const u = new URL(await signIn(s));
  const other = await login(s.base, PASSWORD); // a second session: no nonce, so another sign-in's state is unknown
  const cb = await call(s.base, 'GET', u.pathname + u.search, { cookie: other });
  assert.equal(cb.status, 200);
  assert.match(cb.text, /This sign-in link has expired\. Start again from VaultOS\./);
  assert.ok(!/connected, you can close/.test(cb.text));
});

test('token route reports a person-facing problem as 400', async (t) => {
  const s = await ready(t);
  const r = await call(s.base, 'POST', '/api/connectors/atlassian/token', { cookie: s.cookie, body: {} });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Enter your email/);
});

test('POST /api/connectors/atlassian/cancel needs a session and ends the pending sign-in', async (t) => {
  const s = await ready(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/atlassian/cancel')).status, 401);
  await signIn(s);
  const before = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.equal(before.body.connectors[0].state, 'connecting');
  assert.equal((await call(s.base, 'POST', '/api/connectors/atlassian/cancel', { cookie: s.cookie })).status, 200);
  const after = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.equal(after.body.connectors[0].state, 'not-connected');
});

test('the callback without a session answers the browser with a page, not JSON', async (t) => {
  const s = await ready(t);
  const r = await call(s.base, 'GET', '/api/connectors/atlassian/callback?code=x&state=y');
  assert.equal(r.status, 401);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(r.text, /Sign in to VaultOS in this browser, then start again from Settings → Connectors\./);
  assert.equal(r.body, null);
});

test('a prototype key as a connector id is a 400 with a sentence, and runs nothing', async (t) => {
  const s = await ready(t);
  for (const id of ['constructor', '__proto__']) {
    for (const verb of ['disconnect', 'test']) {
      const r = await call(s.base, 'POST', `/api/connectors/${id}/${verb}`, { cookie: s.cookie });
      assert.equal(r.status, 400, `${id} ${verb}`);
      assert.match(r.body.error, /Unknown connector/);
    }
  }
});

async function readyWithFakes(t) {
  const gh = await startFake({ noAuth: true });
  const ms = await startFake({ noAuth: true });
  t.after(() => Promise.all([gh.stop(), ms.stop()]));
  const s = await ready(t, { env: { CONNECTOR_UPSTREAM_GITHUB: gh.base, CONNECTOR_UPSTREAM_MSLEARN: ms.base } });
  return s;
}

test('token route saves a github token (200) and refuses mslearn and azure (400)', async (t) => {
  const s = await readyWithFakes(t);
  const ok = await call(s.base, 'POST', '/api/connectors/github/token', { cookie: s.cookie, body: { token: ' ghp_secret123\n' } });
  assert.equal(ok.status, 200);
  assert.ok(!ok.text.includes('ghp_secret123'));
  for (const id of ['mslearn', 'azure', 'nope', 'constructor', '__proto__']) {
    const r = await call(s.base, 'POST', `/api/connectors/${id}/token`, { cookie: s.cookie, body: { token: 'x' } });
    assert.equal(r.status, 400, id);
    assert.equal(typeof r.body.error, 'string', id);
  }
});

test('enable route turns on mslearn (200) and refuses github (400)', async (t) => {
  const s = await readyWithFakes(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/mslearn/enable', { cookie: s.cookie })).status, 200);
  for (const id of ['github', 'atlassian', 'azure', 'entra', 'nope', 'constructor', '__proto__']) {
    const r = await call(s.base, 'POST', `/api/connectors/${id}/enable`, { cookie: s.cookie });
    assert.equal(r.status, 400, id);
    assert.equal(typeof r.body.error, 'string', id);
  }
});

test('token and enable routes need a session (401)', async (t) => {
  const s = await readyWithFakes(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/github/token', { body: { token: 'x' } })).status, 401);
  assert.equal((await call(s.base, 'POST', '/api/connectors/mslearn/enable')).status, 401);
});

test('the atlassian token flow still works through /api/connectors/atlassian/token', async (t) => {
  const s = await readyWithFakes(t);
  const r = await call(s.base, 'POST', '/api/connectors/atlassian/token', { cookie: s.cookie, body: {} });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Enter your email/);
  const az = await call(s.base, 'POST', '/api/connectors/azure/cancel', { cookie: s.cookie });
  assert.equal(az.status, 200);
});

test('Teams transcripts sign-in routes need a session (401)', async (t) => {
  const s = await readyWithFakes(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/transcripts/start', { body: { tenantId: 'x', clientId: 'y' } })).status, 401);
  assert.equal((await call(s.base, 'GET', '/api/connectors/transcripts/status')).status, 401);
  assert.equal((await call(s.base, 'POST', '/api/connectors/transcripts/cancel')).status, 401);
  const bad = await call(s.base, 'POST', '/api/connectors/transcripts/start', { cookie: s.cookie, body: { tenantId: 'x', clientId: 'y' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Directory \(tenant\) ID/);
  assert.deepEqual((await call(s.base, 'GET', '/api/connectors/transcripts/status', { cookie: s.cookie })).body, { status: 'idle' });
});

// ----- browser sign-in for any connector, and Vantage's switch -----
async function readyVantage(t) {
  const vt = await startFake({ shape: 'vantage' }); t.after(() => vt.stop());
  const s = await ready(t, { env: { CONNECTOR_UPSTREAM_VANTAGE: vt.base } });
  return { ...s, vt };
}
const vantageRow = async (s) => (await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie })).body.connectors.find((c) => c.id === 'vantage');

test("vantage start answers a sign-in URL on the fake's /authorize; github start is refused", async (t) => {
  const s = await readyVantage(t);
  const st = await call(s.base, 'POST', '/api/connectors/vantage/start', { cookie: s.cookie });
  assert.equal(st.status, 200);
  const u = new URL(st.body.url);
  assert.equal(u.origin + u.pathname, s.vt.base + '/authorize');
  assert.equal(u.searchParams.get('redirect_uri'), `${s.base}/api/connectors/vantage/callback`);
  const gh = await call(s.base, 'POST', '/api/connectors/github/start', { cookie: s.cookie });
  assert.equal(gh.status, 400);
  assert.equal(gh.body.error, "GitHub doesn't sign in with a browser.");
});

test('the vantage callback page names Vantage, and the row is connected', async (t) => {
  const s = await readyVantage(t);
  const st = await call(s.base, 'POST', '/api/connectors/vantage/start', { cookie: s.cookie });
  s.cookie = mergeCookie(s.cookie, st);
  const loc = new URL((await fetch(st.body.url, { redirect: 'manual' })).headers.get('location'));
  assert.equal(loc.pathname, '/api/connectors/vantage/callback');
  assert.equal(loc.searchParams.get('iss'), s.vt.base);
  const page = await call(s.base, 'GET', loc.pathname + loc.search, { cookie: s.cookie });
  assert.equal(page.status, 200);
  assert.match(page.text, /Vantage is connected, you can close this tab\./);
  assert.equal((await vantageRow(s)).state, 'connected');
});

test('azure, transcripts and teamschats keep their own start routes', async (t) => {
  const s = await ready(t);
  const tr = await call(s.base, 'POST', '/api/connectors/transcripts/start', { cookie: s.cookie, body: {} });
  assert.notEqual(tr.body && tr.body.error, "Teams transcripts doesn't sign in with a browser.");
  const tc = await call(s.base, 'POST', '/api/connectors/teamschats/start', { cookie: s.cookie, body: {} });
  assert.equal(tc.status, 400);
  assert.match(tc.body.error, /Directory \(tenant\) ID/);
});

test('Teams chats sign-in routes need a session (401), and a fresh one is idle', async (t) => {
  const s = await ready(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/teamschats/start', { body: { tenantId: 'x', clientId: 'y' } })).status, 401);
  assert.equal((await call(s.base, 'GET', '/api/connectors/teamschats/status')).status, 401);
  assert.equal((await call(s.base, 'POST', '/api/connectors/teamschats/cancel')).status, 401);
  assert.deepEqual((await call(s.base, 'GET', '/api/connectors/teamschats/status', { cookie: s.cookie })).body, { status: 'idle' });
  assert.equal((await call(s.base, 'POST', '/api/connectors/teamschats/enable', { cookie: s.cookie })).body.error, 'Sign in first.');
});

test('vantage settings stores allowChanges', async (t) => {
  const s = await readyVantage(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/vantage/token', { cookie: s.cookie, body: { token: 'vt-key' } })).status, 200);
  assert.equal((await vantageRow(s)).allowChanges, false);
  const r = await call(s.base, 'POST', '/api/connectors/vantage/settings', { cookie: s.cookie, body: { allowChanges: true } });
  assert.equal(r.status, 200);
  assert.equal((await vantageRow(s)).allowChanges, true);
});

test('vantage settings without a sign-in is refused', async (t) => {
  const s = await readyVantage(t);
  const r = await call(s.base, 'POST', '/api/connectors/vantage/settings', { cookie: s.cookie, body: { allowChanges: true } });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "Vantage isn't connected yet.");
});

test('the generic settings route: IT Admin while off is refused; one without the switch says so; it needs a session', async (t) => {
  const s = await ready(t);
  assert.equal((await call(s.base, 'POST', '/api/connectors/itadmin/settings', { body: { allowChanges: true } })).status, 401);
  const off = await call(s.base, 'POST', '/api/connectors/itadmin/settings', { cookie: s.cookie, body: { allowChanges: true } });
  assert.equal(off.status, 400);
  assert.equal(off.body.error, "Microsoft IT Admin isn't connected yet.");
  const none = await call(s.base, 'POST', '/api/connectors/github/settings', { cookie: s.cookie, body: { allowChanges: true } });
  assert.equal(none.status, 400);
  assert.equal(none.body.error, 'GitHub has no Allow changes setting.');
  const v = (await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie })).body.connectors;
  for (const id of ['itadmin', 'workiq']) assert.equal(v.find((c) => c.id === id).allowChanges, false, id);
});

// ----- Teams chats end to end over HTTP: the real routes and relay, a fake Microsoft (scripts/fake-msapp.js) -----
test('Microsoft IT Admin over HTTP: device-code sign-in, read-only relay to the fake server, Allow changes, sign out', async (t) => {
  const { startFake: startMs } = require('../scripts/fake-msapp');
  const ms = await startMs();
  t.after(() => ms.stop());
  const up = `http://127.0.0.1:${ms.port}`;
  const s = await ready(t, { env: { CONNECTOR_UPSTREAM_ITADMIN: up, CONNECTOR_UPSTREAM_ITADMIN_LOGIN: up } });
  const ids = { tenantId: '11111111-2222-3333-4444-555555555555', clientId: '66666666-7777-8888-9999-000000000000' };
  const st = await call(s.base, 'POST', '/api/connectors/itadmin/start', { cookie: s.cookie, body: ids });
  assert.equal(st.status, 200);
  assert.deepEqual(ms.state.scopes, ['https://mcp.svc.cloud.microsoft/admin/MCP.Server.Access', 'https://mcp.svc.cloud.microsoft/admin/User.Read', 'offline_access']);
  ms.state.approved = true;
  let status;
  for (let i = 0; i < 100; i++) {
    status = (await call(s.base, 'GET', '/api/connectors/itadmin/status', { cookie: s.cookie })).body.status;
    if (status !== 'waiting') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status, 'done');
  const row = async () => (await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie })).body.connectors.find((c) => c.id === 'itadmin');
  const r1 = await row();
  assert.equal(r1.state, 'connected');
  assert.equal(r1.account, 'alex@example.com');
  assert.equal(r1.lastTest.tools, 3);
  assert.equal(r1.allowChanges, false);

  const mcp = async (body) => {
    const r = await call(s.base, 'POST', '/mcp/itadmin', { body: { jsonrpc: '2.0', id: 1, ...body }, headers: { 'x-vaultos-key': storeKey(s), accept: 'application/json, text/event-stream' } });
    const line = r.text.split('\n').find((l) => l.startsWith('data: '));
    return JSON.parse(line ? line.slice(6) : r.text);
  };
  assert.deepEqual((await mcp({ method: 'tools/list' })).result.tools.map((x) => x.name), ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties']);
  const refused = await mcp({ method: 'tools/call', params: { name: 'microsoft_graph_delete', arguments: {} } });
  assert.equal(refused.result.isError, true);
  assert.equal(ms.state.mcpCalls.length, 0);
  assert.equal((await mcp({ method: 'tools/call', params: { name: 'microsoft_graph_get', arguments: {} } })).result.content[0].text, 'fake microsoft_graph_get ran');

  assert.equal((await call(s.base, 'POST', '/api/connectors/itadmin/settings', { cookie: s.cookie, body: { allowChanges: true } })).status, 200);
  assert.equal((await mcp({ method: 'tools/list' })).result.tools.length, 8);
  assert.equal((await row()).allowChanges, true);

  assert.equal((await call(s.base, 'POST', '/api/connectors/itadmin/disconnect', { cookie: s.cookie })).status, 200);
  assert.equal((await mcp({ method: 'tools/list' })).result.tools[0].name, 'vaultos_sign_in');
});

test('Teams chats: sign in with a device code, then an agent lists chats and reads one thread through /mcp/teamschats', async (t) => {
  const { startFake: startMs, CHAT_ID } = require('../scripts/fake-msapp');
  const ms = await startMs();
  t.after(() => ms.stop());
  const up = `http://127.0.0.1:${ms.port}`;
  const s = await ready(t, { env: { CONNECTOR_UPSTREAM_TEAMSCHATS_LOGIN: up, CONNECTOR_UPSTREAM_TEAMSCHATS_GRAPH: up } });
  const ids = { tenantId: '11111111-2222-3333-4444-555555555555', clientId: '66666666-7777-8888-9999-000000000000' };
  const st = await call(s.base, 'POST', '/api/connectors/teamschats/start', { cookie: s.cookie, body: ids });
  assert.equal(st.status, 200);
  assert.equal(st.body.code, 'FAKE1234');
  assert.deepEqual(ms.state.scopes, ['User.Read', 'Chat.Read', 'offline_access']);
  assert.deepEqual([...ms.state.tenants], [ids.tenantId]);
  ms.state.approved = true; // the person entered the code on Microsoft's page
  let status;
  for (let i = 0; i < 100; i++) {
    status = (await call(s.base, 'GET', '/api/connectors/teamschats/status', { cookie: s.cookie })).body.status;
    if (status !== 'waiting') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status, 'done');
  const view = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  const row = view.body.connectors.find((c) => c.id === 'teamschats');
  assert.equal(row.state, 'connected');
  assert.equal(row.account, 'alex@example.com');
  const stored = JSON.parse(fs.readFileSync(path.join(s.home, '.vaultos', 'connectors.json'), 'utf8')).connectors.teamschats;
  assert.match(stored.refreshToken, /^rt-/);
  assert.ok(!view.text.includes(stored.refreshToken));

  const mcp = (body) => call(s.base, 'POST', '/mcp/teamschats', { body: { jsonrpc: '2.0', id: 1, ...body }, headers: { 'x-vaultos-key': storeKey(s) } });
  const tools = await mcp({ method: 'tools/list' });
  assert.deepEqual(tools.body.result.tools.map((x) => x.name), ['chats_list', 'chat_get', 'chats_help']);
  const list = await mcp({ method: 'tools/call', params: { name: 'chats_list', arguments: {} } });
  assert.match(list.body.result.content[0].text, new RegExp(`Release plan · group · id=${CHAT_ID.replace(/\./g, '\\.')}`));
  const thread = await mcp({ method: 'tools/call', params: { name: 'chat_get', arguments: { chatId: CHAT_ID } } });
  const text = thread.body.result.content[0].text;
  assert.match(text, /^Chat: Release plan \(group\)/);
  assert.match(text, /Sam Sample: @Alex Example thanks 👍\n.*Alex Example: Yes\. Shipping Thursday & the notes follow\.\n.*Sam Sample: Is the build green\?/);
  const other = await mcp({ method: 'tools/call', params: { name: 'chat_get', arguments: { chatId: '19:notmine@thread.v2' } } });
  assert.equal(other.body.result.isError, true);
  assert.match(other.body.result.content[0].text, /aren't in it/);
  assert.equal(ms.state.unauthorised, 0);
  assert.equal((await call(s.base, 'POST', '/mcp/teamschats', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status, 403, 'no key, no relay');
});

test('Outlook connectors have their sign-in routes, behind a session; Cursor\'s own are gone', async (t) => {
  const s = await ready(t);
  for (const [m, route] of [['POST', 'outlookmail/start'], ['GET', 'outlookcalendar/status']]) {
    assert.equal((await call(s.base, m, `/api/connectors/${route}`, { body: m === 'POST' ? {} : undefined })).status, 401, route);
  }
  const om = await call(s.base, 'POST', '/api/connectors/outlookmail/start', { cookie: s.cookie, body: { tenantId: 'x', clientId: 'y' } });
  assert.equal(om.status, 400);
  assert.match(om.body.error, /Directory \(tenant\) ID/);
  assert.equal((await call(s.base, 'POST', '/api/connectors/cursor-outlook/finish', { cookie: s.cookie, body: { url: 'http://localhost:8787/callback?code=x&state=y' } })).status, 404);
  const cu = await call(s.base, 'POST', '/api/connectors/cursor-teams/start', { cookie: s.cookie });
  assert.equal(cu.status, 400);
  assert.match(cu.body.error, /Unknown connector/);
  const v = await call(s.base, 'GET', '/api/connectors', { cookie: s.cookie });
  assert.ok(!v.body.connectors.some((c) => c.id.startsWith('cursor-')));
});
