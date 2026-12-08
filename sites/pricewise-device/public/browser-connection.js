const page = 'https://michael10231063-web.github.io';

window.addEventListener('message', async (event) => {
  if (event.origin !== page || event.source !== window.parent || event.data?.type !== 'pricewise-request') return;
  const { id, envelope } = event.data;
  try {
    const { path, method, session, body: payload } = envelope;
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/') ||
        !['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) throw new TypeError();
    const headers = new Headers();
    if (/^[a-f0-9]{64}$/.test(session || '')) headers.set('Authorization', 'Bearer ' + session);
    if (payload !== undefined) headers.set('Content-Type', 'application/json');
    const response = await fetch(url, {
      method,
      credentials: 'omit',
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw new TypeError();
    const body = await response.text();
    window.parent.postMessage({ type: 'pricewise-response', id, status: response.status, body }, page);
  } catch {
    window.parent.postMessage({ type: 'pricewise-response', id }, page);
  }
});

if (window.parent !== window) window.parent.postMessage({ type: 'pricewise-ready' }, page);
