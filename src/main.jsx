import React, { useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  ExternalLink,
  Globe2,
  LayoutGrid,
  Link2,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share,
  Target,
  X,
  Clipboard,
} from 'lucide-react';
import { completeGoogleReturn, startGoogleLogin } from './google-sign-in.js';
import {
  day,
  googleSignIn,
  formatDate,
  formatPrice,
  discountText,
  estimate,
  priceUpdatedAt,
  updateTimeFormat,
  refreshQueue,
} from './tracker.js';
import { ProductImage, DiscountBadge, plot } from './shared.jsx';
import { Watchlist } from './watchlist.jsx';
import './master.css';
import './styles.css';

const marketInfo = {
  HK: { flag: '🇭🇰', name: 'Hong Kong', currency: 'HKD' },
  JP: { flag: '🇯🇵', name: 'Japan', currency: 'JPY' },
  US: { flag: '🇺🇸', name: 'United States', currency: 'USD' },
  CN: { flag: '🇨🇳', name: 'Mainland China', currency: 'CNY' },
};
const menu = [
  ['watchlist', 'Watchlist', LayoutGrid],
  ['search', googleSignIn ? 'Add' : 'Search', googleSignIn ? Plus : Search],
  ['alerts', 'Alerts', Bell],
];
async function api(path, options = {}) {
  const { body, ...request } = options;
  if (googleSignIn) await completeGoogleReturn();
  const response = await fetch('/api' + path, {
    ...request,
    referrerPolicy: googleSignIn ? 'same-origin' : undefined,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  });
  if (response.status === 304) return null;
  const result = await response.json().catch(() => {
    throw new Error('The server did not respond. Please try again.');
  });
  if (path === '/state' && response.ok) result.tag = response.headers.get('ETag');
  if (!response.ok)
    throw Object.assign(new Error(result.error || 'Unable to reach Pricewise.'), {
      status: response.status,
      code: result.code,
    });
  return result;
}

const Brand = () => <span className="brand">Pricewise</span>;

function Navigation({ tab, onTab, unread, mobile }) {
  return (
    <nav className={mobile ? 'mobile-nav' : 'desktop-nav'} aria-label={mobile ? 'Mobile workspace' : 'Workspace'}>
      {menu.map(([id, label, Icon]) => (
        <button key={id} onClick={() => onTab(id)} aria-current={tab === id ? 'page' : undefined}>
          <span>
            <Icon size={mobile ? 22 : 18} />
            {id === 'alerts' && unread > 0 && <span className="unread-indicator" aria-label={unread + ' unread'} />}
          </span>
          {label}
        </button>
      ))}
    </nav>
  );
}

function LinkForm({ onTrack, replacing = false }) {
  const [url, setUrl] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const input = useRef(null);
  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw Error();
      setUrl(text.slice(0, 4000));
      setError('');
    } catch {
      setError('Paste the link directly in the field.');
      input.current?.focus();
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!url.trim() || working) return;
    setWorking(true);
    setError('');
    try {
      await onTrack(url.trim());
      setUrl('');
    } catch (err) {
      setError(err.message);
    } finally {
      setWorking(false);
    }
  }

  return (
    <form className="link-form" onSubmit={submit}>
      <div className="link-controls">
        <div className="link-field">
          <Link2 size={18} aria-hidden="true" />
          <input
            ref={input}
            readOnly={working}
            type="text"
            inputMode="url"
            enterKeyHint="go"
            aria-label={replacing ? 'Replacement product link' : 'Product link'}
            placeholder={replacing ? 'Paste a replacement link' : 'Paste a product link'}
            value={url}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={4000}
            required
            onChange={(event) => {
              setUrl(event.target.value);
              setError('');
            }}
          />
          {url ? (
            <button
              type="button"
              aria-label="Clear link"
              className="icon-button"
              disabled={working}
              onClick={() => {
                setUrl('');
                setError('');
                input.current.focus();
              }}
            >
              <X size={17} />
            </button>
          ) : (
            navigator.clipboard?.readText && (
              <button type="button" className="text-button" onClick={paste}>
                <Clipboard size={15} />
                Paste
              </button>
            )
          )}
        </div>
        <button className="button primary" type="submit" disabled={working}>
          {working ? <RefreshCw size={16} className="spin" /> : replacing ? null : <Plus size={17} />}{' '}
          {working ? 'Checking…' : replacing ? 'Save link' : 'Track link'}
        </button>
      </div>
      {error && (
        <p className="error link-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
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
    return (
      <section className="add-view">
        <div>
          <h1>Track a product link</h1>
          <p>Paste a store link to add the product to your watchlist.</p>
          <LinkForm onTrack={onTrack} />
          <p className="muted">After the first price check, you can set a target for an alert.</p>
        </div>
        <img src="/images/still-life.webp" alt="" />
      </section>
    );
  }
  const enabled = state.demo || (market === 'CN' ? state.providers.onebound : state.providers.google);
  const groups = [...new Set(state.watches.map((watch) => watch.group))];
  async function runSearch(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSelected(null);
    setResult(null);
    try {
      setResult(await api('/search?' + new URLSearchParams({ q: query, market })));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function viewOffers(item) {
    setSelected(item);
    setOffers(null);
    setBusy(true);
    setError('');
    setTarget('');
    setGroup(item.title.slice(0, 120));
    try {
      setOffers((await api('/offers/' + item.ticket)).offers);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function add(offer) {
    setBusy(true);
    setError('');
    try {
      await api('/watches', {
        method: 'POST',
        body: { ticket: offer.ticket, target: offer.alertable === false ? null : target, group },
      });
      await reload();
      notify('Listing added to your watchlist.');
      setSelected(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="inner-view">
      <div className="search-panel panel paste-panel">
        <div className="panel-heading">
          <span className="panel-icon">
            <Link2 size={20} />
          </span>
          <h2>Track a product link</h2>
        </div>
        <p>Paste a link to an individual listing to add it to your watchlist.</p>
        <LinkForm onTrack={onTrack} />
      </div>
      <div className="search-panel panel">
        <div className="panel-heading">
          <span className="panel-icon">
            <Search size={20} />
          </span>
          <h2>Search by name or model</h2>
        </div>
        <p>Search by name or model number and choose a store offer to watch.</p>
        <form className="search-form" onSubmit={runSearch}>
          <label className="field">
            <span>Product name or model</span>
            <input
              type="search"
              placeholder={state.demo ? 'Try Sony WH-1000XM5' : 'e.g. Sony WH-1000XM5'}
              value={query}
              minLength={2}
              maxLength={100}
              required
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="field market-field">
            <span>Market</span>
            <select
              aria-label="Market"
              value={market}
              disabled={busy}
              onChange={(event) => {
                setMarket(event.target.value);
                setResult(null);
                setSelected(null);
                setError('');
              }}
            >
              {Object.entries(marketInfo).map(([code, item]) => (
                <option key={code} value={code}>
                  {item.flag} {item.name}
                </option>
              ))}
            </select>
          </label>
          <button className="button primary" disabled={busy || !enabled} type="submit">
            <Search size={17} /> Search
          </button>
        </form>
        {!enabled && (
          <div className="notice">
            Set {market === 'CN' ? 'OneBound credentials' : 'a SerpApi key'} on your server to search this market.
          </div>
        )}
        {state.demo && (
          <div className="suggestions">
            <span>Try a sample</span>
            {[
              ['Sony WH-1000XM5', 'US'],
              ['Nintendo Switch OLED', 'JP'],
              ['Fujifilm X100VI', 'HK'],
              ['New Balance 327', 'CN'],
            ].map(([sample, code]) => (
              <button
                key={code}
                disabled={busy}
                onClick={() => {
                  setQuery(sample);
                  setMarket(code);
                  setResult(null);
                  setSelected(null);
                  setError('');
                }}
              >
                {sample}
              </button>
            ))}
          </div>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {busy && (
        <p className="loading" role="status">
          <RefreshCw size={17} className="spin" /> Checking listings…
        </p>
      )}
      {!selected && result && (
        <div className="result-section">
          <h2>
            {result.results.length} {result.results.length === 1 ? 'result' : 'results'}
          </h2>
          {result.failures.length > 0 && <p className="notice">Some marketplaces are temporarily unavailable.</p>}
          {result.results.length === 0 && <p className="muted">Try a specific model number or a different market.</p>}
          <div className="result-list">
            {result.results.map((item) => (
              <button key={item.ticket} className="result-row panel" disabled={busy} onClick={() => viewOffers(item)}>
                <ProductImage listing={item} />
                <span className="result-title">
                  <strong>{item.title}</strong>
                  <small>{item.store || marketInfo[item.market].name}</small>
                </span>
                <span className="result-price">
                  {item.amount ? formatPrice(item.amount, item.currency) : 'View offers'}
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
        </div>
      )}
      {selected && (
        <div className="result-section">
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              setSelected(null);
              setError('');
            }}
          >
            <ArrowLeft size={16} /> Back to results
          </button>
          <h2>{selected.title}</h2>
          {offers?.length === 0 && <p className="muted">No verifiable store offers are available for this result.</p>}
          {offers?.length > 0 && (
            <>
              <div className="offer-fields">
                <label className="field">
                  <span>Group as product</span>
                  <input
                    list="watched-groups"
                    maxLength={120}
                    value={group}
                    onChange={(event) => setGroup(event.target.value)}
                  />
                </label>
                <datalist id="watched-groups">
                  {groups.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                {offers.some((offer) => offer.alertable !== false) && (
                  <label className="field">
                    <span>
                      Target price in {selected.currency} <small>(optional)</small>
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={selected.currency === 'JPY' ? '1' : '0.01'}
                      inputMode="decimal"
                      placeholder="Enter a price"
                      value={target}
                      onChange={(event) => setTarget(event.target.value)}
                    />
                  </label>
                )}
              </div>
              <div className="result-list">
                {offers.map((offer) => (
                  <article key={offer.ticket} className="result-row panel offer-row">
                    <ProductImage listing={offer} />
                    <div className="result-title">
                      <strong>{offer.store}</strong>
                      <small>{offer.title}</small>
                      <small>
                        {[offer.seller !== offer.store ? offer.seller : '', offer.variant, offer.basis]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      <a href={offer.url} target="_blank" rel="noreferrer">
                        Visit store <ExternalLink size={12} />
                      </a>
                    </div>
                    <div className="offer-actions">
                      <strong>{formatPrice(offer.amount, offer.currency)}</strong>
                      {estimate(offer, state.rates) && <small>{estimate(offer, state.rates).label}</small>}
                      <button className="button primary" disabled={busy || !group.trim()} onClick={() => add(offer)}>
                        <Plus size={15} /> Track
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function AlertsView({ watches, alerts, onOpen, onSettings, reload, notify }) {
  const [clearIds, setClearIds] = useState(null);
  const [busy, setBusy] = useState(false);
  async function markRead() {
    setBusy(true);
    try {
      await api('/alerts/read', { method: 'POST' });
      await reload();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function clearHistory() {
    setBusy(true);
    try {
      await api('/alerts', { method: 'DELETE', body: { ids: clearIds } });
      setClearIds(null);
      await reload();
      notify('Alert history cleared.');
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="inner-view">
      <header className="page-header">
        <h1>Alerts</h1>
        <button className="button secondary" onClick={onSettings}>
          <Settings size={16} /> Settings
        </button>
      </header>
      <h2>Price targets</h2>
      {watches.some((item) => item.target != null) ? (
        <div className="result-list">
          {watches
            .filter((item) => item.target != null)
            .map((item) => {
              const met = item.status === 'current' && item.amount <= item.target;
              return (
                <button key={item.id} className="result-row" onClick={() => onOpen(item.id)}>
                  <ProductImage listing={item} />
                  <span className="result-title">
                    <strong>{item.title}</strong>
                    <small>
                      {item.store} · {item.status === 'current' ? 'Now' : 'Last known'}{' '}
                      {formatPrice(item.amount, item.currency)}
                    </small>
                  </span>
                  <span className={'target-label' + (met ? ' down' : '')}>
                    <strong>{formatPrice(item.target, item.currency)}</strong>
                    <small>{met ? 'Reached' : 'Target'}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })}
        </div>
      ) : (
        <p className="muted">Open a watchlist item and save a target price to get an alert here.</p>
      )}
      <div className="section-heading alert-heading">
        <h2>Alert history</h2>
        {alerts.length > 0 && (
          <div className="alert-actions">
            {alerts.some((alert) => !alert.read_at) && (
              <button className="text-button" disabled={busy} onClick={markRead}>
                <Check size={16} /> Mark all as read
              </button>
            )}
            {googleSignIn && (
              <button
                className="text-button remove-button"
                disabled={busy}
                onClick={() => setClearIds(alerts.map((alert) => alert.id))}
              >
                Clear history
              </button>
            )}
          </div>
        )}
      </div>
      {alerts.length ? (
        <div className="result-list">
          {alerts.map((alert) => (
            <button
              key={alert.id}
              className="result-row panel alert-result"
              disabled={!alert.watch_id}
              onClick={() => onOpen(alert.watch_id)}
            >
              <span className="panel-icon amber">
                <Target size={19} />
              </span>
              <span className="result-title">
                <strong>{alert.title}</strong>
                <small>
                  {alert.store} · Target reached · {formatDate(alert.at)}
                </small>
              </span>
              <strong>{formatPrice(alert.amount, alert.currency)}</strong>
              {!alert.read_at && <span className="unread-indicator" />}
            </button>
          ))}
        </div>
      ) : (
        <div className="empty panel">
          <span className="panel-icon">
            <Bell size={24} />
          </span>
          <h3>No alerts yet</h3>
          <p>Your price alerts will appear here.</p>
        </div>
      )}
      {clearIds && (
        <Modal
          title="Clear alert history?"
          close={() => {
            if (!busy) setClearIds(null);
          }}
        >
          <p className="muted">Delete the alerts shown in your history.</p>
          <div className="detail-actions">
            <button className="button secondary" disabled={busy} onClick={() => setClearIds(null)}>
              Cancel
            </button>
            <button className="button danger" disabled={busy} onClick={clearHistory}>
              {busy ? 'Clearing…' : 'Clear history'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Modal({ title, close, children, className = '' }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dialog.showModal();
    return () => {
      dialog.close();
      document.documentElement.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'modal ' + className}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="modal-inner">
        <div className="modal-header">
          <h2 id={id}>{title}</h2>
          <button className="icon-button" aria-label="Close dialog" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function HistoryChart({ listing }) {
  const [range, setRange] = useState(30);
  const [active, setActive] = useState(null);
  const chartId = useId();
  const points = listing.history.filter((point) => point.at >= Date.now() - range * day);
  const plotted = plot(points, 600, 162, 12);
  function scrub(event) {
    if (plotted.length < 2) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 600;
    setActive(
      plotted.reduce(
        (nearest, point, i) => (Math.abs(point.x - x) < Math.abs(plotted[nearest].x - x) ? i : nearest),
        0,
      ),
    );
  }
  const selected = plotted[active] || plotted.at(-1);
  const line = plotted.map(({ x, y }) => x + ',' + y).join(' ');
  const area = plotted.length ? [[plotted[0].x, 162], line, [plotted.at(-1).x, 162]].join(' ') : '';
  return (
    <section className="history">
      <div className="history-heading">
        <h3>Price history</h3>
        <div className="segmented" aria-label="Price history range">
          {[7, 30, 90].map((value) => (
            <button
              key={value}
              className={range === value ? 'active' : ''}
              aria-pressed={range === value}
              onClick={() => {
                setRange(value);
                setActive(null);
              }}
            >
              {value}D
            </button>
          ))}
        </div>
      </div>
      {selected ? (
        <>
          <div className="chart-reading" aria-live="polite">
            <strong>{formatPrice(selected.amount, listing.currency)}</strong>
            <span>{updateTimeFormat.format(selected.at)}</span>
            <DiscountBadge discount={selected.discount} currency={listing.currency} />
          </div>
          <svg
            className="history-chart"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              scrub(event);
            }}
            onPointerMove={(event) => {
              if (event.buttons) scrub(event);
            }}
            viewBox="0 0 600 162"
            role="img"
            aria-label={`Price history over the last ${range} days`}
          >
            <defs>
              <linearGradient id={chartId} x2="0" y2="1">
                <stop stopColor="#8a262f" stopOpacity=".14" />
                <stop offset="1" stopColor="#8a262f" stopOpacity=".04" />
              </linearGradient>
            </defs>
            {[16, 57, 98, 139].map((y) => (
              <path key={y} d={`M0 ${y}H600`} stroke="#dfdad4" strokeDasharray="4 5" />
            ))}
            {plotted.length > 1 && (
              <>
                <polygon points={area} fill={`url(#${chartId})`} />
                <polyline
                  points={line}
                  fill="none"
                  stroke="#84242c"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}
            <path d={`M${selected.x} 0V162`} stroke="#897c73" strokeDasharray="4 5" />
            <circle cx={selected.x} cy={selected.y} r="6" fill="#84242c" stroke="white" strokeWidth="2" />
          </svg>
          {plotted.length > 1 ? (
            <label className="chart-scrub">
              <input
                type="range"
                aria-label="Explore price observations"
                min={0}
                max={plotted.length - 1}
                value={active ?? plotted.length - 1}
                onChange={(event) => setActive(Number(event.target.value))}
                aria-valuetext={[
                  formatDate(selected.at),
                  formatPrice(selected.amount, listing.currency),
                  selected.discount && discountText(selected.discount),
                ]
                  .filter(Boolean)
                  .join(', ')}
              />
              <span>{formatDate(points[0].at)}</span>
              <span>{formatDate(points.at(-1).at)}</span>
            </label>
          ) : (
            <p className="muted">The trend will appear after more price checks.</p>
          )}
          {points.length > 1 && (
            <div className="range-summary">
              <span>
                Low <strong>{formatPrice(Math.min(...points.map((p) => p.amount)), listing.currency)}</strong>
              </span>
              <span>
                High <strong>{formatPrice(Math.max(...points.map((p) => p.amount)), listing.currency)}</strong>
              </span>
            </div>
          )}
        </>
      ) : (
        <p className="muted">No observations in this period.</p>
      )}
    </section>
  );
}

function WatchDetail({ listing, rates, close, reload, notify, updating, feedback }) {
  const [target, setTarget] = useState(
    listing.target == null ? '' : String(listing.target / (listing.currency === 'JPY' ? 1 : 100)),
  );
  const [group, setGroup] = useState(listing.group);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(''), 3600);
    return () => clearTimeout(timeout);
  }, [message]);
  const [removing, setRemoving] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const hkd = estimate(listing, rates);
  const path = '/watches/' + listing.id;
  async function run(endpoint, options, success, done) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api(endpoint, options);
      await reload();
      if (done) {
        done();
        notify(success);
      } else
        setMessage(
          result?.status && result.status !== 'current' && endpoint.endsWith('/refresh')
            ? 'Price unavailable. Showing your last verified price.'
            : success,
        );
    } catch (err) {
      setError(err.message);
      await reload().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  async function replaceLink(url) {
    setBusy(true);
    setError('');
    try {
      await api(path + '/link', { method: 'PATCH', body: { url, revision: listing.linkRevision ?? 0 } });
      await reload();
      setReplacing(false);
      setMessage('Listing link replaced.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Listing details" close={close}>
      {feedback && (
        <p className="detail-message" role="status">
          {feedback}
        </p>
      )}
      <div className="detail-product">
        <ProductImage listing={listing} />
        <div className="detail-label">
          <h3>{listing.title}</h3>
          <p>
            {listing.store} · {listing.market}
            {listing.seller && listing.seller !== listing.store ? ' · ' + listing.seller : ''}
          </p>
          {listing.variant && <p>{listing.variant}</p>}
        </div>
        <div className="detail-price">
          <strong>{formatPrice(listing.amount, listing.currency)}</strong>
          {listing.discount && (
            <div className="detail-discount">
              {listing.discount.originalAmount != null && (
                <s title="Reference price">{formatPrice(listing.discount.originalAmount, listing.currency)}</s>
              )}
              <DiscountBadge discount={listing.discount} currency={listing.currency} />
            </div>
          )}
          {hkd && (
            <small>
              {hkd.label}
              {hkd.date !== 'Sample exchange rate' && <span className="fx-date">Rate as of {hkd.date}</span>}
            </small>
          )}
        </div>
      </div>
      <div className="detail-meta">
        <span className={listing.status !== 'current' ? 'status warn' : ''}>
          {listing.status === 'current'
            ? listing.provider === 'demo'
              ? 'Sample price from '
              : 'Last verified '
            : 'Last known price from '}
          {priceUpdatedAt(listing) ? updateTimeFormat.format(priceUpdatedAt(listing)) : 'unknown'}
        </span>
        <div className="detail-link-actions">
          <a href={listing.url} target="_blank" rel="noreferrer">
            Visit store <ExternalLink size={14} />
          </a>
          {googleSignIn && (
            <button
              className="text-button"
              type="button"
              disabled={busy}
              aria-expanded={replacing}
              onClick={() => setReplacing((v) => !v)}
            >
              {replacing ? 'Cancel replacement' : 'Replace link'}
            </button>
          )}
        </div>
      </div>
      {listing.status !== 'current' && (
        <p className="notice">
          {listing.status === 'unavailable'
            ? 'The same offer could not be verified on the last check.'
            : 'The price provider could not complete the last check.'}
        </p>
      )}
      {replacing && (
        <div className="detail-replacement">
          <p className="muted">
            Paste a link for the same product and variant priced in {listing.currency}. Your price history will carry
            over.
          </p>
          <LinkForm onTrack={replaceLink} replacing />
        </div>
      )}
      <HistoryChart key={listing.history.length} listing={listing} />
      <form
        className="detail-form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            path,
            { method: 'PATCH', body: { group, ...(listing.alertable !== false ? { target } : {}) } },
            'Listing updated.',
          );
        }}
      >
        <label className="field">
          <span>Product group</span>
          <input value={group} maxLength={120} required onChange={(event) => setGroup(event.target.value)} />
        </label>
        {listing.alertable !== false && (
          <label className="field">
            <span>Target price ({listing.currency})</span>
            <input
              type="number"
              min={0}
              step={listing.currency === 'JPY' ? '1' : '0.01'}
              placeholder="Set a target"
              inputMode="decimal"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            />
          </label>
        )}
        <button className="button primary" disabled={busy}>
          Save
        </button>
      </form>
      {listing.alertable === false && (
        <p className="muted">Target alerts require a verified single offer price for this listing.</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && !busy && !error && (
        <p role="status" className="detail-message">
          {message}
        </p>
      )}
      <div className="detail-actions">
        <button
          className="button secondary"
          disabled={busy || updating}
          onClick={() => run(path + '/refresh', { method: 'POST' }, 'Price check finished.')}
        >
          <RefreshCw size={16} className={busy ? 'spin' : ''} /> Check price
        </button>
        {removing ? (
          <div className="confirm-remove">
            <button className="text-button" onClick={() => setRemoving(false)}>
              Cancel
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => run(path, { method: 'DELETE' }, 'Listing removed.', close)}
            >
              Confirm removal
            </button>
          </div>
        ) : (
          <button className="text-button remove-button" disabled={busy} onClick={() => setRemoving(true)}>
            Remove listing
          </button>
        )}
      </div>
    </Modal>
  );
}

const applicationKey = (key) => {
  const value = key.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(value.padEnd(Math.ceil(value.length / 4) * 4, '=')), (char) => char.charCodeAt(0));
};

function SettingsView({ state, close, notify, signOut }) {
  const [subscription, setSubscription] = useState(null);
  const [registration, setRegistration] = useState(null);
  const [deviceError, setDeviceError] = useState('');
  const [busy, setBusy] = useState(false);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const appleMobile =
    /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const capability = 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  useEffect(() => {
    if (!capability || !state.pushEnabled || (appleMobile && !standalone)) return;
    let current = true;
    (async () => {
      await navigator.serviceWorker.register('/sw.js');
      const worker = await navigator.serviceWorker.ready;
      const existing = await worker.pushManager.getSubscription();
      if (current) {
        setRegistration(worker);
        setSubscription(existing);
      }
    })().catch(() => {
      if (current) setDeviceError('This device could not start the notification service.');
    });
    return () => {
      current = false;
    };
  }, [capability, state.pushEnabled, appleMobile, standalone]);

  async function notifications(action) {
    setBusy(true);
    setDeviceError('');
    try {
      if (action === 'enable') {
        if (Notification.permission === 'denied')
          throw new Error('Allow notifications in your device settings to enable reminders.');
        const value = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationKey(state.publicKey),
        });
        await api('/push/subscribe', { method: 'POST', body: value.toJSON() });
        setSubscription(value);
        notify('Price reminders are enabled on this device.');
      } else if (action === 'disable') {
        await api('/push/subscribe', { method: 'DELETE', body: { endpoint: subscription.endpoint } });
        await subscription.unsubscribe();
        setSubscription(null);
        notify('Price reminders are off on this device.');
      } else {
        await api('/push/test', { method: 'POST', body: { endpoint: subscription.endpoint } });
        notify('Test notification sent.');
      }
    } catch (err) {
      setDeviceError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Settings" close={close}>
      <section className="settings-section">
        <div className="panel-heading">
          <span className="panel-icon amber">
            <Bell size={19} />
          </span>
          <h3>Price reminders</h3>
        </div>
        {state.pushEnabled && (
          <p>
            On iPhone, open Pricewise in Safari, tap Share <Share size={14} />, then tap{' '}
            <strong>Add to Home Screen</strong>. Open Pricewise from its icon to enable notifications. Requires iOS 16.4
            or later.
          </p>
        )}
        {!state.pushEnabled && (
          <p>
            When a price reaches your target, the alert appears in Alerts. Push notifications are off for this site.
          </p>
        )}
        {state.pushEnabled && appleMobile && !standalone && (
          <p className="notice">Open the Home Screen app to enable push on this device.</p>
        )}
        {state.pushEnabled && (!appleMobile || standalone) && !capability && (
          <p className="notice">This browser does not support web push in the current context.</p>
        )}
        {state.pushEnabled && capability && (!appleMobile || standalone) && (
          <div className="detail-actions">
            <button
              className="button primary"
              disabled={busy || !registration}
              onClick={() => notifications(subscription ? 'disable' : 'enable')}
            >
              {subscription ? 'Disable on this device' : 'Enable notifications'}
            </button>
            {subscription && (
              <button className="button secondary" disabled={busy} onClick={() => notifications('test')}>
                Send test notification
              </button>
            )}
          </div>
        )}
        {deviceError && (
          <p className="error" role="alert">
            {deviceError}
          </p>
        )}
      </section>
      <section className="settings-section">
        <div className="panel-heading">
          <span className="panel-icon">
            <Globe2 size={19} />
          </span>
          <h3>Price data</h3>
        </div>
        <p>
          {state.demo
            ? 'Sample listings use simulated prices. Supported store links can track live prices in this preview.'
            : `Scheduled checks run every ${state.checkHours} hours. Prices and targets use each listing’s currency.`}
        </p>
        {[
          ['SerpApi', 'Amazon Japan and US price checks', 'google', 'serp'],
          ['OneBound', 'Taobao, JD.com, and Pinduoduo', 'onebound', 'onebound'],
        ]
          .filter(([, , key]) => key !== 'onebound' || state.providers.onebound || !googleSignIn)
          .map(([name, market, ready, usage]) => (
            <div className="provider-row" key={name}>
              <div>
                <strong>{name}</strong>
                <small>{market}</small>
              </div>
              <span className={state.providers[ready] && !state.demo ? 'status success' : 'status neutral'}>
                {state.demo ? 'Sample mode' : state.providers[ready] ? 'Configured' : 'Key required'}
              </span>
              {!state.demo && (
                <small className="budget">
                  {state.budgets[usage].used}/{state.budgets[usage].cap} this month
                </small>
              )}
            </div>
          ))}
      </section>
      {!state.demo && (
        <button className="button secondary" onClick={signOut}>
          <LockKeyhole size={16} /> Sign out
        </button>
      )}
    </Modal>
  );
}

function Login({ onLogin, signInError }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (googleSignIn) {
    return (
      <div className="login-wrap">
        <img className="login-photo" src="/images/still-life.webp" alt="" />
        <div className="login-panel">
          <Brand />
          <h1>Sign in to Pricewise</h1>
          <p>Follow price changes and see when your saved products reach your target.</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {!error && signInError && !busy && (
            <p className="error" role="alert">
              {signInError === 'denied'
                ? 'This Google account does not have access to your watchlist.'
                : 'Google sign-in did not finish. Try again.'}
            </p>
          )}
          <button
            className="button secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await startGoogleLogin();
              } catch {
                setError('Could not start Google sign-in. Try again.');
                setBusy(false);
              }
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.92 3.27-4.75 3.27-8.1z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.99.66-2.25 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23z"
              />
              <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.15a11 11 0 0 0 0 9.86z" />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.85 6.07l3.69 2.84C6.71 7.31 9.14 5.38 12 5.38z"
              />
            </svg>
            {busy ? 'Opening Google…' : 'Continue with Google'}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="login-wrap">
      <img className="login-photo" src="/images/still-life.webp" alt="" />
      <div className="login-panel">
        <Brand />
        <h1>Welcome back</h1>
        <p>Sign in to open your private watchlist.</p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError('');
            try {
              await api('/login', { method: 'POST', body: { passphrase } });
              await onLogin();
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            <span>Owner passphrase</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" disabled={busy}>
            <LockKeyhole size={16} /> Sign in
          </button>
        </form>
      </div>
    </div>
  );
}

function App() {
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState(['alerts', 'search'].includes(params.get('tab')) ? params.get('tab') : 'watchlist');
  const [watchId, setWatchId] = useState(params.get('watch'));
  const [market, setMarket] = useState('US');
  const [state, setState] = useState(null);
  const [locked, setLocked] = useState(false);
  const [watchKey, setWatchKey] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [updateProgress, setUpdateProgress] = useState(null);
  const [settings, setSettings] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const requestId = useRef(0);
  const tag = useRef(null);
  const checking = useRef(false);
  const positions = useRef({});
  const unread = state?.alerts.filter((alert) => !alert.read_at).length ?? 0;

  function lock() {
    requestId.current++;
    tag.current = null;
    setState(null);
    setLocked(true);
    setSettings(false);
    setWatchId(null);
    setToast('');
  }
  async function reload(background = false) {
    if (background && (document.hidden || checking.current)) return;
    const id = ++requestId.current;
    try {
      const result = await api('/state', {
        headers: background && tag.current ? { 'If-None-Match': tag.current } : {},
        signal: AbortSignal.timeout(18000),
      });
      if (id !== requestId.current) return;
      if (result) {
        if (!Array.isArray(result.watches) || !Array.isArray(result.alerts)) throw Error('Invalid watchlist.');
        tag.current = googleSignIn ? result.tag : null;
        setState(result);
      }
      setLoadError('');
      setLocked(false);
    } catch (err) {
      if (id !== requestId.current) return;
      if (err.status === 401) {
        lock();
        return;
      }
      throw err;
    }
  }

  function reconnect() {
    setLoadError('');
    reload().catch(() => setLoadError('Couldn’t sync prices. Check your connection and try again.'));
  }
  useEffect(() => {
    reconnect();
    const load = () => reload(true).catch(() => setLoadError('Couldn’t sync. Showing the last saved prices.'));
    const timer = setInterval(load, 60_000);
    document.addEventListener('visibilitychange', load);
    window.addEventListener('online', load);
    return () => {
      clearInterval(timer);
      clearTimeout(toastTimer.current);
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('online', load);
    };
  }, []);

  function onTab(next) {
    positions.current[tab] = window.scrollY;
    setTab(next);
    setWatchId(null);
    requestAnimationFrame(() => window.scrollTo(0, next === tab ? 0 : positions.current[next] || 0));
    history.replaceState(null, '', location.pathname + (next === 'watchlist' ? '' : '?tab=' + next));
  }
  function notify(message) {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  }
  function closeWatch() {
    setWatchId(null);
    if (params.has('watch'))
      history.replaceState(null, '', location.pathname + (tab === 'alerts' ? '?tab=alerts' : ''));
  }
  async function trackLink(url) {
    const result = await api('/watches/link', { method: 'POST', body: { url } });
    await reload();
    positions.current.watchlist = 0;
    setWatchKey((k) => k + 1);
    onTab('watchlist');
    setWatchId(result.watch.id);
    notify(result.created ? 'Listing added to your watchlist.' : 'You’re already tracking this listing.');
  }
  async function updateAllPrices() {
    if (checking.current) return;
    checking.current = true;
    requestId.current++;
    const ids = state.watches.map((watch) => watch.id);
    const total = ids.length;
    setUpdateProgress({ done: 0, total });
    try {
      const { updated, recent, unavailable } = await refreshQueue(
        ids,
        (id) =>
          api('/watches/' + encodeURIComponent(id) + '/refresh', {
            method: 'POST',
            signal: AbortSignal.timeout(45000),
          }),
        (done, item) => {
          setUpdateProgress({ done, total });
          if (!item?.history) return;
          setState(
            (prev) =>
              prev && {
                ...prev,
                watches: prev.watches.map((watch) =>
                  watch.id === item.id &&
                  watch.checkedAt <= item.checkedAt &&
                  (watch.linkRevision ?? 0) === (item.linkRevision ?? 0)
                    ? {
                        ...watch,
                        amount: item.amount,
                        status: item.status,
                        observedAt: item.observedAt,
                        checkedAt: item.checkedAt,
                        discount: item.discount,
                        history: item.history,
                      }
                    : watch,
                ),
              },
          );
        },
      );
      await reload();
      notify(
        [
          `Updated ${updated} of ${total} prices.`,
          recent ? `${recent} checked recently.` : null,
          unavailable ? `${unavailable} couldn’t be updated.` : null,
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (err) {
      if (err.status === 401) lock();
      else notify('Couldn’t sync all prices. Try again.');
    } finally {
      checking.current = false;
      setUpdateProgress(null);
    }
  }
  async function signOut() {
    try {
      await api('/logout', { method: 'POST' });
      lock();
    } catch (err) {
      notify(err.message);
    }
  }

  if (locked) return <Login onLogin={reload} signInError={params.get('sign-in')} />;
  if (!state)
    return (
      <div className="loading-wrap">
        <Brand />
        {loadError ? (
          <>
            <p className="error">{loadError}</p>
            <button className="button primary" onClick={reconnect}>
              Try again
            </button>
          </>
        ) : (
          <p role="status">Loading your watchlist…</p>
        )}
      </div>
    );
  const activeWatch = state.watches.find((watch) => watch.id === watchId);
  const navigation = { tab, onTab, unread };
  return (
    <>
      <header className="masthead">
        <div>
          <button className="home" onClick={() => onTab('watchlist')}>
            <Brand />
          </button>
          <Navigation {...navigation} />
          <div className="personal">
            {state.demo && <small>Demo</small>}
            <button className="icon-button" aria-label="Settings" onClick={() => setSettings(true)}>
              <Settings size={21} />
            </button>
          </div>
        </div>
      </header>
      <main>
        {loadError && (
          <div className="error" role="alert">
            {loadError}{' '}
            <button className="text-button" onClick={reconnect}>
              Retry
            </button>
          </div>
        )}
        <div hidden={tab !== 'watchlist'}>
          <Watchlist
            key={watchKey}
            state={state}
            onOpen={setWatchId}
            onSearch={() => onTab('search')}
            onUpdate={updateAllPrices}
            updateProgress={updateProgress}
          />
        </div>
        {tab === 'search' && (
          <SearchView
            state={state}
            market={market}
            setMarket={setMarket}
            reload={reload}
            notify={notify}
            onTrack={trackLink}
          />
        )}
        {tab === 'alerts' && (
          <AlertsView
            watches={state.watches}
            alerts={state.alerts}
            onOpen={setWatchId}
            onSettings={() => setSettings(true)}
            reload={reload}
            notify={notify}
          />
        )}
      </main>
      <Navigation {...navigation} mobile />
      {activeWatch && (
        <WatchDetail
          key={activeWatch.id}
          listing={activeWatch}
          rates={state.rates}
          close={closeWatch}
          reload={reload}
          notify={notify}
          updating={Boolean(updateProgress)}
          feedback={toast}
        />
      )}
      {settings && <SettingsView state={state} close={() => setSettings(false)} notify={notify} signOut={signOut} />}
      {toast && !activeWatch && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
