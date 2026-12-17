'use strict';

// ========================================================================
// The terminal workspace's sidebar: spaces and agents (blocked first), or,
// collapsed, a narrow rail of "number mark" rows. A space with a pane here has
// its Alt+N number; one without (detached, or held by another page) has none,
// is dimmed, and its tooltip says where it is. Pure
// rendering: createTermSide(el, ctx) draws a model and calls ctx back; the
// workspace (termui.js) owns every action.
//
//   model = { mode: 'side'|'rail', brand, spaces: Space[], agents: Row[], activeKey, focusedId, agentReady, now }
//   (now: the server's clock, for each agent's age; the workspace redraws once a minute so ages move on)
//   ctx   = { onSpace(key), onAgent(id), onNewSpace(), onNewAgent(), onMenu(anchorEl), onToggle(),
//             onAgentMenu(id, {x, y}), onSpaceMenu(key, {x, y}) }   (right-click, or the context-menu key, on a row)
//
// Two +s: beside "spaces" a new space; beside "agents" the default agent in the active space. The rail lists
// spaces only, so its one + is a new space. The first class names the button (put() refocuses by it).
//
// Every piece of text (a task title can be anything) goes through twEsc,
// from termui.js, which loads after this file and is only called at render
// time. Rows are buttons; their text truncates with an ellipsis.
// ========================================================================
const createTermSide = (() => {
  // A space's mark: its most urgent agent (TermMark, full motion), or a plain dot when it has none.
  const spaceMark = (sp) => (sp.rollup ? TermMark.html({ kind: sp.rollupKind, state: sp.rollup, motion: 'full', id: `sp:${sp.key}` }) : '·');

  // Where a row that isn't held by this page is: the tooltip says so.
  function whereNote(where) {
    if (where === 'detached') return 'detached: running in the background';
    if (where === 'window' || where === 'dock') return `elsewhere: open in the ${where === 'window' ? 'Terminals window' : 'dock'}`;
    if (where === 'learn') return 'elsewhere: open in Learn';
    return 'elsewhere: open in another window';
  }

  const create = function createTermSide(el, ctx) {
    let mode = 'rail';
    let last = null;
    const cache = { head: null, list: null, agents: null, foot: null };
    el.innerHTML = '<div class="tw-side-head"></div><div class="tw-side-scroll"></div><div class="tw-side-foot"></div>';
    const headEl = el.querySelector('.tw-side-head');
    const scrollEl = el.querySelector('.tw-side-scroll');
    const footEl = el.querySelector('.tw-side-foot');

    function spaceRow(sp, activeKey, rail) {
      const cls = ['tw-sp-row', sp.key === activeKey ? 'active' : '', sp.dim ? 'dim' : ''].filter(Boolean).join(' ');
      const tip = [sp.name, sp.detail].filter(Boolean).join(' · ') + (sp.dim && sp.goWhere ? ` (${whereNote(sp.goWhere)})` : '');
      // No number without a pane here: the rail shows the mark alone; the sidebar keeps the column, so marks line up.
      const num = sp.num ? `<span class="tw-sp-num">${sp.num}</span> ` : rail ? '' : '<span class="tw-sp-num"></span> ';
      return `<button type="button" class="${cls}" data-key="${twEsc(sp.key)}" title="${twEsc(tip)}"${sp.key === activeKey ? ' aria-current="true"' : ''}>`
        + `${num}<span class="tw-sp-mark" data-agent="${twEsc(sp.rollup || '')}">${spaceMark(sp)}</span>`
        + (rail ? '' : ` <span class="tw-sp-name">${twEsc(sp.name)}</span>`)
        + '</button>';
    }

    // Two lines: mark, the agent's short name (Claude, Cursor…), its state and how long it has been in it; then
    // the space it is in.
    function agentRow(r, names, focusedId, now) {
      const state = r.agent.state;
      const who = r.agent.label || r.cmd || 'agent';
      const word = TermMark.word(state) || state;
      const age = TermTree.agentAge(now - (r.agent.since || now));
      const away = r.where !== 'here';
      const cls = ['tw-ag-row', away ? 'dim' : '', r.id === focusedId ? 'active' : ''].filter(Boolean).join(' ');
      const space = names.get(r.key) || '';
      const tip = [who, word, age, space].filter(Boolean).join(' · ') + (away ? ` (${whereNote(r.where)})` : '');
      return `<button type="button" class="${cls}" data-id="${twEsc(r.id)}" title="${twEsc(tip)}">`
        + `<span class="tw-ag-top">${TermMark.html({ kind: r.agent.kind, state, motion: 'full', id: r.id })} <span class="tw-ag-name">${twEsc(who)}</span> `
        + `<span class="tw-ag-meta"><span class="tw-ag-state" data-agent="${twEsc(state)}">${twEsc(word)}</span> · ${twEsc(age)}</span></span>`
        + `<span class="tw-ag-space">${twEsc(space)}</span></button>`;
    }

    // Replace a section's HTML only when it changed, so a 3s poll never
    // drops the keyboard focus from a row.
    function put(node, slot, html) {
      if (cache[slot] === html) return;
      cache[slot] = html;
      const had = node.contains(document.activeElement) ? document.activeElement : null;
      const key = had && (had.dataset.key ? `[data-key="${CSS.escape(had.dataset.key)}"]` : had.dataset.id ? `[data-id="${CSS.escape(had.dataset.id)}"]` : had.className ? '.' + had.className.split(' ')[0] : null);
      node.innerHTML = html;
      if (key) { const again = node.querySelector(key); if (again) again.focus({ preventScroll: true }); }
    }

    function render(model) {
      last = model || last;
      if (!last) return;
      if (last.mode === 'side' || last.mode === 'rail') mode = last.mode;
      const rail = mode === 'rail';
      el.dataset.mode = mode;
      const spaces = last.spaces || [];
      const agents = last.agents || [];
      const names = new Map(spaces.map((s) => [s.key, s.name]));
      put(headEl, 'head', !rail && last.brand ? 'Vault<span class="brand-os">OS</span>' : '');
      headEl.classList.toggle('brand', !rail && !!last.brand);
      let body = '';
      const spaceTip = last.agentReady ? 'New space with the default agent' : 'New space (no default agent set)';
      const newSpace = `<button type="button" class="tw-new-space tw-side-new" title="${spaceTip}" aria-label="${spaceTip}">+</button>`;
      const agentTip = last.agentReady ? 'New agent in this space' : 'New terminal in this space (no default agent set)';
      const newAgent = `<button type="button" class="tw-new-agent tw-side-new" title="${agentTip}" aria-label="${agentTip}">+</button>`;
      if (rail) {
        body = spaces.map((s) => spaceRow(s, last.activeKey, true)).join('') + newSpace;
      } else {
        body = `<div class="tw-side-h"><span>spaces</span>${newSpace}</div>`
          + (spaces.length ? spaces.map((s) => spaceRow(s, last.activeKey, false)).join('') : '<div class="tw-side-empty">no terminals</div>')
          + `<div class="tw-side-h"><span>agents</span>${newAgent}</div>`
          + (agents.length ? agents.map((r) => agentRow(r, names, last.focusedId, last.now || Date.now())).join('') : '<div class="tw-side-empty">none running</div>');
      }
      put(scrollEl, 'list', body);
      TermMark.sync(scrollEl, last.now || Date.now());
      put(footEl, 'foot', rail
        ? '<button type="button" class="tw-side-menu" title="Menu" aria-label="Menu" aria-haspopup="menu">⋯</button>'
          + '<button type="button" class="tw-side-toggle" title="Expand the sidebar" aria-label="Expand the sidebar">»</button>'
        : '<button type="button" class="tw-side-menu" title="Menu" aria-haspopup="menu">menu</button>'
          + '<button type="button" class="tw-side-toggle" title="Collapse to a rail" aria-label="Collapse to a rail">«</button>');
    }

    el.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t || !el.contains(t)) return;
      if (t.classList.contains('tw-sp-row')) ctx.onSpace(t.dataset.key);
      else if (t.classList.contains('tw-ag-row')) ctx.onAgent(t.dataset.id);
      else if (t.classList.contains('tw-new-space')) ctx.onNewSpace();
      else if (t.classList.contains('tw-new-agent')) ctx.onNewAgent();
      else if (t.classList.contains('tw-side-menu')) ctx.onMenu(t);
      else if (t.classList.contains('tw-side-toggle')) ctx.onToggle();
    });
    el.addEventListener('contextmenu', (e) => {
      const ag = e.target.closest('.tw-ag-row');
      const sp = e.target.closest('.tw-sp-row');
      if (!ag && !sp) return;
      e.preventDefault();
      // The context-menu key fires with no pointer position: open it at the row instead.
      const r = (ag || sp).getBoundingClientRect();
      const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: r.bottom };
      if (ag) ctx.onAgentMenu(ag.dataset.id, at);
      else ctx.onSpaceMenu(sp.dataset.key, at);
    });

    return {
      render,
      setMode(m) { mode = m === 'side' ? 'side' : 'rail'; if (last) last = { ...last, mode }; render(); },
    };
  };
  create.whereNote = whereNote;
  return create;
})();
if (typeof module === 'object' && module.exports) module.exports = createTermSide;
