'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CONNECTORS, PLANNED, baseFor, entryFor } = require('../lib/connectors');

test('every connector has id, label, by, kind and signIn', () => {
  for (const [id, c] of Object.entries(CONNECTORS)) {
    assert.equal(c.id, id);
    for (const k of ['label', 'by', 'kind']) assert.equal(typeof c[k], 'string', `${id}.${k}`);
    assert.ok(Array.isArray(c.signIn) && c.signIn.length > 0, `${id}.signIn`);
  }
  assert.deepEqual(Object.keys(CONNECTORS), ['atlassian', 'vantage', 'azure', 'entra', 'transcripts', 'teamschats', 'outlookmail', 'outlookcalendar', 'itadmin', 'workiq', 'azuredevops', 'logicmonitor', 'github', 'mslearn', 'context7']);
});

test('PLANNED has the six ids in order', () => {
  assert.deepEqual(PLANNED.map((p) => p.id), ['m365', 'notion', 'homeassistant', 'n8n', 'linear', 'sentry']);
  for (const p of PLANNED) for (const k of ['label', 'by', 'mono']) assert.equal(typeof p[k], 'string');
});

test('baseFor uses CONNECTOR_UPSTREAM_ATLASSIAN only for atlassian', () => {
  assert.equal(baseFor('atlassian', {}), 'https://mcp.atlassian.com');
  assert.equal(baseFor('atlassian', { CONNECTOR_UPSTREAM_ATLASSIAN: 'http://127.0.0.1:9' }), 'http://127.0.0.1:9');
  assert.equal(baseFor('azure', { CONNECTOR_UPSTREAM_ATLASSIAN: 'http://127.0.0.1:9' }), undefined);
});

test('Atlassian: OAuth on v2, API tokens on v1 (Atlassian documents tokens for v1 only)', () => {
  assert.equal(CONNECTORS.atlassian.mcpPath, '/v2/mcp');
  assert.equal(CONNECTORS.atlassian.tokenMcpPath, '/v1/mcp');
});

test('entryFor atlassian points at the loopback relay with the key', () => {
  assert.deepEqual(entryFor('atlassian', { port: 8080, key: 'k' }), {
    kind: 'http', url: 'http://127.0.0.1:8080/mcp/atlassian', headers: { 'X-VaultOS-Key': 'k' },
  });
});

test('only Vantage reads the root resource metadata when its own is unusable', () => {
  assert.equal(CONNECTORS.vantage.rootMetadata, true);
  assert.equal(CONNECTORS.atlassian.rootMetadata, undefined);
});

test('entryFor logicmonitor points at the loopback relay with the key', () => {
  assert.deepEqual(entryFor('logicmonitor', { port: 8080, key: 'k' }), {
    kind: 'http', url: 'http://127.0.0.1:8080/mcp/logicmonitor', headers: { 'X-VaultOS-Key': 'k' },
  });
});

test('entryFor azure is read-only unless allowChanges', () => {
  assert.deepEqual(entryFor('azure', { home: '/h' }), { kind: 'stdio', command: '/h/.local/bin/azmcp', args: ['server', 'start', '--read-only'] });
  assert.deepEqual(entryFor('azure', { home: '/h', allowChanges: true }), { kind: 'stdio', command: '/h/.local/bin/azmcp', args: ['server', 'start'] });
});

test('the Azure server is pinned to the version whose --read-only flag was checked', () => {
  assert.match(CONNECTORS.azure.install, /@azure\/mcp@4\.0\.0-beta\.3 /);
});

test('github and mslearn are relayed with the exact catalogue values', () => {
  assert.deepEqual(CONNECTORS.github, {
    id: 'github', label: 'GitHub', by: 'Repos · issues · pull requests', kind: 'relayed', signIn: ['token'],
    base: 'https://api.githubcopilot.com', mcpPath: '/mcp/', tokenHelp: 'https://github.com/settings/personal-access-tokens/new',
  });
  assert.deepEqual(CONNECTORS.mslearn, {
    id: 'mslearn', label: 'Microsoft Learn', by: 'Microsoft docs and code samples', kind: 'relayed', signIn: ['none'],
    base: 'https://learn.microsoft.com', mcpPath: '/api/mcp',
  });
});

test('baseFor reads CONNECTOR_UPSTREAM_<ID> for github and mslearn, not for azure', () => {
  const env = { CONNECTOR_UPSTREAM_GITHUB: 'http://127.0.0.1:1', CONNECTOR_UPSTREAM_MSLEARN: 'http://127.0.0.1:2', CONNECTOR_UPSTREAM_AZURE: 'http://127.0.0.1:3' };
  assert.equal(baseFor('github', env), 'http://127.0.0.1:1');
  assert.equal(baseFor('mslearn', env), 'http://127.0.0.1:2');
  assert.equal(baseFor('github', {}), 'https://api.githubcopilot.com');
  assert.equal(baseFor('mslearn', {}), 'https://learn.microsoft.com');
  assert.equal(baseFor('azure', env), undefined);
});

test('entryFor github and mslearn point at the loopback relay with the key', () => {
  for (const id of ['github', 'mslearn']) {
    assert.deepEqual(entryFor(id, { port: 8080, key: 'k' }), {
      kind: 'http', url: `http://127.0.0.1:8080/mcp/${id}`, headers: { 'X-VaultOS-Key': 'k' },
    });
  }
});

test('context7 is relayed, takes a pasted key, and points agents at the loopback relay', () => {
  assert.deepEqual(CONNECTORS.context7, {
    id: 'context7', label: 'Context7', by: 'Current docs for code libraries', kind: 'relayed', signIn: ['token'],
    base: 'https://mcp.context7.com', mcpPath: '/mcp', tokenHelp: 'https://context7.com/dashboard',
  });
  assert.equal(baseFor('context7', { CONNECTOR_UPSTREAM_CONTEXT7: 'http://127.0.0.1:3' }), 'http://127.0.0.1:3');
  assert.deepEqual(entryFor('context7', { port: 7684, key: 'k' }), { kind: 'http', url: 'http://127.0.0.1:7684/mcp/context7', headers: { 'X-VaultOS-Key': 'k' } });
});

test('transcripts is a builtin that signs in with an app, and gets the relay entry', () => {
  assert.deepEqual(CONNECTORS.transcripts, {
    id: 'transcripts', label: 'Teams transcripts', by: 'Meeting transcripts from an app you register', kind: 'builtin', signIn: ['msapp'],
    scopes: ['OnlineMeetingTranscript.Read.All', 'OnlineMeetings.Read', 'Calendars.Read', 'User.Read', 'offline_access'],
  });
  assert.equal(CONNECTORS.transcripts.scopes.join(' '), require('../lib/connector-msapp').SCOPES);
  assert.deepEqual(entryFor('transcripts', { port: 7684, key: 'k' }), {
    kind: 'http', url: 'http://127.0.0.1:7684/mcp/transcripts', headers: { 'X-VaultOS-Key': 'k' },
  });
});

test('teamschats is a builtin app sign-in with exactly User.Read, Chat.Read and offline_access, and gets the relay entry', () => {
  assert.deepEqual(CONNECTORS.teamschats, {
    id: 'teamschats', label: 'Teams chats', by: 'Your chats, read-only, from an app you register', kind: 'builtin', signIn: ['msapp'],
    scopes: ['User.Read', 'Chat.Read', 'offline_access'], consent: 'Chat.Read',
  });
  assert.deepEqual(entryFor('teamschats', { port: 8080, key: 'k' }), {
    kind: 'http', url: 'http://127.0.0.1:8080/mcp/teamschats', headers: { 'X-VaultOS-Key': 'k' },
  });
});

test('no app sign-in asks for a write, an all-users or an application permission', () => {
  const never = /ReadWrite|Send|\.All$|^ChatMessage\.|^ChannelMessage\.|\.default$/;
  for (const c of Object.values(CONNECTORS).filter((x) => x.signIn.includes('msapp'))) {
    for (const scope of c.scopes) {
      if (c.id === 'transcripts' && scope === 'OnlineMeetingTranscript.Read.All') continue; // delegated, admin-consented; reads only meetings you organised
      assert.doesNotMatch(scope, never, `${c.id}: ${scope}`);
    }
  }
  for (const s of ['Chat.ReadWrite', 'Chat.ReadWrite.All', 'Chat.Read.All', 'ChatMessage.Read.All', 'ChannelMessage.Read.All']) {
    assert.ok(!CONNECTORS.teamschats.scopes.includes(s), s);
  }
});

test('Outlook mail and calendar are app sign-ins with one read scope each', () => {
  assert.deepEqual(CONNECTORS.outlookmail.scopes, ['User.Read', 'Mail.Read', 'offline_access']);
  assert.deepEqual(CONNECTORS.outlookcalendar.scopes, ['User.Read', 'Calendars.Read', 'offline_access']);
  for (const id of ['outlookmail', 'outlookcalendar']) {
    assert.equal(CONNECTORS[id].kind, 'builtin');
    assert.deepEqual(CONNECTORS[id].signIn, ['msapp']);
    assert.ok(!CONNECTORS[id].scopes.some((x) => /Write|Send|\.All$/.test(x)), id);
  }
});

test('no connector is Cursor-only', () => {
  assert.ok(Object.values(CONNECTORS).every((c) => c.kind !== 'cursor' && !c.cursorAlt && !c.agents));
  assert.throws(() => entryFor('cursor-outlook', { port: 8080, key: 'k' }), /Unknown connector: cursor-outlook/);
});

test('IT Admin and Work IQ are relayed app sign-ins on Microsoft\'s own servers, with their scopes', () => {
  assert.deepEqual(CONNECTORS.itadmin, {
    id: 'itadmin', label: 'Microsoft IT Admin', by: 'Entra · Intune, from an app you register', kind: 'relayed', signIn: ['msapp'],
    base: 'https://mcp.svc.cloud.microsoft', mcpPath: '/admin',
    scopes: ['https://mcp.svc.cloud.microsoft/admin/MCP.Server.Access', 'https://mcp.svc.cloud.microsoft/admin/User.Read', 'offline_access'],
    consent: 'MCP.Server.Access',
  });
  assert.deepEqual(CONNECTORS.workiq.scopes, ['fdcc1f02-fc51-4226-8753-f668596af7f7/WorkIQAgent.Ask', 'offline_access']);
  assert.equal(CONNECTORS.workiq.base + CONNECTORS.workiq.mcpPath, 'https://workiq.svc.cloud.microsoft/mcp');
  assert.equal(baseFor('itadmin', { CONNECTOR_UPSTREAM_ITADMIN: 'http://127.0.0.1:5557' }), 'http://127.0.0.1:5557');
  assert.deepEqual(entryFor('workiq', { port: 8080, key: 'k' }), { kind: 'http', url: 'http://127.0.0.1:8080/mcp/workiq', headers: { 'X-VaultOS-Key': 'k' } });
});
