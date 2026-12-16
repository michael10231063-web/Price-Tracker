import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  Clock3,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { arrange, estimate, formatPrice, priceUpdatedAt, updateTimeFormat } from './tracker.js';
import { ProductImage, DiscountBadge, plot } from './shared.jsx';

function Trend({ points, delta }) {
  if (delta == null) return null;
  const values = plot(points, 90, 24, 2);
  const end = values.at(-1);
  return (
    <span className={'trend ' + (delta < 0 ? 'down' : delta > 0 ? 'up' : '')} title="30-day price change">
      <svg viewBox="0 0 90 24" aria-hidden="true">
        <polyline
          points={values.map((p) => p.x + ',' + p.y).join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <circle cx={end.x} cy={end.y} r="2" fill="currentColor" />
      </svg>
      <span>
        {delta < 0 ? <ArrowDownRight size={14} /> : delta > 0 ? <ArrowUpRight size={14} /> : null}
        {Math.abs(delta).toFixed(1)}%
      </span>
      <small>30d</small>
    </span>
  );
}

const WatchCard = React.memo(
  function WatchCard({ item, rates, onOpen, eager }) {
    const { listing, points, delta } = item;
    const hkd = estimate(listing, rates);
    const updatedAt = priceUpdatedAt(listing);
    const updated = updatedAt ? updateTimeFormat.format(updatedAt) : null;
    const current = listing.status === 'current';
    const reached = current && listing.target && listing.amount <= listing.target;
    return (
      <button
        className="watch-card"
        onClick={() => onOpen(listing.id)}
        aria-label={
          'View price history for ' +
          listing.title +
          ' at ' +
          listing.store +
          ', ' +
          (current ? '' : 'last known price ') +
          formatPrice(listing.amount, listing.currency) +
          (updated ? ', updated ' + updated : '')
        }
      >
        <span className="photo">
          <ProductImage listing={listing} eager={eager} />
          {current && <DiscountBadge discount={listing.discount} currency={listing.currency} />}
          {listing.target != null && (
            <span
              className={'target-mark' + (reached ? ' reached' : '')}
              title={'Target ' + formatPrice(listing.target, listing.currency)}
            >
              {reached ? <Check size={16} /> : <Bell size={15} />}
            </span>
          )}
        </span>
        <span className="card-copy">
          <span className="price-line">
            <strong>{formatPrice(listing.amount, listing.currency)}</strong>
            {hkd && <small title={hkd.date}>{hkd.label}</small>}
          </span>
          {!current && <span className="warn">Last known price</span>}
          <span className="item-title" title={listing.title}>
            {listing.title}
          </span>
          <span className="store">
            {listing.store} · {listing.market}
          </span>
          {updated && <time dateTime={new Date(updatedAt).toISOString()}>Updated {updated}</time>}
          <Trend points={points} delta={delta} />
        </span>
      </button>
    );
  },
  (a, b) =>
    a.item.listing === b.item.listing &&
    a.item.points.length === b.item.points.length &&
    a.rates === b.rates &&
    a.onOpen === b.onOpen &&
    a.eager === b.eager,
);

const filters = [
  ['all', 'All'],
  ['drops', 'Price drops'],
  ['sale', 'On sale'],
];
const sortModes = {
  added: 'Default',
  drop: 'Biggest drop',
  discount: 'Discount',
  updated: 'Last updated',
  name: 'Product name',
};

function usePreference(key, choices) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      if (choices.includes(saved)) return saved;
    } catch {
      /* Storage may be disabled. */
    }
    return choices[0];
  });
  return [
    value,
    (next) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* Remain usable in memory. */
      }
    },
  ];
}

export function Watchlist({ state, onOpen, onSearch, onUpdate, updateProgress }) {
  const [sort, setSort] = usePreference('pricewise.sort', Object.keys(sortModes));
  const [layout, setLayout] = usePreference('pricewise.layout', ['grid', 'list']);
  const [filter, setFilter] = useState('all');
  const { watches } = state;
  const { groups, byGroup } = useMemo(() => arrange(watches, filter, sort), [watches, filter, sort]);
  const updatedAt = Math.max(0, ...watches.map(priceUpdatedAt));
  const eagerIds = new Set(
    Array.from(byGroup.values())
      .flat()
      .slice(0, 4)
      .map((item) => item.listing.id),
  );
  return (
    <section className="watch-section" aria-label="Saved listings">
      <header className="page-header">
        <div>
          <h1>Watchlist</h1>
          {updatedAt > 0 && (
            <p className="watch-updated">
              <Clock3 size={13} />
              Last updated{' '}
              <time dateTime={new Date(updatedAt).toISOString()}>{updateTimeFormat.format(updatedAt)}</time>
            </p>
          )}
        </div>
        {watches.length > 0 && (
          <div className="watch-actions">
            <button className="button secondary update" disabled={Boolean(updateProgress)} onClick={onUpdate}>
              <RefreshCw size={16} className={updateProgress ? 'spin' : ''} aria-hidden="true" />
              <span aria-live="polite">
                {updateProgress ? updateProgress.done + ' / ' + updateProgress.total : 'Update all'}
              </span>
            </button>
            <button className="button primary desktop-add" onClick={onSearch}>
              <Plus size={17} />
              Add product
            </button>
          </div>
        )}
      </header>
      {watches.length ? (
        <>
          <div className="tools">
            <div className="filters">
              {filters.map(([key, label]) => (
                <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label} <small>{groups[key].length}</small>
                </button>
              ))}
            </div>
            <div className="views">
              <label className="sort-control">
                <SlidersHorizontal size={17} />
                <span>{sortModes[sort]}</span>
                <ChevronDown size={14} />
                <select aria-label="Sort watched listings" value={sort} onChange={(e) => setSort(e.target.value)}>
                  {Object.entries(sortModes).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="icon-button"
                aria-label={layout === 'grid' ? 'List view' : 'Grid view'}
                onClick={() => setLayout(layout === 'grid' ? 'list' : 'grid')}
              >
                {layout === 'grid' ? <List size={20} /> : <LayoutGrid size={18} />}
              </button>
            </div>
          </div>
          {byGroup.size ? (
            <div className={'watch-grid ' + layout}>
              {Array.from(byGroup, ([name, items]) => (
                <React.Fragment key={name}>
                  {items.length > 1 && (
                    <h2 className="group-name">
                      {name} <small>{items.length} offers</small>
                    </h2>
                  )}
                  {items.map((item) => (
                    <WatchCard
                      key={item.listing.id}
                      item={item}
                      rates={state.rates}
                      onOpen={onOpen}
                      eager={eagerIds.has(item.listing.id)}
                    />
                  ))}
                </React.Fragment>
              ))}
            </div>
          ) : (
            <div className="empty">
              <h2>{filter === 'drops' ? 'No price drops in the last 30 days' : 'No current discounts'}</h2>
              <button className="text-button" onClick={() => setFilter('all')}>
                See all products
              </button>
            </div>
          )}
          <p className="price-footnote">Prices exclude shipping, duties and checkout adjustments.</p>
        </>
      ) : (
        <div className="first-item">
          <img src="/images/still-life.webp" alt="" />
          <div>
            <h2>Start your watchlist</h2>
            <p>Add a store link to follow the price and set a target.</p>
            <button className="button primary" onClick={onSearch}>
              <Plus size={18} />
              Add product
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
