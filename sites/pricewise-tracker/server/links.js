import { load } from 'cheerio';
import { amountOf, markets, offerDiscount, ProviderError, safeUrl } from './providers.js';

const retailers = [
  { id: 'amazon-us', store: 'Amazon', market: 'US', host: 'www.amazon.com', path: /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i, params: ['smid'] },
  { id: 'amazon-jp', store: 'Amazon Japan', market: 'JP', host: 'www.amazon.co.jp', path: /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i, params: ['smid'] },
  { id: 'best-buy', store: 'Best Buy', market: 'US', host: 'www.bestbuy.com', path: /^\/(?:product\/(?:[^/]+\/)*|site\/[^/]+\/)([A-Z0-9]{7,12})(?:\.p)?\/?$/i },
  { id: 'target', store: 'Target', market: 'US', host: 'www.target.com', path: /^\/p\/(?:[^/]+\/)*A-(\d+)\/?$/i },
  { id: 'walmart', store: 'Walmart', market: 'US', host: 'www.walmart.com', path: /^\/ip\/(?:[^/]+\/)*(\d+)\/?$/, params: ['selectedSellerId', 'selectedOfferId'] },
  { id: 'yodobashi', store: 'Yodobashi', market: 'JP', host: 'www.yodobashi.com', path: /^\/product\/(\d+)\/?$/ },
  { id: 'rakuten', store: 'Rakuten', market: 'JP', host: 'item.rakuten.co.jp', path: /^\/([\w-]+\/[\w.-]+)\/?$/, params: ['variantId'] },
  { id: 'fortress', store: 'Fortress', market: 'HK', host: 'www.fortress.com.hk', path: /^\/[\w-]+\/product\/[^/]+\/p\/((?:BP_)?\d+)\/?$/, params: ['variant'] },
  { id: 'yoho', store: 'YOHO', market: 'HK', host: 'www.yohohongkong.com', path: /^\/[\w-]+\/product\/(\d+)(?:-[^/]+)?\/?$/ },
  { id: 'hktvmall', store: 'HKTVmall', market: 'HK', host: 'www.hktvmall.com', path: /^\/hktv\/.+\/p\/([\w-]+)\/?$/ },
  { id: 'taobao', store: 'Taobao', market: 'CN', provider: 'taobao', host: 'item.taobao.com', aliases: ['detail.tmall.com', 'h5.m.taobao.com', 'main.m.taobao.com', 'world.taobao.com'], path: /^\/(?:item\.htm|item\/[^/]+|awp\/core\/detail\.htm)\/?$/, queryId: 'id', params: ['skuId', 'sku_id'] },
  { id: 'jd', store: 'JD.com', market: 'CN', provider: 'jd', host: 'item.jd.com', aliases: ['item.m.jd.com'], path: /^\/(?:product\/)?(\d+)\.html?$/i },
  { id: 'pinduoduo', store: 'Pinduoduo', market: 'CN', provider: 'pinduoduo', host: 'mobile.yangkeduo.com', aliases: ['yangkeduo.com', 'mobile.pinduoduo.com'], path: /^\/goods(?:2)?\.html$/, queryId: 'goods_id', params: ['sku_id'] },
];

const redirects = new Map([
  ['a.co', ['amazon-us']], ['amzn.to', ['amazon-us', 'amazon-jp']], ['amzn.asia', ['amazon-jp']],
  ['m.tb.cn', ['taobao']], ['u.jd.com', ['jd']], ['3.cn', ['jd']], ['p.pinduoduo.com', ['pinduoduo']],
]);
const redirectStatus = new Set([301, 302, 303, 307, 308]);
const maxBytes = 5_000_000;

function cleanUrl(input) {
  try {
    const url = new URL(input);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    url.protocol = 'https:';
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export function pastedUrl(value) {
  if (typeof value !== 'string' || value.length > 4000) return null;
  const trimmed = value.trim();
  const links = trimmed.match(/https?:\/\/[^\s<>"'，。]+/gi) || [];
  if (links.length === 1) return cleanUrl(links[0].replace(/[),.;]+$/, ''));
  if (links.length === 0 && /^(?:www\.|item\.|mobile\.)[^\s]+\//i.test(trimmed)) return cleanUrl('https://' + trimmed);
  return null;
}

export function matchProductLink(value) {
  const url = cleanUrl(value);
  if (!url) return null;
  const rule = retailers.find(rule => [rule.host, rule.host.replace(/^www\./, ''), ...(rule.aliases || [])].includes(url.hostname));
  if (!rule) return null;
  const match = rule.path.exec(url.pathname);
  if (!match) return null;
  const catalog = rule.queryId ? url.searchParams.get(rule.queryId) : match[1];
  if (!catalog || (rule.provider && !/^\d{5,25}$/.test(catalog))) return null;
  const selected = new URLSearchParams();
  for (const param of rule.params || []) {
    const value = url.searchParams.get(param);
    if (value && /^[\w.-]{1,120}$/.test(value)) selected.set(param, value);
  }
  if (rule.queryId) selected.set(rule.queryId, catalog);
  url.search = selected.toString();
  if (rule.host.startsWith('www.')) url.hostname = rule.host;
  if (rule.provider === 'jd' && url.hostname === 'item.m.jd.com') {
    url.hostname = 'item.jd.com';
    url.pathname = '/' + catalog + '.html';
  }
  const variant = selected.get('skuId') || selected.get('sku_id');
  const selection = rule.provider === 'taobao' ? variant || '' : (rule.params || []).map(name => selected.get(name) || '').join('|');
  return { ...rule, catalog, variant, url: url.href, key: [rule.id, catalog.toLowerCase(), selection].join(':') };
}

async function readDocument(response) {
  const type = response.headers.get('content-type') || '';
  if (!response.ok || !type.toLowerCase().includes('html') || Number(response.headers.get('content-length')) > maxBytes || !response.body) {
    await response.body?.cancel();
    throw new ProviderError('The store didn’t return a readable product page.', 422);
  }
  const reader = response.body.getReader();
  const buffers = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw new ProviderError('The product page was too large to check.', 422);
      buffers.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const bytes of buffers) { data.set(bytes, offset); offset += bytes.length; }
  const encoding = (type + ' ' + new TextDecoder('windows-1252').decode(data.subarray(0, 2048))).match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(encoding || 'utf-8').decode(data);
  } catch {
    return new TextDecoder().decode(data);
  }
}

async function visit(start, { short = false } = {}) {
  let url = new URL(short ? start : start.url);
  const allowed = short ? redirects.get(url.hostname) : [start.id];
  const timeout = AbortSignal.timeout(13_000);
  try {
    for (let count = 0; count < 4; count++) {
      const match = matchProductLink(url);
      const intermediate = short && redirects.get(url.hostname)?.some(id => allowed.includes(id));
      if (short && match && allowed.includes(match.id)) return match;
      if (!intermediate && (!match || !allowed.includes(match.id) || match.key !== start.key)) break;
      if (match) url = new URL(match.url);
      const res = await fetch(url, { redirect: 'manual', signal: timeout, headers: { Accept: 'text/html, application/xhtml+xml' } });
      if (!redirectStatus.has(res.status)) {
        if (!short) return await readDocument(res);
        await res.body?.cancel();
        break;
      }
      const next = res.headers.get('location');
      await res.body?.cancel();
      if (!next) break;
      url = cleanUrl(new URL(next, url));
      if (!url) break;
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
  }
  throw new ProviderError(short ? 'Open the short link and paste the full product URL.' : 'The store’s product page could not be checked.', 422);
}

function isType(value, type) {
  return [value].flat().some(value => typeof value === 'string' && (value === type || value.endsWith('/' + type)));
}

function structuredProducts($) {
  function collect(value) {
    if (Array.isArray(value)) return value.flatMap(collect);
    if (isType(value?.['@type'], 'Product')) return [value];
    if (value?.['@graph']) return collect(value['@graph']);
    return [];
  }
  return $('script[type="application/ld+json"]').toArray().flatMap(script => {
    try { return collect(JSON.parse($(script).text())); } catch { return []; }
  });
}

function valueOf(node) {
  return node.attr('content') || node.attr('href') || node.attr('src') || node.text().trim();
}

function microdataProducts($) {
  return $('[itemtype$="/Product"][itemscope]').toArray().map(node => {
    const product = $(node);
    const offers = product.find('[itemprop="offers"][itemtype$="/Offer"][itemscope]').toArray().map(node => {
      const offer = $(node);
      return {
        '@type': 'Offer', price: valueOf(offer.find('[itemprop="price"]').first()),
        priceCurrency: valueOf(offer.find('[itemprop="priceCurrency"]').first()),
        availability: valueOf(offer.find('[itemprop="availability"]').first()),
        itemCondition: valueOf(offer.find('[itemprop="itemCondition"]').first()),
      };
    });
    return {
      name: valueOf(product.find('[itemprop="name"]').first()) || $('meta[property="og:title"]').attr('content'),
      sku: valueOf(product.find('[itemprop="sku"]').first()), image: $('meta[property="og:image"]').attr('content'),
      offers,
    };
  });
}

export function parseRetailOffer(html, link) {
  const $ = load(html);
  const currency = markets[link.market].currency;
  const products = structuredProducts($);
  const markup = products.length ? products : microdataProducts($);
  const query = new URL(link.url).searchParams;
  const selectedSku = query.get('variant') || query.get('variantId');
  const sellerKey = query.get('smid') || query.get('selectedSellerId');
  const offerKey = query.get('selectedOfferId');
  const offers = markup.flatMap(product => {
    const sku = String(product.sku ?? '').trim();
    const url = matchProductLink(typeof product.url === 'string' ? product.url : '');
    if (url && url.key !== link.key && sku !== (selectedSku || link.catalog)) return [];
    if (selectedSku && sku !== selectedSku) return [];
    if (!product.name || (markup.length > 1 && url?.key !== link.key && sku !== (selectedSku || link.catalog))) return [];
    return [product.offers].flat().flatMap(offer => {
      if (!isType(offer?.['@type'], 'Offer') || offer.priceCurrency !== currency) return [];
      if (offer.availability && !['InStock', 'OnlineOnly', 'LimitedAvailability'].some(type => isType(offer.availability, type))) return [];
      if (offer.itemCondition && !isType(offer.itemCondition, 'NewCondition')) return [];
      if (/member|installment|trade.in|monthly/i.test(String(offer.name || ''))) return [];
      if (sku && offer.sku != null && String(offer.sku) !== sku) return [];
      const amount = amountOf(offer.price, currency);
      if (!amount) return [];
      const seller = typeof offer.seller?.name === 'string' ? offer.seller.name.trim().slice(0, 160) : link.store;
      const photo = [product.image].flat()[0];
      const image = safeUrl(typeof photo === 'object' ? photo?.url || photo?.contentUrl : photo);
      const listingId = sku || link.catalog.toLowerCase();
      const offerUrl = cleanUrl(offer.url)?.searchParams;
      const offerSeller = offerUrl?.get('smid') || offerUrl?.get('selectedSellerId') || offer.seller?.identifier;
      if (sellerKey && String(offerSeller ?? '') !== sellerKey) return [];
      if (offerKey && offerUrl?.get('selectedOfferId') !== offerKey) return [];
      const regularPrices = new Set([offer.priceSpecification].flat()
        .filter(spec => isType(spec?.priceType, 'StrikethroughPrice') && spec.priceCurrency === currency)
        .map(spec => amountOf(spec.price, currency)).filter(Boolean));
      const discount = regularPrices.size === 1 ? offerDiscount(amount, regularPrices.values().next().value) : null;
      return [{
        provider: 'retail', market: link.market, store: link.store, seller, title: String(product.name).trim().slice(0, 300),
        amount, currency, url: link.url, image, variant: typeof product.color === 'string' ? product.color.slice(0, 120) : '',
        identity: JSON.stringify([link.id, listingId, seller, sellerKey, link.variant]),
        lookup: { url: link.url }, basis: 'Retailer page price', discount,
      }];
    });
  });
  const unique = new Map(offers.map(offer => [JSON.stringify([offer.identity, offer.amount, offer.discount]), offer]));
  if (unique.size !== 1) return null;
  return unique.values().next().value;
}

export async function retailOffer(link) {
  const html = await visit(link);
  const offer = parseRetailOffer(html, link);
  if (!offer) throw new ProviderError('The store didn’t expose one available price for this listing.', 422);
  return offer;
}

export async function resolveProductLink(value, providers) {
  const url = pastedUrl(value);
  if (!url) throw new ProviderError('Paste one product link from your browser or the store’s Share menu.', 400);
  const direct = matchProductLink(url);
  const link = direct || (redirects.has(url.hostname) ? await visit(url, { short: true }) : null);
  if (!link) throw new ProviderError('This link isn’t a supported product page. Open the individual listing and copy its link.', 422);
  if (link.provider) {
    const [offer] = await providers.adapters[link.provider].offers({
      provider: link.provider, catalog: link.catalog, variant: link.variant, query: '', image: null,
    });
    if (!offer) throw new ProviderError('The provider didn’t return a price for that listing or variant.', 422);
    return { ...offer, url: link.url };
  }

  try {
    return await retailOffer(link);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (link.id === 'amazon-jp' || link.id === 'amazon-us') {
      if (!providers.ready.google) {
        throw new ProviderError('Amazon’s product page couldn’t be read. Set SERPAPI_KEY on the Pricewise server to enable lookup by Amazon product ID.', 503);
      }
      if (new URL(link.url).searchParams.has('smid')) {
        throw new ProviderError('Amazon’s page couldn’t be read for this seller. Paste the main product link to track its featured offer.', 422);
      }
      const offer = await providers.adapters.amazon.lookup(link);
      if (!offer) throw new ProviderError('The Amazon feed didn’t return an available new price for this exact listing.', 422);
      return offer;
    }
    if (!providers.ready.google) throw error;
    const slug = new URL(link.url).pathname.split('/').filter(part => /[a-z]+(?:-[a-z\d]+){2,}/i.test(part)).at(-1);
    const query = slug ? slug.replace(/-/g, ' ').slice(0, 100) : link.catalog.replace('/', ' ');
    const results = await providers.adapters.google.search(query, link.market);
    for (const result of results.slice(0, 3)) {
      const offers = await providers.adapters.google.offers(result);
      const exact = offers.filter(offer => matchProductLink(offer.url)?.key === link.key);
      if (exact.length === 1) return exact[0];
    }
    throw error;
  }
}
