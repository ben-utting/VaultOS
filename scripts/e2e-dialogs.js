'use strict';
// Answers for a browser scenario: VaultOS's own questions (public/dialog.js) and the one the browser still asks itself
// (beforeunload). Every question is kept in `list` as { type: 'confirm' | 'prompt' | 'beforeunload', message }, message
// being the title and, after a blank line, the body. Set `answer` to 'accept' or 'dismiss', and `text` for a prompt.
//
//   const dialogs = await watchDialogs(page);   // before the page is opened, or on one that is open
let n = 0;
async function watchDialogs(page, { answer = 'accept', text = null } = {}) {
  const d = { list: [], answer, text };
  page.on('dialog', async (dlg) => {
    d.list.push({ type: dlg.type(), message: dlg.message() });
    if (d.answer === 'accept') await dlg.accept(); else await dlg.dismiss();
  });
  const name = `__e2eAsk${++n}`;
  await page.exposeFunction(name, (type, message) => {
    d.list.push({ type, message });
    return { ok: d.answer === 'accept', text: d.text };
  });
  const watch = (fn) => {
    document.addEventListener('toggle', async (e) => {
      const q = e.target;
      if (e.newState !== 'open' || !q.matches || !q.matches('dialog.dlg')) return;
      const input = q.querySelector('.dlg-field input');
      const said = [q.querySelector('.dlg-title'), q.querySelector('.dlg-body')].filter(Boolean).map((x) => x.textContent).join('\n\n');
      const a = await window[fn](input ? 'prompt' : 'confirm', said);
      if (a.ok && input && a.text != null) input.value = a.text;
      q.querySelector(a.ok ? '.dlg-acts button[type="submit"]' : '.dlg-acts button[type="button"]').click();
    }, true);
  };
  await page.evaluateOnNewDocument(watch, name);
  await page.evaluate(watch, name).catch(() => {});
  return d;
}
module.exports = { watchDialogs };
