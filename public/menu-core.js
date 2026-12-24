'use strict';

// ========================================================================
// MenuCore — what each right-click menu offers (window.MenuCore; also a Node
// module for the tests). An item that can't do anything here is left out, never
// greyed. menus.js finds what was clicked and does what is picked; ctx-menu.js
// draws the menu.
// An item: { id, label, icon: a name in menus.js } plus, where they apply,
// checked (one of a set), dot (a status, in place of the icon) or items (opens
// in the menu's place). { head } is a heading, { sep } a line.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.MenuCore = f();
})(typeof self !== 'undefined' ? self : this, function () {
  const SEP = { sep: true };

  // Without the items left out, and without a line that then has nothing over or under it.
  function tidy(items) {
    const out = [];
    for (const x of items) {
      if (!x) continue;
      if (x.sep && (!out.length || out[out.length - 1].sep)) continue;
      out.push(x);
    }
    while (out.length && out[out.length - 1].sep) out.pop();
    return out;
  }

  // Board in the sidebar, or an empty part of the board. list: the workspaces, without the hidden ones.
  function board({ list = [], current = '', onBoard = false, hasDone = false, hideDone = false, canManage = false } = {}) {
    const pick = list.length > 1;
    return tidy([
      pick && { head: 'Switch board' },
      ...(pick ? list.map((w) => ({ id: `ws:${w.key}`, label: w.label, checked: w.key === current })) : []),
      SEP,
      onBoard && hasDone && { id: 'hide-done', icon: hideDone ? 'eye' : 'eyeOff', label: hideDone ? 'Show Done' : 'Hide Done' },
      canManage && { id: 'manage', icon: 'layers', label: 'Manage workspaces…' },
    ]);
  }

  // agent: 'go' (one is on this card), 'start' (one can be started) or ''. statuses: [{ key, label }], the board's columns;
  // none for a card whose status isn't known here.
  function card({ agent = '', agentName = '', article = false, files = true, status = '', statuses = [] } = {}) {
    return tidy([
      { id: 'open', icon: 'file', label: 'Open' },
      agent === 'go' && { id: 'agent', icon: 'terminal', label: 'Go to agent' },
      agent === 'start' && { id: 'agent', icon: 'terminal', label: `Start ${agentName || 'agent'}` },
      statuses.length && { icon: 'move', label: 'Move to', items: statuses.map((s) => ({ id: `st:${s.key}`, label: s.label, dot: s.key, checked: s.key === status })) },
      SEP,
      article && { id: 'article', icon: 'book', label: 'Read the article' },
      files && { id: 'files', icon: 'folder', label: 'Show in Files' },
      { id: 'copy', icon: 'link', label: 'Copy vault path' },
    ]);
  }

  function article({ unread = false, files = true } = {}) {
    return tidy([
      { id: 'open', icon: 'book', label: 'Open' },
      unread && { id: 'read', icon: 'check', label: 'Mark as read' },
      SEP,
      files && { id: 'files', icon: 'folder', label: 'Show in Files' },
      { id: 'copy', icon: 'link', label: 'Copy vault path' },
    ]);
  }

  const file = () => [
    { id: 'open', icon: 'file', label: 'Open' },
    { id: 'newtab', icon: 'newtab', label: 'Open in new browser tab' },
    { id: 'download', icon: 'download', label: 'Download' },
    { id: 'copy', icon: 'link', label: 'Copy vault path' },
  ];

  // A row in Recent: what the thing itself offers, and a way to take it off the list.
  const recent = (items) => tidy([...items, SEP, { id: 'forget', icon: 'close', label: 'Remove from Recent' }]);

  // A running agent in the sidebar.
  const agent = ({ card: onCard = false, folder = false } = {}) => tidy([
    { id: 'goto', icon: 'terminal', label: 'Go to it' },
    onCard && { id: 'card', icon: 'file', label: 'Open its card' },
    folder && { id: 'folder', icon: 'folder', label: 'Open its folder' },
  ]);

  const terminals = ({ agentName = '', settings = false } = {}) => tidy([
    agentName && { id: 'new-agent', icon: 'agent', label: `New ${agentName}` },
    { id: 'new-term', icon: 'terminal', label: 'New terminal' },
    SEP,
    settings && { id: 'settings', icon: 'settings', label: 'Terminal settings…' },
  ]);

  // The workspace a vault path is in, by its folder: the longest that holds it, or null.
  function workspaceOf(list, p) {
    let best = null;
    for (const w of list || []) if (w.dir && p.startsWith(`${w.dir}/`) && (!best || w.dir.length > best.dir.length)) best = w;
    return best;
  }

  return { SEP, tidy, board, card, article, file, recent, agent, terminals, workspaceOf };
});
