import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { ProviderError } from './providers.js';

export function createStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS watches (
      id TEXT PRIMARY KEY, group_name TEXT NOT NULL, identity TEXT NOT NULL,
      provider TEXT NOT NULL, market TEXT NOT NULL, listing TEXT NOT NULL,
      amount INTEGER NOT NULL, target INTEGER, armed INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL, checked_at INTEGER NOT NULL, observed_at INTEGER NOT NULL,
      next_check INTEGER NOT NULL, check_count INTEGER NOT NULL DEFAULT 0,
      UNIQUE(provider, market, identity)
    );
    CREATE TABLE IF NOT EXISTS observations (
      watch_id TEXT REFERENCES watches(id) ON DELETE CASCADE, at INTEGER, amount INTEGER NOT NULL, discount TEXT,
      PRIMARY KEY (watch_id, at)
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY, watch_id TEXT REFERENCES watches(id) ON DELETE SET NULL,
      title TEXT NOT NULL, store TEXT NOT NULL, market TEXT NOT NULL, currency TEXT NOT NULL,
      amount INTEGER NOT NULL, target INTEGER NOT NULL, at INTEGER NOT NULL,
      read_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS subscriptions (endpoint TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (
      alert_id TEXT REFERENCES alerts(id) ON DELETE CASCADE,
      endpoint TEXT REFERENCES subscriptions(endpoint) ON DELETE CASCADE,
      due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER,
      PRIMARY KEY(alert_id, endpoint)
    );
    CREATE TABLE IF NOT EXISTS usage (provider TEXT, month TEXT, calls INTEGER, PRIMARY KEY(provider, month));
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    if (!db.prepare('PRAGMA table_info(observations)').all().some(column => column.name === 'discount')) {
      db.exec('ALTER TABLE observations ADD COLUMN discount TEXT');
    }
  });

  const watchSelect = `SELECT w.*, o.discount FROM watches w
    LEFT JOIN observations o ON o.watch_id = w.id AND o.at = w.observed_at`;
  const writeObservation = db.prepare('INSERT OR REPLACE INTO observations (watch_id, at, amount, discount) VALUES (?, ?, ?, ?)');
  const rowToWatch = row => row && ({
    ...JSON.parse(row.listing), id: row.id, group: row.group_name, amount: row.amount, target: row.target,
    status: row.status, checkedAt: row.checked_at, observedAt: row.observed_at, checkCount: row.check_count,
    discount: JSON.parse(row.discount),
  });

  function get(id) {
    return rowToWatch(db.prepare(watchSelect + ' WHERE w.id = ?').get(id));
  }

  function evaluate(id, now) {
    const row = db.prepare('SELECT * FROM watches WHERE id = ?').get(id);
    if (row.target == null || row.status !== 'current') return;
    if (row.amount > row.target) {
      db.prepare('UPDATE watches SET armed = 1 WHERE id = ?').run(id);
      return;
    }
    if (!row.armed) return;
    const alertId = randomUUID();
    const listing = JSON.parse(row.listing);
    db.prepare('UPDATE watches SET armed = 0 WHERE id = ?').run(id);
    db.prepare('INSERT INTO alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(alertId, id, listing.title, listing.store, row.market, listing.currency, row.amount, row.target, now);
    db.prepare('INSERT INTO deliveries (alert_id, endpoint, due_at) SELECT ?, endpoint, ? FROM subscriptions')
      .run(alertId, now);
  }

  function add(listing, group, target, now, period) {
    return transaction(() => {
      const existing = db.prepare('SELECT id FROM watches WHERE provider = ? AND market = ? AND identity = ?')
        .get(listing.provider, listing.market, listing.identity);
      if (existing) throw new ProviderError('This listing is already on your watchlist.', 409);
      const id = randomUUID();
      db.prepare(`INSERT INTO watches
        (id, group_name, identity, provider, market, listing, amount, target, status, checked_at, observed_at, next_check)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'current', ?, ?, ?)`)
        .run(id, group, listing.identity, listing.provider, listing.market, JSON.stringify(listing),
          listing.amount, target, now, now, now + period);
      writeObservation.run(id, now, listing.amount, listing.discount ? JSON.stringify(listing.discount) : null);
      evaluate(id, now);
      return get(id);
    });
  }

  function update(id, changes, now) {
    return transaction(() => {
      const current = get(id);
      if (!current) return null;
      if (changes.group !== undefined) {
        db.prepare('UPDATE watches SET group_name = ? WHERE id = ?').run(changes.group, id);
      }
      if (changes.target !== undefined && changes.target !== current.target) {
        db.prepare('UPDATE watches SET target = ?, armed = 1 WHERE id = ?').run(changes.target, id);
        evaluate(id, now);
      }
      return get(id);
    });
  }

  function observed(id, amount, now, period, discount = null) {
    return transaction(() => {
      if (!get(id)) return null;
      db.prepare(`UPDATE watches SET amount = ?, checked_at = ?, observed_at = ?, next_check = ?,
        status = 'current', check_count = check_count + 1 WHERE id = ?`).run(amount, now, now, now + period, id);
      writeObservation.run(id, now, amount, discount ? JSON.stringify(discount) : null);
      evaluate(id, now);
      return get(id);
    });
  }

  function failed(id, status, now, delay) {
    db.prepare('UPDATE watches SET status = ?, checked_at = ?, next_check = ? WHERE id = ?').run(status, now, now + delay, id);
    return get(id);
  }

  function history(id, since) {
    return db.prepare('SELECT at, amount, discount FROM observations WHERE watch_id = ? AND at >= ? ORDER BY at')
      .all(id, since).map(point => ({ ...point, discount: JSON.parse(point.discount) }));
  }

  function list(since) {
    return db.prepare(watchSelect + ' ORDER BY w.rowid').all().map(row => ({
      ...rowToWatch(row), history: history(row.id, since),
    }));
  }

  function reserve(provider, cap, moment = new Date()) {
    const month = moment.toISOString().slice(0, 7);
    const result = db.prepare(`INSERT INTO usage VALUES (?, ?, 1)
      ON CONFLICT(provider, month) DO UPDATE SET calls = calls + 1 WHERE calls < ?`).run(provider, month, cap);
    if (!result.changes) throw new ProviderError('This provider’s monthly request budget has been reached.', 429);
  }

  return {
    db, get, add, update, observed, failed, history, list, reserve,
    getByIdentity(listing) {
      return rowToWatch(db.prepare(watchSelect + ' WHERE w.provider = ? AND w.market = ? AND w.identity = ?')
        .get(listing.provider, listing.market, listing.identity));
    },
    setting(key) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      return row && JSON.parse(row.value);
    },
    set(key, value) {
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(key, JSON.stringify(value));
    },
  };
}
