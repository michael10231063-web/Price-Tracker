import { assets } from './assets.generated.js';
import { api } from './api.js';
import { ProviderError } from '../server/providers.js';

const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
const json = (value, status) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      const asset = assets[url.pathname === '/' ? '/index.html' : url.pathname];
      if (!asset) return new Response('Not found', { status: 404 });
      return new Response(decode(asset.bytes), { headers: { 'Content-Type': asset.type, 'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });
    } catch (error) {
      if (error instanceof ProviderError) return json({ error: error.message }, error.status);
      if (error instanceof SyntaxError) return json({ error: 'Invalid request.' }, 400);
      console.error('Pricewise request failed', error.name);
      return json({ error: 'Pricewise could not complete the request.' }, 500);
    }
  },
};
