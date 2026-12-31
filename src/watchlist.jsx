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
import { day, arrange, estimate, formatPrice, priceUpdatedAt, updateTimeFormat } from './tracker.js';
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

function OfferGroup({ name, items, rates, onOpen, eagerIds }) {
  const first = items[0].listing;
  const matched = items.every(({listing:l}) => l.title === first.title &&
    l.variant === first.variant && (l.provider === 'demo') === (first.provider === 'demo'));
  const compact = matched && items.length > 1 && name === first.title;
  const rows = items.map(({listing:l, points, delta}) => {
    const fx = estimate(l, rates);
    const quote = fx && Math.abs(Date.now()-Date.parse(fx.date)) < 7*day && fx.cents > 0 ? fx : null;
    const stale = needsCheck(l);
    const price = stale || l.alertable === false || !(l.amount>0) ? null :
      l.currency === 'HKD' ? l.amount : quote?.cents;
    return {l, points, delta, quote, stale, price};
  });
  const prices = rows.map(r=>r.price);
  const low = matched && prices.every(p=>Number.isFinite(p)&&p>0) && Math.min(...prices)<Math.max(...prices)
    ? Math.min(...prices) : null;
  return <article className="offers">
    {items.length>1 && <h2>{matched && <ProductImage listing={first} eager={eagerIds.has(first.id)}/>}
      <span>{name}{compact && <small>{first.variant}</small>}</span><small>{items.length} offers</small></h2>}
    {rows.map(({l,points,delta,quote,stale,price})=>{
      const best = low!==null && low===price;
      const original = formatPrice(l.amount,l.currency);
      const at = priceUpdatedAt(l);
      return <button key={l.id} className="offer" onClick={()=>onOpen(l.id)} aria-label={[l.title,l.variant,l.store,original,quote?.label,best&&'Lowest',stale&&'Last known price',at&&updateTimeFormat.format(at)].filter(Boolean).join(', ')}>
        {!compact && <span className="product"><ProductImage listing={l} eager={eagerIds.has(l.id)}/>{[l.title,l.variant].filter(Boolean).join(' · ')}</span>}
        <span className="merchant"><b>{{HK:'🇭🇰',JP:'🇯🇵',US:'🇺🇸',CN:'🇨🇳'}[l.market]||l.market} {l.store}</b>
          {!!at && <time dateTime={new Date(at).toISOString()}>{updateTimeFormat.format(at)}</time>}
          <Trend points={points} delta={delta}/></span>
        <span className="money" data-low={best}><strong>{quote?.label||original}</strong>
          <span>{quote && original} {best && <span className="badge lowest">Lowest</span>}</span>
          {stale ? <small>Last known price</small> : <DiscountBadge discount={l.discount} currency={l.currency}/>}
          {l.target!=null && <small>{!stale && l.amount!=null && l.amount<=l.target?<Check size={14}/>:<Bell size={14}/>} {formatPrice(l.target,l.currency)}</small>}
        </span>
      </button>;
    })}
  </article>;
}
const needsCheck = l => l.status !== 'current' || !priceUpdatedAt(l) || Math.abs(Date.now()-priceUpdatedAt(l))>day;
const filters = [
  ['all', 'All'],
  ['drops', 'Price drops'],
  ['sale', 'On sale'],
  ['check', 'Check needed'],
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
  const { groups, byGroup: allGroups } = useMemo(() => arrange(watches, 'all', sort), [watches, sort]);
  const counts = Object.fromEntries(filters.map(([key]) => [key, new Set(
    (key==='check' ? groups.all.filter(i=>needsCheck(i.listing)) : groups[key]).map(i=>i.listing.group)
  )]));
  const byGroup = new Map([...allGroups].filter(([name]) => counts[filter].has(name)));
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
            <button className="btn btn-primary update" disabled={Boolean(updateProgress)} onClick={onUpdate}>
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
                  {label} <small>{counts[key].size}</small>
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
                <OfferGroup key={name} name={name} items={items} rates={state.rates} onOpen={onOpen} eagerIds={eagerIds}/>
              ))}
            </div>
          ) : (
            <div className="empty">
              <h2>{filter === 'drops' ? 'No price drops in the last 30 days' : filter==='check' ? 'All prices are up to date' : 'No current discounts'}</h2>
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
