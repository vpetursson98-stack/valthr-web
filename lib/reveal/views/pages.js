'use strict';
// Server-rendered HTML shells. Kept as template strings so no view engine is
// needed. Every page carries noindex.
const config = require('../config');
const i18n = require('../../../public/reveal/i18n');
const templates = require('../templates');

// Mix two #rrggbb colours (t = 0 → a, 1 → b).
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const rgba = (h, a) => { const n = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); return `rgba(${n.join(',')},${a})`; };
// CSS custom properties for a collection's identity.
function identityStyle(id) {
  const F = templates.FONTS;
  const d = F[id.display] || F.bebas, b = F[id.body] || F.inter;
  return [
    `--bg:${id.bg}`, `--bg-2:${mix(id.bg, id.ink, 0.05)}`, `--ink:${id.ink}`,
    `--muted:${mix(id.bg, id.ink, 0.52)}`, `--line:${mix(id.bg, id.ink, 0.14)}`, `--scrim:${rgba(id.bg, 0.8)}`,
    `--accent:${id.accent}`,
    `--display:${d.css}`, `--display-case:${d.upper ? 'uppercase' : 'none'}`, `--display-weight:${d.weight}`,
    `--display-stretch:${d.stretch || '100%'}`, `--display-lh:${d.lh}`, `--display-track:${d.track}em`,
    `--text:${b.css}`,
  ].join(';');
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// JSON for embedding inside <script type="application/json">: neutralise </script> and HTML comments.
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const ASSET_V = Date.now().toString(36);
const FONT_FILES = { bebas: 'bebas-neue-v16-latin-400.woff2', archivo: 'archivo-normal.woff2', playfair: 'playfair-display-normal.woff2', cormorant: 'cormorant-garamond-normal.woff2', fraunces: 'fraunces-normal.woff2' };

function head({ title, theme, identity, c, robots = 'noindex, nofollow, noarchive', extra = '', lang = 'is' }) {
  const id = identity || (c ? templates.identityFor(c) : null);
  theme = id ? id.theme : (theme || 'dark');
  const type = c ? templates.typeId(c.template) : '';
  return `<!DOCTYPE html>
<html lang="${lang}" data-theme="${esc(theme)}"${type ? ` data-type="${type}"` : ''}${id ? ` style="${esc(identityStyle(id))}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="${robots}">
<meta name="referrer" content="same-origin">
<meta name="theme-color" content="${id ? id.bg : theme === 'light' ? '#f4f3f0' : '#0a0a0a'}">
<title>${esc(title)}</title>
<link rel="icon" href="/assets/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/assets/favicon-180.png">
<link rel="preload" href="/reveal-static/fonts/inter-v20-latin-variable.woff2" as="font" type="font/woff2" crossorigin>
${id && FONT_FILES[id.display] ? `<link rel="preload" href="/reveal-static/fonts/${FONT_FILES[id.display]}" as="font" type="font/woff2" crossorigin>` : ''}
<link rel="stylesheet" href="/reveal-static/fonts.css?v=${ASSET_V}">
<link rel="stylesheet" href="/reveal-static/reveal.css?v=${ASSET_V}">
${extra}
</head>`;
}

function clientPage({ boot, title, identity, lang }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  return `${head({ title: `${title} — VALTHR REVEAL`, identity, lang }).replace('<html ', `<html data-type="${esc(boot.type)}" `)}
<body class="rv">
<a class="rv-skiplink" href="#rv-main">${lang === 'is' ? 'Fara í myndir' : 'Skip to photographs'}</a>
<div id="rv-app" aria-live="polite"></div>
<noscript><div class="rv-gate"><div class="rv-gate__inner"><h1 class="rv-display">${esc(title)}</h1><p>${esc(t('needsJs'))}</p></div></div></noscript>
<script id="rv-boot" type="application/json">${safeJson(boot)}</script>
<script src="/reveal-static/i18n.js?v=${ASSET_V}" defer></script>
<script src="/reveal-static/catalog.js?v=${ASSET_V}" defer></script>
<script src="/reveal-static/cinema.js?v=${ASSET_V}" defer></script>
<script src="/reveal-static/reveal.js?v=${ASSET_V}" defer></script>
<script src="/reveal-static/studio.js?v=${ASSET_V}" defer></script>
</body></html>`;
}

function gatePage({ c, mode, error, email, sent, coverUrl, theme, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const title = c ? c.title : t('privateCollection');
  const body = mode === 'pin' ? `
      <form method="post" class="rv-gate__form" autocomplete="off">
        <label class="rv-label" for="pin">${esc(t('accessPin'))}</label>
        <input class="rv-input rv-input--pin" id="pin" name="pin" inputmode="numeric" pattern="[0-9A-Za-z]*" maxlength="12" autofocus required>
        <button class="rv-btn rv-btn--solid" type="submit">${esc(t('unlock'))}</button>
      </form>`
    : mode === 'email' && !sent ? `
      <form method="post" class="rv-gate__form">
        <label class="rv-label" for="email">${esc(t('yourEmail'))}</label>
        <input class="rv-input" id="email" name="email" type="email" value="${esc(email)}" autocomplete="email" autofocus required>
        <button class="rv-btn rv-btn--solid" type="submit">${esc(t('sendCode'))}</button>
      </form>`
    : mode === 'email' ? `
      <form method="post" class="rv-gate__form" autocomplete="off">
        <input type="hidden" name="email" value="${esc(email)}">
        <label class="rv-label" for="code">${esc(t('codeSentTo', email))}</label>
        <input class="rv-input rv-input--pin" id="code" name="code" inputmode="numeric" maxlength="6" autofocus required>
        <button class="rv-btn rv-btn--solid" type="submit">${esc(t('openCollection'))}</button>
      </form>` : '';
  return `${head({ title: `${title} — VALTHR REVEAL`, theme, c, lang })}
<body class="rv">
<main class="rv-gate">
  ${coverUrl ? `<div class="rv-gate__bg" style="background-image:url('${esc(coverUrl)}')"></div>` : ''}
  <div class="rv-gate__inner">
    <img class="rv-gate__logo" src="/reveal-static/logo-mark.png" alt="VALTHR" width="120" height="22">
    <p class="rv-eyebrow">${esc(t('privateCollection'))}</p>
    <h1 class="rv-display">${esc(title)}</h1>
    ${error ? `<p class="rv-gate__error" role="alert">${esc(error)}</p>` : ''}
    ${body}
  </div>
</main>
</body></html>`;
}

function messagePage({ title, heading, text, theme = 'dark', status, lang = 'is' }) {
  return `${head({ title, theme, lang })}
<body class="rv">
<main class="rv-gate">
  <div class="rv-gate__inner">
    <img class="rv-gate__logo" src="/reveal-static/logo-mark.png" alt="VALTHR" width="120" height="22">
    ${status ? `<p class="rv-eyebrow">${esc(status)}</p>` : ''}
    <h1 class="rv-display">${esc(heading)}</h1>
    <p class="rv-gate__text">${esc(text)}</p>
    <p class="rv-gate__text"><a href="mailto:${config.contact.email}">${config.contact.email}</a> · ${config.contact.phone}</p>
  </div>
</main>
</body></html>`;
}

function sharePage({ c, imgUrl, photo, pageUrl, lang = 'is' }) {
  const extra = `<meta property="og:title" content="${esc(c.title)} — VALTHR">
<meta property="og:image" content="${esc(config.publicUrl + imgUrl)}">
<meta property="og:url" content="${esc(pageUrl)}">
<meta name="twitter:card" content="summary_large_image">`;
  return `${head({ title: `${c.title} — VALTHR`, extra, c, lang })}
<body class="rv rv-share">
  <main class="rv-share__frame">
    <img src="${esc(imgUrl)}" alt="${esc(c.title)}" width="${photo.width}" height="${photo.height}">
  </main>
  <footer class="rv-share__foot">
    <span class="rv-display rv-display--s">${esc(c.title)}</span>
    <span class="rv-meta">${esc(i18n.t(lang, 'photographyBy'))} <a href="/">VALTHR</a></span>
  </footer>
</body></html>`;
}

function portalPage({ step, email, error, items, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  let body;
  if (step === 'list') {
    body = items.length ? `<ul class="rv-portal__list">${items.map((i) => `
      <li><a href="${esc(i.url)}" class="rv-portal__item">
        ${i.cover ? `<img src="${esc(i.cover)}" alt="" loading="lazy">` : '<span class="rv-portal__ph"></span>'}
        <span class="rv-portal__meta"><span class="rv-display rv-display--s">${esc(i.title)}</span>
        <span class="rv-meta">${esc([i.date && i18n.fmtDate(lang, i.date), t('photos', i.count)].filter(Boolean).join(' · '))}</span>
        ${i.favourites ? `<span class="rv-meta">${esc(t('portal.favs', i.favourites))}</span>` : ''}</span>
      </a></li>`).join('')}</ul>` : `<p class="rv-gate__text">${esc(t('portal.none'))}</p>`;
  } else if (step === 'code') {
    body = `<form method="post" class="rv-gate__form"><input type="hidden" name="email" value="${esc(email)}">
      <label class="rv-label" for="code">${esc(t('codeSentTo', email))}</label>
      <input class="rv-input rv-input--pin" id="code" name="code" inputmode="numeric" maxlength="6" autofocus required>
      <button class="rv-btn rv-btn--solid">${esc(t('portal.continue'))}</button></form>`;
  } else {
    body = `<form method="post" class="rv-gate__form">
      <label class="rv-label" for="email">${esc(t('portal.emailLabel'))}</label>
      <input class="rv-input" id="email" name="email" type="email" autocomplete="email" required autofocus>
      <button class="rv-btn rv-btn--solid">${esc(t('portal.sendCode'))}</button></form>`;
  }
  return `${head({ title: `${t('portal.title')} — VALTHR`, lang })}
<body class="rv"><main class="rv-gate rv-gate--portal"><div class="rv-gate__inner">
  <img class="rv-gate__logo" src="/reveal-static/logo-mark.png" alt="VALTHR" width="120" height="22">
  <p class="rv-eyebrow">${esc(t('portal.eyebrow'))}</p>
  <h1 class="rv-display">${esc(t('portal.title'))}</h1>
  ${error ? `<p class="rv-gate__error" role="alert">${esc(error)}</p>` : ''}
  ${body}
</div></main></body></html>`;
}

// Buyer's page for a purchase request. Paid: the clean photographs with
// downloads. Otherwise: the payment reference and how to pay.
function orderPage({ c, order, photos, payment, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const fmt = (n) => i18n.money(lang, n);
  const base = `/reveal/order/${order.token}`;
  let body;
  if (order.status === 'paid') {
    body = `<p class="rv-gate__text">${esc(t('order.thanks'))}</p>
  <form method="post" action="${base}/zip" class="rv-order__zip"><button class="rv-btn rv-btn--solid">${esc(t('order.zip', photos.length))}</button></form>
  <ul class="rv-order__grid">${photos.map((p) => `
    <li><img src="${base}/p/${esc(p.id)}" alt="${esc(p.filename)}" width="${p.width || ''}" height="${p.height || ''}" loading="lazy">
      <span class="rv-order__acts"><a class="rv-btn rv-btn--sm" href="${base}/dl/${esc(p.id)}?f=original">${esc(t('order.original'))}</a>
      <a class="rv-btn rv-btn--sm" href="${base}/dl/${esc(p.id)}?f=web">${esc(t('order.web'))}</a></span></li>`).join('')}</ul>`;
  } else if (order.status === 'cancelled') {
    body = `<p class="rv-gate__text">${esc(t('order.cancelled'))}</p>`;
  } else {
    body = `<p class="rv-gate__text">${esc(t('order.waiting'))}</p>
  ${order.total ? `<p class="rv-pay__ref"><small>${esc(t('sale.total'))}</small><b>${esc(fmt(order.total))}</b></p>` : ''}
  ${payment ? `<div class="rv-pay"><small>${esc(t('sale.howToPay'))}</small><pre>${esc(payment)}</pre></div>` : ''}
  <p class="rv-gate__text">${esc(t('order.refNote', order.code))}</p>`;
  }
  return `${head({ title: `${t('order.title')} — ${c.title}`, c, lang })}
<body class="rv"><main class="rv-gate rv-gate--portal rv-order"><div class="rv-gate__inner">
  <img class="rv-gate__logo" src="/reveal-static/logo-mark.png" alt="VALTHR" width="120" height="22">
  <p class="rv-eyebrow">${esc(c.title)}</p>
  <h1 class="rv-display">${esc(t('order.title'))}</h1>
  <p class="rv-meta">${esc(t('order.meta', order.code, order.photo_ids.length))}</p>
  ${body}
</div></main></body></html>`;
}

module.exports = { esc, safeJson, head, clientPage, gatePage, messagePage, sharePage, portalPage, orderPage };
