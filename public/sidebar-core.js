'use strict';

// ========================================================================
// SidebarCore — the sidebar's pure decisions (spec 2026-11-19 §5): which
// state it starts in, reading the saved choice, the phone breakpoint, when
// Ctrl+B may toggle it, and tooltip text (window.SidebarCore; also a Node
// module for the tests). No DOM writes, no storage writes, no clock.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.SidebarCore = f();
})(typeof self !== 'undefined' ? self : this, function () {
  const STORE_KEY = 'vaultboard.sidebar';
  const OPEN_MIN = 1280;   // expanded by default from this window width
  const PHONE_MAX = 700;   // the phone layout (tab bar, no sidebar) at and below this width
  const STATES = ['open', 'rail'];

  // The saved choice, or null when there is none, it's not one of ours, or the storage refuses to be read.
  function readStored(storage) {
    try {
      const v = storage ? storage.getItem(STORE_KEY) : null;
      return STATES.includes(v) ? v : null;
    } catch {
      return null;
    }
  }

  function initialState(width, stored) {
    if (STATES.includes(stored)) return stored;
    return width >= OPEN_MIN ? 'open' : 'rail';
  }

  const isPhone = (width) => width <= PHONE_MAX;

  // Ctrl+B toggles the sidebar unless the person is typing or working in a terminal (where it's a shell key).
  const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
  function shortcutAllowed(target) {
    if (!target) return true;
    if (TYPING.has(String(target.tagName || '').toUpperCase())) return false;
    if (target.isContentEditable) return false;
    if (typeof target.closest === 'function' && target.closest('.xterm, #term-area')) return false;
    return true;
  }

  const tipText = (name, status) => (status ? `${name} · ${status}` : String(name));

  // What a count slot shows (spec §3): text in the expanded row, a dot in the rail, and the tooltip's status. Only Board
  // and Terminals have counts (the reminders due are on the bell, calendar-due.js). Terminals has no text: its agents
  // are listed under it (agentView).
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  function countView(name, value, alert, alertCount = 1) {
    const n = Math.max(0, Number(value) || 0);
    const none = { text: '', dot: false, status: '' };
    if (name === 'board') return n ? { text: String(n), dot: false, status: `${n} open` } : none;
    if (name === 'terminals') {
      const k = Math.max(1, Number(alertCount) || 1);
      if (alert === 'blocked') return { text: '', dot: true, status: `${k} need${k === 1 ? 's' : ''} you` };
      return n ? { text: '', dot: true, status: plural(n, 'agent') } : none;
    }
    return none;
  }

  // How many agents to list under Terminals before "N more". The open sidebar scrolls; the icon rail can't (its
  // tooltips would be cut off), so on a short window it lists fewer, then none (the dot on Terminals stands in).
  const agentMax = (state, height) => (state !== 'rail' || height >= 760 ? 5 : height >= 640 ? 3 : 0);

  // The agents listed under Terminals. agents: [{ id, state, name, card, who, age }] in the server's order; order: the ids,
  // most urgent first (TermTree.agentOrder); hold: the ids as drawn, while the pointer is on the list, so nothing
  // moves under it. Same-named agents are numbered in the server's order, so a change of state never renames one.
  const WORD = { working: 'working', blocked: 'needs you', done: 'done', idle: 'idle' };
  // A card called "Project: thing" (or "Project — thing") shows the thing, which is what fits and what differs;
  // unless two cards would then read the same. The tooltip always has the whole title.
  const PREFIXED = /^.{2,24}?(?::| [—–-]) +(\S.{2,})$/;
  const thing = (title) => { const m = PREFIXED.exec(title); return m ? m[1][0].toUpperCase() + m[1].slice(1) : title; };
  function agentView(agents, { order = [], max = 5, all = false, hold = null } = {}) {
    const used = new Map();
    const items = new Map();
    const full = (a) => String(a.name || '').trim() || 'Terminal';
    const titles = new Map();   // short name → the whole titles that shorten to it
    for (const a of agents || []) if (a.card) { const k = thing(full(a)); titles.set(k, (titles.get(k) || new Set()).add(full(a))); }
    for (const a of agents || []) {
      const base = full(a);
      const n = (used.get(base) || 0) + 1;
      used.set(base, n);
      const num = n > 1 ? String(n) : '';
      const name = a.card && titles.get(thing(base)).size === 1 ? thing(base) : base;
      const word = Object.prototype.hasOwnProperty.call(WORD, a.state) ? WORD[a.state] : '';
      items.set(a.id, {
        id: a.id, state: a.state || '', name, num,   // num on its own, so a long name's … never eats it
        note: a.state === 'working' ? a.age || '' : word,
        tip: [num ? `${base} ${num}` : base, [word, a.who, a.age].filter(Boolean).join(' · ')].filter(Boolean).join('\n'),   // two lines
      });
    }
    const ids = [...new Set([...(hold || []), ...order, ...items.keys()])].filter((id) => items.has(id));
    const list = ids.map((id) => items.get(id));
    if (!(max > 0)) return { items: [], more: 0, moreAlert: false, canFold: false };
    const fits = list.length <= max + 1;   // "1 more" would take the row the agent itself needs
    const shown = all || fits ? list : list.slice(0, max);
    const rest = list.slice(shown.length);
    return { items: shown, more: rest.length, moreAlert: rest.some((x) => x.state === 'blocked'), canFold: !!all && !fits };
  }

  return { STORE_KEY, OPEN_MIN, PHONE_MAX, readStored, initialState, isPhone, shortcutAllowed, tipText, countView, agentMax, thing, agentView };
});
