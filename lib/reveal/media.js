'use strict';
const sharp = require('sharp');
const { ZipArchive } = require('archiver');
const path = require('path');
const storage = require('./storage');
const config = require('./config');
const templates = require('./templates');

const SIZE_NAMES = ['thumb', 'md', 'lg', 'xl'];

function derivativeKey(photo, size, watermark) {
  const d = photo.derivatives || {};
  if (!SIZE_NAMES.includes(size)) size = 'md';
  if (watermark && size !== 'thumb' && d[`${size}_wm`]) return d[`${size}_wm`];
  if (watermark && size !== 'thumb') return d.thumb; // never leak a clean large preview
  return d[size];
}

function downloadName(photo, suffix, ext) {
  const stem = path.parse(photo.filename).name.replace(/[^\w.\-]+/g, '_');
  return `${stem}${suffix ? '_' + suffix : ''}${ext}`;
}

// Crop from the ORIGINAL into a new JPEG. The stored original is read-only.
// crop: normalised {x,y,w,h} in 0..1 relative to the auto-oriented image.
async function renderCrop(photo, { crop, width, height, mono = false, quality = 90, watermark = false }) {
  const original = await storage.get(photo.storage_key);
  const img = sharp(original, { failOn: 'none' }).rotate();
  const W = photo.width, H = photo.height;
  let left, top, cw, ch;
  if (crop) {
    left = Math.round(clamp(crop.x, 0, 1) * W);
    top = Math.round(clamp(crop.y, 0, 1) * H);
    cw = Math.round(clamp(crop.w, 0.01, 1) * W);
    ch = Math.round(clamp(crop.h, 0.01, 1) * H);
    cw = Math.min(cw, W - left); ch = Math.min(ch, H - top);
  } else {
    // Centred crop to the target ratio
    const r = width / height;
    if (W / H > r) { ch = H; cw = Math.round(H * r); } else { cw = W; ch = Math.round(W / r); }
    left = Math.round((W - cw) / 2); top = Math.round((H - ch) / 2);
  }
  let p = img.extract({ left, top, width: cw, height: ch })
    .resize(width, height, { fit: 'cover', kernel: 'lanczos3' })
    .toColourspace('srgb');
  if (mono) p = p.grayscale();
  if (watermark) p = sharp(await p.toBuffer()).composite([{ input: require('./watermark').watermarkSvg(width, height) }]);
  return p.jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));

// Streams a ZIP. JPEGs do not compress, so entries are STORED: no CPU cost
// and the archive starts downloading immediately. archiver switches to ZIP64
// automatically past 4 GB.
function streamZip(res, photos, { format = 'original', filename = 'VALTHR.zip' }) {
  res.setHeader('Content-Type', 'application/zip');
  res.attachment(filename);
  res.setHeader('Cache-Control', 'no-store');
  const zip = new ZipArchive({ store: true });
  zip.on('warning', (e) => console.warn('[reveal] zip warning', e.message));
  zip.on('error', (e) => { console.error('[reveal] zip error', e); res.destroy(e); });
  zip.pipe(res);
  const used = new Set();
  for (const p of photos) {
    const key = format === 'web' ? p.derivatives.web : p.storage_key;
    if (!key) continue;
    let name = format === 'web' ? downloadName(p, 'web', '.jpg') : p.filename;
    while (used.has(name)) name = '_' + name;
    used.add(name);
    zip.append(storage.stream(key), { name, date: p.taken_at ? new Date(p.taken_at) : new Date() });
  }
  zip.finalize();
  return zip;
}

function allowedFormats(c, role = 'host') {
  const perms = require('./collections').permsFor(c, role);
  if (!perms.download) return [];
  return (perms.formats || templates.get(c.template).downloads).filter((f) => f !== 'original' || perms.downloadOriginal);
}

module.exports = { derivativeKey, downloadName, renderCrop, streamZip, allowedFormats, SIZE_NAMES, config };
