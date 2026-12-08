import assert from 'node:assert/strict';
import test from 'node:test';
import { finishGoogleSignIn, googleConfig, hasGoogleSession, recoverGoogleSignIn, signOutGoogle, startGoogleSignIn } from '../google-auth.js';

const site = 'https://pricewise.example';
const config = googleConfig({
  GOOGLE_SITE_ORIGIN: site,
  GOOGLE_ALLOWED_EMAIL: 'Owner@example.com',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_SESSION_KEY: 'a'.repeat(64),
}, new URL(site));

async function begin() {
  const start = await startGoogleSignIn(config);
  const authorization = new URL(start.headers.get('Location'));
  const flow = start.headers.getSetCookie()[0].split(';')[0];
  const callback = new URL(config.callback);
  callback.searchParams.set('code', 'test-code');
  callback.searchParams.set('state', authorization.searchParams.get('state'));
  return { authorization, flow, callback };
}

const withCookie = (url, cookie) => new Request(url, { headers: { Cookie: cookie } });

test('the OAuth callback requires matching browser state before exchanging a code', async ({ mock }) => {
  const { flow, callback } = await begin();
  const fetch = mock.method(globalThis, 'fetch', () => assert.fail('unexpected token exchange'));
  const withoutCookie = await finishGoogleSignIn(new Request(callback), callback, config);
  const returned = new URL(withoutCookie.headers.get('Location'), site);
  const hash = new URLSearchParams(returned.hash.slice(1));
  assert.equal(hash.get('google-state'), callback.searchParams.get('state'));
  assert.equal(hash.get('google-code'), callback.searchParams.get('code'));
  callback.searchParams.set('state', 'invalid');
  const wrongState = await finishGoogleSignIn(withCookie(callback, flow), callback, config);
  assert.equal(wrongState.headers.get('Location'), '/?sign-in=failed');
  assert.equal(fetch.mock.callCount(), 0);
});

test('a same-tab recovery requires the signed proof and still verifies the Google account', async ({ mock }) => {
  const start = await startGoogleSignIn(config, true);
  const { proof, state } = await start.json();
  const request = (flow, returnedState = state) => new Request(config.callback, {
    method: 'POST', body: JSON.stringify({ code: 'test-code', state: returnedState, proof: flow }),
  });
  const fetch = mock.method(globalThis, 'fetch', async url => Response.json(
    url.endsWith('/token') ? { access_token: 'recovery-token' } :
      { sub: 'owner-id', email: 'owner@example.com', email_verified: true },
  ));
  assert.equal((await recoverGoogleSignIn(request(proof, 'another-state'), config)).status, 401);
  assert.equal((await recoverGoogleSignIn(request(proof.replace(/^[^.]+/, 'x'.repeat(43))), config)).status, 401);
  assert.equal(fetch.mock.callCount(), 0);
  const complete = await recoverGoogleSignIn(request(proof), config);
  assert.equal(complete.status, 200);
  assert.equal(fetch.mock.callCount(), 2);
  const session = complete.headers.getSetCookie()[1].split(';')[0];
  assert.equal(await hasGoogleSession(withCookie(site, session), config), true);
});

test('the verified owner can sign in with PKCE and a scoped, tamper-resistant session', async ({ mock }) => {
  const { authorization, flow, callback } = await begin();
  assert.equal(authorization.origin, 'https://accounts.google.com');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.get('redirect_uri'), config.callback);

  const fetch = mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(request.redirect, 'manual');
    if (url === 'https://oauth2.googleapis.com/token') {
      const verifier = request.body.get('code_verifier');
      const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(verifier))).toString('base64url');
      assert.equal(challenge, authorization.searchParams.get('code_challenge'));
      assert.equal(request.body.get('code'), 'test-code');
      return Response.json({ access_token: 'test-access-token' });
    }
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
    assert.equal(request.headers.Authorization, 'Bearer test-access-token');
    return Response.json({ sub: 'owner-id', email: 'owner@example.com', email_verified: true });
  });

  const completed = await finishGoogleSignIn(withCookie(callback, flow), callback, config);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(completed.headers.get('Location'), '/');
  const [cleared, issued] = completed.headers.getSetCookie();
  assert.match(cleared, /Max-Age=0/);
  assert.match(issued, /; Path=\/; Secure; HttpOnly; SameSite=Lax/);
  const session = issued.split(';')[0];
  assert.equal(await hasGoogleSession(withCookie(site, session), config), true);
  assert.equal(await hasGoogleSession(withCookie(site, session), { ...config, email: 'other@example.com' }), false);
  const [cookieName, cookieValue] = session.split('=');
  const [expires, nonce, signature] = cookieValue.split('.');
  const replaced = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  assert.equal(await hasGoogleSession(withCookie(site, `${cookieName}=${expires}.${nonce}.${replaced}`), config), false);
  assert.match(signOutGoogle().headers.get('Set-Cookie'), /^__Host-pricewise-session=; Max-Age=0/);
});

test('a Google endpoint redirect is rejected without following it or issuing a session', async ({ mock }) => {
  const { flow, callback } = await begin();
  const fetch = mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(request.redirect, 'manual');
    return Response.redirect('https://example.com/unexpected');
  });
  const completed = await finishGoogleSignIn(withCookie(callback, flow), callback, config);
  assert.equal(completed.headers.get('Location'), '/?sign-in=failed');
  assert.equal(completed.headers.getSetCookie().length, 1);
  assert.equal(fetch.mock.callCount(), 1);
});

test('other Google accounts and unverified email addresses never receive a session', async ({ mock }) => {
  const { flow, callback } = await begin();
  let profile;
  mock.method(globalThis, 'fetch', async (url) => Response.json(
    url.includes('/token') ? { access_token: 'test-access-token' } : profile,
  ));
  for (profile of [
    { sub: 'someone-else', email: 'other@example.com', email_verified: true },
    { sub: 'claimed-owner', email: 'owner@example.com', email_verified: false },
  ]) {
    const result = await finishGoogleSignIn(withCookie(callback, flow), callback, config);
    assert.equal(result.headers.get('Location'), '/?sign-in=denied');
    assert.equal(result.headers.getSetCookie().length, 1);
  }
});
