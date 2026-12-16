import { amountOf, createProviders, getRates, markets, ProviderError } from '../server/providers.js';
import { matchProductLink, resolveProductLink, retailOffer } from '../server/links.js';

const day = 86_400_000;
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const empty = () => ({ watches: [], alerts: [], rates: {}, ratesAt: 0 });
const redact = ({ identity, lookup, armed, nextCheck, ...item }) => item;
const sameOffer = (first, second) =>
  first.provider === second.provider && first.market === second.market && first.identity === second.identity;

async function read(db) {
  const row = await db.prepare('SELECT version,value FROM pricewise_state WHERE id=1').first();
  return row ? { version: row.version, state: JSON.parse(row.value) } : { version: -1, state: empty() };
}

async function change(db, edit) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const { state, version } = await read(db);
    const answer = edit(state);
    const query = version < 0
      ? db.prepare('INSERT OR IGNORE INTO pricewise_state (id,version,value) VALUES (1,0,?)').bind(JSON.stringify(state))
      : db.prepare('UPDATE pricewise_state SET version=version+1,value=? WHERE id=1 AND version=?').bind(JSON.stringify(state), version);
    if ((await query.run()).meta.changes) return answer;
  }
  throw new ProviderError('The watchlist is busy. Try again shortly.', 409);
}

function find(state, id) {
  const watch = state.watches.find(item => item.id === id);
  if (!watch) throw new ProviderError('Listing not found.', 404);
  return watch;
}

function evaluate(state, watch, at) {
  if (!watch.target || watch.status !== 'current') return;
  if (watch.amount > watch.target) { watch.armed = true; return; }
  if (!watch.armed) return;
  watch.armed = false;
  state.alerts.unshift({
    id: crypto.randomUUID(), watch_id: watch.id, title: watch.title, store: watch.store, market: watch.market,
    currency: watch.currency, amount: watch.amount, target: watch.target, at, read_at: null,
  });
  state.alerts.length = Math.min(150, state.alerts.length);
}

function providersFor(env) {
  const cap = Number(env.SERPAPI_MONTHLY_CAP) || 250;
  return createProviders({
    serpKey: env.SERPAPI_KEY, oneBoundKey: env.ONEBOUND_KEY, oneBoundSecret: env.ONEBOUND_SECRET,
    async reserve(provider) {
      const monthlyCap = provider === 'serp' ? cap : (Number(env.ONEBOUND_MONTHLY_CAP) || 250);
      const result = await env.DB.prepare(`INSERT INTO pricewise_usage (provider,month,calls) VALUES (?,?,1)
        ON CONFLICT(provider,month) DO UPDATE SET calls=calls+1 WHERE calls < ?`)
        .bind(provider, new Date().toISOString().slice(0, 7), monthlyCap).run();
      if (!result.meta.changes) throw new ProviderError('The monthly provider budget was reached.', 429);
    },
  });
}

async function key(env) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(env.TICKET_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
async function ticket(env, kind, value) {
  const payload = new TextEncoder().encode(JSON.stringify({ kind, value, until: Date.now() + 600_000 }));
  return encode(payload) + '.' + encode(new Uint8Array(await crypto.subtle.sign('HMAC', await key(env), payload)));
}
async function readTicket(env, encoded, kind) {
  try {
    const [body, mac] = encoded.split('.');
    const payload = decode(body);
    if (!await crypto.subtle.verify('HMAC', await key(env), decode(mac), payload)) throw Error();
    const token = JSON.parse(new TextDecoder().decode(payload));
    if (token.kind !== kind || token.until < Date.now()) throw Error();
    return token.value;
  } catch { throw new ProviderError('This offer expired. Search again.', 400); }
}
function target(value, item) {
  if (value == null || value === '') return null;
  if (item.alertable === false) throw new ProviderError('This offer does not support alerts.', 400);
  const n = amountOf(value, item.currency);
  if (!n) throw new ProviderError('Enter a valid target price.', 400);
  return n;
}
function group(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) throw new ProviderError('Enter a product name of 1–120 characters.', 400);
  return value.trim();
}

async function add(env, item, input = {}) {
  return change(env.DB, state => {
    const existing = state.watches.find(row => sameOffer(row, item));
    if (existing) return { watch: redact(existing), created: false };
    if (state.watches.length >= 80) throw new ProviderError('The watchlist has reached 80 listings.', 409);
    const now = Date.now();
    const watch = {
      ...item, id: crypto.randomUUID(), group: group(input.group ?? item.title.slice(0, 120)),
      target: target(input.target, item), status: 'current', checkedAt: now, observedAt: now,
      nextCheck: now + day, armed: true, history: [{ at: now, amount: item.amount, discount: item.discount ?? null }],
    };
    state.watches.push(watch);
    evaluate(state, watch, now);
    return { watch: redact(watch), created: true };
  });
}

function requireLinkRevision(watch, revision) {
  if (revision !== (watch.linkRevision ?? 0)) {
    throw new ProviderError('The listing link has changed. Reopen its details and try again.', 409);
  }
}

async function replaceLink(env, providers, previous, input) {
  requireLinkRevision(previous, input.revision);
  const quote = await resolveProductLink(input.url, providers);
  if (quote.currency !== previous.currency) {
    throw new ProviderError(`Use a listing priced in ${previous.currency} to keep the price history comparable.`, 422);
  }
  if (quote.alertable === false) {
    throw new ProviderError('Choose a listing with one verified price.', 422);
  }

  return change(env.DB, state => {
    const item = find(state, previous.id);
    requireLinkRevision(item, input.revision);
    if (state.watches.some(watch => watch.id !== item.id && sameOffer(watch, quote))) {
      throw new ProviderError('This offer is already tracked by another listing.', 409);
    }
    const now = Math.max(Date.now(), (item.checkedAt ?? 0) + 1, (item.observedAt ?? 0) + 1, (item.history.at(-1)?.at ?? 0) + 1);
    const replacement = {
      ...quote,
      id: item.id, group: item.group, target: item.target, armed: item.armed,
      linkRevision: input.revision + 1,
      status: 'current', checkedAt: now, observedAt: now, nextCheck: now + day,
      history: [...item.history, { at: now, amount: quote.amount, discount: quote.discount ?? null }],
    };
    state.watches[state.watches.indexOf(item)] = replacement;
    evaluate(state, replacement, now);
    return redact(replacement);
  });
}

async function refresh(env, adapters, id, manual) {
  const start = Date.now();
  const watch = await change(env.DB, state => {
    const item = find(state, id);
    if (item.checkedAt > start - 60_000 || (!manual && item.nextCheck > start)) return null;
    item.checkedAt = start;
    item.nextCheck = start + 3_600_000;
    return item;
  });
  if (!watch) return 'skipped';
  let quote;
  let failed;
  try {
    if (watch.provider === 'retail') {
      const link = matchProductLink(watch.lookup.url);
      if (link) quote = await retailOffer(link);
    } else {
      quote = await adapters[watch.provider]?.refresh(watch);
    }
  } catch (error) { failed = error; }
  const now = Date.now();
  const result = await change(env.DB, state => {
    const item = state.watches.find(row => row.id === id);
    if (!item || item.checkedAt !== start) return null;
    if (failed) { item.status = 'stale'; return redact(item); }
    if (!quote || quote.currency !== item.currency || quote.basis !== item.basis || quote.identity !== item.identity) {
      item.status = 'unavailable'; item.nextCheck = now + day; return redact(item);
    }
    const point = { at: now, amount: quote.amount, discount: quote.discount ?? null };
    item.history = [...item.history.filter(row => row.at >= now - 90 * day), point];
    Object.assign(item, { status: 'current', amount: point.amount, discount: point.discount, observedAt: now, nextCheck: now + day });
    evaluate(state, item, now);
    return redact(item);
  });
  if (failed && manual) throw failed;
  return result;
}

export async function api(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return json({ error: 'Cross-site requests are disabled.' }, 403);
  if (path === '/api/session') return json({ authenticated: true, demo: false });
  if (!env.DB) throw new ProviderError('Hosted storage is not configured.', 503);
  const providers = providersFor(env);
  if (path === '/api/state') {
    // Check only metadata for repeat requests. Private prices stay in the open tab.
    const previous = request.headers.get('If-None-Match');
    const month = new Date().toISOString().slice(0, 7);
    const [snapshot, budget] = await Promise.all([
      previous ? env.DB.prepare('SELECT version FROM pricewise_state WHERE id=1').first() : read(env.DB),
      env.DB.prepare('SELECT provider,calls FROM pricewise_usage WHERE month=?').bind(month).all(),
    ]);
    const usage = Object.fromEntries(budget.results.map(row => [row.provider, row.calls]));
    const budgets = {
      serp: { cap: Number(env.SERPAPI_MONTHLY_CAP) || 250, used: usage.serp || 0 },
      onebound: { cap: Number(env.ONEBOUND_MONTHLY_CAP) || 250, used: usage.onebound || 0 },
    };
    const settings = [month, budgets.serp.used, budgets.serp.cap, budgets.onebound.used,
      budgets.onebound.cap, Number(Boolean(providers.ready.google)), Number(Boolean(providers.ready.onebound))].join('-');
    const headers = version => ({
      'Cache-Control': 'private, no-store',
      ETag: `W/"pw1-${version}-${settings}"`,
    });
    const current = headers(snapshot?.version ?? -1);
    if (previous === current.ETag) return new Response(null, {status: 304, headers: current});
    const {state, version} = previous ? await read(env.DB) : snapshot;
    return Response.json({
      watches: state.watches.map(redact), alerts: state.alerts, rates: state.rates, checkHours: 24,
      providers: providers.ready, demo: false, pushEnabled: false, budgets,
    }, {headers: headers(version)});
  }
  if (path === '/api/search' && method === 'GET') {
    const market = url.searchParams.get('market');
    const query = (url.searchParams.get('q') || '').trim();
    if (query.length < 2 || query.length > 100 || !Object.hasOwn(markets, market)) throw new ProviderError('Enter a model or product name and select a market.', 400);
    let rows;
    let failures = [];
    if (market === 'CN') {
      const stores = ['taobao', 'jd', 'pinduoduo'];
      const results = await Promise.allSettled(stores.map(name => providers.adapters[name].search(query)));
      failures = results.flatMap((item, index) => item.status === 'rejected' ? [stores[index]] : []);
      if (failures.length === stores.length) throw results[0].reason;
      rows = results.flatMap(item => item.status === 'fulfilled' ? item.value : []);
    } else rows = await providers.adapters.google.search(query, market);
    return json({ failures, results: await Promise.all(rows.map(async item => {
      const { token, ...publicItem } = item;
      return { ...publicItem, ticket: await ticket(env, 'product', item) };
    })) });
  }
  if (path.startsWith('/api/offers/') && method === 'GET') {
    const item = await readTicket(env, path.slice('/api/offers/'.length), 'product');
    return json({ offers: await Promise.all((await providers.adapters[item.provider].offers(item))
      .map(async offer => ({ ...redact(offer), ticket: await ticket(env, 'offer', offer) }))) });
  }
  if (path === '/api/watches/link' && method === 'POST') {
    const input = await request.json();
    const result = await add(env, await resolveProductLink(input.url, providers));
    return json(result, result.created ? 201 : 200);
  }
  if (path === '/api/watches' && method === 'POST') {
    const input = await request.json();
    const result = await add(env, await readTicket(env, input.ticket, 'offer'), input);
    if (!result.created) throw new ProviderError('This listing is already on your watchlist.', 409);
    return json(result.watch, 201);
  }
  const listing = path.match(/^\/api\/watches\/([\w-]+)(?:\/(refresh|link))?$/);
  if (listing) {
    const [, id, action] = listing;
    if (action === 'refresh' && method === 'POST') {
      const result = await refresh(env, providers.adapters, id, true);
      if (result === 'skipped') {
        return json({ error: 'This listing was just checked. Try again in a minute.', code: 'recently_checked' }, 429);
      }
      return json(result);
    }
    if (action === 'link' && method === 'PATCH') {
      const input = await request.json();
      if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0) {
        throw new ProviderError('Invalid listing link update.', 400);
      }
      const { state } = await read(env.DB);
      return json(await replaceLink(env, providers, find(state, id), input));
    }
    if (!action && method === 'PATCH') {
      const input = await request.json();
      return json(await change(env.DB, current => {
        const item = find(current, id);
        if (input.group !== undefined) item.group = group(input.group);
        if (input.target !== undefined) {
          const newTarget = target(input.target, item);
          if (newTarget !== item.target) { item.target = newTarget; item.armed = true; evaluate(current, item, Date.now()); }
        }
        return redact(item);
      }));
    }
    if (!action && method === 'DELETE') {
      await change(env.DB, current => {
        find(current, id);
        current.watches = current.watches.filter(item => item.id !== id);
        current.alerts.forEach(alert => { if (alert.watch_id === id) alert.watch_id = null; });
      });
      return json({ ok: true });
    }
  }
  if (path === '/api/alerts/read' && method === 'POST') {
    await change(env.DB, current => current.alerts.forEach(alert => { alert.read_at ??= Date.now(); }));
    return json({ ok: true });
  }
  if (path === '/api/alerts' && method === 'DELETE') {
    const { ids } = await request.json() ?? {};
    if (!Array.isArray(ids) || ids.length > 150 || ids.some(id => typeof id !== 'string' || id.length > 128)) {
      throw new ProviderError('Invalid alert history selection.', 400);
    }
    const removing = new Set(ids);
    await change(env.DB, current => {
      current.alerts = current.alerts.filter(alert => !removing.has(alert.id));
    });
    return json({ ok: true });
  }
  if (path === '/api/logout' && method === 'POST') return json({ ok: true });
  if (path === '/api/maintenance/refresh' && method === 'POST') {
    const { state } = await read(env.DB);
    if (Date.now() - state.ratesAt > day) {
      try {
        const rates = await getRates();
        await change(env.DB, current => { current.rates = rates; current.ratesAt = Date.now(); });
      } catch { /* Last known daily rates are retained. */ }
    }
    const due = state.watches.filter(item => item.nextCheck <= Date.now()).slice(0, 15);
    const outcomes = await Promise.allSettled(due.map(item => refresh(env, providers.adapters, item.id, false)));
    return json({ due: due.length, remaining: Math.max(0, state.watches.filter(item => item.nextCheck <= Date.now()).length - due.length),
      checked: outcomes.filter(row => row.status === 'fulfilled' && row.value && row.value !== 'skipped').length,
      failed: outcomes.filter(row => row.status === 'rejected' || row.value?.status === 'stale').length });
  }
  if (path === '/api/maintenance/import' && method === 'POST') {
    if (!env.IMPORT_KEY || request.headers.get('X-Import-Key') !== env.IMPORT_KEY) return json({ error: 'Import not authorized.' }, 403);
    const source = await request.json();
    if (!Array.isArray(source.watches) || source.watches.length > 80 || !Array.isArray(source.alerts)) return json({ error: 'Invalid migration data.' }, 400);
    return json(await change(env.DB, current => {
      if (current.importedAt) throw new ProviderError('The watchlist has already been imported.', 409);
      if (current.watches.length || current.alerts.length) throw new ProviderError('The hosted watchlist already contains data.', 409);
      current.watches = source.watches;
      current.alerts = source.alerts;
      current.rates = source.rates || {};
      current.ratesAt = source.ratesAt || 0;
      current.importedAt = Date.now();
      return { watches: current.watches.length, alerts: current.alerts.length };
    }));
  }
  return json({ error: 'Not found.' }, 404);
}
