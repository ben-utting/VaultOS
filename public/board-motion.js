// Cards that move: board render() replaces every card, so a card that changed column would blink out of one and into
// another. This remembers where cards were, lets a moved one travel (or, dropped by hand, settle from where it was let
// go) and has its neighbours close up, and gives a card that reaches Done one tick.
//
//   const settle = BoardMotion.before(board, tasks);   before the repaint; tasks as they are now
//   settle();                                          after it, once scroll positions are back
//   BoardMotion.dropped(path, rect)                    where a dragged card was let go (used by the next repaint)
//
// Only a change of column moves anything: typing in the search box, a filter or a reordering repaints as before. More
// than MANY at once (the kept board catching up after a night) is not a move anybody made. Nothing runs under
// prefers-reduced-motion. `plan` is the arithmetic, tested in test/board-motion.test.js.
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoardMotion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MANY = 4;
  const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';   // --ease-out
  let drop = null;

  // was: Map(path → { status, x, y }) before; now: the same after. Returns what each card starts from:
  // [{ path, dx, dy, moved }], moved cards first; empty when nothing changed column.
  function plan(was, now, dropped) {
    const moved = [...now].filter(([p, n]) => was.has(p) && was.get(p).status !== n.status).map(([p]) => p);
    if (!moved.length || moved.length > MANY) return [];
    const columns = new Set(moved.flatMap((p) => [was.get(p).status, now.get(p).status]));
    const out = [];
    for (const [path, n] of now) {
      const w = was.get(path);
      if (!w || !columns.has(n.status)) continue;
      const isMoved = w.status !== n.status;
      const from = isMoved && dropped && dropped.path === path ? dropped : w;
      const dx = Math.round(from.x - n.x), dy = Math.round(from.y - n.y);
      if (isMoved || dx || dy) out.push({ path, dx, dy, moved: isMoved });
    }
    return out.sort((a, b) => b.moved - a.moved);
  }

  const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function places(board) {
    const m = new Map();
    for (const el of board.querySelectorAll('.card')) {
      const r = el.getBoundingClientRect();
      m.set(el.dataset.path, { el, status: el.closest('.col-body').dataset.status, x: r.left, y: r.top, seen: r.bottom > 0 && r.top < innerHeight });
    }
    return m;
  }

  function before(board, tasks) {
    // Cheap first: is any card on screen in another column than its task says?
    const status = new Map(tasks.map((t) => [t.path, t.status]));
    const changed = [...board.querySelectorAll('.card')].some((el) => status.has(el.dataset.path) && status.get(el.dataset.path) !== el.closest('.col-body').dataset.status);
    const dropped = drop;
    drop = null;
    if (!changed || still() || !board.offsetParent) return () => {};
    const was = places(board);
    return () => {
      const now = places(board);
      for (const { path, dx, dy, moved } of plan(was, now, dropped)) {
        const { el, status: at, seen } = now.get(path);
        if (!seen && !was.get(path).seen) continue;
        if (moved) {
          el.classList.add('card-moving');
          const run = el.animate(
            [{ transform: `translate(${dx}px, ${dy}px) scale(1.02)`, boxShadow: 'var(--shadow-3)' }, { transform: 'none' }],
            { duration: 340, easing: EASE },
          );
          run.finished.catch(() => {}).then(() => { el.classList.remove('card-moving'); if (at === 'done' && el.isConnected) tick(el); });
        } else el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: EASE });
      }
    };
  }

  // The one flourish: a card that has just reached Done.
  function tick(el) {
    const s = document.createElement('span');
    s.className = 'card-did';
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="16"/><path d="m11 18.5 5 5 9.5-10.5"/></svg>';
    el.append(s);
    s.addEventListener('animationend', (e) => { if (e.target === s) s.remove(); });
  }

  return { before, dropped: (path, r) => { drop = { path, x: r.x, y: r.y }; }, plan };
});
