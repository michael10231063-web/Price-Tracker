const flowKey = 'pricewise-google-flow';
let recovery;

function request(path, body) {
  return fetch(path, {
    method: 'POST',
    referrerPolicy: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

export async function startGoogleLogin() {
  const response = await request('/api/auth/google');
  if (!response.ok) throw new Error('Could not start Google sign-in. Try again.');
  const { authorizationUrl, state, proof } = await response.json();
  try { sessionStorage.setItem(flowKey, JSON.stringify({ state, proof })); }
  catch { /* The server can still use the secure cookie when tab storage is unavailable. */ }
  location.assign(authorizationUrl);
}

async function recoverGoogleReturn() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const code = hash.get('google-code');
  const state = hash.get('google-state');
  if (!code && !state) return;

  const url = new URL(location.href);
  url.hash = '';
  history.replaceState(null, '', url);
  let flow;
  try {
    flow = JSON.parse(sessionStorage.getItem(flowKey) ?? 'null');
    sessionStorage.removeItem(flowKey);
  } catch { /* A missing flow cannot be resumed. */ }

  let reason = 'failed';
  if (code && state && flow?.state === state) {
    try {
      const response = await request('/api/auth/google/callback', { code, state, proof: flow.proof });
      if (response.ok) return;
      const result = await response.json();
      if (result.error === 'denied') reason = 'denied';
    } catch { /* The login screen supports retrying the OAuth flow. */ }
  }
  url.searchParams.set('sign-in', reason);
  history.replaceState(null, '', url);
}

export function completeGoogleReturn() {
  recovery ??= recoverGoogleReturn();
  return recovery;
}
