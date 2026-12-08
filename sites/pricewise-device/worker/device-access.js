const code = /^[a-f0-9]{64}$/;
const allowed = [
  ['GET', /^\/api\/(state|session|search|offers\/[\w.-]+)$/],
  ['POST', /^\/api\/(watches|watches\/link|watches\/[\w-]+\/refresh|alerts\/read)$/],
  ['PATCH', /^\/api\/watches\/[\w-]+(?:\/link)?$/],
  ['DELETE', /^\/api\/(alerts|watches\/[\w-]+)$/],
];

export function isTrackerRequest(method, pathname) {
  return allowed.some(([verb, pattern]) => method === verb && pattern.test(pathname));
}

const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
async function hash(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

export async function handleDeviceRequest(request, env, url, headers, dispatch) {
  const json = (value, status = 200) => Response.json(value, { status, headers });
  const method = request.method;
  if (!env.DB || !env.PAIR_HASH) return json({ error: 'Device access is unavailable.' }, 503);
  if (url.pathname === '/api/pair' && method === 'POST') {
    const { pair, session } = await request.json();
    const pairing = code.test(pair || '') ? await hash(pair) : '';
    if (!pairing || !env.PAIR_HASH.split(',').includes(pairing) || !code.test(session || '')) {
      return json({ error: 'This setup link is invalid. Open your latest private setup link.' }, 403);
    }
    const sessionHash = await hash(session);
    await env.DB.prepare('INSERT OR IGNORE INTO devices(pairing,session) VALUES(?,?)').bind(pairing, sessionHash).run();
    const device = await env.DB.prepare('SELECT session, revoked FROM devices WHERE pairing=?').bind(pairing).first();
    if (device?.session !== sessionHash || device.revoked) return json({ error: 'This setup link is already connected to another browser.' }, 409);
    return json({ ok: true });
  }
  const session = request.headers.get('Authorization')?.slice(7) || '';
  if (!code.test(session)) return json({ error: 'Use your private setup link to activate this browser.' }, 401);
  const sessionHash = await hash(session);
  const device = await env.DB.prepare('SELECT 1 FROM devices WHERE session=? AND revoked=0').bind(sessionHash).first();
  if (!device) return json({ error: 'This device is no longer connected.' }, 401);
  if (url.pathname === '/api/logout' && method === 'POST') {
    await env.DB.prepare('UPDATE devices SET revoked=1 WHERE session=?').bind(sessionHash).run();
    return json({ ok: true });
  }
  if (!isTrackerRequest(method, url.pathname)) return json({ error: 'Not found.' }, 404);
  return dispatch(request, env, url, headers);
}
