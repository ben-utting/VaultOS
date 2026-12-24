'use strict';

// ========================================================================
// Recent — the last two other workspaces, then the last cards, articles and
// files opened in this one, under the agents in the sidebar (2026-12-23).
// app.js and workbench.js say what was opened (visit, note), went away (drop)
// or moved (rename); a row opens it again. Kept in this browser and cleared at
// sign-out like the kept board. RecentCore holds the rules. Shares globals with app.js.
// ========================================================================

const Recent = (() => {
  const RC = window.RecentCore;
  const ROW = { head: 25, row: 31 };   // styles.css: .nv-rc-h (not in the rail), and an agent row (--ctl-sm) with its gap
  // A workspace has the Board's icon; the rest have a square.
  const MARK = {
    board: '<svg class="nv-rc-ws" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7M12 7v4M16 7v9"/></svg>',
    other: '<i class="nv-rc-sq" aria-hidden="true"></i>',
  };
  const NO_HOVER = window.matchMedia('(hover: none)');
  let over = false;
  const box = () => $('nv-recent');
  const store = () => { try { return window.localStorage; } catch { return null; } };
  function change(f, key = STATE.workspace) {
    if (!ME.authed || !key) return;   // an answer that lands after sign-out is not kept
    const all = RC.read(store());
    all[key] = f(all[key] || []);
    try { localStorage.setItem(RC.STORE_KEY, JSON.stringify(all)); } catch { /* storage is off or full: not remembered */ }
    paint();
  }
  const note = (k, p, { t = '', s = '' } = {}) => change((l) => RC.add(l, { k, p, ...(t ? { t } : {}), ...(s ? { s } : {}) }));
  const drop = (k, p) => change((l) => RC.drop(l, k, p));
  // A path can be in any workspace's list.
  function rename(from, to) { for (const key of Object.keys(RC.read(store()))) change((l) => RC.rename(l, from, to), key); }
  // From one workspace to another: both have been open now. Before anything was kept, the ones this browser has a copy of.
  const boards = () => RC.readBoards(store()) || BoardCache.workspaces();
  function visit(from, to) {
    if (!ME.authed) return;
    const l = [from, to].filter(Boolean).reduce(RC.addBoard, boards());
    try { localStorage.setItem(RC.BOARDS_KEY, JSON.stringify(l)); } catch { /* storage is off or full: not remembered */ }
  }
  // Remove from Recent, in a row's right-click menu.
  function forget(kind, p) {
    if (kind !== 'board') { drop(kind, p); return; }
    try { localStorage.setItem(RC.BOARDS_KEY, JSON.stringify(boards().filter((k) => k !== p))); } catch { /* storage is off or full */ }
    paint();
  }
  function clear() {
    try { localStorage.removeItem(RC.STORE_KEY); localStorage.removeItem(RC.BOARDS_KEY); } catch { /* storage is off */ }
    paint();
  }

  // The free room between the last thing above Recent and the end of the list, which is all Recent may take.
  function room(el) {
    const nav = el.parentElement;
    const above = [...nav.children].filter((n) => n !== el && n.getClientRects().length).pop();
    if (!above) return 0;
    const css = getComputedStyle(nav);
    return nav.getBoundingClientRect().bottom - parseFloat(css.paddingBottom) - above.getBoundingClientRect().bottom - parseFloat(css.rowGap || 0);
  }
  const rows = (el) => [...el.querySelectorAll('[data-id]')];
  function paint() {
    const el = box();
    if (!el) return;
    // In the rail a row is its mark, and the name is the tooltip, so without a mouse there is nothing to read. No sidebar on a phone.
    const rail = document.body.classList.contains('sb-rail');
    const on = !SidebarCore.isPhone(window.innerWidth) && !(rail && NO_HOVER.matches);
    const max = on ? RC.fit(room(el), rail ? { ...ROW, head: 0 } : ROW) : 0;
    const ws = max ? RC.boardRows(boards(), { current: STATE.workspace, known: WORKSPACE_LIST }) : [];
    const items = !max ? [] : [...ws, ...RC.view(RC.read(store())[STATE.workspace], {
      tasks: STATE.loaded ? STATE.tasks : null, fresh: STATE.loaded && !STATE.kept,
      allowed: (mode) => ModesCore.allowed(currentEntry(), mode), label: (s) => STATUS_LABELS[s] || s,
      max: Math.min(RC.SHOW, max - ws.length), hold: over ? rows(el).map((b) => b.dataset.id) : null,
    })];
    const have = new Map(rows(el).map((b) => [b.dataset.id, b]));
    const want = items.map((x) => {
      const b = have.get(x.id) || Object.assign(document.createElement('button'), { type: 'button', className: 'nv-ag nv-rc', innerHTML: `${MARK[x.kind] || MARK.other}<span class="nv-ag-name"></span>` });
      b.dataset.id = x.id; b.dataset.kind = x.kind; b.dataset.path = x.path;
      b.firstElementChild.style.background = x.status ? `var(--${x.status})` : '';
      if (b.lastElementChild.textContent !== x.name) b.lastElementChild.textContent = x.name;
      if (rail) { b.dataset.tip = x.tip; b.removeAttribute('title'); } else { b.title = x.tip; delete b.dataset.tip; }   // as the agents (sidebar.js)
      return b;
    });
    const now = rows(el);
    if (want.length !== now.length || want.some((b, i) => b !== now[i])) {
      const f = el.contains(document.activeElement) ? document.activeElement : null;
      el.querySelector('.nv-rc-list').replaceChildren(...want);
      if (f && f.isConnected && document.activeElement !== f) f.focus({ preventScroll: true });
    }
    el.classList.toggle('hidden', !want.length);
  }

  // The same way a search result opens (search-panel.js pick).
  function open(kind, p) {
    if (kind === 'board') { openBoard(p); $('mode-board').focus({ preventScroll: true }); return; }   // its own row has just gone
    if (kind === 'task') { setMode('board'); openTask(p); return; }
    closeDrawer();
    if (kind === 'article') { setMode('kb'); openArticle(p); } else fxOpen(p, { reveal: true });
  }
  function init() {
    const el = box();
    if (!el) return;
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) open(b.dataset.kind, b.dataset.path); });
    el.addEventListener('pointerenter', (e) => { over = e.pointerType === 'mouse'; });
    el.addEventListener('pointerleave', () => { if (over) { over = false; paint(); } });
    window.addEventListener('storage', (e) => { if (e.key === RC.STORE_KEY || e.key === RC.BOARDS_KEY) paint(); });   // another VaultOS tab
    $('sidebar').addEventListener('transitionend', (e) => { if (e.propertyName === 'height') paint(); });   // the foot is one row or two: the room changed
  }
  init();
  return { note, visit, drop, forget, rename, clear, paint, open };
})();
