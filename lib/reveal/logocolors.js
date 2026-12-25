'use strict';
// Team colours from a logo. Used when a sport collection gets a home logo:
// the logo's main colour becomes the home team colour and the collection's
// theme (background, text, accent) is built from it, with readable contrast.
//
// Transparent pixels are ignored. Logos on a solid background (a white square
// around the crest, say) are handled by treating the colour along the image
// border as background when most of the border shares it.

const sharp = require('sharp');

const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const parse = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))));
  return hex(f(0), f(8), f(4));
}
function luminance(h) {
  const [r, g, b] = parse(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const HUE_BINS = 24; // 15° each
const isNeutral = (s, l) => s < 0.2 || l < 0.09 || l > 0.94;

// Returns { primary, secondary, light, theme: { bg, ink, accent } }.
// primary is null for a logo with no real colour (black and white crests).
async function paletteFromLogo(buf) {
  const { data, info } = await sharp(buf, { density: 150 }).ensureAlpha()
    .resize(96, 96, { fit: 'inside', withoutEnlargement: false }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const at = (x, y) => (y * W + x) * 4;

  // Background: the most common colour along the border, if it covers most of it.
  const border = new Map();
  let borderN = 0;
  const q = (i) => `${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`;
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) { const i = at(x, y); if (data[i + 3] >= 160) { border.set(q(i), (border.get(q(i)) || 0) + 1); } borderN++; }
  for (let y = 1; y < H - 1; y++) for (const x of [0, W - 1]) { const i = at(x, y); if (data[i + 3] >= 160) { border.set(q(i), (border.get(q(i)) || 0) + 1); } borderN++; }
  let bgKey = null;
  for (const [k, n] of border) if (n / borderN > 0.6) bgKey = k;
  const nearBg = (i) => {
    if (!bgKey) return false;
    const [r, g, b] = bgKey.split(',').map((v) => v * 16 + 8);
    return Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 60;
  };

  const bins = Array.from({ length: HUE_BINS }, () => ({ n: 0, sub: [0, 1, 2].map(() => ({ n: 0, r: 0, g: 0, b: 0 })) }));
  let opaque = 0, lightN = 0, darkN = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 160 || nearBg(i)) continue;
    opaque++;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (isNeutral(s, l)) { if (l >= 0.5) lightN++; else darkN++; continue; }
    const bin = bins[Math.floor(h / (360 / HUE_BINS)) % HUE_BINS];
    const sub = bin.sub[l < 0.35 ? 0 : l < 0.65 ? 1 : 2];
    bin.n++; sub.n++; sub.r += data[i]; sub.g += data[i + 1]; sub.b += data[i + 2];
  }
  if (!opaque) return null;

  // Neighbouring hue bins belong to one colour: score each bin with its neighbours.
  const score = (k) => bins[k].n + 0.5 * (bins[(k + 1) % HUE_BINS].n + bins[(k + HUE_BINS - 1) % HUE_BINS].n);
  const colourOf = (k) => {
    const sub = bins[k].sub.reduce((a, b) => (b.n > a.n ? b : a));
    return hex(sub.r / sub.n, sub.g / sub.n, sub.b / sub.n);
  };
  const order = bins.map((_, k) => k).filter((k) => bins[k].n).sort((a, b) => score(b) - score(a));
  const chromatic = bins.reduce((a, b) => a + b.n, 0);
  const light = lightN >= darkN ? '#ffffff' : '#111111';

  let primary = null, secondary = null;
  if (order.length && chromatic / opaque >= 0.04) {
    const p = order[0];
    primary = colourOf(p);
    const dist = (k) => Math.min(Math.abs(k - p), HUE_BINS - Math.abs(k - p));
    // A second colour: a different hue, or a near hue that is much lighter or
    // darker (navy and sky blue).
    const pl = rgbToHsl(...parse(primary))[2];
    const s = order.find((k) => {
      if (k === p || bins[k].n < bins[p].n * 0.15) return false;
      return dist(k) >= 3 || Math.abs(rgbToHsl(...parse(colourOf(k)))[2] - pl) > 0.25;
    });
    if (s != null) secondary = colourOf(s);
  }
  return { primary, secondary, light, theme: themeFrom(primary, secondary) };
}

// A dark, readable theme in the team's colours.
function themeFrom(primary, secondary) {
  const ink = '#f6f5f1';
  if (!primary) return { bg: '#111111', ink, accent: '#ffffff' };
  const [h, s, l] = rgbToHsl(...parse(primary));
  let bg, accent;
  if (luminance(primary) > 0.3) {
    // Bright colours (yellow, orange, sky blue) make loud backgrounds: keep the
    // page near-black and let the colour carry the accents.
    bg = hslToHex(h, Math.min(s, 0.25), 0.08);
    accent = primary;
  } else {
    bg = l <= 0.2 ? primary : hslToHex(h, Math.min(s, 0.8), 0.17);
    accent = secondary && contrast(secondary, bg) >= 3 ? secondary : null;
    if (!accent) {
      // Lighten the team colour until it stands out on the background.
      for (let L = Math.max(l, 0.45); L <= 0.9 && !accent; L += 0.05) {
        const c = hslToHex(h, Math.min(s, 0.85), L);
        if (contrast(c, bg) >= 3) accent = c;
      }
      accent = accent || '#ffffff';
    }
  }
  if (contrast(ink, bg) < 7) bg = hslToHex(h, Math.min(s, 0.6), 0.1);
  return { bg, ink, accent };
}

module.exports = { paletteFromLogo, themeFrom, contrast };
