'use strict';
// Remove GPS location from an uploaded original without touching the pixels.
//
// JPEG (what Lightroom exports): the EXIF GPS IFD is overwritten with zeros in
// place, which leaves an empty, valid IFD, and GPS fields are cut out of the
// XMP packet. The image data after SOS is copied byte for byte. PNG and WebP
// lose their EXIF chunk and any XMP that holds GPS. TIFF is rewritten
// losslessly without metadata (ICC profile kept).
//
// Returns { buffer, changed }. If GPS is still readable afterwards the caller
// must not keep the file: see verify().
const zlib = require('zlib');
const sharp = require('sharp');
const exifReader = require('exif-reader');

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const XMP_NS = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT = 'http://ns.adobe.com/xmp/extension/\0';

// GPS fields in XMP, as attributes (exif:GPSLatitude="...") or elements.
const XMP_ATTR = /\s(?:exif|exifEX):GPS\w+="[^"]*"/g;
const XMP_ELEM = /<((?:exif|exifEX):GPS\w+)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g;
const hasXmpGps = (s) => /(?:exif|exifEX):GPS/.test(s);
const cleanXmp = (s) => s.replace(XMP_ELEM, '').replace(XMP_ATTR, '');

// TIFF structure inside an EXIF block. Zero the GPS IFD and everything it
// points to. Mutates `t`. Returns true if a GPS IFD was found.
function zeroGpsInTiff(t) {
  if (t.length < 8) return false;
  const le = t.toString('latin1', 0, 2) === 'II';
  if (!le && t.toString('latin1', 0, 2) !== 'MM') return false;
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd0 = u32(4);
  if (ifd0 + 2 > t.length) return false;
  const n = u16(ifd0);
  let found = false;
  for (let i = 0; i < n; i++) {
    const e = ifd0 + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) !== 0x8825) continue;
    const gps = u32(e + 8);
    if (gps + 2 > t.length) continue;
    const gn = u16(gps);
    for (let j = 0; j < gn; j++) {
      const ge = gps + 2 + j * 12;
      if (ge + 12 > t.length) break;
      const size = (TYPE_SIZE[u16(ge + 2)] || 1) * u32(ge + 4);
      if (size > 4) {
        const off = u32(ge + 8);
        if (off < t.length) t.fill(0, off, Math.min(t.length, off + size));
      }
    }
    t.fill(0, gps, Math.min(t.length, gps + 2 + gn * 12 + 4)); // count 0, next 0
    found = true;
  }
  return found;
}

function stripJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const out = [buf.subarray(0, 2)];
  let changed = false;
  let o = 2;
  while (o + 4 <= buf.length) {
    if (buf[o] !== 0xff) return null; // not a marker: leave the file alone
    const marker = buf[o + 1];
    if (marker === 0xff) { o++; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) { out.push(buf.subarray(o)); break; } // SOS / EOI: rest verbatim
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(buf.subarray(o, o + 2)); o += 2; continue; }
    const len = buf.readUInt16BE(o + 2);
    const end = o + 2 + len;
    if (end > buf.length) return null;
    let seg = buf.subarray(o, end);
    if (marker === 0xe1) {
      const payload = seg.subarray(4);
      if (payload.toString('latin1', 0, 6) === 'Exif\0\0') {
        const copy = Buffer.from(seg);
        if (zeroGpsInTiff(copy.subarray(10))) { seg = copy; changed = true; }
      } else if (payload.toString('latin1', 0, XMP_NS.length) === XMP_NS) {
        const xmp = payload.toString('utf8', XMP_NS.length);
        if (hasXmpGps(xmp)) {
          const body = Buffer.concat([Buffer.from(XMP_NS, 'latin1'), Buffer.from(cleanXmp(xmp), 'utf8')]);
          const head = Buffer.from([0xff, 0xe1, 0, 0]);
          head.writeUInt16BE(body.length + 2, 2);
          seg = Buffer.concat([head, body]);
          changed = true;
        }
      } else if (payload.toString('latin1', 0, XMP_EXT.length) === XMP_EXT) {
        // Extended XMP is split and checksummed; drop a piece that mentions GPS.
        if (hasXmpGps(payload.toString('latin1'))) { o = end; changed = true; continue; }
      }
    }
    out.push(seg);
    o = end;
  }
  return { buffer: changed ? Buffer.concat(out) : buf, changed };
}

function pngText(type, data) {
  try {
    let p = data.indexOf(0) + 1;
    if (type === 'tEXt') return data.toString('latin1', p);
    if (type === 'zTXt') return zlib.inflateSync(data.subarray(p + 1)).toString('utf8');
    const compressed = data[p] === 1;
    p += 2;
    p = data.indexOf(0, p) + 1; // language
    p = data.indexOf(0, p) + 1; // translated keyword
    const body = data.subarray(p);
    return (compressed ? zlib.inflateSync(body) : body).toString('utf8');
  } catch { return 'exif:GPS'; } // unreadable: treat as located and drop it
}

function stripPng(buf) {
  if (buf.toString('latin1', 1, 4) !== 'PNG') return null;
  const out = [buf.subarray(0, 8)];
  let changed = false;
  let o = 8;
  while (o + 12 <= buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    const end = o + 12 + len;
    if (end > buf.length) return null;
    if (type === 'eXIf') { changed = true; o = end; continue; }
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      // XMP (or an ImageMagick raw EXIF profile) in a text chunk: drop the
      // chunk when it carries GPS. Dropping PNG XMP costs nothing visible.
      const data = buf.subarray(o + 8, o + 8 + len);
      const kw = data.toString('latin1', 0, Math.max(0, data.indexOf(0)));
      if (/^Raw profile type (exif|APP1)$/i.test(kw)) { changed = true; o = end; continue; }
      if (kw === 'XML:com.adobe.xmp' && hasXmpGps(pngText(type, data))) { changed = true; o = end; continue; }
    }
    out.push(buf.subarray(o, end));
    o = end;
  }
  return { buffer: changed ? Buffer.concat(out) : buf, changed };
}

function stripWebp(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return null;
  const chunks = [];
  let changed = false;
  let o = 12;
  while (o + 8 <= buf.length) {
    const type = buf.toString('latin1', o, o + 4);
    const len = buf.readUInt32LE(o + 4);
    const end = o + 8 + len + (len & 1);
    if (end > buf.length + 1) return null;
    if (type === 'EXIF' || (type === 'XMP ' && hasXmpGps(buf.toString('utf8', o + 8, o + 8 + len)))) { changed = true; o = end; continue; }
    chunks.push(Buffer.from(buf.subarray(o, Math.min(end, buf.length))));
    o = end;
  }
  if (!changed) return { buffer: buf, changed };
  for (const c of chunks) {
    if (c.toString('latin1', 0, 4) === 'VP8X') c[8] &= ~(0x08 | 0x04); // clear EXIF and XMP flags
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.from('RIFF0000WEBP', 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  return { buffer: Buffer.concat([head, body]), changed };
}

async function stripTiff(buf) {
  if (!(await readGps(buf))) return { buffer: buf, changed: false };
  const meta = await sharp(buf).metadata();
  const out = await sharp(buf, { failOn: 'none' }).keepIccProfile()
    .tiff({ compression: 'lzw', predictor: 'horizontal', bitdepth: meta.depth === 'ushort' ? 16 : undefined })
    .toBuffer();
  return { buffer: out, changed: true };
}

// Is a GPS position readable from this file (EXIF or XMP)?
async function readGps(buf) {
  let meta;
  try { meta = await sharp(buf).metadata(); } catch { return false; }
  if (meta.exif) {
    try {
      const g = exifReader(meta.exif).GPSInfo;
      if (g && (g.GPSLatitude || g.GPSLongitude)) return true;
    } catch { /* unreadable EXIF holds nothing we can read either */ }
  }
  if (meta.xmp && /(?:exif|exifEX):GPS(?:Latitude|Longitude)/.test(meta.xmp.toString('utf8'))) return true;
  return false;
}

async function strip(buf) {
  const r = stripJpeg(buf) || stripPng(buf) || stripWebp(buf)
    || (/^(II\*\0|MM\0\*)/.test(buf.toString('latin1', 0, 4)) ? await stripTiff(buf) : null);
  return r || { buffer: buf, changed: false };
}

module.exports = { strip, readGps, _zeroGpsInTiff: zeroGpsInTiff };
