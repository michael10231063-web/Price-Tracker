import { assets } from './assets.generated.js';
import { handleDeviceRequest } from './device-access.js';

const page = 'https://michael10231063-web.github.io';
const site = 'https://pricewise-device.yueeen.chatgpt.site';
const upstream = 'https://pricewise-tracker.yueeen.chatgpt.site';
const code = /^[a-f0-9]{64}$/;
const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));

function handle(request, env, url, headers) {
  if (!env.UPSTREAM_TOKEN) return Response.json({ error: 'Device access is unavailable.' }, { status: 503, headers });
  return handleDeviceRequest(request, env, url, headers, forward);
}

async function forward(request, env, url, headers) {
  const method = request.method;
  const json = (value, status) => Response.json(value, { status, headers });
  const destination = new URL(url.pathname + url.search, upstream);
  const outbound = new Headers({ 'OAI-Sites-Authorization': 'Bearer ' + env.UPSTREAM_TOKEN });
  if (request.headers.has('Content-Type')) outbound.set('Content-Type', request.headers.get('Content-Type'));
  const response = await fetch(destination, { method, headers: outbound, body: ['GET','HEAD'].includes(method) ? undefined : request.body, redirect: 'manual' });
  if (!response.headers.get('Content-Type')?.includes('application/json')) return json({ error: 'The private tracker is unavailable.' }, 502);
  headers.set('Content-Type', 'application/json');
  return new Response(response.body, { status: response.status, headers });
}

async function browserRequest(request, env, headers) {
  const json = (value, status) => Response.json(value, { status, headers });
  if (request.method !== 'POST' || request.headers.get('Origin') !== page ||
      !request.headers.get('Content-Type')?.toLowerCase().startsWith('text/plain')) {
    return json({ error: 'Origin not allowed.' }, 403);
  }
  const body = await request.text();
  if (body.length > 24_000) return json({ error: 'Request too large.' }, 413);
  let envelope;
  try { envelope = JSON.parse(body); } catch { return json({ error: 'Invalid request.' }, 400); }
  if (!envelope || typeof envelope.path !== 'string' || !envelope.path.startsWith('/api/') ||
      !['GET', 'POST', 'PATCH', 'DELETE'].includes(envelope.method)) return json({ error: 'Invalid request.' }, 400);
  const url = new URL(envelope.path, site);
  if (url.origin !== site) return json({ error: 'Invalid request.' }, 400);
  const forwarded = new Headers();
  if (code.test(envelope.session || '')) forwarded.set('Authorization', 'Bearer ' + envelope.session);
  const init = { method: envelope.method, headers: forwarded };
  if (envelope.body !== undefined && envelope.method !== 'GET') {
    forwarded.set('Content-Type', 'application/json');
    init.body = JSON.stringify(envelope.body);
  }
  return handle(new Request(url, init), env, url, headers);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      const asset = assets[url.pathname === '/' ? '/index.html' : url.pathname];
      if (!asset) return new Response('Not found', { status: 404 });
      const headers = new Headers({ 'Content-Type': asset.type, 'Referrer-Policy': 'no-referrer' });
      if (url.pathname === '/browser-connection.html') {
        headers.set('Content-Security-Policy', `default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors ${page}`);
        headers.set('Cache-Control', 'no-store');
      }
      return new Response(decode(asset.bytes), { headers });
    }
    const origin = request.headers.get('Origin');
    const headers = new Headers({
      'Cache-Control': 'no-store', 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    });
    if (origin && origin !== page && origin !== site) return Response.json({ error: 'Origin not allowed.' }, { status: 403 });
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try {
      if (url.pathname === '/api/browser') return await browserRequest(request, env, headers);
      return await handle(request, env, url, headers);
    }
    catch { return Response.json({ error: 'Pricewise could not finish this request.' }, { status: 502, headers }); }
  },
};
