'use strict';

// ========================================================================
// CalendarView — the strings and markup Calendar mode, the Due panel, the
// reminder toasts and Today's Coming up card show (window.CalendarView; also
// a Node module for the tests). Pure: no DOM, no clock of its own. Every text
// value an agent or the person wrote reaches the markup through esc().
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f(require('./calendar-core'));
  else root.CalendarView = f(root.CalendarCore);
})(typeof self !== 'undefined' ? self : this, function (CC) {
  const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const AGENDA_DAYS = 28;
  const HOUR_PX = 48;   // one hour of Week's grid (styles.css draws its lines at the same step)

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const parts = (d) => d.split('-').map(Number);
  const dShort = (d) => `${CC.DAY_SHORT[CC.weekday(d)]} ${parts(d)[2]}`;                          // Sat 21
  const dMon = (d) => `${dShort(d)} ${CC.MONTH_SHORT[parts(d)[1] - 1]}`;                          // Sat 21 Nov
  const wallHm = (ms, tz) => { const p = wall(ms, tz); return `${pad(p.h)}:${pad(p.mi)}`; };   // HH:MM in tz
  function wall(ms, tz) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
    return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, h: p.hour === 24 ? 0 : p.hour, mi: p.minute };
  }
  const toMs = (t) => (typeof t === 'number' ? t : Date.parse(t));

  // ---------- Labels ----------
  const byText = (who) => (who && who.kind === 'agent' ? `Added by ${who.agent || 'an agent'}` : '');
  const timeText = (o) => (o.allDay ? 'All day' : `${o.start}${o.end ? `–${o.end}` : ''}`);   // Today's Coming up

  // ---------- Layouts ----------
  const order = (a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || String(a.start || '').localeCompare(String(b.start || '')) || String(a.title).localeCompare(String(b.title));
  function byDate(occurrences) {
    const m = new Map();
    for (const o of occurrences) { if (!m.has(o.date)) m.set(o.date, []); m.get(o.date).push(o); }
    for (const list of m.values()) list.sort(order);
    return m;
  }
  // The calendar's own wall clock, for what counts as over: { date, min }.
  const clock = (tz, now) => { const p = wall(now, tz); return { date: p.date, min: p.h * 60 + p.mi }; };
  const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const hhmm = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
  const DAY_MIN = 1440;
  const isPast = (o, at) => o.date < at.date || (o.date === at.date && !o.allDay && mins(o.end || o.start) <= at.min);
  // An event has an end (or a whole day); a reminder is a moment. They are drawn differently.
  const kindOf = (o) => (o.allDay ? 'is-all' : o.end ? 'is-ev' : 'is-rem');

  // Agenda: one group per day with entries, and today always.
  function agendaDays(occurrences, from, days, today) {
    const m = byDate(occurrences);
    return Array.from({ length: days }, (_, i) => CC.addDays(from, i))
      .filter((date) => m.has(date) || date === today)
      .map((date) => ({ date, today: date === today, past: date < today, items: m.get(date) || [] }));
  }
  // One day's timed entries side by side where they overlap: each block gets a column out of the number its cluster
  // needs. Nothing is drawn shorter than MIN_BLOCK, so a reminder or a five-minute call still has room for its name.
  const MIN_BLOCK = 28;
  function layoutDay(items) {
    const out = [];
    let cluster = [];
    let until = -1;
    const flush = () => {
      const ends = [];
      for (const b of cluster) {
        let col = ends.findIndex((end) => end <= b.top);
        if (col < 0) { col = ends.length; ends.push(0); }
        ends[col] = b.bottom;
        b.col = col;
      }
      for (const b of cluster) out.push({ ...b, cols: ends.length });
      cluster = [];
    };
    for (const o of items) {
      const top = Math.min(mins(o.start), DAY_MIN - MIN_BLOCK);   // 23:50 still has its whole name on the page
      const bottom = Math.max(o.end ? mins(o.end) : 0, top + MIN_BLOCK);
      if (cluster.length && top >= until) { flush(); until = -1; }
      cluster.push({ o, top, bottom });
      until = Math.max(until, bottom);
    }
    flush();
    return out;
  }
  function weekDays(occurrences, monday, today) {
    const m = byDate(occurrences);
    return Array.from({ length: 7 }, (_, i) => {
      const date = CC.addDays(monday, i);
      const items = m.get(date) || [];
      return { date, dow: CC.DAY_SHORT[i], day: parts(date)[2], today: date === today, past: date < today, items, allDay: items.filter((o) => o.allDay), blocks: layoutDay(items.filter((o) => !o.allDay)) };
    });
  }
  // Where Week opens: the working day, or earlier for an early start, and always with the time it is now in view.
  function weekScroll(days, at, viewMin) {
    const first = Math.min(...days.flatMap((d) => d.blocks.map((b) => b.top)), DAY_MIN);
    const top = Math.max(0, Math.min(450, first - 30));
    const here = days.some((d) => d.date === at.date);
    return here && (at.min < top || at.min > top + viewMin - 60) ? Math.max(0, at.min - viewMin * 0.4) : top;
  }
  // A click in a day's column → the half hour it landed in, for an hour (the day ends at 23:59).
  function slotAt(min) {
    const start = Math.max(0, Math.min(1410, Math.floor(min / 30) * 30));
    return { start: hhmm(start), end: hhmm(Math.min(start + 60, DAY_MIN - 1)) };
  }
  // Month: Monday-first, the whole weeks that touch the month. fit: how many lines a cell has room for; when there
  // are more, the last line says how many are left out.
  function monthCells(occurrences, year, month, today, fit = Infinity) {
    const first = `${year}-${pad(month)}-01`;
    const last = `${year}-${pad(month)}-${pad(CC.daysInMonth(year, month))}`;
    const start = CC.mondayOf(first);
    const end = CC.addDays(CC.mondayOf(last), 6);
    const m = byDate(occurrences);
    const cells = [];
    for (let d = start; d <= end; d = CC.addDays(d, 1)) {
      const all = m.get(d) || [];
      const items = all.length > fit ? all.slice(0, Math.max(0, fit - 1)) : all;
      cells.push({ date: d, day: parts(d)[2], inMonth: parts(d)[1] === month, today: d === today, count: all.length, items, more: all.length - items.length });
    }
    return cells;
  }
  // The top bar's title in full and, for a narrow window, short. The year only when it isn't this one.
  function rangeTitle(view, from, today) {
    const [y, m] = parts(from);
    if (view === 'month') return { long: `${MONTH_LONG[m - 1]} ${y}`, short: `${CC.MONTH_SHORT[m - 1]} ${y}` };
    const a = view === 'week' ? CC.mondayOf(from) : from;
    const b = CC.addDays(a, view === 'week' ? 6 : AGENDA_DAYS - 1);
    const [y1, m1, d1] = parts(a);
    const [y2, m2, d2] = parts(b);
    const now = parts(today)[0];
    const away = y1 !== now && y2 !== now;
    const say = (names) => (m1 === m2 ? `${d1} – ${d2} ${names[m2 - 1]}` : `${d1} ${names[m1 - 1]}${away && y1 !== y2 ? ` ${y1}` : ''} – ${d2} ${names[m2 - 1]}`) + (away ? ` ${y2}` : '');
    return { long: say(MONTH_LONG), short: say(CC.MONTH_SHORT) };
  }
  const dLong = (d) => `${CC.DAY_LONG[CC.weekday(d)]} ${parts(d)[2]} ${MONTH_LONG[parts(d)[1] - 1]}`;   // Tuesday 22 December
  const whenLong = (o) => `${dLong(o.date)}, ${o.allDay ? 'all day' : `${o.start}${o.end ? ` – ${o.end}` : ''}`}`;
  const PING_LONG = { start: 'at the start', '5m': '5 minutes before', '10m': '10 minutes before', '15m': '15 minutes before', '30m': '30 minutes before', '1h': '1 hour before', '1d': 'the day before' };
  function pingLong(o) {
    if (!o.ping) return '';
    if (o.allDay) return o.ping === '1d' ? 'at 08:00 the day before' : 'at 08:00 on the day';
    return PING_LONG[o.ping] || `${o.ping} before`;
  }

  // ---------- Due and toasts ----------
  function dueWhen(pingAt, tz, now) {
    const p = wall(toMs(pingAt), tz);
    const today = CC.todayIn(tz, now);
    const hm = `${pad(p.h)}:${pad(p.mi)}`;
    if (p.date === today) return `Due ${hm} today`;
    if (p.date === CC.addDays(today, -1)) return `Due yesterday ${hm}`;
    return `Due ${dMon(p.date)} ${hm}`;
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function toastWhen(item, tz, now) {
    const today = CC.todayIn(tz, now);
    const yesterday = CC.addDays(today, -1);
    const day = (d) => (d === yesterday ? 'Yesterday' : d === CC.addDays(today, 1) ? 'Tomorrow' : dMon(d));
    if (item.allDay) return item.date === today ? 'All day' : `${day(item.date)} · All day`;
    if (item.date !== today) return `${day(item.date)} ${item.start}`;
    const mins = Math.round((CC.wallMs(item.date, item.start, tz) - now) / 60000);
    if (mins <= 0) return `${item.start} · now`;
    if (mins < 60) return `${item.start} · in ${plural(mins, 'minute')}`;
    return `${item.start} · in ${plural(Math.round(mins / 60), 'hour')}`;
  }

  // ---------- What's new since the last poll ----------
  // A device remembers the due items it has toasted by key and the moment each became due, so one that comes
  // back when its snooze runs out (same key, later dueSince) counts as new again.
  const seenToken = (item) => `${item.key}|${item.dueSince || item.pingAt}`;
  function freshItems(items, seen) {
    const has = seen instanceof Set ? (t) => seen.has(t) : (t) => seen.includes(t);
    return items.filter((i) => !has(seenToken(i)));
  }
  // What the Due panel shows; the panel repaints only when this changes, so focus and an open menu survive a poll.
  const dueSignature = (items) => JSON.stringify(items.map((i) => [seenToken(i), i.missedEarlier, i.title, i.card ? [i.card.title, i.card.exists] : null, i.by]));

  // ---------- Markup ----------
  const BELL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
  const CLOSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const cardName = (c) => (c.exists === false ? `${c.title} (card not found)` : c.title);
  const icon = (d) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const BELL_I = icon('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>');
  const CLOCK_I = icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
  const REPEAT_I = icon('<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>');
  const CARD_I = icon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7M12 7v4M16 7v9"/>');
  const NOTE_I = icon('<path d="M4 6h16M4 12h16M4 18h10"/>');
  const BY_I = icon('<path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M9 13v2M15 13v2"/>');
  const PREV_I = icon('<path d="m15 18-6-6 6-6"/>');
  const NEXT_I = icon('<path d="m9 18 6-6-6-6"/>');

  // What every entry on the page carries: its kind, whether it is over, whether its details are open, and its id.
  const entryAttrs = (o, base, at, open) => `class="${base} ${kindOf(o)}${isPast(o, at) ? ' is-past' : ''}${open && open.entryId === o.entryId && open.date === o.date ? ' is-open' : ''}" data-entry="${esc(o.entryId)}" data-date="${esc(o.date)}"`;
  const timeSpaced = (o) => (o.allDay ? 'All day' : `${o.start}${o.end ? ` – ${o.end}` : ''}`);
  function entryRowHtml(o, at = { date: '', min: 0 }, open = null) {
    const meta = [o.card ? cardName(o.card) : '', o.repeatText, byText(o.created && o.created.by)].filter(Boolean).join(' · ');
    return `<button type="button" ${entryAttrs(o, 'cal-row', at, open)}><span class="cal-row-time">${esc(timeSpaced(o))}</span><i class="cal-mark" aria-hidden="true"></i>`
      + `<span class="cal-row-main"><span class="cal-row-title">${esc(o.title)}</span>${meta ? `<span class="cal-row-meta">${esc(meta)}</span>` : ''}</span></button>`;
  }
  const rowsHtml = (items, at, open) => `<div class="cal-rows">${items.map((o) => entryRowHtml(o, at, open)).join('')}</div>`;

  // Agenda: the dates down the side, each day's entries beside them.
  function agendaHtml(days, today, at, open) {
    const under = (d) => (d.date === today ? 'Today' : d.date === CC.addDays(today, 1) ? 'Tomorrow' : CC.DAY_SHORT[CC.weekday(d.date)]);
    // The month's name where the list crosses into one.
    let month = days.length ? parts(days[0].date)[1] : 0;
    return days.map((d) => {
      const m = parts(d.date)[1];
      const name = m !== month ? ` ${CC.MONTH_SHORT[m - 1]}` : '';
      month = m;
      return `<section class="cal-day${d.today ? ' is-today' : ''}"><h3 class="cal-day-h" aria-label="${esc(dLong(d.date))}"><b>${parts(d.date)[2]}</b><span>${under(d)}${name}</span></h3>`
        + `${d.items.length ? rowsHtml(d.items, at, open) : '<p class="cal-none">Nothing today.</p>'}</section>`;
    }).join('');
  }

  // Week: hours down the side, a column a day. Everything below a day's date can be clicked to add there.
  function blockHtml(b, at, open) {
    const tall = b.bottom - b.top;
    const px = Math.round((tall / 60) * HOUR_PX) - 3;
    const tight = b.cols > 1;
    const lines = Math.max(1, Math.floor((px - 8) / 17) - (tight ? 0 : 1));
    // Overlapping blocks lean over each other, so the first ones keep room for their names.
    const step = (tight ? 84 : 100) / b.cols;
    const left = step * b.col;
    const width = Math.min(100 - left, (100 / b.cols) * 1.7);
    const o = b.o;
    return `<button type="button" ${entryAttrs(o, `cal-block${tight ? ' is-tight' : ''}${tall < 45 ? ' is-short' : ''}`, at, open)} aria-label="${esc(`${o.title}, ${whenLong(o)}`)}"`
      + ` style="top:${Math.round((b.top / 60) * HOUR_PX) + 1}px;height:${px}px;left:calc(${left.toFixed(2)}% + 3px);width:calc(${width.toFixed(2)}% - 6px);--ln:${lines}">`
      + `${o.end ? '' : BELL_I}<b>${esc(o.title)}</b><span>${esc(tall < 45 ? o.start : timeSpaced(o))}</span></button>`;
  }
  const draftName = (d) => esc(d.title || 'New entry');
  function weekHtml(days, at, { open = null, draft = null } = {}) {
    const here = (d) => draft && draft.date === d.date;
    const draftBlock = (d) => {
      if (!here(d) || draft.allDay || !CC.isTime(draft.start)) return '';
      const top = mins(draft.start);
      const end = CC.isTime(draft.end) && draft.end > draft.start ? mins(draft.end) : top + MIN_BLOCK;
      const tall = Math.max(end - top, MIN_BLOCK);
      return `<div class="cal-block cal-draft${tall < 45 ? ' is-short' : ''}" style="top:${Math.round((top / 60) * HOUR_PX) + 1}px;height:${Math.round((tall / 60) * HOUR_PX) - 3}px"><b>${draftName(draft)}</b><span>${esc(tall < 45 ? draft.start : timeSpaced(draft))}</span></div>`;
    };
    return `<div class="cal-week"><div class="cal-week-h"><span></span>${days.map((d) => `<h3 class="cal-dow${d.today ? ' is-today' : ''}${d.past ? ' is-past' : ''}" aria-label="${esc(dLong(d.date))}"><span>${d.dow}</span><b>${d.day}</b></h3>`).join('')}</div>`
      + `<div class="cal-allday"><span class="cal-allday-l">All day</span>${days.map((d) => `<div data-allday="${d.date}">${d.allDay.map((o) => `<button type="button" ${entryAttrs(o, 'cal-bar-e', at, open)}>${esc(o.title)}</button>`).join('')}`
        + `${here(d) && draft.allDay ? `<div class="cal-bar-e cal-draft">${draftName(draft)}</div>` : ''}</div>`).join('')}</div>`
      + `<div class="cal-scroll" tabindex="-1"><div class="cal-hours" style="height:${24 * HOUR_PX}px"><div class="cal-times" aria-hidden="true">${Array.from({ length: 23 }, (_, i) => `<span style="top:${(i + 1) * HOUR_PX}px">${pad(i + 1)}:00</span>`).join('')}</div>`
      + days.map((d) => `<div class="cal-col" data-slot="${d.date}">${d.date === at.date ? `<i class="cal-now" style="top:${Math.round((at.min / 60) * HOUR_PX)}px"></i>` : ''}`   // under the blocks, so it never strikes a name through
        + `${d.blocks.map((b) => blockHtml(b, at, open)).join('')}${draftBlock(d)}</div>`).join('')
      + '</div></div></div>';
  }

  // Month: one sheet that fills the window. A day's number is the keyboard's way to add there.
  const entries = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
  function monthHtml(cells, at, { open = null, draft = null } = {}) {
    return `<div class="cal-month"><div class="cal-wds" aria-hidden="true">${CC.DAY_SHORT.map((d) => `<span>${d}</span>`).join('')}</div>`
      + `<div class="cal-grid" style="grid-template-rows:repeat(${cells.length / 7},minmax(0,1fr))">${cells.map((c) => `<div class="cal-cell${c.inMonth ? '' : ' is-out'}${c.today ? ' is-today' : ''}" data-day="${c.date}">`
        + `<button type="button" class="cal-cell-n" data-add="${c.date}" aria-label="${esc(`${dLong(c.date)}${c.count ? `, ${entries(c.count)}` : ''}. Add to this day`)}">${c.day}</button>`
        + c.items.map((o) => `<button type="button" ${entryAttrs(o, 'cal-line', at, open)}>${o.allDay ? '' : `<i class="cal-mark" aria-hidden="true"></i><span>${esc(o.start)}</span>`}<em>${esc(o.title)}</em></button>`).join('')
        + `${draft && draft.date === c.date ? `<div class="cal-line cal-draft">${draft.allDay || !draft.start ? '' : `<span>${esc(draft.start)}</span>`}<em>${draftName(draft)}</em></div>` : ''}`
        + `${c.more ? `<button type="button" class="cal-more" data-more="${c.date}">+${c.more} more</button>` : ''}</div>`).join('')}</div></div>`;
  }

  // The small month (Agenda's, and a phone's Month) or one week of it (a phone's Week): a dot where there is something.
  function miniHtml(cells, picked, label) {
    return `<div class="cal-mini" role="group" aria-label="${esc(label)}">${CC.DAY_SHORT.map((d) => `<span class="cal-mini-wd" aria-hidden="true">${d[0]}</span>`).join('')}`
      + cells.map((c) => `<button type="button" class="cal-mini-d${c.inMonth === false ? ' is-out' : ''}${c.today ? ' is-today' : ''}" data-pick="${c.date}" aria-pressed="${c.date === picked}"${c.today ? ' aria-current="date"' : ''}`
        + ` aria-label="${esc(`${dLong(c.date)}${c.count ? `, ${entries(c.count)}` : ''}`)}">${c.day}${c.count ? '<i aria-hidden="true"></i>' : ''}</button>`).join('') + '</div>';
  }
  function pickedHtml(date, items, today, at, open) {
    return `<h3 class="cal-picked-h">${esc(date === today ? `Today, ${dLong(date)}` : dLong(date))}</h3>${items.length ? rowsHtml(items, at, open) : '<p class="cal-none">Nothing on this day.</p>'}`;
  }

  // ---------- The box beside an entry, a time or a day (calendar-pop.js) ----------
  const popHead = (title) => `<div class="calp-head"><h3 id="calp-h">${esc(title)}</h3><button type="button" class="calp-x" data-act="close" aria-label="Close">${CLOSE}</button></div>`;
  const popLine = (ic, html, cls = '') => `<div class="calp-line${cls}">${ic}<div>${html}</div></div>`;
  function detailsHtml(o, agent = null) {
    const by = byText(o.created && o.created.by);
    const gone = o.card && o.card.exists === false;
    return popHead(o.title) + popLine(CLOCK_I, esc(whenLong(o)))
      + (o.repeatText ? popLine(REPEAT_I, esc(o.repeatText)) : '')
      + (o.ping ? popLine(BELL_I, esc(`Reminds you ${pingLong(o)}`)) : '')
      + (o.card ? popLine(CARD_I, gone ? esc(cardName(o.card)) : `<button type="button" class="cal-link" data-act="card">${esc(o.card.title)}</button>`) : '')
      + (o.note ? popLine(NOTE_I, esc(o.note), ' calp-note') : '')
      + (by ? popLine(BY_I, esc(by)) : '')
      + `<div class="calp-foot"><button type="button" class="su-btn" data-act="clear" data-tip="${o.repeatText ? 'Take this date off the calendar. The rest of the repeat stays.' : 'Take it off the calendar. It stays in Recently deleted for 30 days.'}">${o.repeatText ? 'Clear this date' : 'Clear'}</button>`
      + `<span class="su-gap"></span>${agent ? `<button type="button" class="su-btn cal-agent" data-act="agent" data-tip="${esc(`Open ${agent.label} on this reminder. It reads the note and the card, then asks you what to do.`)}">${agent.mark || ''}<span>Agent</span></button>` : ''}`
      + '<button type="button" class="su-btn" data-act="edit">Edit</button></div>';
  }
  const pingOptions = (allDay) => [['none', 'No reminder'], ...(allDay ? ['start', '1d'] : ['start', '5m', '10m', '15m', '30m', '1h', '1d']).map((p) => [p, `Remind me ${pingLong({ ping: p, allDay })}`])];
  const optionsHtml = (allDay, value) => pingOptions(allDay).map(([v, l]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('');
  function quickHtml(v) {
    return `<form class="calp-form" novalidate><div class="calp-head"><input class="calp-title" name="title" type="text" maxlength="120" autocomplete="off" placeholder="What is it?" aria-label="Title" value="${esc(v.title || '')}">`
      + `<button type="button" class="calp-x" data-act="close" aria-label="Close without adding">${CLOSE}</button></div>`
      + `<div class="calp-line">${CLOCK_I}<div><input class="su-input" name="date" type="date" aria-label="Date" value="${esc(v.date)}">`
      + `<span class="calp-times${v.allDay ? ' hidden' : ''}"><input class="su-input" name="start" type="time" aria-label="Start" value="${esc(v.start || '')}"> to <input class="su-input" name="end" type="time" aria-label="End (optional)" value="${esc(v.end || '')}"></span>`
      + `<button type="button" class="cal-link calp-timed${v.allDay ? '' : ' hidden'}" data-act="timed">Add a time</button></div></div>`
      + `<div class="calp-line">${BELL_I}<div><select class="su-input" name="ping" aria-label="Reminder">${optionsHtml(v.allDay, v.ping)}</select></div></div>`
      + '<p class="su-err calp-err" role="alert"></p>'
      + '<div class="calp-foot"><button type="button" class="cal-link" data-act="more">More options</button><span class="su-gap"></span><button type="submit" class="su-btn primary">Add</button></div></form>';
  }
  const dayListHtml = (date, items, at) => popHead(dLong(date)) + rowsHtml(items, at, null);
  // The Agent button (spec 2026-11-19 §5.1): agent = { label, mark } (mark: the agent's own SVG, from AgentMarks,
  // trusted) or null for no button. entryId/date say what to brief; compact (Today's Coming up) drops the word.
  function agentButtonHtml(agent, { entryId = '', date = '', compact = false } = {}) {
    if (!agent) return '';
    const label = String(agent.label || 'the agent');
    return `<button type="button" class="${compact ? 'cal-agent cal-agent-c' : 'su-btn su-sm cal-agent'}" data-act="agent"`
      + ` data-entry="${esc(entryId)}" data-date="${esc(date || '')}"`
      + ` data-tip="${esc(`Open ${label} on this reminder. It reads the note and the card, then asks you what to do.`)}"`
      + ` aria-label="${esc(`Open ${label} on this reminder`)}">${agent.mark || ''}${compact ? '' : '<span>Agent</span>'}</button>`;
  }
  // Clear (card 84): takes this date off the calendar (a one-off to Recently deleted), with an Undo toast.
  const CLEAR_BTN = '<button type="button" class="su-btn su-sm" data-act="clear" data-tip="Take it off the calendar. A one-off goes to Recently deleted; a repeat loses just this date.">Clear</button>';
  function dueItemHtml(item, tz = 'UTC', now = Date.now(), agent = null) {
    const meta = [`<span class="cal-due-when">${esc(dueWhen(item.pingAt, tz, now))}</span>`];
    if (item.missedEarlier) meta.push(`<span class="cal-due-missed">+${esc(item.missedEarlier)} missed earlier</span>`);
    if (item.by) meta.push(`<span>${esc(`Added by ${item.by}`)}</span>`);
    const card = item.card
      ? `<button type="button" class="cal-chip cal-card" data-card="${esc(item.card.path)}" data-board="${esc(item.card.board || '')}"${item.card.exists === false ? ' disabled' : ''}>${esc(cardName(item.card))}</button>`
      : '';
    return `<li class="cal-due-item" data-key="${esc(item.key)}" data-entry="${esc(item.entryId)}">`
      + `<div class="cal-due-main"><span class="cal-due-title">${esc(item.title)}</span>`
      + `<span class="cal-due-meta">${meta.join('<span class="cal-dot" aria-hidden="true">·</span>')}</span>${card}</div>`
      + '<div class="cal-due-acts">'
      + '<button type="button" class="su-btn su-sm primary" data-act="done">Done</button>'
      + '<button type="button" class="su-btn su-sm" data-act="snooze" aria-haspopup="menu" aria-expanded="false">Snooze ▾</button>'
      + '<button type="button" class="su-btn su-sm" data-act="dismiss">Dismiss</button>'
      + CLEAR_BTN
      + agentButtonHtml(agent, { entryId: item.entryId, date: item.date })
      + '</div></li>';
  }
  function toastHtml(item, tz, now, agent = null) {
    const sub = [toastWhen(item, tz, now), item.card ? item.card.title : ''].filter(Boolean).join(' · ');
    return `<div class="cal-toast" role="status" data-key="${esc(item.key || '')}" data-entry="${esc(item.entryId || '')}">`
      + `<span class="cal-toast-bell">${BELL}</span>`
      + `<div class="cal-toast-text"><strong>${esc(item.title)}</strong><span>${esc(sub)}</span></div>`
      + '<div class="cal-toast-acts"><button type="button" class="su-btn su-sm primary" data-act="done">Done</button>'
      + '<button type="button" class="su-btn su-sm" data-act="snooze10">Snooze 10m</button>'
      + CLEAR_BTN
      + agentButtonHtml(agent, { entryId: item.entryId, date: item.date })
      + `</div><button type="button" class="cal-toast-x" data-act="close" aria-label="Close (it stays in the Due list)">${CLOSE}</button></div>`;
  }

  return {
    esc, clock, kindOf, isPast, agendaDays, layoutDay, weekDays, weekScroll, slotAt, monthCells, rangeTitle, dueWhen, toastWhen, byText, timeText, whenLong, pingLong,
    seenToken, freshItems, dueSignature,
    entryRowHtml, agendaHtml, weekHtml, monthHtml, miniHtml, pickedHtml, detailsHtml, quickHtml, optionsHtml, dayListHtml,
    dueItemHtml, toastHtml, agentButtonHtml, BELL, PREV_I, NEXT_I, MONTH_LONG, AGENDA_DAYS, HOUR_PX, wallHm, dMon, dLong,
  };
});
