'use strict';
const crypto = require('crypto');
const config = require('./config');

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function randomToken(bytes = 16) {
  return crypto.randomBytes(bytes).toString('base64url');
}
function randomId() {
  return crypto.randomBytes(9).toString('base64url');
}

function hmac(data) {
  return crypto.createHmac('sha256', config.secret).update(data).digest('base64url');
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab); // keep timing roughly constant
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

// ---- Signed, stateless tokens: payload.signature ----
function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${hmac(body)}`;
}
function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEqual(hmac(body), sig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- PIN / passcode hashing (scrypt) ----
function hashSecret(plain) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(plain), salt, 32);
  return `s1$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}
function checkSecret(plain, stored) {
  if (!stored) return false;
  const [v, salt, hash] = stored.split('$');
  if (v !== 's1') return false;
  const test = crypto.scryptSync(String(plain), Buffer.from(salt, 'base64url'), 32);
  return safeEqual(test.toString('base64url'), hash);
}

// ---- Cookies ----
function parseCookies(req) {
  if (req._cookies) return req._cookies;
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  req._cookies = out;
  return out;
}
function setCookie(res, name, value, { maxAge, path = '/', sameSite = 'Lax', httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (config.isProd) parts.push('Secure');
  if (maxAge != null) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  res.setHeader('Set-Cookie', [...list, parts.join('; ')]);
}

// ---- Browser id for favourites and proofing only. ----
// Never used for statistics: events are stored without it. The cookie is set
// only when the visitor favourites a photo or submits a selection, so simply
// viewing a collection sets no cookie.
function readVisitorId(req) {
  const c = parseCookies(req);
  return c.rv_vid && /^[A-Za-z0-9_-]{16,32}$/.test(c.rv_vid) ? c.rv_vid : null;
}
function visitorId(req, res) {
  const existing = readVisitorId(req);
  if (existing) return existing;
  const id = randomToken(16);
  setCookie(res, 'rv_vid', id, { maxAge: 60 * 60 * 24 * 365, path: '/reveal' });
  req._cookies.rv_vid = id;
  return id;
}

// ---- In-memory rate limiter (fixed window). Single instance only. ----
const buckets = new Map();
function rateLimit({ key, limit, windowMs }) {
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'x';
    const k = `${key}:${ip}`;
    const t = Date.now();
    let b = buckets.get(k);
    if (!b || b.reset < t) { b = { count: 0, reset: t + windowMs }; buckets.set(k, b); }
    b.count += 1;
    if (b.count > limit) {
      res.setHeader('Retry-After', Math.ceil((b.reset - t) / 1000));
      return res.status(429).json({ error: 'Too many attempts. Try again shortly.' });
    }
    next();
  };
}
setInterval(() => {
  const t = Date.now();
  for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k);
}, 60_000).unref();

// ---- Admin session ----
const ADMIN_COOKIE = 'rv_admin';
function adminLogin(user, pass) {
  const { user: U, pass: P } = config.admin;
  if (!U || !P) return false;
  const okU = safeEqual(user || '', U);
  const okP = safeEqual(pass || '', P);
  return okU && okP;
}
function issueAdminSession(res) {
  const token = sign({ adm: 1, exp: Date.now() + 1000 * 60 * 60 * 12 });
  // Strict: the cookie is never sent on cross-site requests (CSRF defence).
  setCookie(res, ADMIN_COOKIE, token, { maxAge: 60 * 60 * 12, sameSite: 'Strict' });
}
function isAdmin(req) {
  const p = verify(parseCookies(req)[ADMIN_COOKIE]);
  return !!(p && p.adm);
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) {
    if (req.path.includes('/api/')) return res.status(401).json({ error: 'Not signed in' });
    return res.redirect('/admin/reveal/login');
  }
  // Second CSRF layer: state-changing API calls must carry a header that a
  // cross-site form cannot set.
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-reveal') !== '1') {
    return res.status(403).json({ error: 'Missing request header' });
  }
  next();
}

// ---- Collection access sessions ----
function collectionCookieName(id) { return `rv_c_${id}`; }
// role: 'host' (the client's own link) or 'guest' (the shareable guest link).
// Each role has its own version counter so the two links revoke separately.
function grantCollection(res, collection, role = 'host', days = 30) {
  const v = role === 'guest' ? collection.guest_version : collection.session_version;
  const token = sign({ c: collection.id, v, r: role, exp: Date.now() + days * 864e5 });
  setCookie(res, collectionCookieName(collection.id), token, { maxAge: days * 86400, path: '/reveal' });
}
// Returns 'host', 'guest' or null.
function collectionRole(req, collection) {
  const p = verify(parseCookies(req)[collectionCookieName(collection.id)]);
  if (!p || p.c !== collection.id) return null;
  if (p.r === 'guest') {
    const g = collection.settings.guest || {};
    return g.enabled && collection.guest_token && p.v === collection.guest_version ? 'guest' : null;
  }
  return p.v === collection.session_version ? 'host' : null;
}
function hasCollectionSession(req, collection) { return !!collectionRole(req, collection); }

// Reversible encryption for values the photographer needs to read back
// (the collection PIN, printed on QR cards and emails).
function encrypt(plain) {
  const key = crypto.createHash('sha256').update('enc|' + config.secret).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const out = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), out].map((b) => b.toString('base64url')).join('.');
}
function decrypt(blob) {
  try {
    const [iv, tag, data] = String(blob).split('.').map((s) => Buffer.from(s, 'base64url'));
    const key = crypto.createHash('sha256').update('enc|' + config.secret).digest();
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return null; }
}

module.exports = {
  encrypt, decrypt,
  randomToken, randomId, hmac, sign, verify, safeEqual,
  hashSecret, checkSecret, parseCookies, setCookie, visitorId, readVisitorId,
  rateLimit, adminLogin, issueAdminSession, isAdmin, requireAdmin, ADMIN_COOKIE,
  grantCollection, hasCollectionSession, collectionRole,
};
