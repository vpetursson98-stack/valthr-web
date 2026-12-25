'use strict';
// VALTHR REVEAL — mounts onto the existing Express app. Clients reach it at
// valthr.com/myndir (config.base), which valthr.com forwards to this server.
// REVEAL claims config.base (pages, API, and static files under base/static),
// base/store (local development storage) and /admin/reveal. Old /reveal
// links redirect to the new address.
const path = require('path');
const express = require('express');
const config = require('./config');
const storage = require('./storage');
const jobs = require('./jobs');
const client = require('./routes/client');
const admin = require('./routes/admin');
const safety = require('./safety');

function mount(app) {
  // Visitors come through valthr.com (Vercel) and Railway's proxy: two hops.
  // Direct requests have one hop, so a spoofed X-Forwarded-For could pick an
  // IP. Only per-IP rate limits depend on it; PIN attempts are also capped per
  // collection (security.tooManyFailures).
  app.set('trust proxy', 2);

  const B = config.base;
  const staticFiles = express.static(path.join(config.ROOT, 'public', 'reveal'), {
    maxAge: config.isProd ? '7d' : 0,
    setHeaders: (res) => res.setHeader('X-Robots-Tag', 'noindex'),
  });
  app.use(`${B}/static`, staticFiles);
  app.use('/reveal-static', staticFiles); // pages still open in a browser from before the move
  // Everything else under base, and admin, is private and changes per visitor:
  // never let valthr.com's CDN (or any shared cache) keep a copy.
  // valthr.com skips its own security headers on /myndir, so set them here.
  const noStore = (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  };
  app.use(B, noStore);
  app.use('/admin/reveal', noStore);
  if (B !== '/reveal') {
    // Links sent before the move: myndir.valthr.com/reveal/... → valthr.com/myndir/...
    app.use('/reveal', (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(410).json({ error: 'moved' });
      res.redirect(301, `${config.publicUrl}${B}${req.url === '/' ? '' : req.url}`);
    });
  }
  safety.installProcessGuards();
  // Storage routes go on their own router so they get the same protection.
  const storageRouter = express.Router();
  storage.mount(storageRouter);
  app.use(safety.protect(storageRouter));
  app.use('/admin/reveal', safety.protect(admin.router));
  app.use(B, safety.protect(client.router));

  if (config.runWorkerInProcess) jobs.start();
  console.log(`[reveal] mounted · storage=${storage.name} · worker=${config.runWorkerInProcess ? 'in-process' : 'external'}`);
}

module.exports = { mount };
