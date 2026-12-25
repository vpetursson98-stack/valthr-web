# VALTHR REVEAL

Private photo delivery for valthr.com. Clients open `valthr.com/reveal/<name>/<key>`; the photographer works in `valthr.com/admin/reveal`.

REVEAL runs inside the existing Express server. It claims only `/reveal`, `/myndir/static`, `/myndir/store` and `/admin/reveal`. The public site, the portfolio and the old `/admin` uploader are unchanged.

## Run locally

```
npm install
ADMIN_USER=admin ADMIN_PASS=secret npm start
npm run reveal:seed        # optional: six demo collections (demo-sport … demo-business) plus two test collections
```

Open `http://localhost:8080/admin/reveal`. The seed script prints client links. With `NODE_ENV` not set to `production`, `http://localhost:8080/myndir/dev` shows the six demos side by side, each with a phone-sized live preview.

**Demo photographs.** The seed reads `assets/reveal-demo/<type>/*.jpg` (`sport`, `family`, `portrait`, `event`, `love`, `business`) when the folder exists. Until then every demo uses a different slice of the sports portfolio, so the family, love and business demos show football and basketball. Add real photographs (with the subjects' consent) before showing the demos to anyone.

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_USER`, `ADMIN_PASS` | yes | Admin sign-in (same variables as the existing `/admin`) |
| `REVEAL_SECRET` | yes in production | 32+ random bytes. Signs sessions, links and URLs, and encrypts the readable PIN copies. If unset, one is generated into `REVEAL_DATA_DIR/secret.key`. Changing it signs everyone out, breaks printed share links and makes stored PINs unreadable in admin (they still work). |
| `REVEAL_NOTIFY_EMAIL` | no | Where proofing selections are emailed. Defaults to the contact email. |
| `REVEAL_DATA_DIR` | yes in production | Where the SQLite database (and local files) live. Point it at a Railway volume, e.g. `/data`. |
| `PUBLIC_URL` | no | Defaults to `https://valthr.com`. The address clients see; used in emails, QR codes and links. |
| `REVEAL_ORIGIN_URL` | no | The photo server's own address (e.g. `https://myndir.valthr.com`). ZIP downloads and admin links go here directly, because valthr.com forwards at most 120 seconds. Defaults to `PUBLIC_URL`. |
| `REVEAL_BASE` | no | Path clients see, default `myndir` (valthr.com/myndir). Old `/reveal/…` links redirect. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | recommended | Cloudflare R2. Setting `R2_BUCKET` switches storage to R2. `R2_JURISDICTION` defaults to `eu` (EU endpoint); set `default` only for a non-EU bucket. `R2_ENDPOINT` overrides the endpoint for any S3-compatible store. |
| `ANTHROPIC_API_KEY` | optional | Turns on AI category suggestions. `REVEAL_AI_MODEL` (default `claude-opus-5-5`; `claude-haiku-5-5` is far cheaper), `REVEAL_AI_TEMPLATES` (default `sport,event`), `REVEAL_AI=off` to stop. Family, portrait and love collections are never sent. |
| `RESEND_API_KEY` | for email | Without it, emails are logged on the server instead of sent. |
| `REVEAL_EMAIL_FROM` | no | Defaults to `VALTHR <hello@valthr.com>`. The domain must be verified in Resend. |
| `REVEAL_WORKER` | no | `off` disables the in-process image worker (see below). |
| `NODE_ENV=production` | yes in production | Adds `Secure` to cookies. |

### Railway

1. Add a volume to the service, mounted at `/data`. Set `REVEAL_DATA_DIR=/data`.
2. Set the variables above.
3. Node 22.13+ is required (`node:sqlite`). The Dockerfile now uses `node:22-alpine`.

### R2 bucket

Create the bucket with **EU jurisdiction** (dashboard: Location → Specify jurisdiction → European Union; or `wrangler r2 bucket create <name> --jurisdiction eu`). Jurisdiction cannot be changed after creation, and an EU bucket is only reachable through the `.eu.` endpoint, which REVEAL uses by default.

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

## Collection types

Six types live in `lib/reveal/templates.js`: **sport, family, portrait, event, love, business**. A type sets:
- identity: theme, background, text and accent colours, display and body typeface
- intro style and length
- default categories, opening mode and download formats
- the Social Studio templates shown by default

Design in admin overrides any identity value per collection. The server resolves the result (`identityFor`) and writes it into the page as CSS variables on `<html>`, so the gallery, gate and intro read one source. Collections made before the types existed are migrated at start-up (gameday→sport, signature→portrait, classic→event, property→business).

**Team colours from logos** (`lib/reveal/logocolors.js`). Uploading a home logo in a sport collection reads the logo's colours (transparent pixels and a solid background colour along the border are ignored) and sets the home team colour plus the theme: a dark background in the team colour, light text and an accent with at least 3:1 contrast. Bright team colours (yellow, orange) get a near-black background with the colour as accent; black-and-white crests get a black theme. An away logo sets only the away team colour. Every upload overwrites the colours; change them afterwards in Design.

**Typefaces** are self-hosted (`public/reveal/fonts/`, OFL licensed) so client browsers never contact Google. Approved set: Bebas Neue, Archivo (condensed), Playfair Display, Cormorant Garamond, Fraunces, Inter.

**Family** collections can never be public (enforced on the server), the gate shows no backdrop image, and single-photo sharing is off by default.

## Cinematic intro

`public/reveal/cinema.js` is a small engine built on the Web Animations API, with no dependencies. It plays scenes in order:
1. logo
2. title
3. optional personal message
4. photo sequence
5. hero
6. a fade into the gallery, which is already rendered underneath

The photo sequence is built from shots: wipe, iris, fade, blinds, split, grid, rapid cuts, layered type, film strip, print stack and book page. Each of the six styles (energy, tender, editorial, story, romance, refined) defines the easing, camera movement, logo and title treatment, and which shots it uses. Photographs come from Highlights in the order set there, and each shot preloads its images before it starts.

Controls:
- **Skip:** a button, or Esc, Enter or Space.
- **Replay:** `?replay=1` or the replay button.
- **Reduced motion:** visitors who prefer it get no intro unless they ask for a replay, and then every shot becomes a plain fade.
- **Length:** 6–12 s, set per collection.

**Music** is optional and licensed by the photographer. Upload it in Design (MP3, M4A or AAC, up to 15 MB). The client chooses *with sound* or *without sound* before the intro starts. The audio file is requested only after they choose sound, through `/myndir/api/<slug>/music`, which needs a session and redirects to a 15-minute signed URL. VALTHR bundles no music.

## Social Studio

Templates are data in `public/reveal/catalog.js`, shared by browser and server: 45 templates in seven groups (universal, family, portrait, event, love, business, sport). Each names one of 13 layout components in `public/reveal/studio.js`:
- full, frame, cover, polaroid, filmstrip, collage, poster
- type, card, split, scoreboard, player, lineup

Templates add default text with tokens (`{title}`, `{client}`, `{date}`, `{home}`, …) and options.

The flow is photographs → template → personalise → download. Clients can:
- pick a photograph for each frame, drag to reposition, and pinch or scroll to zoom
- edit the text
- choose one of the six approved typefaces, colours from the collection palette, the text position and an alternative layout
- turn black and white and the VALTHR mark on or off

Formats run from Instagram post, story and square, through landscape and phone and desktop wallpaper, to A6, A5 and A4 at 300 dpi.

**Preview matches export.** One `paint()` function draws both. The preview uses the 1800 px derivative. The export asks the server for each frame cropped from the original at exact pixel size, then paints the same composition on a full-size canvas. Originals are never changed.

Permissions → Social Studio lists the templates for the collection's type, with every other template under *Other templates*.

## Language, guests and proofing

**Language.** Client-facing text is Icelandic by default (`public/reveal/i18n.js`, shared by browser and server). Each collection has a language under Details; visitors can switch with the IS/EN button, remembered in the `rv_lang` cookie. The gate page, emails, codes and printed card follow the collection language. Icelandic dates are formatted by hand because not every browser ships `is-IS` locale data. Admin stays in English.

**Guest link.** Permissions → Guest link gives a collection a second link (`/myndir/<slug>/<guest token>`) with an optional guest PIN. Guests:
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
- PIN and email gates show only a 24 px pre-blurred placeholder of the cover (inline data URI), never a URL to a real preview. Family collections show none.
- Music can only be set through the upload route, so a crafted PATCH cannot point it at another file.
- Rate limits on sign-in, PIN, email codes, downloads, ZIPs and crops. In memory, so per instance.
- `X-Robots-Tag: noindex` on every REVEAL response. `robots.txt` deliberately does not block `/myndir/`: a blocked page can still be indexed from links because crawlers never see the noindex.
- Analytics use an anonymous random cookie. No IP addresses or user agents are stored.

## Limits and known gaps

- **Single instance.** SQLite and the in-memory rate limiter assume one server. Railway volumes attach to one service, so `scripts/reveal-worker.js` only helps on a host where two processes share a disk. Move to Postgres before scaling out.
- **Original downloads keep their EXIF**, including GPS if the camera recorded it. Strip location in Lightroom on export for youth sports, or ask for a server-side "strip GPS from originals" option.
- **HEIC is not accepted**: sharp's prebuilt binaries cannot decode it. Lightroom exports JPEG.
- **ZIPs stream through the server**, so they use Railway bandwidth. Files are stored, not compressed, so CPU cost is near zero.
- **Story layout** can be regenerated and steered with order and categories, but individual blocks cannot be edited by hand yet.
- **Client portal favourites** are per browser (anonymous cookie), not per person across devices.
- No video export of the intro (would need FFmpeg and a background job).
- **Story-mode chapter titles and Social Studio template labels** are in Icelandic or English per collection; category names are whatever the photographer types.
- **Canvas `letterSpacing`/`fontStretch`** are missing in older Safari. Studio text there is drawn without tracking and Archivo is not condensed, so the export still matches its own preview but looks slightly different from Chrome.
- Admin UI is in English; the public site is Icelandic.
- `personuvernd.html` has a draft describing REVEAL (needs your review: children in marketing, EEA transfers).
- Statistics are anonymous counts. The `rv_vid` cookie is only for favourites and proofing, is set only when a visitor favourites a photo or submits a selection, and is never stored with events.

## Retention and automatic deletion

`lib/reveal/retention.js`. Publishing sets `expires_at` to 365 days later if
none is set; an empty expiry field in admin means the same default, never
"keep forever". After expiry the link shows a closed page. 30 days later a
sweep (on start and every 6 hours, as a job) deletes the collection: its
storage prefix, photos, selections, favourites and events. Drafts untouched
for 365 days are deleted too. The sweep also purges used email codes and
finished jobs older than 30 days. Admin shows the deletion date in Details
and Publish.

Settings: `REVEAL_RETENTION_DAYS` (365), `REVEAL_DELETE_GRACE_DAYS` (30),
`REVEAL_DRAFT_DAYS` (365), `REVEAL_AUTO_DELETE=off` to stop deletion. Deletion
cannot be undone; keep your own archive.

## GPS removal

`lib/reveal/gps.js`, run first in the `process` job. The stored original is
replaced with a copy without location:

- JPEG: the EXIF GPS block is zeroed in place and GPS fields are cut from
  XMP. Image data is copied byte for byte, camera and copyright fields stay.
- PNG and WebP: EXIF chunks and any XMP holding GPS are dropped.
- TIFF: rewritten losslessly (LZW) without metadata, ICC profile kept.

If a position is still readable afterwards the job fails and the photo is
marked failed, so it is never shown or downloaded. Photos uploaded before this
existed are checked once at startup (`photos.gps_checked`).

## AI category suggestions

With `ANTHROPIC_API_KEY` set, every processed photo in a sport or event collection that has no category gets an `aicategory` job: a 512 px JPEG preview and the collection's categories go to Claude, which answers with one category (structured output, effort `low`). The answer is stored with `category_source = 'ai'` and shown in admin as `✦ Category`. Setting a category by hand marks it `manual`, and AI never overwrites a category. Admin's Photos tab has a **✦ Suggest categories** button for photos uploaded before AI was on. A collection can opt out with `settings.ai = false`. Bad keys and other 4xx errors are logged once per photo and not retried.

## Selling photographs (for-sale collections)

Two kinds of collection, chosen per collection under **Permissions → For sale**:

- **Paid shoot (sale off, the default).** The client has paid. Previews are clean (unless "Watermark all previews" is ticked) and downloads follow the permission settings.
- **For sale (sale on).** Every preview, thumbnail and Studio render gets the diagonal VALTHR watermark, and downloads, ZIP, formats and Social Studio switch off, whatever the other permissions say (`collections.permsFor`). Proofing is off. Visitors mark photos with ♥ and press **Kaupa** (or **Allar** for the package price). They give a name, plus an email or phone number, and get a reference code (`V-123456`), the amount and the payment instructions written under "How to pay". Payment happens outside the site (bank transfer, Aur). No card details pass through REVEAL.

Pricing: `price` per photo; optional `allPrice`. A request whose per-photo total reaches `allPrice`, or that includes every photo, becomes "all photos at allPrice".

When the money arrives, open **Orders** in the collection header and press **Mark paid**. The buyer's page `/myndir/order/<token>` then shows the clean photos with full-quality and web-size downloads and a ZIP. The same visitor also sees a "Mínar myndir" button in the collection. Send the link with **Copy buyer link** (SMS, Messenger), or **Email link** when Resend is set up. With Resend set up, marking paid emails the buyer automatically, a new request emails the photographer (`REVEAL_NOTIFY_EMAIL` or the contact address), and the buyer gets a receipt with the payment details. **Undo paid** takes access away again. Orders are deleted with their collection.

The order token is the only key to the buyer page, like a collection link. The page works only while the collection exists. Cancelled or unpaid orders never serve clean files. Requests are rate-limited to 10 per hour per address. Turning sale on queues a watermark job for the collection. Watermarks carry a version (`WM_VERSION` in `lib/reveal/watermark.js`), and raising it makes the server redraw every watermarked collection at startup.

## Database backups and restore

The SQLite database (`$REVEAL_DATA_DIR/reveal.sqlite`) holds every collection, link, PIN hash and client selection. Photos are in storage already; the database is only on the server's volume, so REVEAL backs it up itself.

- **When:** checked hourly; a backup runs when the last one is older than `REVEAL_BACKUP_HOURS` (default 24). Admin's collection list shows the last backup and has a **Back up now** button.
- **How:** `VACUUM INTO` a temporary file (consistent while the app runs), `PRAGMA integrity_check`, gzip, upload to storage as `backups/db/reveal-<UTC time>.sqlite.gz`, then verify the uploaded size. The newest `REVEAL_BACKUP_KEEP` (default 30) are kept.
- **Where:** the same storage as the photos. With R2 that is the private EU bucket. With local storage it is the same disk, which protects against nothing; use R2 in production.
- **Not included:** `secret.key`. Set `REVEAL_SECRET` in Railway and keep a copy in your password manager. Without the same secret a restored database still works, but everyone is signed out and the readable copies of PINs in admin are lost (the PINs themselves keep working).
- **Off switch:** `REVEAL_BACKUP=off`.

### Restore

List and inspect backups from your own machine with the server's R2 variables (`railway run` supplies them):

```bash
railway run node scripts/reveal-restore.js --list
railway run node scripts/reveal-restore.js --download latest --out check.sqlite
```

To restore on Railway: set `REVEAL_RESTORE_FROM=backups/db/reveal-…sqlite.gz` (an exact key from `--list`) and redeploy. Before the database opens, the server downloads it, checks it, keeps the current database as `reveal.sqlite.pre-restore-<time>` and swaps the backup in. A marker file stops it from restoring again on later restarts; remove the variable afterwards. If the download or check fails the server refuses to start and says why; the current database is untouched until the swap.

Locally (server stopped): `node scripts/reveal-restore.js --apply <key>`.

## Security notes (review, December 2026)

- **Signed tokens are bound to a purpose** (`admin`, `col`, `stage`, `dl`, `portal`, `store`) and must expire. Before this, tokens with the same fields were interchangeable: the pre-PIN stage cookie worked as a collection session (PIN bypass), a session worked as the download-PIN cookie, and the download cookie worked as a host session. Deploying this signs every visitor and admin out once.
- **Admin sessions** carry a fingerprint of `ADMIN_USER`/`ADMIN_PASS`; changing the password signs every admin session out.
- **Crash safety:** Express 4 does not catch async errors. All REVEAL routers are wrapped (`lib/reveal/safety.js`) and answer 500 instead of letting one request stop the process. Cookie parsing tolerates malformed `%`-escapes (one such request used to stop the server).
- **PIN guessing:** besides the per-IP limit, each collection allows 30 wrong PINs (and 30 wrong download PINs) per hour across all IPs.
- **Watermark:** a diagonal, semi-transparent VALTHR pattern over the whole photo (`lib/reveal/watermark.js`). Social Studio crops of a watermarked collection are watermarked too; previously they came clean from the original at up to 12 MP. Downloads stay as permitted: turn downloads off if clients must not get clean files.
