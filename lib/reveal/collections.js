'use strict';
const { db, now, hydrateCollection: hydrateRaw, hydratePhoto } = require('./db');
const { randomId, randomToken, hashSecret, encrypt, decrypt } = require('./security');
const templates = require('./templates');
const layout = require('./layout');

// Stored settings are layered over the template defaults, so collections
// created before a setting existed still get a sensible value.
function hydrateCollection(row) {
  const c = hydrateRaw(row);
  if (!c) return null;
  c.settings = deepMerge(templates.defaultSettings(c.template), c.settings);
  return c;
}

const slugify = (s) => String(s || '')
  .normalize('NFKD')
  .replace(/[ðÐ]/g, 'd').replace(/[þÞ]/g, 'th').replace(/[æÆ]/g, 'ae').replace(/[öÖ]/g, 'o')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'collection';

// Paths under /reveal that a collection slug must never shadow.
const RESERVED = new Set(['api', 'i', 'order', 'portal', 's', 'dev', 'zip', 'static', 'store', 'myndir', 'reveal']);
function uniqueSlug(base, exceptId) {
  let slug = slugify(base);
  let n = 1;
  const q = db.prepare('SELECT id FROM collections WHERE slug = ?');
  if (RESERVED.has(slug)) { n = 2; slug = `${slug}-${n}`; }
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
  const template = templates.typeId(input.template || 'event');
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
  if (input.template) input.template = templates.typeId(input.template);
  if (input.template && input.template !== c.template) {
    // Switching template brings in its categories/defaults, but keeps
    // anything the photographer already entered.
    const fresh = templates.defaultSettings(input.template);
    // The new type brings its look, intro style, categories and Studio
    // templates; access, people and content settings stay.
    const keep = ['gameday', 'property', 'privacy', 'guest', 'proofing', 'sale', 'lang', 'music', 'intro', '_pin', '_guestPin', '_downloadPin', 'deliveredAt', 'deliveredTo'];
    const merged = deepMerge(fresh, Object.fromEntries(keep.filter((k) => c.settings[k] !== undefined).map((k) => [k, c.settings[k]])));
    merged.introOptions = { ...fresh.introOptions, message: c.settings.introOptions && c.settings.introOptions.message != null ? !!c.settings.introOptions.message : null };
    if (c.settings.categories && c.settings.categories.length && photosUseCategories(id)) merged.categories = c.settings.categories;
    sets.push('settings = :settings');
    params.settings = JSON.stringify(deepMerge(merged, input.settings || {}));
  } else if (input.settings) {
    sets.push('settings = :settings');
    params.settings = JSON.stringify(deepMerge(c.settings, input.settings));
  }
  // Family and children's photographs are never public.
  if (params.settings && (input.template || c.template) === 'family') {
    const st = JSON.parse(params.settings);
    if (st.privacy && st.privacy.access === 'public') { st.privacy.access = 'link'; params.settings = JSON.stringify(st); }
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
  // Guest PIN and download PIN: hash for checking, encrypted copy for display.
  const secretSetting = (inputKey, path, hashKey, encKey) => {
    if (input[inputKey] === undefined) return;
    const cur = sets.includes('settings = :settings') ? JSON.parse(params.settings) : JSON.parse(JSON.stringify(c.settings));
    const v = input[inputKey] ? String(input[inputKey]).trim() : null;
    const target = path ? (cur[path] = cur[path] || {}) : cur;
    target[hashKey] = v ? hashSecret(v) : null;
    cur[encKey] = v ? encrypt(v) : null;
    if (!sets.includes('settings = :settings')) sets.push('settings = :settings');
    params.settings = JSON.stringify(cur);
  };
  secretSetting('guestPin', 'guest', 'pinHash', '_guestPin');
  secretSetting('downloadPin', 'privacy', 'downloadPinHash', '_downloadPin');

  // First time guest access is switched on, mint its link.
  const nextSettings = sets.includes('settings = :settings') ? JSON.parse(params.settings) : c.settings;
  if (nextSettings.guest && nextSettings.guest.enabled && !c.guest_token) {
    sets.push('guest_token = :guest_token');
    params.guest_token = randomToken(12);
  }

  sets.push('updated_at = :updated_at');
  db.prepare(`UPDATE collections SET ${sets.join(', ')} WHERE id = :id`).run(params);
  return get(id);
}

// Revoke only the guest link (and every guest session).
function rotateGuest(id) {
  db.prepare('UPDATE collections SET guest_token = ?, guest_version = guest_version + 1, updated_at = ? WHERE id = ?')
    .run(randomToken(12), now(), id);
  return get(id);
}

// Permissions for a role. Guests get their own, narrower set; branding
// choices follow the main collection.
function permsFor(c, role) {
  const p = basePerms(c, role);
  // For sale: nothing clean leaves the collection. Clean files only come
  // through a paid order's own page (orders.js).
  if (c.settings.sale && c.settings.sale.enabled) {
    return { ...p, download: false, downloadOriginal: false, zip: false, formats: [], social: false };
  }
  return p;
}
// Previews are watermarked when the photographer asks for it, and always
// when the collection is for sale.
function watermarkOn(c) {
  return !!(c && ((c.settings.privacy && c.settings.privacy.watermark) || (c.settings.sale && c.settings.sale.enabled)));
}
function basePerms(c, role) {
  const host = c.settings.permissions;
  if (role !== 'guest') return host;
  const g = c.settings.guestPermissions || {};
  return {
    ...g,
    downloadOriginal: !!g.downloadOriginal && !!host.downloadOriginal,
    zip: !!g.zip && !!host.zip,
    formats: (g.formats || []).filter((f) => (host.formats || []).includes(f)),
    download: !!g.download && !!host.download,
    share: !!g.share && !!host.share,
    social: !!g.social && !!host.social,
    socialTemplates: (g.socialTemplates || []).filter((t) => (host.socialTemplates || []).includes(t)),
    branding: host.branding,
  };
}

function photosUseCategories(id) {
  return !!db.prepare("SELECT 1 FROM photos WHERE collection_id = ? AND category IS NOT NULL AND category != '' LIMIT 1").get(id);
}

function setStatus(id, status) {
  // Publishing sets the default expiry (see retention.js) if none is set.
  const extra = status === 'published'
    ? ', published_at = COALESCE(published_at, :t), expires_at = COALESCE(expires_at, COALESCE(published_at, :t) + :keep)' : '';
  const params = { id, status, t: now() };
  if (extra) params.keep = require('./retention').cfg().retentionDays * 86400000;
  db.prepare(`UPDATE collections SET status = :status, updated_at = :t${extra} WHERE id = :id`).run(params);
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
  if (!manual.reveal) next.reveal = layout.pickRevealFrames(ps, 9);
  if (!manual.story) next.story = layout.suggestStory(ps, { categories: c.settings.categories, chapters: t.chapters });
  next.generated_at = now();
  db.prepare('UPDATE collections SET design = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now(), id);
  return get(id);
}

// Collections from before the six types: move them over once, at start-up.
function migrateLegacyTypes() {
  const rows = db.prepare(`SELECT id, template, settings FROM collections WHERE template IN (${Object.keys(templates.LEGACY).map(() => '?').join(',')})`).all(...Object.keys(templates.LEGACY));
  for (const row of rows) {
    const type = templates.typeId(row.template);
    const st = JSON.parse(row.settings || '{}');
    const valid = (list) => (list || []).filter((x) => templates.catalog.TEMPLATES[x]);
    if (st.permissions) st.permissions.socialTemplates = valid(st.permissions.socialTemplates).length ? valid(st.permissions.socialTemplates) : [...templates.catalog.DEFAULTS[type]];
    if (st.guestPermissions) st.guestPermissions.socialTemplates = valid(st.guestPermissions.socialTemplates).length ? valid(st.guestPermissions.socialTemplates) : [...templates.catalog.DEFAULTS[type]];
    delete st.theme;
    db.prepare('UPDATE collections SET template = ?, settings = ? WHERE id = ?').run(type, JSON.stringify(st), row.id);
  }
  if (rows.length) console.log(`[reveal] moved ${rows.length} collection(s) to the new collection types`);
}
migrateLegacyTypes();

function readPin(c, which = '_pin') {
  return c && c.settings && c.settings[which] ? decrypt(c.settings[which]) : null;
}

function isExpired(c) {
  return !!(c.expires_at && c.expires_at < now());
}

function stats(collectionId) {
  const q = (sql, ...a) => db.prepare(sql).get(collectionId, ...a);
  const visits = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'visit'").n;
  const guestVisits = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'visit' AND role = 'guest'").n;
  const selectionsCount = q('SELECT COUNT(*) n FROM selections WHERE collection_id = ?').n;
  const downloads = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type IN ('download','social')").n;
  const zips = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'zip'").n;
  const shares = q("SELECT COUNT(*) n FROM events WHERE collection_id = ? AND type = 'share'").n;
  const last = q("SELECT MAX(created_at) t FROM events WHERE collection_id = ? AND type = 'visit'").t;
  const storage = q('SELECT COALESCE(SUM(bytes),0) o, COALESCE(SUM(derivative_bytes),0) d FROM photos WHERE collection_id = ?');
  const topDownloads = db.prepare(`SELECT photo_id, COUNT(*) n FROM events WHERE collection_id = ? AND type IN ('download','social') AND photo_id IS NOT NULL GROUP BY photo_id ORDER BY n DESC LIMIT 8`).all(collectionId);
  const topFavourites = db.prepare('SELECT photo_id, COUNT(*) n FROM favourites WHERE collection_id = ? GROUP BY photo_id ORDER BY n DESC LIMIT 8').all(collectionId);
  const byDay = db.prepare(`SELECT strftime('%Y-%m-%d', created_at/1000, 'unixepoch') d, COUNT(*) n FROM events WHERE collection_id = ? AND type = 'visit' GROUP BY d ORDER BY d DESC LIMIT 30`).all(collectionId);
  return { visits, guestVisits, selections: selectionsCount, downloads, zips, shares, last, storage: { originals: storage.o, derivatives: storage.d }, topDownloads, topFavourites, byDay };
}

// Anonymous counts only: no visitor id, IP or user agent is stored with an event.
function logEvent(collectionId, type, { photoId = null, role = null } = {}) {
  db.prepare('INSERT INTO events (collection_id, type, photo_id, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(collectionId, type, photoId, role, now());
}

// ---- Proofing selections ----
function hydrateSelection(r) { return r ? { ...r, photo_ids: JSON.parse(r.photo_ids || '[]') } : null; }
function selectionFor(collectionId, visitor) {
  return hydrateSelection(db.prepare('SELECT * FROM selections WHERE collection_id = ? AND visitor = ?').get(collectionId, visitor));
}
function selections(collectionId) {
  return db.prepare('SELECT * FROM selections WHERE collection_id = ? ORDER BY submitted_at DESC').all(collectionId).map(hydrateSelection);
}
function selection(id) { return hydrateSelection(db.prepare('SELECT * FROM selections WHERE id = ?').get(id)); }
function submitSelection(collectionId, visitor, { name, email, note, photoIds }) {
  const existing = selectionFor(collectionId, visitor);
  if (existing) {
    db.prepare('UPDATE selections SET name = ?, email = ?, note = ?, photo_ids = ?, versions = versions + 1, submitted_at = ? WHERE id = ?')
      .run(name, email || null, note || null, JSON.stringify(photoIds), now(), existing.id);
    return selection(existing.id);
  }
  const id = randomId();
  db.prepare('INSERT INTO selections (id, collection_id, visitor, name, email, note, photo_ids, submitted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, collectionId, visitor, name, email || null, note || null, JSON.stringify(photoIds), now(), now());
  return selection(id);
}
function setSelectionStatus(id, status) {
  db.prepare('UPDATE selections SET status = ? WHERE id = ?').run(status, id);
  return selection(id);
}

module.exports = {
  slugify, create, get, getBySlug, list, update, setStatus, rotateAccess, rotateGuest, permsFor, watermarkOn, duplicate, remove,
  selectionFor, selections, selection, submitSelection, setSelectionStatus,
  photos, photo, addPhoto, updatePhoto, reorder, touch, autoDesign, isExpired, readPin, stats, logEvent,
};
