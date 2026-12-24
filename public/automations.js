'use strict';

// ========================================================================
// Automations mode (window.Automations): the automations on the left, the
// runs on the right (or one run's detail), and the builder panel. Data comes
// from /api/automations (lib/automation-service.js). It polls every 3 s while
// the tab is open or a run is going, and every 30 s otherwise while the
// feature is on, so the tab dot and the card pills notice a scheduled run.
// Uses app.js's globals: $, esc, api, toast, openTask, setMode, ME, safeHtml.
// ========================================================================

(function () {
  const AC = window.AutomationCore;
  const AU = {
    data: null,          // the last GET /api/automations
    runs: [],            // the runs feed, newest first
    more: false,         // whether "Show older" has more to fetch
    filter: '',          // automation id, or '' for all
    openRun: null,       // run id whose detail is showing
    visible: false,
    timer: null,
    lastCurrent: null,   // run id that was running at the last poll
  };
  const FAST_MS = 3000;
  const SLOW_MS = 30000;
  const RUN_PAGE = 30;
  const CARD_STATE = {
    noted: ['Noted', 'ok'], skipped: ['Skipped', 'plain'], failed: ['Failed', 'bad'], 'timed-out': ['Timed out', 'bad'],
    'not-run': ['Not run', 'plain'], moved: ['Moved', 'plain'], running: ['Running', 'live'], waiting: ['Waiting', 'plain'],
  };
  const tz = () => (AU.data ? AU.data.timezone : 'UTC');
  const when = (iso) => (iso ? AC.whenText(Date.parse(iso), Date.now(), tz()) : '');
  const boardLabel = (key) => {
    const b = (typeof WORKSPACE_LIST !== 'undefined' ? WORKSPACE_LIST : []).find((w) => w.key === key);
    return b ? b.label : key;
  };
  const markFor = (agent) => {
    const id = agent === 'default' ? (AU.data && AU.data.defaultAgent) || 'none' : agent;
    return window.AgentMarks ? AgentMarks.svg(id) : '';
  };

  // ---------- Polling ----------
  async function poll() {
    clearTimeout(AU.timer);
    AU.timer = null;
    if (!automationsOn()) return;
    try {
      AU.data = await api('/api/automations');
    } catch {
      schedule();
      return;
    }
    const cur = AU.data.current;
    const curId = cur ? cur.runId || 'starting' : null;
    if (AU.lastCurrent && AU.lastCurrent !== curId && AU.visible) loadRuns();   // a run just ended
    AU.lastCurrent = curId;
    $('mode-automations').querySelector('.mode-dot').classList.toggle('hidden', !cur);
    if (typeof paintCardAgents === 'function') paintCardAgents();
    if (AU.visible) {
      renderList();
      renderCurrent();
      if (AU.openRun && cur && cur.runId === AU.openRun) openRun(AU.openRun, { quiet: true });
    }
    schedule();
  }
  function schedule() {
    clearTimeout(AU.timer);
    if (!automationsOn()) return;
    const fast = AU.visible || (AU.data && AU.data.current);
    AU.timer = setTimeout(poll, fast ? FAST_MS : SLOW_MS);
  }

  // ---------- The automations list ----------
  function renderList() {
    const d = AU.data;
    if (!d) return;
    $('au-off').classList.toggle('hidden', d.live);
    $('au-new').disabled = !d.live;
    $('count').textContent = `${d.automations.length} automation${d.automations.length === 1 ? '' : 's'}`;
    if (!d.automations.length) {
      $('au-list').innerHTML = `<div class="au-empty">
        <p>Automations run an agent on your cards on a schedule and write what it found into each card.</p>
        <button type="button" class="su-btn primary" id="au-first"${d.live ? '' : ' disabled'}>Create the morning check-in</button></div>`;
      $('au-first').addEventListener('click', () => openBuilder(null, { name: 'Morning check-in' }));
    } else {
      $('au-list').innerHTML = d.automations.map(rowHtml).join('');
    }
    renderFilter();
  }
  // A connector's label from the choices the server sent, falling back to its id.
  const connLabel = (id) => {
    const c = AU.data && (AU.data.connectors || []).find((x) => x.id === id);
    return c ? c.label : id;
  };
  function rowHtml(a) {
    const last = a.lastRun;
    let lastLine = '<span class="au-last muted">Not run yet</span>';
    if (last && last.state === 'running') {
      lastLine = '<span class="au-last"><span class="agent-dot au-inline-dot" data-agent="working"></span>Running now</span>';
    } else if (last && last.state === 'failed') {
      lastLine = `<span class="au-last bad"><span class="au-dot" data-tone="bad"></span>Last run failed: ${esc(AC.failureText(last))}</span>`;
    } else if (last) {
      lastLine = `<span class="au-last"><span class="au-dot" data-tone="${AC.lastRunTone(last)}"></span>Last run ${esc(when(last.startedAt))} · ${esc(AC.runSummary(last))}</span>`;
    }
    const runLabel = a.running ? 'Running' : a.queued ? 'Queued' : 'Run now';
    return `<div class="au-row${a.enabled ? '' : ' is-off'}" data-id="${esc(a.id)}">
      <input type="checkbox" class="su-switch au-toggle" role="switch" aria-label="${esc(a.name)} on"${a.enabled ? ' checked' : ''}${AU.data.live ? '' : ' disabled'}>
      <button type="button" class="au-row-main" title="Edit ${esc(a.name)}">
        <span class="au-row-top"><span class="au-mark">${markFor(a.agent)}</span><span class="au-name">${esc(a.name)}</span></span>
        <span class="au-meta">${esc(a.scheduleText)} · ${a.runsOn === 'once'
          ? `${esc(AC.RUNS_ON_LABEL.once)} · ${esc(AC.LEVEL_LABEL[a.level])} · ${esc(AC.newCardsText(a.newCards, boardLabel(a.newCards.board)))}`
          : `${esc(AC.cardsText(a.cards, boardLabel(a.cards.board)))} · ${esc(AC.LEVEL_LABEL[a.level])}`}</span>
        ${a.runsOn !== 'once' && a.newCards ? `<span class="au-reads">${esc(AC.newCardsText(a.newCards, boardLabel(a.newCards.board)))}</span>` : ''}
        ${a.connectors && a.connectors.length ? `<span class="au-reads">Reads: ${esc(a.connectors.map(connLabel).join(', '))}</span>` : ''}
        ${a.reminders ? `<span class="au-reads">Can add calendar reminders${AU.data.calendar ? '' : ' (Calendar is off)'}</span>` : ''}
        <span class="au-next">${a.nextRun ? `Next: ${esc(when(a.nextRun))}` : 'Off'}</span>
        ${AC.agentTagText(a, tz()) ? `<span class="au-tag">${esc(AC.agentTagText(a, tz()))}</span>` : ''}
        ${lastLine}
      </button>
      <button type="button" class="su-btn su-sm au-run-now"${a.running || a.queued || !AU.data.live ? ' disabled' : ''}>${runLabel}</button>
    </div>`;
  }
  $('au-list').addEventListener('click', async (e) => {
    const row = e.target.closest('.au-row');
    if (!row) return;
    const a = AU.data.automations.find((x) => x.id === row.dataset.id);
    if (!a) return;
    if (e.target.closest('.au-run-now')) {
      e.target.disabled = true;
      try { await api(`/api/automations/${a.id}/run`, { method: 'POST' }); } catch (err) { toast(err.message); }
      poll();
    } else if (e.target.closest('.au-row-main')) {
      openBuilder(a);
    }
  });
  $('au-list').addEventListener('change', async (e) => {
    if (!e.target.classList.contains('au-toggle')) return;
    const row = e.target.closest('.au-row');
    const a = AU.data.automations.find((x) => x.id === row.dataset.id);
    if (!a) return;
    try {
      await api(`/api/automations/${a.id}`, { method: 'PUT', body: JSON.stringify({ ...definition(a), enabled: e.target.checked }) });
    } catch (err) {
      toast(err.message);
      e.target.checked = !e.target.checked;
    }
    poll();
  });
  $('au-new').addEventListener('click', () => openBuilder(null));
  // Only the fields an automation is saved with (the list adds scheduleText, nextRun and the like).
  function definition(a) {
    const { name, enabled, agent, model, connectors, reminders, template, prompt, level, runsOn, newCards, cards, schedule, section, timeLimitMin } = a;
    return {
      name, enabled, agent, ...(model ? { model } : {}), ...(connectors && connectors.length ? { connectors } : {}), ...(reminders ? { reminders: true } : {}),
      template, prompt, level, ...(runsOn === 'once' ? { runsOn } : {}), ...(newCards ? { newCards } : {}),
      ...(cards ? { cards } : {}), schedule, ...(section !== undefined ? { section } : {}), timeLimitMin,
    };
  }

  // ---------- Runs ----------
  function renderFilter() {
    const sel = $('au-filter');
    sel.classList.toggle('hidden', !AU.data.automations.length);
    const want = ['', ...AU.data.automations.map((a) => a.id)].join('|');
    if (sel.dataset.ids !== want) {
      sel.innerHTML = '<option value="">All</option>' + AU.data.automations.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
      sel.dataset.ids = want;
    }
    sel.value = AU.filter;
  }
  $('au-filter').addEventListener('change', (e) => { AU.filter = e.target.value; loadRuns(); });
  async function loadRuns({ older = false } = {}) {
    const before = older && AU.runs.length ? AU.runs[AU.runs.length - 1].id : '';
    const q = new URLSearchParams({ limit: String(RUN_PAGE) });
    if (AU.filter) q.set('automation', AU.filter);
    if (before) q.set('before', before);
    let runs;
    try { runs = (await api(`/api/automations/runs?${q}`)).runs; } catch (err) { toast(err.message); return; }
    AU.runs = older ? AU.runs.concat(runs) : runs;
    AU.more = runs.length === RUN_PAGE;
    renderRuns();
  }
  function renderCurrent() {
    const cur = AU.data && AU.data.current;
    const el = $('au-current');
    el.classList.toggle('hidden', !cur || !!AU.openRun);
    if (!cur) { el.innerHTML = ''; return; }
    const step = cur.index >= 0 ? ` · card ${cur.index + 1}/${cur.total}` : ' · starting';
    el.innerHTML = `<span class="agent-dot" data-agent="working"></span>
      <button type="button" class="au-current-t"${cur.runId ? '' : ' disabled'}>Running: ${esc(cur.automationName || '…')}${esc(step)}</button>
      ${cur.card ? `<span class="au-current-card">“${esc(cur.card.title)}”</span>` : ''}
      <button type="button" class="su-btn su-sm au-stop">Stop</button>`;
  }
  $('au-current').addEventListener('click', async (e) => {
    if (e.target.closest('.au-stop')) {
      e.target.disabled = true;
      try { await api('/api/automations/stop', { method: 'POST' }); } catch (err) { toast(err.message); }
      poll();
    } else if (e.target.closest('.au-current-t') && AU.data.current && AU.data.current.runId) {
      openRun(AU.data.current.runId);
    }
  });
  function renderRuns() {
    const done = AU.runs.filter((r) => r.state !== 'running');
    if (!done.length) {
      $('au-runs').innerHTML = `<p class="au-none">${AU.data && AU.data.automations.length ? 'No runs yet. Run now starts one straight away.' : 'Runs show up here.'}</p>`;
      return;
    }
    $('au-runs').innerHTML = done.map((r) => `<button type="button" class="au-run-item" data-run="${esc(r.id)}">
        <span class="au-run-when">${esc(when(r.startedAt))} · ${esc(r.automationName)}${r.trigger === 'trial' ? ` · ${esc(AC.triggerText(r))}` : ''}</span>
        <span class="au-run-sum"><span class="au-dot" data-tone="${AC.lastRunTone(r)}"></span>${esc(r.state === 'failed' ? `Failed: ${AC.failureText(r)}` : AC.runSummary(r))}${r.state === 'stopped' ? ' · stopped' : r.state === 'interrupted' ? ' · interrupted' : ''}</span>
      </button>`).join('') + (AU.more ? '<button type="button" class="su-btn su-sm au-older">Show older</button>' : '');
  }
  $('au-runs').addEventListener('click', (e) => {
    if (e.target.closest('.au-older')) { loadRuns({ older: true }); return; }
    const item = e.target.closest('.au-run-item');
    if (item) openRun(item.dataset.run);
  });

  // ---------- One run ----------
  async function openRun(id, { quiet = false } = {}) {
    let run;
    try { run = await api(`/api/automations/runs/${encodeURIComponent(id)}`); } catch (err) { if (!quiet) toast(err.message); return; }
    AU.openRun = id;
    $('au-runs').classList.add('hidden');
    $('au-runs-head').classList.add('hidden');
    $('au-current').classList.add('hidden');
    const el = $('au-run');
    el.classList.remove('hidden');
    const meta = [when(run.startedAt), AC.runSummary(run), AC.triggerText(run)].filter(Boolean).join(' · ');
    el.innerHTML = `<div class="au-run-head">
        <button type="button" class="ghost au-back" aria-label="Back to the runs"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>
        <div><h2>${esc(run.automationName)}</h2><p class="au-run-meta">${esc(meta)}${run.state === 'stopped' ? ' · stopped' : run.state === 'interrupted' ? ' · interrupted by a restart' : ''}</p></div>
      </div>
      ${run.cards.length ? run.cards.map((c) => cardHtml(c, run)).join('') : '<p class="au-none">No cards matched.</p>'}`;
    if (!quiet) el.scrollIntoView({ block: 'nearest' });
  }
  function closeRun() {
    AU.openRun = null;
    $('au-run').classList.add('hidden');
    $('au-run').innerHTML = '';
    $('au-runs').classList.remove('hidden');
    $('au-runs-head').classList.remove('hidden');
    renderCurrent();
  }
  function cardHtml(c, run) {
    const [label, tone] = CARD_STATE[c.state] || [c.state, 'plain'];
    const warn = [];
    if (c.filesChanged && c.filesChanged.length) {
      warn.push(run.level === 'work' && run.trigger !== 'trial'   // a trial runs read-only whatever the level
        ? ['plain', `Files it changed: ${c.filesChanged.join(', ')}`]
        : ['bad', `Files changed during a read-only run: ${c.filesChanged.join(', ')}`]);
    }
    if (c.statusChange) warn.push(['warn', `${run.trigger === 'trial' ? 'Would move' : 'Status changed'}: ${AC.STATUS_LABEL[c.statusChange.from] || c.statusChange.from} → ${AC.STATUS_LABEL[c.statusChange.to] || c.statusChange.to}`]);
    if (c.proposalIgnored) warn.push(['plain', 'Status proposal ignored: you changed it during the run']);
    if (c.doneReverted) warn.push(['warn', `Done was put back to ${AC.STATUS_LABEL[c.statusBefore] || c.statusBefore || 'its status'}`]);
    const remind = AC.reminderText(c, run.trigger === 'trial');
    if (remind) warn.push(['plain', remind]);   // a skip (a re-run's duplicate, Calendar off) never fails the card
    if (c.ignored && c.ignored.length) warn.push(['plain', `Ignored: ${c.ignored.join(', ')}`]);
    const trial = run.trigger === 'trial';
    for (const x of c.created || []) warn.push(['plain', `${trial ? 'Would create' : 'Created'}: `, x, trial]);
    for (const x of c.notCreated || []) warn.push(['warn', `Not created: ${x.key || x.title} — ${x.reason}`]);
    if (c.lookups && Object.keys(c.lookups).length) {
      warn.push(['plain', `Looked up: ${Object.entries(c.lookups).map(([id, tools]) => `${connLabel(id)} (${Object.entries(tools).map(([t, n]) => `${t} ×${n}`).join(', ')})`).join(', ')}`]);
    }
    if (c.refusedCalls && Object.keys(c.refusedCalls).length) {
      const n = Object.values(c.refusedCalls).reduce((sum, tools) => sum + Object.values(tools).reduce((x, y) => x + y, 0), 0);
      warn.push(['warn', `Refused ${n} call${n === 1 ? '' : 's'} that would change something or read a secret: ${Object.entries(c.refusedCalls).map(([id, tools]) => `${connLabel(id)} (${Object.keys(tools).join(', ')})`).join(', ')}`]);
    }
    if (c.notSignedIn && c.notSignedIn.length) warn.push(['plain', `Not signed in: ${c.notSignedIn.map(connLabel).join(', ')}`]);
    const body = c.noteHtml ? `<div class="au-note markdown">${safeHtml(c.noteHtml)}</div>` : (c.reason ? `<p class="au-reason">${esc(c.reason)}</p>` : '');
    return `<article class="au-card">
      <div class="au-card-head">
        ${c.kind === 'once'   // a Once run's entry is its destination folder, not a card to open
    ? `<span class="au-card-dest">New cards → ${esc(c.title)}</span>`
    : `<button type="button" class="au-card-t" data-path="${esc(c.path)}" data-board="${esc(c.board || '')}">${esc(c.title)}</button>`}
        <span class="au-chip" data-tone="${tone}">${esc(label)}</span>
        ${c.durationMs ? `<span class="au-dur">${esc(fmtDuration(c.durationMs))}</span>` : ''}
      </div>
      ${body}
      ${warn.map(([t, text, made, trial]) => (made
    // A created card's title opens it (on its own board); a trial's would-be card isn't there to open.
    ? `<p class="au-warn" data-tone="${t}">${esc(text)}${trial ? esc(made.title) : `<button type="button" class="au-card-t au-created-link" data-path="${esc(made.path)}" data-board="${esc(made.board || '')}">${esc(made.title)}</button>`}${made.key ? ` (${esc(made.key)})` : ''}${made.folder === undefined ? '' : ` in ${esc(made.folder || 'the top of the board')}${made.newFolder ? ' (new folder)' : ''}`}</p>`
    : `<p class="au-warn" data-tone="${t}">${esc(text)}</p>`)).join('')}
      ${c.outputTail ? `<details class="au-output"><summary>Output</summary><pre>${esc(c.outputTail)}</pre></details>` : ''}
    </article>`;
  }
  const fmtDuration = (ms) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`);
  $('au-run').addEventListener('click', (e) => {
    if (e.target.closest('.au-back')) { closeRun(); return; }
    const t = e.target.closest('.au-card-t');
    if (t) openCard(t.dataset.path, t.dataset.board);
  });
  // A card on another board: switch the workspace first, so the drawer's reads and writes go to its board.
  function openCard(path, board) {
    if (board && STATE.workspace !== board) setWorkspace(board);
    openTask(path);
  }

  // ---------- The builder ----------
  // A right-hand panel over the page. B.editing is the automation being edited (null for a new one);
  // nothing is saved until Save. The server's checks are the real ones; validateAutomation gives the same
  // answers first, beside the fields.
  const B = { editing: null, matchTimer: null, matchSeq: 0, template: 'check-in', models: null, modelsLoading: null, folders: {}, foldersSeq: 0 };
  const FIELD_OF = {
    name: 'ab-name', agent: 'ab-agent', model: 'ab-model', connectors: 'ab-conn', level: 'ab-level', template: 'ab-template', prompt: 'ab-prompt', board: 'ab-board',
    statuses: 'ab-statuses', subtasks: 'ab-subtasks', schedule: 'ab-schedule', section: 'ab-section', timeLimitMin: 'ab-limit', enabled: 'ab',
    reminders: 'ab-remind', runsOn: 'ab-runsOn', newCards: 'ab-newCards',
  };
  const INPUT_FIELDS = new Set(['ab-name', 'ab-model', 'ab-prompt', 'ab-section', 'ab-limit', 'ab-board', 'ab-template']);
  const defaults = () => ({
    name: '', enabled: true, agent: 'default', template: 'check-in', prompt: AC.TEMPLATES['check-in'].prompt, level: 'report',
    cards: { board: (typeof STATE !== 'undefined' && STATE.workspace) || 'all', statuses: ['in-progress', 'blocked'], subtasks: false },
    schedule: { repeat: 'weekdays', time: '08:00' }, section: 'Latest check-in', timeLimitMin: 10,
  });
  const radio = (group) => { const el = $(group).querySelector('[aria-checked="true"]'); return el ? el.dataset.v : ''; };
  const setRadio = (group, v) => { for (const el of $(group).querySelectorAll('[role="radio"]')) el.setAttribute('aria-checked', String(el.dataset.v === v)); };
  const checkedChips = (group) => [...$(group).querySelectorAll('[aria-pressed="true"]')].map((el) => el.dataset.v);
  const agentChoices = () => {
    const d = AU.data;
    const byId = Object.fromEntries((d ? d.agents : []).map((a) => [a.id, a]));
    const def = d && d.defaultAgent && byId[d.defaultAgent];
    return [
      { v: 'default', label: def ? `Default (${def.label})` : 'Default (none set)', mark: d && d.defaultAgent ? d.defaultAgent : 'none',
        installed: def ? def.installed : false, levels: def ? def.levels : [], onceLevels: def ? (def.onceLevels || []) : [], none: !def },
      ...(d ? d.agents : []).map((a) => ({ v: a.id, label: a.label, mark: a.id, installed: a.installed, levels: a.levels, onceLevels: a.onceLevels || [] })),
    ];
  };
  const isOnce = () => radio('ab-runsOn') === 'once';
  // Why an agent tile can't be picked at this level (or for Once runs), or '' when it can.
  function agentBlock(c, level, once = isOnce()) {
    if (c.none) return 'Pick a default in Settings → Agent';
    if (!c.installed) return 'Not installed';
    const levels = once ? c.onceLevels : c.levels;
    if (!levels.includes(level)) {
      if (once) return 'Not yet available for Once';
      return c.levels.length ? `Not yet available for ${AC.LEVEL_LABEL[level]}` : 'Not yet available';
    }
    return '';
  }
  function renderAgents(selected) {
    const level = radio('ab-level') || 'report';
    $('ab-agent').innerHTML = agentChoices().map((c) => {
      const why = agentBlock(c, level);
      return `<button type="button" role="radio" class="ab-tile" data-v="${esc(c.v)}" aria-checked="${c.v === selected}"${why ? ' aria-disabled="true"' : ''}>
        <span class="ab-tile-mark">${window.AgentMarks ? AgentMarks.svg(c.mark) : ''}</span>
        <span class="ab-tile-t">${esc(c.label)}</span>${why ? `<span class="ab-tile-why">${esc(why)}</span>` : ''}</button>`;
    }).join('');
  }
  // ---- The model (Cursor only) ----
  // The field shows when the picked agent is Cursor, or Default while the default is Cursor; otherwise it's
  // hidden and cleared, so no model is saved. Suggestions come from Cursor's own list when it loads; any id
  // can be typed either way, and saving never waits for the list.
  const modelAgent = () => {
    const v = radio('ab-agent');
    return v === 'cursor' || (v === 'default' && !!AU.data && AU.data.defaultAgent === 'cursor');
  };
  const MODEL_HINT = "Leave blank to use Cursor's default.";
  function syncModel() {
    const show = modelAgent();
    $('ab-model-f').classList.toggle('hidden', !show);
    if (!show) {
      $('ab-model').value = '';
      $('ab-model-err').textContent = '';
      $('ab-model').removeAttribute('aria-invalid');
      return;
    }
    loadModels();
  }
  // ---- Connectors (read-only lookups) ----
  // The switch turns the ticks on. Ticks are the connected choices, plus any ticked id that isn't connected now.
  // With nothing connected, or an agent that can't use connectors, the switch is off and disabled with a reason.
  const connAgentCan = () => {
    const d = AU.data;
    if (!d) return { can: false, label: '' };
    const v = radio('ab-agent');
    const id = v === 'default' ? d.defaultAgent : v;
    const a = (d.agents || []).find((x) => x.id === id);
    return { can: !!(a && a.connectors), label: a ? a.label : (id || 'That agent') };
  };
  function paintConnectors(ticked) {
    const d = AU.data;
    const choices = (d && d.connectors) || [];
    const keep = ticked || [...$('ab-conn-list').querySelectorAll('input:checked')].map((el) => el.dataset.id);
    const connected = choices.filter((c) => c.connected);
    const extra = keep.filter((id) => !connected.some((c) => c.id === id));
    const items = [...connected.map((c) => ({ id: c.id, label: c.label })), ...extra.map((id) => ({ id, label: `${connLabel(id)} (not connected)` }))];
    $('ab-conn-list').innerHTML = items.map((x) => `<label class="ab-conn-item"><input type="checkbox" data-id="${esc(x.id)}"${keep.includes(x.id) ? ' checked' : ''}> <span>${esc(x.label)}</span></label>`).join('');
    const sw = $('ab-conn');
    const agent = connAgentCan();
    let why = '';
    if (!items.length) why = 'Connect one in Settings → Connectors first';
    else if (!agent.can) why = AC.connectorsAgentHint(agent.label, { saved: B.editing && B.editing.connectors });
    sw.disabled = !!why;
    if (why) sw.checked = false;
    $('ab-conn-hint').textContent = why;
    $('ab-conn-hint').classList.toggle('hidden', !why);
    $('ab-conn-list').classList.toggle('hidden', !sw.checked || !items.length);
  }
  // ---- Calendar reminders ----
  // Off and disabled while Settings → Features → Calendar is off; a saved automation keeps its setting (runs skip
  // reminders until Calendar is on), so Save never drops it.
  function paintReminders() {
    const off = !(AU.data && AU.data.calendar);
    const sw = $('ab-remind');
    sw.disabled = off && !sw.checked;   // one that's on can still be switched off
    const why = off ? (sw.checked ? "Calendar is off in Settings → Features, so runs skip reminders until it's on." : 'Switch Calendar on in Settings → Features first.') : '';
    $('ab-remind-hint').textContent = why;
    $('ab-remind-hint').classList.toggle('hidden', !why);
  }
  function paintModels() {
    const m = B.models;
    $('ab-model-list').innerHTML = (m && m.models ? m.models : []).map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('');
    $('ab-model-hint').textContent = m && m.error ? `${MODEL_HINT} ${m.error}` : MODEL_HINT;
  }
  function loadModels() {
    if (B.models && !B.models.error) { paintModels(); return; }
    if (B.modelsLoading) return;
    $('ab-model-hint').textContent = `${MODEL_HINT} Loading Cursor's models…`;
    B.modelsLoading = api('/api/automations/models')
      .then((m) => { B.models = { models: Array.isArray(m.models) ? m.models : [], error: m.error || '' }; })
      .catch((err) => { B.models = { models: [], error: `Couldn't list Cursor's models (${err.message}). You can still type a model id.` }; })
      .finally(() => { B.modelsLoading = null; paintModels(); });
  }
  function renderLevels(selected) {
    const once = isOnce();
    $('ab-level').innerHTML = AC.LEVELS.map((l) => {
      const off = once && l !== 'work';   // a Once run only creates cards, so it needs Work
      return `<button type="button" role="radio" class="ab-level" data-v="${l}" aria-checked="${l === selected}"${off ? ' aria-disabled="true" title="Once runs need Work"' : ''}>
      <span class="ab-level-t">${esc(AC.LEVEL_LABEL[l])}</span><span class="ab-level-d">${esc(AC.LEVEL_TEXT[l])}</span></button>`;
    }).join('');
  }
  // ---- Runs on: each matching card, or once (spec 2026-11-25 §10) ----
  const RUNS_ON_TEXT = { cards: 'One agent per card it picks.', once: 'One agent per run, not tied to a card. It looks things up and proposes new cards.' };
  function renderRunsOn(selected) {
    $('ab-runsOn').innerHTML = AC.RUNS_ON.map((r) => `<button type="button" role="radio" class="ab-level" data-v="${r}" aria-checked="${r === selected}">
      <span class="ab-level-t">${esc(AC.RUNS_ON_LABEL[r])}</span><span class="ab-level-d">${esc(RUNS_ON_TEXT[r])}</span></button>`).join('');
  }
  // Shows what applies: Once hides the card filters, the section and reminders (their values stay for switching back)
  // and holds the level at Work.
  function syncRunsOn() {
    const once = isOnce();
    if (once) setRadio('ab-level', 'work');
    renderLevels(radio('ab-level') || 'report');
    for (const id of ['ab-cards-f', 'ab-statuses-f', 'ab-match', 'ab-section-f', 'ab-remind-f']) $(id).classList.toggle('hidden', once);
    $('ab-when-h').textContent = once ? 'When it runs' : 'When it runs, and on which cards';
    $('ab-prompt-l').textContent = once ? 'What it should do' : 'What it should do on each card';
    $('ab-limit-l').textContent = once ? 'Time limit (minutes)' : 'Time limit per card (minutes)';
    renderAgents(radio('ab-agent'));
    paintNewCards();
    renderAdds();
  }
  // ---- New cards (Work only) ----
  const NO_CARDS = '__none__';   // a per-card Work automation that creates no cards
  const PICK = '__pick__';       // nothing picked yet (Once needs a folder)
  const CHOOSE = '__choose__';   // the agent picks a folder for each card (newCards.choose)
  function paintNewCards() {
    const work = radio('ab-level') === 'work';
    $('ab-newCards').classList.toggle('hidden', !work);
    paintFolders();
    paintNcHint();
  }
  function paintNcHint() {
    $('ab-nc-hint').textContent = $('ab-nc-folder').value === CHOOSE
      ? `The agent picks a folder in this board for each card, and may add up to ${AC.NEW_FOLDERS_PER_RUN} new ones a run.`
      : isOnce() ? 'Required for Once. Cards land in this folder, each in its own.' : "Leave it on Don't create cards and it won't create any.";
  }
  // The folder options for the picked board: the saved folder stays listed even if it's gone (Save then says so).
  function paintFolders() {
    const sel = $('ab-nc-folder');
    const saved = sel.dataset.want !== undefined;   // the automation's own folder, until the person picks another
    const want = saved ? sel.dataset.want : sel.value;
    const list = B.folders[$('ab-nc-board').value];
    const opts = [isOnce() ? [PICK, list ? 'Pick a folder' : 'Loading folders…'] : [NO_CARDS, "Don't create cards"], [CHOOSE, 'Let the agent choose']];
    for (const f of list || []) opts.push([f, f || '(top of the board)']);
    if (saved && !opts.some(([v]) => v === want)) opts.push([want, want || '(top of the board)']);
    sel.innerHTML = opts.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
    sel.value = opts.some(([v]) => v === want) ? want : opts[0][0];
  }
  function loadFolders() {
    const board = $('ab-nc-board').value;
    paintFolders();
    if (!board || B.folders[board]) return;
    const seq = ++B.foldersSeq;
    api(`/api/automations/folders?board=${encodeURIComponent(board)}`)
      .then((r) => { B.folders[board] = Array.isArray(r.folders) ? r.folders : []; })
      .catch(() => { B.folders[board] = []; })
      .finally(() => { if (seq === B.foldersSeq) paintFolders(); });
  }
  function newCardsFromForm() {
    if (radio('ab-level') !== 'work') return undefined;
    const folder = $('ab-nc-folder').value;
    if (folder === NO_CARDS || folder === PICK) return undefined;
    if (folder === CHOOSE) return { board: $('ab-nc-board').value, folder: '', max: Number($('ab-nc-max').value), choose: true };
    return { board: $('ab-nc-board').value, folder, max: Number($('ab-nc-max').value) };
  }
  function renderAdds() {
    const level = radio('ab-level') || 'report';
    const name = $('ab-name').value.trim() || '<name>';
    const remind = $('ab-remind').checked;
    const cards = level === 'work' && !!newCardsFromForm();
    const choosing = $('ab-nc-folder').value === CHOOSE;
    const cardsLine = choosing
      ? "(the board's folders, its CLAUDE.md if it has one, and how to propose new cards with a folder line in vaultos-card blocks)"
      : '(the cards already in the destination, and how to propose new ones in vaultos-card blocks)';
    if (isOnce()) {
      $('ab-adds').textContent = [
        `You are running unattended for the VaultOS automation "${name}". Nobody is watching: don't ask questions, don't wait for input.`,
        'Today is <date> (<time zone>).', 'Your working directory is the folder new cards go into.', AC.ONCE_PARAGRAPH,
        '', '(your prompt)', '', cardsLine, '', '(how to end with a vaultos-note block for the run history)',
      ].join('\n');
      return;
    }
    $('ab-adds').textContent = [
      `You are running unattended for the VaultOS automation "${name}". Nobody is watching: don't ask questions, don't wait for input.`,
      'Today is <date> (<time zone>). Card: "<title>", status <status>, last updated <date>.',
      'Its folder is your working directory.',
      AC.LEVEL_PARAGRAPHS[level],
      ...(remind ? ["(the card's upcoming calendar reminders, or none)"] : []),
      "Here is the card's task.md:",
      '----- task.md -----', '(the card\'s task.md)', '----- end of task.md -----',
      '', '(your prompt)', '',
      ...(cards ? [cardsLine, ''] : []),
      ...(remind ? ['(how to propose one calendar reminder for the card in a vaultos-remind block)'] : []),
      level === 'update' ? '(how to end with a vaultos-update block, if the card should move, and a vaultos-note block)' : '(how to end with a vaultos-note block: at most 1,500 characters)',
    ].join('\n');
  }
  const promptCount = () => { $('ab-prompt-n').textContent = `${$('ab-prompt').value.length.toLocaleString('en-GB')} / 8,000`; };
  function scheduleFromForm() {
    const repeat = $('ab-repeat').value;
    if (repeat === 'hours') return { repeat, every: Number($('ab-every').value), from: $('ab-from').value };
    if (repeat === 'weekly') return { repeat, days: checkedChips('ab-days'), time: $('ab-time').value };
    return { repeat, time: $('ab-time').value };
  }
  function syncRepeat() {
    const r = $('ab-repeat').value;
    $('ab-time-f').classList.toggle('hidden', r === 'hours');
    $('ab-every-f').classList.toggle('hidden', r !== 'hours');
    $('ab-from-f').classList.toggle('hidden', r !== 'hours');
    $('ab-days-f').classList.toggle('hidden', r !== 'weekly');
    const s = scheduleFromForm();
    const ok = AC.validateAutomation({ ...defaults(), schedule: s }, { boardKeys: [], agentIds: ['default'] });
    const bad = ok.errors && ok.errors.schedule;
    const next = bad ? null : AC.nextSlot(s, tz(), Date.now());
    $('ab-next').textContent = next ? `Next run: ${AC.whenText(next, Date.now(), tz())} (${tz()})` : '';
  }
  function formValue() {
    return {
      name: $('ab-name').value, enabled: B.editing ? B.editing.enabled : (B.enabled !== undefined ? B.enabled : true),
      agent: radio('ab-agent'), model: $('ab-model').value.trim() || undefined,
      connectors: $('ab-conn').checked ? [...$('ab-conn-list').querySelectorAll('input:checked')].map((el) => el.dataset.id) : [],
      reminders: $('ab-remind').checked,
      template: $('ab-template').value, prompt: $('ab-prompt').value, level: radio('ab-level'),
      ...(isOnce() ? { runsOn: 'once', reminders: false } : {}), newCards: newCardsFromForm(),
      cards: { board: $('ab-board').value, statuses: checkedChips('ab-statuses'), subtasks: $('ab-subtasks').checked },
      schedule: scheduleFromForm(), section: $('ab-section').value, timeLimitMin: Number($('ab-limit').value),
    };
  }
  function clearErrors() {
    for (const id of Object.values(FIELD_OF)) {
      const err = $(`${id}-err`);
      if (err) err.textContent = '';
      if (INPUT_FIELDS.has(id)) $(id).removeAttribute('aria-invalid');
    }
  }
  function showErrors(errors) {
    let first = null;
    for (const [k, msg] of Object.entries(errors)) {
      const id = FIELD_OF[k] || 'ab';
      const err = $(`${id}-err`);
      if (err) err.textContent = msg;
      if (INPUT_FIELDS.has(id)) $(id).setAttribute('aria-invalid', 'true');
      if (!first) first = id;
    }
    if (first && $(first)) {
      if (first === 'ab-section' || first === 'ab-limit') document.querySelector('.ab-more').open = true;
      $(first).scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (INPUT_FIELDS.has(first)) $(first).focus({ preventScroll: true });
    }
  }
  function refreshMatch() {
    clearTimeout(B.matchTimer);
    B.matchTimer = setTimeout(async () => {
      const seq = ++B.matchSeq;
      const statuses = checkedChips('ab-statuses');
      if (!statuses.length) { $('ab-match').textContent = ''; return; }
      const q = new URLSearchParams({ board: $('ab-board').value, statuses: statuses.join(','), subtasks: $('ab-subtasks').checked ? '1' : '0' });
      let m;
      try { m = await api(`/api/automations/match?${q}`); } catch { return; }
      if (seq !== B.matchSeq) return;
      const titles = m.titles.slice(0, 5);
      $('ab-match').innerHTML = `<p class="ab-match-n">${m.count ? `Matches ${m.count} card${m.count === 1 ? '' : 's'} right now` : 'Matches no cards right now'}</p>`
        + (titles.length ? `<ul class="ab-match-list">${titles.map((t) => `<li>${esc(t)}</li>`).join('')}${m.count > titles.length ? `<li class="muted">and ${m.count - titles.length} more</li>` : ''}</ul>` : '')
        + (m.count > AC.MAX_CARDS ? `<p class="ab-match-warn">Only the first ${AC.MAX_CARDS} run each time.</p>` : '');
    }, 300);
  }

  function openBuilder(a, { copy = false, name = '' } = {}) {
    if (!AU.data) { poll().then(() => { if (AU.data) openBuilder(a, { copy, name }); }); return; }
    const v = a ? definition(a) : defaults();
    if (!a && name) v.name = name;
    if (copy) { v.name = `${v.name} (copy)`.slice(0, AC.NAME_MAX); v.enabled = false; }
    // A new automation starts on an agent that can run it: the default when one is set and offered, else the first that is.
    if (!a) {
      const usable = agentChoices().find((c) => !agentBlock(c, v.level));
      if (usable && agentBlock(agentChoices()[0], v.level)) v.agent = usable.v;
    }
    B.editing = a && !copy ? a : null;
    B.enabled = v.enabled;
    B.folders = {};   // the folder lists load fresh each time: a folder made since (or a failed load) shows up
    B.template = v.template;
    $('ab-title').textContent = B.editing ? 'Edit automation' : 'New automation';
    const tag = B.editing ? AC.agentTagText(B.editing, tz()) : '';
    $('ab-origin').textContent = tag;
    $('ab-origin').classList.toggle('hidden', !tag);
    $('ab-name').value = v.name;
    renderRunsOn(v.runsOn === 'once' ? 'once' : 'cards');
    renderLevels(v.level);
    renderAgents(v.agent);
    $('ab-model').value = v.model || '';
    syncModel();
    $('ab-conn').checked = !!(v.connectors && v.connectors.length);
    paintConnectors(v.connectors || []);
    $('ab-remind').checked = !!v.reminders;
    $('ab-remind-err').textContent = '';
    paintReminders();
    $('ab-template').innerHTML = Object.entries(AC.TEMPLATES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('');
    $('ab-template').value = v.template;
    $('ab-prompt').value = v.prompt;
    promptCount();
    const boards = (typeof WORKSPACE_LIST !== 'undefined' ? WORKSPACE_LIST : []);
    const cards = v.cards || defaults().cards;   // a Once automation has none: the form keeps the defaults for switching back
    const boardOpts = [{ key: 'all', label: 'All boards' }, ...boards];
    if (!boardOpts.some((b) => b.key === cards.board)) boardOpts.push({ key: cards.board, label: cards.board });
    $('ab-board').innerHTML = boardOpts.map((b) => `<option value="${esc(b.key)}">${esc(b.label)}</option>`).join('');
    $('ab-board').value = cards.board;
    $('ab-subtasks').checked = cards.subtasks;
    $('ab-statuses').innerHTML = AC.CARD_STATUSES.map((st) => `<button type="button" class="ab-chip" data-v="${st}" aria-pressed="${cards.statuses.includes(st)}">${esc(AC.STATUS_LABEL[st])}</button>`).join('');
    const nc = v.newCards || null;
    const ncBoards = [...boards];
    if (nc && !ncBoards.some((b) => b.key === nc.board)) ncBoards.push({ key: nc.board, label: nc.board });
    $('ab-nc-board').innerHTML = ncBoards.map((b) => `<option value="${esc(b.key)}">${esc(b.label)}</option>`).join('');
    $('ab-nc-board').value = nc ? nc.board : (cards.board !== 'all' && ncBoards.some((b) => b.key === cards.board) ? cards.board : (ncBoards[0] || {}).key || '');
    if (nc) $('ab-nc-folder').dataset.want = nc.choose ? CHOOSE : nc.folder; else delete $('ab-nc-folder').dataset.want;
    $('ab-nc-folder').innerHTML = '';
    $('ab-nc-max').value = String(nc ? nc.max : AC.NEW_CARDS_DEFAULT);
    $('ab-repeat').value = v.schedule.repeat;
    $('ab-time').value = v.schedule.time || '08:00';
    $('ab-every').innerHTML = AC.HOURS_EVERY.map((n) => `<option value="${n}">${n === 1 ? 'hour' : `${n} hours`}</option>`).join('');
    $('ab-every').value = String(v.schedule.every || 4);
    $('ab-from').value = v.schedule.from || '08:00';
    $('ab-days').innerHTML = AC.DAYS.map((d) => `<button type="button" class="ab-chip" data-v="${d}" aria-pressed="${(v.schedule.days || ['mon']).includes(d)}">${AC.DAY_LABEL[d]}</button>`).join('');
    $('ab-section').value = v.section !== undefined ? v.section : defaults().section;
    $('ab-limit').value = String(v.timeLimitMin);
    document.querySelector('.ab-more').open = false;
    document.querySelector('.ab-adds').open = false;
    $('ab-delete').classList.toggle('hidden', !B.editing);
    $('ab-dup').classList.toggle('hidden', !B.editing);
    for (const b of [$('ab-save'), $('ab-save-run')]) b.disabled = false;
    clearErrors();
    syncRepeat();
    syncRunsOn();
    loadFolders();
    refreshMatch();
    $('au-builder').classList.remove('hidden');
    $('au-scrim').classList.remove('hidden');
    $('au-builder').scrollTop = 0;
    $('ab-name').focus({ preventScroll: true });
  }
  function closeBuilder() {
    $('au-builder').classList.add('hidden');
    $('au-scrim').classList.add('hidden');
    B.editing = null;
  }
  async function save({ run = false } = {}) {
    clearErrors();
    const value = formValue();
    const d = AU.data;
    const choice = agentChoices().find((c) => c.v === value.agent);
    const boardKeys = [...$('ab-board').options].map((o) => o.value).filter((k) => k !== 'all');
    const check = AC.validateAutomation(value, { boardKeys, agentIds: agentChoices().map((c) => c.v), connectorIds: ((d && d.connectors) || []).map((c) => c.id) });
    const errors = check.ok ? {} : { ...check.errors };
    if ($('ab-conn').checked && !value.connectors.length) errors.connectors = 'Tick at least one connector, or switch this off';
    if (!value.agent) errors.agent = 'Pick an agent';
    else if (choice && agentBlock(choice, value.level || 'report')) errors.agent = `${choice.label}: ${agentBlock(choice, value.level || 'report')}`;
    if (Object.keys(errors).length) { showErrors(errors); return; }
    for (const b of [$('ab-save'), $('ab-save-run')]) b.disabled = true;
    try {
      const url = B.editing ? `/api/automations/${B.editing.id}` : '/api/automations';
      const res = await fetch(url, { method: B.editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(check.value) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 400 && body.errors) { showErrors(body.errors); return; }
      if (!res.ok) throw new Error(body.error || res.statusText);
      if (run) {
        try { await api(`/api/automations/${body.automation.id}/run`, { method: 'POST' }); } catch (err) { toast(err.message); }
      }
      closeBuilder();
      if (!d || d.automations.length === 0) AU.filter = '';
      await poll();
      loadRuns();
    } catch (err) {
      $('ab-err').textContent = err.message;
    } finally {
      for (const b of [$('ab-save'), $('ab-save-run')]) b.disabled = false;
    }
  }

  $('ab-agent').addEventListener('click', (e) => {
    const t = e.target.closest('.ab-tile');
    if (!t || t.getAttribute('aria-disabled') === 'true') return;
    setRadio('ab-agent', t.dataset.v);
    $('ab-agent-err').textContent = '';
    syncModel();
    paintConnectors();
  });
  $('ab-conn').addEventListener('change', () => { $('ab-conn-err').textContent = ''; paintConnectors(); });
  $('ab-conn-list').addEventListener('change', () => { $('ab-conn-err').textContent = ''; });
  $('ab-remind').addEventListener('change', () => { $('ab-remind-err').textContent = ''; paintReminders(); renderAdds(); });
  $('ab-level').addEventListener('click', (e) => {
    const t = e.target.closest('.ab-level');
    if (!t || t.getAttribute('aria-disabled') === 'true') return;
    setRadio('ab-level', t.dataset.v);
    renderAgents(radio('ab-agent'));
    paintNewCards();
    renderAdds();
    $('ab-level-err').textContent = '';
  });
  $('ab-runsOn').addEventListener('click', (e) => {
    const t = e.target.closest('.ab-level');
    if (!t) return;
    setRadio('ab-runsOn', t.dataset.v);
    $('ab-runsOn-err').textContent = '';
    $('ab-level-err').textContent = '';
    syncRunsOn();
  });
  $('ab-nc-board').addEventListener('change', () => { delete $('ab-nc-folder').dataset.want; $('ab-newCards-err').textContent = ''; loadFolders(); renderAdds(); });
  $('ab-nc-folder').addEventListener('change', () => { delete $('ab-nc-folder').dataset.want; $('ab-newCards-err').textContent = ''; paintNcHint(); renderAdds(); });
  $('ab-nc-max').addEventListener('input', () => { $('ab-newCards-err').textContent = ''; });
  // Arrow keys move along a radio group, as a native radio set does.
  for (const id of ['ab-agent', 'ab-level', 'ab-runsOn']) {
    $(id).addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
      const items = [...$(id).querySelectorAll('[role="radio"]:not([aria-disabled="true"])')];
      const at = items.indexOf(document.activeElement);
      if (at === -1) return;
      e.preventDefault();
      const next = items[(at + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      next.focus();
      next.click();
    });
  }
  for (const id of ['ab-statuses', 'ab-days']) {
    $(id).addEventListener('click', (e) => {
      const c = e.target.closest('.ab-chip');
      if (!c) return;
      c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true'));
      if (id === 'ab-statuses') { $('ab-statuses-err').textContent = ''; refreshMatch(); } else syncRepeat();
    });
  }
  $('ab-template').addEventListener('change', async (e) => {
    const next = e.target.value;
    const cur = $('ab-prompt').value;
    const untouched = !cur.trim() || cur === AC.TEMPLATES[B.template].prompt;
    if (!untouched && !(await Dialog.confirm({
      title: 'Replace your prompt?', body: `The ${AC.TEMPLATES[next].label} template takes the place of what you have written.`, confirm: 'Replace',
    }))) {
      $('ab-template').value = B.template;
      return;
    }
    B.template = next;
    $('ab-prompt').value = AC.TEMPLATES[next].prompt;
    promptCount();
  });
  $('ab-prompt').addEventListener('input', promptCount);
  $('ab-name').addEventListener('input', renderAdds);
  for (const id of ['ab-board', 'ab-subtasks']) $(id).addEventListener('change', refreshMatch);
  for (const id of ['ab-repeat', 'ab-time', 'ab-every', 'ab-from']) $(id).addEventListener('input', syncRepeat);
  $('ab-repeat').addEventListener('change', syncRepeat);
  $('ab-save').addEventListener('click', () => save());
  $('ab-save-run').addEventListener('click', () => save({ run: true }));
  $('ab-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  $('ab-close').addEventListener('click', closeBuilder);
  $('au-scrim').addEventListener('click', closeBuilder);
  $('ab-dup').addEventListener('click', () => { if (B.editing) openBuilder(B.editing, { copy: true }); });
  $('ab-delete').addEventListener('click', async () => {
    const a = B.editing;
    if (!a || !(await Dialog.confirm({ title: `Delete "${a.name}"?`, body: 'Its run history stays until it ages out.', confirm: 'Delete', danger: true }))) return;
    try { await api(`/api/automations/${a.id}`, { method: 'DELETE' }); } catch (err) { $('ab-err').textContent = err.message; return; }
    if (AU.filter === a.id) AU.filter = '';
    closeBuilder();
    await poll();
    loadRuns();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('au-builder').classList.contains('hidden')) { e.stopPropagation(); closeBuilder(); }
  }, true);

  // ---------- The mode ----------
  window.Automations = {
    show() {
      AU.visible = true;
      if (AU.data) { renderList(); renderCurrent(); }
      poll();
      loadRuns();
    },
    hide() {
      AU.visible = false;
      schedule();
    },
    // Settings changed what is on (applyMe): start or stop polling.
    featureChanged() {
      if (automationsOn()) { if (!AU.timer) poll(); } else { clearTimeout(AU.timer); AU.timer = null; AU.data = null; }
    },
    openRun(id) { openRun(id); },
    current: () => (AU.data && AU.data.current) || null,
    poll,
    openBuilder,
    _state: AU,
  };
})();
