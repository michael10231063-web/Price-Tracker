import { api } from './api.js';
import { ProviderError } from '../server/providers.js';
import { finishGoogleSignIn, googleConfig, hasGoogleSession, recoverGoogleSignIn, signOutGoogle, startGoogleSignIn } from './google-auth.js';

const allowed = [
  ['GET', /^\/api\/(state|session|search|offers\/[\w.-]+)$/],
  ['POST', /^\/api\/(watches|watches\/link|watches\/[\w-]+\/refresh|alerts\/read)$/],
  ['PATCH', /^\/api\/watches\/[\w-]+(?:\/link)?$/],
  ['DELETE', /^\/api\/(alerts|watches\/[\w-]+)$/],
];

const isTrackerRequest = (method, pathname) =>
  allowed.some(([verb, pattern]) => method === verb && pattern.test(pathname));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const headers = { 'Cache-Control': 'no-store' };
    const json = (error, status) => Response.json({ error }, { status, headers });
    const config = googleConfig(env, url);
    if (!config) return json('Google sign-in is unavailable.', 503);

    try {
      const { method } = request;
      const { pathname } = url;
      if (method === 'GET' && pathname === '/api/auth/google/callback') {
        return await finishGoogleSignIn(request, url, config);
      }
      const origin = request.headers.get('Origin');
      if (request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
          ((origin || method !== 'GET') && origin !== url.origin)) return json('Origin not allowed.', 403);

      if ((method === 'GET' || method === 'POST') && pathname === '/api/auth/google') {
        return await startGoogleSignIn(config, method === 'POST');
      }
      if (method === 'POST' && pathname === '/api/auth/google/callback') return await recoverGoogleSignIn(request, config);
      if (method === 'POST' && pathname === '/api/logout') return signOutGoogle();
      if (!await hasGoogleSession(request, config)) return json('Sign in with Google to open your watchlist.', 401);
      if (!isTrackerRequest(method, pathname)) return json('Not found.', 404);
      return await api(request, env, url);
    } catch (error) {
      if (error instanceof ProviderError) return json(error.message, error.status);
      if (error instanceof SyntaxError) return json('Invalid request.', 400);
      console.error('Pricewise request failed', error.name);
      return json('Pricewise could not complete the request.', 500);
    }
  },
};
