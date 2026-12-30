// Yandex Music uses the local Rust API. OAuth credentials stay on the backend.
let yandexConnected = false;
let yandexLikedIds = new Set();
let yandexLibrary = [];
let yandexSearchTimer;
let yandexSearchSeq = 0;
let yandexLibrarySeq = 0;
let yandexLoginSeq = 0;
let yandexLoginTimer;
let yandexVerificationUrl = "";

async function yandexRequest(path, body) {
  let response;
  try {
    response = await fetch(`${LOCAL_API_BASE}/api/yandex/${path}`, body === undefined
      ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (_) { throw new Error('network'); }
  if (!response.ok) throw new Error('network');
  const data = await response.json();
  if (!data.ok) throw new Error(data.error || 'api_error');
  return data;
}

function yandexError(error) {
  return ({
    auth_required: 'Подключите аккаунт Яндекс Музыки или проверьте токен.',
    invalid_token: 'Введите корректный OAuth-токен.',
    network: 'Не удалось соединиться с Яндекс Музыкой.',
    storage: 'Не удалось сохранить данные аккаунта.',
    expired_token: 'Код истёк. Начните вход заново.',
    access_denied: 'Вход отменён в Яндексе.',
    open_failed: 'Не удалось открыть браузер.',
    oauth_error: 'Яндекс не смог выполнить вход. Попробуйте ещё раз.'
  })[error.message] || 'Яндекс Музыка не ответила на запрос. Попробуйте ещё раз.';
}

function resetYandexLogin() {
  clearTimeout(yandexLoginTimer);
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
    const poll = async () => {
      if (seq !== yandexLoginSeq) return;
      if (Date.now() >= deadline) {
        resetYandexLogin();
        message.textContent = yandexError(new Error('expired_token'));
        return;
      }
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
      }
    };
    yandexLoginTimer = setTimeout(poll, interval * 1000);
    await openYandexLogin();
  } catch (error) {
    if (seq !== yandexLoginSeq) return;
    resetYandexLogin();
    message.textContent = yandexError(error);
  }
}

function mapYandexTrack(track) {
  return { ...track, src: `${LOCAL_API_BASE}/api/yandex/stream?id=${encodeURIComponent(track.yandexId)}&album=${encodeURIComponent(track.yandexAlbumId || '')}`,
    cover: track.cover || getFallbackCover(track.title, track.artist) };
}

function setYandexAccount(connected, name = '') {
  yandexConnected = connected;
  document.getElementById('yandexAuth').style.display = connected ? 'none' : '';
  document.getElementById('yandexAccount').style.display = connected ? 'flex' : 'none';
  document.getElementById('yandexAccountName').textContent = connected ? `Аккаунт · ${name}` : '';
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
  const seq = ++yandexLibrarySeq;
  const message = document.getElementById('yandexMessage');
  message.textContent = 'Загружаем коллекцию…';
  try {
    const data = await yandexRequest('library');
    if (seq !== yandexLibrarySeq) return;
    yandexLibrary = data.tracks.map(mapYandexTrack);
    yandexLikedIds = new Set(yandexLibrary.map(t => t.yandexId));
    renderTrackList(yandexLibrary, 'yandexLibraryList');
    message.textContent = yandexLibrary.length ? `Треков в коллекции: ${yandexLibrary.length}` : 'В коллекции пока нет треков.';
  } catch (error) {
    if (seq === yandexLibrarySeq) message.textContent = yandexError(error);
  }
}

async function disconnectYandex() {
  try {
    await yandexRequest('disconnect', {});
    ++yandexLibrarySeq;
    yandexLibrary = [];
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
      yandexLibrary = yandexLibrary.filter(t => t.yandexId !== track.yandexId);
      renderTrackList(yandexLibrary, 'yandexLibraryList');
    } else {
      yandexLibrary.push(track);
    }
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
