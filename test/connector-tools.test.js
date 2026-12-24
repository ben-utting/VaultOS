'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/connector-tools');

const V = T.vantageReadOnly;
const names = (msg) => msg.result.tools.map((x) => x.name);
const listMsg = (list) => ({ jsonrpc: '2.0', id: 1, result: { tools: list.map((name) => ({ name, inputSchema: { type: 'object' } })) } });

test('vantageReadOnly allows get/list/query and hides writes, token lists and unknown verbs', () => {
  for (const n of ['query-costs', 'get-myself', 'list-budgets']) assert.equal(V.allow(n), true, n);
  for (const n of ['create-budget', 'delete-folder', 'add-team-member', 'print-version', 'list-ingest-tokens',
    'list-enrichment-source-ingest-tokens', 'new-thing', '', undefined]) assert.equal(V.allow(n), false, String(n));
  assert.equal(V.first[0], 'query-costs');
  assert.equal(V.first.length, 30);
});

test('tools are ordered by first, then by name', () => {
  assert.deepEqual(names(T.filterToolsMessage(listMsg(['list-zeta', 'get-myself', 'query-costs', 'list-alpha', 'create-x']), V)),
    ['query-costs', 'get-myself', 'list-alpha', 'list-zeta']);
});

test('an SSE tools/list keeps its notification and id lines and handles a two-line data payload', () => {
  const note = '{"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}';
  const result = JSON.stringify(listMsg(['create-budget', 'list-budgets', 'query-costs']));
  const cut = result.indexOf('"tools":');
  const text = `event: message\ndata: ${note}\n\nevent: message\nid: 1\ndata: ${result.slice(0, cut)}\ndata: ${result.slice(cut)}\n\n`;
  const out = T.rewriteToolsList(text, 'text/event-stream', V);
  assert.ok(out.endsWith('\n\n'));
  const events = out.split('\n\n').filter(Boolean);
  assert.equal(events.length, 2);
  assert.equal(events[0], `event: message\ndata: ${note}`);
  const lines = events[1].split('\n');
  assert.deepEqual(lines.slice(0, 2), ['event: message', 'id: 1']);
  assert.deepEqual(names(JSON.parse(lines[2].slice(6))), ['query-costs', 'list-budgets']);
});

test('an SSE event with empty data (a priming event) passes through unchanged', () => {
  const result = JSON.stringify(listMsg(['create-budget', 'list-budgets']));
  const text = `id: prime-1\ndata: \n\nid: prime-2\ndata:\n\nevent: message\nid: 1\ndata: ${result}\n\n`;
  const events = T.rewriteToolsList(text, 'text/event-stream', V).split('\n\n').filter(Boolean);
  assert.equal(events[0], 'id: prime-1\ndata: ');
  assert.equal(events[1], 'id: prime-2\ndata:');
  assert.deepEqual(names(JSON.parse(events[2].split('\n').find((l) => l.startsWith('data: ')).slice(6))), ['list-budgets']);
});

test('a JSON tools/list is filtered', () => {
  const out = T.rewriteToolsList(JSON.stringify(listMsg(['delete-folder', 'list-budgets'])), 'application/json', V);
  assert.deepEqual(names(JSON.parse(out)), ['list-budgets']);
});

test('unparseable input throws', () => {
  assert.throws(() => T.rewriteToolsList('{not json', 'application/json', V));
  assert.throws(() => T.rewriteToolsList('event: message\ndata: {nope\n\n', 'text/event-stream', V));
});

test('hiddenCallReply carries the exact copy and the request id, and leaves allowed calls alone', () => {
  assert.deepEqual(T.hiddenCallReply({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'create-budget' } }, V), {
    jsonrpc: '2.0', id: 7,
    result: { isError: true, content: [{ type: 'text', text: 'VaultOS lets agents read Vantage only. Turn on Allow changes in Settings → Connectors to use create-budget.' }] },
  });
  assert.equal(T.hiddenCallReply({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'query-costs' } }, V), null);
  assert.equal(T.hiddenCallReply({ jsonrpc: '2.0', id: 9, method: 'tools/list' }, V), null);
});

test('atlassianReadOnly lets only reads through', () => {
  const A = T.atlassianReadOnly;
  for (const n of ['getJiraIssue', 'searchJiraIssuesUsingJql', 'getVisibleJiraProjects', 'getTransitionsForJiraIssue',
    'lookupJiraAccountId', 'getConfluencePage', 'searchConfluenceUsingCql', 'getPagesInConfluenceSpace', 'atlassianUserInfo',
    'getAccessibleAtlassianResources', 'search', 'fetch']) assert.equal(A.allow(n), true, n);
  for (const n of ['createJiraIssue', 'editJiraIssue', 'transitionJiraIssue', 'addCommentToJiraIssue', 'addWorklogToJiraIssue',
    'createConfluencePage', 'updateConfluencePage', 'createConfluenceFooterComment', 'createConfluenceInlineComment',
    'createIssueLink', 'getaway', '', undefined]) assert.equal(A.allow(n), false, String(n));
  assert.deepEqual(A.first, []);
});

test('githubReadOnly lets only get_, list_ and search_ through', () => {
  const G = T.githubReadOnly;
  for (const n of ['get_me', 'get_issue', 'list_issues', 'search_code', 'get_file_contents', 'list_commits']) {
    assert.equal(G.allow(n), true, n);
  }
  for (const n of ['create_issue', 'update_issue', 'add_issue_comment', 'create_pull_request', 'merge_pull_request',
    'push_files', 'create_or_update_file', 'delete_file', 'create_branch', 'fork_repository', 'assign_copilot_to_issue',
    'request_copilot_review']) assert.equal(G.allow(n), false, n);
  assert.deepEqual(G.first, []);
});

test('refusals name the tool', () => {
  assert.equal(T.atlassianReadOnly.refusal('editJiraIssue'),
    'VaultOS lets automations read Atlassian only, so editJiraIssue is off.');
  assert.equal(T.githubReadOnly.refusal('create_issue'),
    'VaultOS lets automations read GitHub only, so create_issue is off.');
});

test('automationFilter maps ids', () => {
  assert.equal(T.automationFilter('vantage'), T.vantageReadOnly);
  assert.equal(T.automationFilter('atlassian'), T.atlassianReadOnly);
  assert.equal(T.automationFilter('github'), T.githubReadOnly);
  assert.equal(T.automationFilter('mslearn'), null);
});

// ---- Microsoft IT Admin and Work IQ (2026-12-11) ----
test('itadminReadOnly lets agents read Entra and Intune only', () => {
  const F = T.itadminReadOnly;
  for (const n of ['microsoft_graph_get', 'microsoft_graph_list_properties', 'microsoft_graph_suggest_queries']) assert.equal(F.allow(n), true, n);
  for (const n of ['microsoft_graph_post', 'microsoft_graph_put', 'microsoft_graph_patch', 'microsoft_graph_delete', 'request_access',
    'microsoft_graph_new_thing', '', undefined]) assert.equal(F.allow(n), false, String(n));
  assert.deepEqual(F.first, ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties']);
  assert.match(F.refusal('microsoft_graph_post'), /Allow changes/);
  assert.match(F.refusal('microsoft_graph_post'), /microsoft_graph_post/);
});

test('workiqReadOnly lets agents read Microsoft 365 only', () => {
  const F = T.workiqReadOnly;
  for (const n of ['fetch', 'fetch_blob', 'call_function', 'ask', 'retrieve', 'list_agents', 'get_schema', 'search_paths']) assert.equal(F.allow(n), true, n);
  for (const n of ['create_entity', 'update_entity', 'delete_entity', 'do_action', 'send_mail', '', undefined]) assert.equal(F.allow(n), false, String(n));
  assert.deepEqual(F.first, ['ask', 'retrieve', 'fetch', 'search_paths', 'get_schema', 'fetch_blob', 'call_function', 'list_agents']);
  assert.match(F.refusal('do_action'), /Allow changes/);
});

test('automations and the read-only map use them', () => {
  assert.equal(T.automationFilter('itadmin'), T.itadminReadOnly);
  assert.equal(T.automationFilter('workiq'), T.workiqReadOnly);
  assert.deepEqual(Object.keys(T.READ_ONLY), ['vantage', 'itadmin', 'workiq']);
  assert.equal(T.READ_ONLY.vantage, T.vantageReadOnly);
});

test('an SSE tools/list from the IT Admin server is filtered to its 3 read tools', () => {
  const all = ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties', 'microsoft_graph_post',
    'microsoft_graph_put', 'microsoft_graph_patch', 'microsoft_graph_delete', 'request_access'];
  const out = T.rewriteToolsList(`event: message\ndata: ${JSON.stringify(listMsg(all))}\n\n`, 'text/event-stream', T.itadminReadOnly);
  const data = JSON.parse(out.split('\n').find((l) => l.startsWith('data: ')).slice(6));
  assert.deepEqual(names(data), ['microsoft_graph_suggest_queries', 'microsoft_graph_get', 'microsoft_graph_list_properties']);
});
