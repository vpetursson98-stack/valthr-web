'use strict';
// Resend over plain HTTPS. No SDK needed.
const crypto = require('crypto');
const config = require('./config');
const { db, now } = require('./db');
const { esc } = require('./views/pages');
const i18n = require('../../public/reveal/i18n');

async function send({ to, subject, html, text }) {
  if (!config.email.resendKey) {
    console.log(`[reveal] (email not configured) to=${to} subject="${subject}"\n${text || ''}`);
    return { ok: true, simulated: true };
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.email.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.email.from, to: [to], reply_to: config.email.replyTo, subject, html, text }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { ok: true, id: (await r.json()).id };
}

// ---- One-time email codes (email-gated collections and client portal) ----
const hashCode = (email, scope, code) => crypto.createHmac('sha256', config.secret).update(`${email}|${scope}|${code}`).digest('hex');

async function sendCode(email, scope, label, lang = 'is') {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  email = String(email).trim().toLowerCase();
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare(`INSERT INTO email_codes (email, scope, code_hash, expires_at, attempts) VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(email, scope) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`)
    .run(email, scope, hashCode(email, scope, code), now() + 15 * 60 * 1000);
  await send({
    to: email,
    subject: t('code.subject', code),
    text: `${t('code.intro')} ${label}: ${code}\n\n${t('code.expires')}`,
    html: shell(`<p style="${P}">${esc(t('code.intro'))} <strong>${esc(label)}</strong></p>
      <p style="font-family:${DISPLAY};font-size:48px;letter-spacing:12px;margin:24px 0;color:#45482c">${code}</p>
      <p style="${P}">${esc(t('code.expires'))}</p>`, lang),
  });
}

function checkCode(email, scope, code) {
  email = String(email).trim().toLowerCase();
  const row = db.prepare('SELECT * FROM email_codes WHERE email = ? AND scope = ?').get(email, scope);
  if (!row || row.expires_at < now() || row.attempts >= 5) return false;
  db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND scope = ?').run(email, scope);
  const ok = crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(hashCode(email, scope, String(code).trim())));
  if (ok) db.prepare('DELETE FROM email_codes WHERE email = ? AND scope = ?').run(email, scope);
  return ok;
}

// ---- Delivery email ----
const STATIC = `${config.publicUrl}${config.base}/static`;
const DISPLAY = "'Big Shoulders','Oswald','Arial Narrow',Arial,sans-serif";
const BODY = "Inter,-apple-system,'Segoe UI',Arial,sans-serif";
const P = `font-family:${BODY};font-size:15px;line-height:1.65;color:#2b2d1b;margin:0 0 14px`;

function shell(inner, lang = 'is') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<style>@font-face{font-family:'Big Shoulders';font-weight:500 900;src:url('${STATIC}/fonts/big-shoulders-latin.woff2') format('woff2')}
@font-face{font-family:'Inter';font-weight:400 700;src:url('${STATIC}/fonts/inter-v20-latin-variable.woff2') format('woff2')}</style></head>
<body style="margin:0;padding:0;background:#ede6d6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ede6d6"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:0 8px 28px"><img src="${STATIC}/logo-grunge-dark.png" width="120" alt="VALTHR" style="display:block;border:0"></td></tr>
<tr><td style="padding:0 8px">${inner}</td></tr>
<tr><td style="padding:40px 8px 0;border-top:1px solid #cfc6b1">
<p style="font-family:${BODY};font-size:12px;line-height:1.7;color:#5e604a;margin:24px 0 0;letter-spacing:.04em">
VALTHR · ${lang === 'is' ? 'Ljósmyndari: Valþór Pétursson' : 'Photography by Valþór Pétursson'}<br>
<a href="mailto:${config.contact.email}" style="color:#5e604a">${config.contact.email}</a> · ${config.contact.phone} · <a href="${config.publicUrl}" style="color:#5e604a">${config.contact.web}</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

function deliveryEmail({ c, link, coverUrl, pin, downloadPin, guestLink, guestPin, proofing, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const exp = c.expires_at ? i18n.fmtDate(lang, c.expires_at) : null;
  const meta = [c.location, c.event_date && i18n.fmtDate(lang, c.event_date)].filter(Boolean).join(' · ');
  const row = (label, value) => `<p style="${P}">${esc(label)}: <strong style="color:#45482c;letter-spacing:.2em">${esc(value)}</strong></p>`;
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#5e604a;margin:0 0 18px;text-transform:uppercase">VALTHR REVEAL</p>
<h1 style="font-family:${DISPLAY};font-weight:700;font-size:52px;line-height:.95;letter-spacing:.02em;color:#45482c;margin:0 0 22px">${t('email.ready')}</h1>
${coverUrl ? `<a href="${link}"><img src="${coverUrl}" width="584" alt="" style="display:block;width:100%;height:auto;border:0;margin:0 0 26px"></a>` : ''}
<p style="font-family:${DISPLAY};font-size:30px;letter-spacing:.03em;color:#45482c;margin:0 0 4px">${esc(c.title)}</p>
${meta ? `<p style="${P};font-size:13px;letter-spacing:.1em;text-transform:uppercase">${esc(meta)}</p>` : ''}
<p style="${P}">${esc(t('email.readyText'))}</p>
${c.message ? `<p style="${P};color:#2b2d1b;border-left:1px solid #45482c;padding-left:16px;font-style:italic">${esc(c.message).replace(/\n/g, '<br>')}</p>` : ''}
${proofing ? `<p style="${P};color:#2b2d1b">${esc(t('email.proofing', proofing.limit))}</p>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:30px 0"><tr>
<td style="background:#45482c"><a href="${link}" style="display:inline-block;padding:18px 34px;font-family:${DISPLAY};font-size:20px;letter-spacing:.08em;color:#ede6d6;text-decoration:none">${t('email.cta')}</a></td></tr></table>
${pin ? row(t('email.pin'), pin) : ''}
${downloadPin ? row(t('email.downloadPin'), downloadPin) : ''}
${exp ? `<p style="${P}">${esc(t('email.until', exp))}</p>` : ''}
<p style="${P};font-size:12px;color:#5e604a">${esc(t('email.orOpen'))}: <a href="${link}" style="color:#2b2d1b;word-break:break-all">${link}</a></p>
${guestLink ? `<div style="border-top:1px solid #cfc6b1;margin-top:28px;padding-top:22px">
<p style="font-family:${BODY};font-size:11px;letter-spacing:.3em;color:#5e604a;margin:0 0 10px;text-transform:uppercase">${esc(t('email.guestLink'))}</p>
<p style="${P}">${esc(t('email.guestText'))}</p>
<p style="${P}"><a href="${guestLink}" style="color:#45482c;word-break:break-all">${guestLink}</a></p>
${guestPin ? row(t('email.pin'), guestPin) : ''}</div>` : ''}
<p style="font-family:${DISPLAY};font-size:18px;letter-spacing:.1em;color:#5e604a;margin:30px 0 0">${t('email.by')}</p>`, lang);
  const text = [
    t('email.readyPlain'), '', c.title, meta, '', t('email.readyText'), '',
    c.message || null, proofing ? t('email.proofing', proofing.limit) : null,
    `${t('email.cta')}: ${link}`,
    pin ? `${t('email.pin')}: ${pin}` : null,
    downloadPin ? `${t('email.downloadPin')}: ${downloadPin}` : null,
    exp ? t('email.until', exp) : null,
    guestLink ? `\n${t('email.guestLink')}: ${guestLink}${guestPin ? `\n${t('email.pin')}: ${guestPin}` : ''}` : null,
    '', t('email.by'), `${config.contact.email} · ${config.contact.phone}`,
  ].filter((x) => x !== null).join('\n');
  return { subject: t('email.subject', c.title), html, text };
}

// Tells the photographer a client sent a proofing selection. In Icelandic.
async function notifySelection({ c, sel, adminUrl, filenames }) {
  const to = process.env.REVEAL_NOTIFY_EMAIL || config.contact.email;
  const n = sel.photo_ids.length;
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#5e604a;margin:0 0 18px;text-transform:uppercase">VALTHR REVEAL · VAL</p>
<h1 style="font-family:${DISPLAY};font-weight:700;font-size:40px;line-height:1;color:#45482c;margin:0 0 16px">${esc(sel.name)} SENDI ${n} MYNDIR</h1>
<p style="${P}">${esc(c.title)}${sel.versions > 1 ? ` · útgáfa ${sel.versions}` : ''}</p>
${sel.email ? `<p style="${P}">${esc(sel.email)}</p>` : ''}
${sel.note ? `<p style="${P};color:#2b2d1b;border-left:1px solid #45482c;padding-left:16px">${esc(sel.note).replace(/\n/g, '<br>')}</p>` : ''}
<p style="${P};font-family:ui-monospace,Menlo,monospace;font-size:12px;word-break:break-all">${esc(filenames.join(' '))}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr>
<td style="background:#45482c"><a href="${adminUrl}" style="display:inline-block;padding:14px 26px;font-family:${DISPLAY};font-size:18px;letter-spacing:.08em;color:#ede6d6;text-decoration:none">OPNA Í STJÓRNBORÐI</a></td></tr></table>`, 'is');
  return send({ to, subject: `Val móttekið: ${sel.name} — ${c.title} (${n})`, html, text: `${sel.name} sendi ${n} myndir í ${c.title}.\n\n${sel.note || ''}\n\n${filenames.join(' ')}\n\n${adminUrl}` });
}

// ---- For sale: purchase requests ----
const kr = (n, lang = 'is') => i18n.money(lang, n);
const btn = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr>
<td style="background:#45482c"><a href="${href}" style="display:inline-block;padding:16px 30px;font-family:${DISPLAY};font-size:19px;letter-spacing:.08em;color:#ede6d6;text-decoration:none">${esc(label)}</a></td></tr></table>`;
const big = (label, value) => `<p style="${P}">${esc(label)}: <strong style="color:#45482c;letter-spacing:.12em">${esc(value)}</strong></p>`;

// To the photographer, in Icelandic: someone wants to buy.
async function notifyOrder({ c, order, adminUrl, filenames }) {
  const to = process.env.REVEAL_NOTIFY_EMAIL || config.contact.email;
  const n = order.photo_ids.length;
  const contact = [order.email, order.phone].filter(Boolean).join(' · ');
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#5e604a;margin:0 0 18px;text-transform:uppercase">VALTHR REVEAL · KAUPBEIÐNI</p>
<h1 style="font-family:${DISPLAY};font-weight:700;font-size:40px;line-height:1;color:#45482c;margin:0 0 16px">${esc(order.name)} VILL KAUPA ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'MYND' : 'MYNDIR'}</h1>
<p style="${P}">${esc(c.title)}</p>
${big('Tilvísun', order.code)}
${order.total ? big('Upphæð', kr(order.total)) : ''}
${contact ? `<p style="${P}">${esc(contact)}</p>` : ''}
${order.note ? `<p style="${P};color:#2b2d1b;border-left:1px solid #45482c;padding-left:16px">${esc(order.note).replace(/\n/g, '<br>')}</p>` : ''}
<p style="${P};font-family:ui-monospace,Menlo,monospace;font-size:12px;word-break:break-all">${esc(filenames.join(' '))}</p>
<p style="${P}">Þegar greiðslan hefur borist: merktu pöntunina greidda í stjórnborðinu og sendu kaupanda hlekkinn.</p>
${btn(adminUrl, 'OPNA PANTANIR')}`, 'is');
  return send({ to, subject: `Kaupbeiðni ${order.code}: ${order.name} — ${c.title} (${n})`, html,
    text: `${order.name} vill kaupa ${n} myndir í ${c.title}.\nTilvísun: ${order.code}${order.total ? `\nUpphæð: ${kr(order.total)}` : ''}\n${contact}\n\n${order.note || ''}\n\n${filenames.join(' ')}\n\n${adminUrl}` });
}

// To the buyer: request received, how to pay.
async function orderReceived({ c, order, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const payment = (c.settings.sale && c.settings.sale.payment) || '';
  const link = `${config.publicUrl}${config.base}/order/${order.token}`;
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#5e604a;margin:0 0 18px;text-transform:uppercase">VALTHR · ${esc(c.title)}</p>
<h1 style="font-family:${DISPLAY};font-weight:700;font-size:44px;line-height:1;color:#45482c;margin:0 0 18px">${esc(t('sale.sentTitle'))}</h1>
<p style="${P}">${esc(t('sale.sent'))}</p>
${big(t('sale.ref'), order.code)}
${order.total ? big(t('sale.total'), kr(order.total, lang)) : ''}
${payment ? `<p style="${P};color:#2b2d1b;white-space:pre-wrap;border:1px solid #cfc6b1;padding:14px 16px">${esc(payment)}</p>` : ''}
<p style="${P}">${esc(t('order.refNote', order.code))}</p>
${btn(link, t('order.title'))}`, lang);
  return send({ to: order.email, subject: `${t('sale.sentTitle')} · ${order.code} · ${c.title}`, html,
    text: `${t('sale.sent')}\n${t('sale.ref')}: ${order.code}${order.total ? `\n${t('sale.total')}: ${kr(order.total, lang)}` : ''}\n\n${payment}\n\n${t('order.refNote', order.code)}\n${link}` });
}

// To the buyer: paid, here are the photos.
async function orderPaid({ c, order, lang = 'is' }) {
  const t = (k, ...a) => i18n.t(lang, k, ...a);
  const link = `${config.publicUrl}${config.base}/order/${order.token}`;
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#5e604a;margin:0 0 18px;text-transform:uppercase">VALTHR · ${esc(c.title)}</p>
<h1 style="font-family:${DISPLAY};font-weight:700;font-size:44px;line-height:1;color:#45482c;margin:0 0 18px">${esc(t('order.title'))}</h1>
<p style="${P}">${esc(t('order.thanks'))}</p>
${big(t('sale.ref'), order.code)}
${btn(link, t('sale.openPhotos'))}
<p style="${P};font-size:12px;color:#5e604a"><a href="${link}" style="color:#2b2d1b;word-break:break-all">${link}</a></p>`, lang);
  return send({ to: order.email, subject: `${t('order.title')} · ${order.code} · ${c.title}`, html, text: `${t('order.thanks')}\n${link}` });
}

module.exports = { send, sendCode, checkCode, deliveryEmail, notifySelection, notifyOrder, orderReceived, orderPaid };
