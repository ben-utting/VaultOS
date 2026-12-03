#!/usr/bin/env node
'use strict';
// End-to-end check that Cursor's own sign-in reaches every folder, with the REAL Cursor CLI, in a throwaway container
// from an image built from this checkout (default vaultos:cursor-share; IMAGE=… to try another). A fake MCP server
// with OAuth (scripts/fake-mcp-oauth.js) stands in for Cursor's Outlook server under the name cursor-outlook; the
// sign-in runs from home as VaultOS runs it, and the browser step is two curls. Never touches the live board.
//   docker build -t vaultos:cursor-share . && node scripts/cursor-share-e2e.js
// Installs the Cursor CLI in the container (internet, about 100 MB). Prints CLI lines and key names, never tokens.
// Exit code: 1 when a check failed.
const { spawnSync } = require('child_process');
const path = require('path');

if (process.argv.slice(2).some((a) => /7684/.test(a))) { console.error('this harness never runs against the live board'); process.exit(2); }
const IMAGE = process.env.IMAGE || 'vaultos:cursor-share';
const CONTAINER = 'cursor-share-e2e';
const HOME = '/home/vaultos';
const CARD = '/tmp/v/Home/1. life/03-boiler';
const NAME = 'cursor-outlook';

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ''}`);
  if (!ok) failures++;
}
const strip = (s) => String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Runs a command in the container. interactive: bash -lic, as a VaultOS terminal runs; else bash -lc, as the server.
function sh(cmd, { interactive = false, root = false, timeout = 120000 } = {}) {
  const r = spawnSync('docker', ['exec', '-u', root ? '0' : '1000', '-e', `HOME=${HOME}`, CONTAINER, 'bash', interactive ? '-lic' : '-lc', cmd],
    { encoding: 'utf8', timeout });
  // bash -i with no TTY warns about job control on stderr; those lines aren't the command's.
  const err = strip(r.stderr).split('\n').filter((l) => !/^bash: /.test(l)).join('\n');
  return { code: r.status, out: strip(r.stdout), all: `${strip(r.stdout)}${err}` };
}
const listTools = (dir, interactive) => sh(`cd ${q(dir)} && agent mcp list-tools ${NAME}`, { interactive });
// Whether a project's file holds a sign-in (with tokens) for NAME. Cursor itself leaves an entry with only its client
// registration in a folder where it asked for a sign-in, so the key alone proves nothing.
const signedInAt = (slug) => sh(`node -e 'try { const e = require(process.argv[1])[process.argv[2]]; console.log(e && e.tokens ? "yes" : "no") } catch { console.log("no") }' ${q(`${HOME}/.cursor/projects/${slug}/mcp-auth.json`)} ${NAME}`).out.trim() === 'yes';
const modeOf = (slug) => sh(`stat -c %a ${q(`${HOME}/.cursor/projects/${slug}/mcp-auth.json`)} 2>/dev/null`).out.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function teardown() { spawnSync('docker', ['rm', '-f', CONTAINER], { encoding: 'utf8' }); }

async function main() {
  teardown();
  const run = spawnSync('docker', ['run', '-d', '--name', CONTAINER, '--user', '1000', '-e', `HOME=${HOME}`, '--entrypoint', 'sleep', IMAGE, 'infinity'], { encoding: 'utf8' });
  if (run.status !== 0) { console.error(`couldn't start ${IMAGE}: ${run.stderr}`); process.exit(1); }
  const inst = sh('curl https://cursor.com/install -fsS | bash >/tmp/install.log 2>&1; agent --version', { timeout: 300000 });
  console.log(`Cursor CLI ${inst.out.trim() || '(not installed)'}`);
  spawnSync('docker', ['cp', path.join(__dirname, 'fake-mcp-oauth.js'), `${CONTAINER}:/tmp/fake-mcp-oauth.js`]);
  spawnSync('docker', ['exec', '-d', '-u', '1000', CONTAINER, 'node', '-e', "require('/tmp/fake-mcp-oauth.js').startFake({ port: 5555, host: '127.0.0.1' })"]);
  sh(`mkdir -p ~/.cursor ${q(CARD)} && printf '%s' '{"mcpServers":{"${NAME}":{"url":"http://127.0.0.1:5555/v2/mcp"}}}' > ~/.cursor/mcp.json`);
  await sleep(1000);

  // Sign in from home, as VaultOS does (cwd: home), the browser being two curls.
  spawnSync('docker', ['exec', '-d', '-u', '1000', '-e', `HOME=${HOME}`, '-w', HOME, CONTAINER, 'bash', '-lc',
    `NO_OPEN_BROWSER=1 BROWSER=true agent mcp login ${NAME} > /tmp/login.out 2>&1`]);
  let link = '';
  for (let i = 0; i < 60 && !link; i++) {
    await sleep(500);
    const m = /http:\/\/127\.0\.0\.1:5555\/as\/authorize\S+/.exec(sh('cat /tmp/login.out').out);
    if (m) link = m[0];
  }
  check('the CLI prints the fake sign-in link', !!link);
  if (link) {
    const back = sh(`curl -s -o /dev/null -w '%{redirect_url}' ${q(link)}`).out.trim();
    sh(`curl -s -o /dev/null ${q(back)}`);
  }
  let signed = false;
  for (let i = 0; i < 40 && !signed; i++) { await sleep(500); signed = /MCP login successful/.test(sh('cat /tmp/login.out').out); }
  check('the sign-in finishes', signed);

  const s1 = listTools(HOME, false);
  check('S1 home lists the tools', /Tools for cursor-outlook/.test(s1.out), s1.all.slice(-200));

  const s2 = listTools(CARD, false);
  check('S2 a card folder without the function needs a sign-in', /requires authentication/.test(s2.all), s2.all.slice(-200));

  const plain = sh('type -t agent; type -t cursor-agent').out.trim().split('\n');
  const inter = sh('type -t agent; type -t cursor-agent', { interactive: true }).out.trim().split('\n');
  check('S3 bash -lc sees the real binaries', plain.join(',') === 'file,file', plain);
  check('S3 a terminal (bash -lic) gets the functions', inter.join(',') === 'function,function', inter);

  const s4 = listTools(CARD, true);
  check('S4 a card folder through the function lists the tools', /Tools for cursor-outlook/.test(s4.out), s4.all.slice(-200));
  check("S4 the card's project file has the sign-in", signedInAt('tmp-v-Home-1-life-03-boiler'));
  check("S4 the card's project file is 0600", modeOf('tmp-v-Home-1-life-03-boiler') === '600', modeOf('tmp-v-Home-1-life-03-boiler'));

  sh('mkdir -p /tmp/repo/.git /tmp/repo/sub /tmp/real && ln -sfn /tmp/real /tmp/link');
  const s5 = listTools('/tmp/repo/sub', true);
  check('S5 a folder inside a git repo lists the tools', /Tools for cursor-outlook/.test(s5.out), s5.all.slice(-200));
  check("S5 the sign-in went to the repo root's project", signedInAt('tmp-repo') && !signedInAt('tmp-repo-sub'));
  const s5b = listTools('/tmp/link', true);
  check('S5 a folder reached through a symlink lists the tools', /Tools for cursor-outlook/.test(s5b.out), s5b.all.slice(-200));

  sh('mv /app/lib/cursor-share-cli.js /app/lib/cursor-share-cli.js.away', { root: true });
  const s6 = sh('mkdir -p /tmp/new && cd /tmp/new && agent --version', { interactive: true });
  check('S6 with the CLI script gone, agent still starts', s6.code === 0 && /\d{4}\.\d{2}\.\d{2}/.test(s6.out), s6.all.slice(-200));
  sh('mv /app/lib/cursor-share-cli.js.away /app/lib/cursor-share-cli.js', { root: true });

  const un = sh(`node -e "require('/app/lib/cursor-share').unshare('${NAME}')"`);
  check('S7 unshare runs', un.code === 0, un.all.slice(-200));
  const s7 = listTools(CARD, false);
  check('S7 after unshare the card folder needs a sign-in again', /requires authentication/.test(s7.all), s7.all.slice(-200));
  const left = sh('ls ~/.cursor/projects').out.trim().split('\n').filter((slug) => slug && signedInAt(slug));
  check('S7 no project file keeps the sign-in', left.length === 0, left);
}

main().catch((e) => { console.error(e && e.message); failures++; }).finally(() => {
  teardown();
  console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
  process.exit(failures ? 1 : 0);
});
