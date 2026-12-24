'use strict';
// Express 4 does not catch errors thrown inside async route handlers: the
// rejected promise goes unhandled and Node stops the whole process, taking
// the website down with it. protect() wraps every handler on a router so a
// rejection is passed to next(err), and errorHandler() answers it.

function wrap(fn) {
  if (typeof fn !== 'function' || fn.length === 4) return fn; // leave error handlers alone
  return function wrapped(req, res, next) {
    try {
      const r = fn(req, res, next);
      if (r && typeof r.catch === 'function') r.catch(next);
    } catch (e) { next(e); }
  };
}

function protect(router) {
  for (const layer of router.stack) {
    if (layer.route) for (const l of layer.route.stack) l.handle = wrap(l.handle);
    else layer.handle = wrap(layer.handle);
  }
  router.use(errorHandler);
  return router;
}

function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err && (err.type === 'entity.too.large' || err.status === 413)) return res.status(413).json({ error: 'Too large' });
  if (err && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Bad request' });
  console.error(`[reveal] ${req.method} ${req.originalUrl.split('?')[0]} failed:`, err && err.stack || err);
  if (res.headersSent) return res.destroy();
  res.status(500);
  if (req.originalUrl.includes('/api/') || req.method !== 'GET') return res.json({ error: 'Something went wrong' });
  res.type('text').send('Something went wrong. Please try again.');
}

// Last line of defence for background work (jobs, streams): log, don't exit.
let installed = false;
function installProcessGuards() {
  if (installed) return;
  installed = true;
  process.on('unhandledRejection', (e) => console.error('[reveal] unhandled rejection:', e && e.stack || e));
}

module.exports = { protect, errorHandler, installProcessGuards, wrap };
