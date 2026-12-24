'use strict';
// What a Board card says at its foot, as plain data (app.js draws it). No DOM here, so it is tested in Node.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BoardCore = api;
}(typeof self !== 'undefined' ? self : this, () => {
  const DAY = 86400000;
  // A calendar day as a day number. Worked out in UTC, so a clock change never makes a day 23 hours long.
  function dayNumber(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return NaN;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d.getTime() / DAY : NaN;
  }
  const localToday = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // '2026-12-08' -> '2w ago'. A date still to come reads as today; anything that isn't a date reads as nothing.
  function relDate(day, today = localToday()) {
    const days = dayNumber(today) - dayNumber(day);
    if (Number.isNaN(days)) return '';
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days}d ago`;
    if (days < 60) return `${Math.floor(days / 7)}w ago`;
    if (days < 365) return `${Math.max(2, Math.floor(days / 30.4375))}mo ago`;
    return `${Math.floor(days / 365)}y ago`;
  }

  // Area, steps, when it last changed: each { text, title? }, leaving out what the card doesn't have.
  function cardLine(t, today) {
    const { done = 0, total = 0 } = t.checklist || {};
    const when = relDate(t.updated, today);
    return [
      t.area && { text: t.area },
      total && { text: `${done}/${total}`, title: `${done} of ${total} steps done` },
      when && { text: when, title: `Updated ${String(t.updated).slice(0, 10)}` },
    ].filter(Boolean);
  }

  return { relDate, cardLine, localToday };
}));
