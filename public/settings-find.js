// "Find a setting", at the top of the Settings list. The settings come from the page itself (labels and headings of the
// sections on offer) plus each connector's name, so a new one is found without being listed here. Matching is
// SettingsCore.findSettings. Shares globals with app.js: $, esc, showSection, CX, cxOpen, phoneSheet.
const SettingsFind = (() => {
  const LABELS = '.ss-bh, .su-label, .su-field > label, .ss-key dt';
  let shown = [];
  const text = (n) => [...n.childNodes].filter((c) => !(c.nodeType === 1 && c.tagName === 'SMALL')).map((c) => c.textContent).join('').trim();

  function items() {
    const out = [];
    for (const b of $('ss-nav').querySelectorAll('button[data-sec]:not(.hidden)')) {
      const sec = b.dataset.sec;
      const section = b.querySelector('.ss-nl').textContent;
      const pane = document.querySelector(`.ss-pane[data-sec="${sec}"]`);
      out.push({ label: section, section: '', sec, words: pane.dataset.find || '' });
      if (sec === 'agent' || sec === 'skills') continue;   // one choice, or a list with a search of its own
      if (sec === 'connectors') { for (const c of CX.list) out.push({ label: c.label, section, sec, pick: c.id, words: c.by }); continue; }
      const seen = new Set([section]);
      for (const n of pane.querySelectorAll(LABELS)) {
        const row = n.closest('.su-row, .ss-key');
        const label = text(n);
        if (!label || seen.has(label) || (row && row.classList.contains('hidden'))) continue;
        if (n.closest('#lr-box') && $('lr-row').classList.contains('hidden')) continue;
        seen.add(label);
        out.push({ label, section, sec, at: n, words: row ? (row.querySelector('.su-hint') || {}).textContent || '' : '' });
      }
    }
    return out;
  }

  function paint() {
    const q = $('ss-find').value;
    const on = !!q.trim();
    shown = on ? SettingsCore.findSettings(items(), q) : [];
    $('ss-nav').classList.toggle('finding', on);
    $('ss-found').classList.toggle('hidden', !on);
    $('ss-found').innerHTML = shown.length
      ? shown.map((x, i) => `<button type="button" data-i="${i}"><span class="ss-nl">${esc(x.label)}${x.section ? `<small>${esc(x.section)}</small>` : ''}</span></button>`).join('')
      : `<p class="su-hint">No setting matches ${esc(q.trim())}.</p>`;
  }
  function clear() { $('ss-find').value = ''; paint(); }

  function go(x) {
    if (!x) return;
    clear();
    showSection(x.sec);
    if (x.pick) { cxOpen(); CX.pane.open(x.pick); return; }
    if (!x.at) return;
    if (x.at.closest('#lr-box')) openLearnBox(true);
    const row = x.at.closest('.su-row, .ss-key, .su-field, .lr-block') || x.at;
    row.scrollIntoView({ block: 'center' });
    const control = row.querySelector('input, select, button.on, button');
    if (control && !phoneSheet()) control.focus({ preventScroll: true });
    row.classList.remove('ss-hit');
    void row.offsetWidth;   // start the highlight again when the same row is found twice
    row.classList.add('ss-hit');
  }

  $('ss-find').addEventListener('input', paint);
  $('ss-nav').addEventListener('click', (e) => { const b = e.target.closest('#ss-found button'); if (b) go(shown[+b.dataset.i]); });
  $('ss-nav').addEventListener('keydown', (e) => {
    const rows = [...$('ss-found').querySelectorAll('button')];
    const i = rows.indexOf(document.activeElement);
    if (e.target.id === 'ss-find' && e.key === 'Enter') { e.preventDefault(); go(shown[0]); return; }
    if (!rows.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || (i < 0 && e.target.id !== 'ss-find')) return;
    e.preventDefault();
    const to = e.key === 'ArrowDown' ? i + 1 : i - 1;
    (to < 0 ? $('ss-find') : rows[Math.min(to, rows.length - 1)]).focus();
  });
  // Ctrl+F and Ctrl+K are Search everywhere else. Here they go to this box.
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !/^[fk]$/i.test(e.key)) return;
    if ($('setsheet').classList.contains('hidden') || !$('ss-find').offsetWidth) return;
    e.preventDefault(); e.stopPropagation();
    $('ss-find').focus(); $('ss-find').select();
  }, true);
  // The first Escape empties the box; the next one leaves Settings.
  function escape() {
    if (!$('ss-find').value) return false;
    clear();
    $('ss-find').focus();
    return true;
  }
  return { clear, escape };
})();
