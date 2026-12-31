// Optional, stateless Yandex Music bridge for the MP web app.
// Tokens are forwarded only to Yandex. No token database or request logging.
const API = 'https://api.music.yandex.net';
const CLIENT = 'YandexMusicDesktopAppWindows/5.95.0';
const SIGN_KEY = 'kzqU4XhfCaY6B6JTHODeq5';
const validId = value => /^\d{1,20}$/.test(String(value ?? ''));
const id = value => validId(value) ? String(value) : '';
const text = value => typeof value === 'string' ? value : '';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});
function cover(raw) {
  if (!raw) return '';
  const url = 'https://' + String(raw).trim().replace(/^https?:\/\//, '').replace(/^\/\//, '').replace('%%', '400x400');
  try { return new URL(url).hostname ? url : ''; } catch { return ''; }
}
export function track(raw) {
  if (!raw || !validId(raw.id) || !text(raw.title)) return null;
  const album = raw.albums?.[0] || {};
  const version = text(raw.version);
  return {
    id: id(raw.id), albumId: id(album.id),
    title: raw.title + (version && !raw.title.includes(version) ? ' (' + version + ')' : ''),
    artist: (Array.isArray(raw.artists) ? raw.artists : []).map(a => text(a?.name)).filter(Boolean).join(', ') || 'Неизвестный исполнитель',
    album: text(album.title), cover: cover(raw.coverUri || album.coverUri),
    duration: Number(raw.durationMs || 0) / 1000
  };
}
export function collection(raw, type) {
  if (!raw) return null;
  const key = id(type === 'album' ? raw.id : raw.kind);
  const owner = id(raw.owner?.uid || raw.uid);
  const uuid = /^[a-zA-Z0-9-]{1,80}$/.test(text(raw.playlistUuid)) ? raw.playlistUuid : '';
  if (type === 'album' ? !key : !(key && owner) && !uuid) return null;
  return {
    type, id: key, owner, uuid, title: text(raw.title) || (type === 'album' ? 'Альбом' : 'Плейлист'),
    artist: (Array.isArray(raw.artists) ? raw.artists : []).map(a => text(a?.name)).filter(Boolean).join(', ') || text(raw.owner?.name),
    cover: cover(raw.coverUri || raw.ogImage || raw.cover?.uri || raw.cover?.itemsUri?.[0]),
    year: Number(raw.year || 0), count: Number(raw.trackCount || 0)
  };
}
async function signature(ts, trackId, quality) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(SIGN_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(ts + trackId + quality + 'mp3raw')));
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
}
function fail(status, code) { const e = new Error(code); e.status = status; throw e; }
async function upstream(path, token, options = {}, desktop = false) {
  const response = await fetch(API + path, {
    ...options, redirect: 'error',
    headers: {
      'Authorization': 'OAuth ' + token,
      'X-Yandex-Music-Client': desktop ? CLIENT : 'YandexMusicAndroid/24023621',
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    if (response.status === 401) fail(401, 'auth_required');
    if (response.status === 429) fail(429, 'rate_limited');
    if (response.status === 451) fail(451, 'legal_restriction');
    fail(502, 'upstream_error');
  }
  const body = await response.json();
  if (!body || !('result' in body)) fail(502, 'invalid_response');
  return body.result;
}
async function oauth(path, fields) {
  const response = await fetch('https://oauth.yandex.ru/' + path, {
    method: 'POST', redirect: 'error', body: new URLSearchParams(fields)
  });
  return await response.json();
}
async function resolveTracks(rows, token) {
  const list = (Array.isArray(rows) ? rows : []).map(r => ({
    raw: r?.track || r, ref: r
  }));
  const missing = [...new Set(list.filter(r => !track(r.raw) && validId(r.ref?.id))
    .map(r => id(r.ref.id) + (id(r.ref.albumId) ? ':' + id(r.ref.albumId) : '')))];
  const resolved = new Map();
  for (let i = 0; i < missing.length; i += 40) {
    const form = new URLSearchParams({ 'with-positions': 'True' });
    for (const ref of missing.slice(i, i + 40)) form.append('track-ids', ref);
    const result = await upstream('/tracks', token, { method: 'POST', body: form });
    for (const raw of Array.isArray(result) ? result : []) if (track(raw)) resolved.set(id(raw.id), track(raw));
  }
  return list.map(r => track(r.raw) || resolved.get(id(r.ref?.id))).filter(Boolean);
}
async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === '/v1/config' && request.method === 'GET') return {
    ok: true, deviceLogin: !!(env.YANDEX_CLIENT_ID && env.YANDEX_CLIENT_SECRET),
    oauthLogin: !!env.YANDEX_CLIENT_ID,
    clientId: env.YANDEX_CLIENT_ID || '',
    redirectUri: env.YANDEX_REDIRECT_URI || 'https://mextrim.github.io/MP/'
  };
  if (request.method !== 'POST') fail(405, 'method');
  let body;
  try { body = await request.json(); } catch { fail(400, 'bad_json'); }
  if (!body || typeof body !== 'object') fail(400, 'bad_json');
  if (path === '/v1/oauth/exchange') {
    if (!env.YANDEX_CLIENT_ID) fail(503, 'login_unconfigured');
    const redirect = env.YANDEX_REDIRECT_URI || 'https://mextrim.github.io/MP/';
    if (body.redirectUri !== redirect || !/^[A-Za-z0-9._~-]{43,128}$/.test(text(body.verifier)) ||
        !/^[A-Za-z0-9._~-]{1,512}$/.test(text(body.code))) fail(400, 'invalid_code');
    const fields = { grant_type: 'authorization_code', code: body.code,
      client_id: env.YANDEX_CLIENT_ID, code_verifier: body.verifier };
    if (env.YANDEX_CLIENT_SECRET) fields.client_secret = env.YANDEX_CLIENT_SECRET;
    const data = await oauth('token', fields);
    if (!data.access_token) fail(401, 'oauth_error');
    return { ok: true, token: data.access_token };
  }
  if (path === '/v1/device/start' || path === '/v1/device/poll') {
    if (!env.YANDEX_CLIENT_ID || !env.YANDEX_CLIENT_SECRET) fail(503, 'login_unconfigured');
    if (path.endsWith('/start')) {
      const bytes = crypto.getRandomValues(new Uint8Array(10));
      const deviceId = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
      const data = await oauth('device/code', { client_id: env.YANDEX_CLIENT_ID, device_id: deviceId, device_name: 'MP (MEX PLAYER) Web' });
      let verification;
      try { verification = new URL(data.verification_url); } catch { fail(502, 'oauth_error'); }
      if (verification.protocol !== 'https:' || !['ya.ru', 'yandex.ru', 'yandex.com'].some(h => verification.hostname === h || verification.hostname.endsWith('.' + h))
          || !data.device_code || !data.user_code) fail(502, 'oauth_error');
      return { ok: true, deviceCode: data.device_code, userCode: data.user_code, verificationUrl: verification.href,
        interval: Math.max(1, Math.min(60, Number(data.interval) || 5)), expiresIn: Math.min(3600, Number(data.expires_in) || 0) };
    }
    if (!text(body.deviceCode) || body.deviceCode.length > 512) fail(400, 'invalid_code');
    const data = await oauth('token', { grant_type: 'device_code', code: body.deviceCode,
      client_id: env.YANDEX_CLIENT_ID, client_secret: env.YANDEX_CLIENT_SECRET });
    if (data.error === 'authorization_pending' || data.error === 'slow_down') return { ok: true, pending: true, slow: data.error === 'slow_down' };
    if (!data.access_token) fail(401, 'oauth_error');
    return { ok: true, token: data.access_token };
  }
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!token || token.length > 4096 || /[\s\x00-\x1f]/.test(token)) fail(401, 'auth_required');
  const status = await upstream('/account/status', token);
  const uid = id(status?.account?.uid);
  if (!uid) fail(401, 'auth_required');
  if (path === '/v1/session') return { ok: true, name: text(status.account.displayName || status.account.login) || 'Яндекс Музыка' };
  if (path === '/v1/library') {
    const offset = Number(body.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(400, 'invalid_offset');
    const likes = await upstream('/users/' + uid + '/likes/tracks?if-modified-since-revision=0', token);
    const refs = Array.isArray(likes?.library?.tracks) ? likes.library.tracks : [];
    const end = Math.min(offset + 40, refs.length);
    const tracks = await resolveTracks(refs.slice(offset, end), token);
    return { ok: true, tracks, total: refs.length, nextOffset: end < refs.length ? end : -1,
      likedIds: offset === 0 ? refs.map(r => id(r?.id)).filter(Boolean) : [] };
  }
  if (path === '/v1/collections') {
    const paths = [
      ['/users/' + uid + '/playlists/list', 'playlist', false],
      ['/users/' + uid + '/likes/playlists', 'playlist', true],
      ['/users/' + uid + '/likes/albums?rich=true', 'album', true]
    ];
    const results = await Promise.allSettled(paths.map(async ([p, type, liked]) => {
      const rows = await upstream(p, token);
      return (Array.isArray(rows) ? rows : []).map(r => collection(liked ? r?.[type] : r, type)).filter(Boolean);
    }));
    if (results.every(r => r.status === 'rejected')) fail(502, 'upstream_error');
    const seen = new Set();
    const collections = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(c => {
      const key = [c.type, c.owner, c.id || c.uuid].join(':');
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
    return { ok: true, collections, partial: results.some(r => r.status === 'rejected') };
  }
  if (path === '/v1/collection') {
    let p;
    if (body.type === 'album' && id(body.id)) p = '/albums/' + id(body.id) + '/with-tracks';
    else if (body.type === 'playlist' && id(body.id) && id(body.owner)) p = '/users/' + id(body.owner) + '/playlists/' + id(body.id);
    else if (body.type === 'playlist' && /^[a-zA-Z0-9-]{1,80}$/.test(text(body.uuid))) p = '/playlist/' + body.uuid;
    else fail(400, 'invalid_id');
    const result = await upstream(p, token);
    const rows = body.type === 'album' ? (result.volumes || []).flat() : result.tracks;
    const all = Array.isArray(rows) ? rows : [];
    const offset = Number(body.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > all.length) fail(400, 'invalid_offset');
    const end = Math.min(offset + 40, all.length);
    return { ok: true, tracks: await resolveTracks(all.slice(offset, end), token),
      total: all.length, nextOffset: end < all.length ? end : -1 };
  }
  if (path === '/v1/search') {
    const q = text(body.query).trim().slice(0, 200);
    if (q.length < 2) return { ok: true, tracks: [] };
    const result = await upstream('/search?' + new URLSearchParams({ text: q, type: 'track', page: '0' }), token);
    return { ok: true, tracks: (result.tracks?.results || []).map(track).filter(Boolean) };
  }
  if (path === '/v1/like') {
    if (!id(body.id) || typeof body.liked !== 'boolean') fail(400, 'invalid_id');
    const trackId = id(body.id) + (id(body.albumId) ? ':' + id(body.albumId) : '');
    const action = body.liked ? 'add-multiple' : 'remove';
    await upstream('/users/' + uid + '/likes/tracks/' + action, token, {
      method: 'POST', body: new URLSearchParams({ 'track-ids': trackId })
    });
    return { ok: true };
  }
  if (path === '/v1/playback') {
    if (!id(body.id)) fail(400, 'invalid_id');
    const trackId = id(body.id) + (id(body.albumId) ? ':' + id(body.albumId) : '');
    const quality = ['lq', 'nq', 'hq'].includes(body.quality) ? body.quality : 'hq';
    const ts = String(Math.floor(Date.now() / 1000));
    const params = new URLSearchParams({ ts, trackId, quality, codecs: 'mp3', transports: 'raw', sign: await signature(ts, trackId, quality) });
    const info = await upstream('/get-file-info?' + params, token, {}, true);
    const stream = info.downloadInfo?.url || info.downloadInfo?.urls?.[0];
    let parsed;
    try { parsed = new URL(stream); } catch { fail(502, 'unavailable'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail(502, 'unavailable');
    return { ok: true, url: parsed.href };
  }
  fail(404, 'unknown_endpoint');
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGIN || 'https://mextrim.github.io';
    if (origin !== allowed) return json({ ok: false, error: 'origin_denied' }, 403);
    const headers = {
      'Access-Control-Allow-Origin': allowed, 'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try { return json(await handle(request, env), 200, headers); }
    catch (error) { return json({ ok: false, error: error.status ? error.message : 'network' }, error.status || 502, headers); }
  }
};
