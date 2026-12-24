'use strict';

// ========================================================================
// ReferenceCore — what the Knowledge Base view says about a reference page
// (spec 2026-12-14): the chips on a card and a page, and the words and counts
// for a list that may hold pages instead of articles (window.ReferenceCore;
// also a Node module for the tests). No DOM, no storage. The staleness itself
// is the server's (lib/reference.js); this only words it.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.ReferenceCore = f();
})(typeof self !== 'undefined' ? self : this, function () {
  const isReference = (e) => !!e && e.kind === 'reference';
  const hasReference = (list) => (list || []).some(isReference);

  // app, box, tier, then verified. A blank app, box or tier is left out; verified always shows, and warns when stale.
  function chips(e) {
    if (!isReference(e)) return [];
    const ref = e.ref || {};
    const out = [];
    for (const kind of ['app', 'box', 'tier']) if (ref[kind]) out.push({ kind, label: String(ref[kind]), warn: false });
    const verified = ref.verified ? `verified ${ref.verified}${e.stale ? ' · stale' : ''}` : 'not verified';
    out.push({ kind: 'verified', label: verified, warn: !!e.stale });
    return out;
  }

  // The word for what a list holds: pages, articles, or entries for a mix. Empty reads as articles, as it always has.
  function noun(list) {
    const items = list || [];
    if (!items.length) return 'article';
    const refs = items.filter(isReference).length;
    if (refs === items.length) return 'page';
    return refs ? 'entry' : 'article';
  }

  function count(list) {
    const n = (list || []).length;
    const w = noun(list);
    return `${n} ${n === 1 ? w : (w === 'entry' ? 'entries' : w + 's')}`;
  }

  return { isReference, hasReference, chips, noun, count };
});
