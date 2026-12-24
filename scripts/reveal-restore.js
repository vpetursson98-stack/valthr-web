#!/usr/bin/env node
'use strict';
// Restore the REVEAL database from a backup in storage (see lib/reveal/backup.js).
//
//   node scripts/reveal-restore.js --list
//   node scripts/reveal-restore.js --download <key|latest> [--out file.sqlite]
//   node scripts/reveal-restore.js --apply <key>      (server must be stopped)
//
// --apply keeps the current database as reveal.sqlite.pre-restore-<time>.
// On Railway, set REVEAL_RESTORE_FROM=<key> and redeploy: lib/reveal/db.js runs
// --apply once before the database opens, then remembers it was done.
// Run with the same R2_* environment variables as the server (e.g. `railway run`).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');
const config = require('../lib/reveal/config');
const storage = require('../lib/reveal/storage');

const PREFIX = 'backups/db/';
const isBackupKey = (k) => /^backups\/db\/reveal-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\.sqlite\.gz$/.test(k);
const dbFile = path.join(config.dataDir, 'reveal.sqlite');
const markerFor = (key) => path.join(config.dataDir, `restored-${path.basename(key, '.sqlite.gz')}`);

async function list() {
  const all = (await storage.list(PREFIX)).filter((o) => isBackupKey(o.key));
  return all.sort((a, b) => (a.key < b.key ? 1 : -1));
}

async function resolve(key) {
  if (key === 'latest') {
    const [newest] = await list();
    if (!newest) throw new Error('No backups found');
    return newest.key;
  }
  if (!isBackupKey(key)) throw new Error(`Not a backup key: ${key}`);
  return key;
}

function check(file) {
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    const r = d.prepare('PRAGMA integrity_check').get();
    if (Object.values(r)[0] !== 'ok') throw new Error('Backup failed the integrity check');
    return {
      collections: d.prepare('SELECT COUNT(*) n FROM collections').get().n,
      photos: d.prepare('SELECT COUNT(*) n FROM photos').get().n,
    };
  } finally { d.close(); }
}

async function download(key, out) {
  const gz = await storage.get(key);
  fs.writeFileSync(out, zlib.gunzipSync(gz));
  return check(out);
}

async function apply(key) {
  if (key === 'latest') throw new Error('--apply needs an exact key (see --list), not "latest"');
  key = await resolve(key);
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = `${dbFile}.restore-tmp`;
  const counts = await download(key, tmp);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const suffix of ['', '-wal', '-shm']) {
    const f = dbFile + suffix;
    // The old WAL must not be replayed onto the restored file.
    if (fs.existsSync(f)) fs.renameSync(f, `${dbFile}.pre-restore-${stamp}${suffix}`);
  }
  fs.renameSync(tmp, dbFile);
  fs.writeFileSync(markerFor(key), new Date().toISOString());
  return counts;
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const outIdx = process.argv.indexOf('--out');
  if (cmd === '--list') {
    const all = await list();
    if (!all.length) return console.log('No backups found.');
    for (const o of all) console.log(`${o.key}  ${Math.round(o.bytes / 1024)} KB`);
  } else if (cmd === '--download' && arg) {
    const key = await resolve(arg);
    const out = outIdx > 0 ? process.argv[outIdx + 1] : path.basename(key, '.gz');
    const c = await download(key, out);
    console.log(`Downloaded ${key} -> ${out} (${c.collections} collections, ${c.photos} photos, integrity ok)`);
  } else if (cmd === '--apply' && arg) {
    const c = await apply(arg);
    console.log(`[reveal] restored ${arg} (${c.collections} collections, ${c.photos} photos). Previous database kept as reveal.sqlite.pre-restore-*`);
  } else {
    console.log('Usage: reveal-restore.js --list | --download <key|latest> [--out file] | --apply <key>');
    process.exitCode = 2;
  }
}

if (require.main === module) main().catch((e) => { console.error(`[reveal] restore failed: ${e.message}`); process.exit(1); });
module.exports = { markerFor, isBackupKey };
