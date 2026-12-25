'use strict';
const { esc } = require('./pages');
const config = require('../config');
const i18n = require('../../../public/reveal/i18n');
const V = Date.now().toString(36);
const S = `${config.base}/static`;

const headTag = (title) => `<!DOCTYPE html><html lang="en" data-base="${config.base}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
<link rel="icon" href="${S}/favicon.ico">
<link rel="stylesheet" href="${S}/fonts.css?v=${V}">
<link rel="stylesheet" href="${S}/admin.css?v=${V}">
</head>`;

function login({ error, configured }) {
  return `${headTag('Sign in — VALTHR REVEAL')}
<body class="rva rva--login"><main class="rva-login">
  <img src="${S}/logo-grunge-white.png" alt="VALTHR" width="140">
  <p class="rva-eyebrow">REVEAL · Admin</p>
  ${configured ? '' : '<p class="rva-error">ADMIN_USER and ADMIN_PASS are not set on the server.</p>'}
  ${error ? `<p class="rva-error" role="alert">${esc(error)}</p>` : ''}
  <form method="post" action="/admin/reveal/login">
    <label>Username<input name="user" autocomplete="username" required autofocus></label>
    <label>Password<input name="pass" type="password" autocomplete="current-password" required></label>
    <button class="rva-btn rva-btn--solid">Sign in</button>
  </form>
</main></body></html>`;
}

function app() {
  return `${headTag('VALTHR REVEAL — Admin')}
<body class="rva">
<div id="rva-app"></div>
<script src="${S}/admin.js?v=${V}" defer></script>
</body></html>`;
}

// A6 printable delivery card (105 × 148 mm), front and back.
function card({ c, qr, cover, link, pin, guest, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const meta = [c.location, c.event_date && i18n.fmtDate(lang, c.event_date)].filter(Boolean).join(' · ');
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>${guest ? 'Guest card' : 'Delivery card'} — ${esc(c.title)}</title>
<style>
@font-face{font-family:'Bebas Neue';src:url('${S}/fonts/bebas-neue-v16-latin-400.woff2') format('woff2')}
@font-face{font-family:'Inter';font-weight:400 700;src:url('${S}/fonts/inter-v20-latin-variable.woff2') format('woff2')}
@page{size:105mm 148mm;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{background:#2a2a2a;font-family:Inter,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:105mm;height:148mm;margin:10mm auto;position:relative;overflow:hidden;page-break-after:always}
.front{background:#0a0a0a;color:#f5f5f5}
.front .img{position:absolute;inset:0 0 38% 0;background:#111 center/cover no-repeat}
.front .img::after{content:'';position:absolute;inset:0;background:linear-gradient(to bottom,transparent 55%,#0a0a0a)}
.front .txt{position:absolute;left:8mm;right:8mm;bottom:9mm}
.eyebrow{font-size:6.5pt;letter-spacing:.35em;text-transform:uppercase;color:#8a8a8a;margin-bottom:3mm}
h1{font-family:'Bebas Neue';font-weight:400;font-size:30pt;line-height:.92;letter-spacing:.01em}
.meta{font-size:7pt;letter-spacing:.12em;text-transform:uppercase;color:#8a8a8a;margin-top:3mm}
.logo{position:absolute;top:8mm;left:8mm;width:22mm;mix-blend-mode:screen}
.back{background:#f4f3f0;color:#0a0a0a;padding:10mm 9mm;display:flex;flex-direction:column}
.back h2{font-family:'Bebas Neue';font-weight:400;font-size:22pt;line-height:.95;margin-bottom:5mm}
.qr{width:46mm;height:46mm;margin:4mm 0 5mm}
.qr svg{width:100%;height:100%}
.row{font-size:7.5pt;line-height:1.5;margin-bottom:2mm}
.row b{display:block;font-size:6pt;letter-spacing:.3em;text-transform:uppercase;color:#6b6b6b;font-weight:600}
.pin{font-family:'Bebas Neue';font-size:20pt;letter-spacing:.25em}
.foot{margin-top:auto;font-size:6.5pt;color:#6b6b6b;letter-spacing:.06em;border-top:.3mm solid #0a0a0a;padding-top:3mm}
.url{word-break:break-all;font-size:6pt;color:#6b6b6b}
.bar{position:fixed;top:0;left:0;right:0;padding:10px;background:#0a0a0a;color:#f5f5f5;display:flex;gap:10px;justify-content:center;font-size:13px}
.bar button{background:#f5f5f5;border:0;padding:8px 16px;font:inherit;cursor:pointer}
@media print{body{background:none}.sheet{margin:0}.bar{display:none}}
</style></head><body>
<div class="bar"><span>A6 delivery card · print double-sided, flip on long edge</span><button onclick="print()">Print</button></div>
<section class="sheet front">
  <div class="img" style="${cover ? `background-image:url('${esc(cover)}')` : ''}"></div>
  <img class="logo" src="${S}/logo-grunge-dark.png" alt="VALTHR">
  <div class="txt">
    <p class="eyebrow">${esc(t('presents'))}</p>
    <h1>${esc(c.title)}</h1>
    ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
  </div>
</section>
<section class="sheet back">
  <h2>${guest ? t('card.guestTitle') : t('email.ready')}</h2>
  <p class="row">${esc(t('card.scan'))}</p>
  <div class="qr">${qr}</div>
  ${pin ? `<div class="row"><b>${esc(t('email.pin'))}</b><span class="pin">${esc(pin)}</span></div>` : ''}
  ${c.expires_at ? `<div class="row"><b>${esc(t('card.until'))}</b>${esc(i18n.fmtDate(lang, c.expires_at))}</div>` : ''}
  <p class="url">${esc(link)}</p>
  <div class="foot">${t('email.by')} · ${config.contact.email} · ${config.contact.phone}</div>
</section>
</body></html>`;
}

module.exports = { login, app, card };
