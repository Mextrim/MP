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
    overlay = el('div', 'mp-log-backdrop'); overlay.hidden = true;
    const dialog = el('section', 'mp-log-dialog');
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'mpLogTitle');
    overlay.append(dialog); document.body.append(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', e => {
      if (overlay.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const buttons = [...dialog.querySelectorAll('button')];
        if (e.shiftKey && document.activeElement === buttons[0]) { e.preventDefault(); buttons.at(-1).focus(); }
        else if (!e.shiftKey && document.activeElement === buttons.at(-1)) { e.preventDefault(); buttons[0].focus(); }
      }
    });
  }
  function show(entries, heading = 'Журнал изменений') {
    mount(); lastFocus = document.activeElement;
    const dialog = overlay.firstElementChild; dialog.replaceChildren();
    const head = el('div', 'mp-log-head'), intro = el('div', 'mp-log-intro');
    const emblem = el('div', 'mp-log-emblem'); emblem.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4');
    svg.append(path); emblem.append(svg);
    const title = el('h2', '', heading); title.id = 'mpLogTitle';
    intro.append(el('div', 'mp-log-kicker', 'MP · MEX PLAYER'), title);
    const x = el('button', 'mp-log-close', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Закрыть'); x.onclick = close;
    head.append(emblem, intro, x); dialog.append(head);
    const scroll = el('div', 'mp-log-scroll');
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
      scroll.append(card);
    }
    dialog.append(scroll);
    const done = el('button', 'mp-log-done', 'Понятно'); done.type = 'button'; done.onclick = close;
    const footer = el('div', 'mp-log-footer'); footer.append(done);
    dialog.append(footer); overlay.hidden = false; x.focus();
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
