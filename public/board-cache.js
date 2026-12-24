'use strict';
// The last Board and Knowledge Base answers, kept in this browser per workspace, so opening VaultOS shows the cards
// at once while the vault is read again (app.js paints the kept copy, then the fresh one). Titles and notes are the
// person's own, so sign-out and the login screen clear it. Anything unreadable counts as nothing kept.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.createBoardCache = api.createBoardCache; root.BoardCache = api.createBoardCache((() => { try { return root.localStorage; } catch { return null; } })()); }
}(typeof self !== 'undefined' ? self : this, () => {
  const PREFIX = 'vaultboard.kept.';
  const VERSION = 1;

  const SHAPES = {
    tasks: (d) => Array.isArray(d.statuses) && Array.isArray(d.projects) && Array.isArray(d.tasks)
      && d.tasks.every((t) => t && typeof t.path === 'string' && typeof t.title === 'string' && t.checklist && Number.isFinite(t.checklist.total)),
    kb: (d) => Array.isArray(d.collections) && Array.isArray(d.articles)
      && d.articles.every((a) => a && typeof a.path === 'string' && typeof a.title === 'string'),
  };

  function createBoardCache(storage) {
    const keyOf = (kind, ws) => `${PREFIX}${kind}.${ws}`;
    function read(kind, ws) {
      if (!storage) return null;
      try {
        const kept = JSON.parse(storage.getItem(keyOf(kind, ws)));
        if (!kept || kept.v !== VERSION || !kept.data || !SHAPES[kind](kept.data)) return null;
        return kept.data;
      } catch { return null; }
    }
    function write(kind, ws, data) {
      if (!storage) return;
      try { storage.setItem(keyOf(kind, ws), JSON.stringify({ v: VERSION, data })); }
      catch { try { storage.removeItem(keyOf(kind, ws)); } catch { /* storage is off */ } }   // full: better none than an old one
    }
    function keys() {
      const out = [];
      try { for (let i = 0; storage && i < storage.length; i++) { const k = storage.key(i); if (k && k.startsWith(PREFIX)) out.push(k); } } catch { /* storage is off */ }
      return out;
    }
    // The workspaces with a copy here: the ones opened in this browser.
    const workspaces = () => [...new Set(keys().map((k) => k.slice(PREFIX.length).replace(/^[^.]*\./, '')))];
    function clear() {
      try { for (const k of keys()) storage.removeItem(k); } catch { /* storage is off */ }
    }
    return { read, write, clear, workspaces };
  }
  return { createBoardCache };
}));
