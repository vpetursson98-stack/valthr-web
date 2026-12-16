'use strict';
const express = require('express');
const collections = require('../collections');
const storage = require('../storage');
const templates = require('../templates');
const media = require('../media');
const email = require('../email');
const config = require('../config');
const sec = require('../security');
const pages = require('../views/pages');
const { db, now } = require('../db');

const router = express.Router();
const form = express.urlencoded({ extended: false, limit: '64kb' });
const json = express.json({ limit: '64kb' });

router.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// ---------------------------------------------------------------------------
// Access control. Returns { ok, reason, admin }.
//   reason: 'missing' (404), 'expired', 'locked' (needs pin/email gate)
// ---------------------------------------------------------------------------
function access(req, c) {
  if (!c) return { ok: false, reason: 'missing' };
  if (sec.isAdmin(req)) return { ok: true, admin: true };
  if (c.status !== 'published') return { ok: false, reason: 'missing' };
  if (collections.isExpired(c)) return { ok: false, reason: 'expired' };
  if (c.settings.privacy.access === 'public') return { ok: true };
  if (sec.hasCollectionSession(req, c)) return { ok: true };
  return { ok: false, reason: 'locked' };
}

const stageCookie = (id) => `rv_s_${id}`;
function hasStage(req, c) {
  const p = sec.verify(sec.parseCookies(req)[stageCookie(c.id)]);
  return !!(p && p.c === c.id && p.v === c.session_version);
}
function setStage(res, c) {
  sec.setCookie(res, stageCookie(c.id), sec.sign({ c: c.id, v: c.session_version, exp: now() + 30 * 60e3 }), { maxAge: 1800, path: '/reveal' });
}

function notFound(res) {
  res.status(404).type('html').send(pages.messagePage({ title: 'Not found — VALTHR', heading: 'Nothing here.', text: 'This link is not valid, or the collection is no longer available.' }));
}
function expired(res, c) {
  res.status(410).type('html').send(pages.messagePage({ title: `${c.title} — VALTHR`, status: 'Collection closed', heading: c.title, text: 'This collection has expired. Get in touch if you need your photographs again.' }));
}

async function coverUrl(c, size = 'lg') {
  const id = c.design && c.design.cover;
  const p = id && collections.photo(id);
  if (!p || p.status !== 'ready') return null;
  return storage.readUrl(media.derivativeKey(p, size, c.settings.privacy.watermark), { ttl: 3600 });
}

// ---------------------------------------------------------------------------
// Client portal (optional, email sign-in, no account).
// Mounted before /:slug so "portal" is never treated as a collection slug.
// ---------------------------------------------------------------------------
const PORTAL_COOKIE = 'rv_portal';
router.get('/portal', async (req, res) => {
  const p = sec.verify(sec.parseCookies(req)[PORTAL_COOKIE]);
  if (!p) return res.type('html').send(pages.portalPage({ step: 'email' }));
  const rows = db.prepare("SELECT * FROM collections WHERE lower(client_email) = ? AND status = 'published' ORDER BY COALESCE(event_date, created_at) DESC").all(p.email);
  const vid = sec.visitorId(req, res);
  const items = [];
  for (const row of rows) {
    const c = collections.get(row.id);
    if (collections.isExpired(c)) continue;
    const count = db.prepare("SELECT COUNT(*) n FROM photos WHERE collection_id = ? AND status = 'ready'").get(c.id).n;
    const favourites = db.prepare('SELECT COUNT(*) n FROM favourites WHERE collection_id = ? AND visitor = ?').get(c.id, vid).n;
    items.push({ title: c.title, date: c.event_date, count, favourites, url: `/reveal/${c.slug}/${c.access_token}`, cover: await coverUrl(c, 'md') });
  }
  res.type('html').send(pages.portalPage({ step: 'list', items }));
});
router.post('/portal', sec.rateLimit({ key: 'portal', limit: 10, windowMs: 10 * 60e3 }), form, async (req, res) => {
  const addr = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.type('html').send(pages.portalPage({ step: 'email', error: 'Enter a valid email address.' }));
  if (req.body.code) {
    if (!email.checkCode(addr, 'portal', req.body.code)) return res.type('html').send(pages.portalPage({ step: 'code', email: addr, error: 'That code is not valid. Request a new one if it has expired.' }));
    sec.setCookie(res, PORTAL_COOKIE, sec.sign({ email: addr, exp: now() + 30 * 864e5 }), { maxAge: 30 * 86400, path: '/reveal' });
    return res.redirect(303, '/reveal/portal');
  }
  // Always behave the same whether or not the address is known (no account enumeration).
  const known = db.prepare('SELECT 1 FROM collections WHERE lower(client_email) = ? LIMIT 1').get(addr);
  if (known) await email.sendCode(addr, 'portal', 'your VALTHR collections').catch((e) => console.error(e));
  res.type('html').send(pages.portalPage({ step: 'code', email: addr }));
});

// ---------------------------------------------------------------------------
// Single-photo share page
// ---------------------------------------------------------------------------
function shareToken(c, photoId) { return `${photoId}.${sec.hmac(`share|${photoId}|${c.session_version}`).slice(0, 16)}`; }
router.get('/s/:token', async (req, res) => {
  const [pid, sig] = String(req.params.token).split('.');
  const p = pid && collections.photo(pid);
  const c = p && collections.get(p.collection_id);
  if (!c || c.status !== 'published' || collections.isExpired(c) || !c.settings.permissions.share) return notFound(res);
  if (!sec.safeEqual(sig || '', sec.hmac(`share|${pid}|${c.session_version}`).slice(0, 16))) return notFound(res);
  const imgUrl = await storage.readUrl(media.derivativeKey(p, 'lg', c.settings.privacy.watermark), { ttl: 3600 });
  res.type('html').send(pages.sharePage({ c, photo: p, imgUrl, pageUrl: `${config.publicUrl}/reveal/s/${req.params.token}` }));
});

// ---------------------------------------------------------------------------
// Entry with secret link: /reveal/:slug/:token
// ---------------------------------------------------------------------------
router.get('/:slug/:token', (req, res, next) => {
  if (req.params.slug === 'api' || req.params.slug === 'i') return next();
  const c = collections.getBySlug(req.params.slug);
  if (!c || c.status !== 'published' && !sec.isAdmin(req)) return notFound(res);
  if (!sec.safeEqual(req.params.token, c.access_token)) return notFound(res);
  if (collections.isExpired(c)) return expired(res, c);
  const mode = c.settings.privacy.access;
  if (mode === 'pin' && c.pin_hash || mode === 'email') setStage(res, c);
  else sec.grantCollection(res, c);
  // Drop the token from the address bar and from any Referer header.
  res.redirect(302, `/reveal/${c.slug}`);
});

// ---------------------------------------------------------------------------
// Collection page
// ---------------------------------------------------------------------------
router.get('/:slug', async (req, res) => {
  const c = collections.getBySlug(req.params.slug);
  const a = access(req, c);
  if (a.reason === 'missing') return notFound(res);
  if (a.reason === 'expired') return expired(res, c);
  if (a.reason === 'locked') {
    if (!hasStage(req, c)) return notFound(res);
    const mode = c.settings.privacy.access === 'email' ? 'email' : 'pin';
    return res.type('html').send(pages.gatePage({ c, mode, theme: c.settings.theme, coverUrl: await coverUrl(c, 'md') }));
  }
  const vid = sec.visitorId(req, res);
  if (!a.admin) collections.logEvent(c.id, 'visit', { visitor: vid });
  res.setHeader('Cache-Control', 'private, no-store');
  res.type('html').send(pages.clientPage({ boot: bootData(c, vid, a), title: c.title, theme: c.settings.theme }));
});

router.post('/:slug', sec.rateLimit({ key: 'gate', limit: 12, windowMs: 10 * 60e3 }), form, async (req, res) => {
  const c = collections.getBySlug(req.params.slug);
  if (!c || c.status !== 'published' || !hasStage(req, c)) return notFound(res);
  if (collections.isExpired(c)) return expired(res, c);
  const theme = c.settings.theme;
  const cover = await coverUrl(c, 'md');
  if (c.settings.privacy.access === 'pin') {
    if (sec.checkSecret(String(req.body.pin || '').trim(), c.pin_hash)) {
      sec.grantCollection(res, c);
      return res.redirect(303, `/reveal/${c.slug}`);
    }
    return res.status(401).type('html').send(pages.gatePage({ c, mode: 'pin', error: 'That PIN is not correct.', theme, coverUrl: cover }));
  }
  if (c.settings.privacy.access === 'email') {
    const addr = String(req.body.email || '').trim().toLowerCase();
    const allowed = (c.settings.privacy.allowedEmails || []).map((e) => e.toLowerCase());
    if (c.client_email) allowed.push(c.client_email.toLowerCase());
    if (req.body.code) {
      if (allowed.includes(addr) && email.checkCode(addr, c.id, req.body.code)) {
        sec.grantCollection(res, c);
        return res.redirect(303, `/reveal/${c.slug}`);
      }
      return res.status(401).type('html').send(pages.gatePage({ c, mode: 'email', sent: true, email: addr, error: 'That code is not valid.', theme, coverUrl: cover }));
    }
    if (allowed.includes(addr)) await email.sendCode(addr, c.id, c.title).catch((e) => console.error(e));
    // Same response either way: do not reveal which addresses are on the list.
    return res.type('html').send(pages.gatePage({ c, mode: 'email', sent: true, email: addr, theme, coverUrl: cover }));
  }
  notFound(res);
});

// What the browser gets. Only fields the client needs; no keys, tokens,
// contact details or storage paths.
function bootData(c, vid, a) {
  const t = templates.get(c.template);
  const ps = collections.photos(c.id, { readyOnly: true });
  const perms = c.settings.permissions;
  const favs = db.prepare('SELECT photo_id FROM favourites WHERE collection_id = ? AND visitor = ?').all(c.id, vid).map((r) => r.photo_id);
  const formats = media.allowedFormats(c).map((f) => ({ id: f, ...templates.FORMATS[f] }));
  const totalBytes = ps.reduce((s, p) => s + p.bytes, 0);
  const gd = c.settings.gameday || {};
  return {
    id: c.id,
    slug: c.slug,
    template: c.template,
    templateName: t.name,
    title: c.title,
    subtitle: c.subtitle,
    clientName: c.client_name,
    eventName: c.event_name,
    location: c.location,
    date: c.event_date,
    message: c.message,
    eyebrow: t.eyebrow,
    collectionLabel: c.subtitle || t.collectionLabel,
    theme: c.settings.theme,
    mono: !!c.settings.mono,
    monoOption: !!t.monoOption,
    intro: !!c.settings.intro && t.intro,
    introSeconds: t.introSeconds,
    defaultMode: c.settings.defaultMode || t.defaultMode,
    categories: (c.settings.categories || []).filter((cat) => ps.some((p) => p.category === cat)),
    chapters: !!t.chapters,
    gameday: c.template === 'gameday' ? {
      home: gd.home, away: gd.away, homeScore: gd.homeScore, awayScore: gd.awayScore,
      homeColor: gd.homeColor, awayColor: gd.awayColor, competition: gd.competition,
      homeLogo: gd.homeLogo ? `/reveal/api/${c.slug}/asset/homeLogo` : null,
      awayLogo: gd.awayLogo ? `/reveal/api/${c.slug}/asset/awayLogo` : null,
    } : null,
    property: c.template === 'property' ? c.settings.property : null,
    design: {
      cover: c.design.cover || (ps[0] && ps[0].id) || null,
      reveal: (c.design.reveal || []).filter((id) => ps.some((p) => p.id === id)),
      story: c.design.story || [],
    },
    permissions: {
      download: !!perms.download && formats.length > 0,
      zip: !!perms.download && !!perms.zip,
      share: !!perms.share,
      social: !!perms.social,
      socialTemplates: perms.socialTemplates || [],
      branding: perms.branding || {},
      formats,
    },
    watermark: !!c.settings.privacy.watermark,
    stats: { count: ps.length, bytes: totalBytes },
    favourites: favs,
    preview: !!a.admin,
    contact: config.contact,
    photos: ps.map((p) => ({
      id: p.id, w: p.width, h: p.height, o: p.orientation, c: p.color,
      cat: p.category || null, fn: p.filename, t: p.taken_at,
      x: p.exif ? [p.exif.focal, p.exif.aperture, p.exif.shutter, p.exif.iso && `ISO ${p.exif.iso}`].filter(Boolean).join(' · ') : null,
    })),
  };
}

// ---------------------------------------------------------------------------
// JSON / media API. Every route re-checks access server-side.
// ---------------------------------------------------------------------------
function withCollection(req, res, next) {
  const c = collections.getBySlug(req.params.slug);
  const a = access(req, c);
  if (!a.ok) return res.status(a.reason === 'expired' ? 410 : 404).json({ error: 'Not available' });
  req.c = c;
  req.access = a;
  next();
}
function withPhoto(req, res, next) {
  const p = collections.photo(req.params.photoId);
  if (!p || p.collection_id !== req.c.id || p.status !== 'ready') return res.status(404).json({ error: 'Not found' });
  req.p = p;
  next();
}

// Image delivery: authorise, then redirect to a short-lived signed URL.
// The redirect itself is cacheable privately for a few minutes.
router.get('/api/:slug/i/:photoId/:size', withCollection, withPhoto, async (req, res) => {
  const key = media.derivativeKey(req.p, req.params.size, req.c.settings.privacy.watermark && !req.access.admin);
  if (!key) return res.status(404).end();
  const url = await storage.readUrl(key);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.redirect(302, url);
});

router.get('/api/:slug/asset/:name', withCollection, async (req, res) => {
  const gd = req.c.settings.gameday || {};
  const key = { homeLogo: gd.homeLogo, awayLogo: gd.awayLogo }[req.params.name];
  if (!key) return res.status(404).end();
  // Streamed (not redirected) so logos stay same-origin and Social Studio's
  // canvas export is never tainted, whatever the storage backend.
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.type('png').send(await storage.get(key));
});

const dlLimit = sec.rateLimit({ key: 'dl', limit: 600, windowMs: 10 * 60e3 });
const renderLimit = sec.rateLimit({ key: 'render', limit: 120, windowMs: 10 * 60e3 });

router.get('/api/:slug/download/:photoId', dlLimit, withCollection, withPhoto, async (req, res) => {
  const c = req.c, p = req.p;
  const f = String(req.query.f || 'web');
  if (!media.allowedFormats(c).includes(f) && !req.access.admin) return res.status(403).json({ error: 'Format not permitted' });
  const vid = sec.visitorId(req, res);
  if (!req.access.admin) collections.logEvent(c.id, 'download', { photoId: p.id, visitor: vid });
  if (f === 'original') return res.redirect(302, await storage.readUrl(p.storage_key, { filename: p.filename, ttl: 300 }));
  if (f === 'web') return res.redirect(302, await storage.readUrl(p.derivatives.web, { filename: media.downloadName(p, 'web', '.jpg'), ttl: 300 }));
  const fmt = templates.FORMATS[f];
  if (!fmt || !fmt.w) return res.status(400).json({ error: 'Unknown format' });
  return renderAndSend(req, res, fmt.w, fmt.h, f);
});

async function renderAndSend(req, res, w, h, suffix) {
  const q = req.query;
  const crop = q.x != null ? { x: q.x, y: q.y, w: q.w, h: q.h } : null;
  try {
    const buf = await media.renderCrop(req.p, { crop, width: w, height: h, mono: q.mono === '1' });
    res.type('jpeg');
    res.setHeader('Cache-Control', 'private, max-age=600');
    if (q.dl !== '0') res.attachment(media.downloadName(req.p, suffix, '.jpg'));
    res.send(buf);
  } catch (e) {
    console.error('[reveal] render failed', e);
    res.status(500).json({ error: 'Could not render image' });
  }
}

// Server-side crop used by Social Studio as its high-quality base layer.
router.get('/api/:slug/render/:photoId', renderLimit, withCollection, withPhoto, (req, res) => {
  if (!req.c.settings.permissions.social && !req.access.admin) return res.status(403).json({ error: 'Not permitted' });
  const w = Math.min(2160, Math.max(200, parseInt(req.query.W, 10) || 1080));
  const h = Math.min(3840, Math.max(200, parseInt(req.query.H, 10) || 1350));
  req.query.dl = '0';
  renderAndSend(req, res, w, h, 'studio');
});

router.post('/api/:slug/zip', sec.rateLimit({ key: 'zip', limit: 20, windowMs: 60 * 60e3 }), form, withCollection, (req, res) => {
  const c = req.c;
  const perms = c.settings.permissions;
  if (!req.access.admin && (!perms.download || !perms.zip)) return res.status(403).json({ error: 'Not permitted' });
  let format = req.body.f === 'web' ? 'web' : 'original';
  if (format === 'original' && !perms.downloadOriginal && !req.access.admin) format = 'web';
  const all = collections.photos(c.id, { readyOnly: true });
  const ids = String(req.body.ids || '').split(',').filter(Boolean);
  const chosen = ids.length ? all.filter((p) => ids.includes(p.id)) : all;
  if (!chosen.length) return res.status(400).json({ error: 'Nothing selected' });
  if (!req.access.admin) collections.logEvent(c.id, 'zip', { visitor: sec.visitorId(req, res) });
  const name = `VALTHR_${collections.slugify(c.title)}${ids.length ? `_${chosen.length}` : ''}.zip`;
  media.streamZip(res, chosen, { format, filename: name });
});

router.post('/api/:slug/share/:photoId', json, withCollection, withPhoto, (req, res) => {
  if (!req.c.settings.permissions.share) return res.status(403).json({ error: 'Sharing is turned off for this collection' });
  if (!req.access.admin) collections.logEvent(req.c.id, 'share', { photoId: req.p.id, visitor: sec.visitorId(req, res) });
  res.json({ url: `${config.publicUrl}/reveal/s/${shareToken(req.c, req.p.id)}` });
});

router.post('/api/:slug/favourites', json, withCollection, (req, res) => {
  const vid = sec.visitorId(req, res);
  const { photoId, on } = req.body || {};
  const p = collections.photo(photoId);
  if (!p || p.collection_id !== req.c.id) return res.status(404).json({ error: 'Not found' });
  if (on) db.prepare('INSERT OR IGNORE INTO favourites (collection_id, visitor, photo_id, created_at) VALUES (?, ?, ?, ?)').run(req.c.id, vid, p.id, now());
  else db.prepare('DELETE FROM favourites WHERE collection_id = ? AND visitor = ? AND photo_id = ?').run(req.c.id, vid, p.id);
  res.json({ ok: true });
});

router.post('/api/:slug/event', json, withCollection, (req, res) => {
  // Only the Social Studio export is reported from the client.
  if (req.body && req.body.type === 'social' && !req.access.admin) {
    const p = collections.photo(req.body.photoId);
    collections.logEvent(req.c.id, 'social', { photoId: p && p.collection_id === req.c.id ? p.id : null, visitor: sec.visitorId(req, res) });
  }
  res.json({ ok: true });
});

module.exports = { router, access };
