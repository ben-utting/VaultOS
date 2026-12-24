'use strict';

// ========================================================================
// CtxMenu — the one right-click menu (window.CtxMenu): menus.js opens it for
// the board, cards, articles and the sidebar, workbench.js for Files.
//
//   CtxMenu.open(e, items, onPick, { label, opener })
//
// e is the contextmenu event. items are MenuCore's, with icon as SVG markup.
// onPick(id) runs inside the click, after the menu has closed, so it may open a
// window. An item with items of its own shows them in the menu's place, with a
// way back: it works the same by mouse, by key and by finger.
//   - at the pointer, kept on screen; from the menu key, at the opener
//   - arrows, Home, End, Enter and Space; Right goes into Move to, Left back
//   - Escape, Tab, a press or a scroll elsewhere, a resize and leaving the
//     window close it; focus goes back to the opener
// MoreMenu (more-menu.js) is for a menu that belongs to a button.
// ========================================================================

const CtxMenu = (() => {
  const el = document.createElement('div');
  el.className = 'fx-menu more-menu ctx-menu hidden';
  el.setAttribute('role', 'menu');
  el.tabIndex = -1;
  document.body.appendChild(el);
  const EDGE = 6;
  let S = null;   // the open menu: { items, onPick, opener, x, y, sub }

  const isOpen = () => !!S;
  const buttons = () => [...el.querySelectorAll('button')];

  function row(x) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', x.checked === undefined ? 'menuitem' : 'menuitemradio');
    if (x.checked !== undefined) b.setAttribute('aria-checked', String(x.checked));
    if (x.id) b.dataset.act = x.id;
    if (x.dot) { const d = document.createElement('span'); d.className = 'dot'; d.style.background = `var(--${x.dot})`; b.append(d); }
    else if (x.icon) b.insertAdjacentHTML('beforeend', x.icon);
    const t = document.createElement('span');
    t.className = 'ctx-lbl';
    t.textContent = x.label;
    b.append(t);
    if (x.items) { b.setAttribute('aria-haspopup', 'menu'); b.insertAdjacentHTML('beforeend', '<svg class="icon ctx-more" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'); }
    return b;
  }
  function paint() {
    const { items, sub } = S;
    const nodes = [];
    if (sub) {
      const back = row({ label: sub.label, icon: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>' });
      back.classList.add('ctx-back');
      back.setAttribute('aria-label', `Back from ${sub.label}`);
      nodes.push(back);
    }
    for (const x of sub ? sub.items : items) {
      if (x.sep || x.head) {
        const d = document.createElement('div');
        d.className = x.sep ? 'more-sep' : 'more-label';
        d.setAttribute('role', x.sep ? 'separator' : 'presentation');
        if (x.head) d.textContent = x.head;
        nodes.push(d);
      } else nodes.push(row(x));
    }
    el.replaceChildren(...nodes);
    // Kept on screen: it opens to the left, or upwards, where it would run off. Layout sizes, as the pop-in scales the box.
    const w = el.offsetWidth, h = el.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
    el.style.left = `${Math.max(EDGE, Math.min(S.x, vw - w - EDGE))}px`;
    el.style.top = `${Math.max(EDGE, S.y + h > vh - EDGE ? (S.y - h >= EDGE ? S.y - h : vh - h - EDGE) : S.y)}px`;
  }

  function open(e, items, onPick, { label = '', opener = null } = {}) {
    close({ focus: false });
    if (!items.length) return;
    // The menu key: Chrome calls it a mouse event with button -1. A finger isn't the right button either, nor is a Mac's
    // Ctrl+click. It opens at the element, on its first item.
    const byKey = e.button !== 2 && !e.ctrlKey && !['touch', 'pen'].includes(e.pointerType);
    const r = byKey && opener ? opener.getBoundingClientRect() : null;
    S = { items, onPick, opener, sub: null, x: r ? r.left + 12 : e.clientX, y: r ? Math.min(r.bottom, r.top + 40) : e.clientY };
    if (label) el.setAttribute('aria-label', label); else el.removeAttribute('aria-label');
    el.classList.remove('hidden');
    paint();
    // By mouse nothing is marked until an arrow is pressed.
    (byKey ? buttons()[0] : el).focus({ preventScroll: true });
  }
  function close({ focus = true } = {}) {
    if (!S) return;
    const { opener } = S;
    const had = el.contains(document.activeElement);
    S = null;
    el.classList.add('hidden');
    if (focus && had && opener && opener.isConnected) opener.focus({ preventScroll: true });
  }
  function step(sub) {   // into an item's own items, or (null) back out to where they came from
    const from = S.sub;
    S.sub = sub;
    paint();
    const b = buttons();
    (sub ? b.find((x) => x.getAttribute('aria-checked') === 'true') || b[1] : b.find((x) => from && x.textContent === from.label) || b[0]).focus({ preventScroll: true });
  }
  const nested = (b) => !S.sub && b && b.getAttribute('aria-haspopup') && S.items.find((x) => x.items && x.label === b.textContent);

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !S) return;
    if (b.classList.contains('ctx-back')) { step(null); return; }
    const into = nested(b);
    if (into) { step(into); return; }
    const { onPick } = S;
    close();
    onPick(b.dataset.act);
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // Window capture: a key belongs to the menu while it is open, and one Escape closes it and nothing behind it.
  window.addEventListener('keydown', (e) => {
    if (!S) return;
    const list = buttons();
    const i = list.indexOf(document.activeElement);
    const to = { ArrowDown: i < 0 ? 0 : (i + 1) % list.length, ArrowUp: i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) list[to].focus();
    else if (e.key === 'Escape') { if (S.sub) step(null); else close(); }
    else if (e.key === 'ArrowRight') { const into = nested(list[i]); if (into) step(into); }
    else if (e.key === 'ArrowLeft') { if (S.sub) step(null); }
    else if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) list[i].click(); }
    else { if (e.key === 'Tab') close(); return; }   // Tab goes on from the opener; any other key is left alone
    e.preventDefault();
    e.stopPropagation();
  }, true);
  const outside = (e) => { if (S && !el.contains(e.target)) close({ focus: false }); };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('wheel', outside, { capture: true, passive: true });
  window.addEventListener('blur', () => close({ focus: false }));
  window.addEventListener('resize', () => close({ focus: false }));

  return { open, close, isOpen };
})();
