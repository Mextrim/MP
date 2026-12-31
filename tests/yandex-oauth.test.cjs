const test = require('node:test');
const assert = require('node:assert/strict');

const origin = 'https://mextrim.github.io';
const clientId = 'a'.repeat(32);
const redirectUri = origin + '/MP/';
const verifier = 'b'.repeat(43);
const load = () => import('../yandex-worker/worker.js');
function request(path, body, requestOrigin = origin) {
  return new Request('https://mp-yandex.example' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test('OAuth config exposes only public settings', async () => {
  const { default: worker } = await load();
  const response = await worker.fetch(request('/v1/config'), {
    YANDEX_CLIENT_ID: clientId, YANDEX_CLIENT_SECRET: 'private'
  });
  const data = await response.json();
  assert.equal(data.oauthLogin, true);
  assert.equal(data.clientId, clientId);
  assert.equal(data.redirectUri, redirectUri);
  assert.equal(JSON.stringify(data).includes('private'), false);
});

test('OAuth exchange checks origin and verifier before calling Yandex', async () => {
  const { default: worker } = await load();
  const env = { YANDEX_CLIENT_ID: clientId };
  const body = { code: 'code123', verifier, redirectUri };
  assert.equal((await worker.fetch(request('/v1/oauth/exchange', body, 'https://evil.example'), env)).status, 403);
  assert.equal((await worker.fetch(request('/v1/oauth/exchange', { ...body, verifier: 'short' }), env)).status, 400);
  assert.equal((await worker.fetch(request('/v1/oauth/exchange', { ...body, redirectUri: 'https://evil.example/' }), env)).status, 400);
  assert.equal((await worker.fetch(request('/v1/oauth/exchange', body), {})).status, 503);
  const originalFetch = global.fetch;
  try {
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://oauth.yandex.ru/token');
      assert.equal(options.body.get('grant_type'), 'authorization_code');
      assert.equal(options.body.get('client_id'), clientId);
      assert.equal(options.body.get('code_verifier'), verifier);
      assert.equal(options.body.has('client_secret'), false);
      return Response.json({ access_token: 'test-token' });
    };
    const result = await worker.fetch(request('/v1/oauth/exchange', body), env);
    assert.deepEqual(await result.json(), { ok: true, token: 'test-token' });
  } finally { global.fetch = originalFetch; }
});

test('browser starts PKCE and rejects an uncorrelated callback', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const source = fs.readFileSync('iphone-pwa/yandex.js', 'utf8');
  const start = source.indexOf('function ymBase64Url(');
  const end = source.indexOf('async function ymDeviceLogin(');
  const store = new Map(), messages = [];
  let destination = '', exchanged = false;
  const location = { href: redirectUri, assign(url) { destination = url; } };
  const context = {
    URL, URLSearchParams, TextEncoder, Uint8Array, btoa,
    crypto: require('node:crypto').webcrypto, location,
    sessionStorage: {
      setItem: (k, v) => store.set(k, v), getItem: k => store.get(k),
      removeItem: k => store.delete(k)
    },
    history: { replaceState() {} },
    ym: { server: 'https://mp-yandex.example', oauth: { clientId, redirect: redirectUri } },
    ymStatus: message => messages.push(message), setView() {}, $: () => ({}),
    ymRequest: async () => { exchanged = true; return { token: 'test' }; },
    ymConnect: async () => {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  await vm.runInContext('ymOAuthLogin()', context);
  const auth = new URL(destination);
  assert.equal(auth.origin, 'https://oauth.yandex.ru');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('redirect_uri'), redirectUri);
  const flow = JSON.parse(store.get('mex-ym-oauth'));
  assert.equal(auth.searchParams.get('state'), flow.state);
  location.href = redirectUri + '?code=abc&state=wrong';
  await vm.runInContext('ymResumeLogin()', context);
  assert.equal(exchanged, false);
  assert.equal(store.has('mex-ym-oauth'), false);
  assert.match(messages.at(-1), /проверить запрос/);
});
