'use strict';
const { db, now, hydrateCollection, hydratePhoto } = require('./db');
const { randomId, randomToken, hashSecret, encrypt, decrypt } = require('./security');
const templates = require('./templates');
const layout = require('./layout');

const slugify = (s) => String(s || '')
  .normalize('NFKD')
  .replace(/[ðÐ]/g, 'd').replace(/[þÞ]/g, 'th').replace(/[æÆ]/g, 'ae').replace(/[öÖ]/g, 'o')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'collection';

function uniqueSlug(base, exceptId) {
  let slug = slugify(base);
  let n = 1;
  const q = db.prepare('SELECT id FROM collections WHERE slug = ?');
  while (true) {
    const row = q.get(slug);
    if (!row || row.id === exceptId) return slug;
    n += 1;
    slug = `${slugify(base)}-${n}`;
  }
}

function deepMerge(a, b) {
  if (Array.isArray(b) || typeof b !== 'object' || b === null) return b;
  const out = { ...(a || {}) };
  for (const k of Object.keys(b)) out[k] = deepMerge(out[k], b[k]);
  return out;
}

const EDITABLE = ['title', 'subtitle', 'client_name', 'client_email', 'client_phone', 'event_name', 'location', 'event_date', 'message', 'template', 'expires_at'];

function create(input) {
  const t = now();
  const id = randomId();
  const template = templates.TEMPLATES[input.template] ? input.template : 'gameday';
  const title = (input.title || input.event_name || 'Untitled collection').trim();
  const row = {
    id,
    slug: uniqueSlug(input.slug || title),
    access_token: randomToken(12),
    template,
    title,
    settings: JSON.stringify(templates.defaultSettings(template)),
    design: JSON.stringify({ manual: {} }),
    created_at: t,
    updated_at: t,
  };
  db.prepare(`INSERT INTO collections (id, slug, access_token, template, title, settings, design, created_at, updated_at)
    VALUES (:id, :slug, :access_token, :template, :title, :settings, :design, :created_at, :updated_at)`).run(row);
  if (Object.keys(input).length) update(id, input);
  return get(id);
}

function get(id) {
  return hydrateCollection(db.prepare('SELECT * FROM collections WHERE id = ?').get(id));
}
function getBySlug(slug) {
  return hydrateCollection(db.prepare('SELECT * FROM collections WHERE slug = ?').get(slug));
}

function list({ includeArchived = false } = {}) {
  const rows = db.prepare(`
    SELECT c.*, 
      (SELECT COUNT(*) FROM photos p WHERE p.collection_id = c.id) AS photo_count,
      (SELECT COALESCE(SUM(bytes + derivative_bytes),0) FROM photos p WHERE p.collection_id = c.id) AS bytes,
      (SELECT COUNT(*) FROM events e WHERE e.collection_id = c.id AND e.type = 'visit') AS visits
    FROM collections c ${includeArchived ? '' : "WHERE c.status != 'archived'"}
    ORDER BY c.updated_at DESC`).all();
  return rows.map(hydrateCollection);
}

function update(id, input) {
  const c = get(id);
  if (!c) return null;
  const sets = [];
  const params = { id, updated_at: now() };
  for (const k of EDITABLE) {
    if (input[k] !== undefined) { sets.push(`${k} = :${k}`); params[k] = input[k] === '' ? null : input[k]; }
  }
  if (input.template && input.template !== c.template && templates.TEMPLATES[input.template]) {
    // Switching template brings in its categories/defaults, but keeps
    // anything the photographer already entered.
    const fresh = templates.defaultSettings(input.template);
    const merged = deepMerge(fresh, { gameday: c.settings.gameday, property: c.settings.property, privacy: c.settings.privacy });
    if (c.settings.categories && c.settings.categories.length && photosUseCategories(id)) merged.categories = c.settings.categories;
    sets.push('settings = :settings');
    params.settings = JSON.stringify(deepMerge(merged, input.settings || {}));
  } else if (input.settings) {
    sets.push('settings = :settings');
    params.settings = JSON.stringify(deepMerge(c.settings, input.settings));
  }
  if (input.design) {
    const manual = { ...(c.design.manual || {}) };
    for (const k of Object.keys(input.design)) if (k !== 'manual') manual[k] = true;
    sets.push('design = :design');
    params.design = JSON.stringify({ ...c.design, ...input.design, manual });
  }
  if (input.slug !== undefined && input.slug !== c.slug) {
    sets.push('slug = :slug');
    params.slug = uniqueSlug(input.slug || c.title, id);
  }
  if (input.pin !== undefined) {
    sets.push('pin_hash = :pin_hash');
    params.pin_hash = input.pin ? hashSecret(String(input.pin)) : null;
    // Readable copy (encrypted) so the PIN can go on the email and QR card.
    const cur = sets.includes('settings = :settings') ? JSON.parse(params.settings) : { ...c.settings };
    cur._pin = input.pin ? encrypt(String(input.pin)) : null;
    if (!sets.includes('settings = :settings')) sets.push('settings = :settings');
    params.settings = JSON.stringify(cur);
  }
  sets.push('updated_at = :updated_at');
  db.prepare(`UPDATE collections SET ${sets.join(', ')} WHERE id = :id`).run(params);
  return get(id);
}

function photosUseCategories(id) {
  return !!db.prepare("SELECT 1 FROM photos WHERE collection_id = ? AND category IS NOT NULL AND category != '' LIMIT 1").get(id);
}

function setStatus(id, status) {
  const extra = status === 'published' ? ', published_at = COALESCE(published_at, :t)' : '';
  db.prepare(`UPDATE collections SET status = :status, updated_at = :t${extra} WHERE id = :id`).run({ id, status, t: now() });
  return get(id);
}

// Revoke every existing link and session at once.
function rotateAccess(id) {
  db.prepare('UPDATE collections SET access_token = ?, session_version = session_version + 1, updated_at = ? WHERE id = ?')
    .run(randomToken(12), now(), id);
  return get(id);
}

function duplicate(id) {
  const c = get(id);
  if (!c) return null;
  const copy = create({ template: c.template, title: `${c.title} (copy)` });
  db.prepare(`UPDATE collections SET subtitle=?, client_name=?, client_email=?, client_phone=?, event_name=?, location=?, event_date=?, message=?, settings=?, updated_at=? WHERE id=?`)
    .run(c.subtitle, c.client_name, c.client_email, c.client_phone, c.event_name, c.location, c.event_date, c.message, JSON.stringify(c.settings), now(), copy.id);
  // Photos are not copied: a duplicate is a starting point for the next
  // assignment (same client, template, teams and permissions).
  return get(copy.id);
}

function remove(id) {
  db.prepare('DELETE FROM collections WHERE id = ?').run(id);
}

// ---- Photos ----
function photos(collectionId, { readyOnly = false } = {}) {
  const rows = db.prepare(`SELECT * FROM photos WHERE collection_id = ? ${readyOnly ? "AND status = 'ready'" : ''} ORDER BY position, created_at`).all(collectionId);
  return rows.map(hydratePhoto);
}
function photo(id) {
  return hydratePhoto(db.prepare('SELECT * FROM photos WHERE id = ?').get(id));
}
function addPhoto({ collectionId, filename, bytes, mime, storageKey, id }) {
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM photos WHERE collection_id = ?').get(collectionId).p;
  db.prepare(`INSERT INTO photos (id, collection_id, filename, storage_key, bytes, mime, position, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading', ?)`).run(id, collectionId, filename, storageKey, bytes || 0, mime || 'image/jpeg', pos, now());
  return photo(id);
}
function updatePhoto(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return photo(id);
  const params = { id };
  const sets = keys.map((k) => {
    const v = fields[k];
    params[k] = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
    return `${k} = :${k}`;
  });
  db.prepare(`UPDATE photos SET ${sets.join(', ')} WHERE id = :id`).run(params);
  return photo(id);
}
function reorder(collectionId, ids) {
  const stmt = db.prepare('UPDATE photos SET position = ? WHERE id = ? AND collection_id = ?');
  db.exec('BEGIN');
  try { ids.forEach((pid, i) => stmt.run(i, pid, collectionId)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function touch(id) {
  db.prepare('UPDATE collections SET updated_at = ? WHERE id = ?').run(now(), id);
}

// Regenerate automatic design, keeping anything set by hand.
function autoDesign(id) {
  const c = get(id);
  if (!c) return null;
  const ps = photos(id, { readyOnly: true });
  const manual = c.design.manual || {};
  const t = templates.get(c.template);
  const next = { ...c.design };
  if (!manual.cover || !ps.find((p) => p.id === next.cover)) next.cover = layout.pickCover(ps);
  if (!manual.reveal) next.reveal = layout.pickRevealFrames(ps, 7);
  if (!manual.story) next.story = layout.suggestStory(ps, { categories: c.settings.categories, chapters: t.chapters });
  next.generated_at = now();
  db.prepare('UPDATE collections SET design = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now(), id);
  return get(id);
}

function readPin(c) {
  return c && c.settings && c.settings._pin ? decrypt(c.settings._pin) : null;
}

function isExpired(c) {
  return !!(c.expires_at && c.expires_at < now());
}

function stats(collectionId) {
  const q = (sql, ...a) => db.prepare(sql).get(collectionId, ...a);
  const visits = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'visit'").n;
  const unique = q("SELECT COUNT(DISTINCT visitor) n FROM events WHERE collection_id = ? AND type = 'visit'").n;
  const downloads = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type IN ('download','social')").n;
  const zips = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'zip'").n;
  const shares = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'share'").n;
  const last = q("SELECT MAX(created_at) t FROM events WHERE collection_id = ? AND type = 'visit'").t;
  const storage = q('SELECT COALESCE(SUM(bytes),0) o, COALESCE(SUM(derivative_bytes),0) d FROM photos WHERE collection_id = ?');
  const topDownloads = db.prepare(`SELECT photo_id, COUNT(*) n FROM events WHERE collection_id = ? AND type IN ('download','social') AND photo_id IS NOT NULL GROUP BY photo_id ORDER BY n DESC LIMIT 8`).all(collectionId);
  const topFavourites = db.prepare('SELECT photo_id, COUNT(*) n FROM favourites WHERE collection_id = ? GROUP BY photo_id ORDER BY n DESC LIMIT 8').all(collectionId);
  const byDay = db.prepare(`SELECT strftime('%Y-%m-%d', created_at/1000, 'unixepoch') d, COUNT(*) n FROM events WHERE collection_id = ? AND type = 'visit' GROUP BY d ORDER BY d DESC LIMIT 30`).all(collectionId);
  return { visits, unique, downloads, zips, shares, last, storage: { originals: storage.o, derivatives: storage.d }, topDownloads, topFavourites, byDay };
}

function logEvent(collectionId, type, { photoId = null, visitor = null } = {}) {
  db.prepare('INSERT INTO events (collection_id, type, photo_id, visitor, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(collectionId, type, photoId, visitor, now());
}

module.exports = {
  slugify, create, get, getBySlug, list, update, setStatus, rotateAccess, duplicate, remove,
  photos, photo, addPhoto, updatePhoto, reorder, touch, autoDesign, isExpired, readPin, stats, logEvent,
};
