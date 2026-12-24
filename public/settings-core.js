// The Settings page's logic, without a browser (tests: test/settings-core.test.js).
//   rowHtml(row)            one row of a list whose item opens in place (connectors, agents)
//   columnsView(...)        what Settings → Board says about the columns
//   findSettings(items, q)  "Find a setting"
(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.SettingsCore = f();
})(typeof self !== 'undefined' ? self : this, function () {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHEV = '<svg class="icon ss-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

  // mark is trusted markup (AgentMarks); every word is escaped. tone: 'ok' (a green dot before the status), 'warn', or
  // none. A quiet status is read out but not shown: the group's heading already says it.
  function rowHtml({ id, mark = '', name, by = '', status = '', tone = '', quiet = false, open = false, panel = '' }) {
    const words = !status ? '' : quiet ? `<span class="su-sr">${esc(status)}</span>` : esc(status);
    return `<button type="button" class="ss-item" data-id="${esc(id)}" aria-expanded="${open}"${open && panel ? ` aria-controls="${esc(panel)}"` : ''}>`
      + `${mark}<span class="ss-item-t"><span class="ss-item-n">${esc(name)}</span><span class="ss-item-by">${esc(by)}</span></span>`
      + `<span class="ss-item-s${tone ? ` ${tone}` : ''}">${words}</span>${CHEV}</button>`;
  }

  // Arrow keys, Home and End move the focus through the rows; Enter opens. null: not one of those keys.
  const STEP = { ArrowDown: 1, ArrowUp: -1 };
  function moveRow(ids, current, key) {
    if (key === 'Home') return ids[0];
    if (key === 'End') return ids[ids.length - 1];
    if (!STEP[key]) return null;
    return ids[Math.min(ids.length - 1, Math.max(0, ids.indexOf(current) + STEP[key]))];
  }

  // Redraw without moving the row the person is looking at: a row opening above it, or a connector joining
  // "Connected", would otherwise carry it off the screen. sel finds the row before and after.
  function keepPlace(host, sel, draw) {
    const at = () => { const r = sel && host.querySelector && host.querySelector(sel); return r && r.getBoundingClientRect ? r.getBoundingClientRect().top : null; };
    const before = at();
    draw();
    const after = at();
    const box = host.closest && host.closest('.ss-panes');
    if (box && before !== null && after !== null && before !== after) box.scrollTop += after - before;
  }

  // After a row opens: scroll just enough to show what opened, but never push the row itself off the top.
  function reveal(host, sel) {
    const row = host.querySelector && host.querySelector(sel);
    const box = host.closest && host.closest('.ss-panes');
    const panel = row && row.nextElementSibling;
    if (!box || !panel || row.getAttribute('aria-expanded') !== 'true') return;
    const b = box.getBoundingClientRect();
    const by = Math.min(panel.getBoundingClientRect().bottom - b.bottom, row.getBoundingClientRect().top - b.top - 16);
    if (by > 0) box.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  // statuses in board order, label(s), count(s), folded(s): how many of them are folded into a parent card.
  // chips: the columns on the board. notes: a sentence for each reason a column isn't.
  function columnsView(statuses, { label, count, folded = () => 0, hideDone = false, foldStatus = true }) {
    const chips = []; const empty = []; const away = [];
    for (const s of statuses) {
      const n = count(s);
      if (s === 'done' && hideDone) continue;   // its switch says so, right below
      if (!n) empty.push(label(s));
      else if (folded(s) >= n) away.push(`${label(s)} (${n})`);
      else chips.push({ status: s, label: label(s), count: n, folded: folded(s) });
    }
    const notes = [];
    if (!chips.length) notes.push('No columns to show: this board has no cards in view.');
    if (away.length) {
      notes.push(`${list(away)} ${away.length === 1 ? 'is' : 'are'} folded into parent cards${foldStatus ? ', which show the status' : ''}.`);
    }
    if (empty.length) notes.push(`Empty columns hide until a card moves in: ${list(empty)} right now.`);
    return { chips, notes };
  }

  // items: { label, section, words? }. Every typed word must be somewhere in an item; a label that starts with the
  // text comes first, then a label holding it, then the rest, each in page order.
  function findSettings(items, q, max = 8) {
    const words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const phrase = words.join(' ');
    const rank = (it) => {
      const l = it.label.toLowerCase();
      const all = `${l} ${(it.section || '').toLowerCase()} ${(it.words || '').toLowerCase()}`;
      if (!words.every((w) => all.includes(w))) return -1;
      if (l.startsWith(phrase)) return 0;
      return words.every((w) => l.includes(w)) ? 1 : 2;
    };
    return items.map((it, i) => ({ it, i, r: rank(it) })).filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i).slice(0, max).map((x) => x.it);
  }

  return { rowHtml, moveRow, keepPlace, reveal, columnsView, findSettings };
});
