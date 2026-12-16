# VALTHR REVEAL

Private photo delivery for valthr.com. Clients open `valthr.com/reveal/<name>/<key>`; the photographer works in `valthr.com/admin/reveal`.

REVEAL runs inside the existing Express server. It claims only `/reveal`, `/reveal-static`, `/reveal-storage` and `/admin/reveal`. The public site, the portfolio and the old `/admin` uploader are unchanged.

## Run locally

```
npm install
ADMIN_USER=admin ADMIN_PASS=secret npm start
npm run reveal:seed        # optional: three demo collections from assets/portfolio
```

Open `http://localhost:8080/admin/reveal`. The seed script prints client links.

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_USER`, `ADMIN_PASS` | yes | Admin sign-in (same variables as the existing `/admin`) |
| `REVEAL_SECRET` | yes in production | 32+ random bytes. Signs sessions, links and URLs, and encrypts the readable PIN copies. If unset, one is generated into `REVEAL_DATA_DIR/secret.key`. Changing it signs everyone out, breaks printed share links and makes stored PINs unreadable in admin (they still work). |
| `REVEAL_NOTIFY_EMAIL` | no | Where proofing selections are emailed. Defaults to the contact email. |
| `REVEAL_DATA_DIR` | yes in production | Where the SQLite database (and local files) live. Point it at a Railway volume, e.g. `/data`. |
| `PUBLIC_URL` | no | Defaults to `https://valthr.com`. Used in emails, QR codes and links. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | recommended | Cloudflare R2. Setting `R2_BUCKET` switches storage to R2. `R2_ENDPOINT` overrides the endpoint for any S3-compatible store. |
| `RESEND_API_KEY` | for email | Without it, emails are logged on the server instead of sent. |
| `REVEAL_EMAIL_FROM` | no | Defaults to `VALTHR <hello@valthr.com>`. The domain must be verified in Resend. |
| `REVEAL_WORKER` | no | `off` disables the in-process image worker (see below). |
| `NODE_ENV=production` | yes in production | Adds `Secure` to cookies. |

### Railway

1. Add a volume to the service, mounted at `/data`. Set `REVEAL_DATA_DIR=/data`.
2. Set the variables above.
3. Node 22.13+ is required (`node:sqlite`). The Dockerfile now uses `node:22-alpine`.

### R2 bucket

Keep the bucket private (no public access, no r2.dev URL). Browsers upload straight to it, so it needs CORS:

```json
[{
  "AllowedOrigins": ["https://valthr.com"],
  "AllowedMethods": ["PUT", "GET", "HEAD"],
  "AllowedHeaders": ["content-type"],
  "ExposeHeaders": ["ETag"],
  "MaxAgeSeconds": 3600
}]
```

`ETag` must be exposed or multipart uploads (files over 48 MB) cannot complete.

## How it works

- **Storage**: `c/<collection>/o/<photo>.<ext>` holds the untouched original. `c/<collection>/d/<photo>/` holds WebP previews (480, 1080, 1800, 2560 px), optional watermarked copies and a 2048 px JPEG for web downloads. Previews have all metadata stripped, GPS included.
- **Uploads** go from the browser straight to storage with presigned URLs, four at a time, with pause, resume and automatic retry. Files over 48 MB use multipart on R2. With local storage the server streams uploads to disk.
- **Processing** is a job queue in SQLite. A worker in the same process runs sharp on libuv's thread pool, so requests are not blocked. Jobs survive restarts. After a batch finishes, the collection's cover, reveal frames and story layout are regenerated, except for anything set by hand.
- **Access**: every image, download and ZIP request is authorised on the server, then redirected to a signed URL that expires in 15–30 minutes. Original files are never at a permanent public URL.
- **Social crops and Social Studio** crop from the original on the server at exact output size; overlays are drawn in the browser on top of that.

## Language, guests and proofing

**Language.** Client-facing text is Icelandic by default (`public/reveal/i18n.js`, shared by browser and server). Each collection has a language under Details; visitors can switch with the IS/EN button, remembered in the `rv_lang` cookie. The gate page, emails, codes and printed card follow the collection language. Icelandic dates are formatted by hand because not every browser ships `is-IS` locale data. Admin stays in English.

**Guest link.** Permissions → Guest link gives a collection a second link (`/reveal/<slug>/<guest token>`) with an optional guest PIN. Guests:
- never see photographs marked *Hidden* in Photos (bulk "Hide from guests"); hidden IDs are left out of the page entirely and their URLs return 404
- don't see the personal message
- get at most the client's rights, intersected with the guest permissions (no originals or ZIP by default)

Revoking the guest link doesn't touch the client link. A guest browser that later opens the client link is upgraded to host. Admin can preview with `?as=guest`. The guest link has its own QR and printed card under Deliver, and it goes in the delivery email.

**Download PIN.** Optional (Permissions). Viewing stays open, but downloads, ZIP and Social Studio exports ask for the PIN once per browser (`rv_d_<id>` cookie, 30 days, rate limited). Use it to hold files until an invoice is paid.

**Proofing.** Permissions → Proofing. The client marks favourites with ♥, and a bar shows "x / limit" and a *Senda val* button. Each submission:
- stores name, optional email, note and photo IDs, one per browser, resubmittable
- emails the photographer
- appears under Selections, with *Copy filenames for Lightroom* (paste into Library → Filter → Text → Filename → Contains), CSV export, lock/unlock and delete

When "allow extras" is off, the server refuses selections over the limit. A locked selection can't be changed by the client. Guests can submit only if "Guests can also submit" is on.

## Security model

- Client link = readable name + 96-bit random key. Visiting it sets a signed, collection-scoped cookie and redirects to the clean URL, so the key leaves the address bar and `Referer`.
- Optional PIN (scrypt-hashed, plus an encrypted copy so it can be printed on cards) or email one-time code.
- "Revoke and replace" rotates the key and invalidates every session and share link at once. Signed image URLs already handed out stay valid until they expire (at most ~30 minutes).
- Admin: form sign-in, constant-time compare, rate limited, `SameSite=Strict` cookie, plus a required `x-reveal` header on every write.
- Rate limits on sign-in, PIN, email codes, downloads, ZIPs and crops. In memory, so per instance.
- `X-Robots-Tag: noindex` on every REVEAL response. `robots.txt` deliberately does not block `/reveal/`: a blocked page can still be indexed from links because crawlers never see the noindex.
- Analytics use an anonymous random cookie. No IP addresses or user agents are stored.

## Limits and known gaps

- **Single instance.** SQLite and the in-memory rate limiter assume one server. Railway volumes attach to one service, so `scripts/reveal-worker.js` only helps on a host where two processes share a disk. Move to Postgres before scaling out.
- **Original downloads keep their EXIF**, including GPS if the camera recorded it. Strip location in Lightroom on export for youth sports, or ask for a server-side "strip GPS from originals" option.
- **HEIC is not accepted**: sharp's prebuilt binaries cannot decode it. Lightroom exports JPEG.
- **ZIPs stream through the server**, so they use Railway bandwidth. Files are stored, not compressed, so CPU cost is near zero.
- **Story layout** can be regenerated and steered with order and categories, but individual blocks cannot be edited by hand yet.
- **Client portal favourites** are per browser (anonymous cookie), not per person across devices.
- No audio, no video export (FFmpeg) yet.
- Admin UI is in English; the public site is Icelandic.
- `personuvernd.html` does not yet describe REVEAL's data handling (client names, emails, analytics cookie, retention). Update it before delivering to clients, especially for collections with children.
