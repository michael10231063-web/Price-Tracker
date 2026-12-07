import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchProductLink, parseRetailOffer, pastedUrl, resolveProductLink } from '../server/links.js';
import { createProviders } from '../server/providers.js';

const fortress = 'https://www.fortress.com.hk/en/product/headphones/p/BP_12673501?variant=12673501';
const yodobashi = 'https://www.yodobashi.com/product/100000001007090035/';
const bestBuy = 'https://www.bestbuy.com/product/sony-headphones/6505727';

function product(price, extra = {}) {
  return {
    '@type': 'Product',
    name: 'Headphones',
    sku: '12673501',
    offers: { '@type': 'Offer', price, priceCurrency: 'HKD', availability: 'https://schema.org/InStock', ...extra },
  };
}
const markup = item => '<script type="application/ld+json">' + JSON.stringify(item) + '</script>';

test('product links preserve variants and reject unrelated pages or hosts', () => {
  const match = matchProductLink(pastedUrl('Look at this ' + fortress + '&utm_source=chat'));
  assert.equal(match.market, 'HK');
  assert.equal(match.url, fortress);
  assert.notEqual(match.key, matchProductLink(fortress.replace('variant=12673501', 'variant=12673502')).key);
  assert.equal(matchProductLink('https://www.bestbuy.com/site/searchpage.jsp?st=6505727'), null);
  assert.equal(matchProductLink('https://www.bestbuy.com.evil.example/product/sony/6505727'), null);
  assert.equal(matchProductLink('https://localhost/product/sony/6505727'), null);
});

test('structured prices respect the selected SKU, currency and availability', () => {
  const link = matchProductLink(fortress);
  const actual = parseRetailOffer(markup(product(1999)), link);
  assert.equal(actual.amount, 199900);
  assert.equal(actual.store, 'Fortress');
  assert.equal(parseRetailOffer(markup(product(1999, { priceCurrency: 'USD' })), link), null);
  assert.equal(parseRetailOffer(markup(product(1999, { availability: 'https://schema.org/OutOfStock' })), link), null);
  assert.equal(parseRetailOffer(markup(product(1999, { '@type': 'AggregateOffer' })), link), null);
  assert.equal(parseRetailOffer(markup({ ...product(1999), sku: '12673502' }), link), null);
  assert.equal(parseRetailOffer(markup([product(1999), product(2100)]), link), null);
});

test('Japanese product pages can supply a price via offer microdata', () => {
  const html = `<main itemscope itemtype="https://schema.org/Product">
    <h1 itemprop="name">Headphones</h1>
    <div itemscope itemtype="https://schema.org/Offer" itemprop="offers">
      <meta itemprop="price" content="40890"><meta itemprop="priceCurrency" content="JPY">
      <meta itemprop="availability" content="LimitedAvailability">
    </div></main>`;
  const actual = parseRetailOffer(html, matchProductLink(yodobashi));
  assert.equal(actual.amount, 40890);
  assert.equal(actual.currency, 'JPY');
});

test('unrecognized hosts never receive a request, including on redirect', async context => {
  const calls = [];
  context.mock.method(globalThis, 'fetch', async url => {
    calls.push(url.href);
    return new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/product/6505727' } });
  });
  await assert.rejects(resolveProductLink('https://127.0.0.1/a', { ready: {} }), { status: 422 });
  assert.deepEqual(calls, []);
  await assert.rejects(resolveProductLink(bestBuy, { ready: {} }), { status: 422 });
  assert.deepEqual(calls, [bestBuy]);
});

test('marketplace product links look up the exact ID and SKU through the adapter', async () => {
  const original = 'https://item.taobao.com/item.htm?id=12345678&skuId=123456&spm=tracking';
  const adapters = { taobao: { offers(context) {
    assert.equal(context.catalog, '12345678');
    assert.equal(context.variant, '123456');
    return [{ provider: 'taobao', amount: 9000, title: 'Listing' }];
  } } };
  const actual = await resolveProductLink(original, { adapters });
  assert.equal(actual.url, 'https://item.taobao.com/item.htm?skuId=123456&id=12345678');
  assert.equal(actual.amount, 9000);
});

const amazonShare = 'https://amzn.asia/d/example1';
const amazonPage = 'https://www.amazon.co.jp/dp/B0EXAMPLE1';

function amazonResult(overrides = {}) {
  return {
    product_results: {
      asin: 'B0EXAMPLE1',
      title: 'Amazon Japan fixture',
      link_clean: amazonPage,
      price: '￥999',
      ...overrides,
    },
    purchase_options: {
      buy_new: { price: '￥12,490 税込', stock: '在庫あり' },
      subscribe_and_save: { price: '￥999' },
    },
  };
}

test('Amazon share link falls back to the exact ASIN in the correct market', async context => {
  const events = [];
  context.mock.method(globalThis, 'fetch', async url => {
    events.push(url.hostname);
    if (url.hostname === 'amzn.asia') return new Response(null, { status: 301, headers: { Location: amazonPage + '?ref=share' } });
    if (url.hostname === 'www.amazon.co.jp') return new Response('Unavailable', { status: 503 });
    assert.equal(url.hostname, 'serpapi.com');
    assert.equal(url.searchParams.get('engine'), 'amazon_product');
    assert.equal(url.searchParams.get('asin'), 'B0EXAMPLE1');
    assert.equal(url.searchParams.get('amazon_domain'), 'amazon.co.jp');
    assert.equal(url.searchParams.get('language'), 'ja_JP');
    return Response.json(amazonResult());
  });
  const providers = createProviders({ serpKey: 'fixture', reserve(source) { assert.equal(source, 'serp'); } });
  const watched = await resolveProductLink(amazonShare, providers);
  assert.equal(watched.provider, 'amazon');
  assert.equal(watched.currency, 'JPY');
  assert.equal(watched.amount, 12490);
  assert.equal(watched.url, amazonPage);
  assert.deepEqual(events, ['amzn.asia', 'www.amazon.co.jp', 'serpapi.com']);
  assert.deepEqual(await providers.adapters.amazon.refresh(watched), watched);
  assert.equal(events.at(-1), 'serpapi.com');
});

test('Amazon lookup refuses another ASIN, foreign currency, and subscription-only pricing', async context => {
  const variants = [
    amazonResult({ asin: 'B000000000' }),
    { ...amazonResult(), purchase_options: { buy_new: { price: '$12.49' } } },
    { ...amazonResult(), purchase_options: { subscribe_and_save: { price: '￥999' } } },
    { ...amazonResult(), purchase_options: { buy_new: { price: '￥1,249', stock: '在庫切れ' } } },
  ];
  context.mock.method(globalThis, 'fetch', async () => Response.json(variants.shift()));
  const providers = createProviders({ serpKey: 'fixture', reserve() {} });
  for (let n = 0; n < 4; n++) {
    assert.equal(await providers.adapters.amazon.lookup({ market: 'JP', catalog: 'B0EXAMPLE1' }), null);
  }
});

test('Amazon error explains how to enable the fallback when the key is missing', async context => {
  context.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(resolveProductLink(amazonPage, { ready: { google: false } }), {
    status: 503,
    message: /SERPAPI_KEY/,
  });
});

test('the Amazon fallback follows the same seller when the featured offer is absent', async context => {
  const product = { asin: 'B0EXAMPLE1', title: 'Shampoo', link_clean: amazonPage };
  const seller = { sold_by: 'Actual seller', price: '¥2,038', old_price: '¥2,398', discount: '-15%' };
  const other = { sold_by: 'Another seller', price: '¥1,500' };
  const data = [
    { product_results: product, other_sellers: [seller] },
    { product_results: { ...product, price: '¥2,500' }, other_sellers: [other, { ...seller, price: '¥2,020' }] },
    { product_results: product, other_sellers: [other] },
  ];
  context.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('delivery_zip'), '100-0001');
    assert.equal(url.searchParams.get('other_sellers'), 'true');
    return Response.json(data.shift());
  });
  const { adapters } = createProviders({ serpKey: 'fixture', reserve() {} });
  const watch = await adapters.amazon.lookup({ market: 'JP', catalog: 'B0EXAMPLE1' });
  assert.equal(watch.basis, 'Marketplace offer');
  assert.equal(watch.seller, 'Actual seller');
  assert.equal(watch.amount, 2038);
  assert.equal(watch.discount.originalAmount, 2398);
  assert.equal(Math.round(watch.discount.percent), 15);
  const updated = await adapters.amazon.refresh(watch);
  assert.equal(updated.identity, watch.identity);
  assert.equal(updated.amount, 2020);
  assert.ok(updated.discount.percent > watch.discount.percent);
  assert.equal(await adapters.amazon.refresh(watch), null);
});
