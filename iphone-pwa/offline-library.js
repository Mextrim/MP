// Only files explicitly selected by the user enter this device library.
(() => {
  const records = new Map(), urls = new Map();
  const MAX = 50 * 1024 * 1024;
  const key = t => {
    if (!t) return '';
    const source = t.source;
    if (source === 'yandex') return (t.yandexId || t.id) ? 'ym:' + String(t.yandexId || t.id) : '';
    if (source === 'vk' && (t.owner_id || t.owner)) return 'vk:' + (t.owner_id || t.owner) + ':' + String(t.id || t.remote_id || '');
    return '';
  };
  const db = new Promise((resolve, reject) => {
    const request = indexedDB.open('mp-device-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function transaction(mode, action) {
    const database = await db;
    return new Promise((resolve, reject) => {
      const tx = database.transaction('tracks', mode);
      const request = action(tx.objectStore('tracks'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const ready = transaction('readonly', store => store.getAll()).then(items => {
    for (const item of items) records.set(item.key, item);
  }).catch(() => {});
  function urlFor(t) {
    const id = key(t), item = records.get(id);
    if (!item) return '';
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(item.file));
    return urls.get(id);
  }
  function current() {
    if (typeof currentTrack !== 'undefined' && currentTrack) return currentTrack;
    if (typeof state !== 'undefined') {
      if (state.currentType === 'vk') return { ...state.vkQueue[state.vkQueueIndex], source: 'vk' };
      if (state.currentType === 'yandex') return { ...state.ymQueue[state.ymQueueIndex], source: 'yandex' };
    }
    return null;
  }
  function message(text) { status.textContent = text; }
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.mp3,audio/mpeg'; input.hidden = true;
  document.body.append(input);
  let target = null;
  function choose(track = null) {
    target = track && key(track) ? { key: key(track), title: track.title, artist: track.artist } : null;
    input.value = '';
    input.click();
  }
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > MAX || file.size < 4 || !/\.mp3$/i.test(file.name)) throw Error('Выберите MP3 размером до 50 МБ.');
      const h = new Uint8Array(await file.slice(0, 3).arrayBuffer());
      if (!(h[0] === 73 && h[1] === 68 && h[2] === 51) && !(h[0] === 255 && (h[1] & 224) === 224))
        throw Error('Файл не похож на MP3.');
      const item = { key: target?.key || 'file:' + crypto.randomUUID(), file,
        title: target?.title || file.name.replace(/\.mp3$/i, ''), artist: target?.artist || '', name: file.name };
      await transaction('readwrite', store => store.put(item));
      if (urls.has(item.key)) { URL.revokeObjectURL(urls.get(item.key)); urls.delete(item.key); }
      records.set(item.key, item);
      render(); open(); message('MP3 сохранён на устройстве.');
    } catch (e) { open(); message(e.message || 'Не удалось сохранить файл. Проверьте свободное место.'); }
    finally { target = null; }
  };
  const overlay = document.createElement('div');
  overlay.className = 'mp-offline-overlay'; overlay.hidden = true;
  overlay.innerHTML = '<section class="mp-offline-panel" role="dialog" aria-modal="true" aria-label="Музыка на устройстве">' +
    '<header><strong>Музыка на устройстве</strong><button type="button" class="mp-offline-close" aria-label="Закрыть">×</button></header>' +
    '<p>Добавьте свой MP3 или привяжите его к текущему треку VK или Яндекса.</p>' +
    '<div class="mp-offline-actions"><button type="button" class="mp-offline-import">Добавить MP3</button>' +
    '<button type="button" class="mp-offline-link">Привязать к треку</button></div>' +
    '<p class="mp-offline-status" role="status"></p><audio controls hidden></audio><div class="mp-offline-list"></div></section>';
  document.body.append(overlay);
  const status = overlay.querySelector('.mp-offline-status'), player = overlay.querySelector('audio');
  const list = overlay.querySelector('.mp-offline-list');
  function close() { player.pause(); player.removeAttribute('src'); player.load(); overlay.hidden = true; }
  function open() { overlay.hidden = false; render(); }
  function render() {
    list.replaceChildren();
    for (const item of records.values()) {
      const row = document.createElement('div'); row.className = 'mp-offline-item';
      const label = document.createElement('span'); label.textContent = [item.artist, item.title].filter(Boolean).join(' — ');
      row.append(label);
      const button = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = fn; row.append(b); };
      button('Слушать', () => {
        document.querySelectorAll('audio').forEach(a => { if (a !== player) a.pause(); });
        if (!urls.has(item.key)) urls.set(item.key, URL.createObjectURL(item.file));
        player.src = urls.get(item.key); player.hidden = false;
        player.play().catch(() => message('Нажмите воспроизведение в плеере.'));
      });
      button('Экспорт MP3', () => exportFile(item).catch(() => message('Не удалось сохранить MP3.')));
      button('Удалить', async () => {
        if (!confirm('Удалить этот MP3 с устройства?')) return;
        try {
          await transaction('readwrite', store => store.delete(item.key));
          if (player.src === urls.get(item.key)) { player.pause(); player.removeAttribute('src'); }
          if (urls.has(item.key)) URL.revokeObjectURL(urls.get(item.key));
          urls.delete(item.key); records.delete(item.key); render(); message('Файл удалён.');
        } catch { message('Не удалось удалить файл.'); }
      });
      list.append(row);
    }
  }
  async function exportFile(item) {
    const name = (item.name || 'track.mp3').replace(/[\\/:*?"<>|]/g, '_');
    if (window.MexAndroid?.saveOfflineMp3) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject; reader.readAsDataURL(item.file);
      });
      window.MexAndroid.saveOfflineMp3(name, data); return;
    }
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: name });
        const out = await handle.createWritable(); await out.write(item.file); await out.close(); return;
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (!['SecurityError', 'NotAllowedError', 'NotSupportedError'].includes(e.name)) throw e;
      }
    }
    const url = URL.createObjectURL(item.file), a = document.createElement('a');
    a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  overlay.querySelector('.mp-offline-close').onclick = close;
  overlay.querySelector('.mp-offline-import').onclick = () => choose();
  overlay.querySelector('.mp-offline-link').onclick = () => {
    const track = current();
    if (!key(track)) { message('Сначала включите трек VK или Яндекс Музыки.'); return; }
    choose(track);
  };
  const launcher = document.createElement('button');
  launcher.type = 'button'; launcher.className = 'mp-offline-launch'; launcher.textContent = 'Офлайн';
  launcher.onclick = open;
  const anchor = document.querySelector('#btnDownloadCurrent, #playButton');
  if (anchor) anchor.insertAdjacentElement('afterend', launcher);
  else document.body.prepend(launcher);
  const style = document.createElement('style');
  style.textContent = '.mp-offline-overlay[hidden]{display:none!important}.mp-offline-overlay{position:fixed;inset:0;z-index:100000;background:#0009;display:grid;place-items:center;padding:12px}.mp-offline-panel{background:#202532;color:#fff;border:1px solid #495269;border-radius:18px;padding:18px;width:min(620px,96vw);max-height:85vh;overflow:auto;box-sizing:border-box}.mp-offline-panel header,.mp-offline-actions,.mp-offline-item{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.mp-offline-panel header{justify-content:space-between;font-size:19px}.mp-offline-panel button,.mp-offline-launch{background:#30425a;color:white;border:1px solid #536783;border-radius:9px;padding:7px 10px;cursor:pointer}.mp-offline-item{padding:10px 0;border-bottom:1px solid #465063}.mp-offline-item span{flex:1;min-width:120px}.mp-offline-panel audio{width:100%;margin-top:8px}.mp-offline-status{color:#b8d7ff}';
  document.head.append(style);
  window.MPOffline = { key, urlFor, ready };
  function addTrackAction(row) {
    const track = row._track, actions = row.querySelector('.track-actions');
    if (!key(track) || !actions || actions.querySelector('.mp-offline-link')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'track-act-btn mp-offline-link';
    button.title = 'Привязать свой MP3'; button.setAttribute('aria-label', button.title);
    button.textContent = '⊕';
    button.onclick = event => { event.stopPropagation(); choose(track); };
    actions.append(button);
  }
  document.querySelectorAll('.track-row').forEach(addTrackAction);
  new MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches('.track-row')) addTrackAction(node);
      node.querySelectorAll('.track-row').forEach(addTrackAction);
    }
  }).observe(document.body, { childList: true, subtree: true });
  if (typeof window.getEffectiveTrackSrc === 'function') {
    const original = window.getEffectiveTrackSrc;
    window.getEffectiveTrackSrc = track => urlFor(track) || original(track);
  }
})();
