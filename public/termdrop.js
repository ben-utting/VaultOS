'use strict';

// ========================================================================
// TermDrop (window.TermDrop): files dragged onto a terminal, or a screenshot pasted into one.
// The server saves them (POST /api/term/upload) and picks the folder from the terminal it holds:
// the card's data/ for a file, its screenshots/ for a pasted image, _inbox/ at the vault root for a
// terminal on no card. The saved paths are then typed at the prompt, not sent, so the agent in that
// terminal can use them: Claude Code turns a pasted image path into an attached image.
// A paste that carries text pastes the text as before (Excel cells carry a picture of themselves too).
// The pure helpers are exported for the tests; attach() is the DOM part, called by term.js.
// ========================================================================

(function (root, f) {
  if (typeof module === 'object' && module.exports) module.exports = f();
  else root.TermDrop = f();
})(typeof self !== 'undefined' ? self : this, function () {
  const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
  const pad = (n) => String(n).padStart(2, '0');

  // "screenshot-2026-12-17-143205.png", in local time. Two in the same second: the server numbers the second.
  function screenshotName(d, mime) {
    const ext = MIME_EXT[String(mime || '').toLowerCase()] || 'png';
    return `screenshot-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      + `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
  }

  // A path as the shell, and Claude Code's paste, read it: bare when plain, else single-quoted (as GNOME
  // Terminal types a dropped file), so nothing in a name is ever run.
  function quotePath(p) {
    if (/^[\w@%+=:,./-]+$/.test(p)) return p;
    return `'${String(p).replace(/[\r\n]/g, ' ').replace(/'/g, "'\\''")}'`;
  }
  const pastedLine = (paths) => paths.map(quotePath).join(' ') + ' ';

  // Chrome names a clipboard image "image.png"; Firefox gives it no name. A copied file keeps its own.
  const isScreenshot = (f) => /^image\//.test(f.type || '') && (!f.name || /^image\.\w+$/.test(f.name));

  // What a paste hands over for saving: nothing when it carries text, else its files.
  function clipboardUploads(dt, now) {
    if (!dt) return [];
    if (dt.getData && dt.getData('text/plain')) return [];
    const files = [];
    for (const it of dt.items || []) {
      if (it.kind !== 'file') continue;
      const f = it.getAsFile();
      if (f) files.push(f);
    }
    if (!files.length && dt.files) files.push(...dt.files);
    return files.map((f) => (isScreenshot(f)
      ? { file: f, name: screenshotName(now, f.type), kind: 'screenshot' }
      : { file: f, name: f.name, kind: 'file' }));
  }

  // What a drop hands over: its files, with any folders set aside (Files mode uploads a whole folder; a
  // terminal takes files). Must run inside the drop event: DataTransfer items empty once it returns.
  function dropItems(dt) {
    const items = [];
    const folders = [];
    const list = [...(dt.items || [])].filter((i) => i.kind === 'file');
    if (list.length) {
      for (const i of list) {
        const en = i.webkitGetAsEntry ? i.webkitGetAsEntry() : null;
        if (en && en.isDirectory) { folders.push(en.name); continue; }
        const f = i.getAsFile();
        if (f) items.push({ file: f, name: f.name, kind: 'file' });
      }
    } else {
      for (const f of dt.files || []) items.push({ file: f, name: f.name, kind: 'file' });
    }
    return { items, folders };
  }

  function hint(folder) {
    if (!folder) return 'Drop to save';
    return folder === '_inbox' ? 'Drop to save to _inbox (no card: vault inbox)' : `Drop to save to ${folder}`;
  }

  const base = (p) => String(p).split('/').pop();
  function resultLine(saved, failed) {
    const parts = [];
    if (saved.length) {
      const folder = saved[0].folder;
      parts.push(saved.length === 1 ? `Saved ${base(saved[0].path)} to ${folder}` : `Saved ${saved.length} files to ${folder}`);
      const renamed = saved.filter((r) => r.renamed).map((r) => base(r.path));
      if (renamed.length) parts.push(`${renamed.join(', ')} ${renamed.length === 1 ? 'was' : 'were'} renamed (name taken)`);
    }
    if (failed.length) parts.push(`Not saved: ${failed.slice(0, 2).join('; ')}${failed.length > 2 ? ` (+${failed.length - 2} more)` : ''}`);
    return parts.join(' · ');
  }

  // ---------- DOM ----------

  function put(id, item, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/term/upload?' + new URLSearchParams({ id, name: item.name, kind: item.kind }));
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* not JSON (a proxy's error page) */ }
        if (xhr.status === 200) return resolve(data);
        if (xhr.status === 401) return reject(new Error('signed out — reload VaultOS'));
        if (xhr.status === 413 && !data.error) data.error = 'Too large for the proxy in front of VaultOS';
        reject(new Error(data.error || `failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('network error'));
      xhr.send(item.file);
    });
  }

  const isFileDrag = (e) => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));

  // attach(container, { id, paste(text), flash(msg, bad, ms) }) → { contextPaste() }
  //   id     the terminal's id (the server knows its card)
  //   paste  types text at the prompt (term.paste: bracketed, so an agent reads it as a paste)
  //   flash  the pane's corner notice (term.js's copyFlash)
  function attach(container, { id, paste, flash }) {
    const doc = container.ownerDocument;
    let overlay = null;
    let hideTimer = 0;
    let target = null;     // { file, screenshot, at }
    let asking = null;
    let busy = false;

    function where() {
      if (target && Date.now() - target.at < 10000) return Promise.resolve(target);
      if (!asking) {
        asking = fetch('/api/term/drop-target?id=' + encodeURIComponent(id), { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => { target = j ? { ...j, at: Date.now() } : null; return target; }, () => null)
          .finally(() => { asking = null; });
      }
      return asking;
    }

    function showOverlay() {
      if (!overlay) {
        overlay = doc.createElement('div');
        overlay.className = 'term-drop';
        overlay.innerHTML = '<span class="term-drop-label"></span>';
        doc.body.appendChild(overlay);
      }
      const r = container.getBoundingClientRect();
      Object.assign(overlay.style, { top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px' });
      overlay.hidden = false;
      const label = overlay.firstChild;
      if (!label.textContent) label.textContent = hint(target && target.file);
      where().then((t) => { if (overlay && !overlay.hidden) label.textContent = hint(t && t.file); });
      // dragover repeats while the pointer stays; once it stops (left the pane, cancelled), the hint goes.
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideOverlay, 300);
    }
    function hideOverlay() {
      clearTimeout(hideTimer);
      if (overlay) { overlay.hidden = true; overlay.firstChild.textContent = ''; }
    }

    async function save(items, folders) {
      if (folders.length) flash(`Folders can't be dropped on a terminal — use Files to upload ${folders[0]}`, true, 4000);
      if (!items.length) return;
      if (busy) { flash('Still saving the last files — try again in a moment', true); return; }
      busy = true;
      const saved = [];
      const failed = [];
      try {
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const label = items.length > 1 ? `Saving ${i + 1}/${items.length}: ${it.name}` : `Saving ${it.name}`;
          flash(`${label} — 0%`, false, 60000);
          try {
            saved.push(await put(id, it, (f) => flash(`${label} — ${Math.round(f * 100)}%`, false, 60000)));
          } catch (err) {
            failed.push(`${it.name}: ${err.message}`);
          }
        }
      } finally {
        busy = false;
      }
      if (saved.length) paste(pastedLine(saved.map((r) => r.abs)));
      flash(resultLine(saved, failed), !saved.length, failed.length ? 6000 : 3000);
    }

    // Files from the desktop. Not stopped on the way in (dragenter/over), only taken on drop, so nothing
    // else on the page acts on the same drop.
    container.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { e.preventDefault(); showOverlay(); } });
    container.addEventListener('dragover', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      showOverlay();
    });
    container.addEventListener('drop', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      hideOverlay();
      const { items, folders } = dropItems(e.dataTransfer);
      save(items, folders);
    });

    // Ctrl+V. Capture, so it's seen before xterm's own paste handler on its textarea; a paste with text
    // is left alone and xterm pastes the text as always.
    container.addEventListener('paste', (e) => {
      const items = clipboardUploads(e.clipboardData, new Date());
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      save(items, []);
    }, true);

    // Right-click paste (secure context only; term.js decides). Resolves { text } for the caller to paste,
    // or { saved: true } once a clipboard image is being saved. A refused or missing read() falls back to text.
    async function contextPaste() {
      const cb = navigator.clipboard;
      if (cb.read) {
        try {
          const clips = await cb.read();
          for (const c of clips) if (c.types.includes('text/plain')) return { text: await (await c.getType('text/plain')).text() };
          for (const c of clips) {
            const type = c.types.find((t) => /^image\//.test(t));
            if (!type) continue;
            const blob = await c.getType(type);
            save([{ file: blob, name: screenshotName(new Date(), type), kind: 'screenshot' }], []);
            return { saved: true };
          }
          return { text: '' };
        } catch { /* permission refused, or a type the browser won't hand over: try plain text */ }
      }
      return { text: await cb.readText() };
    }

    return { contextPaste };
  }

  return { screenshotName, quotePath, pastedLine, clipboardUploads, dropItems, hint, resultLine, attach };
});
