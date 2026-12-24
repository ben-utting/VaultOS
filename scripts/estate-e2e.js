'use strict';
// Browser scenarios for per-workspace modes and reference pages (spec 2026-12-14), driven with puppeteer against the
// Estate preview (estate-preview, 127.0.0.1:7696), a scratch vault from scripts/estate-sandbox.js. Never the live
// board (:7684).
//
//   node scripts/estate-e2e.js            reset the preview, run every scenario
//   node scripts/estate-e2e.js E3 E5      only these
//
// The session cookie is minted from the preview's own config and is never printed. Every check prints a PASS/FAIL
// line; the exit code is 1 when any check failed. Screenshots go to /tmp/estate-shots/.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PUPPETEER = '/root/.npm/_npx/7d92d9a2d2ccc630/node_modules/puppeteer/lib/puppeteer/puppeteer.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-152.0.7977.75/chrome-linux64/chrome';
const PREVIEW = '/opt/vault/estate-preview';
const BASE = 'http://127.0.0.1:7696';
const SHOTS = '/tmp/estate-shots';
const DESKTOP = { width: 1600, height: 1000 };
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

const KANTRY = 'Estate/own-apps/kantry.md';
const LEDGER = 'Estate/own-apps/ledger.md';
const PROXY = 'Estate/infra/proxy.md';
const STALE = ['Estate/own-apps/ledger.md', 'Estate/infra/proxy.md', 'Estate/third-party/wiki.md'];

const args = process.argv.slice(2);
if (args.some((a) => /^https?:\/\//.test(a))) { console.error(`this harness only runs against the preview, ${BASE}`); process.exit(2); }
const WANT = args.filter((a) => /^E\d+$/.test(a));

let failures = 0;
const failed = [];
function check(name, ok, detail) {
  if (ok && typeof ok === 'object' && 'error' in ok) { if (detail === undefined) detail = ok; ok = false; }
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== undefined ? ` - got ${JSON.stringify(detail)}` : ''}`);
  if (!ok) { failures++; failed.push(name); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mintCookie = () => execFileSync('node', [path.join(PREVIEW, 'mint-cookie.js')], { encoding: 'utf8' }).trim();
async function api(method, url, body) {
  const res = await fetch(BASE + url, { method, headers: { Cookie: mintCookie(), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

let browser;
async function launch() {
  if (!browser) {
    const puppeteer = (await import(PUPPETEER)).default;
    browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-gpu'] });
  }
  const context = await browser.createBrowserContext();
  const url = new URL(BASE);
  await context.setCookie(...mintCookie().split('; ').map((kv) => {
    const i = kv.indexOf('=');
    return { name: kv.slice(0, i), value: kv.slice(i + 1), domain: url.hostname, path: '/', url: BASE };
  }));
  return context;
}
// A page in a fresh context, opened on `workspace`. `before(pg)` runs ahead of the first load.
async function open({ phone = false, workspace = 'home', rail = false, reloadMode = null, before } = {}) {
  const ctx = await launch();
  const pg = await ctx.newPage();
  await pg.setViewport(phone ? PHONE : DESKTOP);
  await pg.evaluateOnNewDocument((w, r, rm) => {
    try {
      localStorage.setItem('vaultboard.theme', 'dark');
      localStorage.setItem('vaultboard.workspace', w);
      if (r) localStorage.setItem('vaultboard.sidebar', 'rail');
      if (rm) sessionStorage.setItem('vaultboard.reloadState', JSON.stringify({ mode: rm, article: null, note: null }));
    } catch {}
  }, workspace, rail, reloadMode);
  const requests = [];
  pg.on('request', (r) => requests.push(r.url().replace(BASE, '')));
  pg.on('pageerror', (e) => console.log(`  [pageerror] ${String(e.message).split('\n')[0]}`));
  if (before) await before(pg);
  await pg.goto(BASE + '/', { waitUntil: 'networkidle2' });
  // A just-restarted server can leave the network quiet before the app is up, so wait for the app itself.
  await pg.waitForFunction(() => !document.getElementById('app').classList.contains('hidden'), { timeout: 15000, polling: 50 }).catch(() => {});
  pg.requests = requests;
  return pg;
}
async function waitFor(p, fn, ms = 6000, ...a) {
  try { await p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a); return true; } catch { return false; }
}
const ev = async (p, fn, ...a) => { try { return await p.evaluate(fn, ...a); } catch (e) { return { error: String(e.message).split('\n')[0] }; } };
async function tap(p, sel) {
  try { await p.$eval(sel, (e) => e.scrollIntoView({ block: 'center' })).catch(() => {}); await p.click(sel); return true; }
  catch (e) { check(`click ${sel}`, false, String(e.message).split('\n')[0]); return false; }
}
async function shot(p, name) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }); }

const mode = (p) => ev(p, () => document.body.dataset.mode);
// Which of these elements the person can see.
const visible = (p, sels) => ev(p, (ss) => Object.fromEntries(ss.map((s) => { const e = document.querySelector(s); return [s, !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none']; })), sels);
const SIDE = ['#mode-today', '#mode-board', '#mode-calendar', '#mode-files', '#mode-kb'];
const appShown = (p) => ev(p, () => !document.getElementById('app').classList.contains('hidden'));
const isEstate = (xs) => xs.filter((x) => x.includes('?ws=estate') && x.includes('/api/tasks'));

async function pickWorkspace(p, key) {
  await tap(p, '#setbtn');
  await tap(p, '#ss-nav [data-sec="ws"]');
  await waitFor(p, () => document.querySelectorAll('#bd-list .bd-row').length > 0, 4000);
  await tap(p, `#bd-list [data-key="${key}"] [data-act="open"]`);
  await sleep(600);
}
async function openKbList(p) {
  await tap(p, '#kb-sidebar-toggle');
  const ok = await waitFor(p, () => document.querySelectorAll('#kb-list .kb-item').length > 0, 6000);
  await sleep(600);   // the panel slides in; a click during that misses
  return ok;
}

const SCENARIOS = {
  // A workspace without `modes` keeps every mode.
  async E1() {
    const p = await open({ workspace: 'home' });
    const v = await visible(p, SIDE);
    check('E1 Home shows every mode', SIDE.every((s) => v[s]), v);
    check('E1 Home opens on Today, as before', (await mode(p)) === 'today', await mode(p));
    await shot(p, 'E1-home');
    await p.close();
  },
  // Estate opens on KB, hides Board, Today and Calendar, and never scans a Board.
  async E2() {
    const p = await open({ workspace: 'estate', reloadMode: 'board' });
    await sleep(800);
    const v = await visible(p, SIDE);
    check('E2 Estate opens on the Knowledge Base, not the remembered Board', (await mode(p)) === 'kb', await mode(p));
    check('E2 the app is visible', (await appShown(p)) === true);
    check('E2 sidebar shows only Files and Knowledge Base', v['#mode-files'] && v['#mode-kb'] && !v['#mode-today'] && !v['#mode-board'] && !v['#mode-calendar'], v);
    check('E2 no Board scan was made for Estate', isEstate(p.requests).length === 0, isEstate(p.requests));
    await shot(p, 'E2-estate');
    await p.close();
  },
  // The icon rail follows.
  async E3() {
    const p = await open({ workspace: 'estate', rail: true });
    await sleep(500);
    const v = await visible(p, SIDE);
    const rail = await ev(p, () => document.body.classList.contains('sb-rail'));
    check('E3 the rail is on', rail === true, rail);
    check('E3 the rail shows only Files and Knowledge Base', v['#mode-files'] && v['#mode-kb'] && !v['#mode-today'] && !v['#mode-board'] && !v['#mode-calendar'], v);
    await shot(p, 'E3-rail');
    await p.close();
  },
  // Switching both ways.
  async E4() {
    const p = await open({ workspace: 'home' });
    await pickWorkspace(p, 'estate');
    check('E4 Home to Estate lands on the Knowledge Base', (await mode(p)) === 'kb', await mode(p));
    let v = await visible(p, SIDE);
    check('E4 Board, Today and Calendar are hidden in Estate', !v['#mode-board'] && !v['#mode-today'] && !v['#mode-calendar'], v);
    await pickWorkspace(p, 'home');
    v = await visible(p, SIDE);
    check('E4 back in Home every mode is back', SIDE.every((s) => v[s]), v);
    check('E4 and it opens on its Board, not on the mode Estate was showing', (await mode(p)) === 'board', await mode(p));
    await tap(p, '#mode-board');
    await waitFor(p, () => document.querySelectorAll('#board .card').length > 0, 6000);
    check('E4 Home still has its Board and tasks', (await ev(p, () => document.querySelectorAll('#board .card').length)) >= 3);
    // From Files into Estate: it has no Board, so it opens on its landing mode.
    await tap(p, '#mode-files');
    await pickWorkspace(p, 'estate');
    check('E4 Estate opens on its Knowledge Base from Files too', (await mode(p)) === 'kb', await mode(p));
    await p.close();
  },
  // Phone: a KB tab, no Board/Today/Calendar, Files in More.
  async E5() {
    const p = await open({ phone: true, workspace: 'estate' });
    await sleep(800);
    const tabs = await ev(p, () => [...document.querySelectorAll('#mobile-nav button')].filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).display !== 'none').map((b) => b.dataset.for || b.id));
    check('E5 the tab bar is Knowledge Base, More', JSON.stringify(tabs) === JSON.stringify(['mode-kb', 'mnav-more']), tabs);
    check('E5 the KB tab is the active one', (await ev(p, () => document.getElementById('mnav-kb').classList.contains('active'))) === true);
    check('E5 More is not marked active on KB', (await ev(p, () => document.getElementById('mnav-more').classList.contains('active'))) === false);
    await shot(p, 'E5-phone-estate');
    await tap(p, '#mnav-more');
    await sleep(300);
    const more = await ev(p, () => [...document.querySelectorAll('#more-sheet [data-for]')].filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).display !== 'none').map((b) => b.dataset.for));
    check('E5 More has Files, and no Knowledge Base row', more.includes('mode-files') && !more.includes('mode-kb'), more);
    await shot(p, 'E5-phone-more');
    await p.close();
    const h = await open({ phone: true, workspace: 'home' });
    await sleep(600);
    const homeTabs = await ev(h, () => [...document.querySelectorAll('#mobile-nav button')].filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).display !== 'none').map((b) => b.dataset.for || b.id));
    check('E5 Home keeps its own tab bar, with Files in More', homeTabs.includes('mode-board') && homeTabs.includes('mode-today') && homeTabs.includes('mode-kb') && !homeTabs.includes('mode-files'), homeTabs);
    await h.close();
  },
  // The KB list: eight pages, chips, stale flag.
  async E6() {
    const p = await open({ workspace: 'estate' });
    check('E6 the KB list shows the eight pages', await openKbList(p) && (await ev(p, () => document.querySelectorAll('#kb-list .kb-item').length)) === 8);
    const info = await ev(p, () => [...document.querySelectorAll('#kb-list .kb-item')].map((i) => ({
      path: i.dataset.path, chips: [...i.querySelectorAll('.chip-stack')].map((c) => c.textContent.trim()), warn: [...i.querySelectorAll('.ref-warn')].length,
    })));
    const by = Object.fromEntries(info.map((i) => [i.path, i]));
    check('E6 a card shows app, box, tier and verified', by[KANTRY] && by[KANTRY].chips.length === 4 && by[KANTRY].chips[0] === 'kantry' && /^verified \d{4}-\d{2}-\d{2}$/.test(by[KANTRY].chips[3]), by[KANTRY]);
    check('E6 the three stale pages warn, the rest do not', info.filter((i) => i.warn).map((i) => i.path).sort().join() === [...STALE].sort().join(), info.filter((i) => i.warn).map((i) => i.path));
    check('E6 a stale chip says stale and a never-verified one says so', by[PROXY].chips[3].endsWith('· stale') && by['Estate/third-party/wiki.md'].chips[3] === 'not verified', [by[PROXY].chips, by['Estate/third-party/wiki.md'].chips]);
    check('E6 the 80-day page is fresh and the 91-day page is stale', !by['Estate/own-apps/tally.md'].warn && by[LEDGER].warn === 1);
    check('E6 the count says pages', /8 pages/.test(await ev(p, () => document.querySelector('.kb-list-count').textContent)), await ev(p, () => document.querySelector('.kb-list-count').textContent));
    await shot(p, 'E6-list');
    await p.close();
  },
  // A page, and Edit.
  async E7() {
    const p = await open({ workspace: 'estate' });
    await openKbList(p);
    await tap(p, `#kb-list .kb-item[data-path="${PROXY}"]`);
    check('E7 the page opens', await waitFor(p, () => !!document.querySelector('#kb-reader .kb-article h1'), 5000));
    const page = await ev(p, () => ({
      h1: document.querySelector('#kb-reader h1').textContent.trim(),
      chips: [...document.querySelectorAll('#kb-reader .kb-article .chip-stack')].map((c) => c.textContent.trim()),
      readline: !!document.getElementById('kb-readline'), edit: !!document.getElementById('kb-edit-ref'),
      job: !!document.querySelector('.kb-joblink'),
    }));
    check('E7 the page has its title and four chips', page.h1 === 'Reverse proxy' && page.chips.length === 4 && page.chips[3].endsWith('· stale'), page);
    check('E7 no reading time, no job link, and an Edit button', !page.readline && !page.job && page.edit, page);
    await shot(p, 'E7-page');
    await tap(p, '#kb-edit-ref');
    check('E7 Edit opens the file in Files, in the editor', await waitFor(p, () => document.body.dataset.mode === 'files' && !!document.getElementById('fx-edit-box'), 6000), await mode(p));
    check('E7 the editor holds this page', /type: reference/.test(await ev(p, () => (document.getElementById('fx-edit-box') || {}).value || '')));
    await shot(p, 'E7-edit');
    await p.close();
  },
  // Edited through the app, the KB follows.
  async E8() {
    const f = await (await fetch(`${BASE}/api/fs/file?path=${encodeURIComponent(LEDGER)}`, { headers: { Cookie: mintCookie() } })).json();
    const today = new Date().toISOString().slice(0, 10);
    const saved = await api('POST', '/api/fs/text/save', { path: LEDGER, text: f.source.replace(/verified: .*/, `verified: ${today}`), mtime: f.mtime });
    check('E8 the save goes through', saved.status === 200, saved.status);
    const p = await open({ workspace: 'estate' });
    await openKbList(p);
    const warn = await ev(p, (path) => document.querySelector(`#kb-list .kb-item[data-path="${path}"] .ref-warn`) !== null, LEDGER);
    check('E8 the page is no longer stale after its verified date is bumped', warn === false, warn);
    await p.close();
    await api('POST', '/api/fs/text/save', { path: LEDGER, text: f.source, mtime: (await (await fetch(`${BASE}/api/fs/file?path=${encodeURIComponent(LEDGER)}`, { headers: { Cookie: mintCookie() } })).json()).mtime });
  },
  // Search finds a reference page under its own group and opens it in the KB.
  async E9() {
    const p = await open({ workspace: 'home' });
    await p.keyboard.down('Control'); await p.keyboard.press('k'); await p.keyboard.up('Control');
    await waitFor(p, () => !!document.getElementById('sp-q') && document.getElementById('sp-q').offsetParent !== null, 4000);
    await p.type('#sp-q', 'mediaserver');
    check('E9 a reference page is in the results', await waitFor(p, () => [...document.querySelectorAll('#sp-list .sp-row')].some((r) => /Media server/.test(r.textContent)), 6000));
    const group = await ev(p, () => [...document.querySelectorAll('#sp-list .sp-group, #sp-list .sp-head, #sp-list h4, #sp-list .sp-label')].map((x) => x.textContent.trim()));
    check('E9 under the Reference group', group.some((g) => /^Reference/.test(g)), group);
    await tap(p, '#sp-list .sp-row[data-path="Estate/third-party/mediaserver.md"]');
    check('E9 picking it opens the page in the Estate Knowledge Base', await waitFor(p, () => document.body.dataset.mode === 'kb' && !!document.querySelector('#kb-reader .kb-article h1'), 6000));
    check('E9 and the workspace is Estate', (await ev(p, () => STATE.workspace)) === 'estate');
    await shot(p, 'E9-search');
    await p.close();
  },
  // A link between pages, and the dashboard for a workspace of pages.
  async E10() {
    const p = await open({ workspace: 'estate' });
    await openKbList(p);
    await tap(p, `#kb-list .kb-item[data-path="${KANTRY}"]`);
    await waitFor(p, () => !!document.querySelector('#kb-reader .kb-article h1'), 5000);
    const link = await ev(p, () => [...document.querySelectorAll('#kb-reader .kb-article a[href^="#kb/"]')].map((a) => decodeURIComponent(a.getAttribute('href').slice(4))));
    check('E10 [[proxy]] and [[mediaserver]] became links to the pages', link.includes(PROXY) && link.includes('Estate/third-party/mediaserver.md'), link);
    await tap(p, '#kb-back');
    await waitFor(p, () => !!document.querySelector('#kb-reader .kb-dash'), 5000);
    const dash = await ev(p, () => ({ stats: [...document.querySelectorAll('.kb-stat')].map((s) => s.textContent.trim().replace(/\s+/g, ' ')), picks: document.querySelectorAll('.kb-lead, .kb-col-picks .kb-card').length, count: document.getElementById('count').textContent.trim() }));
    check('E10 the dashboard counts pages, has no unread stat and no picks', dash.count === '8 pages' && !dash.stats.some((s) => /unread/.test(s)) && dash.picks === 0, dash);
    await shot(p, 'E10-dashboard');
    await p.close();
  },
  // The right-click menus (2026-12-24): switch board from Board, move a card, act on an article.
  async E11() {
    const right = async (p, sel) => { await (await p.$(sel)).click({ button: 'right' }); await sleep(200); };
    const menu = (p) => ev(p, () => { const m = document.querySelector('.ctx-menu'); return m.classList.contains('hidden') ? [] : [...m.querySelectorAll('button')].map((b) => b.textContent); });
    const item = async (p, label) => { for (const b of await p.$$('.ctx-menu button')) if (await b.evaluate((x) => x.textContent) === label) { await b.click(); await sleep(500); return; } check(`E11 "${label}" is in the menu`, false, await menu(p)); };
    const p = await open({ workspace: 'home' });
    await tap(p, '#mode-board');
    await waitFor(p, () => document.querySelectorAll('#board .card').length > 0, 6000);
    const card = await ev(p, () => document.querySelector('.col-body[data-status="backlog"] .card').dataset.path);
    await right(p, `#board .card[data-path="${card}"]`);
    const onCard = await menu(p);
    check('E11 a card offers Open, Move to and Copy', ['Open', 'Move to', 'Copy vault path'].every((x) => onCard.includes(x)), onCard);
    await item(p, 'Move to');
    await item(p, 'Blocked');
    check('E11 Move to moves it', (await ev(p, (c) => STATE.tasks.find((t) => t.path === c).status, card)) === 'blocked');
    await right(p, '#mode-board');
    check('E11 Board lists the workspaces', (await menu(p)).slice(0, 2).sort().join() === 'Estate,Home', await menu(p));
    await item(p, 'Estate');
    check('E11 and switches to one', (await ev(p, () => STATE.workspace)) === 'estate' && (await mode(p)) === 'kb', await mode(p));
    await openKbList(p);
    await right(p, `#kb-list .kb-item[data-path="${KANTRY}"]`);
    check('E11 a reference page has no Mark as read', JSON.stringify(await menu(p)) === JSON.stringify(['Open', 'Show in Files', 'Copy vault path']), await menu(p));
    await p.keyboard.press('Escape');
    check('E11 Escape closes it and leaves the panel open', (await menu(p)).length === 0 && (await ev(p, () => STATE.kb.sidebarOpen)) === true);
    await p.close();
  },
};

(async () => {
  try { execFileSync(path.join(PREVIEW, 'reset.sh'), { stdio: 'inherit' }); } catch (e) { console.error('reset failed', e.message); process.exit(2); }
  // curl with a hard limit: a fetch to a container that is still starting can neither answer nor fail, and its
  // timer does not keep Node alive, so the script would end without a word.
  const up = () => {
    try {
      return execFileSync('curl', ['-s', '-m', '2', '-o', '/dev/null', '-w', '%{http_code}', '-H', '@-', BASE + '/api/kb?ws=estate'],
        { input: `Cookie: ${mintCookie()}\n`, encoding: 'utf8' }).trim() === '200';
    } catch { return false; }
  };
  const end = Date.now() + 40000;
  let ready = up();
  while (!ready && Date.now() < end) { await sleep(500); ready = up(); }
  if (!ready) { console.error('the preview did not come up'); process.exit(2); }
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (WANT.length && !WANT.includes(name)) continue;
    console.log(`-- ${name}`);
    try { await fn(); } catch (e) { check(`${name} ran without throwing`, false, String(e.message).split('\n')[0]); }
  }
  if (browser) await browser.close();
  console.log(failures ? `\n${failures} FAILED: ${failed.join('; ')}` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
