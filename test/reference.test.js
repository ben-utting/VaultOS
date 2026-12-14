'use strict';
// Reference pages (spec 2026-12-14): reading the estate's frontmatter names, the 90-day stale rule, and the
// cached probe that decides whether a .md file is a reference page. Every value here is invented.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const R = require('../lib/reference');

const TEMPLATE = `---
type: reference
app: ""                  # slug, matches the file name, e.g. kitchenos
title: ""
box: ""                  # e.g. CT 207, VM 108
ip: ""
dns: ""                  # e.g. kitchen.home
tier: own-app            # infra | own-app | third-party
services: []            # systemd units or compose services
ports: []
data_paths: []
log_paths: []
health_check: ""         # one read-only command
alerts: []               # alert names that should link to this page
access_user: ""          # read-only account
secret_refs: []          # names only, never values
upstream: ""             # docs URL for third-party, repo path for own apps
verified: ""             # YYYY-MM-DD, last confirmed against the box
---

> **TL;DR** One or two sentences.
`;

const NAMES = ['type', 'app', 'title', 'box', 'ip', 'dns', 'tier', 'services', 'ports', 'data_paths', 'log_paths',
  'health_check', 'alerts', 'access_user', 'secret_refs', 'upstream', 'verified'];

const FILLED = [
  '---', 'type: reference', 'app: demoapp', 'title: "Demo app"', 'box: CT 999', 'ip: 10.0.0.9', 'dns: demo.example',
  'tier: own-app', 'services:', '  - demo.service', '  - demo-worker.service', 'ports:', '  - "8080:80"', 'data_paths: [/srv/demo]',
  'log_paths: []', 'health_check: "curl -fsS http://localhost:80/health"', 'alerts: [DemoDown]', 'access_user: reader',
  'secret_refs:', '  - "vaultwarden: demo env"', 'upstream: /srv/demo/repo', 'verified: 2026-12-04', '---', '', 'Body.', '',
].join('\n');

test('the template parses: all seventeen names, blanks are empty strings, lists are arrays', () => {
  const parsed = R.parseReferencePage(TEMPLATE);
  assert.ok(parsed);
  const ref = R.referenceFields(parsed.meta);
  assert.deepEqual(Object.keys(ref).sort(), [...NAMES].sort());
  assert.equal(ref.type, 'reference');
  assert.equal(ref.tier, 'own-app');
  assert.equal(ref.app, '');
  assert.equal(ref.verified, '');
  for (const k of ['services', 'ports', 'data_paths', 'log_paths', 'alerts', 'secret_refs']) assert.deepEqual(ref[k], [], k);
  assert.match(parsed.body, /TL;DR/);
});

test('a filled page reads block lists, inline lists and quoted values', () => {
  const ref = R.referenceFields(R.parseReferencePage(FILLED).meta);
  assert.equal(ref.app, 'demoapp');
  assert.equal(ref.title, 'Demo app');
  assert.equal(ref.box, 'CT 999');
  assert.equal(ref.verified, '2026-12-04');
  assert.deepEqual(ref.services, ['demo.service', 'demo-worker.service']);
  assert.deepEqual(ref.ports, ['8080:80']);
  assert.deepEqual(ref.data_paths, ['/srv/demo']);
  assert.deepEqual(ref.alerts, ['DemoDown']);
  assert.deepEqual(ref.secret_refs, ['vaultwarden: demo env']);
  assert.equal(ref.health_check, 'curl -fsS http://localhost:80/health');
});

test('a page saved with Windows line endings and a BOM reads the same', () => {
  const crlf = '﻿' + FILLED.replace(/\n/g, '\r\n');
  const a = R.referenceFields(R.parseReferencePage(FILLED).meta);
  const b = R.referenceFields(R.parseReferencePage(crlf).meta);
  assert.deepEqual(b, a);
});

test('only type: reference counts, in any case and with spaces', () => {
  assert.equal(R.parseReferencePage('---\ntype: article\n---\nx'), null);
  assert.equal(R.parseReferencePage('---\ntitle: x\n---\nx'), null);
  assert.equal(R.parseReferencePage('no frontmatter'), null);
  assert.ok(R.parseReferencePage('---\ntype:  Reference  \n---\nx'));
});

test('a list field written as one value is a one-item list, a scalar written as a list is blank', () => {
  const ref = R.referenceFields(R.parseReferencePage('---\ntype: reference\nports: 8080\nbox:\n  - a\n---\n').meta);
  assert.deepEqual(ref.ports, ['8080']);
  assert.equal(ref.box, '');
});

test('verifiedStatus: stale means missing, unreadable, or more than 90 days old', () => {
  const today = '2026-12-14';
  const ago = (n) => new Date(Date.UTC(2026, 11, 14) - n * 864e5).toISOString().slice(0, 10);
  assert.deepEqual(R.verifiedStatus(today, today), { stale: false, ageDays: 0 });
  assert.deepEqual(R.verifiedStatus(ago(89), today), { stale: false, ageDays: 89 });
  assert.deepEqual(R.verifiedStatus(ago(90), today), { stale: false, ageDays: 90 });
  assert.deepEqual(R.verifiedStatus(ago(91), today), { stale: true, ageDays: 91 });
  assert.deepEqual(R.verifiedStatus('2027-01-02', today), { stale: false, ageDays: 0 });
  for (const bad of ['', '   ', 'last week', '2026-13-45', '2026-02-30', undefined, null, 20261201]) {
    assert.deepEqual(R.verifiedStatus(bad, today), { stale: true, ageDays: null }, String(bad));
  }
});

test('verifiedStatus counts calendar days across a clock change', () => {
  assert.equal(R.verifiedStatus('2026-03-01', '2026-05-30').ageDays, 90);
  assert.equal(R.verifiedStatus('2026-10-01', '2026-12-30').stale, false);
  assert.equal(R.verifiedStatus('2026-10-01', '2026-12-31').stale, true);
});

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-refprobe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the probe says yes for a reference page and no for anything else', async (t) => {
  const dir = scratch(t);
  const probe = R.createReferenceProbe();
  fs.writeFileSync(path.join(dir, 'a.md'), FILLED);
  fs.writeFileSync(path.join(dir, 'b.md'), '---\ntype: article\n---\nx');
  fs.writeFileSync(path.join(dir, 'c.md'), 'plain notes');
  fs.writeFileSync(path.join(dir, 'd.md'), '---\ntitle: x\n---\n\ntype: reference\n');
  assert.equal(await probe.isReference(path.join(dir, 'a.md')), true);
  assert.equal(await probe.isReference(path.join(dir, 'b.md')), false);
  assert.equal(await probe.isReference(path.join(dir, 'c.md')), false);
  assert.equal(await probe.isReference(path.join(dir, 'd.md')), false);
  assert.equal(await probe.isReference(path.join(dir, 'missing.md')), false);
});

test('the probe re-reads a file that changed and not one that did not', async (t) => {
  const dir = scratch(t);
  const f = path.join(dir, 'a.md');
  fs.writeFileSync(f, FILLED);
  let opens = 0;
  const probe = R.createReferenceProbe({ fsp: { lstat: fsp.lstat, open: (...a) => { opens++; return fsp.open(...a); } } });
  assert.equal(await probe.isReference(f), true);
  assert.equal(await probe.isReference(f), true);
  assert.equal(opens, 1);
  fs.writeFileSync(f, FILLED.replace('type: reference', 'type: article'));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal(await probe.isReference(f), false);
  assert.equal(opens, 2);
});

test('the probe never follows a symlink', async (t) => {
  const dir = scratch(t);
  const real = path.join(dir, 'real.md');
  fs.writeFileSync(real, FILLED);
  fs.symlinkSync(real, path.join(dir, 'link.md'));
  const probe = R.createReferenceProbe();
  assert.equal(await probe.isReference(real), true);
  assert.equal(await probe.isReference(path.join(dir, 'link.md')), false);
});

test('the probe reads only the first 8192 bytes: frontmatter that closes later is not a reference', async (t) => {
  const dir = scratch(t);
  const pad = '#' + 'x'.repeat(9000);
  fs.writeFileSync(path.join(dir, 'long.md'), `---\ntype: reference\n${pad}\n---\nbody`);
  fs.writeFileSync(path.join(dir, 'ok.md'), `---\ntype: reference\n---\n${'y'.repeat(20000)}`);
  const probe = R.createReferenceProbe();
  assert.equal(R.HEAD_BYTES, 8192);
  assert.equal(await probe.isReference(path.join(dir, 'long.md')), false);
  assert.equal(await probe.isReference(path.join(dir, 'ok.md')), true);
});
