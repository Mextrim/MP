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
