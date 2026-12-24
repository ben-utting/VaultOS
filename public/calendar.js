'use strict';

// ========================================================================
// Calendar mode (window.Calendar): Agenda, Week and Month over
// /api/calendar (lib/calendar-service.js), Recently deleted, and the entry
// panel (the Automations builder's right-hand panel). A click on an entry, a
// time or a day opens a small box beside it (calendar-pop.js); the panel is
// Edit and More options. The layouts and every string come from CalendarView;
// titles, notes and card names reach the page through its esc(). Refreshes on
// show, after every write, and every 60 s while shown and the page is visible.
// Uses app.js's globals: $, toast, setMode, showLogin, calendarOn, ME, and for a linked card's Open: STATE,
// setWorkspace, openTask. more-menu.js's MoreMenu runs the panel's View menu.
// ========================================================================

(function () {
  const CC = window.CalendarCore;
  const CV = window.CalendarView;
  const esc = CV.esc;
  const VIEW_KEY = 'vaultboard.calendar.view';
  const REFRESH_MS = 60000;
  const VIEWS = ['agenda', 'week', 'month'];
  const REPEAT_CHOICES = [['none', 'None'], ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']];
  const PING_TIMED = [['none', 'None'], ['start', 'At start'], ['5m', '5 min'], ['10m', '10 min'], ['15m', '15 min'], ['30m', '30 min'], ['1h', '1 hour'], ['1d', 'Day before']];
  const PING_ALLDAY = [['none', 'None'], ['start', '08:00 on the day'], ['1d', 'Day before']];
  const FIELDS = ['title', 'date', 'allDay', 'start', 'end', 'repeat', 'ping', 'card', 'note', 'skip', 'links', 'brief', 'agent'];
  const LINKS_MAX = CC.LINKS_MAX;

  const readView = () => { try { const v = localStorage.getItem(VIEW_KEY); return VIEWS.includes(v) ? v : 'agenda'; } catch { return 'agenda'; } };
  const PHONE = matchMedia('(max-width: 700px)');
  const CAL = {
    view: readView(), anchor: null, tz: null, data: null, deleted: [], showDeleted: false,
    visible: false, timer: null, loading: 0,
    day: null,      // a phone's Week and Month: the day whose entries show underneath
    mini: null,     // Agenda's small month (YYYY-MM-01) and its own entries
    miniOcc: [],
    open: null,     // { entryId, date }: whose details are showing
    draft: null,    // the entry being added, drawn where it will go
    scrollFor: '',  // the week whose scroll place has been set
  };
  const today = () => CC.todayIn(CAL.tz || 'UTC', Date.now());

  // fetch that keeps the field errors (app.js's api() keeps only the message).
  async function call(url, opts = {}) {
    const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
    if (res.status === 401) { if (typeof showLogin === 'function') showLogin(); throw new Error('Not authenticated'); }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  // ---------- Ranges ----------
  const firstOf = (date) => `${date.slice(0, 7)}-01`;
  function monthRange(date) {
    const [y, mo] = date.split('-').map(Number);
    return [CC.mondayOf(firstOf(date)), CC.addDays(CC.mondayOf(`${date.slice(0, 7)}-${String(CC.daysInMonth(y, mo)).padStart(2, '0')}`), 6)];
  }
  function rangeOf(view, anchor) {
    if (view === 'week') { const m = CC.mondayOf(anchor); return [m, CC.addDays(m, 6)]; }
    if (view === 'month') return monthRange(anchor);
    return [anchor, CC.addDays(anchor, CV.AGENDA_DAYS - 1)];
  }
  const inRange = (date) => { const [from, to] = rangeOf(CAL.view, CAL.anchor); return date >= from && date <= to; };
  function monthStep(date, dir) {
    let [y, mo] = date.split('-').map(Number);
    mo += dir;
    if (mo < 1) { mo = 12; y--; } else if (mo > 12) { mo = 1; y++; }
    return `${y}-${String(mo).padStart(2, '0')}-01`;
  }
  // A phone shows one day's entries under the week or month: today when it is there, else the first day.
  const settleDay = () => { const t = today(); CAL.day = CAL.view === 'month' ? (t.slice(0, 7) === CAL.anchor.slice(0, 7) ? t : firstOf(CAL.anchor)) : inRange(t) ? t : rangeOf(CAL.view, CAL.anchor)[0]; };
  function goTo(date) {
    CAL.anchor = date;
    CAL.mini = firstOf(date);
    settleDay();
    return load();
  }
  function step(dir) {
    const a = CAL.anchor || today();
    goTo(CAL.view === 'week' ? CC.addDays(CC.mondayOf(a), 7 * dir) : CAL.view === 'month' ? monthStep(a, dir) : CC.addDays(a, CV.AGENDA_DAYS * dir));
  }

  // ---------- Loading ----------
  async function load() {
    const n = ++CAL.loading;
    try {
      if (!CAL.tz) {
        const first = await call('/api/calendar');
        if (!first.ok) throw new Error(first.data.error || 'The calendar could not be read');
        CAL.tz = first.data.timezone;
      }
      if (!CAL.anchor) CAL.anchor = today();
      if (!CAL.mini) CAL.mini = firstOf(CAL.anchor);
      if (!CAL.day) settleDay();
      const span = ([from, to]) => call(`/api/calendar?from=${from}&to=${to}`);
      const wantMini = CAL.view === 'agenda' && !PHONE.matches;
      const [r, d, m] = await Promise.all([span(rangeOf(CAL.view, CAL.anchor)), call('/api/calendar/deleted'), wantMini ? span(monthRange(CAL.mini)) : null]);
      if (n !== CAL.loading) return;   // a newer load started
      if (!r.ok) throw new Error(r.data.error || 'The calendar could not be read');
      CAL.data = r.data;
      CAL.tz = r.data.timezone;
      CAL.deleted = d.ok ? d.data.entries : [];
      if (m && m.ok) CAL.miniOcc = m.data.occurrences;
      banner('');
      render();
    } catch (err) {
      if (n !== CAL.loading) return;
      banner(err.message);
    }
  }
  function banner(msg) {
    $('cal-banner').textContent = msg;
    $('cal-banner').classList.toggle('hidden', !msg);
  }
  function schedule() {
    clearTimeout(CAL.timer);
    CAL.timer = null;
    if (!CAL.visible) return;
    CAL.timer = setTimeout(() => { if (document.visibilityState === 'visible') load(); schedule(); }, REFRESH_MS);
  }

  // ---------- Rendering ----------
  const attr = (el) => ['entry', 'add', 'pick', 'more', 'mini'].filter((k) => el.dataset[k]).map((k) => `[data-${k}="${CSS.escape(el.dataset[k])}"]`).join('') + (el.dataset.date ? `[data-date="${CSS.escape(el.dataset.date)}"]` : '');
  function render() {
    const d = CAL.data;
    if (!d) return;
    const t = today();
    const at = CV.clock(CAL.tz || 'UTC', Date.now());
    const small = PHONE.matches;
    const title = CV.rangeTitle(CAL.view, CAL.anchor, t);
    const say = small && CAL.view !== 'month' ? title.short : title.long;
    $('cal-title').innerHTML = say === title.short ? esc(say) : `<span class="cal-t-long">${esc(say)}</span><span class="cal-t-short">${esc(title.short)}</span>`;
    for (const b of $('cal-views').querySelectorAll('button')) {
      const on = b.dataset.v === CAL.view;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    if (CAL.visible) $('count').textContent = '';   // the top bar names the dates instead
    $('calendar-view').dataset.view = CAL.view;
    renderDeleted();
    const body = $('cal-body');
    const look = { open: CAL.open, draft: small ? null : CAL.draft };
    const html = small && CAL.view !== 'agenda' ? smallHtml(d.occurrences, t, at) : CAL.view === 'week' ? CV.weekHtml(CV.weekDays(d.occurrences, CC.mondayOf(CAL.anchor), t), at, look)
      : CAL.view === 'month' ? monthHtml(d.occurrences, t, at, look) : agendaHtml(d.occurrences, t, at, small);
    if (html !== CAL.html) {
      // The page redraws under you every minute: keep the keyboard's place and the week's scroll.
      const had = body.contains(document.activeElement) ? attr(document.activeElement) : '';
      const scroll = body.querySelector('.cal-scroll');
      const top = scroll ? scroll.scrollTop : 0;
      CAL.html = html;
      body.innerHTML = html;
      const now = body.querySelector('.cal-scroll');
      if (now) now.scrollTop = top;
      if (had) { const el = body.querySelector(had); if (el) el.focus({ preventScroll: true }); }
    }
    settleScroll(d.occurrences, t, at);
    if (window.CalendarPop) CalendarPop.place();
  }
  // Each week opens at the working day (CalendarView.weekScroll); after that its place is yours.
  function settleScroll(occ, t, at) {
    const box = $('cal-body').querySelector('.cal-scroll');
    const key = box ? CC.mondayOf(CAL.anchor) : '';
    if (key && key !== CAL.scrollFor && box.clientHeight) box.scrollTop = (CV.weekScroll(CV.weekDays(occ, key, t), at, (box.clientHeight / CV.HOUR_PX) * 60) / 60) * CV.HOUR_PX;
    if (!key || box.clientHeight) CAL.scrollFor = key;
  }
  const ym = (date) => date.split('-').map(Number);
  function agendaHtml(occ, t, at, small) {
    const days = CV.agendaDays(occ, CAL.anchor, CV.AGENDA_DAYS, t);
    const list = days.length ? CV.agendaHtml(days, t, at, CAL.open) : '<p class="cal-none">Nothing in these four weeks.</p>';
    if (small) return `<div class="cal-agenda">${list}</div>`;
    const [y, mo] = ym(CAL.mini);
    const name = `${CV.MONTH_LONG[mo - 1]} ${y}`;
    return `<div class="cal-agenda"><div class="cal-list">${list}</div><aside class="cal-side" aria-label="Jump to a date"><div class="cal-side-h"><b>${name}</b>`
      + `<button type="button" class="ghost cal-arrow" data-mini="-1" aria-label="Month before">${CV.PREV_I}</button><button type="button" class="ghost cal-arrow" data-mini="1" aria-label="Month after">${CV.NEXT_I}</button></div>`
      + `${CV.miniHtml(CV.monthCells(CAL.miniOcc, y, mo, t), CAL.anchor === t ? null : CAL.anchor, name)}</aside></div>`;
  }
  // How many lines a Month day has room for, from the window it has to fill.
  function monthHtml(occ, t, at, look) {
    const [y, mo] = ym(CAL.anchor);
    const weeks = CV.monthCells([], y, mo, t).length / 7;
    const room = $('cal-body').clientHeight || 600;
    const fit = Math.max(1, Math.floor(((room - 34) / weeks - 40) / 25));
    return CV.monthHtml(CV.monthCells(occ, y, mo, t, fit), at, look);
  }
  function smallHtml(occ, t, at) {
    const [y, mo] = ym(CAL.anchor);
    const items = occ.filter((o) => o.date === CAL.day);
    const cells = CAL.view === 'month' ? CV.monthCells(occ, y, mo, t) : CV.weekDays(occ, CC.mondayOf(CAL.anchor), t).map((c) => ({ ...c, count: c.items.length }));
    return CV.miniHtml(cells, CAL.day, CV.rangeTitle(CAL.view, CAL.anchor, t).long) + CV.pickedHtml(CAL.day, items, t, at, CAL.open);
  }
  function renderDeleted() {
    const n = CAL.deleted.length;
    $('cal-deleted-btn').textContent = `Recently deleted (${n})`;
    $('cal-deleted-btn').classList.toggle('hidden', !n);
    $('cal-deleted-btn').setAttribute('aria-expanded', String(CAL.showDeleted && n > 0));
    const box = $('cal-deleted');
    box.classList.toggle('hidden', !(CAL.showDeleted && n));
    box.innerHTML = CAL.deleted.map((e) => `<div class="cal-del-row"><span class="cal-del-t">${esc(e.title)}</span>`
      + `<span class="cal-del-m">${esc([CV.dMon(e.date), e.repeatText, `deleted ${CV.dMon(String(e.deletedAt).slice(0, 10))}`].filter(Boolean).join(' · '))}</span>`
      + `<button type="button" class="su-btn su-sm" data-restore="${esc(e.id)}">Restore</button></div>`).join('');
  }

  // ---------- The entry panel ----------
  const P = { id: null, date: null, entry: null, repeat: 'none', days: [], until: null, ping: 'start', card: null, confirming: false, clean: '' };
  const repeatOf = () => {
    if (P.repeat === 'none') return null;
    const r = { every: P.repeat };
    if (P.repeat === 'weekly') r.days = [...P.days].sort((a, b) => a - b);
    if (P.until) r.until = P.until;
    return r;
  };
  // A new entry with no time clicked: the next full hour, on the day you are looking at (today when it's on the page).
  function newAt() {
    const t = today();
    const { min } = CV.clock(CAL.tz || 'UTC', Date.now());
    const small = PHONE.matches && CAL.view !== 'agenda';
    let date = !CAL.visible || !CAL.anchor ? t : small ? CAL.day : inRange(t) && (CAL.view !== 'month' || CAL.anchor.slice(0, 7) === t.slice(0, 7)) ? t : CAL.view === 'week' ? CC.mondayOf(CAL.anchor) : CAL.anchor;
    const late = date === t && min >= 23 * 60;   // nothing left of today
    if (late) date = CC.addDays(t, 1);
    return { title: '', date, allDay: false, ...CV.slotAt(late ? 9 * 60 : (Math.floor(min / 60) + 1) * 60), ping: 'start' };
  }
  function chips(el, list, value) {
    el.innerHTML = list.map(([v, label]) => `<button type="button" class="ab-chip" data-v="${v}" aria-pressed="${v === value}">${esc(label)}</button>`).join('');
  }
  function paintRepeat() {
    chips($('ce-repeat'), REPEAT_CHOICES, P.repeat);
    $('ce-days').classList.toggle('hidden', P.repeat !== 'weekly');
    $('ce-days').innerHTML = CC.DAY_SHORT.map((d, i) => `<button type="button" class="ab-chip" data-v="${i}" aria-pressed="${P.days.includes(i)}">${d}</button>`).join('');
    $('ce-until-row').classList.toggle('hidden', P.repeat === 'none');
    $('ce-until-none').classList.toggle('hidden', !!P.until);
    $('ce-until-set').classList.toggle('hidden', !P.until);
    $('ce-until').value = P.until || '';
  }
  function paintPing() {
    const allDay = $('ce-allday').checked;
    const list = allDay ? PING_ALLDAY : PING_TIMED;
    if (!list.some(([v]) => v === P.ping)) P.ping = 'start';
    chips($('ce-ping'), list, P.ping);
  }
  function paintAllDay() {
    const allDay = $('ce-allday').checked;
    $('ce-times').classList.toggle('hidden', allDay);
    paintPing();
  }
  function paintCard() {
    const c = P.card;
    $('ce-card-chip').classList.toggle('hidden', !c);
    $('ce-card-edit').classList.toggle('hidden', !c);
    $('ce-card-link').classList.toggle('hidden', !!c);
    if (c) $('ce-card-chip').textContent = c.exists === false ? `${c.title} (card not found)` : c.title;
    $('ce-card-chip').classList.toggle('cal-chip-gone', !!c && c.exists === false);
    $('ce-card-pick').classList.add('hidden');
    paintCardOpen();
  }
  // Open (and the card's name) takes you to the linked card's task. Like the Agent button it waits while the form
  // has unsaved changes, since leaving the panel would drop them; a card that's gone can't be opened.
  function paintCardOpen() {
    const c = P.card;
    if (!c) return;
    const gone = c.exists === false;
    const dirty = !gone && JSON.stringify(formValue()) !== P.clean;
    const tip = gone ? 'Card not found' : dirty ? 'Save first' : `Open ${c.title}`;
    for (const id of ['ce-card-open', 'ce-card-chip']) {
      const b = $(id);
      b.disabled = gone || dirty;
      b.dataset.tip = tip;
    }
    $('ce-card-open').setAttribute('aria-label', gone ? 'Open: card not found' : dirty ? 'Open: save first' : `Open ${c.title}`);
  }
  // Over the calendar, not on the Board: closing the task brings you back here. A card on another board switches
  // the workspace first, so the drawer's reads and writes go to that board (as Automations does).
  function openLinkedCard() {
    if (!P.card || $('ce-card-open').disabled) return;
    const c = P.card;
    closePanel();
    goToCard(c);
  }
  function goToCard(c) {
    if (c.board && typeof STATE !== 'undefined' && c.board !== STATE.workspace) setWorkspace(c.board);
    openTask(c.path);
  }
  function clearErrors() {
    for (const f of FIELDS) { const el = $(`ce-${f}-err`); if (el) el.textContent = ''; }
    $('ce-err').textContent = '';
  }
  function showErrors(errors) {
    let shown = false;
    for (const [f, msg] of Object.entries(errors || {})) {
      const el = $(`ce-${f}-err`);
      if (el) { el.textContent = msg; shown = true; } else $('ce-err').textContent = msg;
    }
    if (!shown && !$('ce-err').textContent) $('ce-err').textContent = 'Check the fields above';
  }
  const whoName = (w) => (w && w.kind === 'agent' ? w.agent || 'an agent' : 'you');
  const stamp = (at) => (at ? `${CV.dMon(CC.todayIn(CAL.tz || 'UTC', Date.parse(at)))} ${CV.wallHm(Date.parse(at), CAL.tz || 'UTC')}` : '');
  function metaLine(e) {
    if (!e || !e.created) return '';
    const parts = [`Added by ${whoName(e.created.by)} · ${stamp(e.created.at)}`];
    if (e.updated && e.updated.at !== e.created.at) parts.push(`Changed by ${whoName(e.updated.by)} · ${stamp(e.updated.at)}`);
    return parts.join(' · ');
  }

  function fill(e, date, start) {
    P.entry = e;
    P.id = e ? e.id : null;
    P.date = date || null;
    P.confirming = false;
    $('ce-head').textContent = e ? 'Edit entry' : 'New entry';
    const s = e || start || newAt();
    $('ce-title').value = s.title || '';
    $('ce-date').value = s.date;
    $('ce-allday').checked = !!s.allDay;
    $('ce-start').value = s.start || newAt().start;
    $('ce-end').value = s.end || '';
    P.repeat = e && e.repeat ? e.repeat.every : 'none';
    P.days = e && e.repeat && e.repeat.days ? [...e.repeat.days] : [CC.weekday($('ce-date').value || today())];
    P.until = e && e.repeat && e.repeat.until ? e.repeat.until : null;
    P.ping = e || start ? (s.ping || 'none') : 'start';
    P.card = e && e.card ? e.card : null;
    $('ce-note').value = e ? e.note : '';
    paintLinks(e && Array.isArray(e.links) ? e.links : []);
    $('ce-brief').value = e && e.brief ? e.brief : '';
    paintAgentChoice(e ? e.agent || '' : '');
    $('ce-meta').textContent = metaLine(e);
    $('ce-delete').classList.toggle('hidden', !e);
    $('ce-skip').classList.toggle('hidden', !(e && e.repeat && date));
    $('ce-clear').classList.toggle('hidden', !(e && !e.repeat));
    $('ce-save').textContent = e ? 'Save' : 'Add';
    $('ce-confirm').classList.add('hidden');
    $('ce-actions').classList.remove('hidden');
    clearErrors();
    paintRepeat();
    paintAllDay();
    paintCard();
    P.clean = JSON.stringify(formValue());
    paintAgentBtn();
    paintCardOpen();
  }

  // ---------- Links, focus and agent (the Agent button, spec 2026-11-19 §5.2) ----------
  function linkRow(v) {
    return `<li class="ce-link"><input class="su-input" type="text" maxlength="500" autocomplete="off" value="${esc(v)}" placeholder="https://… or a vault path" aria-label="Link">`
      + '<button type="button" class="ghost ce-link-x" aria-label="Remove this link">✕</button></li>';
  }
  function paintLinks(list) {
    $('ce-links').innerHTML = list.map(linkRow).join('');
    $('ce-link-add').classList.toggle('hidden', list.length >= LINKS_MAX);
  }
  const linkValues = () => [...$('ce-links').querySelectorAll('input')].map((i) => i.value);
  // The Agent choices: Default (the Settings agent), then the built-ins. Loaded once per visit to the mode.
  let AGENTS = { default: null, agents: [] };
  async function loadAgents() {
    try { const r = await call('/api/calendar/agents'); if (r.ok) AGENTS = r.data; } catch { /* keep the last list */ }
    if (panelOpen()) paintAgentChoice($('ce-agent').value);
  }
  function paintAgentChoice(value) {
    const def = AGENTS.default ? `Default (${AGENTS.default.label})` : 'Default';
    const opts = [['', def], ...AGENTS.agents.map((a) => [a.id, a.label])];
    if (value && !opts.some(([v]) => v === value)) opts.push([value, value]);
    $('ce-agent').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    $('ce-agent').value = value || '';
  }
  // Saved entries only; greyed out while the form has unsaved changes (the agent is briefed from what's saved).
  function paintAgentBtn() {
    const btn = $('ce-agent-btn');
    const e = P.entry;
    const a = e && window.CalendarAgent ? CalendarAgent.forItem(e.agent || null, e.agentLabel || null) : null;
    btn.classList.toggle('hidden', !a);
    if (!a) return;
    const dirty = JSON.stringify(formValue()) !== P.clean;
    btn.innerHTML = `${a.mark}<span>Agent</span>`;
    btn.disabled = dirty;
    btn.dataset.tip = dirty ? 'Save first' : `Open ${a.label} on this reminder. It reads the note and the card, then asks you what to do.`;
    btn.setAttribute('aria-label', dirty ? 'Agent: save first' : `Open ${a.label} on this reminder`);
  }
  let dirtyFrame = 0;
  const checkDirty = () => {
    cancelAnimationFrame(dirtyFrame);
    dirtyFrame = requestAnimationFrame(() => { paintAgentBtn(); paintCardOpen(); });
  };

  // ---------- The panel's view: side panel, centred or full screen (the task drawer's three) ----------
  // Remembered on its own, so tasks can read full screen while entries stay a side panel. A phone shows one
  // full-screen sheet whatever is chosen, and hides the button (styles.css).
  const PANEL_VIEW_KEY = 'vaultboard.calendar.panelView';
  const PANEL_VIEWS = ['side', 'center', 'full'];
  function applyPanelView(v) {
    const view = PANEL_VIEWS.includes(v) ? v : 'side';
    try { localStorage.setItem(PANEL_VIEW_KEY, view); } catch { /* not remembered */ }
    for (const x of PANEL_VIEWS) $('cal-panel').classList.toggle('view-' + x, x === view);
    for (const b of $('ce-more-menu').querySelectorAll('[data-v]')) b.setAttribute('aria-checked', String(b.dataset.v === view));
  }
  applyPanelView((() => { try { return localStorage.getItem(PANEL_VIEW_KEY); } catch { return null; } })());
  for (const b of $('ce-more-menu').querySelectorAll('[data-v]')) b.addEventListener('click', () => applyPanelView(b.dataset.v));
  const PANEL_MORE = MoreMenu.attach($('ce-more'), $('ce-more-menu'));

  function openPanel() {
    $('cal-panel').classList.remove('hidden');
    $('cal-scrim').classList.remove('hidden');
    $('cal-panel').scrollTop = 0;
    $('ce-title').focus({ preventScroll: true });
  }
  function closePanel() {
    PANEL_MORE.close({ focus: false });
    $('cal-panel').classList.add('hidden');
    $('cal-scrim').classList.add('hidden');
    P.entry = null;
    P.id = null;
  }
  const panelOpen = () => !$('cal-panel').classList.contains('hidden');
  // Opened from Today (Coming up) the mode may never have been shown, so the Agent choices load here too.
  const ensureAgents = () => { if (!AGENTS.agents.length) loadAgents(); };
  function openNew(start) { fill(null, null, start); openPanel(); ensureAgents(); }
  async function openEntry(entryId, date) {
    const r = await call(`/api/calendar/entry/${encodeURIComponent(entryId)}`);
    if (!r.ok) { toast(r.data.error || 'That entry is gone'); return; }
    fill(r.data.entry, date);
    openPanel();
    ensureAgents();
  }
  function formValue() {
    const allDay = $('ce-allday').checked;
    return {
      title: $('ce-title').value, date: $('ce-date').value, allDay,
      start: allDay ? null : $('ce-start').value || null, end: allDay ? null : $('ce-end').value || null,
      repeat: repeatOf(), ping: P.ping === 'none' ? null : P.ping, card: P.card ? P.card.path : null, note: $('ce-note').value,
      links: linkValues().map((l) => l.trim()).filter(Boolean), brief: $('ce-brief').value, agent: $('ce-agent').value || null,
    };
  }
  async function save() {
    clearErrors();
    const body = formValue();
    if (P.repeat === 'weekly' && !P.days.length) { $('ce-repeat-err').textContent = 'Pick at least one day'; return; }
    $('ce-save').disabled = true;
    try {
      const r = P.id
        ? await call(`/api/calendar/entry/${encodeURIComponent(P.id)}`, { method: 'PUT', body: JSON.stringify(body) })
        : await call('/api/calendar/entry', { method: 'POST', body: JSON.stringify(body) });
      if (!r.ok) {
        if (r.data.errors) showErrors(r.data.errors); else $('ce-err').textContent = r.data.error || 'Not saved';
        return;
      }
      const edited = !!P.id;   // closePanel() clears P.id
      closePanel();
      sayWritten(r.data, edited);
      await afterWrite();
    } catch (err) {
      $('ce-err').textContent = err.message;
    } finally {
      $('ce-save').disabled = false;
    }
  }
  function sayWritten(d, edited) {
    if (d.warning) toast(`${edited ? 'Saved' : `Added: ${d.entry.title}`}. ${d.warning}`, { ms: 9000 });
    else toast(edited ? 'Saved' : `Added: ${d.entry.title}`, { tone: 'info' });
  }
  async function afterWrite() {
    await load();
    if (window.CalendarDue) CalendarDue.refresh();
    if (window.Today && Today.refreshComing) Today.refreshComing();
  }
  function askDelete() {
    const e = P.entry;
    if (!e) return;
    const series = !!(e.repeat && P.date);
    $('ce-confirm-t').textContent = series ? 'Delete this one, or the whole series?' : 'Delete this entry? It stays in Recently deleted for 30 days.';
    $('ce-del-one').classList.toggle('hidden', !series);
    $('ce-del-all').textContent = series ? 'Whole series' : 'Delete';
    P.confirming = true;
    $('ce-actions').classList.add('hidden');
    $('ce-confirm').classList.remove('hidden');
    (series ? $('ce-del-one') : $('ce-del-all')).focus();
  }
  function cancelDelete() {
    P.confirming = false;
    $('ce-confirm').classList.add('hidden');
    $('ce-actions').classList.remove('hidden');
    $('ce-delete').focus();
  }
  // Clear this date (a repeat) or Clear (a one-off): CalendarClear takes it off the calendar with an Undo toast.
  function skipDate() {
    const id = P.id;
    const date = P.date || (P.entry && P.entry.date);
    closePanel();
    CalendarClear.clear(id, date);
  }
  async function deleteAll() {
    const id = P.id;
    const title = P.entry ? P.entry.title : '';
    const r = await call(`/api/calendar/entry/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!r.ok) { $('ce-err').textContent = r.data.error || 'Not deleted'; cancelDelete(); return; }
    closePanel();
    toast(`Deleted: ${title}`, { action: 'Undo', onAction: () => restore(id) });
    await afterWrite();
  }
  async function restore(id) {
    const r = await call(`/api/calendar/deleted/${encodeURIComponent(id)}/restore`, { method: 'POST' });
    if (!r.ok) { toast(r.data.error || 'Not restored'); return; }
    toast(`Restored: ${r.data.entry.title}`, { tone: 'info' });
    await afterWrite();
  }

  // The card picker: titles across every workspace.
  let pickTimer = null;
  function openPicker() {
    $('ce-card-pick').classList.remove('hidden');
    $('ce-card-link').classList.add('hidden');
    $('ce-card-q').value = '';
    $('ce-card-q').focus();
    searchCards('');
  }
  async function searchCards(q) {
    const r = await call(`/api/calendar/cards?q=${encodeURIComponent(q)}`);
    if (!r.ok) return;
    const ws = (typeof WORKSPACE_LIST !== 'undefined' ? WORKSPACE_LIST : []);
    const label = (k) => { const w = ws.find((x) => x.key === k); return w ? w.label : k || ''; };
    $('ce-card-res').innerHTML = r.data.cards.length
      ? r.data.cards.map((c) => `<li><button type="button" class="cal-pick" data-path="${esc(c.path)}" data-title="${esc(c.title)}" data-board="${esc(c.board)}">`
        + `<span>${esc(c.title)}</span><span class="cal-pick-b">${esc(label(c.board))}</span></button></li>`).join('')
      : '<li class="cal-none">No cards match</li>';
  }

  // ---------- The small box: details, a quick add, the rest of a day (calendar-pop.js) ----------
  const inBody = (sel) => $('cal-body').querySelector(sel);
  const entrySel = (o) => `[data-entry="${CSS.escape(o.entryId)}"][data-date="${CSS.escape(o.date)}"]`;
  function showDetails(entryId, date) {
    const o = CAL.data && CAL.data.occurrences.find((x) => x.entryId === entryId && x.date === date);
    if (!o) return;
    const back = () => inBody(entrySel(o)) || inBody(`[data-more="${o.date}"]`);
    const agent = window.CalendarAgent ? CalendarAgent.forItem(o.agent || null, o.agentLabel || null) : null;
    const then = (f) => () => { CalendarPop.close({ focus: false }); f(); };
    CalendarPop.close({ focus: false });
    CAL.open = { entryId, date };
    render();
    CalendarPop.open('entry', {
      show: [o, agent], at: back,
      on: {
        edit: then(() => openEntry(entryId, date)),
        clear: then(() => CalendarClear.clear(entryId, date)),
        agent: then(() => CalendarAgent.launch(entryId, date)),
        card: then(() => goToCard(o.card)),
        closed: () => { CAL.open = null; render(); },
      },
    });
  }
  // Click a time or a day (or + New) and type a name. Clicking another time while the box is open moves the entry
  // there and keeps what you typed.
  function startAdd(slot, { scroll = false } = {}) {
    const had = CalendarPop.kind() === 'add' ? CalendarPop.values() : null;
    const v = { ...newAt(), ...slot, title: had ? had.title : '' };
    if (CV.isPast({ ...v, end: null }, CV.clock(CAL.tz || 'UTC', Date.now()))) v.ping = 'none';   // writing down something that has been
    CalendarPop.close({ focus: false });
    CAL.draft = v;
    render();
    const at = () => inBody('.cal-draft') || $('cal-new');
    if (scroll && inBody('.cal-draft')) inBody('.cal-draft').scrollIntoView({ block: 'nearest' });
    CalendarPop.open('add', {
      show: [v], at, label: 'New entry',
      back: () => inBody(`[data-add="${v.date}"]`) || $('cal-new'),
      on: {
        input: (x) => { CAL.draft = x; render(); },
        times: () => { const n = newAt(); return { start: n.start, end: n.end }; },
        more: (x) => { CalendarPop.close({ focus: false }); openNew(x); },
        submit: quickAdd,
        closed: () => { CAL.draft = null; render(); },
      },
    });
  }
  let adding = false;
  async function quickAdd(v) {
    if (adding) return;
    adding = true;
    CalendarPop.fail('');
    try {
      const r = await call('/api/calendar/entry', { method: 'POST', body: JSON.stringify({ ...v, repeat: null, card: null, note: '', links: [], brief: '', agent: null }) });
      if (!r.ok) { CalendarPop.fail(Object.values(r.data.errors || {})[0] || r.data.error || 'Not added'); return; }
      CalendarPop.close({ focus: false });
      sayWritten(r.data, false);
      await afterWrite();
      const el = inBody(`[data-entry="${CSS.escape(r.data.entry.id)}"]`) || $('cal-new');
      el.focus({ preventScroll: true });
    } catch (err) {
      CalendarPop.fail(err.message);
    } finally {
      adding = false;
    }
  }
  function showDay(date) {
    const items = CAL.data.occurrences.filter((o) => o.date === date);
    CalendarPop.open('day', { show: [date, items, CV.clock(CAL.tz || 'UTC', Date.now())], at: () => inBody(`[data-more="${date}"]`), on: { pick: showDetails } });
  }

  // ---------- Events ----------
  $('mode-calendar').addEventListener('click', () => setMode('calendar'));
  $('cal-prev').addEventListener('click', () => step(-1));
  $('cal-next').addEventListener('click', () => step(1));
  $('cal-today').addEventListener('click', () => { CAL.scrollFor = ''; goTo(today()); });
  $('cal-views').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b || b.dataset.v === CAL.view) return;
    const here = CAL.anchor && inRange(today());   // looking at now: the next view opens on now too
    CAL.view = b.dataset.v;
    try { localStorage.setItem(VIEW_KEY, CAL.view); } catch { /* private window: not remembered */ }
    goTo(here || !CAL.anchor ? today() : CAL.anchor);
  });
  $('cal-new').addEventListener('click', () => { if (CAL.data) startAdd({}, { scroll: true }); });
  $('cal-body').addEventListener('click', (e) => {
    const on = (sel) => e.target.closest(sel);
    const kind = CalendarPop.kind();
    const entry = on('[data-entry]');
    if (entry) { if (CalendarPop.leave()) showDetails(entry.dataset.entry, entry.dataset.date); return; }
    const more = on('[data-more]');
    if (more) { if (CalendarPop.leave()) showDay(more.dataset.more); return; }
    const mini = on('[data-mini]');
    if (mini) { CAL.mini = monthStep(CAL.mini, Number(mini.dataset.mini)); load(); return; }
    const pick = on('[data-pick]');
    if (pick) { CalendarPop.leave(); pickDay(pick.dataset.pick); return; }
    if (kind && kind !== 'add') { CalendarPop.close({ focus: false }); return; }   // the click that shuts a box does only that
    if (on('.cal-draft')) return;
    const slot = on('[data-slot]');
    if (slot) { startAdd({ date: slot.dataset.slot, allDay: false, ...CV.slotAt(((e.clientY - slot.getBoundingClientRect().top) / CV.HOUR_PX) * 60) }); return; }
    const day = on('[data-allday], [data-day]');
    if (day) startAdd({ date: day.dataset.allday || day.dataset.day, allDay: true, start: null, end: null });
    else if (kind) CalendarPop.leave();
  });
  // A small month's day: Agenda starts from it; a phone's Week and Month show its entries underneath.
  function pickDay(date) {
    if (CAL.view === 'agenda') { goTo(date); return; }
    if (CAL.view === 'month' && date.slice(0, 7) !== CAL.anchor.slice(0, 7)) { goTo(firstOf(date)).then(() => { CAL.day = date; render(); }); return; }
    CAL.day = date;
    render();
  }
  let sized = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(sized); sized = requestAnimationFrame(() => { if (CAL.visible) render(); }); });
  PHONE.addEventListener('change', () => { if (CAL.visible) { CalendarPop.close({ focus: false }); settleDay(); load(); } });
  $('cal-deleted-btn').addEventListener('click', () => { CAL.showDeleted = !CAL.showDeleted; renderDeleted(); });
  $('cal-deleted').addEventListener('click', (e) => { const b = e.target.closest('[data-restore]'); if (b) restore(b.dataset.restore); });

  $('ce-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  $('ce-save').addEventListener('click', save);
  $('ce-cancel').addEventListener('click', closePanel);
  $('ce-close').addEventListener('click', closePanel);
  $('cal-scrim').addEventListener('click', closePanel);
  $('ce-allday').addEventListener('change', paintAllDay);
  $('ce-date').addEventListener('change', () => { if (P.repeat === 'weekly' && P.days.length <= 1) { P.days = [CC.weekday($('ce-date').value)]; paintRepeat(); } });
  $('ce-repeat').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    P.repeat = b.dataset.v;
    if (P.repeat === 'weekly' && !P.days.length && CC.isDate($('ce-date').value)) P.days = [CC.weekday($('ce-date').value)];
    paintRepeat();
  });
  $('ce-days').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    const d = Number(b.dataset.v);
    P.days = P.days.includes(d) ? P.days.filter((x) => x !== d) : [...P.days, d];
    paintRepeat();
  });
  $('ce-until-add').addEventListener('click', () => { P.until = CC.addDays($('ce-date').value || today(), 28); paintRepeat(); $('ce-until').focus(); });
  $('ce-until-clear').addEventListener('click', () => { P.until = null; paintRepeat(); });
  $('ce-until').addEventListener('change', () => { P.until = $('ce-until').value || null; });
  $('ce-ping').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { P.ping = b.dataset.v; paintPing(); } });
  $('ce-card-link').addEventListener('click', openPicker);
  $('ce-card-change').addEventListener('click', openPicker);
  $('ce-card-remove').addEventListener('click', () => { P.card = null; paintCard(); });
  $('ce-card-open').addEventListener('click', openLinkedCard);
  $('ce-card-chip').addEventListener('click', openLinkedCard);
  $('ce-card-q').addEventListener('input', () => { clearTimeout(pickTimer); pickTimer = setTimeout(() => searchCards($('ce-card-q').value), 200); });
  $('ce-card-res').addEventListener('click', (e) => {
    const b = e.target.closest('.cal-pick');
    if (!b) return;
    P.card = { path: b.dataset.path, title: b.dataset.title, exists: true, board: b.dataset.board };
    paintCard();
  });
  $('ce-delete').addEventListener('click', askDelete);
  $('ce-keep').addEventListener('click', cancelDelete);
  $('ce-del-one').addEventListener('click', skipDate);
  $('ce-del-all').addEventListener('click', deleteAll);
  $('ce-skip').addEventListener('click', skipDate);
  $('ce-clear').addEventListener('click', skipDate);
  $('ce-link-add').addEventListener('click', () => {
    const list = linkValues();
    if (list.length >= LINKS_MAX) return;
    paintLinks([...list, '']);
    const inputs = $('ce-links').querySelectorAll('input');
    inputs[inputs.length - 1].focus();
    checkDirty();
  });
  $('ce-links').addEventListener('click', (e) => {
    const x = e.target.closest('.ce-link-x');
    if (!x) return;
    x.closest('.ce-link').remove();
    $('ce-link-add').classList.toggle('hidden', linkValues().length >= LINKS_MAX);
    checkDirty();
  });
  $('ce-form').addEventListener('input', checkDirty);
  $('ce-form').addEventListener('change', checkDirty);
  $('ce-form').addEventListener('click', checkDirty);   // the chips (repeat, ping, days) and the card picker
  $('ce-agent-btn').addEventListener('click', () => {
    if (!P.id || $('ce-agent-btn').disabled) return;
    const id = P.id;
    const date = P.date || undefined;
    closePanel();
    CalendarAgent.launch(id, date);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panelOpen()) { e.stopPropagation(); if (P.confirming) cancelDelete(); else closePanel(); }
  }, true);
  document.addEventListener('visibilitychange', () => { if (CAL.visible && document.visibilityState === 'visible') load(); });

  // ---------- The mode ----------
  window.Calendar = {
    init() {},
    show() {
      CAL.visible = true;
      loadAgents();
      if (CAL.data) render();
      load();
      schedule();
    },
    hide() {
      CAL.visible = false;
      schedule();
      if (panelOpen()) closePanel();
      CalendarPop.close({ focus: false });
      CAL.scrollFor = '';
    },
    // Settings changed what is on (applyMe).
    featureChanged() {
      if (!calendarOn()) { CAL.data = null; CAL.tz = null; CAL.html = ''; clearTimeout(CAL.timer); CAL.timer = null; }
    },
    openEntry,
    openNew,
    refresh() { if (CAL.visible) return load(); return Promise.resolve(); },
  };
})();
