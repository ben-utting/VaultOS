'use strict';

// ========================================================================
// Sidebar — the left sidebar (spec 2026-11-19 §5): expanded (232px) or the
// icon rail (64px), toggled by #sb-toggle or Ctrl+B / ⌘B, remembered per
// device. In the rail every button gets a tooltip naming it and its status.
// Counts, alerts and the running agents come from the code that already
// knows them (setCount / setAlert / setAgents); the sidebar works nothing out.
// The decisions are SidebarCore's (sidebar-core.js).
// ========================================================================

(function () {
  const SC = window.SidebarCore;
  const S = { state: 'open', counts: {}, alerts: {}, inited: false, agents: { list: [], order: [], go: null }, all: false, over: false };
  const el = (id) => document.getElementById(id);

  // Each sidebar button and the name its tooltip starts with.
  function buttons() {
    const list = [];
    const side = el('sidebar');
    if (!side) return list;
    for (const b of side.querySelectorAll('.mode')) list.push([b, (b.querySelector('.nv-lbl') || b).textContent.trim(), b.dataset.mode]);
    const named = [['search-btn', 'Search', 'search'], ['capture-btn', 'New thought', 'capture'], ['termbtn', 'Terminals', 'terminals'], ['setbtn', 'Settings', 'settings']];
    for (const [id, name, key] of named) {
      const b = el(id);
      if (!b) continue;
      list.push([b, name, key]);
    }
    return list;
  }

  // The status half of a rail tooltip ("15 open"), from what setCount / setAlert were told.
  function statusOf(key) {
    if (key === 'search') return el('search-kbd') ? el('search-kbd').textContent : '';
    if (key === 'capture') return el('capture-kbd') ? el('capture-kbd').textContent : '';
    const v = S.counts[key];
    return v && v.status ? v.status : '';
  }

  function paintTips() {
    const rail = S.state === 'rail';
    for (const [b, name, key] of buttons()) {
      if (rail && name) b.dataset.tip = SC.tipText(name, statusOf(key));
      else delete b.dataset.tip;
    }
    const t = el('sb-toggle');
    if (t) {
      t.setAttribute('aria-expanded', String(!rail));
      t.setAttribute('aria-label', rail ? 'Show sidebar' : 'Hide sidebar');
      t.dataset.tip = rail ? 'Show sidebar · Ctrl+B' : 'Hide sidebar · Ctrl+B';
    }
  }

  function apply(state) {
    S.state = state === 'rail' ? 'rail' : 'open';
    document.body.classList.toggle('sb-open', S.state === 'open');
    document.body.classList.toggle('sb-rail', S.state === 'rail');
    paintAgents();
    paintTips();
  }

  function toggle() {
    apply(S.state === 'open' ? 'rail' : 'open');
    try { localStorage.setItem(SC.STORE_KEY, S.state); } catch { /* private window: not remembered */ }
  }

  function init() {
    if (S.inited) { paintTips(); return; }
    S.inited = true;
    let storage = null;
    try { storage = window.localStorage; } catch { storage = null; }
    apply(SC.initialState(window.innerWidth, SC.readStored(storage)));
    const t = el('sb-toggle');
    if (t) t.addEventListener('click', toggle);
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== 'b') return;
      if (SC.isPhone(window.innerWidth) || !SC.shortcutAllowed(e.target)) return;
      if (document.body.classList.contains('settings-open')) return;   // Settings' own list is in its place
      e.preventDefault();
      toggle();
    });
    wireAgents();
  }

  // Counts come from the code that already works them out; each repaints its slot and the rail tooltips.
  const SLOT = { board: 'mode-board', terminals: 'termbtn' };
  function paintCount(name) {
    const b = el(SLOT[name]);
    const c = S.counts[name] || { value: 0 };
    const a = S.alerts[name] || { state: '', n: 0 };
    const v = SC.countView(name, c.value, a.state, a.n);
    S.counts[name] = { value: c.value, status: v.status };
    if (!b) return;
    const slot = b.querySelector('.nv-n');
    if (slot) slot.textContent = v.text;
    b.classList.toggle('nv-dot-on', v.dot);
  }
  function setCount(name, value) {
    if (!SLOT[name]) return;
    S.counts[name] = { value, status: (S.counts[name] || {}).status || '' };
    paintCount(name);
    paintTips();
  }
  function setAlert(name, state, count) {
    if (!SLOT[name]) return;
    S.alerts[name] = { state: state || '', n: count || 0 };
    paintCount(name);
    paintTips();
  }

  // ---------- The running agents, under Terminals ----------
  // list: [{ id, state, name, card, who, age }] in the server's order (card: name is a card's title); order: ids, most urgent first; go(id): open that
  // terminal. Rows are kept and updated in place (a poll every 3s), so the focus and a running animation survive.
  function setAgents(list, order, go) {
    S.agents = { list: list || [], order: order || [], go: go || null };
    paintAgents();
  }
  const rowsIn = (box) => [...box.querySelectorAll('[data-id]')];
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  function agentRow(id) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nv-ag';
    b.dataset.id = id;
    b.innerHTML = '<i class="nv-ag-dot" aria-hidden="true"></i><span class="nv-ag-name"></span><span class="nv-ag-num"></span> <span class="nv-ag-note"></span>';
    return b;
  }
  function paintAgents() {
    const box = el('nv-agents');
    if (!box) return;
    const rail = S.state === 'rail';
    const v = SC.agentView(S.agents.list, {
      order: S.agents.order, max: SC.agentMax(S.state, window.innerHeight), all: S.all,
      hold: S.over ? rowsIn(box).map((b) => b.dataset.id) : null,
    });
    const have = new Map(rowsIn(box).map((b) => [b.dataset.id, b]));
    const want = v.items.map((it) => {
      const b = have.get(it.id) || agentRow(it.id);
      if (b.dataset.state !== it.state) b.dataset.state = it.state;
      setText(b.querySelector('.nv-ag-name'), it.name);
      setText(b.querySelector('.nv-ag-num'), it.num);
      setText(b.querySelector('.nv-ag-note'), it.note);
      // The rail's tooltip; expanded, the list scrolls (a drawn tooltip would be cut off), so the browser's own.
      if (rail) { b.dataset.tip = it.tip; b.removeAttribute('title'); } else { b.title = it.tip; delete b.dataset.tip; }
      return b;
    });
    if (v.more || v.canFold) {
      const m = box.querySelector('.nv-ag-more') || Object.assign(document.createElement('button'), { type: 'button', className: 'nv-ag-more' });
      setText(m, v.more ? (rail ? `+${v.more}` : `${v.more} more`) : (rail ? '−' : 'Show fewer'));
      m.setAttribute('aria-label', v.more ? `Show ${v.more} more agents` : 'Show fewer agents');
      m.setAttribute('aria-expanded', String(!v.more));
      m.classList.toggle('need', v.moreAlert);
      want.push(m);
    }
    const now = [...box.children];
    if (want.length !== now.length || want.some((n, i) => n !== now[i])) {
      const f = box.contains(document.activeElement) ? document.activeElement : null;
      box.replaceChildren(...want);
      if (f && f.isConnected && document.activeElement !== f) f.focus({ preventScroll: true });
    }
    box.classList.toggle('hidden', !want.length);
    // Listed: the agents say it themselves, so Terminals drops its own dot in the rail.
    if (el('termbtn')) el('termbtn').classList.toggle('nv-listed', !!want.length);
    if (typeof Recent !== 'undefined') Recent.paint();   // it takes the room the agents leave
  }
  function wireAgents() {
    const box = el('nv-agents');
    if (!box) return;
    box.addEventListener('click', (e) => {
      if (e.target.closest('.nv-ag-more')) { S.all = !S.all; paintAgents(); return; }
      const b = e.target.closest('.nv-ag');
      if (b && S.agents.go) S.agents.go(b.dataset.id);   // inside the click: it may open the Terminals window
    });
    // A mouse on the list holds its order (agentView's hold); leaving lets it sort itself again.
    box.addEventListener('pointerenter', (e) => { S.over = e.pointerType === 'mouse'; });
    box.addEventListener('pointerleave', () => { if (S.over) { S.over = false; paintAgents(); } });
    window.addEventListener('resize', paintAgents);
  }

  // ---------- Phone: the More sheet (spec §6) ----------
  // Rows click their twins in the (hidden) sidebar, so every handler and feature switch is the sidebar's own.
  const sheetOpen = () => el('more-sheet') && !el('more-sheet').classList.contains('hidden');
  function openMore() {
    const sheet = el('more-sheet');
    if (!sheet) return;
    sheet.classList.remove('hidden');
    el('more-scrim').classList.remove('hidden');
    el('mnav-more').setAttribute('aria-expanded', 'true');
    const first = [...sheet.querySelectorAll('button')].find((b) => !b.classList.contains('hidden'));
    if (first) first.focus();
  }
  function closeMore({ focus = true } = {}) {
    if (!sheetOpen()) return;
    el('more-sheet').classList.add('hidden');
    el('more-scrim').classList.add('hidden');
    el('mnav-more').setAttribute('aria-expanded', 'false');
    if (focus) el('mnav-more').focus();
  }
  function wireMore() {
    const more = el('mnav-more');
    const sheet = el('more-sheet');
    if (!more || !sheet) return;
    more.addEventListener('click', () => (sheetOpen() ? closeMore() : openMore()));
    el('more-scrim').addEventListener('click', () => closeMore());
    sheet.addEventListener('click', (e) => {
      if (e.target.closest('#more-ws')) { closeMore({ focus: false }); openWsMenu(); return; }
      const row = e.target.closest('[data-for]');
      if (!row) return;
      closeMore({ focus: false });
      const twin = el(row.dataset.for);
      if (!twin) return;
      // A mode row goes the tab bar's way (app.js goTwin): the full-screen terminal and a task sheet step aside first.
      if (/^mode-/.test(row.dataset.for) && typeof window.goTwin === 'function') window.goTwin(row.dataset.for);
      else twin.click();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sheetOpen()) { e.stopPropagation(); closeMore(); }
    }, true);
  }

  const initOnce = init;
  function initAll() { const first = !S.inited; initOnce(); if (first) wireMore(); }

  window.Sidebar = { init: initAll, toggle, state: () => S.state, setCount, setAlert, setAgents, openMore, closeMore };
})();
