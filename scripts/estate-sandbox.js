'use strict';
// Synthetic vault for the Estate preview (estate-preview, 127.0.0.1:7696) and its e2e (scripts/estate-e2e.js).
//
//   node scripts/estate-sandbox.js <outDir>      → writes the vault tree under <outDir>
//
// Two workspaces: Home (everything on: Today, Calendar, a Board with tasks, two articles) and Estate, which lists
// "modes": ["kb", "files"] and holds eight invented reference pages. Every name is made up and no page holds a secret
// value: secret_refs names where a secret lives, never what it is. Dates count back from today so the stale flag is
// stable: kantry 12 days, tally 80 (fresh), ledger 91 (stale), proxy 200 (stale), dns 5, wiki never, feeds 30, media 45.
const fs = require('fs');
const path = require('path');

const outDir = process.argv[2];
if (!outDir) { console.error('Usage: node scripts/estate-sandbox.js <outDir>'); process.exit(1); }
const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const put = (rel, text) => {
  const f = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};

const BOARD = ['---', '', 'kanban-plugin: board', '', '---', ''].join('\n');
const task = (title, status) => ['---', 'type: task', `title: "${title}"`, `status: ${status}`, 'priority: med', `updated: ${ago(1)}`, '---', '', `Work on ${title}.`, ''].join('\n');
const article = (title, tldr) => ['---', 'type: article', `title: "${title}"`, `updated: ${ago(3)}`, '---', '', `> **TL;DR** ${tldr}`, '', '## Notes', '', `Written up: ${title}.`, ''].join('\n');

put('.vaultos/settings.json', JSON.stringify({
  version: 1, setupDone: true,
  boards: [
    { key: 'home', dir: 'Home', label: 'Home', hidden: false },
    { key: 'estate', dir: 'Estate', label: 'Estate', hidden: false, modes: ['kb', 'files'] },
  ],
  features: { today: true, terminal: false, morningRead: false, calendar: true },
  today: { dir: 'Home/Today', timezone: 'Europe/London' },
  agent: { profile: 'none' },
}, null, 2) + '\n');

put('Home/_tasks/Board.md', BOARD);
put('Home/1. admin/01-boiler/task.md', task('Service the boiler', 'in-progress'));
put('Home/1. admin/02-passport/task.md', task('Renew the passport', 'backlog'));
put('Home/1. admin/03-taxes/task.md', task('File the tax return', 'review'));
put('Home/1. admin/02-passport/article.md', article('Passport renewal', 'What the renewal needs and how long it took.'));
put('Home/2. house/04-garden/article.md', article('Garden plan', 'Where each bed goes this year.'));

const list = (xs) => `[${xs.join(', ')}]`;
const page = ({ app, title, box, tier, ip, verified, tldr, services = [], ports = [], body = '', blockLists = false }) => {
  const front = [
    '---', 'type: reference', `app: ${app}`, ...(title ? [`title: "${title}"`] : []), `box: ${box}`, `ip: ${ip}`, `dns: ${app}.example`, `tier: ${tier}`,
    ...(blockLists
      ? ['services:', ...services.map((s) => `  - ${s}`), 'ports:', ...ports.map((p) => `  - "${p}"`)]
      : [`services: ${list(services)}`, `ports: ${list(ports.map((p) => `"${p}"`))}`]),
    `data_paths: [/srv/${app}]`, 'log_paths: [/var/log/' + app + '.log]', `health_check: "curl -fsS http://localhost/${app}/health"`, 'alerts: []',
    'access_user: reader', `secret_refs: ["vault: ${app} env"]`, `upstream: ${tier === 'third-party' ? 'https://docs.example/' + app : '/srv/' + app + '/repo'}`,
    ...(verified ? [`verified: ${verified}`] : []), '---', '',
  ];
  return [...front, `> **TL;DR** ${tldr}`, '', '## What it is', '', `${title || app} runs on ${box}.`, '', '## How it runs', '', `Compose file under /srv/${app}.`, '', body, ''].join('\n');
};

put('Estate/CLAUDE.md', '# Working notes\n\nEstate holds one living page per app or box.\n');
put('Estate/_Templates/reference.md', page({ app: 'template', box: 'CT 000', tier: 'own-app', ip: '10.0.0.1', tldr: 'Copy this to start a page.' }));
put('Estate/own-apps/kantry.md', page({ app: 'kantry', title: 'Kantry', box: 'CT 201', tier: 'own-app', ip: '10.0.1.21', verified: ago(12),
  tldr: 'Pantry and shopping lists for the house. Down means no lists on the phone.', services: ['kantry.service'], ports: ['8080:80'],
  body: '## Dependencies\n\nSits behind [[proxy]] and reads its recipes from [[mediaserver]].' }));
put('Estate/own-apps/tally.md', page({ app: 'tally', title: 'Tally', box: 'CT 202', tier: 'own-app', ip: '10.0.1.22', verified: ago(80), tldr: 'A rep counter. Eighty days since checked, still fresh.', services: ['tally.service'], ports: ['8081:80'] }));
put('Estate/own-apps/ledger.md', page({ app: 'ledger', title: 'Ledger', box: 'CT 203', tier: 'own-app', ip: '10.0.1.23', verified: ago(91), tldr: 'Household accounts. Ninety-one days since checked, so stale.', services: ['ledger.service'], ports: ['8082:80'] }));
put('Estate/infra/proxy.md', page({ app: 'proxy', title: 'Reverse proxy', box: 'CT 100', tier: 'infra', ip: '10.0.0.10', verified: ago(200), tldr: 'Terminates TLS for every app. Down means nothing loads.', services: ['proxy.service'], ports: ['443:443', '80:80'] }));
put('Estate/infra/dns.md', page({ app: 'dns', title: 'Local DNS', box: 'CT 101', tier: 'infra', ip: '10.0.0.11', verified: ago(5), tldr: 'Answers every .example name on the network.', services: ['dns-a.service', 'dns-b.service'], ports: ['53:53'], blockLists: true }));
put('Estate/third-party/wiki.md', page({ app: 'wiki', title: 'Wiki', box: 'VM 300', tier: 'third-party', ip: '10.0.2.30', tldr: 'A note wiki that nobody has checked against the box yet.', services: ['wiki.service'], ports: ['3000:3000'] }));
put('Estate/third-party/feeds.md', page({ app: 'feeds', title: 'Feed reader', box: 'VM 301', tier: 'third-party', ip: '10.0.2.31', verified: ago(30),
  tldr: 'A feed reader that pulls a few hundred sources every half hour and keeps a year of history, so its database is the part that grows and the part to watch when the disk fills.', services: ['feeds.service'], ports: ['8090:8080'] }));
put('Estate/third-party/mediaserver.md', page({ app: 'mediaserver', title: 'Media server', box: 'VM 302', tier: 'third-party', ip: '10.0.2.32', verified: ago(45),
  tldr: 'Serves the film and music library. Linked from [[kantry]] for recipes.', services: ['media.service'], ports: ['8096:8096'] }));
