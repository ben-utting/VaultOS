'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../lib/agents');

const HOOK_SRC = path.join(__dirname, '..', 'hooks', 'vaultos-state.js');
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
const readSettings = (h) => fs.readFileSync(path.join(h, '.claude', 'settings.json'), 'utf8');

test('shellQuote escapes single quotes', () => {
  assert.equal(A.shellQuote("it's"), "'it'\\''s'");
});

test('startCommand fills the prompt', () => {
  assert.equal(A.startCommand(A.PROFILES.claude, 'Catch me up'), "claude 'Catch me up'");
});

test('custom start template', () => {
  const p = A.profileFor({ agent: { profile: 'custom', custom: { label: 'Aider', detect: 'aider', start: 'aider --message {prompt}' } } });
  assert.equal(A.startCommand(p, 'x'), "aider --message 'x'");
  assert.deepEqual(p.detect, ['aider']);
  assert.deepEqual(p.proc, ['aider']);
  assert.equal(p.hooks, null);
});

test('profileFor none is null; builtins resolve', () => {
  assert.equal(A.profileFor({ agent: { profile: 'none' } }), null);
  assert.equal(A.profileFor({ agent: { profile: 'cursor' } }).id, 'cursor');
  assert.equal(A.profileFor({ agent: { profile: 'claude' } }).hooks, 'claude');
});

test('isInstalled tries each detect name', async () => {
  const seen = [];
  const run = async (c) => { seen.push(c); return { code: c === "command -v -- 'cursor-agent'" ? 0 : 1 }; };
  assert.equal(await A.isInstalled(A.PROFILES.cursor, { run }), true);
  assert.deepEqual(seen, ["command -v -- 'agent'", "command -v -- 'cursor-agent'"]);
  assert.equal(await A.isInstalled(A.PROFILES.claude, { run: async () => ({ code: 1 }) }), false);
});

test('installClaudeHook writes the hook and 8 events', async () => {
  const h = tmpHome();
  assert.equal(await A.installClaudeHook(h, HOOK_SRC), true);
  assert.equal(fs.readFileSync(path.join(h, '.claude', 'hooks', 'vaultos-state.js'), 'utf8'), fs.readFileSync(HOOK_SRC, 'utf8'));
  const s = JSON.parse(readSettings(h));
  assert.equal(Object.keys(s.hooks).length, 8);
  for (const ev of A.HOOK_EVENTS) {
    assert.deepEqual(s.hooks[ev], [{ hooks: [{ type: 'command', command: A.HOOK_CMD, timeout: 5 }] }]);
  }
});

test('installClaudeHook is idempotent', async () => {
  const h = tmpHome();
  await A.installClaudeHook(h, HOOK_SRC);
  const before = readSettings(h);
  assert.equal(await A.installClaudeHook(h, HOOK_SRC), false);
  assert.equal(readSettings(h), before);
});

test('installClaudeHook keeps other settings and hooks', async () => {
  const h = tmpHome();
  fs.mkdirSync(path.join(h, '.claude'));
  fs.writeFileSync(path.join(h, '.claude', 'settings.json'),
    JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
  await A.installClaudeHook(h, HOOK_SRC);
  const s = JSON.parse(readSettings(h));
  assert.equal(s.model, 'x');
  assert.equal(s.hooks.Stop.length, 2);
  assert.equal(s.hooks.Stop[0].hooks[0].command, 'echo hi');
  assert.equal(s.hooks.Stop[1].hooks[0].command, A.HOOK_CMD);
});

// An agent without hooks (spec R2.5): working takes at least 2s of steady output, some of it in the last 8s.
test('processState', () => {
  assert.equal(A.processState({ activeQuietMs: 100, runMs: 2000 }), 'working');
  assert.equal(A.processState({ activeQuietMs: 7900, runMs: 5000 }), 'working');
  assert.equal(A.processState({ activeQuietMs: 100, runMs: 1500 }), 'idle', 'a single burst (a redraw) is not work');
  assert.equal(A.processState({ activeQuietMs: 9000, runMs: 3000 }), 'idle', 'quiet for 8s: idle again');
  assert.equal(A.processState({ activeQuietMs: Infinity, runMs: 0 }), 'idle', 'nothing printed yet: idle');
});

// What each agent printed in the image on 2026-12-22, signed in and signed out (account details cut).
test('signedIn reads each agent\'s own answer, and null when it can\'t tell', async () => {
  const says = async (id, r) => { const seen = []; const v = await A.signedIn(A.PROFILES[id], { run: async (c) => { seen.push(c); return r; } }); return [v, seen]; };
  assert.deepEqual(await says('cursor', { code: 0, out: '{\n  "status": "authenticated",\n  "isAuthenticated": true,\n  "userInfo": { "email": "a@b.c" }\n}\n' }), [true, ['exec agent status --format json']]);
  assert.equal((await says('cursor', { code: 0, out: '{"status":"unauthenticated","isAuthenticated":false}' }))[0], false);
  assert.deepEqual(await says('claude', { code: 0, out: 'a line from .profile\n{ "loggedIn": true, "authMethod": "claude.ai" }' }), [true, ['exec claude auth status']]);
  assert.equal((await says('claude', { code: 1, out: '{ "loggedIn": false, "authMethod": "none" }' }))[0], false);
  assert.deepEqual(await says('codex', { code: 0, out: 'Logged in using ChatGPT\n' }), [true, ['exec codex login status']]);
  assert.equal((await says('codex', { code: 1, out: 'WARNING: no aliases\nNot logged in\n' }))[0], false);
  // An old version without the command, a timeout, or nothing useful: not "signed out".
  for (const id of ['cursor', 'claude', 'codex']) {
    assert.equal((await says(id, { code: 1, out: "error: unknown command 'status'" }))[0], null, id);
    assert.equal((await says(id, { code: 0, out: '1.0\n' }))[0], null, id);
    assert.equal((await says(id, { code: 0, out: '{ not json }' }))[0], null, id);
  }
  assert.deepEqual(await says('pi', { code: 0, out: '' }), [null, []], 'an agent with no way to ask is not run at all');
  assert.equal(await A.signedIn(A.PROFILES.cursor, { run: async () => { throw new Error('spawn'); } }), null);
});

test('isInstalled quotes the name it checks', async () => {
  const seen = [];
  await A.isInstalled({ detect: ['x; touch pwned'] }, { run: async (c) => { seen.push(c); return { code: 1 }; } });
  assert.deepEqual(seen, [`command -v -- 'x; touch pwned'`]);
});

test('eight built-in profiles with the spec labels, makers and tiers', () => {
  assert.deepEqual(A.PROFILE_IDS, ['claude', 'cursor', 'pi', 'codex', 'antigravity', 'copilot', 'opencode', 'kilo', 'custom', 'none']);
  assert.deepEqual(Object.values(A.PROFILES).filter((p) => p.tier === 'tested').map((p) => p.id), ['claude', 'cursor', 'pi']);
  assert.deepEqual(Object.values(A.PROFILES).filter((p) => p.tier === 'more').map((p) => p.id), ['codex', 'antigravity', 'copilot', 'opencode', 'kilo']);
  assert.equal(A.PROFILES.antigravity.label, 'Antigravity CLI');
  assert.equal(A.PROFILES.antigravity.maker, 'Google');
  assert.equal(A.PROFILES.pi.loginNote, 'Then type /login');
  for (const p of Object.values(A.PROFILES)) {
    assert.ok(p.detect.length && p.proc.length && p.start.includes('{prompt}'), p.id);
    assert.ok(p.install === null || /--prefix ~\/\.local|curl/.test(p.install), p.id);
  }
});

// Agents in a terminal are known by the foreground process's whole command line (spec 2026-11-12 §3.2).
test('detectAgent knows an agent by its program name', () => {
  const P = A.agentProfiles({ agent: { profile: 'cursor' } });
  assert.equal(A.detectAgent(['claude'], P), 'claude');
  assert.equal(A.detectAgent(['/home/u/.local/bin/agent', '--use-system-ca', '/x/index.js'], P), 'cursor');
  assert.equal(A.detectAgent(['cursor-agent'], P), 'cursor');
  assert.equal(A.detectAgent(['pi'], P), 'pi');
  assert.equal(A.detectAgent(['agy', '-i'], P), 'antigravity');
});

test('detectAgent knows node-wrapped agents and renamed wrappers by their install path', () => {
  const P = A.agentProfiles({});
  assert.equal(A.detectAgent(['node', '/usr/lib/node_modules/@openai/codex/bin/codex.js'], P), 'codex');
  assert.equal(A.detectAgent(['node', '/h/.local/lib/node_modules/@github/copilot/index.js'], P), 'copilot');
  assert.equal(A.detectAgent(['node', '/h/.local/lib/node_modules/@kilocode/cli/dist/index.js'], P), 'kilo');
  assert.equal(A.detectAgent(['node', '/h/.npm/_npx/1/node_modules/@anthropic-ai/claude-code/cli.js'], P), 'claude');
  assert.equal(A.detectAgent(['/h/.local/bin/agent.real', '--use-system-ca', '/h/.local/share/cursor-agent/versions/1/index.js'], P), 'cursor');
  assert.equal(A.detectAgent(['bash', '/h/.local/bin/agent'], P), 'cursor');
});

test('detectAgent never names an ordinary program', () => {
  const P = A.agentProfiles({});
  for (const argv of [['node', 'server.js'], ['vim', 'agent.md'], ['bash', './deploy.sh'], ['python3', 'app.py'], ['node'], []]) {
    assert.equal(A.detectAgent(argv, P), null, JSON.stringify(argv));
  }
  // The accepted edge: any argument holding an agent's install path counts (a pager open on a file inside it).
  assert.equal(A.detectAgent(['less', '/h/.local/share/cursor-agent/versions/1/notes.txt'], P), 'cursor');
});

test('a saved custom agent is detected after the built-ins, with its label as short name', () => {
  const P = A.agentProfiles({ agent: { profile: 'custom', custom: { label: 'Aider', detect: 'aider', install: '', login: '', start: 'aider {prompt}' } } });
  assert.equal(A.detectAgent(['aider'], P), 'custom');
  assert.equal(P.at(-1).short, 'Aider');
  assert.equal(A.agentProfiles({ agent: { profile: 'claude' } }).some((p) => p.id === 'custom'), false);
});

test('every built-in profile has a short name and a marks list', () => {
  const want = { claude: 'Claude', cursor: 'Cursor', codex: 'Codex', copilot: 'Copilot', pi: 'Pi', opencode: 'OpenCode', kilo: 'Kilo', antigravity: 'Antigravity' };
  for (const [id, short] of Object.entries(want)) {
    assert.equal(A.PROFILES[id].short, short);
    assert.ok(Array.isArray(A.PROFILES[id].marks), id);
  }
  assert.equal('processMatches' in A, false);
  assert.equal(Object.values(A.PROFILES).some((p) => 'nodeTitle' in p), false);
});

test('only a terminal Start agent opened counts as the agent\'s; a job-folder terminal just links to its card', () => {
  assert.deepEqual(A.terminalTask({ explicit: 'Work/p/j/task.md', found: '' }), { task: 'Work/p/j/task.md', agentTerm: true });
  assert.deepEqual(A.terminalTask({ explicit: '', found: 'Work/p/j/task.md' }), { task: 'Work/p/j/task.md', agentTerm: false });
  assert.deepEqual(A.terminalTask({ explicit: '', found: '' }), { task: '', agentTerm: false });
});

const RECALL = path.join(__dirname, '..', 'hooks', 'vault-recall.js');

test('installClaudeHook registers the recall hook once', async () => {
  const h = tmpHome();
  assert.equal(await A.installClaudeHook(h, HOOK_SRC, RECALL), true);
  const s = JSON.parse(readSettings(h));
  const groups = s.hooks.UserPromptSubmit;
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[1], { hooks: [{ type: 'command', command: A.recallCmd(RECALL), timeout: 5 }] });
  const before = readSettings(h);
  assert.equal(await A.installClaudeHook(h, HOOK_SRC, RECALL), false);
  assert.equal(readSettings(h), before);
});

test('installClaudeHook sets cleanupPeriodDays only when absent', async () => {
  const h = tmpHome();
  await A.installClaudeHook(h, HOOK_SRC);
  assert.equal(JSON.parse(readSettings(h)).cleanupPeriodDays, 36500);
  const h2 = tmpHome();
  fs.mkdirSync(path.join(h2, '.claude'));
  fs.writeFileSync(path.join(h2, '.claude', 'settings.json'), JSON.stringify({ cleanupPeriodDays: 90 }));
  await A.installClaudeHook(h2, HOOK_SRC);
  assert.equal(JSON.parse(readSettings(h2)).cleanupPeriodDays, 90);
});

test('the recall hook command is a no-op where node or the script is missing', () => {
  const { spawnSync } = require('node:child_process');
  const run = (cmd, env) => spawnSync('/bin/sh', ['-c', cmd], { input: '{}', encoding: 'utf8', env });
  const missing = run(A.recallCmd('/nonexistent/vault-recall.js'), { PATH: process.env.PATH });
  assert.equal(missing.status, 0);
  assert.equal(missing.stderr, '');
  const noNode = run(A.recallCmd(RECALL), { PATH: '/nonexistent' });
  assert.equal(noNode.status, 0);
  assert.equal(noNode.stderr, '');
});

test('kickoffPrompt opens with /i-have-adhd for Claude Code when that skill is installed', () => {
  const home = tmpHome();
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home), A.KICKOFF_PROMPT, 'no skill installed: the plain prompt');
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'i-have-adhd'), { recursive: true });
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home), A.KICKOFF_PROMPT, 'an empty skill folder is not the skill');
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'i-have-adhd', 'SKILL.md'), '---\nname: i-have-adhd\n---\n');
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home), `/i-have-adhd ${A.KICKOFF_PROMPT}`);
  assert.equal(A.startCommand(A.PROFILES.claude, A.kickoffPrompt(A.PROFILES.claude, home)), `claude '/i-have-adhd ${A.KICKOFF_PROMPT}'`);
});

test('kickoffPrompt leaves other agents, and a missing home, on the plain prompt', () => {
  const home = tmpHome();
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'i-have-adhd'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'i-have-adhd', 'SKILL.md'), 'x');
  assert.equal(A.kickoffPrompt(A.PROFILES.pi, home), A.KICKOFF_PROMPT);
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, undefined), A.KICKOFF_PROMPT);
  assert.equal(A.kickoffPrompt(null, home), A.KICKOFF_PROMPT);
});

test('the check-in asks for a few short lines', () => {
  assert.match(A.KICKOFF_PROMPT, /few short lines/);
  assert.match(A.KICKOFF_PROMPT, /until I say so/);
});

test('kickoffPrompt for the Cursor CLI finds the skill in any folder Cursor reads', () => {
  for (const dir of ['.cursor/skills', '.agents/skills', '.claude/skills']) {
    const home = tmpHome();
    assert.equal(A.kickoffPrompt(A.PROFILES.cursor, home), A.KICKOFF_PROMPT, `${dir}: nothing installed yet`);
    fs.mkdirSync(path.join(home, dir, 'i-have-adhd'), { recursive: true });
    fs.writeFileSync(path.join(home, dir, 'i-have-adhd', 'SKILL.md'), 'x');
    assert.equal(A.kickoffPrompt(A.PROFILES.cursor, home), `/i-have-adhd ${A.KICKOFF_PROMPT}`, dir);
  }
});

test('kickoffPrompt for Claude Code only looks in its own skills folder', () => {
  const home = tmpHome();
  fs.mkdirSync(path.join(home, '.cursor', 'skills', 'i-have-adhd'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cursor', 'skills', 'i-have-adhd', 'SKILL.md'), 'x');
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home), A.KICKOFF_PROMPT);
});

test('plainStartCommand drops the prompt, and a flag that only carries it', () => {
  const want = { claude: 'claude', cursor: 'agent', pi: 'pi', codex: 'codex', antigravity: 'agy', copilot: 'copilot', opencode: 'opencode', kilo: 'kilo' };
  for (const [id, cmd] of Object.entries(want)) assert.equal(A.plainStartCommand(A.PROFILES[id]), cmd, id);
  assert.equal(A.plainStartCommand({ start: 'aider --message {prompt}' }), 'aider');
  assert.equal(A.plainStartCommand({ start: "mytool --model x --prompt '{prompt}'" }), 'mytool --model x');
  assert.equal(A.plainStartCommand({ start: 'mytool --fast' }), 'mytool --fast');
});

// Final review: npm sets process.title, so its cmdline is one string ("npm install @openai/codex") padded with NULs;
// installing or viewing an agent package is not the agent running. npx / npm exec / pnpm dlx / bunx running one is.
test('detectAgent: a package manager installing an agent is not the agent; one running it is', () => {
  const P = A.agentProfiles({});
  assert.equal(A.detectAgent(['npm install -g --prefix /h/.local @openai/codex', '', ''], P), null);
  assert.equal(A.detectAgent(['npm view @openai/codex version', ''], P), null);
  assert.equal(A.detectAgent(['npm', 'install', '-g', '@anthropic-ai/claude-code'], P), null);
  assert.equal(A.detectAgent(['pnpm', 'add', '-g', '@mariozechner/pi-coding-agent'], P), null);
  assert.equal(A.detectAgent(['npm exec @anthropic-ai/claude-code', '', ''], P), 'claude');
  assert.equal(A.detectAgent(['npx', '@openai/codex'], P), 'codex');
  assert.equal(A.detectAgent(['pnpm', 'dlx', '@openai/codex'], P), 'codex');
  assert.equal(A.detectAgent(['bunx', '@github/copilot'], P), 'copilot');
});

test('detectAgent: an agent installed under a path with a space is still found by name', () => {
  assert.equal(A.detectAgent(['/opt/my tools/claude'], A.agentProfiles({})), 'claude');
});

// Round 2 (spec R2.4): VaultOS installs Cursor's hooks into ~/.cursor/hooks.json, keeping everything else.
const cursorFile = (h) => path.join(h, '.cursor', 'hooks.json');
const KNOWN_CURSOR = ['sessionStart', 'beforeSubmitPrompt', 'afterAgentThought', 'preToolUse', 'beforeShellExecution', 'afterShellExecution', 'postToolUse', 'stop', 'sessionEnd'];

test('installCursorHook: a fresh home gets the nine events, the script and its guard', async () => {
  const h = tmpHome();
  assert.equal(await A.installCursorHook(h, HOOK_SRC), true);
  const j = JSON.parse(fs.readFileSync(cursorFile(h), 'utf8'));
  assert.equal(j.version, 1);
  assert.deepEqual(Object.keys(j.hooks).sort(), [...KNOWN_CURSOR].sort());
  assert.deepEqual(A.CURSOR_HOOK_EVENTS.slice().sort(), [...KNOWN_CURSOR].sort());
  const sh = path.join(h, '.cursor', 'hooks', 'vaultos-state.sh');
  for (const ev of KNOWN_CURSOR) assert.deepEqual(j.hooks[ev], [{ command: sh }], ev);
  assert.equal(fs.readFileSync(path.join(h, '.cursor', 'hooks', 'vaultos-state.js'), 'utf8'), fs.readFileSync(HOOK_SRC, 'utf8'));
  const guard = fs.readFileSync(sh, 'utf8');
  assert.match(guard, /^#!\/bin\/sh/);
  assert.match(guard, /VAULTOS_TERM_ID/);
  assert.ok(fs.statSync(sh).mode & 0o111, 'the guard is executable');
});

test('installCursorHook: a second call changes nothing', async () => {
  const h = tmpHome();
  await A.installCursorHook(h, HOOK_SRC);
  const before = fs.readFileSync(cursorFile(h), 'utf8');
  assert.equal(await A.installCursorHook(h, HOOK_SRC), false);
  assert.equal(fs.readFileSync(cursorFile(h), 'utf8'), before);
});

test('installCursorHook: your own hooks and keys stay, ours are added after', async () => {
  const h = tmpHome();
  fs.mkdirSync(path.join(h, '.cursor'));
  fs.writeFileSync(cursorFile(h), JSON.stringify({ version: 1, hooks: { stop: [{ command: 'echo mine' }], beforeReadFile: [{ command: 'x' }] }, other: 1 }));
  assert.equal(await A.installCursorHook(h, HOOK_SRC), true);
  const j = JSON.parse(fs.readFileSync(cursorFile(h), 'utf8'));
  assert.equal(j.other, 1);
  assert.deepEqual(j.hooks.beforeReadFile, [{ command: 'x' }]);
  assert.equal(j.hooks.stop[0].command, 'echo mine');
  assert.match(j.hooks.stop[1].command, /vaultos-state\.sh$/);
  for (const k of Object.keys(j.hooks)) assert.ok(KNOWN_CURSOR.includes(k) || k === 'beforeReadFile', k);
});

test('installCursorHook: a file that is not valid JSON, or whose hooks is not an object, is left alone', async () => {
  for (const text of ['{ not json', JSON.stringify({ version: 1, hooks: [] })]) {
    const h = tmpHome();
    fs.mkdirSync(path.join(h, '.cursor'));
    fs.writeFileSync(cursorFile(h), text);
    assert.equal(await A.installCursorHook(h, HOOK_SRC), false, text);
    assert.equal(fs.readFileSync(cursorFile(h), 'utf8'), text);
  }
});

test('the Cursor guard is silent outside a VaultOS terminal', async () => {
  const h = tmpHome();
  await A.installCursorHook(h, HOOK_SRC);
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(path.join(h, '.cursor', 'hooks', 'vaultos-state.sh'), [], { input: '{}', env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('installCursorHook: a hooks.json it cannot safely extend is left alone, and says why', async () => {
  const cases = [
    JSON.stringify({ version: 1, hooks: { stop: { command: 'theirs' } } }),   // one of our events, not a list
    JSON.stringify({ version: 2, hooks: {} }),                               // a format we don't write
    '{ not json',
  ];
  for (const text of cases) {
    const h = tmpHome();
    fs.mkdirSync(path.join(h, '.cursor'));
    fs.writeFileSync(cursorFile(h), text);
    const said = [];
    assert.equal(await A.installCursorHook(h, HOOK_SRC, { log: (m) => said.push(m) }), false, text);
    assert.equal(fs.readFileSync(cursorFile(h), 'utf8'), text);
    assert.equal(fs.existsSync(path.join(h, '.cursor', 'hooks')), false, 'nothing else is written either');
    assert.equal(said.length, 1, text);
    assert.match(said[0], /hooks\.json/);
  }
});

test('kickoffPrompt takes another base prompt: Learn\'s, with the same /i-have-adhd rule', () => {
  const home = tmpHome();
  assert.equal(A.LEARN_KICKOFF, 'Tell me which sources this notebook has and where the newest study log in Notes/ stopped, in a few short lines. Then wait for my question.');
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home, A.LEARN_KICKOFF), A.LEARN_KICKOFF);
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'i-have-adhd'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'i-have-adhd', 'SKILL.md'), '# skill\n');
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home, A.LEARN_KICKOFF), `/i-have-adhd ${A.LEARN_KICKOFF}`);
  assert.equal(A.kickoffPrompt(A.PROFILES.claude, home), `/i-have-adhd ${A.KICKOFF_PROMPT}`, 'the default base is unchanged');
});

// ---------- addClaudeAllow (calendar Agent button, spec 2026-11-19 §6) ----------
const RULE = 'Bash(vaultos-calendar brief:*)';
const allowHome = (t) => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'allow-')); t.after(() => fs.rmSync(h, { recursive: true, force: true })); return h; };
test('addClaudeAllow creates settings.json with the rule', async (t) => {
  const home = allowHome(t);
  assert.equal(await A.addClaudeAllow(home, RULE), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')), { permissions: { allow: [RULE] } });
});
test('addClaudeAllow keeps everything else and adds the rule once', async (t) => {
  const home = allowHome(t);
  const file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [] }] }, permissions: { allow: ['Read'], deny: ['Bash(rm:*)'] }, model: 'x' }));
  assert.equal(await A.addClaudeAllow(home, RULE), true);
  const once = fs.readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(once), { hooks: { Stop: [{ hooks: [] }] }, permissions: { allow: ['Read', RULE], deny: ['Bash(rm:*)'] }, model: 'x' });
  assert.equal(await A.addClaudeAllow(home, RULE), false);
  assert.equal(fs.readFileSync(file, 'utf8'), once);
});
test('addClaudeAllow leaves an odd settings.json alone and says why', async (t) => {
  for (const text of ['{ not json', '[]', '{"permissions": []}', '{"permissions": {"allow": "Read"}}']) {
    const home = allowHome(t);
    const file = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const logs = [];
    assert.equal(await A.addClaudeAllow(home, RULE, { log: (m) => logs.push(m) }), false, text);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    assert.equal(logs.length, 1, text);
  }
});
