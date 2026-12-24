'use strict';
// Purchase requests for collections that are for sale (settings.sale).
// Flow: visitor picks photos -> request with a payment reference (V-123456)
// -> photographer receives payment (bank transfer, Aur) and marks it paid in
// admin -> the buyer's private page /reveal/order/<token> shows the clean
// files for download. Nothing is charged online.
const crypto = require('crypto');
const { db, now } = require('./db');
const sec = require('./security');

const saleOn = (c) => !!(c && c.settings.sale && c.settings.sale.enabled);
const priceOf = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : null; };

// Price for n photos out of `available`. Buying enough that the per-photo
// total reaches the "all photos" price gets every photo for that price.
function quote(c, n, available) {
  const s = c.settings.sale || {};
  const each = priceOf(s.price);
  const all = priceOf(s.allPrice);
  if (all && (n >= available || (each && each * n >= all))) return { all: true, total: all, each };
  return { all: false, total: each ? each * n : null, each };
}

function newCode() {
  const q = db.prepare('SELECT 1 FROM orders WHERE code = ?');
  for (;;) {
    const code = `V-${crypto.randomInt(100000, 1000000)}`;
    if (!q.get(code)) return code;
  }
}

function hydrate(row) {
  if (!row) return null;
  return { ...row, photo_ids: JSON.parse(row.photo_ids || '[]') };
}

function create(c, { visitor, name, email, phone, note, photoIds, available }) {
  const q = quote(c, photoIds.length, available.length);
  const ids = q.all ? available : photoIds;
  const row = {
    id: sec.randomId(),
    collection_id: c.id,
    code: newCode(),
    token: sec.randomToken(24),
    visitor: visitor || null,
    name, email: email || null, phone: phone || null, note: note || null,
    photo_ids: JSON.stringify(ids),
    price_each: q.each,
    total: q.total,
    created_at: now(),
  };
  db.prepare(`INSERT INTO orders (id, collection_id, code, token, visitor, name, email, phone, note, photo_ids, price_each, total, created_at)
    VALUES (:id, :collection_id, :code, :token, :visitor, :name, :email, :phone, :note, :photo_ids, :price_each, :total, :created_at)`).run(row);
  return get(row.id);
}

const get = (id) => hydrate(db.prepare('SELECT * FROM orders WHERE id = ?').get(id));
const byToken = (token) => (typeof token === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(token)
  ? hydrate(db.prepare('SELECT * FROM orders WHERE token = ?').get(token)) : null);
const forCollection = (cid) => db.prepare('SELECT * FROM orders WHERE collection_id = ? ORDER BY created_at DESC').all(cid).map(hydrate);
const forVisitor = (cid, visitor) => (visitor
  ? db.prepare("SELECT * FROM orders WHERE collection_id = ? AND visitor = ? AND status != 'cancelled' ORDER BY created_at DESC").all(cid, visitor).map(hydrate)
  : []);

function setStatus(id, status) {
  if (!['requested', 'paid', 'cancelled'].includes(status)) throw new Error('Bad status');
  db.prepare('UPDATE orders SET status = ?, paid_at = ? WHERE id = ?').run(status, status === 'paid' ? now() : null, id);
  return get(id);
}
const remove = (id) => db.prepare('DELETE FROM orders WHERE id = ?').run(id);

module.exports = { saleOn, quote, create, get, byToken, forCollection, forVisitor, setStatus, remove, priceOf };
