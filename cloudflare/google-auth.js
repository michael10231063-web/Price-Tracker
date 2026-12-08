const callbackPath = '/api/auth/google/callback';
const flowCookie = '__Host-pricewise-google-flow';
const sessionCookie = '__Host-pricewise-session';
const flowSeconds = 1200;
const sessionSeconds = 30 * 86400;
const encoder = new TextEncoder();
const secretPattern = /^[A-Za-z0-9_-]{43}$/;

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64url(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

const randomSecret = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

function cookie(name, value, maxAge) {
  return `${name}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

function readCookie(request, name) {
  return request.headers.get('Cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(name + '='))?.slice(name.length + 1) ?? '';
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

export function googleConfig(env, url) {
  const email = env.GOOGLE_ALLOWED_EMAIL?.trim().toLowerCase();
  if (url.origin !== env.GOOGLE_SITE_ORIGIN || !email || !env.GOOGLE_CLIENT_ID ||
      !env.GOOGLE_CLIENT_SECRET || !(env.GOOGLE_SESSION_KEY?.length >= 32)) return null;
  return {
    email, origin: url.origin, callback: url.origin + callbackPath,
    clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, sessionKey: env.GOOGLE_SESSION_KEY,
  };
}

export async function startGoogleSignIn(config, browserRequest = false) {
  const state = randomSecret();
  const verifier = randomSecret();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorize.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.callback, response_type: 'code',
    scope: 'openid email', state, code_challenge: challenge, code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  const payload = [state, verifier, Date.now() + flowSeconds * 1000].join('.');
  const proof = payload + '.' + await sign(config, 'flow', payload);
  const setFlow = cookie(flowCookie, proof, flowSeconds);
  if (!browserRequest) return redirect(authorize.href, [setFlow]);
  return Response.json({ authorizationUrl: authorize.href, state, proof }, {
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': setFlow },
  });
}

async function sign(config, purpose, payload, signature) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(config.sessionKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const scope = [config.origin, config.clientId, config.email];
  if (purpose !== 'session') scope.push(purpose);
  const message = encoder.encode(JSON.stringify([...scope, payload]));
  if (signature) return crypto.subtle.verify('HMAC', key, fromBase64url(signature), message);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, message)));
}

async function googleProfile(config, code, verifier) {
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: config.callback,
      client_id: config.clientId, client_secret: config.clientSecret,
    }),
    redirect: 'manual',
  });
  if (!token.ok) {
    const problem = await token.json().catch(() => ({}));
    const code = ['invalid_client', 'invalid_grant', 'invalid_request', 'redirect_uri_mismatch'].includes(problem.error)
      ? problem.error : 'other';
    console.warn('Google token exchange rejected', token.status, code);
    throw new Error('Google token exchange failed');
  }
  const { access_token: accessToken } = await token.json();
  if (typeof accessToken !== 'string' || !accessToken) throw new Error('Google returned no access token');
  const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + accessToken },
    redirect: 'manual',
  });
  if (!profile.ok) {
    console.warn('Google account lookup rejected', profile.status);
    throw new Error('Google account lookup failed');
  }
  return profile.json();
}

async function flowVerifier(config, proof, returnedState) {
  if (typeof proof !== 'string' || proof.length > 160) return null;
  const parts = proof.split('.');
  const [state, verifier, expires, signature] = parts;
  if (parts.length !== 4 || !secretPattern.test(state ?? '') || !secretPattern.test(verifier ?? '') ||
      !secretPattern.test(signature ?? '') || !/^\d{13}$/.test(expires) ||
      state !== returnedState || Number(expires) <= Date.now()) return null;
  return await sign(config, 'flow', [state, verifier, expires].join('.'), signature) ? verifier : null;
}

async function completeSignIn(config, code, verifier) {
  let profile;
  try {
    profile = await googleProfile(config, code, verifier);
  } catch {
    return { error: 'failed' };
  }
  if (profile?.email_verified !== true || typeof profile.email !== 'string' ||
      profile.email.toLowerCase() !== config.email || !profile.sub) return { error: 'denied' };
  const payload = (Date.now() + sessionSeconds * 1000) + '.' + randomSecret();
  const signature = await sign(config, 'session', payload);
  return { session: cookie(sessionCookie, payload + '.' + signature, sessionSeconds) };
}

export async function finishGoogleSignIn(request, url, config) {
  const clearFlow = cookie(flowCookie, '', 0);
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (url.searchParams.has('error') || !code || code.length > 2048 || !secretPattern.test(state ?? '')) {
    return redirect('/?sign-in=failed', [clearFlow]);
  }
  const proof = readCookie(request, flowCookie);
  const [legacyState, legacyVerifier] = proof.split('.');
  const verifier = proof.length === 87 && legacyState === state && secretPattern.test(legacyVerifier ?? '')
    ? legacyVerifier : await flowVerifier(config, proof, state);
  if (!verifier) {
    console.info('Google callback continuing in original browser tab');
    const returned = new URLSearchParams({ 'google-code': code, 'google-state': state });
    return redirect('/#' + returned, [clearFlow]);
  }
  const { error, session } = await completeSignIn(config, code, verifier);
  return error ? redirect('/?sign-in=' + error, [clearFlow]) : redirect('/', [clearFlow, session]);
}

export async function recoverGoogleSignIn(request, config) {
  const { code, state, proof } = await request.json();
  const verifier = await flowVerifier(config, proof, state);
  const result = !verifier || typeof code !== 'string' || !code || code.length > 2048
    ? { error: 'failed' } : await completeSignIn(config, code, verifier);
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookie(flowCookie, '', 0));
  if (result.error) return Response.json({ error: result.error }, { status: 401, headers });
  headers.append('Set-Cookie', result.session);
  return Response.json({ ok: true }, { headers });
}

export async function hasGoogleSession(request, config) {
  const parts = readCookie(request, sessionCookie).split('.');
  const [expires, nonce, signature] = parts;
  if (parts.length !== 3 || !/^\d{13}$/.test(expires) || Number(expires) <= Date.now() ||
      !secretPattern.test(nonce) || !secretPattern.test(signature)) return false;
  return sign(config, 'session', expires + '.' + nonce, signature);
}

export function signOutGoogle() {
  return Response.json({ ok: true }, {
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie(sessionCookie, '', 0) },
  });
}
