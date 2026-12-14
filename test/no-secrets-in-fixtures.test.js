'use strict';
// Spec 2026-12-14: no secret value in any fixture, test page or sandbox page. The estate pages name where a secret lives
// (secret_refs) and never what it is, so a value-shaped string in any of them is a mistake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ASSIGNED = /\b(password|passwd|token|secret|api[_-]?key|private[_-]?key)\b\s*[:=]\s*["']?[^\s"',\]]{6,}/i;
const KEY_SHAPED = /\b[A-Za-z0-9+/_-]{32,}\b/;
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

// A line that only names where a secret lives is fine, and so is the fake login every server test shares.
const names = (line) => /secret_refs|vault(warden)?:|PASSWORD = 'correct horse'/i.test(line);

function problems(label, text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (names(line)) return;
    if (ASSIGNED.test(line)) out.push(`${label}:${i + 1} looks like a secret assignment: ${line.trim().slice(0, 80)}`);
    else if (KEY_SHAPED.test(line) && !/https?:\/\/|\/srv\/|\/var\/|\.example/.test(line)) out.push(`${label}:${i + 1} has a key-shaped string: ${line.trim().slice(0, 80)}`);
    if (PEM.test(line)) out.push(`${label}:${i + 1} has a private key`);
  });
  return out;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out); else out.push(full);
  }
  return out;
}

test('the Estate sandbox holds no secret values', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-estate-sandbox-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'estate-sandbox.js'), dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const files = walk(dir);
  assert.ok(files.some((f) => f.endsWith('Estate/own-apps/kantry.md')), 'the generator wrote the pages');
  const all = files.flatMap((f) => problems(path.relative(dir, f), fs.readFileSync(f, 'utf8')));
  assert.deepEqual(all, []);
});

test('the reference fixtures in the tests hold no secret values', () => {
  const all = ['reference.test.js', 'server-kb-reference.test.js', 'search.test.js'].flatMap((f) => problems(f, fs.readFileSync(path.join(__dirname, f), 'utf8')));
  assert.deepEqual(all, []);
});

test('the checker itself catches a value and lets a name through', () => {
  assert.equal(problems('x', 'password: hunter2hunter2').length, 1);
  assert.equal(problems('x', 'api_key = abcdef123456').length, 1);
  assert.equal(problems('x', 'token: "Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4"').length, 1);
  assert.equal(problems('x', 'secret_refs: ["vaultwarden: demo env"]').length, 0);
  assert.equal(problems('x', 'access_user: reader').length, 0);
  assert.equal(problems('x', '-----BEGIN OPENSSH PRIVATE KEY-----').length, 1);
});
