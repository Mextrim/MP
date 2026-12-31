// Yandex embeds work on static hosting. Account access uses a user-configured bridge.
const ym = { server: '', token: '', oauth: null, tracks: [], offset: 0, mode: 'tracks', collection: null, seq: 0, loginSeq: 0, playSeq: 0 };
const ymLikedTracks = new Set();
const ymPendingLikes = new Set();
try { ym.server = localStorage.getItem('mex-ym-server') || window.MP_YANDEX_WORKER_URL || ''; } catch {
  ym.server = window.MP_YANDEX_WORKER_URL || '';
}

function ymMessage(error) {
  return ({
    auth_required: 'Сессия истекла. Подключите аккаунт заново.',
    legal_restriction: 'Яндекс ограничил доступ в вашем регионе.',
    rate_limited: 'Слишком много запросов. Повторите позже.',
    login_unconfigured: 'На сервере не настроен вход через Яндекс.',
    oauth_error: 'Яндекс не подтвердил вход.',
    network: 'Нет связи с сервером Яндекс Музыки.'
  })[error.message] || 'Не удалось выполнить запрос. Попробуйте ещё раз.';
}
function ymServerUrl(value) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return '';
    return url.origin;
  } catch { return ''; }
}
function ymEmbedUrl(value) {
  let input = value.trim().replace(/&amp;/g, '&');
  if (input.startsWith('<')) {
    const match = input.match(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!match) return '';
    input = match[1];
  }
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || !['music.yandex.ru', 'music.yandex.com'].includes(url.hostname) ||
        url.username || url.password || url.port) return '';
    const track = url.pathname.match(/^\/album\/(\d+)\/track\/(\d+)\/?$/);
    const album = url.pathname.match(/^\/album\/(\d+)\/?$/);
    if (track) return url.origin + '/iframe/#track/' + track[2] + '/' + track[1];
    if (album) return url.origin + '/iframe/#album/' + album[1];
    if (!/^\/iframe\/?$/.test(url.pathname) ||
        !/^#(?:track\/\d+\/\d+|album\/\d+|playlist\/\d+\/\d+)(?:\?.*)?$/.test(url.hash)) return '';
    return url.href;
  } catch { return ''; }
}
function ymOpenEmbed() {
  const url = ymEmbedUrl($('#ymEmbedInput').value);
  const holder = $('#ymEmbedFrame');
  holder.replaceChildren();
  if (!url) { $('#ymEmbedStatus').textContent = 'Вставьте код iframe из меню «Поделиться» в Яндекс Музыке.'; return; }
  audio.pause();
  const frame = document.createElement('iframe');
  frame.src = url;
  frame.title = 'Плеер Яндекс Музыки';
  frame.allow = 'autoplay';
  frame.loading = 'lazy';
  holder.appendChild(frame);
  $('#ymEmbedStatus').textContent = 'Встроенный плеер Яндекса открыт.';
}
async function ymRequest(path, body = {}, token = ym.token) {
  if (!ym.server) throw new Error('network');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(ym.server + '/v1/' + path, {
      method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal,
      credentials: 'omit', redirect: 'error', cache: 'no-store'
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || 'network');
    return data;
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) throw new Error('network');
    throw error;
  } finally { clearTimeout(timer); }
}
function ymStatus(message) { $('#ymStatus').textContent = message; }
async function ymConfigure() {
  const server = ymServerUrl($('#ymServerInput').value);
  if (!server) { ymStatus('Укажите HTTPS-адрес сервера без пути.'); return; }
  ymDisconnect(false);
  const seq = ym.loginSeq;
  ym.server = '';
  ym.oauth = null;
  $('#ymLoginArea').classList.add('hidden');
  ymStatus('Проверяем сервер ' + new URL(server).hostname + '…');
  try {
    const response = await fetch(server + '/v1/config', { credentials: 'omit', redirect: 'error', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('network');
    if (seq !== ym.loginSeq) return;
    ym.server = server;
    if (data.oauthLogin && /^[a-f0-9]{32}$/i.test(data.clientId || '')) {
      try {
        const redirect = new URL(data.redirectUri);
        const page = new URL('./', location.href);
        if (redirect.protocol === 'https:' && redirect.href === page.href) {
          ym.oauth = { clientId: data.clientId, redirect: redirect.href };
        }
      } catch {}
    }
    $('#ymLoginArea').classList.remove('hidden');
    $('#ymDeviceButton').classList.toggle('hidden', !data.deviceLogin);
    try { localStorage.setItem('mex-ym-server', server); } catch {}
    ymStatus(ym.oauth ? 'Войдите через Яндекс ID.' : 'Сервер подключён. Вход через Яндекс ID не настроен.');
    await ymResumeLogin();
  } catch {
    if (seq === ym.loginSeq) {
      ymClearFailedCallback();
      ymStatus('Сервер не ответил. Проверьте адрес и настройки CORS.');
    }
  }
}
async function ymConnect(token) {
  token = String(token || '').trim().replace(/^OAuth\s+/i, '');
  if (!ym.server || !token) { ymStatus('Укажите сервер и OAuth-токен.'); return; }
  ymStatus('Проверяем аккаунт…');
  const server = ym.server, seq = ym.loginSeq;
  try {
    const data = await ymRequest('session', {}, token);
    if (server !== ym.server || seq !== ym.loginSeq) return;
    ym.token = token;
    try { sessionStorage.setItem('mex-ym-session', JSON.stringify({ server, token })); } catch {}
    $('#ymTokenInput').value = '';
    $('#ymName').textContent = data.name;
    $('#ymLoginArea').classList.add('hidden');
    $('#ymLibrary').classList.remove('hidden');
    ymStatus('Аккаунт подключён.');
    await ymLoad('tracks');
  } catch (error) {
    if (error.message === 'auth_required') {
      try { sessionStorage.removeItem('mex-ym-session'); } catch {}
    }
    ymStatus(ymMessage(error));
  }
}
function ymDisconnect(notify = true) {
  ymLikedTracks.clear();
  ++ym.seq; ++ym.loginSeq; ++ym.playSeq;
  ym.token = ''; ym.tracks = []; ym.offset = 0;
  if (notify) {
    try { sessionStorage.removeItem('mex-ym-session'); sessionStorage.removeItem('mex-ym-oauth'); } catch {}
  }
  $('#ymLibrary').classList.add('hidden');
  $('#ymLoginArea').classList.toggle('hidden', !ym.server);
  $('#ymTokenInput').value = '';
  $('#ymDeviceStatus').replaceChildren();
  if (state.currentType === 'yandex') {
    audio.pause(); audio.removeAttribute('src'); audio.load();
    state.currentType = null; state.currentId = null; state.ymQueue = []; state.ymQueueIndex = -1;
    $('#playerTitle').textContent = 'Выберите станцию';
    $('#playerSubtitle').textContent = 'MP (MEX PLAYER)';
    $('#playerArt').src = './icon-180.png'; $('#playButton').disabled = true;
    updateTransportControls();
  }
  if (notify) ymStatus('Аккаунт отключён.');
}
function ymBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function ymClearFailedCallback() {
  const url = new URL(location.href);
  if (!url.searchParams.has('code') && !url.searchParams.has('error')) return;
  for (const key of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(key);
  history.replaceState(null, '', url.href);
  try { sessionStorage.removeItem('mex-ym-oauth'); } catch {}
  setView('yandex');
}
async function ymOAuthLogin() {
  if (!ym.oauth) {
    $('#ymAdvanced').open = true;
    ymStatus('Для входа нужен настроенный сервер MP с приложением Яндекс ID.');
    return;
  }
  try {
    const verifier = ymBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const state = ymBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = ymBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    sessionStorage.setItem('mex-ym-oauth', JSON.stringify({
      verifier, state, server: ym.server, redirect: ym.oauth.redirect, created: Date.now()
    }));
    const url = new URL('https://oauth.yandex.ru/authorize');
    url.search = new URLSearchParams({ response_type: 'code', client_id: ym.oauth.clientId,
      redirect_uri: ym.oauth.redirect, state, code_challenge: challenge, code_challenge_method: 'S256' });
    location.assign(url.href);
  } catch { ymStatus('Не удалось начать вход. Проверьте доступ к хранилищу браузера.'); }
}
async function ymResumeLogin() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code'), error = url.searchParams.get('error');
  if (code || error) {
    const returnedState = url.searchParams.get('state');
    let flow;
    try { flow = JSON.parse(sessionStorage.getItem('mex-ym-oauth') || 'null'); sessionStorage.removeItem('mex-ym-oauth'); } catch {}
    for (const key of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(key);
    history.replaceState(null, '', url.href);
    setView('yandex');
    if (!flow || !returnedState || flow.state !== returnedState || flow.server !== ym.server ||
        flow.redirect !== ym.oauth?.redirect || Date.now() - flow.created > 10 * 60 * 1000) {
      ymStatus('Не удалось проверить запрос входа. Начните вход заново.'); return;
    }
    if (error || !code) { ymStatus('Вход через Яндекс отменён.'); return; }
    try {
      const result = await ymRequest('oauth/exchange', { code, verifier: flow.verifier, redirectUri: flow.redirect }, '');
      await ymConnect(result.token);
    } catch (e) { ymStatus(ymMessage(e)); }
    return;
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem('mex-ym-session') || 'null');
    if (saved?.server === ym.server && saved.token) await ymConnect(saved.token);
  } catch {}
}
async function ymDeviceLogin() {
  const seq = ++ym.loginSeq;
  const status = $('#ymDeviceStatus');
  status.textContent = 'Запрашиваем код…';
  try {
    const flow = await ymRequest('device/start');
    if (seq !== ym.loginSeq) return;
    const link = document.createElement('a');
    const target = new URL(flow.verificationUrl);
    if (target.protocol !== 'https:' || !['ya.ru', 'yandex.ru', 'yandex.com'].some(h => target.hostname === h || target.hostname.endsWith('.' + h))) throw new Error('oauth_error');
    link.href = target.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = 'Открыть Яндекс и ввести код ' + flow.userCode;
    status.replaceChildren(link);
    const deadline = Date.now() + Math.min(3600, flow.expiresIn) * 1000;
    let interval = Math.max(1, flow.interval);
    while (seq === ym.loginSeq && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, interval * 1000));
      if (seq !== ym.loginSeq) return;
      const result = await ymRequest('device/poll', { deviceCode: flow.deviceCode });
      if (result.pending) { if (result.slow) interval += 5; continue; }
      status.textContent = 'Вход подтверждён.';
      await ymConnect(result.token); return;
    }
    if (seq === ym.loginSeq) status.textContent = 'Код истёк. Начните вход заново.';
  } catch (error) { if (seq === ym.loginSeq) status.textContent = ymMessage(error); }
}
function ymRenderTracks(tracks) {
  const list = $('#ymTracks');
  list.replaceChildren();
  for (const [index, track] of tracks.entries()) {
    const row = document.createElement('article');
    row.className = 'vk-track ym-track';
    const image = document.createElement('img');
    image.className = 'vk-track-cover'; image.alt = ''; image.loading = 'lazy';
    image.src = track.cover || './icon-180.png';
    image.onerror = () => { image.onerror = null; image.src = './icon-180.png'; };
    const info = document.createElement('span'); info.className = 'vk-track-info';
    const title = document.createElement('strong'); title.textContent = track.title;
    const sub = document.createElement('small'); sub.textContent = track.artist;
    info.append(title, sub);
    const icon = document.createElement('span'); icon.textContent = '▶'; icon.className = 'ym-play-icon';
    const play = document.createElement('button');
    play.className = 'vk-track-play'; play.type = 'button'; play.textContent = '▶';
    play.setAttribute('aria-label', 'Слушать ' + track.title);
    play.onclick = () => playYandexTrack(track, tracks, index);
    const like = document.createElement('button');
    like.className = 'vk-track-add'; like.type = 'button';
    const updateLike = () => {
      const liked = ymLikedTracks.has(String(track.id));
      like.textContent = liked ? '♥' : '♡';
      like.classList.toggle('is-liked', liked);
      like.setAttribute('aria-label', liked ? 'Убрать из «Мне нравится»' : 'Добавить в «Мне нравится»');
      like.setAttribute('aria-pressed', String(liked));
    };
    updateLike();
    like.onclick = async () => {
      const id = String(track.id);
      if (ymPendingLikes.has(id)) return;
      const liked = !ymLikedTracks.has(id);
      ymPendingLikes.add(id); like.disabled = true;
      try {
        await ymRequest('like', { id: track.id, albumId: track.albumId, liked });
        if (liked) ymLikedTracks.add(id); else ymLikedTracks.delete(id);
        updateLike(); toast(liked ? 'Добавлено в «Мне нравится»' : 'Удалено из «Мне нравится»');
      } catch (error) { toast(ymMessage(error)); }
      finally { ymPendingLikes.delete(id); like.disabled = false; }
    };
    row.append(image, info, play, like);
    list.appendChild(row);
  }
}
async function ymLoad(mode, append = false, extra = {}) {
  const seq = ++ym.seq;
  ym.mode = mode;
  if (mode === 'collection' && !append) ym.collection = extra;
  if (!append) { ym.tracks = []; ym.offset = 0; $('#ymTracks').replaceChildren(); $('#ymCollections').replaceChildren(); }
  $('#ymMore').classList.add('hidden');
  $$('[data-ym-mode]').forEach(b => b.classList.toggle('active', b.dataset.ymMode === mode));
  ymStatus('Загружаем…');
  try {
    const data = await ymRequest(mode === 'tracks' ? 'library' : mode === 'collections' ? 'collections' : mode,
      mode === 'tracks' ? { offset: ym.offset } : mode === 'collection' ? { ...ym.collection, offset: ym.offset } : extra);
    if (seq !== ym.seq) return;
    if (mode === 'collections') {
      for (const item of data.collections || []) {
        const button = document.createElement('button');
        button.className = 'ym-collection';
        const image = document.createElement('img'); image.alt = ''; image.loading = 'lazy';
        image.src = item.cover || './icon-180.png';
        image.onerror = () => { image.onerror = null; image.src = './icon-180.png'; };
        const title = document.createElement('strong'); title.textContent = item.title;
        const sub = document.createElement('small'); sub.textContent = (item.type === 'album' ? 'Альбом' : 'Плейлист') + (item.artist ? ' · ' + item.artist : '');
        button.append(image, title, sub);
        button.onclick = () => ymLoad('collection', false, item);
        $('#ymCollections').appendChild(button);
      }
      ymStatus(data.partial ? 'Часть коллекции недоступна.' : (data.collections || []).length ? '' : 'Коллекция пуста.');
      return;
    }
    if (mode === 'tracks') {
      if (!append && Array.isArray(data.likedIds)) {
        ymLikedTracks.clear();
        data.likedIds.forEach(id => ymLikedTracks.add(String(id)));
      }
      for (const track of data.tracks || []) ymLikedTracks.add(String(track.id));
    }
    ym.tracks = append ? [...ym.tracks, ...data.tracks] : data.tracks || [];
    ym.offset = Number(data.nextOffset ?? -1);
    ymRenderTracks(ym.tracks);
    $('#ymMore').classList.toggle('hidden', !['tracks', 'collection'].includes(mode) || ym.offset < 0);
    ymStatus(ym.tracks.length ? ym.tracks.length + ' треков' : 'Треки не найдены.');
    if (mode === 'collection') ymStatus(ym.collection.title + ' · ' + ym.tracks.length + ' треков');
  } catch (error) { if (seq === ym.seq) ymStatus(ymMessage(error)); }
}
async function playYandexTrack(track, queue, index) {
  const seq = ++ym.playSeq;
  try {
    const cached = window.MPOffline?.urlFor({ ...track, source: 'yandex' });
    const data = cached ? { url: cached } : await ymRequest('playback', { id: track.id, albumId: track.albumId });
    if (seq !== ym.playSeq || (!cached && !ym.token)) return;
    if (!cached && !/^https:\/\//i.test(data.url)) throw new Error('network');
    if (queue !== state.ymQueue) {
      playbackOptions.history = [];
      playbackOptions.played = [index];
    }
    const fade = state.currentType === 'yandex' || state.currentType === 'vk';
    state.currentType = 'yandex'; state.currentId = 'ym-' + track.id;
    state.ymQueue = queue; state.ymQueueIndex = index;
    $('#playerArt').src = track.cover || './icon-180.png';
    $('#playerTitle').textContent = track.title; $('#playerSubtitle').textContent = track.artist;
    $('#liveLabel').textContent = 'ЯНДЕКС МУЗЫКА'; $('#playButton').disabled = false;
    setMediaSession(track.title, track.artist, track.cover || './icon-512.png');
    setSource(data.url, fade, () => audio.play().catch(() => toast('Нажмите «Воспроизвести», чтобы начать трек.')));
    updateTransportControls();
  } catch (error) { if (seq === ym.playSeq) toast(ymMessage(error)); }
}
function playNextYandexTrack(direction, automatic = false) {
  const old = state.ymQueueIndex;
  const next = MexPlayback.nextIndex({ length: state.ymQueue.length, index: old, direction,
    automatic, repeat: playbackOptions.repeat, shuffle: playbackOptions.shuffle,
    previous: playbackOptions.history, played: playbackOptions.played });
  if (next < 0) return;
  if (direction < 0 && playbackOptions.shuffle) playbackOptions.history.pop();
  else if (direction > 0 && next !== old) playbackOptions.history.push(old);
  if (playbackOptions.played.length >= state.ymQueue.length) playbackOptions.played = [];
  playbackOptions.played.push(next);
  if (next === old) { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  playYandexTrack(state.ymQueue[next], state.ymQueue, next);
}
$('#ymEmbedButton').onclick = ymOpenEmbed;
$('#ymConfigureButton').onclick = ymConfigure;
$('#ymConnectButton').onclick = () => ymConnect($('#ymTokenInput').value);
$('#ymDeviceButton').onclick = ymDeviceLogin;
$('#ymOAuthButton').onclick = ymOAuthLogin;
$('#ymDisconnectButton').onclick = () => ymDisconnect();
$('#ymMore').onclick = () => ymLoad(ym.mode, true);
$('#ymSearchForm').onsubmit = event => {
  event.preventDefault(); ymLoad('search', false, { query: $('#ymSearchInput').value });
};
$$('[data-ym-mode]').forEach(button => button.onclick = () => ymLoad(button.dataset.ymMode));
$('#ymServerInput').value = ym.server;
if (ym.server) {
  $('#ymLoginArea').classList.remove('hidden');
  ymConfigure();
} else ymClearFailedCallback();
onAudio('play', () => {
  $('#ymEmbedFrame').replaceChildren();
  if (state.currentType !== 'yandex') ++ym.playSeq;
});
