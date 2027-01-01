export const day = 86_400_000;
export const googleSignIn = import.meta.env?.VITE_PRICEWISE_GOOGLE_SIGN_IN === '1';
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
export const updateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const discountFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, style: 'percent' });
const yen = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatPrice(amount, currency) {
  if (amount == null) return '—';
  const prefix = { HKD: 'HK$', USD: 'US$', JPY: '¥', CNY: 'CN¥' }[currency] ?? currency + ' ';
  return prefix + (currency === 'JPY' ? yen.format(amount) : cents.format(amount / 100));
}
export const formatDate = (ts) => dateFormat.format(ts);
export const priceUpdatedAt = (l) =>
  [l.observedAt, l.history?.at(-1)?.at].find((at) => Number.isFinite(at) && at > 0) ?? 0;
export const discountText = (d) => (d.percent < 0.1 ? '<0.1%' : discountFormatter.format(d.percent / 100)) + ' off';

export function estimate(listing, rates) {
  const quote = rates[listing.currency];
  if (listing.currency === 'HKD' || !quote || listing.amount == null || (!quote.date && listing.provider !== 'demo'))
    return null;
  const factor = listing.currency === 'JPY' ? 1 : 100;
  return {
    cents: Math.round((listing.amount / factor) * quote.rate * 100),
    label: '≈ ' + formatPrice(Math.round((listing.amount / factor) * quote.rate * 100), 'HKD'),
    date: quote.date || 'Sample exchange rate',
  };
}

export function trend(listing, now = Date.now()) {
  const points = listing.history.filter((point) => point.at >= now - 30 * day);
  const start = points[0]?.amount;
  const delta = points.length > 1 && start ? ((listing.amount - start) / start) * 100 : null;
  return { listing, points, delta };
}

export function arrange(watches, filter, sort, now = Date.now()) {
  const all = watches.map((watch) => trend(watch, now));
  const groups = {
    all,
    drops: all.filter((item) => item.delta < 0 && item.listing.status === 'current'),
    sale: all.filter((item) => item.listing.discount?.percent > 0 && item.listing.status === 'current'),
  };
  const items = groups[filter];
  if (sort === 'drop') items.sort((a, b) => (a.delta ?? Infinity) - (b.delta ?? Infinity));
  if (sort === 'name') items.sort((a, b) => a.listing.title.localeCompare(b.listing.title));
  if (sort === 'discount')
    items.sort((a, b) => (b.listing.discount?.percent ?? 0) - (a.listing.discount?.percent ?? 0));
  if (sort === 'updated') items.sort((a, b) => priceUpdatedAt(b.listing) - priceUpdatedAt(a.listing));
  const byGroup = new Map();
  for (const item of items) {
    const name = item.listing.group;
    if (!byGroup.has(name)) byGroup.set(name, []);
    byGroup.get(name).push(item);
  }
  return { groups, byGroup };
}

// Keep three requests in flight without making the next item wait for a slow store.
export async function refreshQueue(ids, refresh, progress) {
  let next = 0,
    done = 0,
    updated = 0,
    recent = 0;
  let stopped = false;
  async function worker() {
    while (!stopped && next < ids.length) {
      const id = ids[next++];
      let item;
      try {
        item = await refresh(id);
        if (item?.status === 'current') updated++;
      } catch (error) {
        if (error.code === 'recently_checked') recent++;
        if (error.status === 401) {
          stopped = true;
          throw error;
        }
      }
      if (!stopped) progress(++done, item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 3) }, worker));
  return { updated, recent, unavailable: ids.length - updated - recent };
}
