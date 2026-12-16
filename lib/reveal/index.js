'use strict';
// VALTHR REVEAL — mounts onto the existing Express app. The public website is
// untouched: REVEAL only claims /reveal, /reveal-static, /reveal-storage and
// /admin/reveal.
const path = require('path');
const express = require('express');
const config = require('./config');
const storage = require('./storage');
const jobs = require('./jobs');
const client = require('./routes/client');
const admin = require('./routes/admin');

function mount(app) {
  app.set('trust proxy', 1); // Railway terminates TLS in front of us; needed for req.ip in rate limits.

  app.use('/reveal-static', express.static(path.join(config.ROOT, 'public', 'reveal'), {
    maxAge: config.isProd ? '7d' : 0,
    setHeaders: (res) => res.setHeader('X-Robots-Tag', 'noindex'),
  }));
  storage.mount(app);
  app.use('/admin/reveal', admin.router);
  app.use('/reveal', client.router);

  if (config.runWorkerInProcess) jobs.start();
  console.log(`[reveal] mounted · storage=${storage.name} · worker=${config.runWorkerInProcess ? 'in-process' : 'external'}`);
}

module.exports = { mount };
