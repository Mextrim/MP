(() => {
  const records = new Map();
  let batchActive = false, cancelled = false, panel, list, status, stop;
  const endpoint = '/api/track_cache';
  function key(t) {
    if (!t || t.isRadio) return '';
    if (t.source === 'yandex') {
      const id = String(t.yandexId || '');
      return /^[0-9]{1,20}$/.test(id) ? 'ym_' + id : '';
    }
    const owner = String(t.owner_id ?? ''), id = String(t.id ?? '');
    return t.source === 'vk' && /^-?[0-9]{1,20}$/.test(owner) && /^[0-9]{1,20}$/.test(id)
      ? 'vk_' + owner + '_' + id : '';
  }
  function urlFor(t) {
    const k = key(t);
    if (!k || !records.has(k)) return '';
    return records.get(k).format === 'hls' ? endpoint + '/hls/' + encodeURIComponent(k) + '/index.m3u8' : endpoint + '/stream?key=' + encodeURIComponent(k);
  }
  async function request(path, data) {
    const response = await fetch(endpoint + path, data ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    } : {});
    const result = await response.json();
    if (!response.ok || !result.ok) throw Error(result.error || 'Ошибка кэша');
    return result;
  }
  function size(bytes) { return (Number(bytes || 0) / 1048576).toFixed(1) + ' МБ'; }
  function note(text) { if (status) status.textContent = text; }
  async function refresh() {
    const data = await request('');
    records.clear();
    for (const t of data.tracks || []) records.set(t.key, t);
    render();
  }
  function init() {
    if (panel) return;
    panel = document.createElement('dialog');
    panel.className = 'mp-track-cache-panel';
    panel.innerHTML = '<header><strong>Кэш устройства</strong><button type="button" class="btn-ghost cache-close" aria-label="Закрыть">×</button></header>' +
      '<p class="cache-status" role="status" aria-live="polite"></p><button class="btn-ghost cache-stop" type="button" hidden>Остановить загрузку</button><div class="cache-list"></div>';
    document.body.append(panel);
    list = panel.querySelector('.cache-list'); status = panel.querySelector('.cache-status');
    stop = panel.querySelector('.cache-stop');
    panel.querySelector('.cache-close').onclick = () => panel.close();
    stop.onclick = () => { cancelled = true; note('Останавливаем после текущего трека…'); };
    const style = document.createElement('style');
    style.textContent = '.mp-track-cache-panel{background:var(--bg-card,#202532);color:var(--text-primary,#fff);border:1px solid #53617a;border-radius:18px;width:min(560px,92vw);max-height:80vh;padding:18px;overflow:auto}.mp-track-cache-panel::backdrop{background:#0009}.mp-track-cache-panel header,.cache-item{display:flex;align-items:center;gap:8px;justify-content:space-between}.cache-item{padding:10px 0;border-bottom:1px solid #6674}.cache-item span{flex:1;overflow-wrap:anywhere}.cache-status{opacity:.8}.cache-stop[hidden]{display:none}';
    document.head.append(style);
  }
  function render() {
    if (!list) return;
    list.replaceChildren();
    for (const [k, t] of records) {
      const row = document.createElement('div'); row.className = 'cache-item';
      const label = document.createElement('span');
      label.textContent = [t.artist, t.title].filter(Boolean).join(' — ');
      const play = document.createElement('button'); play.className = 'btn-ghost'; play.textContent = 'Играть';
      play.onclick = () => {
        const tracks = [...records.values()].map(item => ({ ...item, id: item.source === 'yandex' ? 'ym-' + item.yandexId : item.id }));
        const track = tracks.find(item => key(item) === k);
        if (track) { panel.close(); playTrack(track, tracks); }
      };
      const remove = document.createElement('button'); remove.className = 'btn-ghost'; remove.textContent = 'Удалить';
      remove.onclick = async () => {
        if (!confirm('Удалить трек из кэша?')) return;
        try { await request('/remove', { key: k }); await refresh(); note('Трек удалён из кэша.'); }
        catch (e) { note(e.message); }
      };
      row.append(label, play, remove); list.append(row);
    }
    if (!batchActive) note('Треков: ' + records.size + ' · ' + size([...records.values()].reduce((n,t) => n + Number(t.size || 0), 0)));
  }
  function open() {
    init();
    if (!panel.open) panel.showModal();
    refresh().catch(e => note(e.message));
  }
  async function store(t) {
    const k = key(t);
    if (!k || records.has(k)) return;
    const quality = musicQualityPreference('yandex');
    const cover = /^https?:\/\//i.test(t.cover || '') ? String(t.cover).slice(0, 2048) : '';
    const saved = await request('', { key: k, title: t.title, artist: t.artist, album: t.album,
      duration: Number(t.duration) || 0, cover, albumId: t.yandexAlbumId || '',
      sourceUrl: t.source === 'vk' ? String(t.src || '') : '',
      quality });
    records.set(k, { ...t, key: k, format: saved.format || 'mp3', size: saved.size || 0 });
  }
  async function batch(tracks) {
    if (batchActive) { open(); return; }
    init(); batchActive = true; cancelled = false; stop.hidden = false;
    if (!panel.open) panel.showModal();
    let done = 0, failed = 0, firstError = '';
    try {
      const unique = [...new Map((tracks || []).filter(t => key(t)).map(t => [key(t), t])).values()];
      for (const t of unique) {
        if (cancelled) break;
        note('Сохранение ' + (done + 1) + ' из ' + unique.length + ' · ошибок: ' + failed);
        try { await store(t); } catch (e) { failed++; if (!firstError) firstError = e.message; }
        done++;
      }
      await refresh();
      note((cancelled ? 'Остановлено' : 'Готово') + ' · обработано ' + done + ' из ' + unique.length + ' · ошибок: ' + failed + (firstError ? ' · ' + firstError : ''));
    } catch (e) { note(e.message); }
    finally { batchActive = false; stop.hidden = true; }
  }
  async function save(t) { return batch([t]); }
  async function cacheYandex() {
    if (batchActive) { open(); return; }
    const seq = yandexLibrarySeq;
    while (yandexLibraryOffset >= 0 && seq === yandexLibrarySeq) {
      const before = yandexLibraryOffset;
      await loadMoreYandexLibrary(seq);
      if (yandexLibraryOffset === before) { showToast('Не удалось загрузить всю коллекцию'); return; }
    }
    if (seq === yandexLibrarySeq) return batch(yandexLibrary);
  }
  window.MPTrackCache = { key, urlFor, open, save, batch, cacheVk: () => batch(myMusicTracks),
    cacheYandex, cacheYandexCollection: () => batch(yandexCollectionTracks) };
  refresh().catch(() => {});
})();
