'use strict';
// Microsoft IT Admin and Work IQ: relayed connectors that sign in through the person's own app registration (device
// code). VaultOS holds the token, the relay adds it, and agents see only reading tools until "Allow changes".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createConnectorService, ConnectorError } = require('../lib/connector-service');
const { createRelay, messages } = require('../lib/connector-relay');
const { accountFromToken } = require('../lib/connector-msapp-service');
const T = require('../lib/connector-tools');

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const FAKE = 'https://fake.example.test';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (n) => `${b64({ alg: 'none' })}.${b64({ upn: 'alex@example.com', n })}.sig`;
const ITADMIN_TOOLS = ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties', 'microsoft_graph_post',
  'microsoft_graph_put', 'microsoft_graph_patch', 'microsoft_graph_delete', 'request_access'];
const WORKIQ_TOOLS = ['fetch', 'fetch_blob', 'call_function', 'ask', 'retrieve', 'list_agents', 'get_schema', 'search_paths',
  'create_entity', 'update_entity', 'delete_entity', 'do_action'];
const ITADMIN_SCOPE = 'https://mcp.svc.cloud.microsoft/admin/MCP.Server.Access https://mcp.svc.cloud.microsoft/admin/User.Read offline_access';
const WORKIQ_SCOPE = 'fdcc1f02-fc51-4226-8753-f668596af7f7/WorkIQAgent.Ask offline_access';

const settle = () => new Promise((r) => setTimeout(r, 2));
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// A fake Microsoft: the login side, and both MCP servers. Tokens rotate on refresh; the MCP side takes only a live
// access token. s.mcp401 = n: the next n MCP calls answer 401. s.mcp403: every MCP call answers 403. s.refresh = 'refuse': the next refresh is invalid_grant.
function fakeNet(s = {}) {
  s.log = []; s.calls = []; s.issued = new Set(); s.n = 0; s.mcp401 = s.mcp401 || 0;
  const issue = () => { s.n++; const at = jwt(s.n); s.issued.add(at); return { access_token: at, refresh_token: `rt-${s.n}`, expires_in: 3600 }; };
  s.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    s.log.push({ url: String(url), init });
    if (u.pathname.endsWith('/devicecode')) return json(200, { device_code: 'dc', user_code: 'ADMN1234', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 1 });
    if (u.pathname.endsWith('/token')) {
      const form = new URLSearchParams(String(init.body));
      if (s.deviceMode === 'consent') return json(400, { error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented.\r\nTrace ID: t' });
      if (form.get('grant_type') === 'refresh_token' && s.refresh === 'refuse') { s.refresh = null; return json(400, { error: 'invalid_grant', error_description: 'AADSTS50173: revoked\r\nTrace ID: t' }); }
      return json(200, issue());
    }
    if (u.pathname === '/admin' || u.pathname === '/mcp') {
      const auth = String((init.headers || {}).authorization || '');
      const tok = auth.replace(/^Bearer /, '');
      if (s.mcp401 > 0 || !s.issued.has(tok)) {
        if (s.mcp401 > 0) s.mcp401--;
        return json(401, { error: 'InvalidAuthenticationToken' }, { 'www-authenticate': 'Bearer resource_metadata="x"' });
      }
      if (s.mcp403) return json(403, { error: { code: 'Forbidden', message: 'Forbidden' } });
      const msg = JSON.parse(String(init.body));
      if (msg.method === 'initialize') return json(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake' } } }, { 'mcp-session-id': 'sess' });
      if (msg.id === undefined) return new Response(null, { status: 202 });
      if (msg.method === 'tools/list') {
        const names = u.pathname === '/admin' ? ITADMIN_TOOLS : WORKIQ_TOOLS;
        const out = { jsonrpc: '2.0', id: msg.id, result: { tools: names.map((name) => ({ name, inputSchema: { type: 'object' } })) } };
        return new Response(`event: message\ndata: ${JSON.stringify(out)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (msg.method === 'tools/call') {
        s.calls.push({ path: u.pathname, name: msg.params.name, auth });
        return json(200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `ran ${msg.params.name}` }] } });
      }
      return json(200, { jsonrpc: '2.0', id: msg.id, result: {} });
    }
    return json(404, {});
  };
  return s;
}

const ENV = { CONNECTOR_UPSTREAM_ITADMIN: FAKE, CONNECTOR_UPSTREAM_ITADMIN_LOGIN: FAKE, CONNECTOR_UPSTREAM_WORKIQ: FAKE, CONNECTOR_UPSTREAM_WORKIQ_LOGIN: FAKE };
async function setup(t, net = fakeNet()) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-msr-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const svc = createConnectorService({
    home, port: 8080, env: ENV, fetch: net.fetch, run: async () => ({ code: 0, stdout: '', stderr: '' }),
    now: () => 1000000, sleep: () => new Promise((r) => setImmediate(r)), installedAgents: async () => ['claude', 'cursor'],
  });
  await svc.init();
  return { svc, home, net };
}
const storeFile = (home) => path.join(home, '.vaultos', 'connectors.json');
const record = (home, id) => JSON.parse(fs.readFileSync(storeFile(home), 'utf8')).connectors[id];
const row = async (svc, id) => (await svc.view()).connectors.find((c) => c.id === id);
const untilDone = async (svc, id) => { for (let i = 0; i < 1000 && (await svc.msappStatus(id)).status === 'waiting'; i++) await settle(); };
async function signIn(svc, id) { await svc.msappStart(id, { tenantId: TENANT, clientId: CLIENT }); await untilDone(svc, id); }

// One relay for a test; post() sends one JSON-RPC message the way an agent does.
async function relayFor(t, svc, net) {
  const server = http.createServer(createRelay({ getKey: () => 'k', target: (x, o) => svc.relayTarget(x, o), fetch: net.fetch }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return async (id, method, params) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/mcp/${id}`, {
      method: 'POST', headers: { 'x-vaultos-key': 'k', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await res.text();
    const data = /text\/event-stream/.test(res.headers.get('content-type') || '') ? text.split('\n').find((l) => l.startsWith('data: ')).slice(6) : text;
    return { status: res.status, json: JSON.parse(data) };
  };
}
const toolNames = (r) => r.json.result.tools.map((x) => x.name);
const forms = (net) => net.log.filter((l) => /\/(devicecode|token)$/.test(new URL(l.url).pathname)).map((l) => new URLSearchParams(String(l.init.body)));

test('itadmin sign-in asks for the admin server scopes', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'itadmin');
  assert.equal(forms(net)[0].get('scope'), ITADMIN_SCOPE);
  assert.ok(net.log.some((l) => l.url === `${FAKE}/${TENANT}/oauth2/v2.0/devicecode`));
});

test('workiq sign-in asks for WorkIQAgent.Ask', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'workiq');
  assert.equal(forms(net)[0].get('scope'), WORKIQ_SCOPE);
});

test('after sign-in the row is connected with the account from the token and 3 visible tools', async (t) => {
  const { svc, home } = await setup(t);
  await signIn(svc, 'itadmin');
  const v = await row(svc, 'itadmin');
  assert.equal(v.state, 'connected');
  assert.equal(v.account, 'alex@example.com');
  assert.equal(v.lastTest.ok, true);
  assert.equal(v.lastTest.tools, 3);
  assert.equal(v.allowChanges, false);
  assert.equal(v.tenantId, TENANT);
  const all = JSON.stringify(await svc.view());
  assert.ok(!all.includes('rt-') && !all.includes('.sig'), 'no token in the view');
  assert.equal(fs.statSync(storeFile(home)).mode & 0o777, 0o600);
});

test('read-only: tools/list shows 3, a write is refused without reaching Microsoft', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'itadmin');
  const post = await relayFor(t, svc, net);
  assert.deepEqual(toolNames(await post('itadmin', 'tools/list', {})), ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties']);
  const w = await post('itadmin', 'tools/call', { name: 'microsoft_graph_post', arguments: { url: '/users' } });
  assert.equal(w.json.result.isError, true);
  assert.equal(w.json.result.content[0].text, T.itadminReadOnly.refusal('microsoft_graph_post'));
  assert.equal(net.calls.length, 0);
  const r = await post('itadmin', 'tools/call', { name: 'microsoft_graph_get', arguments: { url: '/me' } });
  assert.equal(r.json.result.content[0].text, 'ran microsoft_graph_get');
  assert.match(net.calls[0].auth, /^Bearer .+\.sig$/);
});

test('Allow changes applies to the next call', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'itadmin');
  const post = await relayFor(t, svc, net);
  await svc.settings('itadmin', { allowChanges: true });
  assert.equal(toolNames(await post('itadmin', 'tools/list', {})).length, 8);
  await post('itadmin', 'tools/call', { name: 'microsoft_graph_post', arguments: {} });
  assert.deepEqual(net.calls.map((c) => c.name), ['microsoft_graph_post']);
  assert.equal((await row(svc, 'itadmin')).allowChanges, true);
  await svc.settings('itadmin', { allowChanges: false });
  assert.equal(toolNames(await post('itadmin', 'tools/list', {})).length, 3);
  await svc.settings('itadmin', { allowChanges: 'yes' }); // not a boolean: ignored
  assert.equal((await row(svc, 'itadmin')).allowChanges, false);
});

test('Work IQ read-only shows 8 tools and refuses do_action', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'workiq');
  const post = await relayFor(t, svc, net);
  assert.deepEqual(toolNames(await post('workiq', 'tools/list', {})), ['ask', 'retrieve', 'fetch', 'search_paths', 'get_schema', 'fetch_blob', 'call_function', 'list_agents']);
  const w = await post('workiq', 'tools/call', { name: 'do_action', arguments: { actionUrl: '/me/sendMail' } });
  assert.equal(w.json.result.isError, true);
  assert.equal(net.calls.length, 0);
  assert.equal((await row(svc, 'workiq')).lastTest.tools, 8);
});

test('automations stay read only with Allow changes on', async (t) => {
  const { svc } = await setup(t);
  await signIn(svc, 'itadmin');
  await svc.settings('itadmin', { allowChanges: true });
  assert.equal(svc.relayTarget('itadmin', { automation: true }).tools, T.itadminReadOnly);
  assert.equal(svc.relayTarget('itadmin').tools, undefined);
});

test('an expired access token is renewed once and the call retried', async (t) => {
  const { svc, net, home } = await setup(t);
  await signIn(svc, 'itadmin');
  const before = record(home, 'itadmin').refreshToken;
  const post = await relayFor(t, svc, net);
  net.mcp401 = 1;
  const r = await post('itadmin', 'tools/call', { name: 'microsoft_graph_get', arguments: {} });
  assert.equal(r.json.result.content[0].text, 'ran microsoft_graph_get');
  assert.ok(forms(net).some((f) => f.get('grant_type') === 'refresh_token'));
  assert.notEqual(record(home, 'itadmin').refreshToken, before, 'the rotated refresh token is saved');
});

test('a refused refresh tells the agent to sign in again', async (t) => {
  const { svc, net } = await setup(t);
  await signIn(svc, 'itadmin');
  const post = await relayFor(t, svc, net);
  net.mcp401 = 1; net.refresh = 'refuse';
  const r = await post('itadmin', 'tools/list', {});
  assert.equal(r.json.result.tools[0].name, 'vaultos_sign_in');
  assert.equal(r.json.result.tools[0].description, messages.expired('Microsoft IT Admin'));
  assert.equal((await row(svc, 'itadmin')).state, 'needs-sign-in');
});

test('a consent refusal on IT Admin names MCP.Server.Access', async (t) => {
  const { svc } = await setup(t, fakeNet({ deviceMode: 'consent' }));
  await svc.msappStart('itadmin', { tenantId: TENANT, clientId: CLIENT });
  await untilDone(svc, 'itadmin');
  const s = await svc.msappStatus('itadmin');
  assert.equal(s.status, 'failed');
  assert.match(s.error, /MCP\.Server\.Access/);
  assert.doesNotMatch(s.error, /Chat\.Read/);
});

test('sign out keeps the IDs and Allow changes, and the relay answers the sign-in placeholder', async (t) => {
  const { svc, net, home } = await setup(t);
  await signIn(svc, 'itadmin');
  await svc.settings('itadmin', { allowChanges: true });
  await svc.disconnect('itadmin');
  assert.deepEqual(record(home, 'itadmin'), { method: 'msapp', tenantId: TENANT, clientId: CLIENT, allowChanges: true });
  const post = await relayFor(t, svc, net);
  const r = await post('itadmin', 'tools/list', {});
  assert.equal(r.json.result.tools[0].name, 'vaultos_sign_in');
  assert.equal(r.json.result.tools[0].description, messages.notConnected('Microsoft IT Admin'));
  await signIn(svc, 'itadmin');
  assert.equal(record(home, 'itadmin').allowChanges, true, 'signing in again keeps the setting');
});

test('signing in with a different tenant or app turns Allow changes off', async (t) => {
  const { svc, home } = await setup(t);
  await signIn(svc, 'itadmin');
  await svc.settings('itadmin', { allowChanges: true });
  const OTHER = '99999999-8888-7777-6666-555555555555';
  await svc.msappStart('itadmin', { tenantId: OTHER, clientId: CLIENT });
  await untilDone(svc, 'itadmin');
  assert.equal(record(home, 'itadmin').tenantId, OTHER);
  assert.notEqual(record(home, 'itadmin').allowChanges, true);
  assert.equal((await row(svc, 'itadmin')).allowChanges, false);
});

test('Work IQ answering 403 says what to check instead of a bare status', async (t) => {
  const net = fakeNet({ mcp403: true });
  const { svc } = await setup(t, net);
  await signIn(svc, 'workiq');
  const v = await row(svc, 'workiq');
  assert.equal(v.lastTest.ok, false);
  assert.doesNotMatch(v.lastTest.error, /answered 403/);
  assert.match(v.lastTest.error, /Work IQ MCP policy/);
  assert.match(v.lastTest.error, /Copilot licence/);
});

test('settings refuses entra, unknown ids, and a connector that is off', async (t) => {
  const { svc } = await setup(t);
  await assert.rejects(svc.settings('entra', { allowChanges: true }), (e) => e instanceof ConnectorError);
  await assert.rejects(svc.settings('constructor', { allowChanges: true }), /Unknown connector/);
  await assert.rejects(svc.settings('workiq', { allowChanges: true }), /Work IQ isn't connected yet/);
});

test('agents get the loopback entry, with no token', async (t) => {
  const { svc, home } = await setup(t);
  await signIn(svc, 'itadmin');
  const cursor = JSON.parse(fs.readFileSync(path.join(home, '.cursor/mcp.json'), 'utf8')).mcpServers;
  assert.equal(cursor.itadmin.url, 'http://127.0.0.1:8080/mcp/itadmin');
  assert.equal(typeof cursor.itadmin.headers['X-VaultOS-Key'], 'string');
  assert.ok(!JSON.stringify(cursor).includes('.sig'));
});

test('accountFromToken reads upn or preferred_username and is quiet on anything odd', () => {
  assert.equal(accountFromToken(`${b64({})}.${b64({ upn: 'a@example.com' })}.s`), 'a@example.com');
  assert.equal(accountFromToken(`${b64({})}.${b64({ preferred_username: 'b@example.com' })}.s`), 'b@example.com');
  assert.equal(accountFromToken('not-a-jwt'), null);
  assert.equal(accountFromToken('a.%%%.c'), null);
  assert.equal(accountFromToken(`${b64({})}.${b64({ upn: 42 })}.s`), null);
  assert.equal(accountFromToken(undefined), null);
});
