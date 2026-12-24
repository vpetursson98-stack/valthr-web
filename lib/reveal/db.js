'use strict';
// SQLite via Node's built-in node:sqlite. No native build step, one file on a
// mounted volume. Fits a single-photographer site; swap for Postgres if the
// site ever runs on more than one instance.
const fs = require('fs');
const path = require('path');
const config = require('./config');

// Silence the one-time experimental warning for node:sqlite only.
const origEmit = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  const msg = typeof w === 'string' ? w : w && w.message;
  if (msg && msg.includes('SQLite')) return;
  return origEmit.call(process, w, ...rest);
};
const { DatabaseSync } = require('node:sqlite');
process.emitWarning = origEmit;

fs.mkdirSync(config.dataDir, { recursive: true });

// One-time restore before the database opens: set REVEAL_RESTORE_FROM to a
// backup key (scripts/reveal-restore.js --list) and redeploy. A marker file
// stops it running again; remove the variable afterwards.
if (process.env.REVEAL_RESTORE_FROM) {
  const key = process.env.REVEAL_RESTORE_FROM.trim();
  const { markerFor, isBackupKey } = require('../../scripts/reveal-restore');
  if (!isBackupKey(key)) {
    console.error(`[reveal] REVEAL_RESTORE_FROM is not a backup key: ${key}. Not restoring.`);
  } else if (!fs.existsSync(markerFor(key))) {
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'reveal-restore.js'), '--apply', key], { stdio: 'inherit', env: process.env });
    if (r.status !== 0) throw new Error('Database restore failed; refusing to start on a half-restored database. Remove REVEAL_RESTORE_FROM to start with the current one.');
  }
}

const db = new DatabaseSync(path.join(config.dataDir, 'reveal.sqlite'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  access_token TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',          -- draft | published | archived
  template TEXT NOT NULL DEFAULT 'event',        -- sport | family | portrait | event | love | business
  title TEXT NOT NULL,
  subtitle TEXT,
  client_name TEXT,
  client_email TEXT,
  client_phone TEXT,
  event_name TEXT,
  location TEXT,
  event_date TEXT,
  message TEXT,
  settings TEXT NOT NULL DEFAULT '{}',           -- JSON: theme, gameday, permissions, privacy
  design TEXT NOT NULL DEFAULT '{}',             -- JSON: cover, reveal frames, story layout, manual flags
  pin_hash TEXT,
  expires_at INTEGER,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  mime TEXT,
  width INTEGER, height INTEGER,
  orientation TEXT,                               -- landscape | portrait | square
  color TEXT,
  taken_at INTEGER,
  exif TEXT,                                      -- JSON
  category TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading',      -- uploading | queued | processing | ready | failed
  error TEXT,
  derivatives TEXT,                               -- JSON { thumb: key, md: key, ... , wm: {...} }
  derivative_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_collection ON photos(collection_id, position);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | running | done | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_pending ON jobs(status, run_after);
CREATE TABLE IF NOT EXISTS favourites (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (collection_id, visitor, photo_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                             -- visit | download | zip | share | social
  photo_id TEXT,
  visitor TEXT,                                   -- unused, always NULL (statistics are anonymous)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_collection ON events(collection_id, type);
CREATE TABLE IF NOT EXISTS email_codes (
  email TEXT NOT NULL,
  scope TEXT NOT NULL,                            -- collection id or 'portal'
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, scope)
);
`);

// Additive migrations for databases created by earlier versions.
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('collections', 'guest_token', 'TEXT');
addColumn('collections', 'guest_version', 'INTEGER NOT NULL DEFAULT 1');
addColumn('photos', 'hidden', 'INTEGER NOT NULL DEFAULT 0');  // hidden from guests
addColumn('events', 'role', 'TEXT');
addColumn('photos', 'gps_checked', 'INTEGER NOT NULL DEFAULT 0');
addColumn('photos', 'category_source', 'TEXT');  // 'ai' for an AI suggestion, 'manual' when set by hand
// Statistics are anonymous: clear browser ids stored with events by earlier versions.
db.exec('UPDATE events SET visitor = NULL WHERE visitor IS NOT NULL');

// Purchase requests for collections that are for sale. Paid orders open a
// private page (/reveal/order/<token>) with the clean files.
db.exec(`
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,                     -- short payment reference, e.g. V-4821
  token TEXT NOT NULL UNIQUE,                    -- secret for the buyer's page
  visitor TEXT,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  note TEXT,
  photo_ids TEXT NOT NULL DEFAULT '[]',
  price_each INTEGER,
  total INTEGER,
  status TEXT NOT NULL DEFAULT 'requested',      -- requested | paid | cancelled
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS orders_collection ON orders(collection_id, created_at);
`);

// Small key/value store for server state (e.g. the last backup).
db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');

// Proofing: one selection per browser per collection, resubmittable until locked.
db.exec(`
CREATE TABLE IF NOT EXISTS selections (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  note TEXT,
  photo_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'submitted',      -- submitted | locked
  versions INTEGER NOT NULL DEFAULT 1,
  submitted_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (collection_id, visitor)
);
`);

const now = () => Date.now();

function parseJSON(s, fallback) {
  if (!s) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}

function hydrateCollection(row) {
  if (!row) return null;
  return { ...row, settings: parseJSON(row.settings, {}), design: parseJSON(row.design, {}) };
}
function hydratePhoto(row) {
  if (!row) return null;
  return { ...row, exif: parseJSON(row.exif, null), derivatives: parseJSON(row.derivatives, {}) };
}

module.exports = { db, now, parseJSON, hydrateCollection, hydratePhoto };
