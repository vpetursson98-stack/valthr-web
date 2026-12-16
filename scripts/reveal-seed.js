'use strict';
// Creates demo collections from assets/portfolio for local development:
//   npm run reveal:seed
// Prints private links. Uses whatever storage driver is configured.
const fs = require('fs');
const path = require('path');
const collections = require('../lib/reveal/collections');
const storage = require('../lib/reveal/storage');
const jobs = require('../lib/reveal/jobs');
const { db } = require('../lib/reveal/db');
const config = require('../lib/reveal/config');
const { randomId } = require('../lib/reveal/security');

const dir = path.join(config.ROOT, 'assets', 'portfolio');
const files = fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort();
const cats = ['Action', 'Action', 'Emotion', 'Supporters', 'Action', 'Behind the Scenes'];

async function make(input, opts = {}) {
  const existing = collections.getBySlug(input.slug);
  if (existing) collections.remove(existing.id);
  const c = collections.create(input);
  if (opts.settings) collections.update(c.id, { settings: opts.settings });
  if (opts.pin) collections.update(c.id, { pin: opts.pin });
  for (const [i, f] of files.entries()) {
    const id = randomId();
    const key = `c/${c.id}/o/${id}.jpg`;
    const buf = fs.readFileSync(path.join(dir, f));
    await storage.put(key, buf, 'image/jpeg');
    collections.addPhoto({ collectionId: c.id, filename: `VALTHR_${f.replace('.jpg', '')}_2026.jpg`, bytes: buf.length, mime: 'image/jpeg', storageKey: key, id });
    collections.updatePhoto(id, { status: 'queued', category: opts.categories ? opts.categories[i % opts.categories.length] : null });
    jobs.enqueue('process', { photoId: id });
  }
  collections.setStatus(c.id, 'published');
  return c;
}

(async () => {
  jobs.start();
  const a = await make({
    slug: 'keflavik-tindastoll', template: 'gameday', title: 'Keflavík — Tindastóll',
    event_name: 'Bónus deild karla', location: 'Blue höllin, Keflavík', event_date: '2026-09-13',
    client_name: 'Keflavík körfubolti', client_email: 'client@example.com',
    message: 'Takk fyrir að fá að vera á gólfinu. Hér eru myndirnar frá leiknum.',
  }, {
    categories: cats,
    settings: { gameday: { home: 'Keflavík', away: 'Tindastóll', homeScore: '92', awayScore: '87', homeColor: '#1f4fa3', awayColor: '#c8102e', competition: 'Bónus deild karla · Umferð 3' } },
  });
  const b = await make({ slug: 'signature-demo', template: 'signature', title: 'Anna & Jón', client_name: 'Anna', location: 'Reykjanes', event_date: '2026-08-02', message: 'A quiet evening by the sea. Thank you for trusting me with it.\nThese are yours to keep.' }, { pin: '2468', settings: { privacy: { access: 'pin' } } });
  const c3 = await make({ slug: 'classic-demo', template: 'classic', title: 'Njarðvík Open 2026', location: 'Njarðvík', event_date: '2026-10-05' });
  // Wedding: Icelandic, guest link with its own PIN, proofing for the album.
  const w = await make({ slug: 'brudkaup-demo', template: 'event', title: 'Sigga & Gunni', client_name: 'Sigga & Gunni', client_email: 'couple@example.com', location: 'Hótel Keflavík', event_date: '2026-06-20', message: 'Takk fyrir að bjóða mér að vera með ykkur á þessum degi.' }, {
    categories: ['Athöfn', 'Veisla', 'Fjölskylda'],
    settings: { lang: 'is', guest: { enabled: true }, proofing: { enabled: true, limit: 5, allowExtra: true, instructions: 'Veljið 5 myndir í albúmið.' } },
  });
  collections.update(w.id, { guestPin: '1357', downloadPin: '9999' });
  // Hide the first two photographs from guests.
  collections.photos(w.id).slice(0, 2).forEach((p) => db.prepare('UPDATE photos SET hidden = 1 WHERE id = ?').run(p.id));

  const wait = () => new Promise((r) => setTimeout(r, 500));
  while (db.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('pending','running')").get().n) await wait();
  await new Promise((r) => setTimeout(r, 3200)); // let the debounced auto-design run
  for (const c of [a, b, c3, w]) collections.autoDesign(c.id);
  for (const c of [a, b, c3, w]) {
    const fresh = collections.get(c.id);
    console.log(`${fresh.template.padEnd(10)} http://localhost:${process.env.PORT || 8080}/reveal/${fresh.slug}/${fresh.access_token}`);
  }
  const wf = collections.get(w.id);
  console.log(`guest      http://localhost:${process.env.PORT || 8080}/reveal/${wf.slug}/${wf.guest_token}`);
  console.log('signature PIN: 2468 · wedding guest PIN: 1357 · wedding download PIN: 9999');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
