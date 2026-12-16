import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, day, estimate, priceUpdatedAt, refreshQueue } from '../src/tracker.js';

const now = 100 * day;
const watch = {
  group: 'a',
  currency: 'JPY',
  amount: 100,
  status: 'current',
  history: [
    { at: now - 31 * day, amount: 10 },
    { at: now - day, amount: 125 },
    { at: now, amount: 100 },
  ],
};

test('price drops use 30 days of history and stale offers stay out of deals', () => {
  const sale = { ...watch, discount: { percent: 12 } };
  const stale = { ...sale, group: 'b', status: 'stale' };
  const single = { ...watch, group: 'c', history: [watch.history.at(-1)] };
  const { groups, byGroup } = arrange([single, stale, sale], 'drops', 'drop', now);
  assert.equal(groups.all.length, 3);
  assert.equal(groups.sale.length, 1);
  assert.equal(groups.drops.length, 1);
  assert.equal(byGroup.get('a')[0].delta, -20);
  assert.equal(groups.all[0].delta, null);
  assert.equal(priceUpdatedAt(stale), now);
});

test('currency estimates require a dated quote and do not repeat HKD', () => {
  assert.equal(estimate(watch, { JPY: { rate: 0.05 } }), null);
  assert.equal(estimate(watch, { JPY: { rate: 0.05, date: '2026-12-01' } }).label, '≈ HK$5.00');
  assert.equal(estimate({ ...watch, currency: 'HKD' }, { HKD: { rate: 1, date: '2026-12-01' } }), null);
});

test('a slow first price cannot block later checks, with three requests at most', async () => {
  let active = 0,
    peak = 0;
  const waiting = Promise.withResolvers();
  const progress = [];
  const results = await refreshQueue(
    [1, 2, 3, 4, 5],
    async (id) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      if (id === 1) await waiting.promise;
      if (id === 5) waiting.resolve();
      active--;
      if (id === 3) throw Object.assign(Error(), { code: 'recently_checked' });
      return { id, status: id === 2 ? 'stale' : 'current' };
    },
    (done, item) => progress.push([done, item?.id]),
  );
  assert.equal(peak, 3);
  assert.deepEqual(
    progress.map((row) => row[0]),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(results, { updated: 3, recent: 1, unavailable: 1 });
});

test('background sync skips price history reads until data or budget changes', async () => {
  const { api } = await import('../cloudflare/api.js');
  const url = new URL('https://example.org/api/state');
  let version = 1,
    calls = 2,
    reads = 0;
  const env = {
    DB: {
      prepare(sql) {
        return {
          first: async () => {
            if (!sql.includes('value')) return { version };
            reads++;
            return {
              version,
              value: JSON.stringify({ watches: [{ ...watch, lookup: 'private' }], alerts: [], rates: {} }),
            };
          },
          bind: () => ({ all: async () => ({ results: [{ provider: 'serp', calls }] }) }),
        };
      },
    },
  };
  const request = (tag) => api(new Request(url, { headers: tag ? { 'If-None-Match': tag } : {} }), env, url);
  const initial = await request();
  const tag = initial.headers.get('ETag');
  assert.ok(tag);
  assert.equal((await initial.json()).watches[0].lookup, undefined);
  assert.equal((await request(tag)).status, 304);
  assert.equal(reads, 1);
  version++;
  const changed = await request(tag);
  assert.equal(changed.status, 200);
  calls++;
  const newBudget = await request(changed.headers.get('ETag'));
  assert.equal((await newBudget.json()).budgets.serp.used, 3);
  assert.equal(reads, 3);
});
