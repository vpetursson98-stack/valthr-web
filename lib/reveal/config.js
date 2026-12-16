'use strict';
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const env = process.env;

const isProd = env.NODE_ENV === 'production';

let secret = env.REVEAL_SECRET;
if (!secret) {
  if (isProd) {
    console.warn('[reveal] REVEAL_SECRET is not set. Sessions will reset on every restart. Set it in production.');
  }
  secret = crypto.randomBytes(32).toString('hex');
}

module.exports = {
  ROOT,
  isProd,
  secret,
  publicUrl: (env.PUBLIC_URL || 'https://valthr.com').replace(/\/$/, ''),
  // Data dir lives in a dotfolder by default. express.static ignores dotfiles,
  // and in production it should be a mounted volume (e.g. /data on Railway).
  dataDir: env.REVEAL_DATA_DIR || path.join(ROOT, '.data'),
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
