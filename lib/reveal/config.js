'use strict';
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const env = process.env;

const isProd = env.NODE_ENV === 'production';

const fs = require('fs');
const dataDir = env.REVEAL_DATA_DIR || path.join(ROOT, '.data');

// Without REVEAL_SECRET, generate one and keep it next to the database, so
// sessions and the encrypted PIN copies survive restarts. Losing it logs
// everyone out and makes stored PINs unreadable (they still work as hashes).
let secret = env.REVEAL_SECRET;
if (!secret) {
  const file = path.join(dataDir, 'secret.key');
  try {
    secret = fs.readFileSync(file, 'utf8').trim();
  } catch {
    secret = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, secret, { mode: 0o600, flag: 'wx' });
    } catch {
      try { secret = fs.readFileSync(file, 'utf8').trim(); } catch { /* keep in-memory secret */ }
    }
  }
  if (isProd) console.warn(`[reveal] REVEAL_SECRET is not set; using ${file}. Set REVEAL_SECRET in production.`);
}

module.exports = {
  ROOT,
  isProd,
  secret,
  // Where clients see REVEAL: valthr.com forwards PUBLIC_URL + base (e.g.
  // https://valthr.com/myndir/…) to this server. Links in emails and admin use it.
  publicUrl: (env.PUBLIC_URL || 'https://valthr.com').replace(/\/$/, ''),
  // This server's own address (myndir.valthr.com). Admin lives here, and large
  // ZIP downloads come straight from here: the valthr.com forwarder cuts off
  // requests after two minutes.
  originUrl: (env.REVEAL_ORIGIN_URL || env.PUBLIC_URL || 'https://valthr.com').replace(/\/$/, ''),
  // Path all client pages, API and static files live under.
  base: ('/' + String(env.REVEAL_BASE || 'myndir').replace(/^\/+|\/+$/g, '')),
  // Data dir lives in a dotfolder by default. express.static ignores dotfiles,
  // and in production it should be a mounted volume (e.g. /data on Railway).
  dataDir,
  admin: {
    user: env.ADMIN_USER,
    pass: env.ADMIN_PASS,
  },
  storage: {
    driver: env.REVEAL_STORAGE || (env.R2_BUCKET ? 'r2' : 'local'),
    r2: {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET,
      jurisdiction: (env.R2_JURISDICTION || 'eu').toLowerCase(), // 'eu' keeps photos in EU data centres; 'default' for a non-EU bucket
      endpoint: env.R2_ENDPOINT, // optional override for any S3-compatible store
    },
  },
  email: {
    resendKey: env.RESEND_API_KEY,
    from: env.REVEAL_EMAIL_FROM || 'VALTHR <hello@valthr.com>',
    replyTo: env.REVEAL_EMAIL_REPLY_TO || 'hello@valthr.com',
  },
  contact: {
    email: 'hello@valthr.com',
    phone: '823-7412',
    web: 'valthr.com',
  },
  // Derivative sizes (long edge, px). Originals are never modified.
  sizes: { thumb: 480, md: 1080, lg: 1800, xl: 2560 },
  webDownloadEdge: 2048,
  signedUrlTtl: 60 * 15, // seconds
  workerConcurrency: Number(env.REVEAL_WORKER_CONCURRENCY || 2),
  runWorkerInProcess: env.REVEAL_WORKER !== 'off',
};
