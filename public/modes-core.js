'use strict';

// ========================================================================
// ModesCore — which modes a workspace offers (spec 2026-12-14). A board entry
// in settings.json may carry a `modes` list; without one the workspace has
// every mode. This file holds the ids and the rules for a valid list, which
// the settings validation uses, and the page's decisions (window.ModesCore;
// also a Node module for the server and the tests). No DOM, no storage.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.ModesCore = f();
})(typeof self !== 'undefined' ? self : this, function () {
  // In the order the sidebar lists them.
  const MODE_IDS = ['today', 'board', 'calendar', 'files', 'kb', 'notes', 'learn', 'automations'];
  // The modes that need no feature switch: a workspace has to offer at least one of them, or it has nothing to open.
  const ALWAYS = ['board', 'kb', 'files'];

  // null when the list is usable, else a message for the person who wrote it.
  function validModes(v) {
    if (!Array.isArray(v)) return 'modes must be a list, like ["kb", "files"]';
    if (!v.length) return 'modes needs at least one mode, like ["kb", "files"]';
    const seen = new Set();
    for (const id of v) {
      if (typeof id !== 'string' || !MODE_IDS.includes(id)) return `unknown mode ${JSON.stringify(id)} in modes (use ${MODE_IDS.join(', ')})`;
      if (seen.has(id)) return `modes lists "${id}" twice`;
      seen.add(id);
    }
    if (!ALWAYS.some((id) => seen.has(id))) return `modes must include at least one of ${ALWAYS.join(', ')}`;
    return null;
  }

  return { MODE_IDS, validModes };
});
