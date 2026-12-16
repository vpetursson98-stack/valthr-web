'use strict';
// Standalone image-processing worker. Run as a second Railway service sharing
// the same volume (REVEAL_DATA_DIR) and storage credentials, with
// REVEAL_WORKER=off on the web service.
const jobs = require('../lib/reveal/jobs');
jobs.start();
console.log('[reveal] worker started');
