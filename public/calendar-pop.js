'use strict';

// ========================================================================
// CalendarPop — the small box Calendar opens beside what you clicked: an
// entry's details, a quick "What is it?" for a new one, or the rest of a full
// Month day. One at a time. On a phone it is a sheet (new entries at the top,
// clear of the keyboard; details at the foot). calendar.js owns the data and
// says what each button does (on); the markup is CalendarView's, escaped.
//   open(kind, { show, at, label, back, on })
//     kind  'entry' | 'add' | 'day'
//     show  what that kind's CalendarView template takes (DRAW, below: the only markup that gets in here)
//     at    () => the element to sit beside (asked again after every redraw)
//     back  () => where focus goes when the box is shut from inside it
//     on    { <data-act>: (form values) => void, submit, input }
// ========================================================================

(function () {
  const CV = window.CalendarView;
  const DRAW = { entry: CV.detailsHtml, add: CV.quickHtml, day: CV.dayListHtml };
  const GAP = 10;
  const EDGE = 12;
  const phone = () => matchMedia('(max-width: 700px)').matches;
  let box = null;
  let scrim = null;
  let now = null;

  function build() {
    scrim = document.createElement('div');
    scrim.className = 'calp-scrim hidden';
    box = document.createElement('div');
    box.className = 'cal-pop hidden';
    box.setAttribute('role', 'dialog');
    document.body.append(scrim, box);
    scrim.addEventListener('click', () => leave());
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) return act(b.dataset.act);
      const row = e.target.closest('[data-entry]');
      if (row && now && now.on.pick) now.on.pick(row.dataset.entry, row.dataset.date);
    });
    box.addEventListener('submit', (e) => { e.preventDefault(); if (now && now.on.submit) now.on.submit(values()); });
    box.addEventListener('input', () => { if (now && now.on.input) now.on.input(values()); });
  }
  function act(name) {
    if (!now) return;
    if (name === 'close') return close();
    if (name === 'timed') return timed();
    if (now.on[name]) now.on[name](values());
  }

  // ---------- A new entry's fields ----------
  const form = () => box && box.querySelector('.calp-form');
  function values() {
    const f = form();
    if (!f) return null;
    const allDay = f.querySelector('.calp-times').classList.contains('hidden');
    const v = (n) => f.elements[n].value;
    return { title: v('title'), date: v('date'), allDay, start: allDay ? null : v('start') || null, end: allDay ? null : v('end') || null, ping: v('ping') === 'none' ? null : v('ping') };
  }
  // "Add a time" on a whole-day entry: the times on.start has ready, and the reminders that go with them.
  function timed() {
    const f = form();
    const t = now.on.times ? now.on.times() : { start: '09:00', end: '10:00' };
    f.elements.start.value = t.start;
    f.elements.end.value = t.end;
    f.querySelector('.calp-times').classList.remove('hidden');
    f.querySelector('.calp-timed').classList.add('hidden');
    f.elements.ping.innerHTML = CV.optionsHtml(false, f.elements.ping.value === 'none' ? 'none' : 'start');
    f.elements.start.focus();
    if (now.on.input) now.on.input(values());
    place();
  }
  function fail(msg) {
    const p = box && box.querySelector('.calp-err');
    if (p) p.textContent = msg;
    place();
  }

  // ---------- Where it sits ----------
  function place() {
    if (!now) return;
    if (phone()) { box.style.left = box.style.top = ''; return; }
    const el = now.at();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const dock = parseFloat(getComputedStyle(document.body).getPropertyValue('--dock-space')) || 0;
    const floor = innerHeight - dock - EDGE;
    const r = el ? el.getBoundingClientRect() : now.last || { left: innerWidth / 2, right: innerWidth / 2, top: 80, bottom: 80 };
    now.last = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    let x = r.right + GAP;
    let y = r.top - 8;
    if (x + w > innerWidth - EDGE) {
      x = r.left - GAP - w;
      if (x < EDGE) { x = Math.min(Math.max(r.right - w, EDGE), innerWidth - EDGE - w); y = r.bottom + GAP; if (y + h > floor) y = r.top - GAP - h; }
    }
    box.style.left = `${Math.round(x)}px`;
    box.style.top = `${Math.round(Math.max(EDGE, Math.min(y, floor - h)))}px`;
  }

  function open(kind, o) {
    if (!box) build();
    now = { kind, at: o.at, back: o.back || o.at, on: o.on || {}, last: null };
    box.dataset.kind = kind;
    box.innerHTML = DRAW[kind](...o.show);
    if (o.label) box.setAttribute('aria-label', o.label); else box.removeAttribute('aria-label');
    if (kind === 'add') box.removeAttribute('aria-labelledby'); else box.setAttribute('aria-labelledby', 'calp-h');
    box.classList.remove('hidden');
    scrim.classList.remove('hidden');
    place();
    const first = ['.calp-title', '[data-act="edit"]', '.cal-row', '.calp-x'].map((q) => box.querySelector(q)).find(Boolean);
    if (first) first.focus({ preventScroll: true });
  }
  function close({ focus = true } = {}) {
    if (!now) return;
    const was = now;
    now = null;
    box.classList.add('hidden');
    scrim.classList.add('hidden');
    box.innerHTML = '';
    if (was.on.closed) was.on.closed();
    if (focus) { const t = was.back(); if (t && t.focus) t.focus({ preventScroll: true }); }
  }
  // A click elsewhere shuts it, unless you have typed a name: that is only thrown away on purpose (× or Escape).
  function leave() {
    if (now && now.kind === 'add' && values().title.trim()) { form().elements.title.focus({ preventScroll: true }); return false; }
    close({ focus: false });
    return true;
  }

  // Capture, so the click that opens a box doesn't also shut it. Clicks on the calendar itself are calendar.js's.
  document.addEventListener('click', (e) => {
    if (!now || e.target.closest('.cal-pop, .calp-scrim, #cal-body, .toast, .cal-toasts')) return;
    leave();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!now) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab' || !box.contains(document.activeElement)) return;
    const stops = [...box.querySelectorAll('button, input, select')].filter((x) => x.offsetWidth && !x.disabled);
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus(); }
  }, true);
  window.addEventListener('resize', place);
  document.addEventListener('scroll', (e) => { if (now && !box.contains(e.target)) place(); }, true);

  window.CalendarPop = { open, close, leave, place, fail, values, kind: () => (now ? now.kind : null) };
})();
