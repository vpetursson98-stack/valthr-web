'use strict';
// Preview watermark: "VALTHR.COM" repeated diagonally across the whole photograph,
// semi-transparent, so it cannot be cropped away but the photo still reads.
// White text with a faint dark outline stays visible on bright and dark areas.
// The server image installs DejaVu (Dockerfile): Alpine has no fonts, and without
// one the text would not render.
// Used for watermarked previews (jobs.js) and Social Studio crops (media.js).

function watermarkSvg(w, h) {
  const long = Math.max(w, h);
  const size = Math.max(14, Math.round(long * 0.04)); // font size
  const tileW = Math.round(size * 16);                  // one "VALTHR.COM" plus a wide gap
  const tileH = Math.round(size * 5.2);                 // row spacing (two staggered rows per tile)
  const stroke = Math.max(1, size * 0.035).toFixed(1);
  const small = Math.max(10, Math.round(long * 0.014));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs>
    <pattern id="wm" width="${tileW}" height="${tileH}" patternUnits="userSpaceOnUse" patternTransform="rotate(-28)">
      <g font-family="DejaVu Sans, Helvetica, Arial, sans-serif" font-weight="700" font-size="${size}" letter-spacing="${(size * 0.32).toFixed(1)}"
         fill="#ffffff" fill-opacity="0.28" stroke="#000000" stroke-opacity="0.14" stroke-width="${stroke}">
        <text x="0" y="${Math.round(size * 1.1)}">VALTHR.COM</text>
        <text x="${Math.round(tileW / 2)}" y="${Math.round(size * 1.1 + tileH / 2)}">VALTHR.COM</text>
        <text x="${Math.round(-tileW / 2)}" y="${Math.round(size * 1.1 + tileH / 2)}">VALTHR.COM</text>
      </g>
    </pattern>
  </defs>
  <rect width="100%" height="100%" fill="url(#wm)"/>
  <text x="${w - small}" y="${h - small}" text-anchor="end" font-family="DejaVu Sans, Helvetica, Arial, sans-serif" font-weight="700"
        font-size="${small}" letter-spacing="${(small * 0.25).toFixed(1)}" fill="#ffffff" fill-opacity="0.75"
        stroke="#000000" stroke-opacity="0.25" stroke-width="${Math.max(0.5, small * 0.04).toFixed(1)}">PREVIEW · VALTHR.COM</text>
</svg>`);
}

// Bump when the design changes: watermarked previews made with an older
// version are regenerated (jobs.js).
const WM_VERSION = 3;

module.exports = { watermarkSvg, WM_VERSION };
