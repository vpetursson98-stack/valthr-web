'use strict';
// Persistent job queue in SQLite with an in-process worker. Image work runs on
// libuv's thread pool through sharp, so it never blocks request handling. To
// move processing off the web process entirely, set REVEAL_WORKER=off on the
// web service and run `node scripts/reveal-worker.js` as a second service on
// the same volume.
const sharp = require('sharp');
const exifReader = require('exif-reader');
const { db, now } = require('./db');
const config = require('./config');
const storage = require('./storage');
const collections = require('./collections');
const gps = require('./gps');
const retention = require('./retention');
const ai = require('./ai');
const backup = require('./backup');

sharp.concurrency(Math.max(1, Math.min(4, require('os').cpus().length)));
sharp.cache({ memory: 256 });

function enqueue(type, payload, { delayMs = 0 } = {}) {
  db.prepare('INSERT INTO jobs (type, payload, run_after, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(type, JSON.stringify(payload), now() + delayMs, now(), now());
  kick();
}

// Debounced "redesign" so a batch upload of 400 photos triggers one layout
// pass at the end instead of 400.
const designTimers = new Map();
function scheduleAutoDesign(collectionId) {
  clearTimeout(designTimers.get(collectionId));
  designTimers.set(collectionId, setTimeout(() => {
    designTimers.delete(collectionId);
    const pending = db.prepare("SELECT COUNT(*) n FROM photos WHERE collection_id = ? AND status IN ('queued','processing')").get(collectionId).n;
    if (pending) return scheduleAutoDesign(collectionId);
    try { collections.autoDesign(collectionId); } catch (e) { console.error('[reveal] autodesign', e); }
  }, 2500));
}

function parseExif(buf) {
  if (!buf) return null;
  try {
    const e = exifReader(buf);
    const P = e.Photo || {};
    const I = e.Image || {};
    const shutter = P.ExposureTime ? (P.ExposureTime >= 1 ? `${P.ExposureTime}s` : `1/${Math.round(1 / P.ExposureTime)}s`) : null;
    return {
      camera: [I.Make, I.Model].filter(Boolean).join(' ').replace(/^(\w+) \1 /, '$1 ') || null,
      lens: P.LensModel || null,
      focal: P.FocalLength ? `${Math.round(P.FocalLength)}mm` : null,
      aperture: P.FNumber ? `f/${P.FNumber}` : null,
      shutter,
      iso: P.ISOSpeedRatings || P.PhotographicSensitivity || null,
      taken: P.DateTimeOriginal ? new Date(P.DateTimeOriginal).getTime() : (I.DateTime ? new Date(I.DateTime).getTime() : null),
      // GPS is intentionally not stored and is stripped from every derivative.
    };
  } catch {
    return null;
  }
}

function watermarkSvg(w, h) {
  const size = Math.round(Math.max(w, h) * 0.035);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <style>text{font-family:Helvetica,Arial,sans-serif;font-weight:700;letter-spacing:${size * 0.35}px;fill:rgba(255,255,255,.55)}</style>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-size="${size * 1.6}">VALTHR</text>
    <text x="${w - size}" y="${h - size}" text-anchor="end" font-size="${size * 0.6}">PREVIEW — VALTHR.COM</text>
  </svg>`);
}

async function processPhoto({ photoId }) {
  const p = collections.photo(photoId);
  if (!p) return;
  const c = collections.get(p.collection_id);
  collections.updatePhoto(photoId, { status: 'processing', error: null });

  let original = await storage.get(p.storage_key);
  original = await removeGps(p, original);
  const meta = await sharp(original).metadata();
  const exif = parseExif(meta.exif);
  const base = sharp(original, { failOn: 'none' }).rotate(); // honour EXIF orientation, original untouched
  const { width, height } = await base.clone().toBuffer({ resolveWithObject: true }).then((r) => r.info);
  const orientation = Math.abs(width - height) / Math.max(width, height) < 0.04 ? 'square' : width > height ? 'landscape' : 'portrait';
  const { dominant } = await sharp(original).resize(64, 64, { fit: 'inside' }).stats();
  const color = `#${[dominant.r, dominant.g, dominant.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

  const derivatives = {};
  let derivativeBytes = 0;
  const prefix = `c/${p.collection_id}/d/${p.id}`;
  const wm = !!(c && c.settings.privacy && c.settings.privacy.watermark);

  for (const [name, edge] of Object.entries(config.sizes)) {
    const pipeline = base.clone()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb');
    const buf = await pipeline.clone().webp({ quality: name === 'thumb' ? 72 : 82, effort: 4 }).toBuffer();
    const key = `${prefix}/${name}.webp`;
    await storage.put(key, buf, 'image/webp');
    derivatives[name] = key;
    derivativeBytes += buf.length;

    if (wm && name !== 'thumb') {
      const info = await pipeline.clone().toBuffer({ resolveWithObject: true }).then((r) => r.info);
      const wbuf = await pipeline.clone()
        .composite([{ input: watermarkSvg(info.width, info.height) }])
        .webp({ quality: 80 }).toBuffer();
      const wkey = `${prefix}/${name}.wm.webp`;
      await storage.put(wkey, wbuf, 'image/webp');
      derivatives[`${name}_wm`] = wkey;
      derivativeBytes += wbuf.length;
    }
  }

  // Web-resolution download: sRGB JPEG, metadata stripped (no GPS).
  const web = await base.clone()
    .resize({ width: config.webDownloadEdge, height: config.webDownloadEdge, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  derivatives.web = `${prefix}/web.jpg`;
  await storage.put(derivatives.web, web, 'image/jpeg');
  derivativeBytes += web.length;

  collections.updatePhoto(photoId, {
    status: 'ready', width, height, orientation, color,
    exif, taken_at: exif && exif.taken ? exif.taken : null,
    derivatives, derivative_bytes: derivativeBytes,
  });
  if (!p.category && ai.eligible(c)) enqueue('aicategory', { photoId });
  scheduleAutoDesign(p.collection_id);
}

// AI category suggestion for one photo. Runs as its own job so a failure never
// affects the photo itself. A category set by hand in the meantime wins.
async function aiCategoryJob({ photoId }) {
  const p = collections.photo(photoId);
  if (!p || p.status !== 'ready' || p.category) return;
  const c = collections.get(p.collection_id);
  if (!ai.eligible(c) || !p.derivatives.md) return;
  const buf = await storage.get(p.derivatives.md);
  let category;
  try {
    category = await ai.suggestCategory(buf, c.settings.categories, { template: c.template });
  } catch (e) {
    // Bad key, no credit, bad request: retrying will not help, so record and stop.
    const status = e && e.status;
    if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
      console.error(`[reveal] AI category skipped for ${photoId}: ${status} ${e.message}`);
      return;
    }
    throw e;
  }
  if (!category) return;
  db.prepare("UPDATE photos SET category = ?, category_source = 'ai' WHERE id = ? AND (category IS NULL OR category = '')").run(category, photoId);
  scheduleAutoDesign(p.collection_id);
}

// Strip GPS from the stored original before anything else reads it. The
// original is replaced in storage; pixels are untouched (see gps.js). If a
// position is still readable afterwards the job fails and the photo is
// marked failed, so a located file is never delivered silently.
async function removeGps(p, buf) {
  const { buffer, changed } = await gps.strip(buf);
  if (await gps.readGps(buffer)) throw new Error('GPS location could not be removed from this file');
  if (changed) {
    await storage.put(p.storage_key, buffer, p.mime || 'application/octet-stream');
    collections.updatePhoto(p.id, { bytes: buffer.length });
  }
  db.prepare('UPDATE photos SET gps_checked = 1 WHERE id = ?').run(p.id);
  return buffer;
}

// Originals uploaded before GPS stripping existed.
async function stripGpsJob({ photoId }) {
  const p = collections.photo(photoId);
  if (!p || p.gps_checked) return;
  await removeGps(p, await storage.get(p.storage_key));
}

async function watermarkCollection({ collectionId }) {
  for (const p of collections.photos(collectionId)) {
    if (p.status === 'ready' && !p.derivatives.lg_wm) enqueue('process', { photoId: p.id });
  }
}

async function deleteObjects({ keys = [], prefix }) {
  if (prefix) await storage.removePrefix(prefix);
  for (const k of keys) await storage.remove(k).catch(() => {});
}

const HANDLERS = { process: processPhoto, watermark: watermarkCollection, delete: deleteObjects, stripgps: stripGpsJob, aicategory: aiCategoryJob, backup: () => backup.run(), retention: () => retention.sweep(enqueue) };

let running = 0;
let started = false;
let timer = null;

function claim() {
  const t = now();
  const job = db.prepare("SELECT * FROM jobs WHERE status = 'pending' AND run_after <= ? ORDER BY id LIMIT 1").get(t);
  if (!job) return null;
  const r = db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'").run(t, job.id);
  return r.changes ? job : null;
}

async function runOne(job) {
  const payload = JSON.parse(job.payload);
  try {
    await HANDLERS[job.type](payload);
    db.prepare("UPDATE jobs SET status = 'done', updated_at = ? WHERE id = ?").run(now(), job.id);
  } catch (e) {
    console.error(`[reveal] job ${job.type}#${job.id} failed:`, e.message);
    const attempts = job.attempts + 1;
    if (attempts < 3) {
      db.prepare("UPDATE jobs SET status = 'pending', run_after = ?, error = ?, updated_at = ? WHERE id = ?")
        .run(now() + attempts * 5000, String(e.message).slice(0, 500), now(), job.id);
    } else {
      db.prepare("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(String(e.message).slice(0, 500), now(), job.id);
      if (job.type === 'process') collections.updatePhoto(payload.photoId, { status: 'failed', error: String(e.message).slice(0, 300) });
    }
  }
}

function kick() {
  if (!started) return;
  while (running < config.workerConcurrency) {
    const job = claim();
    if (!job) break;
    running++;
    runOne(job).finally(() => { running--; setImmediate(kick); });
  }
}

function start() {
  if (started) return;
  started = true;
  // Jobs left 'running' by a crash or deploy go back in the queue.
  db.prepare("UPDATE jobs SET status = 'pending' WHERE status = 'running'").run();
  db.prepare("UPDATE photos SET status = 'queued' WHERE status = 'processing'").run();
  timer = setInterval(kick, 2000);
  timer.unref();
  // Backfill: originals stored before GPS stripping.
  for (const r of db.prepare("SELECT id FROM photos WHERE gps_checked = 0 AND status = 'ready'").all()) enqueue('stripgps', { photoId: r.id });
  // Retention sweep now and every 6 hours.
  const sweep = () => { if (!db.prepare("SELECT 1 FROM jobs WHERE type = 'retention' AND status IN ('pending','running')").get()) enqueue('retention', {}); };
  sweep();
  setInterval(sweep, 6 * 3600 * 1000).unref();
  // Database backup when the last one is older than REVEAL_BACKUP_HOURS; checked hourly.
  const backupCheck = () => {
    if (backup.due() && !db.prepare("SELECT 1 FROM jobs WHERE type = 'backup' AND status IN ('pending','running')").get()) enqueue('backup', {}, { delayMs: 60 * 1000 });
  };
  backupCheck();
  setInterval(backupCheck, 3600 * 1000).unref();
  kick();
}

function queueDepth() {
  return db.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('pending','running')").get().n;
}

module.exports = { enqueue, start, kick, queueDepth, scheduleAutoDesign, parseExif };
