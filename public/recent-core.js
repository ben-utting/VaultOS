'use strict';

// ========================================================================
// RecentCore — Recent, in the sidebar: the other workspaces opened last, then
// the cards, articles and files opened last in this one, kept in this browser.
// This is the list's rules and how each row reads (window.RecentCore; also a
// Node module for the tests). recent.js does the storage writes and the drawing.
// An item: { k: 'task' | 'article' | 'file', p: vault path, t: title, s: a card's status }.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f(require('./sidebar-core'));
  else root.RecentCore = f(root.SidebarCore);
})(typeof self !== 'undefined' ? self : this, function (SidebarCore) {
  const STORE_KEY = 'vaultboard.recent';
  const KEEP = 12;   // more than are shown, so one that has gone leaves no gap
  const SHOW = 5;
  const BOARDS_KEY = 'vaultboard.recentBoards';
  const KEEP_BOARDS = 6;   // as KEEP: a hidden one leaves no gap
  const BOARDS = 2;
  const MODE = { task: 'board', article: 'kb', file: 'files' };   // the mode each opens in
  const STATUSES = new Set(['backlog', 'scheduled', 'in-progress', 'blocked', 'needs-decision', 'review', 'done']);

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const good = (x) => !!x && typeof x === 'object' && typeof x.k === 'string' && own(MODE, x.k) && typeof x.p === 'string' && !!x.p;
  const same = (x, k, p) => x.k === k && x.p === p;

  // { workspace: [items] }. Anything unreadable counts as nothing kept.
  function read(storage) {
    let all = null;
    try { all = JSON.parse(storage.getItem(STORE_KEY)); } catch { return {}; }
    if (!all || typeof all !== 'object' || Array.isArray(all)) return {};
    const out = {};
    for (const [ws, list] of Object.entries(all)) if (Array.isArray(list)) out[ws] = list.filter(good).slice(0, KEEP);
    return out;
  }

  const drop = (list, k, p) => list.filter((x) => !same(x, k, p));
  const add = (list, item) => [item, ...drop(list, item.k, item.p)].slice(0, KEEP);
  // A file or a folder got a new path: everything at it or under it follows.
  const rename = (list, from, to) => list.map((x) => (x.p === from || x.p.startsWith(`${from}/`) ? { ...x, p: to + x.p.slice(from.length) } : x));

  // The workspaces opened last, by key, the newest first. null: none has been kept yet.
  function readBoards(storage) {
    try {
      const l = JSON.parse(storage.getItem(BOARDS_KEY));
      return Array.isArray(l) ? l.filter((k) => typeof k === 'string' && k).slice(0, KEEP_BOARDS) : null;
    } catch { return null; }
  }
  const addBoard = (list, key) => [key, ...list.filter((k) => k !== key)].slice(0, KEEP_BOARDS);
  // current: the one on screen, which needs no row. known: [{ key, label }], the workspaces there are, without the hidden ones.
  function boardRows(list, { current = '', known = [] } = {}) {
    const names = new Map(known.map((w) => [w.key, w.label]));
    return (list || []).filter((k) => k !== current && names.has(k)).slice(0, BOARDS)
      .map((k) => ({ id: `board ${k}`, kind: 'board', path: k, status: '', name: names.get(k), tip: `${names.get(k)}\nWorkspace` }));
  }

  // A file called task.md or index.html says nothing on its own: its folder goes in front.
  const VAGUE = /^(task|article|index|readme)\.\w+$/i;
  function fileName(p) {
    const parts = p.split('/');
    const base = parts.pop();
    return VAGUE.test(base) && parts.length ? `${parts.pop()}/${base}` : base;
  }

  // What to draw. tasks: the board's cards, or nothing if they haven't been read; fresh: they are the vault's own answer,
  // not this browser's kept copy, so a card missing from them has gone. allowed(mode): what this workspace offers.
  // hold: the ids as drawn, while the pointer is on the list, so nothing moves under it.
  function view(list, { tasks = null, fresh = false, allowed = () => true, label = (s) => s, max = SHOW, hold = null } = {}) {
    const cards = new Map((tasks || []).map((t) => [t.path, t]));
    const items = [];
    for (const x of list || []) {
      if (!allowed(MODE[x.k])) continue;
      const card = x.k === 'task' ? cards.get(x.p) : null;
      if (x.k === 'task' && tasks && fresh && !card) continue;
      const title = String((card ? card.title : x.t) || '').trim() || fileName(x.p);
      const s = card ? card.status : x.s;
      const status = x.k === 'task' && STATUSES.has(s) ? s : '';
      const what = x.k === 'task' ? ['Card', status && label(status)].filter(Boolean).join(' · ') : x.k === 'article' ? 'Knowledge Base' : 'File';
      items.push({ id: `${x.k} ${x.p}`, kind: x.k, path: x.p, status, title: x.k === 'file' ? fileName(x.p) : title, tip: `${x.k === 'file' ? x.p : title}\n${what}` });
    }
    const drawn = new Map(items.map((x) => [x.id, x]));
    const ids = hold ? [...new Set([...hold.filter((id) => drawn.has(id)), ...drawn.keys()])] : [...drawn.keys()];
    const shown = ids.slice(0, Math.max(0, max)).map((id) => drawn.get(id));
    // Cards read as the agents above them do: "Project: thing" shows the thing, unless two would then be the same.
    const short = new Map();
    for (const x of shown) if (x.kind === 'task') { const k = SidebarCore.thing(x.title); short.set(k, (short.get(k) || new Set()).add(x.title)); }
    return shown.map(({ title, ...x }) => ({ ...x, name: x.kind === 'task' && short.get(SidebarCore.thing(title)).size === 1 ? SidebarCore.thing(title) : title }));
  }

  // How many rows the gap under the agents holds. Recent only ever fills room that is free: it never makes the sidebar scroll.
  function fit(free, { head, row }) {
    const n = Math.floor((free - head) / row);
    return n < 2 ? 0 : Math.min(BOARDS + SHOW, n);
  }

  return { STORE_KEY, KEEP, SHOW, MODE, BOARDS_KEY, KEEP_BOARDS, BOARDS, read, add, drop, rename, readBoards, addBoard, boardRows, view, fit };
});
