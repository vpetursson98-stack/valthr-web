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
const jpgs = (d) => fs.readdirSync(d).filter((f) => /\.jpe?g$/i.test(f)).sort().map((f) => path.join(d, f));
const portfolio = jpgs(dir);
// Real demo photographs per type go in assets/reveal-demo/<type>/. Until they
// exist, each demo draws a different slice of the sports portfolio.
function filesFor(type, pick) {
  const own = path.join(config.ROOT, 'assets', 'reveal-demo', type);
  if (fs.existsSync(own) && jpgs(own).length) return jpgs(own);
  if (!pick) return portfolio;
  return pick.map((n) => path.join(dir, `${n}.jpg`)).filter((f) => fs.existsSync(f));
}
const cats = ['Action', 'Action', 'Emotion', 'Supporters', 'Action', 'Behind the Scenes'];

async function make(input, opts = {}) {
  const existing = collections.getBySlug(input.slug);
  if (existing) collections.remove(existing.id);
  const c = collections.create(input);
  if (opts.settings) collections.update(c.id, { settings: opts.settings });
  if (opts.pin) collections.update(c.id, { pin: opts.pin });
  const files = opts.files || portfolio;
  for (const [i, f] of files.entries()) {
    const id = randomId();
    const key = `c/${c.id}/o/${id}.jpg`;
    const buf = fs.readFileSync(f);
    await storage.put(key, buf, 'image/jpeg');
    collections.addPhoto({ collectionId: c.id, filename: `VALTHR_${path.basename(f, path.extname(f))}_2026.jpg`, bytes: buf.length, mime: 'image/jpeg', storageKey: key, id });
    collections.updatePhoto(id, { status: 'queued', category: opts.categories ? opts.categories[i % opts.categories.length] : null });
    jobs.enqueue('process', { photoId: id });
  }
  collections.setStatus(c.id, 'published');
  return c;
}

(async () => {
  jobs.start();
  const a = await make({
    slug: 'keflavik-tindastoll', template: 'sport', title: 'Keflavík — Tindastóll',
    event_name: 'Bónus deild karla', location: 'Blue höllin, Keflavík', event_date: '2026-09-13',
    client_name: 'Keflavík körfubolti', client_email: 'client@example.com',
    message: 'Takk fyrir að fá að vera á gólfinu. Hér eru myndirnar frá leiknum.',
  }, {
    categories: cats,
    settings: { gameday: { home: 'Keflavík', away: 'Tindastóll', homeScore: '92', awayScore: '87', homeColor: '#1f4fa3', awayColor: '#c8102e', competition: 'Bónus deild karla · Umferð 3' } },
  });

  // The six demos, one per collection type.
  const D = {};
  D.sport = await make({ slug: 'demo-sport', template: 'sport', title: 'Keflavík — Njarðvík', event_name: 'Bónus deild karla', location: 'Blue höllin', event_date: '2026-11-21', client_name: 'Keflavík körfubolti' }, {
    files: filesFor('sport'), categories: cats,
    settings: { gameday: { home: 'Keflavík', away: 'Njarðvík', homeScore: '101', awayScore: '96', homeColor: '#1f4fa3', awayColor: '#18a05a', competition: 'Bónus deild karla · Umferð 8' } },
  });
  D.family = await make({ slug: 'demo-family', template: 'family', title: 'Jónsson fjölskyldan', client_name: 'Helga', location: 'Garðskagi', event_date: '2026-12-06', message: 'Kæra fjölskylda. Takk fyrir yndislegan morgun við vitann. Þessar eru ykkar.' }, {
    files: filesFor('family', ['17', '12', '03', '10', '05', '13', '18', '20', '09', '14']), pin: '1212', settings: { lang: 'is', privacy: { access: 'pin' } },
  });
  D.portrait = await make({ slug: 'demo-portrait', template: 'portrait', title: 'Elín Ósk', client_name: 'Elín', location: 'Reykjavík', event_date: '2026-10-14', message: 'Natural light, one long afternoon.' }, {
    files: filesFor('portrait', ['17', '12', '03', '10', '05', '19', '15']),
  });
  D.event = await make({ slug: 'demo-event', template: 'event', title: 'Hljómahöll 2026', event_name: 'Útgáfutónleikar', client_name: 'Hljómahöll', location: 'Hljómahöll, Reykjanesbær', event_date: '2026-11-08', message: 'Kvöldið eins og það var.' }, {
    files: filesFor('event', ['04', '06', '08', '09', '11', '13', '14', '16', '18', '20', '02', '15']), categories: ['Kvöldið', 'Fólkið', 'Smáatriðin'],
    settings: { lang: 'is' },
  });
  D.love = await make({ slug: 'demo-love', template: 'love', title: 'Sara & Daníel', client_name: 'Sara & Daníel', location: 'Hvalsneskirkja', event_date: '2026-08-15', message: 'Takk fyrir að treysta mér fyrir deginum ykkar.\nHann var fallegur frá fyrstu mínútu.' }, {
    files: filesFor('love', ['12', '17', '03', '19', '10', '05', '13', '09', '14', '20']), categories: ['Undirbúningur', 'Athöfn', 'Veisla'],
    settings: { lang: 'is', guest: { enabled: true }, proofing: { enabled: true, limit: 8, allowExtra: true, instructions: 'Veljið 8 myndir í albúmið.' } },
  });
  D.business = await make({ slug: 'demo-business', template: 'business', title: 'Norðurál — Teymið 2026', client_name: 'Norðurál', location: 'Grundartangi', event_date: '2026-09-30', message: 'Headshots and team portraits for web and press.' }, {
    files: filesFor('business', ['10', '17', '12', '05', '03', '19']),
  });
  // Wedding: Icelandic, guest link with its own PIN, proofing for the album.
  const w = await make({ slug: 'brudkaup-demo', template: 'love', title: 'Sigga & Gunni', client_name: 'Sigga & Gunni', client_email: 'couple@example.com', location: 'Hótel Keflavík', event_date: '2026-06-20', message: 'Takk fyrir að bjóða mér að vera með ykkur á þessum degi.' }, {
    categories: ['Athöfn', 'Veisla', 'Fjölskylda'],
    settings: { lang: 'is', guest: { enabled: true }, proofing: { enabled: true, limit: 5, allowExtra: true, instructions: 'Veljið 5 myndir í albúmið.' } },
  });
  collections.update(w.id, { guestPin: '1357', downloadPin: '9999' });
  // Hide the first two photographs from guests.
  collections.photos(w.id).slice(0, 2).forEach((p) => db.prepare('UPDATE photos SET hidden = 1 WHERE id = ?').run(p.id));

  const wait = () => new Promise((r) => setTimeout(r, 500));
  while (db.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('pending','running')").get().n) await wait();
  await new Promise((r) => setTimeout(r, 3200)); // let the debounced auto-design run
  const all = [...Object.values(D), a, w];
  for (const c of all) collections.autoDesign(c.id);
  for (const c of all) {
    const fresh = collections.get(c.id);
    console.log(`${fresh.template.padEnd(10)} http://localhost:${process.env.PORT || 8080}/reveal/${fresh.slug}/${fresh.access_token}`);
  }
  const wf = collections.get(w.id);
  console.log(`guest      http://localhost:${process.env.PORT || 8080}/reveal/${wf.slug}/${wf.guest_token}`);
  console.log('demo-family PIN: 1212 · wedding guest PIN: 1357 · wedding download PIN: 9999');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
