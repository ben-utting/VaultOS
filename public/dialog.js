// VaultOS's own confirm and prompt, in place of the browser's: one <dialog> on top of everything, in the app's font and
// colours. The answer comes later, so a caller awaits it and then checks that what it asked about is still there.
//
//   Dialog.confirm({ title, body, confirm, cancel, danger })            → true | false
//   Dialog.ask({ ...confirm's, check })                                 → { ok, checked }   check: a tick box's label
//   Dialog.prompt({ title, body, label, value, confirm, select })       → the text | null    select: [from, to]
//
// The confirm button has the focus (a prompt: its text), so Enter agrees. Escape, a click outside and the phone's Back
// all mean Cancel. Two questions at once are asked one after the other. All text is set as text, never as HTML.
'use strict';
(function () {
  let dlg = null;      // the element, made on first use and kept
  let settle = null;   // resolves the question on screen
  let line = Promise.resolve();

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function build() {
    dlg = el('dialog', 'dlg');
    dlg.setAttribute('aria-labelledby', 'dlg-title');
    document.body.appendChild(dlg);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    // The browser may close it itself (Back, twice). The event comes late, when the next question may be up already.
    dlg.addEventListener('close', () => { if (!dlg.open) finish(null); });
    // A press that starts outside the card, not one that only ends there (text selected with the mouse).
    dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) { e.preventDefault(); finish(null); } });
  }

  function finish(answer) {
    if (!settle) return;
    const done = settle;
    settle = null;
    dlg.close();   // focus goes back to where it was
    done(answer);
  }

  function open({ title, body, confirm = 'OK', cancel = 'Cancel', danger = false, check, field }) {
    if (!dlg) build();
    const form = el('form', 'dlg-card');
    const h = el('h2', 'dlg-title', title);
    h.id = 'dlg-title';
    form.append(h);
    dlg.removeAttribute('aria-describedby');
    if (body) {
      const p = el('p', 'dlg-body', body);
      p.id = 'dlg-body';
      dlg.setAttribute('aria-describedby', 'dlg-body');
      form.append(p);
    }
    let input = null;
    if (field) {
      const label = el('label', 'dlg-field', field.label);
      input = el('input', 'su-input');
      input.type = 'text';
      input.value = field.value || '';
      input.autocomplete = 'off';
      input.spellcheck = false;
      label.append(input);
      form.append(label);
    }
    let tick = null;
    if (check) {
      const label = el('label', 'dlg-check');
      tick = el('input');
      tick.type = 'checkbox';
      label.append(tick, el('span', '', check));
      form.append(label);
    }
    const no = el('button', 'su-btn', cancel);
    no.type = 'button';
    const yes = el('button', `su-btn ${danger ? 'danger' : 'primary'}`, confirm);
    yes.type = 'submit';
    const acts = el('div', 'dlg-acts');
    acts.append(no, yes);
    form.append(acts);
    const answer = (ok) => finish({ ok, checked: !!tick && tick.checked, text: input ? input.value : '' });
    no.addEventListener('click', () => answer(false));
    form.addEventListener('submit', (e) => { e.preventDefault(); answer(true); });
    dlg.replaceChildren(form);
    dlg.showModal();
    if (input) {
      input.focus();
      const [from, to] = (field.select || [0, input.value.length]);
      input.setSelectionRange(from, to);
    } else yes.focus();
  }

  function ask(q) {
    const mine = line.then(() => new Promise((resolve) => { settle = resolve; open(q); }));
    line = mine.catch(() => {});
    return mine.then((a) => a || { ok: false, checked: false, text: null });
  }

  // While a question is up, keys are the question's: Escape cancels it and closes nothing behind it, and none of the
  // app's shortcuts run. First on window's capture phase because this file loads before the ones that listen there.
  window.addEventListener('keydown', (e) => {
    if (!settle) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { e.preventDefault(); finish(null); }
  }, true);

  window.Dialog = {
    ask,
    confirm: (q) => ask(q).then((a) => a.ok),
    prompt: ({ label, value, select, ...q }) => ask({ ...q, field: { label, value, select } }).then((a) => (a.ok ? a.text : null)),
    isOpen: () => !!settle,
  };
})();
