'use strict';
// Automatic deletion. Every published collection has an expiry date (12
// months after publishing unless the photographer sets one). When it passes,
// the link shows a closed page; after a grace period the collection, its
// photos in storage, selections, favourites and statistics are deleted.
// Drafts nobody has touched for a year are deleted too.
//
// REVEAL_RETENTION_DAYS (365), REVEAL_DELETE_GRACE_DAYS (30),
// REVEAL_DRAFT_DAYS (365). REVEAL_AUTO_DELETE=off disables deletion only.
const { db, now } = require('./db');

const DAY = 86400000;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const cfg = () => ({
  retentionDays: num(process.env.REVEAL_RETENTION_DAYS, 365),
  graceDays: num(process.env.REVEAL_DELETE_GRACE_DAYS, 30),
  draftDays: num(process.env.REVEAL_DRAFT_DAYS, 365),
  enabled: process.env.REVEAL_AUTO_DELETE !== 'off',
});

// Expiry for a collection that has none: retention days after publishing.
function defaultExpiry(c) {
  if (!c || c.status === 'draft' || !c.published_at) return null;
  return c.published_at + cfg().retentionDays * DAY;
}

// When the collection will be deleted, or null if never (auto-delete off).
function deleteAt(c) {
  const k = cfg();
  if (!k.enabled || !c) return null;
  if (c.expires_at) return c.expires_at + k.graceDays * DAY;
  if (c.status === 'draft') return (c.updated_at || c.created_at) + k.draftDays * DAY;
  const d = defaultExpiry(c);
  return d ? d + k.graceDays * DAY : null;
}

function sweep(enqueue) {
  const k = cfg();
  const t = now();
  // Published or archived collections without an expiry get the default.
  db.prepare(`UPDATE collections SET expires_at = COALESCE(published_at, created_at) + ?
    WHERE expires_at IS NULL AND status != 'draft'`).run(k.retentionDays * DAY);

  db.prepare('DELETE FROM email_codes WHERE expires_at < ?').run(t);
  db.prepare("DELETE FROM jobs WHERE status = 'done' AND updated_at < ?").run(t - 30 * DAY);
  if (!k.enabled) return { deleted: [] };

  const due = db.prepare(`SELECT id, slug FROM collections
    WHERE (expires_at IS NOT NULL AND expires_at + ? < ?)
       OR (status = 'draft' AND expires_at IS NULL AND updated_at + ? < ?)`)
    .all(k.graceDays * DAY, t, k.draftDays * DAY, t);
  for (const c of due) {
    enqueue('delete', { prefix: `c/${c.id}/` });
    db.prepare('DELETE FROM collections WHERE id = ?').run(c.id); // rows cascade
    console.log(`[reveal] retention: deleted collection ${c.slug}`);
  }
  return { deleted: due.map((c) => c.slug) };
}

module.exports = { sweep, deleteAt, defaultExpiry, cfg, DAY };
