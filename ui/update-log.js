// Shared, offline-capable release history for the player and the web app.
(() => {
  function parseNotes(body) {
    const sections = [];
    let section = null;
    for (const raw of String(body || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || /^Android-(Package|Asset|Version):/i.test(line) || line.startsWith('```')) continue;
      if (/^#{1,6}\s/.test(line)) {
        const title = line.replace(/^#{1,6}\s+/, '').trim();
        if (/^(изменения|changes|release notes)(\s+в?\s*v?[\d.]+)?$/i.test(title)) continue;
        section = { title, items: [] }; sections.push(section);
      } else {
        const item = line.replace(/^[-*+]\s+|^\d+\.\s+/, '').replace(/\*\*/g, '');
        if (!section) { section = { title: 'Изменения', items: [] }; sections.push(section); }
        section.items.push(item);
      }
    }
    return sections.filter(s => s.items.length);
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { parseNotes }; return; }
  let history = [], pending = null, overlay, lastFocus;
  const get = key => { try { return localStorage.getItem(key); } catch (_) { return null; } };
  const put = (key, value) => { try { localStorage.setItem(key, value); } catch (_) {} };
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function close() {
    if (!overlay) return;
    overlay.hidden = true;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  }
  function mount() {
    if (overlay) return;
    const style = el('style');
    style.textContent = `
      .mp-log-backdrop[hidden]{display:none!important}
      .mp-log-backdrop{position:fixed;inset:0;z-index:110000;display:grid;place-items:center;background:#080b16ad;padding:16px;box-sizing:border-box}
      .mp-log-dialog{width:min(520px,100%);max-height:min(82vh,760px);overflow:auto;background:var(--bg-secondary,#191d2b);color:var(--text-primary,#f3f5ff);border:1px solid #7985b34d;border-radius:22px;box-shadow:0 24px 80px #0007;padding:22px;box-sizing:border-box;font:inherit}
      .mp-log-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
      .mp-log-kicker{font-size:11px;letter-spacing:.14em;font-weight:800;color:#8aaaff;text-transform:uppercase}
      .mp-log-dialog h2{font-size:25px;margin:6px 0 12px;color:inherit}
      .mp-log-dialog h3{font-size:15px;margin:16px 0 6px;color:inherit}
      .mp-log-dialog ul{padding-left:20px;margin:6px 0;line-height:1.55}
      .mp-log-dialog li{margin:4px 0}
      .mp-log-version{border:1px solid #8794c43d;border-radius:15px;padding:14px;margin:10px 0;background:#7789d00d}
      .mp-log-version strong{font-size:17px}
      .mp-log-dialog button,.mp-log-trigger{cursor:pointer;border:1px solid #8794c45c;border-radius:10px;background:#7789d025;color:inherit;padding:9px 13px;font:inherit}
      .mp-log-dialog .mp-log-done{background:#526def;color:white;border:0;margin-top:12px;width:100%;font-weight:700}
      .mp-log-trigger{display:inline-flex;align-items:center;gap:6px;margin:4px 0}
    `;
    document.head.append(style);
    overlay = el('div', 'mp-log-backdrop'); overlay.hidden = true;
    const dialog = el('section', 'mp-log-dialog');
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Журнал изменений');
    overlay.append(dialog); document.body.append(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', e => { if (!overlay.hidden && e.key === 'Escape') close(); });
  }
  function show(entries, heading = 'Журнал изменений') {
    mount(); lastFocus = document.activeElement;
    const dialog = overlay.firstElementChild; dialog.replaceChildren();
    const head = el('div', 'mp-log-head'), intro = el('div');
    intro.append(el('div', 'mp-log-kicker', 'MP · MEX PLAYER'), el('h2', '', heading));
    const x = el('button', '', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Закрыть'); x.onclick = close;
    head.append(intro, x); dialog.append(head);
    for (const entry of entries) {
      const card = el('article', 'mp-log-version');
      card.append(el('strong', '', 'v' + entry.version));
      const sections = entry.sections || [];
      if (!sections.length) card.append(el('p', '', 'Описание изменений не опубликовано.'));
      for (const s of sections) {
        card.append(el('h3', '', s.title));
        const list = el('ul');
        for (const item of s.items || []) list.append(el('li', '', item));
        card.append(list);
      }
      dialog.append(card);
    }
    const done = el('button', 'mp-log-done', 'Понятно'); done.type = 'button'; done.onclick = close;
    dialog.append(done); overlay.hidden = false; x.focus();
  }
  function available(data) {
    const version = String(data?.latest_version || '').replace(/^v/i, '');
    if (!version) return;
    const bundled = history.find(e => e.version === version);
    pending = bundled || { version, sections: parseNotes(data.notes) };
    if (get('mp_log_available') !== version) {
      put('mp_log_available', version);
      show([pending], 'Доступно обновление');
    }
  }
  async function webReady() {
    try {
      const response = await fetch('./changelog.json?latest=1', { cache: 'no-store' });
      if (!response.ok) return;
      const entries = await response.json();
      if (Array.isArray(entries) && entries[0]) available({ latest_version: entries[0].version,
        notes: entries[0].sections.map(s => '## ' + s.title + '\n' + s.items.map(i => '- ' + i).join('\n')).join('\n') });
    } catch (_) {}
  }
  async function init() {
    mount();
    if (typeof window.checkForAppUpdates === 'function') {
      const check = window.checkForAppUpdates;
      window.checkForAppUpdates = async (...args) => {
        const result = await check(...args);
        if (typeof latestUpdateInfo !== 'undefined' && latestUpdateInfo?.has_update)
          available(latestUpdateInfo);
        return result;
      };
    }
    const anchor = document.querySelector('#updateSettingsCard, #webUpdateSection');
    const addTrigger = () => {
      const target = document.querySelector('#updateSettingsCard, #webUpdateSection');
      if (!target || target.querySelector('.mp-log-trigger')) return;
      const actions = target.querySelector('.update-actions');
      const b = el('button', 'mp-log-trigger'); b.type = 'button';
      if (actions) {
        const icon = el('i', 'fa-solid fa-clock-rotate-left');
        icon.setAttribute('aria-hidden', 'true');
        b.append(icon, el('span', '', 'История изменений'));
      } else b.textContent = 'История изменений';
      b.onclick = () => show(pending ? [pending, ...history.filter(e => e.version !== pending.version)] : history);
      (actions || target).append(b);
    };
    addTrigger();
    new MutationObserver(addTrigger).observe(document.body, { childList: true, subtree: true });
    try {
      const response = await fetch('./changelog.json');
      if (!response.ok) return;
      const data = await response.json();
      if (!Array.isArray(data)) return;
      history = data;
      const latest = history[0];
      if (latest && get('mp_log_installed') !== latest.version) {
        put('mp_log_installed', latest.version);
        show([latest], 'Что нового');
      }
    } catch (_) {}
  }
  window.MPUpdateLog = { available, webReady, showHistory: () => show(history), parseNotes };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
