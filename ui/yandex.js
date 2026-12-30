// Yandex Music uses the local Rust API. OAuth credentials stay on the backend.
let yandexConnected = false;
let yandexLikedIds = new Set();
let yandexLibrary = [];
let yandexSearchTimer;
let yandexSearchSeq = 0;
let yandexLibrarySeq = 0;
let yandexLibraryOffset = -1;
let yandexLibraryLoading = false;
let yandexLibraryPending = null;
let yandexLibraryTotal = null;
let yandexLoginSeq = 0;
let yandexLoginTimer;
let yandexResumeLogin = null;
let yandexVerificationUrl = "";
let yandexCollections = [];
let yandexCollectionsSeq = 0;
let yandexDetailSeq = 0;
let yandexActiveCollection = null;
let yandexCollectionTracks = [];

async function yandexRequest(path, body) {
  let response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    response = await fetch(`${LOCAL_API_BASE}/api/yandex/${path}`, body === undefined
      ? { cache: 'no-store', signal: controller.signal }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
    if (!response.ok) throw new Error('network');
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || 'api_error');
    return data;
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) throw new Error('network');
    throw error;
  } finally { clearTimeout(timeout); }
}

function yandexError(error) {
  return ({
    auth_required: 'Подключите аккаунт Яндекс Музыки или проверьте токен.',
    invalid_token: 'Введите корректный OAuth-токен.',
    network: 'Не удалось соединиться с Яндекс Музыкой.',
    legal_restriction: 'Яндекс ограничил доступ к коллекции (HTTP 451). Вход сохранён. Проверьте доступность сервиса в вашем регионе и повторите загрузку.',
    rate_limited: 'Яндекс ограничил частоту запросов. Повторите позже.',
    service_unavailable: 'Яндекс временно недоступен. Повторите позже.',
    api_error: 'Яндекс отклонил запрос. Повторите загрузку.',
    storage: 'Не удалось сохранить данные аккаунта.',
    invalid_response: 'Яндекс вернул неожиданный ответ. Повторите загрузку.',
    expired_token: 'Код истёк. Начните вход заново.',
    access_denied: 'Яндекс отказал в доступе. Проверьте аккаунт и при необходимости подключите его заново.',
    open_failed: 'Не удалось открыть браузер.',
    oauth_error: 'Яндекс не смог выполнить вход. Попробуйте ещё раз.'
  })[error.message] || 'Яндекс Музыка не ответила на запрос. Попробуйте ещё раз.';
}

function resetYandexLogin() {
  clearTimeout(yandexLoginTimer);
  yandexResumeLogin = null;
  document.getElementById('yandexDevicePanel').style.display = 'none';
  document.getElementById('yandexLoginBtn').disabled = false;
}

async function openYandexLogin() {
  try {
    if (window.MexAndroid && window.MexAndroid.openExternalUrl && yandexVerificationUrl) {
      window.MexAndroid.openExternalUrl(yandexVerificationUrl);
      return;
    }
    await yandexRequest('device/open', {});
  }
  catch (error) { showToast(yandexError(error), 'fa-solid fa-triangle-exclamation'); }
}

async function copyYandexCode() {
  const code = document.getElementById('yandexDeviceCode').textContent.trim();
  if (!code) return;
  try {
    if (!navigator.clipboard) throw new Error('clipboard');
    await navigator.clipboard.writeText(code);
  } catch (_) {
    const field = document.createElement('textarea');
    field.value = code;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) { showToast('Не удалось скопировать код. Введите его вручную.'); return; }
  }
  showToast('Код скопирован');
}

async function cancelYandexLogin() {
  ++yandexLoginSeq;
  resetYandexLogin();
  document.getElementById('yandexMessage').textContent = 'Вход отменён.';
  try { await yandexRequest('device/cancel', {}); } catch (_) {}
}

async function startYandexLogin() {
  const seq = ++yandexLoginSeq;
  const message = document.getElementById('yandexMessage');
  document.getElementById('yandexLoginBtn').disabled = true;
  message.textContent = 'Запрашиваем код у Яндекса…';
  try {
    const data = await yandexRequest('device/start', {});
    if (seq !== yandexLoginSeq) return;
    yandexVerificationUrl = data.verificationUrl || '';
    document.getElementById('yandexDeviceCode').textContent = data.userCode;
    document.getElementById('yandexDevicePanel').style.display = '';
    message.textContent = 'Ожидаем подтверждения в браузере…';
    const deadline = Date.now() + data.expiresIn * 1000;
    let interval = data.interval;
    let polling = false;
    const poll = async () => {
      if (seq !== yandexLoginSeq || polling) return;
      if (Date.now() >= deadline) {
        resetYandexLogin();
        message.textContent = yandexError(new Error('expired_token'));
        return;
      }
      polling = true;
      try {
        const result = await yandexRequest('device/poll', {});
        if (seq !== yandexLoginSeq) return;
        if (result.pending) {
          if (result.interval) interval = result.interval;
          yandexLoginTimer = setTimeout(poll, interval * 1000);
          return;
        }
        resetYandexLogin();
        setYandexAccount(true, result.name);
        await loadYandexLibrary();
      } catch (error) {
        if (seq !== yandexLoginSeq) return;
        if (error.message === 'network' && Date.now() < deadline) {
          message.textContent = 'Нет связи с Яндексом. Повторяем запрос…';
          yandexLoginTimer = setTimeout(poll, interval * 1000);
          return;
        }
        resetYandexLogin();
        message.textContent = yandexError(error);
      } finally { polling = false; }
    };
    yandexResumeLogin = poll;
    yandexLoginTimer = setTimeout(poll, interval * 1000);
    await openYandexLogin();
  } catch (error) {
    if (seq !== yandexLoginSeq) return;
    resetYandexLogin();
    message.textContent = yandexError(error);
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && yandexResumeLogin) {
    clearTimeout(yandexLoginTimer);
    yandexLoginTimer = setTimeout(yandexResumeLogin, 0);
  }
});

function mapYandexTrack(track) {
  const title = track.title || 'Без названия';
  const artist = track.artist || 'Неизвестный исполнитель';
  return { ...track, title, artist, source: 'yandex',
    src: `${LOCAL_API_BASE}/api/yandex/stream?id=${encodeURIComponent(track.yandexId)}&album=${encodeURIComponent(track.yandexAlbumId || '')}`,
    cover: track.cover || getFallbackCover(title, artist) };
}

function setYandexAccount(connected, name = '') {
  yandexConnected = connected;
  document.getElementById('yandexAuth').style.display = connected ? 'none' : '';
  document.getElementById('yandexAccount').style.display = connected ? 'flex' : 'none';
  document.getElementById('yandexAccountName').textContent = connected ? `Аккаунт · ${name}` : '';
  document.getElementById('yandexCollectionControls').hidden = !connected;
  document.getElementById('yandexLibraryHeading').hidden = !connected;
  if (!connected) {
    ++yandexCollectionsSeq;
    ++yandexDetailSeq;
    yandexCollections = [];
    closeYandexCollection();
    document.getElementById('yandexCollectionsSection').style.display = 'none';
    document.getElementById('yandexCollectionsRow').innerHTML = '';
  }
}

async function loadYandexCollections() {
  const seq = ++yandexCollectionsSeq;
  const section = document.getElementById('yandexCollectionsSection');
  const status = document.getElementById('yandexCollectionsStatus');
  section.style.display = 'block';
  status.textContent = 'Загружаем альбомы и плейлисты…';
  try {
    const data = await yandexRequest('collections');
    if (seq !== yandexCollectionsSeq || !yandexConnected) return;
    if (!Array.isArray(data.collections)) throw new Error('invalid_response');
    yandexCollections = data.collections;
    renderYandexCollections();
    status.textContent = data.partial ? 'Часть коллекции недоступна. Попробуйте обновить список.'
      : yandexCollections.length ? '' : 'В коллекции пока нет альбомов и плейлистов.';
  } catch (error) {
    if (seq === yandexCollectionsSeq) status.textContent = yandexError(error);
  }
}

function renderYandexCollections() {
  const row = document.getElementById('yandexCollectionsRow');
  row.replaceChildren();
  document.getElementById('yandexCollectionsCount').textContent = String(yandexCollections.length);
  for (const item of yandexCollections) {
    const card = document.createElement('div');
    card.className = 'vk-pl-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', item.title);
    const cover = document.createElement('div');
    cover.className = 'vk-pl-cover-wrap';
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = item.cover || getFallbackCover(item.title, item.artist || 'Яндекс Музыка');
    image.onerror = () => { image.onerror = null; image.src = getFallbackCover(item.title, item.artist || 'Яндекс Музыка'); };
    const badge = document.createElement('span');
    badge.className = 'vk-pl-type';
    badge.textContent = item.type === 'album' ? 'АЛЬБОМ' : 'ПЛЕЙЛИСТ';
    const play = document.createElement('div');
    play.className = 'vk-pl-play';
    play.innerHTML = '<i class="fa-solid fa-play"></i>';
    cover.append(image, badge, play);
    const title = document.createElement('div');
    title.className = 'vk-pl-title';
    title.textContent = item.title;
    const sub = document.createElement('div');
    sub.className = 'vk-pl-sub';
    sub.textContent = [item.artist, item.year || '', item.count ? item.count + ' тр.' : ''].filter(Boolean).join(' · ')
      || (item.type === 'album' ? 'Альбом' : 'Плейлист');
    card.append(cover, title, sub);
    card.addEventListener('click', event => openYandexCollection(item, !!event.target.closest('.vk-pl-play')));
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openYandexCollection(item); }
    });
    row.appendChild(card);
  }
}

function scrollYandexCollections(direction) {
  document.getElementById('yandexCollectionsRow').scrollBy({ left: direction * 360, behavior: 'smooth' });
}

async function openYandexCollection(item, autoplay = false) {
  const seq = ++yandexDetailSeq;
  yandexActiveCollection = item;
  yandexCollectionTracks = [];
  document.getElementById('yandexCollectionsSection').style.display = 'none';
  document.getElementById('yandexLibraryArea').style.display = 'none';
  document.getElementById('yandexCollectionControls').hidden = true;
  document.getElementById('yandexCollectionDetail').style.display = 'flex';
  const list = document.getElementById('yandexCollectionTracks');
  list.style.display = '';
  list.textContent = 'Загружаем треки…';
  document.getElementById('yandexDetailTitle').textContent = item.title;
  document.getElementById('yandexDetailSub').textContent = item.artist || (item.type === 'album' ? 'Альбом' : 'Плейлист');
  document.getElementById('yandexDetailCover').src = item.cover || getFallbackCover(item.title, item.artist || 'Яндекс Музыка');
  const params = new URLSearchParams({ type: item.type, id: item.id || '', owner: item.owner || '', uuid: item.uuid || '' });
  try {
    const data = await yandexRequest('collection?' + params);
    if (seq !== yandexDetailSeq) return;
    if (!Array.isArray(data.tracks)) throw new Error('invalid_response');
    yandexCollectionTracks = data.tracks.map(mapYandexTrack);
    renderTrackList(yandexCollectionTracks, 'yandexCollectionTracks');
    document.getElementById('yandexDetailSub').textContent += ' · ' + yandexCollectionTracks.length + ' тр.';
    if (autoplay) playYandexCollection(false);
  } catch (error) {
    if (seq === yandexDetailSeq) {
      list.replaceChildren();
      const message = document.createElement('p');
      message.textContent = yandexError(error);
      const retry = document.createElement('button');
      retry.className = 'btn-ghost';
      retry.textContent = 'Повторить';
      retry.onclick = () => openYandexCollection(item, autoplay);
      list.append(message, retry);
    }
  }
}

function closeYandexCollection() {
  ++yandexDetailSeq;
  yandexActiveCollection = null;
  yandexCollectionTracks = [];
  document.getElementById('yandexCollectionDetail').style.display = 'none';
  document.getElementById('yandexCollectionTracks').style.display = 'none';
  document.getElementById('yandexLibraryArea').style.display = '';
  document.getElementById('yandexCollectionsSection').style.display = yandexConnected ? 'block' : 'none';
  document.getElementById('yandexCollectionControls').hidden = !yandexConnected;
}

function playYandexCollection(shuffled = false) {
  if (!yandexCollectionTracks.length) { showToast('Треки ещё не загружены'); return; }
  if (shuffled !== isShuffle) toggleShuffle(true);
  const first = shuffled ? yandexCollectionTracks[Math.floor(Math.random() * yandexCollectionTracks.length)] : yandexCollectionTracks[0];
  playTrack(first, yandexCollectionTracks);
}

function playYandexLibrary(shuffled = false) {
  const tracks = yandexLibrary.filter(isTrackPlayable);
  if (!tracks.length) {
    showToast('Сначала загрузите треки коллекции', 'fa-solid fa-music');
    return;
  }
  if (shuffled && !isShuffle) toggleShuffle(true);
  if (!shuffled && isShuffle) toggleShuffle(true);
  const first = shuffled ? tracks[Math.floor(Math.random() * tracks.length)] : tracks[0];
  playTrack(first, yandexLibrary);
}

async function openYandexView() {
  const message = document.getElementById('yandexMessage');
  try {
    const data = await yandexRequest('session');
    setYandexAccount(data.connected, data.name);
    if (data.connected) await loadYandexLibrary();
    else {
      message.textContent = 'Для загрузки коллекции и воспроизведения подключите аккаунт.';
      document.getElementById('yandexLibraryList').innerHTML = '';
    }
  } catch (error) { message.textContent = yandexError(error); }
}

async function loadYandexLibrary() {
  if (yandexConnected) {
    closeYandexCollection();
    loadYandexCollections();
  }
  const seq = ++yandexLibrarySeq;
  yandexLibrary = [];
  yandexLikedIds.clear();
  yandexLibraryOffset = 0;
  yandexLibraryLoading = false;
  yandexLibraryTotal = null;
  document.getElementById('yandexLibraryList').innerHTML = '';
  document.getElementById('yandexLibraryCount').textContent = '';
  await loadMoreYandexLibrary(seq);
}

function loadMoreYandexLibrary(seq = yandexLibrarySeq) {
  if (yandexLibraryPending && yandexLibraryPending.seq === seq) return yandexLibraryPending.promise;
  const pending = { seq, promise: null };
  pending.promise = fetchMoreYandexLibrary(seq).finally(() => {
    if (yandexLibraryPending === pending) yandexLibraryPending = null;
  });
  yandexLibraryPending = pending;
  return pending.promise;
}

async function fetchMoreYandexLibrary(seq) {
  if (yandexLibraryLoading || yandexLibraryOffset < 0) return;
  yandexLibraryLoading = true;
  const message = document.getElementById('yandexMessage');
  const more = document.getElementById('yandexMoreButton');
  const offset = yandexLibraryOffset;
  more.disabled = true;
  message.textContent = offset ? 'Загружаем ещё треки…' : 'Загружаем коллекцию…';
  try {
    const data = await yandexRequest('library?offset=' + offset);
    if (seq !== yandexLibrarySeq) return;
    if (!Array.isArray(data.tracks)) throw new Error('invalid_response');
    const previousLength = yandexLibrary.length;
    for (const track of data.tracks.map(mapYandexTrack)) {
      if (!yandexLikedIds.has(track.yandexId)) {
        yandexLikedIds.add(track.yandexId);
        yandexLibrary.push(track);
      }
    }
    // Restore panel navigation for a track remembered across app restarts.
    if (typeof currentTrack !== 'undefined' && currentTrack && currentTrack.source === 'yandex' && !currentPlaylist.length) {
      const index = yandexLibrary.findIndex(t => t.yandexId === currentTrack.yandexId);
      if (index >= 0) {
        currentPlaylist = yandexLibrary;
        currentIndex = index;
      }
    }
    yandexLibraryOffset = Number.isInteger(data.nextOffset) && data.nextOffset > offset ? data.nextOffset : -1;
    renderTrackList(yandexLibrary, 'yandexLibraryList', previousLength);
    if (Number.isInteger(data.total)) yandexLibraryTotal = data.total;
    document.getElementById('yandexLibraryCount').textContent = String(yandexLibraryTotal ?? yandexLibrary.length);
    message.textContent = yandexLibrary.length
      ? `Загружено треков: ${yandexLibrary.length}${Number.isInteger(data.total) ? ' из ' + data.total : ''}`
      : 'В коллекции пока нет треков.';
  } catch (error) {
    if (seq === yandexLibrarySeq) {
      message.textContent = yandexError(error);
      if (error.message === 'auth_required') {
        setYandexAccount(false);
        yandexLibraryOffset = -1;
      }
    }
  } finally {
    if (seq === yandexLibrarySeq) {
      yandexLibraryLoading = false;
      more.disabled = false;
      more.hidden = yandexLibraryOffset < 0;
      more.textContent = offset === 0 ? 'Повторить загрузку' : 'Загрузить ещё';
      if (yandexLibrary.length) more.textContent = 'Загрузить ещё';
    }
  }
}

document.getElementById('yandexMoreButton').addEventListener('click', () => loadMoreYandexLibrary());

async function disconnectYandex() {
  try {
    await yandexRequest('disconnect', {});
    ++yandexLibrarySeq;
    yandexLibraryOffset = -1;
    yandexLibraryLoading = false;
    document.getElementById('yandexMoreButton').hidden = true;
    yandexLibrary = [];
    yandexLibraryTotal = null;
    yandexLikedIds.clear();
    setYandexAccount(false);
    document.getElementById('yandexLibraryList').innerHTML = '';
    document.getElementById('yandexMessage').textContent = 'Аккаунт отключён.';
  } catch (error) { showToast(yandexError(error), 'fa-solid fa-triangle-exclamation'); }
}

function updateYandexLikeButton(button, track) {
  const liked = yandexLikedIds.has(track.yandexId);
  button.classList.toggle('liked', liked);
  button.title = liked ? 'Убрать из коллекции Яндекс Музыки' : 'Добавить в коллекцию Яндекс Музыки';
}

async function toggleYandexLike(event, track, button) {
  event.stopPropagation();
  if (!yandexConnected) {
    switchTab('yandex');
    return;
  }
  const liked = !yandexLikedIds.has(track.yandexId);
  button.disabled = true;
  try {
    await yandexRequest('like', { id: track.yandexId, albumId: track.yandexAlbumId, liked });
    if (liked) yandexLikedIds.add(track.yandexId);
    else yandexLikedIds.delete(track.yandexId);
    document.querySelectorAll('.btn-yandex-like').forEach(el => {
      if (el.closest('.track-row')?.dataset.trackId === track.id) updateYandexLikeButton(el, track);
    });
    if (!liked) {
      const index = yandexLibrary.findIndex(t => t.yandexId === track.yandexId);
      if (index >= 0 && currentPlaylist === yandexLibrary && currentTrack?.yandexId === track.yandexId) {
        currentIndex = index - 1;
      }
      if (index >= 0) yandexLibrary.splice(index, 1);
      renderTrackList(yandexLibrary, 'yandexLibraryList');
    } else {
      yandexLibrary.push(track);
      renderTrackList(yandexLibrary, 'yandexLibraryList');
    }
    if (yandexLibraryTotal !== null) yandexLibraryTotal = Math.max(0, yandexLibraryTotal + (liked ? 1 : -1));
    document.getElementById('yandexLibraryCount').textContent = String(yandexLibraryTotal ?? yandexLibrary.length);
    showToast(liked ? 'Добавлено в Яндекс Музыку' : 'Удалено из Яндекс Музыки', 'fa-solid fa-music');
  } catch (error) { showToast(yandexError(error), 'fa-solid fa-triangle-exclamation'); }
  finally { button.disabled = false; }
}

function searchYandex(query, immediate = false) {
  clearTimeout(yandexSearchTimer);
  const seq = ++yandexSearchSeq;
  const list = document.getElementById('yandexSearchList');
  if (!list) return;
  if (query.trim().length < 2) { list.innerHTML = ''; return; }
  list.textContent = 'Поиск в Яндекс Музыке…';
  const run = async () => {
    try {
      const data = await yandexRequest(`search?q=${encodeURIComponent(query.trim())}`);
      if (seq !== yandexSearchSeq) return;
      if (data.tracks.length) renderTrackList(data.tracks.map(mapYandexTrack), 'yandexSearchList');
      else list.textContent = 'Треки не найдены.';
    } catch (error) {
      if (seq === yandexSearchSeq) list.textContent = yandexError(error);
    }
  };
  if (immediate) run();
  else yandexSearchTimer = setTimeout(run, 380);
}

document.getElementById('yandexConnectForm').addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.getElementById('yandexToken');
  const message = document.getElementById('yandexMessage');
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  message.textContent = 'Проверяем токен…';
  try {
    const data = await yandexRequest('connect', { token: input.value });
    input.value = '';
    setYandexAccount(true, data.name);
    await loadYandexLibrary();
  } catch (error) { message.textContent = yandexError(error); }
  finally { button.disabled = false; }
});

// Load the account state and liked IDs when the player starts.
yandexRequest('session').then(data => {
  setYandexAccount(data.connected, data.name);
  if (data.connected) return loadYandexLibrary();
}).catch(() => {});
