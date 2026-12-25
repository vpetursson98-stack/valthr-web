'use strict';
const express = require('express');
const collections = require('../collections');
const storage = require('../storage');
const templates = require('../templates');
const media = require('../media');
const email = require('../email');
const orders = require('../orders');
const config = require('../config');
const sec = require('../security');
const pages = require('../views/pages');
const i18n = require('../../../public/reveal/i18n');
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
// Language: ?lang= (remembered in a cookie) > cookie > collection default > is
// ---------------------------------------------------------------------------
function langFor(req, res, c) {
  const q = String(req.query.lang || '');
  if (i18n.langs.includes(q)) {
    sec.setCookie(res, 'rv_lang', q, { maxAge: 365 * 86400, path: config.base, httpOnly: false });
    return q;
  }
  const ck = sec.parseCookies(req).rv_lang;
  if (i18n.langs.includes(ck)) return ck;
  const d = c && c.settings && c.settings.lang;
  return i18n.langs.includes(d) ? d : 'is';
}

// ---------------------------------------------------------------------------
// Access control. Returns { ok, reason, role, admin }.
//   role:   'host' (client's link) | 'guest' (guest link). Admin acts as host.
//   reason: 'missing' (404) | 'expired' | 'locked' (needs PIN / email gate)
// ---------------------------------------------------------------------------
function access(req, c) {
  if (!c) return { ok: false, reason: 'missing' };
  if (sec.isAdmin(req)) return { ok: true, admin: true, role: req.query.as === 'guest' ? 'guest' : 'host' };
  if (c.status !== 'published') return { ok: false, reason: 'missing' };
  if (collections.isExpired(c)) return { ok: false, reason: 'expired' };
  const role = sec.collectionRole(req, c);
  if (role) return { ok: true, role };
  if (c.settings.privacy.access === 'public') return { ok: true, role: 'host' };
  return { ok: false, reason: 'locked' };
}

// A "stage" cookie marks that the visitor arrived through a valid secret link
// but still has to pass a PIN / email gate.
const stageCookie = (id) => `rv_s_${id}`;
function stageRole(req, c) {
  const p = sec.verify(sec.parseCookies(req)[stageCookie(c.id)], 'stage');
  if (!p || p.c !== c.id) return null;
  if (p.r === 'guest') return p.v === c.guest_version ? 'guest' : null;
  return p.v === c.session_version ? 'host' : null;
}
function setStage(res, c, role) {
  const v = role === 'guest' ? c.guest_version : c.session_version;
  sec.setCookie(res, stageCookie(c.id), sec.sign({ c: c.id, v, r: role, exp: now() + 30 * 60e3 }, 'stage'), { maxAge: 1800, path: config.base });
}

function notFound(req, res) {
  const lang = langFor(req, res, null);
  const t = (k) => i18n.t(lang, k);
  res.status(404).type('html').send(pages.messagePage({ lang, title: t('notFoundTitle'), heading: t('notFoundHeading'), text: t('notFoundText') }));
}
function expired(req, res, c) {
  const lang = langFor(req, res, c);
  res.status(410).type('html').send(pages.messagePage({ lang, title: `${c.title} — VALTHR`, status: i18n.t(lang, 'expiredStatus'), heading: c.title, text: i18n.t(lang, 'expiredText') }));
}

async function coverUrl(c, size = 'lg') {
  const id = c.design && c.design.cover;
  const p = id && collections.photo(id);
  if (!p || p.status !== 'ready') return null;
  return storage.readUrl(media.derivativeKey(p, size, collections.watermarkOn(c)), { ttl: 3600 });
}

// Backdrop for the PIN / email gate. The visitor has not proven access yet,
// so they get a 24 px, pre-blurred data URI, never a URL to a real preview.
// Family collections (children) get none at all.
const gateCache = new Map();
async function gateBackdrop(c) {
  if (c.template === 'family') return null;
  const id = c.design && c.design.cover;
  const p = id && collections.photo(id);
  if (!p || p.status !== 'ready') return null;
  const k = `${p.id}:${collections.watermarkOn(c) ? 1 : 0}`;
  if (gateCache.has(k)) return gateCache.get(k);
  try {
    const buf = await storage.get(media.derivativeKey(p, 'thumb', false));
    const out = await require('sharp')(buf).resize(24).blur(1.2).jpeg({ quality: 50 }).toBuffer();
    const uri = `data:image/jpeg;base64,${out.toString('base64')}`;
    if (gateCache.size > 500) gateCache.clear();
    gateCache.set(k, uri);
    return uri;
  } catch { return null; }
}

// ---- Download PIN (optional second PIN, only for downloading) ----
const dlCookie = (id) => `rv_d_${id}`;
function downloadsUnlocked(req, c, a) {
  if (a.admin || !c.settings.privacy.downloadPinHash) return true;
  const p = sec.verify(sec.parseCookies(req)[dlCookie(c.id)], 'dl');
  return !!(p && p.c === c.id && p.v === c.session_version);
}

// ---------------------------------------------------------------------------
// Client portal (optional, email sign-in, no account).
// ---------------------------------------------------------------------------
const BASE = config.base;
const PORTAL_COOKIE = 'rv_portal';
// valthr.com/myndir on its own: the client portal (all my collections).
router.get('/', (req, res) => res.redirect(302, `${BASE}/portal`));

router.get('/portal', async (req, res) => {
  const lang = langFor(req, res, null);
  const p = sec.verify(sec.parseCookies(req)[PORTAL_COOKIE], 'portal');
  if (!p) return res.type('html').send(pages.portalPage({ step: 'email', lang }));
  const rows = db.prepare("SELECT * FROM collections WHERE lower(client_email) = ? AND status = 'published' ORDER BY COALESCE(event_date, created_at) DESC").all(p.email);
  const vid = sec.readVisitorId(req);
  const items = [];
  for (const row of rows) {
    const c = collections.get(row.id);
    if (collections.isExpired(c)) continue;
    const count = db.prepare("SELECT COUNT(*) n FROM photos WHERE collection_id = ? AND status = 'ready'").get(c.id).n;
    const favourites = db.prepare('SELECT COUNT(*) n FROM favourites WHERE collection_id = ? AND visitor = ?').get(c.id, vid).n;
    items.push({ title: c.title, date: c.event_date, count, favourites, url: `${BASE}/${c.slug}/${c.access_token}`, cover: await coverUrl(c, 'md') });
  }
  res.type('html').send(pages.portalPage({ step: 'list', items, lang }));
});
router.post('/portal', sec.rateLimit({ key: 'portal', limit: 10, windowMs: 10 * 60e3 }), form, async (req, res) => {
  const lang = langFor(req, res, null);
  const addr = String(req.body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.type('html').send(pages.portalPage({ step: 'email', lang, error: i18n.t(lang, 'portal.invalidEmail') }));
  if (req.body.code) {
    if (!email.checkCode(addr, 'portal', req.body.code)) return res.type('html').send(pages.portalPage({ step: 'code', email: addr, lang, error: i18n.t(lang, 'wrongCode') }));
    sec.setCookie(res, PORTAL_COOKIE, sec.sign({ email: addr, exp: now() + 30 * 864e5 }, 'portal'), { maxAge: 30 * 86400, path: config.base });
    return res.redirect(303, `${BASE}/portal`);
  }
  // Same response whether or not the address is known (no account enumeration).
  const known = db.prepare('SELECT 1 FROM collections WHERE lower(client_email) = ? LIMIT 1').get(addr);
  if (known) await email.sendCode(addr, 'portal', lang === 'is' ? 'myndasöfnin þín hjá VALTHR' : 'your VALTHR collections', lang).catch((e) => console.error(e));
  res.type('html').send(pages.portalPage({ step: 'code', email: addr, lang }));
});

// ---------------------------------------------------------------------------
// Single-photo share page
// ---------------------------------------------------------------------------
function shareToken(c, photoId) { return `${photoId}.${sec.hmac(`share|${photoId}|${c.session_version}`).slice(0, 16)}`; }
router.get('/s/:token', async (req, res) => {
  const [pid, sig] = String(req.params.token).split('.');
  const p = pid && collections.photo(pid);
  const c = p && collections.get(p.collection_id);
  if (!c || c.status !== 'published' || collections.isExpired(c) || !c.settings.permissions.share) return notFound(req, res);
  if (!sec.safeEqual(sig || '', sec.hmac(`share|${pid}|${c.session_version}`).slice(0, 16))) return notFound(req, res);
  const imgUrl = await storage.readUrl(media.derivativeKey(p, 'lg', collections.watermarkOn(c)), { ttl: 3600 });
  res.type('html').send(pages.sharePage({ c, photo: p, imgUrl, pageUrl: `${config.publicUrl}${BASE}/s/${req.params.token}`, lang: langFor(req, res, c) }));
});

// ---------------------------------------------------------------------------
// Development only: the six demo collections side by side. Never mounted in
// production, and only lists collections whose slug starts with demo-.
// ---------------------------------------------------------------------------
if (!config.isProd) {
  router.get('/dev', (req, res) => {
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const order = ['sport', 'family', 'portrait', 'event', 'love', 'business'];
    const demos = order.map((t) => collections.getBySlug(`demo-${t}`)).filter(Boolean);
    const cards = demos.map((c) => {
      const t = templates.get(c.template);
      const id = templates.identityFor(c);
      const intro = templates.introFor(c);
      const f = templates.FONTS[id.display];
      const link = `${BASE}/${c.slug}/${c.access_token}`;
      const n = (c.settings.permissions.socialTemplates || []).length;
      const access = c.settings.privacy.access;
      return `<article class="card">
  <div class="sw" style="background:${id.bg};color:${id.ink};font-family:${esc(f.css)};font-weight:${f.weight};text-transform:${f.upper ? 'uppercase' : 'none'}">
    <span>${esc(c.title)}</span><i style="background:${id.accent}"></i></div>
  <h2>${esc(t.name)}</h2><p>${esc(t.tagline)}</p>
  <dl><dt>Intro</dt><dd>${esc(intro.style)} · ${intro.seconds} s${intro.message ? ' · message' : ''}</dd>
  <dt>Type</dt><dd>${esc(f.name)} / ${esc(templates.FONTS[id.body].name)}</dd>
  <dt>Colours</dt><dd>${id.bg} · ${id.ink} · ${id.accent}</dd>
  <dt>Studio</dt><dd>${n} templates</dd><dt>Access</dt><dd>${esc(access)}${access === 'pin' ? ' (PIN 1212)' : ''}</dd></dl>
  <div class="links"><a href="${link}?replay=1" target="_blank">Open with intro ↗</a></div>
  <div class="frame"><iframe loading="lazy" src="${link}" title="${esc(t.name)} on a phone"></iframe></div>
</article>`;
    }).join('\n');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>REVEAL · six collection types (dev)</title><link rel="stylesheet" href="${BASE}/static/fonts.css">
<style>
body{margin:0;background:#0b0b0b;color:#eee;font:14px/1.5 Inter,system-ui,sans-serif;padding:32px}
header{display:flex;justify-content:space-between;align-items:baseline;gap:16px;margin-bottom:28px;border-bottom:1px solid #262626;padding-bottom:16px}
h1{font:400 34px 'Bebas Neue';letter-spacing:.04em;margin:0}.note{color:#888;font-size:12px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.card{border:1px solid #262626;padding:16px;display:flex;flex-direction:column;gap:10px}
.sw{height:120px;display:flex;align-items:flex-end;justify-content:space-between;padding:14px;font-size:28px;line-height:1}
.sw i{width:18px;height:18px;flex:none}
h2{margin:6px 0 0;font:400 22px 'Bebas Neue';letter-spacing:.06em}p{margin:0;color:#888}
dl{display:grid;grid-template-columns:70px 1fr;gap:4px 10px;margin:4px 0;font-size:12px}dt{color:#777}dd{margin:0}
.links a{color:#eee;font-size:12px;letter-spacing:.12em;text-transform:uppercase}
.frame{width:195px;height:422px;overflow:hidden;border:1px solid #262626;align-self:center}
.frame iframe{width:390px;height:844px;border:0;transform:scale(.5);transform-origin:0 0}
</style></head><body><header><h1>Reveal · six collection types</h1><span class="note">Development only. Not served when NODE_ENV=production. Run npm run reveal:seed to rebuild the demos.</span></header>
<main>${cards || '<p>No demo collections. Run npm run reveal:seed.</p>'}</main></body></html>`);
  });
}

// ---------------------------------------------------------------------------
// Buyer's page for a purchase request: <base>/order/<token>. The token is the
// only key, like a collection link. Clean files only once marked paid.
// ---------------------------------------------------------------------------
function loadOrder(req, res, next) {
  const order = orders.byToken(req.params.token);
  const c = order && collections.get(order.collection_id);
  if (!order || !c) return notFound(req, res);
  req.order = order; req.c = c;
  res.setHeader('Cache-Control', 'private, no-store');
  next();
}
function orderPhotos(order) {
  const byId = new Map(collections.photos(order.collection_id, { readyOnly: true }).map((p) => [p.id, p]));
  return order.photo_ids.map((id) => byId.get(id)).filter(Boolean);
}
function paidPhoto(req, res, next) {
  if (req.order.status !== 'paid') return res.status(403).json({ error: 'not_paid' });
  if (!req.order.photo_ids.includes(req.params.photoId)) return res.status(404).end();
  const p = collections.photo(req.params.photoId);
  if (!p || p.collection_id !== req.c.id || p.status !== 'ready') return res.status(404).end();
  req.p = p;
  next();
}
const orderDl = sec.rateLimit({ key: 'orderdl', limit: 600, windowMs: 10 * 60e3 });
router.get('/order/:token', loadOrder, (req, res) => {
  const lang = langFor(req, res, req.c);
  res.type('html').send(pages.orderPage({ c: req.c, order: req.order, photos: req.order.status === 'paid' ? orderPhotos(req.order) : [], payment: req.c.settings.sale.payment, lang }));
});
router.get('/order/:token/p/:photoId', orderDl, loadOrder, paidPhoto, async (req, res) => {
  res.redirect(302, await storage.readUrl(req.p.derivatives.md || req.p.derivatives.thumb, { ttl: 3600 }));
});
router.get('/order/:token/dl/:photoId', orderDl, loadOrder, paidPhoto, async (req, res) => {
  const p = req.p;
  collections.logEvent(req.c.id, 'download', { photoId: p.id, role: 'buyer' });
  if (req.query.f === 'web' && p.derivatives.web) return res.redirect(302, await storage.readUrl(p.derivatives.web, { filename: media.downloadName(p, 'web', '.jpg'), ttl: 300 }));
  res.redirect(302, await storage.readUrl(p.storage_key, { filename: p.filename, ttl: 300 }));
});
router.get('/order/:token/zip', sec.rateLimit({ key: 'orderzip', limit: 20, windowMs: 60 * 60e3 }), loadOrder, (req, res) => {
  if (req.order.status !== 'paid') return res.status(403).json({ error: 'not_paid' });
  const photos = orderPhotos(req.order);
  if (!photos.length) return res.status(404).json({ error: 'empty' });
  collections.logEvent(req.c.id, 'zip', { role: 'buyer' });
  media.streamZip(res, photos, { format: 'original', filename: `VALTHR_${collections.slugify(req.c.title)}_${req.order.code}.zip` });
});

// ---------------------------------------------------------------------------
// Entry with secret link: <base>/:slug/:token — client link or guest link
// ---------------------------------------------------------------------------
router.get('/:slug/:token', (req, res, next) => {
  if (['api', 'i', 'order', 'zip', 'static', 'store'].includes(req.params.slug)) return next();
  const c = collections.getBySlug(req.params.slug);
  if (!c || c.status !== 'published' && !sec.isAdmin(req)) return notFound(req, res);
  const tok = req.params.token;
  const isHost = sec.safeEqual(tok, c.access_token);
  const isGuest = !isHost && c.settings.guest.enabled && c.guest_token && sec.safeEqual(tok, c.guest_token);
  if (!isHost && !isGuest) return notFound(req, res);
  if (collections.isExpired(c)) return expired(req, res, c);
  if (req.query.lang) langFor(req, res, c);
  if (isHost) {
    const mode = c.settings.privacy.access;
    if (mode === 'pin' && c.pin_hash || mode === 'email') setStage(res, c, 'host');
    else sec.grantCollection(res, c, 'host');
  } else if (sec.collectionRole(req, c) !== 'host') {
    // Never downgrade a client who opens the guest link they are sharing.
    if (c.settings.guest.pinHash) setStage(res, c, 'guest');
    else sec.grantCollection(res, c, 'guest');
  }
  // Drop the token from the address bar and from any Referer header.
  res.redirect(302, `${BASE}/${c.slug}`);
});

// ---------------------------------------------------------------------------
// Collection page
// ---------------------------------------------------------------------------
router.get('/:slug', async (req, res) => {
  const c = collections.getBySlug(req.params.slug);
  const a = access(req, c);
  if (a.reason === 'missing') return notFound(req, res);
  if (a.reason === 'expired') return expired(req, res, c);
  const lang = langFor(req, res, c);
  if (a.reason === 'locked') {
    const role = stageRole(req, c);
    if (!role) return notFound(req, res);
    const mode = role === 'guest' ? 'pin' : (c.settings.privacy.access === 'email' ? 'email' : 'pin');
    return res.type('html').send(pages.gatePage({ c, mode, theme: c.settings.theme, lang, coverUrl: await gateBackdrop(c) }));
  }
  const vid = sec.readVisitorId(req);
  if (!a.admin) collections.logEvent(c.id, 'visit', { role: a.role });
  res.setHeader('Cache-Control', 'private, no-store');
  const boot = bootData(req, c, vid, a, lang);
  res.type('html').send(pages.clientPage({ boot, title: c.title, identity: boot.identity, lang }));
});

router.post('/:slug', sec.rateLimit({ key: 'gate', limit: 12, windowMs: 10 * 60e3 }), form, async (req, res) => {
  const c = collections.getBySlug(req.params.slug);
  const role = c && c.status === 'published' && stageRole(req, c);
  if (!role) return notFound(req, res);
  if (collections.isExpired(c)) return expired(req, res, c);
  const lang = langFor(req, res, c);
  const t = (k) => i18n.t(lang, k);
  const base = { c, theme: c.settings.theme, lang, coverUrl: await gateBackdrop(c) };
  if (role === 'guest' || c.settings.privacy.access === 'pin') {
    const hash = role === 'guest' ? c.settings.guest.pinHash : c.pin_hash;
    const scope = `pin:${c.id}:${role}`;
    if (sec.tooManyFailures(scope)) return res.status(429).type('html').send(pages.gatePage({ ...base, mode: 'pin', error: t('wrongPin') }));
    if (sec.checkSecret(String(req.body.pin || '').trim(), hash)) {
      sec.grantCollection(res, c, role);
      return res.redirect(303, `${BASE}/${c.slug}`);
    }
    sec.recordFailure(scope);
    return res.status(401).type('html').send(pages.gatePage({ ...base, mode: 'pin', error: t('wrongPin') }));
  }
  if (c.settings.privacy.access === 'email') {
    const addr = String(req.body.email || '').trim().toLowerCase();
    const allowed = (c.settings.privacy.allowedEmails || []).map((e) => e.toLowerCase());
    if (c.client_email) allowed.push(c.client_email.toLowerCase());
    if (req.body.code) {
      if (allowed.includes(addr) && email.checkCode(addr, c.id, req.body.code)) {
        sec.grantCollection(res, c, 'host');
        return res.redirect(303, `${BASE}/${c.slug}`);
      }
      return res.status(401).type('html').send(pages.gatePage({ ...base, mode: 'email', sent: true, email: addr, error: t('wrongCode') }));
    }
    if (allowed.includes(addr)) await email.sendCode(addr, c.id, c.title, lang).catch((e) => console.error(e));
    // Same response either way: do not reveal which addresses are on the list.
    return res.type('html').send(pages.gatePage({ ...base, mode: 'email', sent: true, email: addr }));
  }
  notFound(req, res);
});

// What a visitor needs to buy: prices, how to pay, and their own requests.
// Paid requests carry the link to the buyer's page with the clean files.
function saleFor(c, ps, vid) {
  if (!orders.saleOn(c)) return null;
  const s = c.settings.sale;
  return {
    price: orders.priceOf(s.price),
    allPrice: orders.priceOf(s.allPrice),
    payment: s.payment || '',
    note: s.note || '',
    count: ps.length,
    mine: orders.forVisitor(c.id, vid).map(presentOrder),
  };
}
function presentOrder(o) {
  return {
    code: o.code, total: o.total, count: o.photo_ids.length, status: o.status, createdAt: o.created_at,
    url: o.status === 'paid' ? `${BASE}/order/${o.token}` : null,
  };
}

function visiblePhotos(c, role) {
  return collections.photos(c.id, { readyOnly: true }).filter((p) => role !== 'guest' || !p.hidden);
}
function proofingFor(c, role) {
  const pf = c.settings.proofing || {};
  return pf.enabled && !orders.saleOn(c) && (role !== 'guest' || pf.guests);
}

// What the browser gets. Only fields the client needs; no keys, tokens,
// contact details or storage paths.
function bootData(req, c, vid, a, lang) {
  const t = templates.get(c.template);
  const role = a.role;
  const ps = visiblePhotos(c, role);
  const perms = collections.permsFor(c, role);
  const ids = new Set(ps.map((p) => p.id));
  const favs = db.prepare('SELECT photo_id FROM favourites WHERE collection_id = ? AND visitor = ?').all(c.id, vid).map((r) => r.photo_id).filter((id) => ids.has(id));
  const formats = media.allowedFormats(c, role).map((f) => ({ id: f, ...templates.FORMATS[f], label: i18n.t(lang, `fmt.${f}`), note: templates.FORMATS[f].w ? undefined : i18n.t(lang, `fmt.${f}.note`) }));
  const totalBytes = ps.reduce((s, p) => s + p.bytes, 0);
  const gd = c.settings.gameday || {};
  const pf = c.settings.proofing || {};
  const sel = proofingFor(c, role) ? collections.selectionFor(c.id, vid) : null;
  return {
    id: c.id,
    slug: c.slug,
    lang,
    role,
    template: c.template,
    type: c.template,
    identity: templates.identityFor(c),
    introOptions: templates.introFor(c),
    music: c.settings.music && c.settings.music.key ? { url: `${BASE}/api/${c.slug}/music`, name: c.settings.music.name || '' } : null,
    title: c.title,
    subtitle: c.subtitle,
    clientName: c.client_name,
    eventName: c.event_name,
    location: c.location,
    date: c.event_date,
    message: role === 'guest' ? null : c.message,
    logo: c.settings.gameday && c.settings.gameday.homeLogo ? `${BASE}/api/${c.slug}/asset/homeLogo` : null,
    eyebrow: i18n.t(lang, `tpl.${c.template}.eyebrow`),
    collectionLabel: c.subtitle || i18n.t(lang, `tpl.${c.template}.label`),
    theme: c.settings.theme,
    mono: !!c.settings.mono,
    monoOption: !!t.monoOption,
    intro: templates.introFor(c).enabled,
    introSeconds: templates.introFor(c).seconds,
    defaultMode: c.settings.defaultMode || t.defaultMode,
    categories: (c.settings.categories || []).filter((cat) => ps.some((p) => p.category === cat)),
    chapters: !!t.chapters,
    gameday: c.template === 'sport' ? {
      home: gd.home, away: gd.away, homeScore: gd.homeScore, awayScore: gd.awayScore,
      homeColor: gd.homeColor, awayColor: gd.awayColor, competition: gd.competition,
      homeLogo: gd.homeLogo ? `${BASE}/api/${c.slug}/asset/homeLogo` : null,
      awayLogo: gd.awayLogo ? `${BASE}/api/${c.slug}/asset/awayLogo` : null,
    } : null,
    property: null,
    design: {
      cover: ids.has(c.design.cover) ? c.design.cover : (ps[0] && ps[0].id) || null,
      reveal: (c.design.reveal || []).filter((id) => ids.has(id)),
      // Guests must not learn which photographs are hidden, not even their ids.
      story: (c.design.story || []).map((b) => (b.ids ? { ...b, ids: b.ids.filter((id) => ids.has(id)) } : b)).filter((b) => !b.ids || b.ids.length),
    },
    permissions: {
      download: !!perms.download && formats.length > 0,
      zip: !!perms.download && !!perms.zip,
      share: !!perms.share,
      social: !!perms.social,
      socialTemplates: (perms.socialTemplates || []).filter((id) => templates.catalog.TEMPLATES[id]),
      branding: perms.branding || {},
      formats,
      downloadLocked: !downloadsUnlocked(req, c, a),
    },
    proofing: proofingFor(c, role) ? {
      limit: pf.limit ? Number(pf.limit) : null,
      allowExtra: pf.allowExtra !== false,
      instructions: pf.instructions || '',
      mine: sel ? { name: sel.name, email: sel.email, count: sel.photo_ids.length, submittedAt: sel.submitted_at, locked: sel.status === 'locked' } : null,
    } : null,
    watermark: collections.watermarkOn(c),
    sale: saleFor(c, ps, vid),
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
  req.role = a.role;
  req.perms = collections.permsFor(c, a.role);
  next();
}
function withPhoto(req, res, next) {
  const p = collections.photo(req.params.photoId);
  if (!p || p.collection_id !== req.c.id || p.status !== 'ready' || (req.role === 'guest' && p.hidden)) return res.status(404).json({ error: 'Not found' });
  req.p = p;
  next();
}
function requireDownloads(req, res, next) {
  if (!downloadsUnlocked(req, req.c, req.access)) return res.status(403).json({ error: 'download_pin' });
  next();
}

// Image delivery: authorise, then redirect to a short-lived signed URL.
router.get('/api/:slug/i/:photoId/:size', withCollection, withPhoto, async (req, res) => {
  const key = media.derivativeKey(req.p, req.params.size, collections.watermarkOn(req.c) && !req.access.admin);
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

router.post('/api/:slug/unlock-downloads', sec.rateLimit({ key: 'dlpin', limit: 12, windowMs: 10 * 60e3 }), json, withCollection, (req, res) => {
  const hash = req.c.settings.privacy.downloadPinHash;
  if (!hash) return res.json({ ok: true });
  const scope = `dlpin:${req.c.id}`;
  if (sec.tooManyFailures(scope)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  if (!sec.checkSecret(String((req.body && req.body.pin) || '').trim(), hash)) { sec.recordFailure(scope); return res.status(401).json({ error: 'wrong' }); }
  sec.setCookie(res, dlCookie(req.c.id), sec.sign({ c: req.c.id, v: req.c.session_version, exp: now() + 30 * 864e5 }, 'dl'), { maxAge: 30 * 86400, path: config.base });
  res.json({ ok: true });
});

const dlLimit = sec.rateLimit({ key: 'dl', limit: 600, windowMs: 10 * 60e3 });
const renderLimit = sec.rateLimit({ key: 'render', limit: 120, windowMs: 10 * 60e3 });

router.get('/api/:slug/download/:photoId', dlLimit, withCollection, withPhoto, requireDownloads, async (req, res) => {
  const c = req.c, p = req.p;
  const f = String(req.query.f || 'web');
  if (!media.allowedFormats(c, req.role).includes(f) && !req.access.admin) return res.status(403).json({ error: 'Format not permitted' });
  if (!req.access.admin) collections.logEvent(c.id, 'download', { photoId: p.id, role: req.role });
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
    const buf = await media.renderCrop(req.p, { crop, width: w, height: h, mono: q.mono === '1', watermark: !!req.watermark });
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
router.get('/api/:slug/render/:photoId', renderLimit, withCollection, withPhoto, requireDownloads, (req, res) => {
  if (!req.perms.social && !req.access.admin) return res.status(403).json({ error: 'Not permitted' });
  // Up to A4 at 300 dpi (2480 × 3508) and 2560-wide wallpapers, capped at ~12 MP.
  let w = Math.min(3600, Math.max(64, parseInt(req.query.W, 10) || 1080));
  let h = Math.min(3600, Math.max(64, parseInt(req.query.H, 10) || 1350));
  if (w * h > 12e6) { const k = Math.sqrt(12e6 / (w * h)); w = Math.floor(w * k); h = Math.floor(h * k); }
  req.query.dl = '0';
  // Social Studio crops come from the original; a watermarked collection must
  // not hand out a clean, high-resolution crop this way.
  req.watermark = collections.watermarkOn(req.c) && !req.access.admin;
  renderAndSend(req, res, w, h, 'studio');
});

// Opt-in intro music the photographer uploaded (and licensed).
router.get('/api/:slug/music', withCollection, async (req, res) => {
  const m = req.c.settings.music;
  if (!m || !m.key) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, no-store');
  res.redirect(302, await storage.readUrl(m.key, { ttl: 900 }));
});

// ZIP downloads: the page asks for a ticket (with its access cookie, through
// valthr.com), then the browser fetches the ZIP straight from this server. The
// valthr.com forwarder cuts requests off after two minutes, too short for a
// large ZIP. The ticket is signed, names the photos and expires in 10 minutes.
router.post('/api/:slug/zip', sec.rateLimit({ key: 'zip', limit: 20, windowMs: 60 * 60e3 }), json, withCollection, requireDownloads, (req, res) => {
  const c = req.c;
  const perms = req.perms;
  if (!req.access.admin && (!perms.download || !perms.zip)) return res.status(403).json({ error: 'Not permitted' });
  const fmts = media.allowedFormats(c, req.role);
  const b = req.body || {};
  let format = b.f === 'web' ? 'web' : 'original';
  if (format === 'original' && !fmts.includes('original') && !req.access.admin) format = 'web';
  if (format === 'web' && !fmts.includes('web') && !req.access.admin) return res.status(403).json({ error: 'Not permitted' });
  const visible = new Set(visiblePhotos(c, req.role).map((p) => p.id));
  const ids = (Array.isArray(b.ids) ? b.ids : String(b.ids || '').split(',')).filter((id) => visible.has(id));
  if (b.ids && b.ids.length && !ids.length) return res.status(400).json({ error: 'Nothing selected' });
  const ticket = sec.sign({ c: c.id, v: c.session_version, r: req.role, f: format, ids: ids.length ? ids : null, admin: req.access.admin ? 1 : 0, exp: now() + 10 * 60e3 }, 'zip');
  res.json({ url: `${config.originUrl}${BASE}/zip/${ticket}` });
});
router.get('/zip/:ticket', sec.rateLimit({ key: 'zipdl', limit: 30, windowMs: 60 * 60e3 }), (req, res) => {
  const t = sec.verify(req.params.ticket, 'zip');
  const c = t && collections.get(t.c);
  if (!c || c.session_version !== t.v || collections.isExpired(c)) return notFound(req, res);
  const all = visiblePhotos(c, t.r);
  const chosen = t.ids ? all.filter((p) => t.ids.includes(p.id)) : all;
  if (!chosen.length) return notFound(req, res);
  if (!t.admin) collections.logEvent(c.id, 'zip', { role: t.r });
  const name = `VALTHR_${collections.slugify(c.title)}${t.ids ? `_${chosen.length}` : ''}.zip`;
  media.streamZip(res, chosen, { format: t.f, filename: name });
});

router.post('/api/:slug/share/:photoId', json, withCollection, withPhoto, (req, res) => {
  if (!req.perms.share) return res.status(403).json({ error: 'Sharing is turned off for this collection' });
  if (!req.access.admin) collections.logEvent(req.c.id, 'share', { photoId: req.p.id, role: req.role });
  res.json({ url: `${config.publicUrl}${BASE}/s/${shareToken(req.c, req.p.id)}` });
});

router.post('/api/:slug/favourites', json, withCollection, (req, res) => {
  const vid = sec.visitorId(req, res);
  const { photoId, on } = req.body || {};
  const p = collections.photo(photoId);
  if (!p || p.collection_id !== req.c.id || (req.role === 'guest' && p.hidden)) return res.status(404).json({ error: 'Not found' });
  if (on) db.prepare('INSERT OR IGNORE INTO favourites (collection_id, visitor, photo_id, created_at) VALUES (?, ?, ?, ?)').run(req.c.id, vid, p.id, now());
  else db.prepare('DELETE FROM favourites WHERE collection_id = ? AND visitor = ? AND photo_id = ?').run(req.c.id, vid, p.id);
  res.json({ ok: true });
});

// ---- Proofing: submit (or resubmit) the visitor's selection ----
router.post('/api/:slug/selection', sec.rateLimit({ key: 'sel', limit: 20, windowMs: 10 * 60e3 }), json, withCollection, async (req, res) => {
  const c = req.c;
  if (!proofingFor(c, req.role)) return res.status(403).json({ error: 'Proofing is not enabled' });
  const vid = sec.visitorId(req, res);
  const existing = collections.selectionFor(c.id, vid);
  if (existing && existing.status === 'locked') return res.status(409).json({ error: 'locked' });
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'name' });
  const mail = String(b.email || '').trim().slice(0, 200);
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return res.status(400).json({ error: 'email' });
  const visible = new Set(visiblePhotos(c, req.role).map((p) => p.id));
  const photoIds = [...new Set((Array.isArray(b.photoIds) ? b.photoIds : []).filter((id) => visible.has(id)))];
  if (!photoIds.length) return res.status(400).json({ error: 'empty' });
  const pf = c.settings.proofing;
  if (pf.limit && pf.allowExtra === false && photoIds.length > Number(pf.limit)) return res.status(400).json({ error: 'over_limit' });
  const sel = collections.submitSelection(c.id, vid, { name, email: mail, note: String(b.note || '').slice(0, 2000), photoIds });
  const byId = new Map(collections.photos(c.id).map((p) => [p.id, p]));
  const filenames = sel.photo_ids.map((id) => byId.get(id)).filter(Boolean).map((p) => p.filename.replace(/\.[^.]+$/, ''));
  if (!req.access.admin) {
    email.notifySelection({ c, sel, filenames, adminUrl: `${config.originUrl}/admin/reveal/c/${c.id}/selections` }).catch((e) => console.error('[reveal] notify', e.message));
  }
  res.json({ ok: true, mine: { name: sel.name, email: sel.email, count: sel.photo_ids.length, submittedAt: sel.submitted_at, locked: false } });
});

// ---- For sale: purchase request ----
router.post('/api/:slug/order', sec.rateLimit({ key: 'order', limit: 10, windowMs: 60 * 60e3 }), json, withCollection, async (req, res) => {
  const c = req.c;
  if (!orders.saleOn(c)) return res.status(403).json({ error: 'not_for_sale' });
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'name' });
  const mail = String(b.email || '').trim().slice(0, 200);
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return res.status(400).json({ error: 'email' });
  const phone = String(b.phone || '').replace(/[^\d+ ]/g, '').trim().slice(0, 30);
  if (!mail && !phone) return res.status(400).json({ error: 'contact' });
  const available = visiblePhotos(c, req.role).map((p) => p.id);
  const visible = new Set(available);
  const ids = b.all ? available : [...new Set((Array.isArray(b.photoIds) ? b.photoIds : []).filter((id) => visible.has(id)))];
  if (!ids.length) return res.status(400).json({ error: 'empty' });
  const order = orders.create(c, {
    visitor: sec.visitorId(req, res), name, email: mail, phone, note: String(b.note || '').slice(0, 1000), photoIds: ids, available,
  });
  if (!req.access.admin) {
    collections.logEvent(c.id, 'order', { role: req.role });
    const byId = new Map(collections.photos(c.id).map((p) => [p.id, p]));
    const filenames = order.photo_ids.map((id) => byId.get(id)).filter(Boolean).map((p) => p.filename.replace(/\.[^.]+$/, ''));
    email.notifyOrder({ c, order, filenames, adminUrl: `${config.originUrl}/admin/reveal/c/${c.id}/orders` }).catch((e) => console.error('[reveal] order notify', e.message));
    if (order.email) email.orderReceived({ c, order, lang: langFor(req, res, c) }).catch((e) => console.error('[reveal] order receipt', e.message));
  }
  res.json({ ok: true, order: presentOrder(order), payment: c.settings.sale.payment || '' });
});

router.post('/api/:slug/event', json, withCollection, (req, res) => {
  // Only the Social Studio export is reported from the client.
  if (req.body && req.body.type === 'social' && !req.access.admin) {
    const p = collections.photo(req.body.photoId);
    collections.logEvent(req.c.id, 'social', { photoId: p && p.collection_id === req.c.id ? p.id : null, role: req.role });
  }
  res.json({ ok: true });
});

module.exports = { router, access };
