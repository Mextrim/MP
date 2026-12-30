// Yandex embeds work on static hosting. Account access uses a user-configured bridge.
const ym = { server: '', token: '', tracks: [], offset: 0, mode: 'tracks', collection: null, seq: 0, loginSeq: 0, playSeq: 0 };
try { ym.server = localStorage.getItem('mex-ym-server') || ''; } catch {}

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
  $('#ymLoginArea').classList.add('hidden');
  ymStatus('Проверяем сервер ' + new URL(server).hostname + '…');
  try {
    const response = await fetch(server + '/v1/config', { credentials: 'omit', redirect: 'error', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('network');
    if (seq !== ym.loginSeq) return;
    ym.server = server;
    $('#ymLoginArea').classList.remove('hidden');
    $('#ymDeviceButton').classList.toggle('hidden', !data.deviceLogin);
    try { localStorage.setItem('mex-ym-server', server); } catch {}
    ymStatus('Сервер подключён. Войдите в аккаунт.');
  } catch { if (seq === ym.loginSeq) ymStatus('Сервер не ответил. Проверьте адрес и настройки CORS.'); }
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
    $('#ymTokenInput').value = '';
    $('#ymName').textContent = data.name;
    $('#ymLoginArea').classList.add('hidden');
    $('#ymLibrary').classList.remove('hidden');
    ymStatus('Аккаунт подключён.');
    await ymLoad('tracks');
  } catch (error) { ymStatus(ymMessage(error)); }
}
function ymDisconnect(notify = true) {
  ++ym.seq; ++ym.loginSeq; ++ym.playSeq;
  ym.token = ''; ym.tracks = []; ym.offset = 0;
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
    const row = document.createElement('button');
    row.className = 'vk-track ym-track';
    row.type = 'button';
    const image = document.createElement('img');
    image.className = 'vk-track-cover'; image.alt = ''; image.loading = 'lazy';
    image.src = track.cover || './icon-180.png';
    image.onerror = () => { image.onerror = null; image.src = './icon-180.png'; };
    const info = document.createElement('span'); info.className = 'vk-track-info';
    const title = document.createElement('strong'); title.textContent = track.title;
    const sub = document.createElement('small'); sub.textContent = track.artist;
    info.append(title, sub);
    const icon = document.createElement('span'); icon.textContent = '▶'; icon.className = 'ym-play-icon';
    row.append(image, info, icon);
    row.onclick = () => playYandexTrack(track, tracks, index);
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
    const data = await ymRequest('playback', { id: track.id, albumId: track.albumId });
    if (seq !== ym.playSeq || !ym.token) return;
    if (!/^https:\/\//i.test(data.url)) throw new Error('network');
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
}
onAudio('play', () => {
  $('#ymEmbedFrame').replaceChildren();
  if (state.currentType !== 'yandex') ++ym.playSeq;
});
