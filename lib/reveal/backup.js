'use strict';
// Database backups. The SQLite file is the only copy of collections, links,
// PIN hashes and client selections, so once a day a consistent snapshot
// (VACUUM INTO) is checked, gzipped and stored next to the photos:
//   backups/db/reveal-2026-12-24T03-00-00Z.sqlite.gz
// Photos themselves already live in storage; this covers what is on the disk.
// Restore: scripts/reveal-restore.js (see docs/REVEAL.md).
//
// Settings: REVEAL_BACKUP=off, REVEAL_BACKUP_KEEP (default 30 snapshots),
// REVEAL_BACKUP_HOURS (default 24).
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const storage = require('./storage');
const { db } = require('./db');

const PREFIX = 'backups/db/';
const env = process.env;
const cfg = {
  enabled: env.REVEAL_BACKUP !== 'off',
  keep: Math.max(3, Number(env.REVEAL_BACKUP_KEEP) || 30),
  everyHours: Math.max(1, Number(env.REVEAL_BACKUP_HOURS) || 24),
};
const gzip = promisify(zlib.gzip);

const keyFor = (d) => `${PREFIX}reveal-${d.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-')}.sqlite.gz`;
const isBackupKey = (k) => /^backups\/db\/reveal-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\.sqlite\.gz$/.test(k);

function integrity(file) {
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    const r = copy.prepare('PRAGMA integrity_check').get();
    const ok = r && Object.values(r)[0] === 'ok';
    const n = copy.prepare('SELECT COUNT(*) n FROM collections').get().n;
    return { ok, collections: n };
  } finally { copy.close(); }
}

// Takes a snapshot and uploads it. Returns { key, bytes, collections }.
async function run() {
  const dir = path.join(config.dataDir, 'backup-tmp');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `snap-${process.pid}-${Date.now()}.sqlite`);
  try {
    // VACUUM INTO writes a consistent, compact copy while the app keeps running.
    db.prepare('VACUUM INTO ?').run(file);
    const check = integrity(file);
    if (!check.ok) throw new Error('Backup snapshot failed the integrity check');
    const gz = await gzip(await fsp.readFile(file), { level: 9 });
    const key = keyFor(new Date());
    await storage.put(key, gz, 'application/gzip');
    const head = await storage.head(key);
    if (!head || head.bytes !== gz.length) throw new Error('Backup upload could not be verified');
    db.prepare("INSERT INTO meta (k, v) VALUES ('last_backup', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
      .run(JSON.stringify({ at: Date.now(), key, bytes: gz.length, collections: check.collections }));
    await prune();
    console.log(`[reveal] backup ok · ${key} · ${Math.round(gz.length / 1024)} KB · ${check.collections} collections`);
    return { key, bytes: gz.length, collections: check.collections };
  } finally {
    await fsp.rm(file, { force: true });
  }
}

async function list() {
  const keys = (await storage.list(PREFIX)).filter((o) => isBackupKey(o.key));
  return keys.sort((a, b) => (a.key < b.key ? 1 : -1)); // newest first
}

// Keeps the newest `keep` snapshots and never deletes the newest one.
async function prune() {
  const all = await list();
  for (const o of all.slice(cfg.keep)) await storage.remove(o.key);
}

function last() {
  const r = db.prepare("SELECT v FROM meta WHERE k = 'last_backup'").get();
  try { return r ? JSON.parse(r.v) : null; } catch { return null; }
}

function due() {
  if (!cfg.enabled) return false;
  const l = last();
  return !l || Date.now() - l.at > cfg.everyHours * 3600 * 1000;
}

module.exports = { run, list, prune, last, due, cfg, keyFor, isBackupKey, PREFIX };
