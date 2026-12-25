'use strict';
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { paletteFromLogo } = require('../logocolors');
const QRCode = require('qrcode');
const path = require('path');
const collections = require('../collections');
const storage = require('../storage');
const templates = require('../templates');
const jobs = require('../jobs');
const retention = require('../retention');
const email = require('../email');
const ai = require('../ai');
const backup = require('../backup');
const orders = require('../orders');
const config = require('../config');
const sec = require('../security');
const pages = require('../views/pages');
const adminViews = require('../views/admin');
const { db, now } = require('../db');

const router = express.Router();
const json = express.json({ limit: '1mb' });
const form = express.urlencoded({ extended: false });
const logoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const musicUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const AUDIO = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac' };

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
function linkFor(c) { return `${config.publicUrl}${config.base}/${c.slug}/${c.access_token}`; }
function guestLinkFor(c) { return c.settings.guest.enabled && c.guest_token ? `${config.publicUrl}${config.base}/${c.slug}/${c.guest_token}` : null; }
function load(req, res, next) {
  const c = collections.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Collection not found' });
  req.c = c;
  next();
}
function present(c) {
  const { pin_hash, guest_token, settings, ...rest } = c;
  const { _pin, _guestPin, _downloadPin, ...clean } = settings;
  const cleanSettings = JSON.parse(JSON.stringify(clean));
  const hasGuestPin = !!cleanSettings.guest.pinHash;
  const hasDownloadPin = !!cleanSettings.privacy.downloadPinHash;
  delete cleanSettings.guest.pinHash;
  delete cleanSettings.privacy.downloadPinHash;
  return {
    ...rest, settings: cleanSettings,
    has_pin: !!pin_hash, pin: collections.readPin(c),
    has_guest_pin: hasGuestPin, guest_pin: collections.readPin(c, '_guestPin'),
    has_download_pin: hasDownloadPin, download_pin: collections.readPin(c, '_downloadPin'),
    link: linkFor(c), guestLink: guestLinkFor(c), previewUrl: `${config.base}/${c.slug}`,
    delete_at: retention.deleteAt(c), retention: retention.cfg(),
    orders: db.prepare("SELECT COUNT(*) FILTER (WHERE status = 'requested') AS requested, COUNT(*) FILTER (WHERE status = 'paid') AS paid FROM orders WHERE collection_id = ?").get(c.id),
  };
}
function presentPhoto(p) {
  return {
    id: p.id, filename: p.filename, bytes: p.bytes, width: p.width, height: p.height,
    orientation: p.orientation, color: p.color, category: p.category, category_source: p.category_source || null, status: p.status, error: p.error,
    taken_at: p.taken_at, exif: p.exif, position: p.position, hidden: !!p.hidden,
    thumb: p.status === 'ready' ? `/admin/reveal/api/photos/${p.id}/thumb` : null,
  };
}

// ---- Meta ----
router.get('/api/meta', (req, res) => {
  res.json({
    templates: Object.values(templates.TEMPLATES).map((t) => ({ id: t.id, name: t.name, tagline: t.tagline, categories: t.categories, intro: t.intro, identity: t.identity })),
    formats: templates.FORMATS,
    social: templates.SOCIAL_TEMPLATES,
    socialDefaults: templates.catalog.DEFAULTS,
    introStyles: templates.INTRO_STYLES,
    fonts: Object.fromEntries(Object.entries(templates.FONTS).map(([k, f]) => [k, { name: f.name, css: f.css }])),
    storage: storage.name,
    email: !!config.email.resendKey,
    backup: { enabled: backup.cfg.enabled, last: backup.last(), storage: storage.name },
    ai: { enabled: ai.enabled(), model: ai.cfg.model, templates: ai.cfg.templates.filter((t) => !ai.NEVER.has(t)) },
    queue: jobs.queueDepth(),
  });
});

// ---- Collections ----
router.get('/api/collections', (req, res) => {
  const list = collections.list({ includeArchived: req.query.archived === '1' });
  res.json(list.map((c) => ({
    id: c.id, slug: c.slug, title: c.title, template: c.template, status: c.status,
    client_name: c.client_name, event_date: c.event_date, updated_at: c.updated_at, expires_at: c.expires_at, delete_at: retention.deleteAt(c),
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
  delete body.id; delete body.access_token; delete body.guest_token; delete body.status; delete body.session_version;
  // Secrets only change through guestPin / downloadPin / pin, which hash them.
  if (body.settings) {
    for (const k of Object.keys(body.settings)) if (k.startsWith('_')) delete body.settings[k];
    if (body.settings.guest) delete body.settings.guest.pinHash;
    if (body.settings.privacy) delete body.settings.privacy.downloadPinHash;
    delete body.settings.music; // only through the upload route, so it can only point at its own file
  }
  if (body.settings && body.settings.sale) {
    const s = body.settings.sale;
    body.settings.sale = {
      enabled: !!s.enabled, price: orders.priceOf(s.price), allPrice: orders.priceOf(s.allPrice),
      payment: String(s.payment || '').slice(0, 1000), note: String(s.note || '').slice(0, 300),
    };
  }
  if (body.expires_at !== undefined) body.expires_at = body.expires_at ? new Date(body.expires_at).getTime() : retention.defaultExpiry(req.c); // empty = default, never 'keep forever'
  const before = req.c;
  const c = collections.update(req.c.id, body);
  if (collections.watermarkOn(c) && !collections.watermarkOn(before)) {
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
router.post('/api/collections/:id/rotate-guest', ...action((c) => collections.rotateGuest(c.id)));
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
// Take a database backup now.
router.post('/api/backup', json, async (req, res) => {
  try { res.json(await backup.run()); } catch (e) { console.error('[reveal] backup failed:', e.message); res.status(500).json({ error: 'Backup failed: ' + e.message }); }
});
// Ask AI to suggest categories for ready photos that have none yet.
router.post('/api/collections/:id/ai-categories', json, load, (req, res) => {
  if (!ai.eligible(req.c)) return res.status(400).json({ error: ai.enabled() ? 'AI suggestions are not available for this collection type' : 'AI is not configured (ANTHROPIC_API_KEY)' });
  const rows = db.prepare("SELECT id FROM photos WHERE collection_id = ? AND status = 'ready' AND (category IS NULL OR category = '')").all(req.c.id);
  rows.forEach((r) => jobs.enqueue('aicategory', { photoId: r.id }));
  res.json({ queued: rows.length });
});
router.post('/api/collections/:id/photos/update', json, load, (req, res) => {
  const { ids = [], category, hidden } = req.body || {};
  if (category !== undefined) {
    const stmt = db.prepare("UPDATE photos SET category = ?, category_source = 'manual' WHERE id = ? AND collection_id = ?");
    ids.forEach((pid) => stmt.run(category || null, pid, req.c.id));
  }
  if (hidden !== undefined) {
    const stmt = db.prepare('UPDATE photos SET hidden = ? WHERE id = ? AND collection_id = ?');
    ids.forEach((pid) => stmt.run(hidden ? 1 : 0, pid, req.c.id));
  }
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
  let buf;
  try {
    buf = await sharp(req.file.buffer, { density: 300 }).resize(800, 800, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch { return res.status(400).json({ error: 'That file is not an image. Upload a PNG, SVG, WebP or JPEG.' }); }
  const key = `c/${req.c.id}/assets/${side}-${Date.now()}.png`;
  await storage.put(key, buf, 'image/png');
  const settings = { gameday: { [side]: key } };
  // Team colours from the logo: the home logo also sets the collection's theme.
  let colours = null;
  try {
    const pal = await paletteFromLogo(buf);
    if (pal) {
      settings.gameday[side === 'homeLogo' ? 'homeColor' : 'awayColor'] = pal.primary || pal.light;
      if (side === 'homeLogo' && req.c.template === 'sport') {
        settings.identity = { ...pal.theme, theme: null };
        colours = pal.theme;
      }
    }
  } catch (e) { console.error('[reveal] logo colours', e.message); }
  const c = collections.update(req.c.id, { settings });
  res.json(Object.assign(present(c), { logoColours: colours }));
});
router.get('/api/collections/:id/logo/:side', load, async (req, res) => {
  const key = (req.c.settings.gameday || {})[req.params.side === 'away' ? 'awayLogo' : 'homeLogo'];
  if (!key) return res.status(404).end();
  res.redirect(302, await storage.readUrl(key));
});

// ---- Intro music (photographer-licensed) ----
router.post('/api/collections/:id/music', load, musicUpload.single('file'), async (req, res) => {
  const ext = req.file && AUDIO[req.file.mimetype];
  if (!ext) return res.status(400).json({ error: 'Upload an MP3, M4A or AAC file (max 15 MB).' });
  const key = `c/${req.c.id}/assets/music-${Date.now()}.${ext}`;
  await storage.put(key, req.file.buffer, req.file.mimetype);
  const old = req.c.settings.music && req.c.settings.music.key;
  const name = String(req.file.originalname || 'music').replace(/[^\p{L}\p{N} ._()&-]/gu, '').slice(0, 80);
  const c = collections.update(req.c.id, { settings: { music: { key, name, bytes: req.file.size } } });
  if (old && storage.remove) storage.remove(old).catch(() => {});
  res.json(present(c));
});
router.delete('/api/collections/:id/music', load, async (req, res) => {
  const old = req.c.settings.music && req.c.settings.music.key;
  const c = collections.update(req.c.id, { settings: { music: null } });
  if (old && storage.remove) storage.remove(old).catch(() => {});
  res.json(present(c));
});
router.get('/api/collections/:id/music', load, async (req, res) => {
  const m = req.c.settings.music;
  if (!m || !m.key) return res.status(404).end();
  res.redirect(302, await storage.readUrl(m.key, { ttl: 900 }));
});

// ---- For sale: orders ----
function presentOrderAdmin(o, byId) {
  const photos = o.photo_ids.map((id) => byId.get(id)).filter(Boolean);
  return {
    id: o.id, code: o.code, name: o.name, email: o.email, phone: o.phone, note: o.note, status: o.status,
    total: o.total, price_each: o.price_each, created_at: o.created_at, paid_at: o.paid_at, count: photos.length,
    link: `${config.publicUrl}${config.base}/order/${o.token}`,
    photos: photos.map((p) => ({ id: p.id, filename: p.filename, thumb: `/admin/reveal/api/photos/${p.id}/thumb` })),
    lightroom: photos.map((p) => p.filename.replace(/\.[^.]+$/, '')).join(' '),
  };
}
const orderFor = (req, res) => {
  const o = orders.get(req.params.oid);
  if (!o || o.collection_id !== req.c.id) { res.status(404).json({ error: 'Not found' }); return null; }
  return o;
};
router.get('/api/collections/:id/orders', load, (req, res) => {
  const byId = new Map(collections.photos(req.c.id).map((p) => [p.id, p]));
  res.json(orders.forCollection(req.c.id).map((o) => presentOrderAdmin(o, byId)));
});
router.post('/api/collections/:id/orders/:oid/status', json, load, async (req, res) => {
  const o = orderFor(req, res); if (!o) return;
  const status = String((req.body && req.body.status) || '');
  if (!['requested', 'paid', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Bad status' });
  const updated = orders.setStatus(o.id, status);
  let emailed = false;
  if (status === 'paid' && o.status !== 'paid' && updated.email && config.email.resendKey && req.body.notify !== false) {
    await email.orderPaid({ c: req.c, order: updated, lang: req.c.settings.lang || 'is' }).then(() => { emailed = true; }).catch((e) => console.error('[reveal] order paid email', e.message));
  }
  const byId = new Map(collections.photos(req.c.id).map((p) => [p.id, p]));
  res.json({ ...presentOrderAdmin(updated, byId), emailed });
});
router.post('/api/collections/:id/orders/:oid/email', json, load, async (req, res) => {
  const o = orderFor(req, res); if (!o) return;
  if (o.status !== 'paid' || !o.email) return res.status(400).json({ error: 'Only paid orders with an email address' });
  if (!config.email.resendKey) return res.status(400).json({ error: 'Email is not set up (RESEND_API_KEY). Copy the link instead.' });
  await email.orderPaid({ c: req.c, order: o, lang: req.c.settings.lang || 'is' });
  res.json({ ok: true });
});
router.delete('/api/collections/:id/orders/:oid', load, (req, res) => {
  const o = orderFor(req, res); if (!o) return;
  orders.remove(o.id);
  res.json({ ok: true });
});

// ---- Proofing selections ----
function presentSelection(sel, byId) {
  const photos = sel.photo_ids.map((id) => byId.get(id)).filter(Boolean);
  return {
    id: sel.id, name: sel.name, email: sel.email, note: sel.note, status: sel.status, versions: sel.versions,
    submitted_at: sel.submitted_at, count: photos.length,
    photos: photos.map((p) => ({ id: p.id, filename: p.filename, thumb: `/admin/reveal/api/photos/${p.id}/thumb` })),
    // Lightroom: Library filter → Text → Filename → Contains, paste this.
    lightroom: photos.map((p) => p.filename.replace(/\.[^.]+$/, '')).join(' '),
  };
}
router.get('/api/collections/:id/selections', load, (req, res) => {
  const byId = new Map(collections.photos(req.c.id).map((p) => [p.id, p]));
  res.json(collections.selections(req.c.id).map((s) => presentSelection(s, byId)));
});
router.post('/api/collections/:id/selections/:sid/status', json, load, (req, res) => {
  const sel = collections.selection(req.params.sid);
  if (!sel || sel.collection_id !== req.c.id) return res.status(404).json({ error: 'Not found' });
  const byId = new Map(collections.photos(req.c.id).map((p) => [p.id, p]));
  res.json(presentSelection(collections.setSelectionStatus(sel.id, req.body.locked ? 'locked' : 'submitted'), byId));
});
router.delete('/api/collections/:id/selections/:sid', load, (req, res) => {
  db.prepare('DELETE FROM selections WHERE id = ? AND collection_id = ?').run(req.params.sid, req.c.id);
  res.json({ ok: true });
});
router.get('/api/collections/:id/selections/:sid/csv', load, (req, res) => {
  const sel = collections.selection(req.params.sid);
  if (!sel || sel.collection_id !== req.c.id) return res.status(404).end();
  const byId = new Map(collections.photos(req.c.id).map((p) => [p.id, p]));
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const rows = [['filename', 'position', 'category'].join(',')].concat(sel.photo_ids.map((id) => byId.get(id)).filter(Boolean).map((p) => [q(p.filename), p.position + 1, q(p.category)].join(',')));
  res.type('text/csv').attachment(`VALTHR_${req.c.slug}_${collections.slugify(sel.name)}.csv`).send(rows.join('\n') + '\n');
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
const qrTarget = (req) => (req.query.link === 'guest' ? guestLinkFor(req.c) : linkFor(req.c));
router.get('/api/collections/:id/qr.svg', load, async (req, res) => {
  if (!qrTarget(req)) return res.status(404).end();
  const svg = await QRCode.toString(qrTarget(req), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: req.query.light ? '#0a0a0a' : '#f5f5f5', light: '#0000' } });
  res.type('image/svg+xml').send(svg);
});
router.get('/print/:id/card', load, async (req, res) => {
  const guest = req.query.link === 'guest';
  if (!qrTarget(req)) return res.status(404).send('Guest link is not enabled.');
  const qr = await QRCode.toString(qrTarget(req), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0a0a0a', light: '#0000' } });
  const cover = req.c.design.cover ? await storage.readUrl(collections.photo(req.c.design.cover)?.derivatives?.lg || '', { ttl: 3600 }).catch(() => null) : null;
  const pin = guest ? collections.readPin(req.c, '_guestPin') : (req.c.settings.privacy.access === 'pin' ? collections.readPin(req.c) : null);
  res.type('html').send(adminViews.card({ c: req.c, qr, cover, link: qrTarget(req), pin, guest, lang: req.c.settings.lang || 'is' }));
});

// ---- Delivery email ----
async function buildEmail(c) {
  const coverPhoto = c.design.cover && collections.photo(c.design.cover);
  // Email clients fetch images later and from elsewhere, so the cover uses a
  // long-lived signed URL (7 days), watermarked if the collection is.
  let coverUrl = null;
  if (coverPhoto && coverPhoto.status === 'ready') {
    const key = collections.watermarkOn(c) && coverPhoto.derivatives.md_wm ? coverPhoto.derivatives.md_wm : coverPhoto.derivatives.md;
    coverUrl = await storage.readUrl(key, { ttl: 7 * 86400 });
    if (coverUrl.startsWith('/')) coverUrl = config.originUrl + coverUrl;
  }
  const guestLink = guestLinkFor(c);
  return email.deliveryEmail({
    c, link: linkFor(c), coverUrl, lang: c.settings.lang || 'is',
    pin: c.settings.privacy.access === 'pin' ? collections.readPin(c) : null,
    downloadPin: collections.readPin(c, '_downloadPin'),
    guestLink, guestPin: guestLink ? collections.readPin(c, '_guestPin') : null,
    proofing: c.settings.proofing.enabled ? { limit: c.settings.proofing.limit } : null,
  });
}
router.get('/print/:id/email', load, async (req, res) => {
  try {
    res.type('html').send((await buildEmail(req.c)).html);
  } catch (e) {
    console.error('[reveal] email preview failed:', e.message);
    res.status(500).type('text').send('Could not build the email preview.');
  }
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
