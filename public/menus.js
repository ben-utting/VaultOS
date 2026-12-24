'use strict';

// ========================================================================
// The right-click menus outside Files, Learn, Terminals and spreadsheets
// (2026-12-24), which have their own: Board in the sidebar and an empty part of
// the board, a card, a Knowledge Base article, a running agent, Terminals, and
// Recent. MenuCore says what each offers, CtxMenu draws it; this finds what was
// clicked and does what was picked. Everywhere else, over selected text, and
// with Shift held, the browser's own menu opens. Loaded last: it shares globals
// with app.js, recent.js and workbench.js.
// ========================================================================

(() => {
  const MC = window.MenuCore;
  const ICON = {
    file: ICONS.file, book: ICONS.book, check: ICONS.check, close: ICONS.close, eye: ICONS.eye, eyeOff: ICONS.eyeOff, layers: ICONS.layers,
    folder: FX_ICONS.folder, terminal: FX_ICONS.terminal, link: FX_ICONS.link, newtab: FX_ICONS.newtab, download: FX_ICONS.download,
    move: svg('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>'),
    agent: svg('<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>'),
    settings: svg('<path d="M4 7h9"/><path d="M19 7h1"/><circle cx="16" cy="7" r="3"/><path d="M4 17h1"/><path d="M11 17h9"/><circle cx="8" cy="17" r="3"/>'),
  };
  const drawn = (items) => items.map((x) => (x.icon ? { ...x, icon: ICON[x.icon] } : x));
  const filesOn = () => ModesCore.allowed(currentEntry(), 'files');
  const taskAt = (p) => STATE.tasks.find((t) => t.path === p);
  const articleAt = (p) => STATE.kb.articles.find((a) => a.path === p);
  async function copyPath(p) { toast(await copyText(p) ? `Copied ${p}` : 'Could not copy: your browser blocked it', { tone: 'info' }); }
  function showInFiles(p) { closeDrawer(); fxOpen(p, { pin: true, reveal: true }); }
  function readArticle(p) { closeDrawer(); setMode('kb'); openArticle(p); }

  // ---------- What each menu does ----------
  // Each returns { label, items, pick }.
  function boardMenu() {
    const onBoard = STATE.mode === 'board';
    return {
      label: 'Board',
      items: MC.board({
        list: WORKSPACE_LIST, current: STATE.workspace, onBoard, hideDone: STATE.hideDone,
        hasDone: STATE.tasks.some((t) => t.status === 'done'), canManage: secAvailable('ws'),
      }),
      pick(id) {
        if (id === 'hide-done') setHideDone(!STATE.hideDone);
        else if (id === 'manage') openSheet('ws');
        else openBoard(id.slice(3));
      },
    };
  }

  // The card may have changed, or gone, since the menu opened: what is known now is what counts.
  async function move(p, status) {
    const t = taskAt(p);
    if (!t || t.status === status) return;
    try {
      Object.assign(t, await saveStatus(p, status, t.mtime));
      render();
      if (OPEN && OPEN.path === p && !$('drawer').classList.contains('hidden')) openTask(p);   // its own panel says the same
      if (status === 'done' && STATE.hideDone) toast('Moved to Done, which is hidden', { tone: 'info' });
    } catch (err) { toast(err.message); load(); }
  }
  function cardMenu(p, open = () => openTask(p)) {
    const t = taskAt(p);
    const agent = !termOn() ? '' : TASK_AGENTS[p] ? 'go' : ME.agent ? 'start' : '';
    return {
      label: t ? t.title : 'Card',
      items: MC.card({
        agent, agentName: agentLabel() || '', article: !!(t && t.articlePath), files: filesOn(), status: t ? t.status : '',
        statuses: t && !ME.localRead ? STATE.statuses.map((s) => ({ key: s, label: STATUS_LABELS[s] || s })) : [],
      }),
      pick(id) {
        if (id === 'open') open();
        else if (id === 'agent') agentOn(p);
        else if (id === 'article') { const now = taskAt(p); if (now && now.articlePath) readArticle(now.articlePath); }
        else if (id === 'files') showInFiles(p);
        else if (id === 'copy') copyPath(p);
        else if (id.startsWith('st:')) move(p, id.slice(3));
      },
    };
  }

  function articleMenu(p, open = () => openArticle(p)) {
    const a = articleAt(p);
    return {
      label: a ? a.title : 'Article',
      items: MC.article({ unread: !!a && !ME.localRead && !ReferenceCore.isReference(a) && (a.readState === 'unread' || a.readState === 'updated'), files: filesOn() }),
      async pick(id) {
        if (id === 'open') open();
        else if (id === 'files') showInFiles(p);
        else if (id === 'copy') copyPath(p);
        else if (id === 'read') { await sendRead({ path: p }); if (STATE.mode === 'kb') renderKB(); }
      },
    };
  }

  function recentMenu(kind, p) {
    const open = () => Recent.open(kind, p);
    const own = kind === 'task' ? cardMenu(p, open) : kind === 'article' ? articleMenu(p, open)
      : kind === 'file' ? { label: p.split('/').pop(), items: MC.file(), pick(id) { if (id === 'open') open(); else fxFileAction(id, p); } }
        : { label: 'Workspace', items: [{ id: 'open', icon: 'layers', label: 'Open its board' }], pick: open };
    return { label: own.label, items: MC.recent(own.items), pick(id) { if (id === 'forget') Recent.forget(kind, p); else own.pick(id); } };
  }

  // An agent's card can be on another workspace's board.
  async function cardAnywhere(p) {
    const w = MC.workspaceOf(WORKSPACE_LIST, p);
    if (w && w.key !== STATE.workspace) setWorkspace(w.key);
    setMode('board');
    await openTask(p);
  }
  function agentMenu(id) {
    const r = TW.rows().find((x) => x.id === id);
    if (!r) return null;
    return {
      label: 'Agent',
      items: MC.agent({ card: !!r.task, folder: !!r.cwd && filesOn() }),
      pick(what) {
        if (what === 'goto') goToAgent(id);
        else if (what === 'card') cardAnywhere(r.task);
        else { closeDrawer(); fxShowFolder(r.cwd); }
      },
    };
  }
  function terminalsMenu() {
    const run = ME.agent && ME.agent.plainCommand;
    return {
      label: 'Terminals',
      items: MC.terminals({ agentName: run ? agentLabel() || 'agent' : '', settings: secAvailable('terms') }),
      pick(id) {
        if (id === 'settings') openSheet('terms');
        else termOpen({ cwd: '', ...(id === 'new-agent' ? { run } : {}) });
      },
    };
  }

  // ---------- What was clicked ----------
  function find(t) {
    const near = (sel) => t.closest(sel);
    let el;
    if ((el = near('#mode-board'))) return [el, boardMenu()];
    if ((el = near('#termbtn'))) return [el, terminalsMenu()];
    if ((el = near('#nv-agents [data-id]'))) return [el, agentMenu(el.dataset.id)];
    if ((el = near('#nv-recent [data-id]'))) return [el, recentMenu(el.dataset.kind, el.dataset.path)];
    if ((el = near('#board .card'))) return [el, cardMenu(el.dataset.path)];
    if ((el = near('#kb-view :is(.kb-item, .kb-card, .kb-lead, .kb-rel)[data-path]'))) return [el, articleMenu(el.dataset.path)];
    // The board around its cards, down to the bottom of the window. Its buttons and boxes keep the browser's menu.
    const empty = near('#board-view') || (STATE.mode === 'board' && (t === document.body || t === document.documentElement || t.id === 'app'));
    if (empty && !near('button, a, input, select')) return [null, boardMenu()];
    return null;
  }
  document.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.shiftKey || DRAG || !ME.authed || !e.target.closest) return;
    const hit = find(e.target);
    if (!hit || !hit[1] || !hit[1].items.length) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.containsNode(e.target, true)) return;   // text picked out to copy
    e.preventDefault();
    const [opener, m] = hit;
    CtxMenu.open(e, drawn(m.items), m.pick, { label: m.label, opener });
  });
})();
