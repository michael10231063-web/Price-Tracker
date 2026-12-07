import express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import webpush from 'web-push';
import { amountOf, createProviders, getRates, markets, ProviderError } from './providers.js';
import { demoAmount, demoListings } from './demo.js';
import { createStore } from './store.js';
import { matchProductLink, resolveProductLink, retailOffer } from './links.js';

const app = express();
const demo = process.env.DEMO_MODE === '1';
const owner = process.env.OWNER_PASSPHRASE;
if (!demo && (!owner || owner.length < 12)) throw new Error('Set OWNER_PASSPHRASE to at least 12 characters, or use DEMO_MODE=1 for a sample workspace.');

const hour = 3_600_000;
const day = 24 * hour;
const period = (Number(process.env.CHECK_INTERVAL_HOURS) || 24) * hour;
if (!Number.isFinite(period) || period < hour) throw new Error('CHECK_INTERVAL_HOURS must be at least 1.');
const database = process.env.DB_PATH || (demo ? 'data/demo.sqlite' : 'data/pricewise.sqlite');
mkdirSync(dirname(database), { recursive: true });
const store = createStore(database);
const { db } = store;
const mode = demo ? 'demo' : 'live';
if (store.setting('mode') && store.setting('mode') !== mode) throw new Error('Use separate databases for demo and live mode.');
store.set('mode', mode);
const secret = store.setting('sessionSecret') || randomBytes(32).toString('hex');
store.set('sessionSecret', secret);
const keys = store.setting('pushKeys') || webpush.generateVAPIDKeys();
store.set('pushKeys', keys);
if (!demo && process.env.VAPID_SUBJECT) webpush.setVapidDetails(process.env.VAPID_SUBJECT, keys.publicKey, keys.privateKey);

const capOf = value => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 250;
const caps = { serp: capOf(process.env.SERPAPI_MONTHLY_CAP), onebound: capOf(process.env.ONEBOUND_MONTHLY_CAP) };
const providers = createProviders({
  reserve: provider => store.reserve(provider, caps[provider]),
  serpKey: process.env.SERPAPI_KEY,
  oneBoundKey: process.env.ONEBOUND_KEY,
  oneBoundSecret: process.env.ONEBOUND_SECRET,
});

if (demo && !store.setting('seeded')) {
  const now = Date.now();
  demoListings.slice(0, 4).forEach((listing, index) => {
    const at = now - (index + 1) * 3_600_000;
    const { history, target, ...offer } = listing;
    const watch = store.add(offer, listing.title, target, at, period);
    history.slice(0, -1).forEach((amount, point) => {
      db.prepare('INSERT OR IGNORE INTO observations (watch_id, at, amount) VALUES (?, ?, ?)')
        .run(watch.id, at - (history.length - 1 - point) * 2.4 * day, Math.round(amount * (listing.currency === 'JPY' ? 1 : 100)));
    });
  });
  store.set('seeded', true);
}

app.disable('x-powered-by');
app.use(express.json({ limit: '24kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.get('Sec-Fetch-Site') === 'cross-site') return res.sendStatus(403);
  next();
});

function sign(value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function equal(a, b) {
  const first = Buffer.from(String(a ?? ''));
  const second = Buffer.from(String(b ?? ''));
  return first.length === second.length && timingSafeEqual(first, second);
}

function loggedIn(req) {
  if (demo) return true;
  const token = req.get('cookie')?.match(/(?:^|;\s*)pricewise=([^;]+)/)?.[1];
  const [expires, signature] = token?.split('.') || [];
  return Number(expires) > Date.now() && equal(signature, sign(expires + ':' + owner));
}

function sessionCookie(req, res, maxAge) {
  const expires = String(Date.now() + maxAge);
  res.cookie('pricewise', expires + '.' + sign(expires + ':' + owner), {
    maxAge, httpOnly: true, sameSite: 'strict', secure: req.secure || req.get('x-forwarded-proto') === 'https',
  });
}

let loginFailures = 0;
let loginWindow = Date.now();
app.get('/api/session', (req, res) => res.json({ authenticated: loggedIn(req), demo }));
app.post('/api/login', (req, res) => {
  if (Date.now() - loginWindow > 10 * 60_000) {
    loginWindow = Date.now();
    loginFailures = 0;
  }
  if (loginFailures >= 10) throw new ProviderError('Too many attempts. Try again in a few minutes.', 429);
  if (!demo && !equal(req.body?.passphrase, owner)) {
    loginFailures++;
    throw new ProviderError('That passphrase is incorrect.', 401);
  }
  loginFailures = 0;
  sessionCookie(req, res, 30 * day);
  res.json({ authenticated: true, demo });
});
app.use('/api', (req, res, next) => loggedIn(req) ? next() : res.status(401).json({ error: 'Sign in to continue.' }));
app.post('/api/logout', (req, res) => {
  sessionCookie(req, res, 0);
  res.json({ ok: true });
});

const publicWatch = ({ identity, lookup, ...watch }) => watch;
const demoRates = {
  USD: { rate: 7.8, date: null }, JPY: { rate: 0.051, date: null }, CNY: { rate: 1.08, date: null },
};

app.get('/api/state', (req, res) => {
  const watches = store.list(Date.now() - 90 * day).map(publicWatch);
  const alerts = db.prepare('SELECT * FROM alerts ORDER BY at DESC LIMIT 150').all();
  const usage = db.prepare('SELECT provider, calls FROM usage WHERE month = ?').all(new Date().toISOString().slice(0, 7));
  res.json({
    watches, alerts, demo, rates: { ...(demo ? demoRates : {}), ...store.setting('rates') },
    providers: providers.ready, pushEnabled: !demo && Boolean(process.env.VAPID_SUBJECT), publicKey: keys.publicKey,
    budgets: Object.fromEntries(Object.entries(caps).map(([name, cap]) => [name, { cap, used: usage.find(row => row.provider === name)?.calls || 0 }])),
    checkHours: period / hour,
  });
});

const tickets = new Map();
function ticket(value) {
  if (tickets.size >= 1500) tickets.delete(tickets.keys().next().value);
  const id = randomBytes(18).toString('base64url');
  tickets.set(id, { value, expires: Date.now() + 15 * 60_000 });
  return id;
}

function readTicket(id, type) {
  const record = tickets.get(id);
  if (!record || record.expires <= Date.now() || record.value.type !== type) {
    throw new ProviderError('This result expired. Run the search again.', 400);
  }
  return record.value.item;
}

app.get('/api/search', async (req, res) => {
  const query = String(req.query.q ?? '').trim();
  const market = String(req.query.market ?? '');
  if (query.length < 2 || query.length > 100 || !Object.hasOwn(markets, market)) {
    throw new ProviderError('Enter a model or product name and select a market.', 400);
  }
  let rows;
  let failures = [];
  if (demo) {
    const words = query.toLowerCase().split(/\s+/);
    rows = demoListings.filter(item => item.market === market && words.every(word => (item.title + ' ' + item.store).toLowerCase().includes(word)));
  } else if (market === 'CN') {
    const stores = ['taobao', 'jd', 'pinduoduo'];
    const results = await Promise.allSettled(stores.map(platform => providers.adapters[platform].search(query)));
    failures = results.flatMap((result, index) => result.status === 'rejected' ? [stores[index]] : []);
    if (failures.length === stores.length) throw results[0].reason;
    rows = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  } else {
    rows = await providers.adapters.google.search(query, market);
  }
  res.json({
    failures,
    results: rows.map(item => {
      const { token, lookup, identity, history, target, ...result } = item;
      return { ...result, ticket: ticket({ type: 'product', item }) };
    }),
  });
});

app.get('/api/offers/:ticket', async (req, res) => {
  const product = readTicket(req.params.ticket, 'product');
  const offers = demo ? [product] : await providers.adapters[product.provider].offers(product);
  res.json({ offers: offers.map(item => ({ ...publicWatch(item), ticket: ticket({ type: 'offer', item }) })) });
});

function targetAmount(value, listing) {
  if (value === null || value === '' || value === undefined) return null;
  if (listing.alertable === false) throw new ProviderError('This listing has several variants and does not expose a verified variant price for alerts.', 400);
  const target = amountOf(value, listing.currency);
  if (target === null) throw new ProviderError('Enter a valid positive target price in ' + listing.currency + '.', 400);
  return target;
}

function groupName(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 120) {
    throw new ProviderError('Enter a product name of 1–120 characters.', 400);
  }
  return value.trim();
}

function readWatch(id) {
  const watch = store.get(id);
  if (!watch) throw new ProviderError('This listing is no longer on your watchlist.', 404);
  return watch;
}

app.post('/api/watches', (req, res) => {
  const { ticket: id, group, target } = req.body || {};
  const { history, target: sampleTarget, ...offer } = readTicket(id, 'offer');
  const watch = store.add(offer, groupName(group ?? offer.title), targetAmount(target, offer), Date.now(), period);
  res.status(201).json(publicWatch(watch));
});

app.post('/api/watches/link', async (req, res) => {
  const listing = await resolveProductLink(req.body?.url, providers);
  const current = store.getByIdentity(listing);
  if (current) return res.json({ watch: publicWatch(current), created: false });
  const watch = store.add(listing, groupName(listing.title.slice(0, 120)), null, Date.now(), period);
  res.status(201).json({ watch: publicWatch(watch), created: true });
});

app.patch('/api/watches/:id', (req, res) => {
  const watch = readWatch(req.params.id);
  const { group, target } = req.body || {};
  const changes = {
    ...(group !== undefined ? { group: groupName(group) } : {}),
    ...(target !== undefined ? { target: targetAmount(target, watch) } : {}),
  };
  res.json(publicWatch(store.update(watch.id, changes, Date.now())));
});
app.delete('/api/watches/:id', (req, res) => {
  db.prepare('DELETE FROM watches WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

const inFlight = new Map();
async function refreshPrice(id, manual = false) {
  if (inFlight.has(id)) return inFlight.get(id);
  const watch = readWatch(id);
  if (manual && watch.provider !== 'demo' && watch.checkCount && Date.now() - watch.checkedAt < 60_000) {
    throw new ProviderError('This listing was just checked. Try again in a minute.', 429);
  }
  const task = (async () => {
    try {
      let offer;
      if (watch.provider === 'demo') {
        offer = { ...watch, amount: demoAmount(watch, watch.checkCount) };
      } else if (watch.provider === 'retail') {
        const link = matchProductLink(watch.lookup.url);
        if (link) offer = await retailOffer(link);
      } else {
        offer = await providers.adapters[watch.provider].refresh(watch);
      }
      if (!offer || offer.currency !== watch.currency || offer.identity !== watch.identity ||
          offer.basis !== watch.basis || !offer.amount) {
        return store.failed(id, 'unavailable', Date.now(), period);
      }
      return store.observed(id, offer.amount, Date.now(), period, offer.discount);
    } catch (error) {
      store.failed(id, 'stale', Date.now(), hour);
      if (manual) throw error;
    }
  })();
  inFlight.set(id, task);
  try {
    return await task;
  } finally {
    inFlight.delete(id);
  }
}

app.post('/api/watches/:id/refresh', async (req, res) => {
  const watch = await refreshPrice(req.params.id, true);
  res.json(watch ? publicWatch(watch) : null);
});

app.post('/api/alerts/read', (req, res) => {
  db.prepare('UPDATE alerts SET read_at = ? WHERE read_at IS NULL').run(Date.now());
  res.json({ ok: true });
});

function validateSubscription(value) {
  const hosts = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'notify.windows.com'];
  let url;
  try { url = new URL(value?.endpoint); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    hosts.some(host => host === url.hostname || url.hostname.endsWith('.' + host)) &&
    /^[A-Za-z0-9_-]{87}$/.test(value.keys?.p256dh ?? '') &&
    /^[A-Za-z0-9_-]{22}$/.test(value.keys?.auth ?? '');
}

app.post('/api/push/subscribe', (req, res) => {
  if (demo || !process.env.VAPID_SUBJECT) throw new ProviderError('Push requires an HTTPS live deployment with VAPID_SUBJECT set.', 503);
  const value = req.body;
  if (!validateSubscription(value)) throw new ProviderError('The browser returned an unsupported push subscription.', 400);
  db.prepare(`INSERT INTO subscriptions VALUES (?, ?) ON CONFLICT(endpoint) DO UPDATE SET data = excluded.data`)
    .run(value.endpoint, JSON.stringify(value));
  res.status(201).json({ ok: true });
});
app.delete('/api/push/subscribe', (req, res) => {
  if (typeof req.body?.endpoint === 'string') db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').run(req.body.endpoint);
  res.json({ ok: true });
});
app.post('/api/push/test', async (req, res) => {
  const row = db.prepare('SELECT data FROM subscriptions WHERE endpoint = ?').get(String(req.body?.endpoint ?? ''));
  if (!row) throw new ProviderError('Enable notifications on this device first.', 400);
  try {
    await webpush.sendNotification(JSON.parse(row.data), JSON.stringify({
      title: 'Pricewise notifications are on', body: 'We’ll let you know when a watched listing hits its target.', url: '/?tab=alerts', tag: 'pricewise-test',
    }), { TTL: 300, timeout: 10000 });
  } catch (error) {
    if ([404, 410].includes(error.statusCode)) db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').run(req.body.endpoint);
    throw new ProviderError('The push service could not deliver this test. Re-enable notifications and try again.');
  }
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'This API route does not exist.' }));
app.use(express.static(resolve('dist')));
app.get(/.*/, (req, res) => res.sendFile(resolve('dist/index.html')));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  if (status === 500) console.error(err.message);
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : err.message });
});

async function deliver() {
  if (demo || !process.env.VAPID_SUBJECT) return;
  const pending = db.prepare(`SELECT d.*, s.data, a.title, a.amount, a.currency, a.watch_id, a.store
    FROM deliveries d JOIN subscriptions s ON d.endpoint = s.endpoint JOIN alerts a ON a.id = d.alert_id
    WHERE sent_at IS NULL AND due_at <= ? AND attempts < 5 LIMIT 20`).all(Date.now());
  for (const row of pending) {
    const price = new Intl.NumberFormat('en', { style: 'currency', currency: row.currency, currencyDisplay: 'code' })
      .format(row.amount / (row.currency === 'JPY' ? 1 : 100));
    try {
      await webpush.sendNotification(JSON.parse(row.data), JSON.stringify({
        title: 'Target reached',
        body: row.title + ' is ' + price + ' at ' + row.store + '.',
        url: row.watch_id ? '/?watch=' + row.watch_id : '/?tab=alerts', tag: 'target-' + row.alert_id,
      }), { TTL: 86400, timeout: 10000 });
      db.prepare('UPDATE deliveries SET sent_at = ? WHERE alert_id = ? AND endpoint = ?')
        .run(Date.now(), row.alert_id, row.endpoint);
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) {
        db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').run(row.endpoint);
      } else {
        db.prepare('UPDATE deliveries SET due_at = ?, attempts = attempts + 1 WHERE alert_id = ? AND endpoint = ?')
          .run(Date.now() + (2 ** row.attempts) * 60_000, row.alert_id, row.endpoint);
      }
    }
  }
}

let refreshing = false;
let sending = false;
let ratesAttemptAt = 0;
async function tick() {
  if (refreshing) return;
  refreshing = true;
  try {
    if (Date.now() - ratesAttemptAt >= hour && Date.now() - (store.setting('ratesAt') || 0) >= day) {
      ratesAttemptAt = Date.now();
      try {
        const rates = await getRates();
        if (Object.keys(rates).length) {
          store.set('rates', { ...store.setting('rates'), ...rates });
          store.set('ratesAt', Date.now());
        }
      } catch (error) {
        console.warn('Exchange rates are temporarily unavailable.');
      }
    }
    const due = db.prepare("SELECT id FROM watches WHERE provider <> 'demo' AND next_check <= ? ORDER BY next_check LIMIT 12").all(Date.now());
    for (const { id } of due) {
      if (store.get(id)) await refreshPrice(id);
    }
  } catch (error) {
    console.error('Scheduled price check failed:', error.message);
  } finally {
    refreshing = false;
  }
}

async function sendPending() {
  if (sending) return;
  sending = true;
  try {
    await deliver();
  } catch (error) {
    console.error('Push delivery loop failed:', error.message);
  } finally {
    sending = false;
  }
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log('Pricewise listening on ' + port + ' in ' + mode + ' mode');
  void tick();
  setInterval(tick, 60_000).unref();
  setInterval(sendPending, 10_000).unref();
});
