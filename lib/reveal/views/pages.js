'use strict';
// Server-rendered HTML shells. Kept as template strings so no view engine is
// needed. Every page carries noindex.
const config = require('../config');
const i18n = require('../../../public/reveal/i18n');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// JSON for embedding inside <script type="application/json">: neutralise </script> and HTML comments.
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const ASSET_V = Date.now().toString(36);

function head({ title, theme = 'dark', robots = 'noindex, nofollow, noarchive', extra = '', lang = 'is' }) {
  return `<!DOCTYPE html>
<html lang="${lang}" data-theme="${esc(theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="${robots}">
<meta name="referrer" content="same-origin">
<meta name="theme-color" content="${theme === 'light' ? '#f4f3f0' : '#0a0a0a'}">
<title>${esc(title)}</title>
<link rel="icon" href="/assets/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/assets/favicon-180.png">
<link rel="preload" href="/assets/fonts/bebas-neue-v16-latin-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/inter-v20-latin-variable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/reveal-static/reveal.css?v=${ASSET_V}">
${extra}
</head>`;
}

function clientPage({ boot, title, theme, lang }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  return `${head({ title: `${title} — VALTHR REVEAL`, theme, lang })}
<body class="rv">
<a class="rv-skiplink" href="#rv-main">${lang === 'is' ? 'Fara í myndir' : 'Skip to photographs'}</a>
<div id="rv-app" aria-live="polite"></div>
<noscript><div class="rv-gate"><div class="rv-gate__inner"><h1 class="rv-display">${esc(title)}</h1><p>${esc(t('needsJs'))}</p></div></div></noscript>
<script id="rv-boot" type="application/json">${safeJson(boot)}</script>
<script src="/reveal-static/i18n.js?v=${ASSET_V}" defer></script>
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
  return `${head({ title: `${title} — VALTHR REVEAL`, theme, lang })}
<body class="rv">
<main class="rv-gate">
  ${coverUrl ? `<div class="rv-gate__bg" style="background-image:url('${esc(coverUrl)}')"></div>` : ''}
  <div class="rv-gate__inner">
    <img class="rv-gate__logo" src="/assets/logo.jpg" alt="VALTHR" width="120" height="67">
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
    <img class="rv-gate__logo" src="/assets/logo.jpg" alt="VALTHR" width="120" height="67">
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
  return `${head({ title: `${c.title} — VALTHR`, extra, lang })}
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
  <img class="rv-gate__logo" src="/assets/logo.jpg" alt="VALTHR" width="120" height="67">
  <p class="rv-eyebrow">${esc(t('portal.eyebrow'))}</p>
  <h1 class="rv-display">${esc(t('portal.title'))}</h1>
  ${error ? `<p class="rv-gate__error" role="alert">${esc(error)}</p>` : ''}
  ${body}
</div></main></body></html>`;
}

module.exports = { esc, safeJson, head, clientPage, gatePage, messagePage, sharePage, portalPage };
