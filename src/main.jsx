import React, { useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, Bell, Check,
  ChevronDown, ChevronRight, ExternalLink, Globe2, LayoutGrid, Link2, ListFilter,
  LockKeyhole, Package, Plus, RefreshCw, Search, Settings, Share, Target, TrendingUp, X,
} from 'lucide-react';
import { completeGoogleReturn, startGoogleLogin } from './google-sign-in.js';
import './styles.css';

const day = 86_400_000;
const googleSignIn = import.meta.env.VITE_PRICEWISE_GOOGLE_SIGN_IN === '1';
const marketInfo = {
  HK: { flag: '🇭🇰', name: 'Hong Kong', currency: 'HKD' },
  JP: { flag: '🇯🇵', name: 'Japan', currency: 'JPY' },
  US: { flag: '🇺🇸', name: 'United States', currency: 'USD' },
  CN: { flag: '🇨🇳', name: 'Mainland China', currency: 'CNY' },
};
const menu = [
  ['watchlist', 'Watchlist', LayoutGrid],
  ['search', 'Search', Search],
  ['alerts', 'Alerts', Bell],
];
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
const updateTimeFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const discountFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, style: 'percent' });

function formatPrice(amount, currency) {
  if (amount == null) return '—';
  const factor = currency === 'JPY' ? 1 : 100;
  const prefix = { HKD: 'HK$', USD: 'US$', JPY: '¥', CNY: 'CN¥' }[currency];
  return prefix + new Intl.NumberFormat('en-US', { minimumFractionDigits: factor === 1 ? 0 : 2, maximumFractionDigits: factor === 1 ? 0 : 2 }).format(amount / factor);
}
const formatDate = ts => dateFormat.format(ts);
const priceUpdatedAt = l => [l.observedAt, l.history?.at(-1)?.at].find(at => Number.isFinite(at) && at > 0) ?? 0;

function estimate(listing, rates) {
  const quote = rates[listing.currency];
  if (!quote || listing.amount == null || (!quote.date && listing.provider !== 'demo')) return null;
  const factor = listing.currency === 'JPY' ? 1 : 100;
  return { label: '≈ ' + formatPrice(Math.round(listing.amount / factor * quote.rate * 100), 'HKD'), date: quote.date || 'Sample exchange rate' };
}

function changeFor(watch) {
  const recently = (watch.history || []).filter(point => point.at >= Date.now() - 30 * day);
  const initial = recently[0]?.amount;
  return recently.length > 1 && initial ? (watch.amount - initial) / initial * 100 : null;
}
const changeText = change => change == null ? '—' : (change > 0 ? '+' : '') + change.toFixed(1) + '%';
const discountText = d => (d.percent < 0.1 ? '<0.1%' : discountFormatter.format(d.percent / 100)) + ' off';

async function api(path, options = {}) {
  const { body, ...request } = options;
  if (googleSignIn) await completeGoogleReturn();
  const response = await fetch('/api' + path, {
    ...request,
    referrerPolicy: googleSignIn ? 'same-origin' : undefined,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || 'Unable to reach Pricewise.'), { status: response.status, code: result.code });
  return result;
}

const Brand = () => <div className="brand"><span className="brand-mark"><TrendingUp size={23} strokeWidth={2.5} /></span><span>Pricewise<span className="brand-period">.</span></span></div>;

function ProductImage({ listing, className = '' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [listing.image]);
  return <span className={'product-image ' + className}>
    {listing.image && !failed ? <img src={listing.image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <Package size={26} />}
  </span>;
}

function MarketFlag({ market }) {
  const item = marketInfo[market];
  return <span className="flag" role="img" aria-label={item.name}>{item.flag}</span>;
}

function DiscountBadge({ discount, currency }) {
  if (!discount) return null;
  return <span className="discount-badge" title={discount.originalAmount != null ? 'Reference price ' + formatPrice(discount.originalAmount, currency) : undefined}>
    {discountText(discount)}
  </span>;
}

function plot(points, width, height, pad) {
  if (!points.length) return [];
  const amounts = points.map(point => point.amount);
  const min = Math.min(...amounts);
  const span = Math.max(...amounts) - min;
  const duration = points.at(-1).at - points[0].at;
  return points.map(point => ({
    ...point,
    x: duration ? pad + (point.at - points[0].at) / duration * (width - pad * 2) : width / 2,
    y: span ? height - pad - (point.amount - min) / span * (height - pad * 2) : height / 2,
  }));
}

function Sparkline({ points, change }) {
  const id = useId();
  const values = plot(points, 126, 37, 3);
  if (values.length < 2) return <span className="spark-empty">—</span>;
  const line = values.map(({ x, y }) => x + ',' + y).join(' ');
  const color = change > 0 ? '#c97856' : '#55916e';
  const area = [values[0].x + ',37', line, values.at(-1).x + ',37'].join(' ');
  return <svg className="sparkline" viewBox="0 0 126 37" aria-hidden="true">
    <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor={color} stopOpacity=".19" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
    <polygon points={area} fill={`url(#${id})`} />
    <polyline points={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx={values.at(-1).x} cy={values.at(-1).y} r="2.4" fill={color} />
  </svg>;
}

function HeroIllustration({ drop }) {
  const path = 'M12 41 C37 41 46 27 65 34 S91 62 111 54 S132 44 145 59 S168 86 184 73 S209 69 224 81 S248 117 269 106 S288 91 306 110 S331 149 354 127 S383 117 399 147';
  return <svg className="hero-illustration" viewBox="0 0 430 190" fill="none" aria-hidden="true">
    <defs>
      <pattern id="hero-grid" width="34" height="31" patternUnits="userSpaceOnUse"><path d="M34 0H0v31" stroke="#87b89a" strokeOpacity=".26" strokeWidth="1" /></pattern>
      <linearGradient id="hero-fill" x1="0" x2="0" y1="30" y2="174" gradientUnits="userSpaceOnUse"><stop stopColor="#abdf8e" stopOpacity=".24" /><stop offset="1" stopColor="#abdf8e" stopOpacity=".015" /></linearGradient>
      <linearGradient id="hero-grid-fade"><stop stopColor="white" stopOpacity="0" /><stop offset=".24" stopColor="white" /><stop offset="1" stopColor="white" /></linearGradient>
      <mask id="hero-mask"><rect width="430" height="188" fill="url(#hero-grid-fade)" /></mask>
    </defs>
    <rect x="8" y="6" width="415" height="172" fill="url(#hero-grid)" mask="url(#hero-mask)" />
    <path d={path + ' V175 H12Z'} fill="url(#hero-fill)" mask="url(#hero-mask)" />
    <path d={path} stroke="#d6f797" strokeWidth="2.6" strokeLinecap="round" />
    <path d="M399 30V176" stroke="#a9c3ad" strokeOpacity=".55" strokeDasharray="4 5" />
    <circle cx="399" cy="147" r="9" fill="#d6f797" fillOpacity=".16" />
    <circle cx="399" cy="147" r="4.5" fill="#d6f797" stroke="#234638" strokeWidth="1.5" />
    {drop < 0 && <g className="hero-drop" transform="rotate(-7 338 26)">
      <rect x="328" y="24" width="80" height="30" rx="7" fill="#d6f797" />
      <path d="m339 34 8 8m0-6v6h-6" stroke="#25432e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <text x="355" y="43" fill="#1d412e" fontSize="12" fontWeight="800">{Math.abs(drop).toFixed(1)}%</text>
    </g>}
  </svg>;
}

function LinkForm({ onTrack, hero = false, replacing = false }) {
  const [url, setUrl] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (!url.trim() || working) return;
    setWorking(true); setError('');
    try { await onTrack(url); setUrl(''); }
    catch (err) { setError(err.message); }
    finally { setWorking(false); }
  }

  return <form className={'link-form' + (hero ? ' hero-link-form' : '')} onSubmit={submit}>
    <div className="link-controls">
      <label className="link-field">
        <Link2 size={18} aria-hidden="true" />
        <input type="text" inputMode="url" aria-label={replacing ? 'Replacement product link' : 'Product link'} placeholder={replacing ? 'Paste a replacement link' : 'Paste a product link'} value={url}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={4000} required
          onChange={event => { setUrl(event.target.value); setError(''); }} />
      </label>
      <button className={'button ' + (hero ? 'lime' : 'primary')} type="submit" disabled={working}>
        {working ? <RefreshCw size={16} className="spin" /> : replacing ? null : <Plus size={17} />} {working ? 'Checking…' : replacing ? 'Save link' : 'Track link'}
      </button>
    </div>
    {error && <p className="error link-error" role="alert">{error}</p>}
  </form>;
}

function Hero({ onTrack, drop }) {
  return <section className="hero" aria-label="Start tracking prices">
    <div className="hero-content">
      <div className="hero-kicker"><span></span> MULTI-MARKET PRICE TRACKING</div>
      <h2>Track prices.<br className="hero-break" /> Catch the <em>drop.</em></h2>
      <p>Paste a store link to start tracking its price.</p>
      <LinkForm onTrack={onTrack} hero />
    </div>
    <HeroIllustration drop={drop} />
  </section>;
}

function Sidebar({ tab, onTab, unread, onSettings }) {
  return <aside className="sidebar">
    <Brand />
    <div className="side-main">
      <p className="nav-label">WORKSPACE</p>
      <nav className="desktop-nav" aria-label="Workspace">
        {menu.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => onTab(id)} aria-current={tab === id ? 'page' : undefined}>
          <Icon size={19} strokeWidth={1.8} />{label}{id === 'alerts' && unread > 0 && <span className="nav-count">{unread}</span>}
        </button>)}
      </nav>
    </div>
    <div className="side-bottom">
      <button className="side-settings" onClick={onSettings}><Settings size={18} strokeWidth={1.8} /> Settings</button>
      <div className="personal"><span className="profile-avatar">P</span><div><strong>Personal watchlist</strong><small>Private workspace</small></div></div>
    </div>
  </aside>;
}

function MobileNav({ tab, onTab, unread }) {
  return <nav className="mobile-nav" aria-label="Mobile workspace">
    {menu.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => onTab(id)} aria-current={tab === id ? 'page' : undefined}>
      <span><Icon size={21} strokeWidth={1.8} />{id === 'alerts' && unread > 0 && <span className="mobile-dot" />}</span>{label}
    </button>)}
  </nav>;
}

function WatchRow({ listing, rates, onOpen }) {
  const delta = changeFor(listing);
  const hkd = estimate(listing, rates);
  const history = listing.history.filter(point => point.at >= Date.now() - 30 * day);
  return <button className="watch-row" onClick={() => onOpen(listing.id)} aria-label={'View price history for ' + listing.title + ' at ' + listing.store}>
    <div className="row-product">
      <ProductImage listing={listing} />
      <div className="row-name">
        <strong>{listing.title}</strong>
        <span className="row-meta"><MarketFlag market={listing.market} />{listing.store}<i />{listing.currency}{listing.provider === 'demo' && <><i />Sample</>}</span>
        {listing.status !== 'current' && <span className="status warn">Last known price</span>}
      </div>
    </div>
    <div className="row-price"><strong>{formatPrice(listing.amount, listing.currency)}</strong>
      {hkd && <small title={hkd.date}>{hkd.label}</small>}
      <DiscountBadge discount={listing.discount} currency={listing.currency} />
    </div>
    <div className="row-trend"><Sparkline points={history} change={delta} /><small className={delta > 0 ? 'increased' : delta < 0 ? 'decreased' : ''}>{changeText(delta)}</small></div>
    <ChevronRight className="row-chevron" size={18} strokeWidth={1.8} />
  </button>;
}

function WatchCard({ listing, rates, onOpen }) {
  const delta = changeFor(listing);
  const hkd = estimate(listing, rates);
  const history = listing.history.filter(point => point.at >= Date.now() - 30 * day);
  const updatedAt = priceUpdatedAt(listing);
  const updated = updatedAt ? updateTimeFormat.format(updatedAt) : null;
  return <button className="watch-card" onClick={() => onOpen(listing.id)}
    aria-label={'View price history for ' + listing.title + ' at ' + listing.store + ', ' + formatPrice(listing.amount, listing.currency) + (updated ? ', updated ' + updated : '')}>
    <ProductImage listing={listing} className="watch-card-photo" />
    <div className="watch-card-price">
      <strong>{formatPrice(listing.amount, listing.currency)}</strong>
      <DiscountBadge discount={listing.discount} currency={listing.currency} />
    </div>
    {hkd && <small className="watch-card-hkd" title={hkd.date}>{hkd.label}</small>}
    {listing.status !== 'current' && <span className="status warn">Last known price</span>}
    <strong className="watch-card-title" title={listing.title}>{listing.title}</strong>
    <span className="watch-card-store"><MarketFlag market={listing.market} />{listing.store}{listing.provider === 'demo' && ' · Sample'}</span>
    {updated && <time className="watch-card-updated" dateTime={new Date(updatedAt).toISOString()}>Updated {updated}</time>}
    {delta !== null && <div className="watch-card-trend" title="30-day price change">
      <Sparkline points={history} change={delta} />
      <small className={delta > 0 ? 'increased' : delta < 0 ? 'decreased' : ''}>{changeText(delta)}</small>
    </div>}
  </button>;
}

function AlertPreview({ alert, onOpen, onAlerts }) {
  return <section className="panel alert-preview">
    <div className="panel-heading"><span className="panel-icon amber"><Bell size={18} strokeWidth={1.9} /></span><h3>Recent alert</h3></div>
    {alert ? <>
      <div className="preview-alert-status"><span /> Target reached</div>
      <strong className="preview-alert-title">{alert.title}</strong>
      <p><span>{formatPrice(alert.amount, alert.currency)}</span> at {alert.store}</p>
      <button className="text-button" onClick={() => alert.watch_id ? onOpen(alert.watch_id) : onAlerts()}>View alert <ArrowRight size={15} /></button>
    </> : <p className="muted">Set a target on any listing to get a price alert.</p>}
  </section>;
}

function MarketPanel({ watches, filter, onFilter }) {
  return <section className="panel markets-panel">
    <div className="panel-heading"><span className="panel-icon"><Globe2 size={18} /></span><h3>Markets</h3></div>
    <div className="market-list">
      {Object.entries(marketInfo).map(([code, item]) => {
        const count = watches.filter(watch => watch.market === code).length;
        return <button key={code} className={'market-row' + (filter === code ? ' chosen' : '')} onClick={() => onFilter(filter === code ? 'all' : code)} aria-pressed={filter === code}>
          <MarketFlag market={code} /><span><strong>{item.name}</strong><small>{item.currency}</small></span><span className="market-count">{count}</span>
        </button>;
      })}
    </div>
    <div className="market-foot"><span /> {Object.keys(marketInfo).length} supported markets</div>
  </section>;
}

function Watchlist({ state, filter, setFilter, onOpen, onSearch, onAlerts, onTrack, onUpdate, updateProgress }) {
  const [sort, setSort] = useState('added');
  const visible = googleSignIn ? [...state.watches] : state.watches.filter(watch => filter === 'all' || watch.market === filter);
  if (sort === 'drop') visible.sort((a, b) => (changeFor(a) ?? Infinity) - (changeFor(b) ?? Infinity));
  if (sort === 'name') visible.sort((a, b) => a.title.localeCompare(b.title));
  const grouped = new Map();
  for (const watch of visible) {
    if (!grouped.has(watch.group)) grouped.set(watch.group, []);
    grouped.get(watch.group).push(watch);
  }
  const sortControl = <label className="sort-control"><ListFilter size={16} /><select aria-label="Sort watched listings" value={sort} onChange={event => setSort(event.target.value)}><option value="added">Default</option><option value="drop">Biggest drop</option><option value="name">Product name</option></select><ChevronDown size={13} /></label>;

  if (googleSignIn) {
    const updatedAt = Math.max(0, ...visible.map(priceUpdatedAt));
    return <section className="watch-section cloudflare-watch" aria-label="Saved listings">
      {visible.length > 0 && <div className="watch-toolbar">
        {updatedAt > 0 && <p className="watch-updated">Last updated <time dateTime={new Date(updatedAt).toISOString()}>{updateTimeFormat.format(updatedAt)}</time></p>}
        <div className="watch-toolbar-actions">
          <button className="button secondary watch-update-button" disabled={Boolean(updateProgress)} onClick={onUpdate}>
            <RefreshCw size={15} className={updateProgress ? 'spin' : undefined} aria-hidden="true" />
            {updateProgress ? `Updating ${updateProgress.done}/${updateProgress.total}…` : 'Update all'}
          </button>
          {sortControl}
        </div>
      </div>}
      {visible.length > 0 ? <div className="watch-grid">
        {Array.from(grouped, ([name, listings]) => <div className="watch-group" key={name}>
          {listings.length > 1 && <div className="group-name">{name}<small>{listings.length} {listings.length === 1 ? 'offer' : 'offers'}</small></div>}
          {listings.map(listing => <WatchCard key={listing.id} listing={listing} rates={state.rates} onOpen={onOpen} />)}
        </div>)}
      </div> : <div className="empty panel">
        <span className="panel-icon"><Package size={24} /></span>
        <h3>Start your watchlist</h3>
        <p>Paste a product link to start tracking its price.</p>
        <button className="button primary" onClick={onSearch}><Link2 size={16} /> Track a product link</button>
      </div>}
      <p className="price-footnote">Displayed item prices exclude shipping, duties, and checkout adjustments.</p>
    </section>;
  }

  return <>
    <Hero onTrack={onTrack} drop={Math.min(0, ...state.watches.map(watch => changeFor(watch) ?? 0))} />
    <div className="dashboard-grid">
      <section className="watch-section" aria-labelledby="tracked-heading">
        <div className="section-heading"><div><h2 id="tracked-heading">Tracked products</h2><p>{visible.length} {visible.length === 1 ? 'listing' : 'listings'} {filter === 'all' ? 'across your markets' : 'in ' + marketInfo[filter].name}</p></div>{sortControl}</div>
        <div className="filters" aria-label="Filter by market">
          <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>All markets</button>
          {Object.entries(marketInfo).map(([code, item]) => <button key={code} className={filter === code ? 'selected' : ''} onClick={() => setFilter(code)} aria-pressed={filter === code}><MarketFlag market={code} />{item.name}</button>)}
        </div>
        {visible.length > 0 ? <div className="watch-table">
          <div className="table-head"><span>PRODUCT</span><span>PRICE</span><span>30-DAY TREND</span><span></span></div>
          {Array.from(grouped, ([name, listings]) => <div className="watch-group" key={name}>
            {(listings.length > 1 || listings[0].title !== name) && <div className="group-name">{name}<small>{listings.length} {listings.length === 1 ? 'offer' : 'offers'}</small></div>}
            {listings.map(listing => <WatchRow key={listing.id} listing={listing} rates={state.rates} onOpen={onOpen} />)}
          </div>)}
        </div> : <div className="empty panel">
          <span className="panel-icon"><Package size={24} /></span>
          <h3>{filter === 'all' ? 'Start your watchlist' : 'No listings in this market'}</h3>
          <p>Search for a product and choose an offer to track.</p>
          <button className="button primary" onClick={onSearch}><Search size={16} /> Search products</button>
        </div>}
        <p className="price-footnote">Displayed item prices exclude shipping, duties, and checkout adjustments.</p>
      </section>
      <aside className="dashboard-aside">
        <MarketPanel watches={state.watches} filter={filter} onFilter={setFilter} />
        <AlertPreview alert={state.alerts[0]} onOpen={onOpen} onAlerts={onAlerts} />
      </aside>
    </div>
  </>;
}

function SearchView({ state, market, setMarket, reload, notify, onTrack }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [offers, setOffers] = useState(null);
  const [target, setTarget] = useState('');
  const [group, setGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (googleSignIn) {
    return <section className="inner-view">
      <div className="search-panel panel">
        <div className="panel-heading"><span className="panel-icon"><Link2 size={20} /></span><h2>Track a product link</h2></div>
        <p>Paste a link to an individual listing to add it to your watchlist.</p>
        <LinkForm onTrack={onTrack} />
      </div>
    </section>;
  }
  const enabled = state.demo || (market === 'CN' ? state.providers.onebound : state.providers.google);
  const groups = [...new Set(state.watches.map(watch => watch.group))];
  async function runSearch(event) {
    event.preventDefault();
    setBusy(true); setError(''); setSelected(null); setResult(null);
    try { setResult(await api('/search?' + new URLSearchParams({ q: query, market }))); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function viewOffers(item) {
    setSelected(item); setOffers(null); setBusy(true); setError(''); setTarget(''); setGroup(item.title.slice(0, 120));
    try { setOffers((await api('/offers/' + item.ticket)).offers); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function add(offer) {
    setBusy(true); setError('');
    try {
      await api('/watches', { method: 'POST', body: { ticket: offer.ticket, target: offer.alertable === false ? null : target, group } });
      await reload(); notify('Listing added to your watchlist.'); setSelected(null);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="inner-view">
    <div className="search-panel panel paste-panel">
      <div className="panel-heading"><span className="panel-icon"><Link2 size={20} /></span><h2>Track a product link</h2></div>
      <p>Paste a link to an individual listing to add it to your watchlist.</p>
      <LinkForm onTrack={onTrack} />
    </div>
    <div className="search-panel panel">
      <div className="panel-heading"><span className="panel-icon"><Search size={20} /></span><h2>Search by name or model</h2></div>
      <p>Search by name or model number and choose a store offer to watch.</p>
      <form className="search-form" onSubmit={runSearch}>
        <label className="field"><span>Product name or model</span><input type="search" placeholder={state.demo ? 'Try Sony WH-1000XM5' : 'e.g. Sony WH-1000XM5'} value={query} minLength={2} maxLength={100} required onChange={event => setQuery(event.target.value)} /></label>
        <label className="field market-field"><span>Market</span><select aria-label="Market" value={market} disabled={busy} onChange={event => { setMarket(event.target.value); setResult(null); setSelected(null); setError(''); }}>
          {Object.entries(marketInfo).map(([code, item]) => <option key={code} value={code}>{item.flag} {item.name}</option>)}
        </select></label>
        <button className="button primary" disabled={busy || !enabled} type="submit"><Search size={17} /> Search</button>
      </form>
      {!enabled && <div className="notice">Set {market === 'CN' ? 'OneBound credentials' : 'a SerpApi key'} on your server to search this market.</div>}
      {state.demo && <div className="suggestions"><span>Try a sample</span>{[['Sony WH-1000XM5', 'US'], ['Nintendo Switch OLED', 'JP'], ['Fujifilm X100VI', 'HK'], ['New Balance 327', 'CN']].map(([sample, code]) =>
        <button key={code} disabled={busy} onClick={() => { setQuery(sample); setMarket(code); setResult(null); setSelected(null); setError(''); }}>{sample}</button>)}</div>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {busy && <p className="loading" role="status"><RefreshCw size={17} className="spin" /> Checking listings…</p>}
    {!selected && result && <div className="result-section">
      <h2>{result.results.length} {result.results.length === 1 ? 'result' : 'results'}</h2>
      {result.failures.length > 0 && <p className="notice">Some marketplaces are temporarily unavailable.</p>}
      {result.results.length === 0 && <p className="muted">Try a specific model number or a different market.</p>}
      <div className="result-list">{result.results.map(item => <button key={item.ticket} className="result-row panel" disabled={busy} onClick={() => viewOffers(item)}>
        <ProductImage listing={item} /><span className="result-title"><strong>{item.title}</strong><small>{item.store || marketInfo[item.market].name}</small></span>
        <span className="result-price">{item.amount ? formatPrice(item.amount, item.currency) : 'View offers'}</span><ChevronRight size={18} />
      </button>)}</div>
    </div>}
    {selected && <div className="result-section">
      <button className="text-button" disabled={busy} onClick={() => { setSelected(null); setError(''); }}><ArrowLeft size={16} /> Back to results</button>
      <h2>{selected.title}</h2>
      {offers?.length === 0 && <p className="muted">No verifiable store offers are available for this result.</p>}
      {offers?.length > 0 && <>
        <div className="offer-fields">
          <label className="field"><span>Group as product</span><input list="watched-groups" maxLength={120} value={group} onChange={event => setGroup(event.target.value)} /></label>
          <datalist id="watched-groups">{groups.map(name => <option key={name} value={name} />)}</datalist>
          {offers.some(offer => offer.alertable !== false) && <label className="field"><span>Target price in {selected.currency} <small>(optional)</small></span><input type="number" min={0} step={selected.currency === 'JPY' ? '1' : '0.01'} inputMode="decimal" placeholder="Enter a price" value={target} onChange={event => setTarget(event.target.value)} /></label>}
        </div>
        <div className="result-list">{offers.map(offer => <article key={offer.ticket} className="result-row panel offer-row">
          <ProductImage listing={offer} /><div className="result-title"><strong>{offer.store}</strong><small>{offer.title}</small>
            <small>{[offer.seller !== offer.store ? offer.seller : '', offer.variant, offer.basis].filter(Boolean).join(' · ')}</small>
            <a href={offer.url} target="_blank" rel="noreferrer">Visit store <ExternalLink size={12} /></a>
          </div><div className="offer-actions"><strong>{formatPrice(offer.amount, offer.currency)}</strong>
            {estimate(offer, state.rates) && <small>{estimate(offer, state.rates).label}</small>}
            <button className="button primary" disabled={busy || !group.trim()} onClick={() => add(offer)}><Plus size={15} /> Track</button>
          </div>
        </article>)}</div>
      </>}
    </div>}
  </section>;
}

function AlertsView({ alerts, onOpen, onSettings, reload, notify }) {
  const [clearIds, setClearIds] = useState(null);
  const [busy, setBusy] = useState(false);
  async function markRead() {
    setBusy(true);
    try { await api('/alerts/read', { method: 'POST' }); await reload(); }
    catch (err) { notify(err.message); }
    finally { setBusy(false); }
  }
  async function clearHistory() {
    setBusy(true);
    try { await api('/alerts', { method: 'DELETE', body: { ids: clearIds } }); setClearIds(null); await reload(); notify('Alert history cleared.'); }
    catch (err) { notify(err.message); }
    finally { setBusy(false); }
  }
  return <section className="inner-view">
    <div className="panel alert-intro">
      <div className="panel-heading"><span className="panel-icon amber"><Bell size={19} /></span><h2>Price reminders</h2></div>
      <p>Get an alert when a watched listing reaches your target price.</p>
      <button className="button secondary" onClick={onSettings}><Settings size={16} /> Notification settings</button>
    </div>
    <div className="section-heading alert-heading"><h2>Alert history</h2>
      {alerts.length > 0 && <div className="alert-actions">
        {alerts.some(alert => !alert.read_at) && <button className="text-button" disabled={busy} onClick={markRead}><Check size={16} /> Mark all as read</button>}
        {googleSignIn && <button className="text-button remove-button" disabled={busy} onClick={() => setClearIds(alerts.map(alert => alert.id))}>Clear history</button>}
      </div>}
    </div>
    {alerts.length ? <div className="result-list">{alerts.map(alert => <button key={alert.id} className="result-row panel alert-result" disabled={!alert.watch_id} onClick={() => onOpen(alert.watch_id)}>
      <span className="panel-icon amber"><Target size={19} /></span>
      <span className="result-title"><strong>{alert.title}</strong><small>{alert.store} · Target reached · {formatDate(alert.at)}</small></span>
      <strong>{formatPrice(alert.amount, alert.currency)}</strong>{!alert.read_at && <span className="unread-indicator" />}
    </button>)}</div> : <div className="empty panel"><span className="panel-icon"><Bell size={24} /></span><h3>No alerts yet</h3><p>Your price alerts will appear here.</p></div>}
    {clearIds && <Modal title="Clear alert history?" close={() => { if (!busy) setClearIds(null); }}>
      <p className="muted">Delete the alerts shown in your history.</p>
      <div className="detail-actions">
        <button className="button secondary" disabled={busy} onClick={() => setClearIds(null)}>Cancel</button>
        <button className="button danger" disabled={busy} onClick={clearHistory}>{busy ? 'Clearing…' : 'Clear history'}</button>
      </div>
    </Modal>}
  </section>;
}

function Modal({ title, close, children, className = '' }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} className={'modal ' + className} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-inner">
      <div className="modal-header"><h2 id={id}>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={close}><X size={21} /></button></div>
      {children}
    </div>
  </dialog>;
}

function HistoryChart({ listing }) {
  const [range, setRange] = useState(30);
  const [active, setActive] = useState(null);
  const chartId = useId();
  const points = listing.history.filter(point => point.at >= Date.now() - range * day);
  const plotted = plot(points, 600, 162, 12);
  const selected = plotted[active] || plotted.at(-1);
  const line = plotted.map(({ x, y }) => x + ',' + y).join(' ');
  const area = plotted.length ? [[plotted[0].x, 162], line, [plotted.at(-1).x, 162]].join(' ') : '';
  return <section className="history">
    <div className="history-heading"><h3>Price history</h3><div className="segmented" aria-label="Price history range">
      {[7, 30, 90].map(value => <button key={value} className={range === value ? 'active' : ''} aria-pressed={range === value} onClick={() => { setRange(value); setActive(null); }}>{value}D</button>)}
    </div></div>
    {selected ? <>
      <div className="chart-reading" aria-live="polite">
        <strong>{formatPrice(selected.amount, listing.currency)}</strong><span>{formatDate(selected.at)}</span>
        <DiscountBadge discount={selected.discount} currency={listing.currency} />
      </div>
      <svg className="history-chart" viewBox="0 0 600 162" role="img" aria-label={`Price history over the last ${range} days`}>
        <defs><linearGradient id={chartId} x2="0" y2="1"><stop stopColor="#87be9e" stopOpacity=".35" /><stop offset="1" stopColor="#87be9e" stopOpacity=".04" /></linearGradient></defs>
        {[16, 57, 98, 139].map(y => <path key={y} d={`M0 ${y}H600`} stroke="#e2e8df" strokeDasharray="4 5" />)}
        {plotted.length > 1 && <><polygon points={area} fill={`url(#${chartId})`} /><polyline points={line} fill="none" stroke="#2c7653" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></>}
        <path d={`M${selected.x} 0V162`} stroke="#93a99b" strokeDasharray="4 5" />
        <circle cx={selected.x} cy={selected.y} r="5" fill="#2c7653" stroke="white" strokeWidth="2" />
      </svg>
      {plotted.length > 1 ? <label className="chart-scrub">
        <input type="range" aria-label="Explore price observations" min={0} max={plotted.length - 1} value={active ?? plotted.length - 1} onChange={event => setActive(Number(event.target.value))} aria-valuetext={[formatDate(selected.at), formatPrice(selected.amount, listing.currency), selected.discount && discountText(selected.discount)].filter(Boolean).join(', ')} />
        <span>{formatDate(points[0].at)}</span><span>{formatDate(points.at(-1).at)}</span>
      </label> : <p className="muted">The trend will appear after more price checks.</p>}
    </> : <p className="muted">No observations in this period.</p>}
  </section>;
}

function WatchDetail({ listing, rates, close, reload, notify }) {
  const [target, setTarget] = useState(listing.target == null ? '' : String(listing.target / (listing.currency === 'JPY' ? 1 : 100)));
  const [group, setGroup] = useState(listing.group);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const hkd = estimate(listing, rates);
  const path = '/watches/' + listing.id;
  async function run(endpoint, options, success, done) {
    setBusy(true); setError('');
    try { await api(endpoint, options); await reload(); if (success) notify(success); done?.(); }
    catch (err) { setError(err.message); await reload().catch(() => {}); }
    finally { setBusy(false); }
  }
  async function replaceLink(url) {
    setBusy(true); setError('');
    try { await api(path + '/link', { method: 'PATCH', body: { url, revision: listing.linkRevision ?? 0 } }); await reload(); setReplacing(false); notify('Listing link replaced.'); }
    finally { setBusy(false); }
  }
  return <Modal title="Listing details" close={close}>
    <div className="detail-product">
      <ProductImage listing={listing} />
      <div className="detail-label"><h3>{listing.title}</h3><p><MarketFlag market={listing.market} /> {listing.store}{listing.seller && listing.seller !== listing.store ? ' · ' + listing.seller : ''}</p>{listing.variant && <p>{listing.variant}</p>}</div>
      <div className="detail-price">
        <strong>{formatPrice(listing.amount, listing.currency)}</strong>
        {listing.discount && <div className="detail-discount">
          {listing.discount.originalAmount != null && <s title="Reference price">{formatPrice(listing.discount.originalAmount, listing.currency)}</s>}
          <DiscountBadge discount={listing.discount} currency={listing.currency} />
        </div>}
        {hkd && <small>{hkd.label}{hkd.date !== 'Sample exchange rate' && <span className="fx-date">Rate as of {hkd.date}</span>}</small>}
      </div>
    </div>
    <div className="detail-meta">
      <span className={listing.status !== 'current' ? 'status warn' : ''}>
        {listing.status === 'current' ? listing.provider === 'demo' ? 'Sample price from ' : 'Last verified ' : 'Last known price from '}{updateTimeFormat.format(listing.observedAt)}
      </span>
      <div className="detail-link-actions">
        <a href={listing.url} target="_blank" rel="noreferrer">Visit store <ExternalLink size={14} /></a>
        {googleSignIn && <button className="text-button" type="button" disabled={busy} aria-expanded={replacing} onClick={() => setReplacing(v => !v)}>{replacing ? 'Cancel replacement' : 'Replace link'}</button>}
      </div>
    </div>
    {listing.status !== 'current' && <p className="notice">{listing.status === 'unavailable' ? 'The same offer could not be verified on the last check.' : 'The price provider could not complete the last check.'}</p>}
    {replacing && <div className="detail-replacement">
      <p className="muted">Paste a link for the same product and variant priced in {listing.currency}. Your price history will carry over.</p>
      <LinkForm onTrack={replaceLink} replacing />
    </div>}
    <HistoryChart listing={listing} />
    <form className="detail-form" onSubmit={event => { event.preventDefault(); run(path, { method: 'PATCH', body: { group, ...(listing.alertable !== false ? { target } : {}) } }, 'Listing updated.'); }}>
      <label className="field"><span>Product group</span><input value={group} maxLength={120} required onChange={event => setGroup(event.target.value)} /></label>
      {listing.alertable !== false && <label className="field"><span>Target price ({listing.currency})</span><input type="number" min={0} step={listing.currency === 'JPY' ? '1' : '0.01'} placeholder="Set a target" inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} /></label>}
      <button className="button primary" disabled={busy}>Save</button>
    </form>
    {listing.alertable === false && <p className="muted">Target alerts require a verified single offer price for this listing.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="detail-actions">
      <button className="button secondary" disabled={busy} onClick={() => run(path + '/refresh', { method: 'POST' }, 'Price check finished.')}><RefreshCw size={16} className={busy ? 'spin' : ''} /> Check price</button>
      {removing ? <div className="confirm-remove"><button className="text-button" onClick={() => setRemoving(false)}>Cancel</button><button className="button danger" disabled={busy} onClick={() => run(path, { method: 'DELETE' }, 'Listing removed.', close)}>Confirm removal</button></div>
        : <button className="text-button remove-button" disabled={busy} onClick={() => setRemoving(true)}>Remove listing</button>}
    </div>
  </Modal>;
}

const applicationKey = key => {
  const value = key.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(value.padEnd(Math.ceil(value.length / 4) * 4, '=')), char => char.charCodeAt(0));
};

function SettingsView({ state, close, notify, signOut }) {
  const [subscription, setSubscription] = useState(null);
  const [registration, setRegistration] = useState(null);
  const [deviceError, setDeviceError] = useState('');
  const [busy, setBusy] = useState(false);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const capability = 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  useEffect(() => {
    if (!capability || !state.pushEnabled || (appleMobile && !standalone)) return;
    let current = true;
    (async () => {
      await navigator.serviceWorker.register('/sw.js');
      const worker = await navigator.serviceWorker.ready;
      const existing = await worker.pushManager.getSubscription();
      if (current) { setRegistration(worker); setSubscription(existing); }
    })().catch(() => { if (current) setDeviceError('This device could not start the notification service.'); });
    return () => { current = false; };
  }, [capability, state.pushEnabled, appleMobile, standalone]);

  async function notifications(action) {
    setBusy(true); setDeviceError('');
    try {
      if (action === 'enable') {
        if (Notification.permission === 'denied') throw new Error('Allow notifications in your device settings to enable reminders.');
        const value = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(state.publicKey) });
        await api('/push/subscribe', { method: 'POST', body: value.toJSON() });
        setSubscription(value); notify('Price reminders are enabled on this device.');
      } else if (action === 'disable') {
        await api('/push/subscribe', { method: 'DELETE', body: { endpoint: subscription.endpoint } });
        await subscription.unsubscribe(); setSubscription(null); notify('Price reminders are off on this device.');
      } else {
        await api('/push/test', { method: 'POST', body: { endpoint: subscription.endpoint } }); notify('Test notification sent.');
      }
    } catch (err) { setDeviceError(err.message); }
    finally { setBusy(false); }
  }

  return <Modal title="Settings" close={close}>
    <section className="settings-section">
      <div className="panel-heading"><span className="panel-icon amber"><Bell size={19} /></span><h3>Push reminders</h3></div>
      <p>On iPhone, open Pricewise in Safari, tap Share <Share size={14} />, then tap <strong>Add to Home Screen</strong>. Open Pricewise from its icon to enable notifications. Requires iOS 16.4 or later.</p>
      {!state.pushEnabled && <p className="notice">Push is available on a live HTTPS deployment with VAPID configured.</p>}
      {state.pushEnabled && appleMobile && !standalone && <p className="notice">Open the Home Screen app to enable push on this device.</p>}
      {state.pushEnabled && (!appleMobile || standalone) && !capability && <p className="notice">This browser does not support web push in the current context.</p>}
      {state.pushEnabled && capability && (!appleMobile || standalone) && <div className="detail-actions">
        <button className="button primary" disabled={busy || !registration} onClick={() => notifications(subscription ? 'disable' : 'enable')}>{subscription ? 'Disable on this device' : 'Enable notifications'}</button>
        {subscription && <button className="button secondary" disabled={busy} onClick={() => notifications('test')}>Send test notification</button>}
      </div>}
      {deviceError && <p className="error" role="alert">{deviceError}</p>}
    </section>
    <section className="settings-section">
      <div className="panel-heading"><span className="panel-icon"><Globe2 size={19} /></span><h3>Price data</h3></div>
      <p>{state.demo ? 'Sample listings use simulated prices. Supported store links can track live prices in this preview.' : `Scheduled checks run every ${state.checkHours} hours. Prices and targets use each listing’s currency.`}</p>
      {[['SerpApi', 'Google Shopping and Amazon Japan / U.S. links', 'google', 'serp'], ['OneBound', 'Taobao, JD.com, and Pinduoduo', 'onebound', 'onebound']].map(([name, market, ready, usage]) =>
        <div className="provider-row" key={name}><div><strong>{name}</strong><small>{market}</small></div>
          <span className={state.providers[ready] && !state.demo ? 'status success' : 'status neutral'}>{state.demo ? 'Sample mode' : state.providers[ready] ? 'Configured' : 'Key required'}</span>
          {!state.demo && <small className="budget">{state.budgets[usage].used}/{state.budgets[usage].cap} this month</small>}
        </div>)}
    </section>
    {!state.demo && <button className="button secondary" onClick={signOut}><LockKeyhole size={16} /> Sign out</button>}
  </Modal>;
}

function Login({ onLogin, signInError }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (googleSignIn) {
    return <div className="login-wrap"><div className="panel login-panel">
      <Brand /><h1>Sign in to Pricewise</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {!error && signInError && !busy && <p className="error" role="alert">{signInError === 'denied'
        ? 'This Google account does not have access to your watchlist.'
        : 'Google sign-in did not finish. Try again.'}</p>}
      <button className="button secondary" disabled={busy} onClick={async () => {
        setBusy(true); setError('');
        try { await startGoogleLogin(); }
        catch { setError('Could not start Google sign-in. Try again.'); setBusy(false); }
      }}>{busy ? 'Opening Google…' : 'Continue with Google'}</button>
    </div></div>;
  }
  return <div className="login-wrap"><div className="panel login-panel">
    <Brand /><h1>Welcome back</h1><p>Sign in to open your private watchlist.</p>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { await api('/login', { method: 'POST', body: { passphrase } }); await onLogin(); }
      catch (err) { setError(err.message); }
      finally { setBusy(false); }
    }}>
      <label className="field"><span>Owner passphrase</span><input type="password" autoComplete="current-password" required value={passphrase} onChange={event => setPassphrase(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy}><LockKeyhole size={16} /> Sign in</button>
    </form>
  </div></div>;
}

function App() {
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState(params.get('tab') === 'alerts' ? 'alerts' : 'watchlist');
  const [watchId, setWatchId] = useState(params.get('watch'));
  const [filter, setFilter] = useState('all');
  const [market, setMarket] = useState('US');
  const [state, setState] = useState(null);
  const [locked, setLocked] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [updateProgress, setUpdateProgress] = useState(null);
  const [settings, setSettings] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const headings = {
    watchlist: ['Watchlist', 'Compare prices across your saved listings.'],
    search: googleSignIn ? ['Search'] : ['Search', 'Find offers from stores across your markets.'],
    alerts: ['Alerts', 'Stay on top of your target prices.'],
  };
  const unread = state?.alerts.filter(alert => !alert.read_at).length ?? 0;

  async function reload() {
    try { setState(await api('/state')); setLoadError(''); setLocked(false); }
    catch (err) { if (err.status === 401) { setState(null); setLocked(true); return; } throw err; }
  }

  useEffect(() => {
    const load = () => reload().catch(error => setLoadError(error.message));
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(timer); clearTimeout(toastTimer.current); document.removeEventListener('visibilitychange', load); };
  }, []);

  function onTab(next) {
    setTab(next); setWatchId(null); window.scrollTo(0, 0);
    history.replaceState(null, '', location.pathname + (next === 'alerts' ? '?tab=alerts' : ''));
  }
  function notify(message) {
    setToast(message); clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4500);
  }
  function openSearch() {
    if (filter !== 'all') setMarket(filter);
    onTab('search');
  }
  function closeWatch() {
    setWatchId(null);
    if (params.has('watch')) history.replaceState(null, '', location.pathname + (tab === 'alerts' ? '?tab=alerts' : ''));
  }
  async function trackLink(url) {
    const result = await api('/watches/link', { method: 'POST', body: { url } });
    await reload(); setFilter('all'); onTab('watchlist'); setWatchId(result.watch.id);
    notify(result.created ? 'Listing added to your watchlist.' : 'You’re already tracking this listing.');
  }
  async function updateAllPrices() {
    if (updateProgress) return;
    const ids = state.watches.map(watch => watch.id);
    const total = ids.length;
    let updated = 0, recent = 0;
    setUpdateProgress({ done: 0, total });
    for (let start = 0; start < total; start += 3) {
      const batch = ids.slice(start, start + 3);
      const results = await Promise.allSettled(batch.map(id => api('/watches/' + encodeURIComponent(id) + '/refresh', { method: 'POST' })));
      updated += results.filter(r => r.status === 'fulfilled' && r.value?.status === 'current').length;
      recent += results.filter(r => r.status === 'rejected' && r.reason?.code === 'recently_checked').length;
      setUpdateProgress({ done: start + batch.length, total });
    }
    const unavailable = total - updated - recent;
    const summary = [`Updated ${updated} of ${total} prices.`, recent ? `${recent} checked recently.` : null, unavailable ? `${unavailable} couldn’t be updated.` : null].filter(Boolean).join(' ');
    try { await reload(); notify(summary); }
    catch (err) { notify(err.message); }
    finally { setUpdateProgress(null); }
  }
  async function signOut() {
    try { await api('/logout', { method: 'POST' }); setSettings(false); setState(null); setLocked(true); }
    catch (err) { notify(err.message); }
  }

  if (locked) return <Login onLogin={reload} signInError={params.get('sign-in')} />;
  if (!state) return <div className="login-wrap"><div className="login-panel panel"><Brand />{loadError ? <><p className="error">{loadError}</p><button className="button primary" onClick={() => reload().catch(err => setLoadError(err.message))}>Try again</button></> : <p role="status">Loading your watchlist…</p>}</div></div>;
  const activeWatch = state.watches.find(watch => watch.id === watchId);
  return <div className="app-shell">
    <Sidebar tab={tab} onTab={onTab} unread={unread} onSettings={() => setSettings(true)} />
    <div className="main-shell">
      <div className="mobile-top"><Brand /><button className="icon-button" aria-label="Settings" onClick={() => setSettings(true)}><Settings size={21} /></button></div>
      <main>
        <header className="page-header">
          <div><h1>{headings[tab][0]}</h1>{headings[tab][1] && <p>{headings[tab][1]}</p>}</div>
          <div className="header-actions">
            {state.demo && <button className="demo-badge" onClick={() => setSettings(true)}><span /> Preview workspace</button>}
            <button className="icon-button header-bell" aria-label={unread > 0 ? 'Alerts, ' + unread + ' unread' : 'Alerts'} onClick={() => onTab('alerts')}><Bell size={19} />{unread > 0 && <span />}</button>
          </div>
        </header>
        {loadError && <p className="error" role="alert">{loadError}</p>}
        {tab === 'watchlist' && <Watchlist state={state} filter={filter} setFilter={setFilter} onOpen={setWatchId} onSearch={openSearch} onAlerts={() => onTab('alerts')} onTrack={trackLink} onUpdate={updateAllPrices} updateProgress={updateProgress} />}
        {tab === 'search' && <SearchView state={state} market={market} setMarket={setMarket} reload={reload} notify={notify} onTrack={trackLink} />}
        {tab === 'alerts' && <AlertsView alerts={state.alerts} onOpen={setWatchId} onSettings={() => setSettings(true)} reload={reload} notify={notify} />}
      </main>
    </div>
    <MobileNav tab={tab} onTab={onTab} unread={unread} />
    {activeWatch && <WatchDetail key={activeWatch.id} listing={activeWatch} rates={state.rates} close={closeWatch} reload={reload} notify={notify} />}
    {settings && <SettingsView state={state} close={() => setSettings(false)} notify={notify} signOut={signOut} />}
    {toast && <div className="toast" role="status"><Check size={17} />{toast}</div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
