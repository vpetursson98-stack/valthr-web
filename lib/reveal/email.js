'use strict';
// Resend over plain HTTPS. No SDK needed.
const crypto = require('crypto');
const config = require('./config');
const { db, now } = require('./db');
const { esc } = require('./views/pages');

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

async function sendCode(email, scope, label) {
  email = String(email).trim().toLowerCase();
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare(`INSERT INTO email_codes (email, scope, code_hash, expires_at, attempts) VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(email, scope) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`)
    .run(email, scope, hashCode(email, scope, code), now() + 15 * 60 * 1000);
  await send({
    to: email,
    subject: `${code} — your VALTHR access code`,
    text: `Your access code for ${label} is ${code}. It expires in 15 minutes.`,
    html: shell(`<p style="${P}">Your access code for <strong>${esc(label)}</strong></p>
      <p style="font-family:${DISPLAY};font-size:48px;letter-spacing:12px;margin:24px 0;color:#f5f5f5">${code}</p>
      <p style="${P}">It expires in 15 minutes. If you did not ask for it, ignore this email.</p>`),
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
const DISPLAY = "'Bebas Neue','Oswald','Arial Narrow',Arial,sans-serif";
const BODY = "Inter,-apple-system,'Segoe UI',Arial,sans-serif";
const P = `font-family:${BODY};font-size:15px;line-height:1.65;color:#a3a3a3;margin:0 0 14px`;

function shell(inner) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light">
<style>@font-face{font-family:'Bebas Neue';src:url('${config.publicUrl}/assets/fonts/bebas-neue-v16-latin-400.woff2') format('woff2')}
@font-face{font-family:'Inter';font-weight:400 700;src:url('${config.publicUrl}/assets/fonts/inter-v20-latin-variable.woff2') format('woff2')}</style></head>
<body style="margin:0;padding:0;background:#0a0a0a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:0 8px 28px"><img src="${config.publicUrl}/assets/logo.jpg" width="110" alt="VALTHR" style="display:block;border:0"></td></tr>
<tr><td style="padding:0 8px">${inner}</td></tr>
<tr><td style="padding:40px 8px 0;border-top:1px solid #262626">
<p style="font-family:${BODY};font-size:12px;line-height:1.7;color:#6b6b6b;margin:24px 0 0;letter-spacing:.04em">
VALTHR · Photography by Valþór Pétursson<br>
<a href="mailto:${config.contact.email}" style="color:#a3a3a3">${config.contact.email}</a> · ${config.contact.phone} · <a href="${config.publicUrl}" style="color:#a3a3a3">${config.contact.web}</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

function deliveryEmail({ c, link, coverUrl, pin }) {
  const exp = c.expires_at ? new Date(c.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const meta = [c.location, c.event_date].filter(Boolean).join(' · ');
  const html = shell(`
<p style="font-family:${BODY};font-size:11px;letter-spacing:.35em;color:#8a8a8a;margin:0 0 18px;text-transform:uppercase">VALTHR REVEAL</p>
<h1 style="font-family:${DISPLAY};font-weight:400;font-size:52px;line-height:.95;letter-spacing:.02em;color:#f5f5f5;margin:0 0 22px">YOUR COLLECTION<br>IS READY.</h1>
${coverUrl ? `<a href="${link}"><img src="${coverUrl}" width="584" alt="" style="display:block;width:100%;height:auto;border:0;margin:0 0 26px"></a>` : ''}
<p style="font-family:${DISPLAY};font-size:30px;letter-spacing:.03em;color:#f5f5f5;margin:0 0 4px">${esc(c.title)}</p>
${meta ? `<p style="${P};font-size:13px;letter-spacing:.1em;text-transform:uppercase">${esc(meta)}</p>` : ''}
<p style="${P}">Your photographs are ready to explore, download and share.</p>
${c.message ? `<p style="${P};color:#d4d4d4;border-left:1px solid #f5f5f5;padding-left:16px;font-style:italic">${esc(c.message).replace(/\n/g, '<br>')}</p>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:30px 0"><tr>
<td style="background:#f5f5f5"><a href="${link}" style="display:inline-block;padding:18px 34px;font-family:${DISPLAY};font-size:20px;letter-spacing:.08em;color:#0a0a0a;text-decoration:none">REVEAL YOUR COLLECTION</a></td></tr></table>
${pin ? `<p style="${P}">Access PIN: <strong style="color:#f5f5f5;letter-spacing:.2em">${esc(pin)}</strong></p>` : ''}
${exp ? `<p style="${P}">Available until ${exp}. Download your favourites before then.</p>` : ''}
<p style="${P};font-size:12px;color:#6b6b6b">Or open: <a href="${link}" style="color:#a3a3a3;word-break:break-all">${link}</a></p>
<p style="font-family:${DISPLAY};font-size:18px;letter-spacing:.1em;color:#8a8a8a;margin:30px 0 0">PHOTOGRAPHY BY VALTHR</p>`);
  const text = `YOUR COLLECTION IS READY.\n\n${c.title}\n${meta}\n\nYour photographs are ready to explore, download and share.\n\n${c.message ? c.message + '\n\n' : ''}Reveal your collection: ${link}\n${pin ? `Access PIN: ${pin}\n` : ''}${exp ? `Available until ${exp}\n` : ''}\nPhotography by VALTHR\n${config.contact.email} · ${config.contact.phone}`;
  return { subject: `Your collection is ready — ${c.title}`, html, text };
}

module.exports = { send, sendCode, checkCode, deliveryEmail };
