export const markets = {
  HK: { currency: 'HKD', language: 'en' },
  JP: { currency: 'JPY', language: 'ja' },
  US: { currency: 'USD', language: 'en' },
  CN: { currency: 'CNY', language: 'zh-cn' },
};

const platforms = { taobao: 'Taobao', jd: 'JD.com', pinduoduo: 'Pinduoduo' };
const amazonMarkets = {
  JP: { domain: 'amazon.co.jp', language: 'ja_JP', deliveryZip: '100-0001' },
  US: { domain: 'amazon.com', language: 'en_US' },
};

export class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function amountOf(value, currency) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const number = Number(text);
  const factor = currency === 'JPY' ? 1 : 100;
  const amount = Math.round(number * factor);
  return amount > 0 && amount <= 1e12 && Math.abs(amount / factor - number) < 1e-8 ? amount : null;
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function listingUrl(value) {
  const link = safeUrl(value);
  if (!link) return null;
  const url = new URL(link);
  if (/^(?:www\.)?google\.[a-z.]+$/i.test(url.hostname)) {
    if (!['/url', '/shopping/product/r'].includes(url.pathname)) return null;
    const target = url.searchParams.get('url') || url.searchParams.get('q');
    const direct = safeUrl(target);
    if (!direct || /^(?:www\.)?google\.[a-z.]+$/i.test(new URL(direct).hostname)) return null;
    return listingUrl(direct);
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|gclid$|gbraid$|wbraid$|fbclid$|srsltid$|gad_source$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

async function queryJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(18000), redirect: 'manual' });
    if (response.status === 429) throw new ProviderError('The provider rate limit was reached. Try again later.', 429);
    if (!response.ok) throw new ProviderError('The price provider is unavailable or its credentials need attention.');
    return await response.json();
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('The price provider did not respond with usable data.');
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim().slice(0, 300) : '';
}

function displayedPrice(offer, currency) {
  const display = text(offer.price);
  const marker = { USD: /^(?:US\$|USD\s*|\$)/i, HKD: /^(?:HK\$|HKD\s*|\$)/i, JPY: /^(?:JPY\s*|[¥￥]|(?=[\d,.]+\s*円(?:\s*[（(]?税込[）)]?)?$))/i }[currency];
  if (!marker || !marker.test(display) || offer.installment || offer.monthly_payment_duration || offer.installments_description || /\/mo|per month|月額/i.test(display)) return null;
  const numeric = display.replace(marker, '').replace(/(?:円\s*)?(?:[（(]?税込[）)]?)$|円$/, '').replaceAll(',', '').trim();
  return amountOf(numeric, currency);
}

export function offerDiscount(amount, originalAmount, advertised) {
  if (originalAmount != null) {
    if (originalAmount <= amount) return null;
    return { percent: (originalAmount - amount) / originalAmount * 100, originalAmount };
  }
  const match = text(advertised).match(/^-?(\d+(?:\.\d+)?)\s*[%％](?:\s+off(?:\s+.+)?)?$/i);
  const percent = Number(match?.[1]);
  return percent > 0 && percent < 100 ? { percent, originalAmount: null } : null;
}

function statedDiscount(offer, amount, currency) {
  return offerDiscount(amount, displayedPrice({ price: offer.old_price }, currency), offer.discount);
}

function googleOffer(product, offer, context) {
  const currency = markets[context.market].currency;
  const url = listingUrl(offer.link);
  const seller = text(offer.name);
  const title = text(offer.title) || context.title;
  const amount = displayedPrice(offer, currency);
  const details = [offer.availability, ...(Array.isArray(offer.details_and_offers) ? offer.details_and_offers : [])].join(' ');
  if (/out of stock|sold out|在庫切れ|品切れ|缺貨|售罄/i.test(details)) return null;
  if (!url || !seller || !title || !amount || /^(used|refurbished|pre-owned)/i.test(text(offer.condition))) return null;
  return {
    provider: 'google', market: context.market, store: seller, seller, title, amount, currency, url,
    discount: statedDiscount(offer, amount, currency),
    image: safeUrl(product.thumbnails?.[0]) || context.image,
    identity: JSON.stringify([context.catalog, seller.toLowerCase(), url, title]),
    lookup: { catalog: context.catalog, query: context.query },
    basis: 'Displayed offer',
  };
}

function availableAmazonPrice(offer, currency, stock) {
  if (/out of stock|currently unavailable|sold out|在庫切れ|品切れ|取り扱いできません/i.test(offer.stock ?? stock ?? '')) return null;
  if (/used|renewed|refurbished|subscription|subscribe|中古|整備済み|定期おトク便/i.test([offer.condition, offer.caption].join(' '))) return null;
  return displayedPrice(offer, currency);
}

function amazonOffer(result, context) {
  const product = result.product_results;
  const market = amazonMarkets[context.market];
  const asin = context.catalog.toUpperCase();
  if (text(product?.asin).toUpperCase() !== asin) return null;

  const productUrl = safeUrl(product.link_clean ?? product.link);
  if (productUrl && ![market.domain, 'www.' + market.domain].includes(new URL(productUrl).hostname)) return null;

  const currency = markets[context.market].currency;
  const title = text(product.title);
  if (!title) return null;
  const options = result.purchase_options;
  const featured = options?.buy_new ?? options?.single_offer ?? product;
  const featuredPrice = featured === product && options && Object.keys(options).length
    ? null : availableAmazonPrice(featured, currency, product.stock);

  let amount = featuredPrice;
  let seller = text(featured.features?.sold_by?.text ?? featured.features?.seller?.text);
  let identity = JSON.stringify([context.market, asin, seller]);
  let basis = 'Featured new offer';
  const featuredReference = featured.old_price || (displayedPrice(product, currency) === featuredPrice ? product.old_price : null);
  let discount = featuredPrice
    ? statedDiscount({ ...featured, old_price: featuredReference }, featuredPrice, currency) : null;
  if (context.marketplaceSeller || (!amount && !context.featuredOnly)) {
    const sellers = (Array.isArray(result.other_sellers) ? result.other_sellers : []).flatMap(offer => {
      const seller = text(offer.sold_by);
      const price = availableAmazonPrice(offer, currency);
      return seller && price ? [{ seller, price, discount: statedDiscount(offer, price, currency) }] : [];
    });
    const selected = context.marketplaceSeller
      ? sellers.find(row => row.seller === context.marketplaceSeller) : sellers[0];
    if (!selected || sellers.some(row => row.seller === selected.seller && row.price !== selected.price)) return null;
    ({ seller, price: amount, discount } = selected);
    if (sellers.some(row => row.seller === seller && JSON.stringify(row.discount) !== JSON.stringify(discount))) discount = null;
    identity = JSON.stringify([context.market, asin, seller, 'marketplace']);
    basis = 'Marketplace offer';
  }
  if (!amount) return null;

  return {
    provider: 'amazon', market: context.market, store: 'Amazon', seller, title, amount, currency,
    url: 'https://www.' + market.domain + '/dp/' + asin,
    image: safeUrl(product.thumbnail) || safeUrl(product.thumbnails?.[0]),
    identity, lookup: { catalog: asin }, basis, discount,
  };
}

function chinaSearchResult(row, platform, query) {
  const id = String(row.num_iid ?? row.item_id ?? row.goods_id ?? '');
  const title = text(row.title ?? row.goods_name);
  if (!/^\d{5,25}$/.test(id) || !title) return null;
  const image = row.pic_url ?? row.goods_thumbnail_url ?? row.goods_image_url;
  return {
    provider: platform, market: 'CN', catalog: id, query, title, store: platforms[platform],
    image: safeUrl(typeof image === 'string' && image.startsWith('//') ? 'https:' + image : image),
    currency: 'CNY', amount: amountOf(row.price, 'CNY'),
  };
}

function chinaOffer(item, context) {
  const id = String(item.num_iid ?? item.item_id ?? item.goods_id ?? '');
  if (id !== context.catalog) return null;
  const title = text(item.title ?? item.goods_name);
  const seller = text(item.seller_info?.shop_name ?? item.seller_info?.nick ?? item.nick ?? item.mall_name ?? item.seller_name);
  const url = listingUrl(item.detail_url ?? item.goods_url) || ({
    taobao: () => 'https://item.taobao.com/item.htm?id=' + id,
    jd: () => 'https://item.jd.com/' + id + '.html',
    pinduoduo: () => 'https://mobile.yangkeduo.com/goods.html?goods_id=' + id,
  }[context.provider]());
  const variants = item.skus?.sku ?? item.skus ?? [];
  const rows = Array.isArray(variants) ? variants : Object.values(variants);
  const selected = context.variant ? rows.find(row => String(row.sku_id ?? row.skuId ?? '') === context.variant) : null;
  if (context.variant && !selected) return null;
  const raw = selected ? selected.price : item.price;
  const amount = amountOf(raw, 'CNY');
  if (!title || !amount || !url || selected?.quantity === '0' || selected?.quantity === 0 || item.quantity === 0 || item.quantity === '0' || item.num === 0 || item.num === '0' || item.available === false) return null;
  // JD item IDs identify individual SKUs. Some other feeds return an aggregate when variants exist.
  const groupPrice = context.provider === 'pinduoduo' && item.minGroupPrice != null && item.minGroupPrice !== '' &&
    amountOf(item.minGroupPrice, 'CNY') === amount;
  const range = !selected && rows.length > 1 && context.provider !== 'jd';
  const priceInfo = selected || item;
  const originalAmount = amountOf(priceInfo.orginal_price ?? priceInfo.original_price, 'CNY');
  const sku = context.variant || (context.provider === 'jd' ? id : rows.length === 1 ? String(rows[0].sku_id ?? '') : '');
  return {
    provider: context.provider, market: 'CN', store: platforms[context.provider], seller, title, amount,
    currency: 'CNY', url, image: safeUrl(item.pic_url) || context.image,
    identity: JSON.stringify([id, sku, seller, title, range, groupPrice]),
    lookup: { catalog: id, query: context.query, variant: context.variant },
    basis: range ? 'Listing-level price' : groupPrice ? 'Group-buy price' : 'Displayed offer',
    variant: range ? 'Multiple variants' : text((selected || (rows.length === 1 ? rows[0] : null))?.properties_name),
    alertable: !range && !groupPrice,
    discount: range || groupPrice ? null : offerDiscount(amount, originalAmount),
  };
}

export function createProviders({ reserve, serpKey, oneBoundKey, oneBoundSecret }) {
  async function serp(engine, params) {
    if (!serpKey) throw new ProviderError('Configure the SerpApi key to use this market.', 503);
    await reserve('serp');
    const url = new URL('https://serpapi.com/search.json');
    url.search = new URLSearchParams({ engine, ...params, api_key: serpKey, no_cache: 'true' });
    const payload = await queryJson(url);
    if (payload.error && !/no results/i.test(payload.error)) {
      const source = engine === 'amazon_product' ? 'Amazon price lookup' : 'Google Shopping';
      throw new ProviderError(source + ' could not complete the request.');
    }
    return payload;
  }

  async function china(platform, method, params) {
    if (!oneBoundKey || !oneBoundSecret) throw new ProviderError('Configure OneBound credentials to use mainland China search.', 503);
    await reserve('onebound');
    const url = new URL('https://api-gw.onebound.cn/' + platform + '/' + method + '/');
    url.search = new URLSearchParams({ ...params, key: oneBoundKey, secret: oneBoundSecret });
    const payload = await queryJson(url);
    const status = String(payload.error_code ?? '0000');
    if (status === '2000') return {};
    if (payload.error || !['0000', '0'].includes(status)) {
      throw new ProviderError(platforms[platform] + ' did not return usable data. Check provider access and credits.');
    }
    return payload;
  }

  const google = {
    async search(query, market) {
      const result = await serp('google_shopping', { q: query, gl: market.toLowerCase(), hl: markets[market].language });
      return (result.shopping_results ?? []).filter(row => row.product_id && row.immersive_product_page_token).slice(0, 24).map(row => ({
        provider: 'google', market, catalog: String(row.product_id), token: row.immersive_product_page_token,
        title: text(row.title), store: text(row.source), currency: markets[market].currency,
        amount: displayedPrice(row, markets[market].currency), image: safeUrl(row.thumbnail), query,
      }));
    },
    async offers(context) {
      const result = await serp('google_immersive_product', { page_token: context.token });
      const product = result.product_results ?? {};
      return (product.stores ?? []).map(offer => googleOffer(product, offer, context)).filter(Boolean);
    },
    async refresh(watch) {
      const result = await google.search(watch.lookup.query, watch.market);
      const product = result.find(row => row.catalog === watch.lookup.catalog);
      const offers = product ? await google.offers(product) : [];
      return offers.find(offer => offer.identity === watch.identity);
    },
  };

  const amazon = {
    async lookup(context) {
      const market = amazonMarkets[context.market];
      if (!market || !/^[A-Z0-9]{10}$/i.test(context.catalog)) return null;
      const result = await serp('amazon_product', {
        asin: context.catalog.toUpperCase(), amazon_domain: market.domain, language: market.language,
        other_sellers: 'true',
        ...(market.deliveryZip ? { delivery_zip: market.deliveryZip } : {}),
      });
      return amazonOffer(result, context);
    },
    async refresh(watch) {
      return amazon.lookup({
        market: watch.market, catalog: watch.lookup.catalog,
        ...(watch.basis === 'Marketplace offer' ? { marketplaceSeller: watch.seller } : { featuredOnly: true }),
      });
    },
  };

  const adapters = { google, amazon };
  for (const platform of Object.keys(platforms)) {
    adapters[platform] = {
      async search(query) {
        const result = await china(platform, 'item_search', { q: query, page: '1' });
        const rows = result.items?.item ?? result.items ?? [];
        return Array.isArray(rows) ? rows.slice(0, 20).map(row => chinaSearchResult(row, platform, query)).filter(Boolean) : [];
      },
      async offers(context) {
        const result = await china(platform, 'item_get', { num_iid: context.catalog, cache: 'no',
          ...(platform === 'jd' ? { domain_type: 'jd' } : {}),
        });
        const offer = chinaOffer(result.item ?? {}, context);
        return offer ? [offer] : [];
      },
      async refresh(watch) {
        const offers = await adapters[platform].offers({ ...watch, ...watch.lookup });
        return offers.find(offer => offer.identity === watch.identity);
      },
    };
  }
  return { adapters, ready: { google: Boolean(serpKey), onebound: Boolean(oneBoundKey && oneBoundSecret) } };
}

export async function getRates() {
  const payload = await queryJson('https://api.frankfurter.dev/v2/rates?base=HKD&quotes=USD,JPY,CNY');
  return Object.fromEntries(payload.filter(row => ['USD', 'JPY', 'CNY'].includes(row.quote) && row.rate > 0 && row.date)
    .map(row => [row.quote, { rate: 1 / row.rate, date: row.date }]));
}
