'use strict';
// CalendarView: the strings and markup the Calendar mode, the Due panel, the toasts and Today's card show.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const CV = require('../public/calendar-view');

const LON = 'Europe/London';
const occ = (date, more = {}) => ({ entryId: 'c_aaaaaaaaaa', date, title: 'T', allDay: false, start: '09:00', end: null, repeatText: '', ping: 'start', card: null, note: '', created: { by: { kind: 'person' } }, ...more });

const AT = { date: '2026-11-18', min: 12 * 60 };

test('agendaDays: days with entries, and today always', () => {
  const g = CV.agendaDays([occ('2026-11-20'), occ('2026-11-20', { start: '08:00' }), occ('2026-11-23')], '2026-11-17', 28, '2026-11-18');
  assert.deepEqual(g.map((x) => `${x.date}:${x.items.length}`), ['2026-11-18:0', '2026-11-20:2', '2026-11-23:1']);
  assert.equal(g[0].today, true);
  assert.equal(g[1].items[0].start, '08:00');   // in time order
  assert.deepEqual(CV.agendaDays([], '2026-12-01', 28, '2026-11-18'), []);
  assert.equal(CV.agendaDays([occ('2026-11-16')], '2026-11-16', 1, '2026-11-18')[0].past, true);
});

test('agendaHtml names the month where the list crosses into one', () => {
  const html = CV.agendaHtml(CV.agendaDays([occ('2026-11-19'), occ('2026-11-30'), occ('2026-12-01'), occ('2026-12-02')], '2026-11-18', 28, '2026-11-18'), '2026-11-18', AT, null);
  assert.deepEqual([...html.matchAll(/<b>(\d+)<\/b><span>([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`), ['18 Today', '19 Tomorrow', '30 Mon', '1 Tue Dec', '2 Wed']);
  assert.ok(html.includes('Nothing today.'));
});

test('layoutDay: entries that overlap stand side by side, the rest take the whole day', () => {
  const e = (start, end) => occ('2026-11-18', { start, end });
  const say = (list) => CV.layoutDay(list).map((b) => `${b.o.start} ${b.col}/${b.cols}`);
  assert.deepEqual(say([e('09:00', '10:00'), e('10:00', '11:00')]), ['09:00 0/1', '10:00 0/1'], 'end to end is not an overlap');
  assert.deepEqual(say([e('14:00', '15:00'), e('14:30', '15:30'), e('16:00', '17:00')]), ['14:00 0/2', '14:30 1/2', '16:00 0/1']);
  assert.deepEqual(say([e('09:00', '12:00'), e('09:30', '10:00'), e('10:00', '11:00')]), ['09:00 0/2', '09:30 1/2', '10:00 1/2'], 'a freed column is used again');
  assert.deepEqual(say([e('09:00', null), e('09:10', null)]), ['09:00 0/2', '09:10 1/2'], 'two reminders ten minutes apart both keep their names');
  const late = CV.layoutDay([e('23:50', null)])[0];
  assert.deepEqual([late.top, late.bottom], [1412, 1440], 'never off the bottom of the day');
  assert.deepEqual(CV.layoutDay([]), []);
});

test('weekDays', () => {
  const w = CV.weekDays([occ('2026-11-18', { start: '10:00' }), occ('2026-11-18', { allDay: true, start: null }), occ('2026-11-22')], '2026-11-16', '2026-11-18');
  assert.deepEqual(w.map((d) => `${d.dow} ${d.day}`), ['Mon 16', 'Tue 17', 'Wed 18', 'Thu 19', 'Fri 20', 'Sat 21', 'Sun 22']);
  assert.deepEqual([w[0].past, w[2].today, w[3].past], [true, true, false]);
  assert.deepEqual([w[2].allDay.length, w[2].blocks.length, w[6].blocks.length], [1, 1, 1]);
});

test('weekScroll opens on the working day, an early start, or now', () => {
  const week = (...starts) => CV.weekDays(starts.map((start) => occ('2026-11-18', { start })), '2026-11-16', '2026-11-18');
  assert.equal(CV.weekScroll(week('10:00'), AT, 840), 450);
  assert.equal(CV.weekScroll(week('06:00'), AT, 840), 330, 'half an hour above the first entry');
  assert.equal(CV.weekScroll(week('10:00'), { date: '2026-11-18', min: 1380 }, 600), 1140, 'late at night, now is in view');
  assert.equal(CV.weekScroll(week('10:00'), { date: '2026-12-01', min: 1380 }, 600), 450, 'another week ignores the clock');
  assert.equal(CV.weekScroll(week('00:10'), { date: '2026-12-01', min: 0 }, 600), 0);
});

test('slotAt: the half hour you clicked, for an hour, inside the day', () => {
  assert.deepEqual(CV.slotAt(15 * 60 + 12), { start: '15:00', end: '16:00' });
  assert.deepEqual(CV.slotAt(15 * 60 + 44), { start: '15:30', end: '16:30' });
  assert.deepEqual(CV.slotAt(1439), { start: '23:30', end: '23:59' });
  assert.deepEqual(CV.slotAt(-5), { start: '00:00', end: '01:00' });
});

test('monthCells: as many lines as fit, the last one saying what is left out', () => {
  const many = ['08:00', '09:00', '10:00', '11:00', '12:00'].map((start) => occ('2026-11-18', { start }));
  const at = (fit) => CV.monthCells([...many, occ('2026-12-01')], 2026, 11, '2026-11-18', fit);
  const cells = at(4);
  assert.equal(cells.length, 42);   // Mon 26 Oct … Sun 6 Dec
  assert.deepEqual([cells[0].date, cells[0].inMonth, cells[41].date], ['2026-10-26', false, '2026-12-06']);
  const c18 = (fit) => { const c = at(fit).find((x) => x.date === '2026-11-18'); return [c.day, c.today, c.count, c.items.length, c.more]; };
  assert.deepEqual(c18(4), [18, true, 5, 3, 2]);
  assert.deepEqual(c18(5), [18, true, 5, 5, 0], 'exactly full: no "more" line');
  assert.deepEqual(c18(1), [18, true, 5, 0, 5]);
  assert.equal(cells.find((c) => c.date === '2026-12-01').items.length, 1);
  assert.equal(CV.monthCells([], 2026, 2, '2026-01-01').length, 35);   // Mon 26 Jan … Sun 1 Mar
});

test('rangeTitle: long and short, with the year only when it is not this one', () => {
  const t = (view, from, today = '2026-11-18') => { const r = CV.rangeTitle(view, from, today); return `${r.long} | ${r.short}`; };
  assert.equal(t('agenda', '2026-11-18'), '18 November – 15 December | 18 Nov – 15 Dec');
  assert.equal(t('week', '2026-11-18'), '16 – 22 November | 16 – 22 Nov');
  assert.equal(t('week', '2026-12-28'), '28 December – 3 January | 28 Dec – 3 Jan');
  assert.equal(t('week', '2026-12-28', '2027-01-02'), '28 December – 3 January | 28 Dec – 3 Jan');
  assert.equal(t('week', '2027-03-01'), '1 – 7 March 2027 | 1 – 7 Mar 2027');
  assert.equal(t('week', '2024-12-30'), '30 December 2024 – 5 January 2025 | 30 Dec 2024 – 5 Jan 2025');
  assert.equal(t('month', '2026-11-18'), 'November 2026 | Nov 2026');
});

test('what is over, and how each kind is drawn', () => {
  const past = (date, o) => CV.isPast(occ(date, o), AT);
  assert.deepEqual([past('2026-11-17'), past('2026-11-18', { start: '11:00', end: '12:00' }), past('2026-11-18', { start: '11:00', end: '12:30' }), past('2026-11-18', { allDay: true, start: null }), past('2026-11-19')], [true, true, false, false, false]);
  assert.deepEqual([occ('2026-11-18', { allDay: true }), occ('2026-11-18', { start: '09:00', end: '10:00' }), occ('2026-11-18', { start: '09:00', end: null })].map(CV.kindOf), ['is-all', 'is-ev', 'is-rem']);
});

test('weekHtml: a block as long as its event, the open one and the draft marked', () => {
  const days = CV.weekDays([occ('2026-11-19', { start: '09:00', end: '11:00', title: 'Long one' })], '2026-11-16', '2026-11-18');
  const html = CV.weekHtml(days, AT, { open: { entryId: 'c_aaaaaaaaaa', date: '2026-11-19' }, draft: { title: '', date: '2026-11-20', allDay: false, start: '15:00', end: '16:00' } });
  assert.match(html, /class="cal-block is-ev is-open"[^>]*style="top:433px;height:93px;/);
  assert.match(html, /cal-draft" style="top:721px;height:45px"><b>New entry<\/b><span>15:00 – 16:00</);
  assert.equal(html.match(/class="cal-now"/g).length, 1);
  assert.equal(html.match(/data-slot=/g).length, 7);
  for (const draft of [{ title: 'x', date: '', allDay: false, start: '15:00' }, { title: 'x', date: '2026-11-20', allDay: false, start: null }]) assert.ok(!CV.weekHtml(days, AT, { draft }).includes('cal-draft'), 'half-typed fields draw nothing');
});

test('detailsHtml says when, how it repeats, the reminder, the card and who added it', () => {
  const o = occ('2026-11-18', { start: '14:00', end: '15:00', repeatText: 'Every Wednesday', ping: '10m', note: 'Bring it', card: { path: 'W/a/task.md', title: 'Card A', exists: true }, created: { by: { kind: 'agent', agent: 'Claude Code' } } });
  const html = CV.detailsHtml(o, { label: 'Claude Code', mark: '' });
  for (const t of ['Wednesday 18 November, 14:00 – 15:00', 'Every Wednesday', 'Reminds you 10 minutes before', 'data-act="card">Card A<', 'Bring it', 'Added by Claude Code', 'Clear this date', 'data-act="agent"', 'data-act="edit"']) assert.ok(html.includes(t), t);
  const bare = CV.detailsHtml(occ('2026-11-18', { allDay: true, start: null, end: null, ping: null, card: { path: 'x', title: 'Gone', exists: false } }));
  assert.ok(bare.includes('Wednesday 18 November, all day') && bare.includes('Gone (card not found)') && bare.includes('>Clear<'));
  for (const t of ['Reminds', 'data-act="card"', 'data-act="agent"', 'Added by']) assert.ok(!bare.includes(t), t);
});

test('quickHtml: times or a whole day, with the reminders that go with each', () => {
  const timed = CV.quickHtml({ title: 'a"b', date: '2026-11-18', allDay: false, start: '09:00', end: '10:00', ping: '10m' });
  assert.ok(timed.includes('value="a&quot;b"') && timed.includes('value="10m" selected>Remind me 10 minutes before'));
  assert.match(timed, /class="calp-times"/);
  const whole = CV.quickHtml({ title: '', date: '2026-11-18', allDay: true, ping: 'start' });
  assert.match(whole, /class="calp-times hidden"/);
  assert.ok(whole.includes('Remind me at 08:00 on the day') && !whole.includes('10 minutes'));
});

test('dueWhen', () => {
  const now = Date.parse('2026-11-18T10:00:00Z');
  assert.equal(CV.dueWhen(Date.parse('2026-11-18T09:00:00Z'), LON, now), 'Due 09:00 today');
  assert.equal(CV.dueWhen('2026-11-17T18:00:00.000Z', LON, now), 'Due yesterday 18:00');
  assert.equal(CV.dueWhen(Date.parse('2026-11-16T18:00:00Z'), LON, now), 'Due Mon 16 Nov 18:00');
});

test('toastWhen', () => {
  const now = Date.parse('2026-11-18T10:20:00Z');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: '10:30', allDay: false }, LON, now), '10:30 · in 10 minutes');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: '10:21', allDay: false }, LON, now), '10:21 · in 1 minute');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: '10:20', allDay: false }, LON, now), '10:20 · now');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: '09:00', allDay: false }, LON, now), '09:00 · now');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: '11:20', allDay: false }, LON, now), '11:20 · in 1 hour');
  assert.equal(CV.toastWhen({ date: '2026-11-19', start: '10:20', allDay: false }, LON, now), 'Tomorrow 10:20');
  assert.equal(CV.toastWhen({ date: '2026-11-18', start: null, allDay: true }, LON, now), 'All day');
  assert.equal(CV.toastWhen({ date: '2026-11-19', start: null, allDay: true }, LON, now), 'Tomorrow · All day');
});

test('byText', () => {
  assert.equal(CV.byText({ kind: 'agent', agent: 'Claude Code' }), 'Added by Claude Code');
  assert.equal(CV.byText({ kind: 'person' }), '');
  assert.equal(CV.byText(undefined), '');
});

test('rows carry the time, title, card, repeat and who added it', () => {
  const html = CV.entryRowHtml(occ('2026-11-18', { start: '09:00', end: '09:30', repeatText: 'Weekdays', ping: '10m', card: { path: 'W/a/task.md', title: 'Card A', exists: true }, created: { by: { kind: 'agent', agent: 'Cursor CLI' } } }), AT);
  for (const s of ['09:00 – 09:30', 'Card A · Weekdays · Added by Cursor CLI', 'is-ev is-past', 'data-entry="c_aaaaaaaaaa"', 'data-date="2026-11-18"']) assert.ok(html.includes(s), s);
  assert.ok(CV.entryRowHtml(occ('2026-11-18', { allDay: true, start: null })).includes('All day'));
  assert.ok(CV.entryRowHtml(occ('2026-11-18', { card: { path: 'x/task.md', title: 'Gone', exists: false } })).includes('card not found'));
});

test('row, due and toast html escape markup', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const o = { entryId: 'c_a', date: '2026-11-18', title: evil, note: evil, allDay: false, start: '09:00', end: null, repeatText: '', ping: 'start', card: { path: 'a/task.md', title: evil, exists: true }, created: { by: { kind: 'agent', agent: evil } } };
  const agent = { label: evil, mark: '<svg class="icon"></svg>' };
  const week = CV.weekDays([{ ...o, allDay: false, start: '09:00', end: '10:00' }, { ...o, allDay: true }], '2026-11-16', '2026-11-18');
  const draft = { title: evil, date: '2026-11-18', allDay: false, start: '09:00', end: '10:00' };
  for (const html of [CV.weekHtml(week, AT, { draft }), CV.monthHtml(CV.monthCells([o], 2026, 11, '2026-11-18'), AT, { draft }), CV.detailsHtml(o, { label: evil, mark: '' }), CV.quickHtml({ ...draft, ping: 'start' }), CV.dayListHtml('2026-11-18', [o], AT), CV.entryRowHtml(o), CV.dueItemHtml({ ...o, key: 'c_a@2026-11-18', pingAt: '2026-11-18T09:00:00Z', by: evil, missedEarlier: 1 }), CV.toastHtml({ ...o, pingAt: '2026-11-18T09:00:00Z' }, 'Europe/London', Date.parse('2026-11-18T08:55:00Z')),
    CV.dueItemHtml({ ...o, key: 'c_a@2026-11-18', pingAt: '2026-11-18T09:00:00Z', by: evil }, LON, Date.now(), agent), CV.toastHtml({ ...o, key: 'c_a@2026-11-18', pingAt: '2026-11-18T09:00:00Z' }, LON, Date.now(), agent),
    CV.agentButtonHtml(agent, { entryId: evil, date: evil })]) {
    assert.ok(!html.includes('<img'), html);
    assert.ok(html.includes('&lt;img'), html);
  }
});

test('due items show when, missed count, card and actions', () => {
  const html = CV.dueItemHtml({ key: 'c_a@2026-11-18', entryId: 'c_a', date: '2026-11-18', title: 'Chase', pingAt: '2026-11-18T09:00:00Z', start: '09:00', allDay: false,
    card: { path: 'Work/a/task.md', title: 'Card A', exists: true, board: 'work' }, by: 'Claude Code', missedEarlier: 3 }, LON, Date.parse('2026-11-18T10:00:00Z'));
  for (const s of ['Due 09:00 today', '+3 missed earlier', 'Added by Claude Code', 'Card A', 'data-card="Work/a/task.md"', 'data-board="work"', 'data-act="done"', 'data-act="snooze"', 'data-act="dismiss"', 'data-key="c_a@2026-11-18"']) assert.ok(html.includes(s), s);
});

test('seenToken and freshItems: a snooze that ran out is new again', () => {
  const a = { key: 'c_a@2026-11-18', dueSince: '2026-11-18T09:00:00.000Z', pingAt: '2026-11-18T09:00:00.000Z' };
  const seen = new Set([CV.seenToken(a)]);
  assert.equal(CV.seenToken(a), 'c_a@2026-11-18|2026-11-18T09:00:00.000Z');
  assert.deepEqual(CV.freshItems([a], seen), []);
  const again = { ...a, dueSince: '2026-11-18T09:10:00.000Z' };   // snoozed 10 minutes, now due again
  assert.deepEqual(CV.freshItems([again], seen), [again]);
  assert.deepEqual(CV.freshItems([again], [CV.seenToken(again)]), []);   // an array works too (localStorage)
});

test('dueSignature changes only when what the panel shows changes', () => {
  const it = { key: 'c_a@2026-11-18', dueSince: '2026-11-18T09:00:00.000Z', missedEarlier: 0, title: 'T', card: null, by: '' };
  assert.equal(CV.dueSignature([it]), CV.dueSignature([{ ...it }]));
  assert.notEqual(CV.dueSignature([it]), CV.dueSignature([{ ...it, missedEarlier: 1 }]));
  assert.notEqual(CV.dueSignature([it]), CV.dueSignature([{ ...it, title: 'U' }]));
  assert.notEqual(CV.dueSignature([it]), CV.dueSignature([]));
});

test('toastWhen words a date before today', () => {
  const now = Date.parse('2026-11-18T10:20:00Z');
  assert.equal(CV.toastWhen({ date: '2026-11-17', start: '18:00', allDay: false }, LON, now), 'Yesterday 18:00');
  assert.equal(CV.toastWhen({ date: '2026-11-16', start: '18:00', allDay: false }, LON, now), 'Mon 16 Nov 18:00');
  assert.equal(CV.toastWhen({ date: '2026-11-17', start: null, allDay: true }, LON, now), 'Yesterday · All day');
});

// ---------- The Agent button (spec 2026-11-19 §5.1) ----------
test('agentButtonHtml: escaped label, data for the launch, compact drops the word', () => {
  const a = { label: 'Claude <Code>', mark: '<svg class="icon"></svg>' };
  const h = CV.agentButtonHtml(a, { entryId: 'c_abcdefgh23', date: '2026-11-19' });
  assert.match(h, /data-act="agent"/);
  assert.match(h, /data-entry="c_abcdefgh23"/);
  assert.match(h, /data-date="2026-11-19"/);
  assert.match(h, /data-tip="Open Claude &lt;Code&gt; on this reminder\. It reads the note and the card, then asks you what to do\."/);
  assert.match(h, /aria-label="Open Claude &lt;Code&gt; on this reminder"/);
  assert.match(h, /<svg class="icon"><\/svg><span>Agent<\/span><\/button>$/);
  const c = CV.agentButtonHtml(a, { entryId: 'c_abcdefgh23', compact: true });
  assert.doesNotMatch(c, /<span>Agent<\/span>/);
  assert.match(c, /data-date=""/);
  assert.equal(CV.agentButtonHtml(null, { entryId: 'c_abcdefgh23' }), '');
});
test('Due item and toast carry the button only when given an agent', () => {
  const a = { label: 'Claude Code', mark: '<svg></svg>' };
  const item = { key: 'c_a@2026-11-18', entryId: 'c_a', date: '2026-11-18', title: 'Chase', pingAt: '2026-11-18T09:00:00Z', start: '09:00', allDay: false, card: null, by: '', missedEarlier: 0 };
  const now = Date.parse('2026-11-18T10:00:00Z');
  assert.match(CV.dueItemHtml(item, LON, now, a), /data-act="dismiss">Dismiss<\/button>.*<button[^>]+data-act="agent"[^>]+data-entry="c_a" data-date="2026-11-18"/);
  assert.doesNotMatch(CV.dueItemHtml(item, LON, now), /data-act="agent"/);
  assert.match(CV.toastHtml(item, LON, now, a), /data-act="snooze10">Snooze 10m<\/button>.*<button[^>]+data-act="agent"/);
  assert.doesNotMatch(CV.toastHtml(item, LON, now), /data-act="agent"/);
});

// ---------- Clear (card 84) ----------
test('Due item and toast carry Clear, before the Agent button', () => {
  const a = { label: 'Claude Code', mark: '<svg></svg>' };
  const item = { key: 'c_a@2026-11-18', entryId: 'c_a', date: '2026-11-18', title: 'Chase', pingAt: '2026-11-18T09:00:00Z', start: '09:00', allDay: false, card: null, by: '', missedEarlier: 0 };
  const now = Date.parse('2026-11-18T10:00:00Z');
  assert.match(CV.dueItemHtml(item, LON, now, a), /data-act="dismiss">Dismiss<\/button><button type="button" class="su-btn su-sm" data-act="clear" data-tip="[^"]+">Clear<\/button><button[^>]+data-act="agent"/);
  assert.match(CV.dueItemHtml(item, LON, now), /data-act="clear"/);
  assert.match(CV.toastHtml(item, LON, now, a), /data-act="snooze10">Snooze 10m<\/button><button type="button" class="su-btn su-sm" data-act="clear"[^>]*>Clear<\/button><button[^>]+data-act="agent"/);
});
