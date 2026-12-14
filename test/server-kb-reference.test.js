'use strict';
// Reference pages in the Knowledge Base (spec 2026-12-14): the scan, the list and page payloads, the routes,
// rename and edit-in-place, and that articles are left as they were. Every page and name here is invented.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, login, seedVault } = require('./helpers/server');
const { zoneAtHour } = require('./helpers/zone');
const { writePassword } = require('../lib/password');

const PASSWORD = 'correct horse';
const DAY = 86400000;
const ago = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const board = '---\n\nkanban-plugin: board\n\n---\n';

const page = ({ app, title, box = 'CT 901', tier = 'own-app', verified, tldr = `What ${app} is for.`, extra = '', body = '' }) => [
  '---', 'type: reference', `app: ${app}`, ...(title ? [`title: "${title}"`] : []), `box: ${box}`, 'ip: 10.0.0.9', `dns: ${app}.example`,
  `tier: ${tier}`, 'services: [demo.service]', 'ports: ["8080:80"]', 'data_paths: [/srv/demo]', 'log_paths: []',
  'health_check: "curl -fsS http://localhost/health"', 'alerts: []', 'access_user: reader', 'secret_refs: ["vaultwarden: demo env"]',
  'upstream: /srv/demo/repo', ...(verified === undefined ? [] : [`verified: ${verified}`]), '---', '', `> **TL;DR** ${tldr}`, '',
  '## What it is', '', `Notes about ${app}.${extra}`, '', body, '',
].join('\n');

const KITCHEN = 'Estate/own-apps/kitchenos.md';
const PROXY = 'Estate/infra/proxy.md';
const WIKI = 'Estate/third-party/wiki.md';
const BLOCK = 'Estate/infra/blocklist.md';
const ARTICLE = 'Work/1. ops/01-runbook/article.md';

async function estateServer(t, files = {}, { env, links = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaultos-kbref-'));
  const d = { vault: path.join(root, 'vault'), data: path.join(root, 'data'), home: path.join(root, 'home'), outside: path.join(root, 'outside') };
  for (const x of [d.vault, d.home, d.outside]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(d.outside, 'secret-page.md'), page({ app: 'leak', verified: ago(1) }));
  seedVault(d.vault, {
    '.vaultos/settings.json': JSON.stringify({
      version: 1, setupDone: true,
      boards: [
        { key: 'estate', dir: 'Estate', label: 'Estate', hidden: false, modes: ['kb', 'files'] },
        { key: 'work', dir: 'Work', label: 'Work', hidden: false },
      ],
      features: { today: false, morningRead: true }, today: { dir: 'Work/Today', timezone: zoneAtHour(8) },
    }),
    'Work/_tasks/Board.md': board,
    [ARTICLE]: '---\ntype: article\ntitle: "Runbook"\nupdated: 2026-10-20\n---\n\n> **TL;DR** A runbook.\n\nSee [[kitchenos]].\n',
    [KITCHEN]: page({ app: 'kitchenos', title: 'KitchenOS', verified: ago(10), extra: ' It links to [[proxy]] and [[own-apps]].' }),
    [PROXY]: page({ app: 'proxy', tier: 'infra', box: 'CT 100', verified: ago(120) }),
    [WIKI]: page({ app: 'wiki', tier: 'third-party', box: 'VM 300' }),
    [BLOCK]: '﻿' + page({ app: 'blocklist', tier: 'infra', verified: ago(5) }).replace(/\n/g, '\r\n').replace('services: [demo.service]', 'services:\r\n  - a.service\r\n  - b.service'),
    'Estate/_Templates/reference.md': page({ app: 'template' }),
    'Estate/own-apps/job/task.md': '---\ntype: task\nstatus: backlog\n---\n',
    'Estate/own-apps/job/notes.md': page({ app: 'injob', verified: ago(1) }),
    'Estate/own-apps/other.md': '---\ntype: article\ntitle: "Not a page"\n---\n\nx\n',
    ...files,
  });
  for (const [rel, target] of Object.entries(links)) fs.symlinkSync(target.replace('{outside}', d.outside), path.join(d.vault, ...rel.split('/')));
  writePassword(d.data, PASSWORD);
  const srv = await startServer({ vault: d.vault, data: d.data, home: d.home, env });
  t.after(async () => { await srv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const cookie = await login(srv.base, PASSWORD);
  const get = async (url) => {
    const res = await fetch(srv.base + url, { headers: { cookie } });
    return { status: res.status, body: await res.json().catch(() => null), text: null };
  };
  const send = async (method, url, body) => {
    const res = await fetch(srv.base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { srv, vault: d.vault, cookie, get, send, kb: async (ws = 'estate') => (await get(`/api/kb?ws=${ws}`)).body };
}

test('the scan finds the real reference pages and nothing else', async (t) => {
  const s = await estateServer(t, {}, { links: { 'Estate/linked.md': '{outside}/secret-page.md' } });
  const { articles } = await s.kb();
  assert.deepEqual(articles.map((a) => a.path), [BLOCK, PROXY, KITCHEN, WIKI]);   // by collection, then title
  for (const a of articles) assert.equal(a.kind, 'reference');
});

test('a card carries the folder as its collection, the TL;DR, and the estate fields by name', async (t) => {
  const s = await estateServer(t);
  const { articles, collections } = await s.kb();
  const k = articles.find((a) => a.path === KITCHEN);
  assert.equal(k.collection, 'own-apps');
  assert.equal(k.collectionName, 'own-apps');
  assert.equal(k.title, 'KitchenOS');
  assert.equal(k.excerpt, 'What kitchenos is for.');
  assert.equal(k.ref.app, 'kitchenos');
  assert.equal(k.ref.box, 'CT 901');
  assert.equal(k.ref.tier, 'own-app');
  assert.equal(k.ref.verified, ago(10));
  assert.deepEqual(k.ref.ports, ['8080:80']);
  assert.deepEqual(k.ref.secret_refs, ['vaultwarden: demo env']);
  assert.equal(k.stale, false);
  assert.equal(k.ageDays, 10);
  assert.equal('body' in k, false);
  assert.equal('readState' in k, false);
  assert.deepEqual(collections.map((c) => c.key), ['infra', 'own-apps', 'third-party']);
});

test('a title falls back to the app name; stale is over 90 days or missing', async (t) => {
  const s = await estateServer(t);
  const by = Object.fromEntries((await s.kb()).articles.map((a) => [a.path, a]));
  assert.equal(by[PROXY].title, 'proxy');
  assert.equal(by[PROXY].stale, true);
  assert.equal(by[PROXY].ageDays, 120);
  assert.equal(by[WIKI].stale, true);
  assert.equal(by[WIKI].ageDays, null);
  assert.equal(by[WIKI].ref.verified, '');
});

test('a page saved on Windows (BOM, CRLF, block lists) is read like any other', async (t) => {
  const s = await estateServer(t);
  const b = (await s.kb()).articles.find((a) => a.path === BLOCK);
  assert.deepEqual(b.ref.services, ['a.service', 'b.service']);
  assert.equal(b.ref.tier, 'infra');
  assert.equal(b.excerpt, 'What blocklist is for.');
});

test('the page route returns html, a table of contents and the fields, and refuses what is not a page', async (t) => {
  const s = await estateServer(t);
  const r = await s.get(`/api/kb/article?ws=estate&path=${encodeURIComponent(KITCHEN)}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.kind, 'reference');
  assert.match(r.body.html, /Notes about kitchenos/);
  assert.ok(r.body.toc.some((h) => h.text === 'What it is'));
  assert.equal(r.body.ref.dns, 'kitchenos.example');
  assert.equal(r.body.stale, false);
  assert.equal('body' in r.body, false);
  for (const p of ['Estate/own-apps/job/task.md', 'Estate/own-apps/job/notes.md', 'Estate/_Templates/reference.md', 'Estate/own-apps/other.md', 'Estate/missing.md', 'Work/1. ops/01-runbook/article.md']) {
    assert.equal((await s.get(`/api/kb/article?ws=estate&path=${encodeURIComponent(p)}`)).status, 400, p);
  }
});

test('wikilinks reach a page by its app name or file name, never by its folder', async (t) => {
  const s = await estateServer(t);
  const r = await s.get(`/api/kb/article?ws=estate&path=${encodeURIComponent(KITCHEN)}`);
  assert.match(r.body.html, /href="#kb\/Estate%2Finfra%2Fproxy\.md"/);
  assert.doesNotMatch(r.body.html, /href="#kb\/[^"]*own-apps/);
  const back = await s.get(`/api/kb/article?ws=estate&path=${encodeURIComponent(PROXY)}`);
  assert.ok(back.body.related.some((x) => x.path === KITCHEN));   // linked from kitchenos, so it is related
});

test('articles keep their payload apart from the new kind, and sort and read as before', async (t) => {
  const s = await estateServer(t);
  const { articles } = await s.kb('work');
  assert.equal(articles.length, 1);
  const a = articles[0];
  assert.equal(a.kind, 'article');
  assert.deepEqual(Object.keys(a).sort(), ['area', 'collection', 'collectionName', 'created', 'diagrams', 'excerpt', 'job', 'kind', 'lastRead', 'minutes', 'mtime', 'path', 'readState', 'stack', 'status', 'tickets', 'title', 'updated'].sort());
  assert.equal(a.readState, 'unread');
  const page = await s.get(`/api/kb/article?ws=work&path=${encodeURIComponent(ARTICLE)}`);
  assert.equal(page.status, 200);
  assert.equal(page.body.kind, 'article');
  assert.match(page.body.html, /kitchenos/);   // the link names a page this workspace does not have, so it stays plain text
  assert.doesNotMatch(page.body.html, /href="#kb\//);
});

test('a page can be renamed and edited in place, and the list follows', async (t) => {
  const s = await estateServer(t);
  const renamed = await s.send('POST', '/api/fs/rename', { path: KITCHEN, name: 'kitchen.md' });
  assert.equal(renamed.status, 200);
  const paths = (await s.kb()).articles.map((a) => a.path);
  assert.ok(paths.includes('Estate/own-apps/kitchen.md'));
  assert.ok(!paths.includes(KITCHEN));
  assert.equal(paths.filter((p) => p.endsWith('kitchen.md')).length, 1);

  const file = await (await fetch(`${s.srv.base}/api/fs/file?path=${encodeURIComponent(PROXY)}`, { headers: { cookie: s.cookie } })).json();
  assert.equal((await s.kb()).articles.find((a) => a.path === PROXY).stale, true);
  const fresh = file.source.replace(/verified: .*/, `verified: ${ago(0)}`);
  const saved = await s.send('POST', '/api/fs/text/save', { path: PROXY, text: fresh, mtime: file.mtime });
  assert.equal(saved.status, 200);
  const after = (await s.kb()).articles.find((a) => a.path === PROXY);
  assert.equal(after.stale, false);
  assert.equal(after.ageDays, 0);
});

test('a page whose type is changed leaves the list, and one that gains it joins', async (t) => {
  const s = await estateServer(t);
  fs.writeFileSync(path.join(s.vault, WIKI), '---\ntype: article\n---\nx\n');
  fs.writeFileSync(path.join(s.vault, 'Estate/infra/newbox.md'), page({ app: 'newbox', tier: 'infra', verified: ago(2) }));
  const paths = (await s.kb()).articles.map((a) => a.path);
  assert.ok(!paths.includes(WIKI));
  assert.ok(paths.includes('Estate/infra/newbox.md'));
});

test('a reference page is never offered as a morning read and its reads are not recorded', async (t) => {
  const s = await estateServer(t);
  assert.equal((await s.get('/api/kb/morning?ws=estate')).body.card, null);
  const r = await s.send('POST', '/api/kb/read?ws=estate', { path: KITCHEN });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /reference/i);
});

test('the PDF export builds for a reference page', async (t) => {
  const s = await estateServer(t);
  const res = await fetch(`${s.srv.base}/api/kb/article.pdf?ws=estate&path=${encodeURIComponent(KITCHEN)}&format=html`, { headers: { cookie: s.cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /KitchenOS/);
  assert.doesNotMatch(html, /undefined|\bnull\b/);
});

test('the KB search box finds reference pages by words in them, and a mid-word fragment still works', async (t) => {
  const s = await estateServer(t);
  const find = async (q) => (await s.get(`/api/kb?ws=estate&q=${encodeURIComponent(q)}`)).body.articles.map((a) => a.path);
  assert.deepEqual(await find('kitchenos'), [KITCHEN]);
  assert.equal((await find('Notes about prox'))[0], PROXY);   // ranked: the page that matches the fragment first
  assert.deepEqual(await find('itchenos'), [KITCHEN]);
});
