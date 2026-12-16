'use strict';
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const QRCode = require('qrcode');
const path = require('path');
const collections = require('../collections');
const storage = require('../storage');
const templates = require('../templates');
const jobs = require('../jobs');
const email = require('../email');
const config = require('../config');
const sec = require('../security');
const pages = require('../views/pages');
const adminViews = require('../views/admin');
const { db, now } = require('../db');

const router = express.Router();
const json = express.json({ limit: '1mb' });
const form = express.urlencoded({ extended: false });
const logoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const ACCEPT = /\.(jpe?g|png|tiff?|webp)$/i;
const MULTIPART_THRESHOLD = 48 * 1024 * 1024;
const PART_SIZE = 16 * 1024 * 1024;

router.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// ---- Login ----
router.get('/login', (req, res) => {
  if (sec.isAdmin(req)) return res.redirect('/admin/reveal');
  res.type('html').send(adminViews.login({ configured: !!(config.admin.user && config.admin.pass) }));
});
router.post('/login', sec.rateLimit({ key: 'admin-login', limit: 8, windowMs: 15 * 60e3 }), form, (req, res) => {
  if (sec.adminLogin(req.body.user, req.body.pass)) {
    sec.issueAdminSession(res);
    return res.redirect(303, '/admin/reveal');
  }
  res.status(401).type('html').send(adminViews.login({ error: 'Wrong username or password.', configured: true }));
});
router.post('/logout', (req, res) => {
  sec.setCookie(res, sec.ADMIN_COOKIE, '', { maxAge: 0, sameSite: 'Strict' });
  res.redirect(303, '/admin/reveal/login');
});

router.use(sec.requireAdmin);

// ---- Shell (single-page app) ----
router.get(['/', '/c/:id', '/c/:id/:step'], (req, res) => res.type('html').send(adminViews.app()));

// ---- Helpers ----
function linkFor(c) { return `${config.publicUrl}/reveal/${c.slug}/${c.access_token}`; }
function load(req, res, next) {
  const c = collections.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Collection not found' });
  req.c = c;
  next();
}
function present(c) {
  const { pin_hash, settings, ...rest } = c;
  const { _pin, ...cleanSettings } = settings;
  return { ...rest, settings: cleanSettings, has_pin: !!pin_hash, pin: collections.readPin(c), link: linkFor(c), previewUrl: `/reveal/${c.slug}` };
}
function presentPhoto(p) {
  return {
    id: p.id, filename: p.filename, bytes: p.bytes, width: p.width, height: p.height,
    orientation: p.orientation, color: p.color, category: p.category, status: p.status, error: p.error,
    taken_at: p.taken_at, exif: p.exif, position: p.position,
    thumb: p.status === 'ready' ? `/admin/reveal/api/photos/${p.id}/thumb` : null,
  };
}

// ---- Meta ----
router.get('/api/meta', (req, res) => {
  res.json({
    templates: Object.values(templates.TEMPLATES).map((t) => ({ id: t.id, name: t.name, tagline: t.tagline, categories: t.categories, intro: t.intro })),
    formats: templates.FORMATS,
    social: templates.SOCIAL_TEMPLATES,
    storage: storage.name,
    email: !!config.email.resendKey,
    queue: jobs.queueDepth(),
  });
});

// ---- Collections ----
router.get('/api/collections', (req, res) => {
  const list = collections.list({ includeArchived: req.query.archived === '1' });
  res.json(list.map((c) => ({
    id: c.id, slug: c.slug, title: c.title, template: c.template, status: c.status,
    client_name: c.client_name, event_date: c.event_date, updated_at: c.updated_at, expires_at: c.expires_at,
    photo_count: c.photo_count, bytes: c.bytes, visits: c.visits,
    cover: c.design.cover ? `/admin/reveal/api/photos/${c.design.cover}/thumb` : null,
  })));
});
router.post('/api/collections', json, (req, res) => {
  const c = collections.create(req.body || {});
  res.status(201).json(present(c));
});
router.get('/api/collections/:id', load, (req, res) => {
  res.json({ collection: present(req.c), photos: collections.photos(req.c.id).map(presentPhoto) });
});
router.patch('/api/collections/:id', json, load, (req, res) => {
  const body = { ...req.body };
  delete body.id; delete body.access_token; delete body.status; delete body.session_version;
  if (body.expires_at !== undefined) body.expires_at = body.expires_at ? new Date(body.expires_at).getTime() : null;
  const before = req.c;
  const c = collections.update(req.c.id, body);
  if (body.settings && body.settings.privacy && body.settings.privacy.watermark && !before.settings.privacy.watermark) {
    jobs.enqueue('watermark', { collectionId: c.id });
  }
  if (body.settings && body.settings.categories) collections.autoDesign(c.id);
  res.json(present(c));
});
const action = (fn) => [load, (req, res) => res.json(present(fn(req.c)))];
router.post('/api/collections/:id/publish', ...action((c) => collections.setStatus(c.id, 'published')));
router.post('/api/collections/:id/unpublish', ...action((c) => collections.setStatus(c.id, 'draft')));
router.post('/api/collections/:id/archive', ...action((c) => collections.setStatus(c.id, 'archived')));
router.post('/api/collections/:id/restore', ...action((c) => collections.setStatus(c.id, 'draft')));
router.post('/api/collections/:id/rotate', ...action((c) => collections.rotateAccess(c.id)));
router.post('/api/collections/:id/autodesign', json, load, (req, res) => {
  // Reset the requested manual overrides, then regenerate.
  const reset = (req.body && req.body.reset) || [];
  const design = { ...req.c.design, manual: { ...(req.c.design.manual || {}) } };
  reset.forEach((k) => { delete design.manual[k]; });
  db.prepare('UPDATE collections SET design = ? WHERE id = ?').run(JSON.stringify(design), req.c.id);
  res.json(present(collections.autoDesign(req.c.id)));
});
router.post('/api/collections/:id/duplicate', load, (req, res) => res.status(201).json(present(collections.duplicate(req.c.id))));
router.delete('/api/collections/:id', load, (req, res) => {
  jobs.enqueue('delete', { prefix: `c/${req.c.id}/` });
  collections.remove(req.c.id);
  res.json({ ok: true });
});

// ---- Uploads: browser -> storage directly ----
router.post('/api/collections/:id/uploads/init', json, load, async (req, res) => {
  const { filename, size, type, relativePath } = req.body || {};
  const name = path.basename(String(relativePath || filename || '')).slice(0, 180);
  if (!ACCEPT.test(name)) return res.status(400).json({ error: `${name}: not a supported image type` });
  const id = sec.randomId();
  const ext = path.extname(name).toLowerCase();
  const key = `c/${req.c.id}/o/${id}${ext}`;
  const contentType = type || 'image/jpeg';
  collections.addPhoto({ collectionId: req.c.id, filename: name, bytes: Number(size) || 0, mime: contentType, storageKey: key, id });
  if (storage.supportsMultipart && size > MULTIPART_THRESHOLD) {
    const uploadId = await storage.createMultipart(key, contentType);
    return res.json({ photoId: id, mode: 'multipart', uploadId, partSize: PART_SIZE });
  }
  res.json({ photoId: id, mode: 'single', url: await storage.uploadUrl(key, contentType), contentType });
});
router.post('/api/collections/:id/uploads/:photoId/part', json, load, async (req, res) => {
  const p = collections.photo(req.params.photoId);
  if (!p || p.collection_id !== req.c.id) return res.status(404).json({ error: 'Not found' });
  res.json({ url: await storage.partUrl(p.storage_key, req.body.uploadId, Number(req.body.partNumber)) });
});
router.post('/api/collections/:id/uploads/:photoId/complete', json, load, async (req, res) => {
  const p = collections.photo(req.params.photoId);
  if (!p || p.collection_id !== req.c.id) return res.status(404).json({ error: 'Not found' });
  if (req.body.uploadId) await storage.completeMultipart(p.storage_key, req.body.uploadId, req.body.parts || []);
  const head = await storage.head(p.storage_key);
  if (!head) return res.status(409).json({ error: 'Upload did not reach storage' });
  collections.updatePhoto(p.id, { status: 'queued', bytes: head.bytes });
  jobs.enqueue('process', { photoId: p.id });
  collections.touch(req.c.id);
  res.json(presentPhoto(collections.photo(p.id)));
});
router.post('/api/collections/:id/uploads/:photoId/abort', json, load, async (req, res) => {
  const p = collections.photo(req.params.photoId);
  if (p && p.collection_id === req.c.id) {
    if (req.body.uploadId && storage.abortMultipart) await storage.abortMultipart(p.storage_key, req.body.uploadId).catch(() => {});
    db.prepare('DELETE FROM photos WHERE id = ?').run(p.id);
    jobs.enqueue('delete', { keys: [p.storage_key] });
  }
  res.json({ ok: true });
});

// ---- Photos ----
router.get('/api/collections/:id/photos', load, (req, res) => {
  res.json({ photos: collections.photos(req.c.id).map(presentPhoto), queue: jobs.queueDepth(), design: req.c.design });
});
router.get('/api/photos/:pid/thumb', async (req, res) => {
  const p = collections.photo(req.params.pid);
  if (!p || !p.derivatives.thumb) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.redirect(302, await storage.readUrl(p.derivatives[req.query.s === 'md' ? 'md' : 'thumb']));
});
router.post('/api/collections/:id/photos/update', json, load, (req, res) => {
  const { ids = [], category } = req.body || {};
  const stmt = db.prepare('UPDATE photos SET category = ? WHERE id = ? AND collection_id = ?');
  ids.forEach((pid) => stmt.run(category || null, pid, req.c.id));
  jobs.scheduleAutoDesign(req.c.id);
  res.json({ ok: true });
});
router.post('/api/collections/:id/photos/delete', json, load, (req, res) => {
  const ids = (req.body && req.body.ids) || [];
  const keys = [];
  for (const pid of ids) {
    const p = collections.photo(pid);
    if (!p || p.collection_id !== req.c.id) continue;
    keys.push(p.storage_key, ...Object.values(p.derivatives || {}));
    db.prepare('DELETE FROM photos WHERE id = ?').run(pid);
  }
  if (keys.length) jobs.enqueue('delete', { keys });
  jobs.scheduleAutoDesign(req.c.id);
  res.json({ ok: true, removed: ids.length });
});
router.post('/api/collections/:id/photos/retry', json, load, (req, res) => {
  const failed = collections.photos(req.c.id).filter((p) => p.status === 'failed');
  failed.forEach((p) => { collections.updatePhoto(p.id, { status: 'queued', error: null }); jobs.enqueue('process', { photoId: p.id }); });
  res.json({ ok: true, retried: failed.length });
});
router.post('/api/collections/:id/reorder', json, load, (req, res) => {
  collections.reorder(req.c.id, (req.body && req.body.ids) || []);
  if (req.body.sort) jobs.scheduleAutoDesign(req.c.id);
  res.json({ ok: true });
});

// ---- Team logos ----
router.post('/api/collections/:id/logo/:side', load, logoUpload.single('file'), async (req, res) => {
  const side = req.params.side === 'away' ? 'awayLogo' : 'homeLogo';
  if (!req.file) return res.status(400).json({ error: 'No file' });
  // Normalise to PNG with transparency preserved; SVG is rasterised.
  const buf = await sharp(req.file.buffer, { density: 300 }).resize(800, 800, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const key = `c/${req.c.id}/assets/${side}-${Date.now()}.png`;
  await storage.put(key, buf, 'image/png');
  const c = collections.update(req.c.id, { settings: { gameday: { [side]: key } } });
  res.json(present(c));
});
router.get('/api/collections/:id/logo/:side', load, async (req, res) => {
  const key = (req.c.settings.gameday || {})[req.params.side === 'away' ? 'awayLogo' : 'homeLogo'];
  if (!key) return res.status(404).end();
  res.redirect(302, await storage.readUrl(key));
});

// ---- Analytics ----
router.get('/api/collections/:id/stats', load, (req, res) => {
  const s = collections.stats(req.c.id);
  const name = (pid) => { const p = collections.photo(pid); return p ? { id: pid, filename: p.filename, thumb: `/admin/reveal/api/photos/${pid}/thumb` } : { id: pid }; };
  s.topDownloads = s.topDownloads.map((r) => ({ ...name(r.photo_id), n: r.n }));
  s.topFavourites = s.topFavourites.map((r) => ({ ...name(r.photo_id), n: r.n }));
  res.json(s);
});

// ---- QR + delivery card ----
router.get('/api/collections/:id/qr.svg', load, async (req, res) => {
  const svg = await QRCode.toString(linkFor(req.c), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: req.query.light ? '#0a0a0a' : '#f5f5f5', light: '#0000' } });
  res.type('image/svg+xml').send(svg);
});
router.get('/print/:id/card', load, async (req, res) => {
  const qr = await QRCode.toString(linkFor(req.c), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0a0a0a', light: '#0000' } });
  const cover = req.c.design.cover ? await storage.readUrl(collections.photo(req.c.design.cover)?.derivatives?.lg || '', { ttl: 3600 }).catch(() => null) : null;
  res.type('html').send(adminViews.card({ c: req.c, qr, cover, link: linkFor(req.c), pin: req.c.settings.privacy.access === 'pin' ? collections.readPin(req.c) : null }));
});

// ---- Delivery email ----
async function buildEmail(c) {
  const coverPhoto = c.design.cover && collections.photo(c.design.cover);
  // Email clients fetch images later and from elsewhere, so the cover uses a
  // long-lived signed URL (7 days), watermarked if the collection is.
  let coverUrl = null;
  if (coverPhoto && coverPhoto.status === 'ready') {
    const key = c.settings.privacy.watermark && coverPhoto.derivatives.md_wm ? coverPhoto.derivatives.md_wm : coverPhoto.derivatives.md;
    coverUrl = await storage.readUrl(key, { ttl: 7 * 86400 });
    if (coverUrl.startsWith('/')) coverUrl = config.publicUrl + coverUrl;
  }
  return email.deliveryEmail({ c, link: linkFor(c), coverUrl, pin: c.settings.privacy.access === 'pin' ? collections.readPin(c) : null });
}
router.get('/print/:id/email', load, async (req, res) => {
  res.type('html').send((await buildEmail(req.c)).html);
});
router.post('/api/collections/:id/email', json, load, async (req, res) => {
  const to = String((req.body && req.body.to) || req.c.client_email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ error: 'Add a valid client email first' });
  if (req.c.status !== 'published') return res.status(400).json({ error: 'Publish the collection before delivering it' });
  try {
    const msg = await buildEmail(req.c);
    const r = await email.send({ to, ...msg });
    db.prepare('UPDATE collections SET settings = json_set(settings, \'$.deliveredAt\', ?, \'$.deliveredTo\', ?) WHERE id = ?').run(now(), to, req.c.id);
    res.json({ ok: true, simulated: !!r.simulated });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: e.message });
  }
});

module.exports = { router };
