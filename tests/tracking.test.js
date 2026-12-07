import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';
import { amountOf, createProviders, offerDiscount } from '../server/providers.js';

const day = 86_400_000;
const base = 1_780_000_000_000;
const offer = {
  identity: 'model-color-seller', provider: 'google', market: 'US', currency: 'USD', title: 'Headphones',
  store: 'Store', url: 'https://example.com/model?variant=black', amount: 30000, lookup: {},
};

test('targets trigger once, survive a failed check, and re-arm above the target', () => {
  const store = createStore(':memory:');
  const watch = store.add(offer, offer.title, 29000, base, day);
  const count = () => store.db.prepare('SELECT COUNT(*) AS count FROM alerts').get().count;
  assert.equal(count(), 0);
  store.observed(watch.id, 29000, base + day, day);
  assert.equal(count(), 1);
  store.observed(watch.id, 28500, base + 2 * day, day);
  store.failed(watch.id, 'unavailable', base + 3 * day, day);
  assert.equal(store.get(watch.id).amount, 28500);
  assert.equal(store.history(watch.id, base).length, 3);
  store.observed(watch.id, 28100, base + 4 * day, day);
  assert.equal(count(), 1);
  store.observed(watch.id, 31000, base + 5 * day, day);
  store.observed(watch.id, 28000, base + 6 * day, day);
  assert.equal(count(), 2);
  store.update(watch.id, { target: 28200 }, base + 6 * day + 1);
  assert.equal(count(), 3);
});

test('initial target generates a durable alert and queues a single delivery per subscription', () => {
  const store = createStore(':memory:');
  store.db.prepare('INSERT INTO subscriptions VALUES (?, ?)').run('https://web.push.apple.com/test', '{}');
  const watch = store.add(offer, offer.title, 30000, base, day);
  const delivery = store.db.prepare('SELECT * FROM deliveries').all();
  assert.equal(delivery.length, 1);
  assert.equal(delivery[0].due_at, base);
  assert.throws(() => store.add(offer, offer.title, null, base, day), { status: 409 });
  store.db.prepare('DELETE FROM watches WHERE id = ?').run(watch.id);
  assert.equal(store.db.prepare('SELECT watch_id FROM alerts').get().watch_id, null);
});

test('provider budgets are independent and reset at the next UTC month', () => {
  const store = createStore(':memory:');
  const date = new Date('2026-12-31T23:59:00Z');
  store.reserve('serp', 1, date);
  assert.throws(() => store.reserve('serp', 1, date), { status: 429 });
  store.reserve('onebound', 1, date);
  store.reserve('serp', 1, new Date('2027-01-01T00:00:00Z'));
});

test('currency parsing rejects fractional yen and non-single prices', () => {
  assert.equal(amountOf('299.95', 'USD'), 29995);
  assert.equal(amountOf('29999', 'JPY'), 29999);
  for (const value of ['29999.50', '39000–42000', '-300', '', '0']) assert.equal(amountOf(value, 'JPY'), null);
});

test('Google Shopping refresh follows the exact seller and variant URL', async context => {
  const calls = [];
  const responses = [
    { shopping_results: [{ title: 'Headphones', product_id: '42', price: '$300', immersive_product_page_token: 'one' }] },
    { product_results: { stores: [
      { name: 'Store', title: 'Headphones black', link: offer.url + '&utm_source=google', price: '$300' },
      { name: 'Store', title: 'Lease', link: 'https://example.com/lease', price: '$19.99', monthly_payment_duration: 24 },
    ] } },
    { shopping_results: [{ title: 'Headphones', product_id: '42', price: '$260', immersive_product_page_token: 'two' }] },
    { product_results: { stores: [
      { name: 'Store', title: 'Headphones black', link: 'https://example.com/model?variant=white', price: '$260' },
      { name: 'Different seller', title: 'Headphones black', link: offer.url, price: '$250' },
    ] } },
  ];
  context.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return Response.json(responses.shift());
  });
  const provider = createProviders({ serpKey: 'fixture', reserve() {} }).adapters.google;
  const [product] = await provider.search('Headphones exact model', 'US');
  const offers = await provider.offers(product);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].url, offer.url);
  assert.equal(offers[0].amount, 30000);
  assert.equal(await provider.refresh(offers[0]), undefined);
  assert.equal(calls[2].searchParams.get('gl'), 'us');
  assert.equal(calls[3].searchParams.get('page_token'), 'two');
});

test('China adapters normalize exact IDs and flag group pricing', async context => {
  const platforms = ['taobao', 'jd', 'pinduoduo'];
  context.mock.method(globalThis, 'fetch', async url => {
    const [, platform, method] = url.pathname.split('/');
    assert.ok(platforms.includes(platform));
    if (method === 'item_search') {
      assert.equal(url.searchParams.get('q'), '相机');
      return Response.json({ error_code: '0000', items: { item: [{ num_iid: '12345678', title: '相机', price: 250 }] } });
    }
    assert.equal(url.searchParams.get('num_iid'), '12345678');
    return Response.json({ error_code: '0000', item: {
      num_iid: '12345678', title: '相机', nick: 'Store', price: 249,
      ...(platform === 'pinduoduo' ? { minGroupPrice: '249' } : {}),
    } });
  });
  const { adapters } = createProviders({ oneBoundKey: 'fixture', oneBoundSecret: 'fixture', reserve() {} });
  for (const platform of platforms) {
    const [product] = await adapters[platform].search('相机');
    const [listing] = await adapters[platform].offers(product);
    assert.equal(listing.market, 'CN');
    assert.equal(listing.amount, 24900);
    assert.equal(listing.alertable, platform !== 'pinduoduo');
    assert.equal((await adapters[platform].refresh(listing)).identity, listing.identity);
  }
});

test('only a comparable reference price or an explicit retailer percentage sets a discount', () => {
  assert.deepEqual(offerDiscount(30000, 40000, '19% off'), { percent: 25, originalAmount: 40000 });
  assert.deepEqual(offerDiscount(30000, null, '-15%'), { percent: 15, originalAmount: null });
  assert.equal(offerDiscount(30000, 30000, '15%'), null);
  assert.equal(offerDiscount(30000, null, 'save with membership'), null);
});

test('old databases preserve their prices and store independent discounts on new observations', context => {
  const folder = mkdtempSync(join(tmpdir(), 'pricewise-migration-'));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'history.sqlite');
  const prior = createStore(file);
  const watch = prior.add(offer, offer.title, null, base, day);
  prior.db.exec('ALTER TABLE observations DROP COLUMN discount');
  prior.db.close();

  const store = createStore(file);
  const discount = { percent: 25, originalAmount: 40000 };
  assert.equal(store.get(watch.id).discount, null);
  store.observed(watch.id, 30000, base + day, day, discount);
  assert.deepEqual(store.get(watch.id).discount, discount);
  store.failed(watch.id, 'stale', base + day + 1, day);
  assert.deepEqual(store.get(watch.id).discount, discount);
  store.observed(watch.id, 30000, base + 2 * day, day);
  assert.equal(store.get(watch.id).discount, null);
  assert.deepEqual(store.history(watch.id, base).map(point => point.discount), [null, discount, null]);
  store.db.close();
});
