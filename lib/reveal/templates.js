'use strict';
// Collection types. Each sets an identity (fonts, colours), a cinematic
// style, layouts and Social Studio defaults. Every value can be overridden
// per collection in settings.
const catalog = require('../../public/reveal/catalog');

const TEMPLATES = {
  sport: {
    id: 'sport', name: 'Sport', tagline: 'Energetic, powerful, dramatic',
    identity: { theme: 'dark', bg: '#0a0a0a', ink: '#f5f5f5', accent: '#f5f5f5', display: 'bebas', body: 'inter' },
    intro: { style: 'energy', seconds: 8 },
    categories: ['Action', 'Emotion', 'Supporters', 'Behind the Scenes'],
    defaultMode: 'story', chapters: false, monoOption: false,
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
    share: true,
  },
  family: {
    id: 'family', name: 'Family', tagline: 'Warm, intimate, timeless',
    identity: { theme: 'light', bg: '#f3eee6', ink: '#2a2420', accent: '#a87652', display: 'fraunces', body: 'inter' },
    intro: { style: 'tender', seconds: 10 },
    categories: [],
    defaultMode: 'story', chapters: false, monoOption: true,
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
    // Children's photographs: no public share pages unless switched on.
    share: false,
  },
  portrait: {
    id: 'portrait', name: 'Portrait', tagline: 'Fashion-inspired editorial',
    identity: { theme: 'dark', bg: '#0f0e0d', ink: '#efebe4', accent: '#c9b89a', display: 'playfair', body: 'inter' },
    intro: { style: 'editorial', seconds: 9 },
    categories: [],
    defaultMode: 'story', chapters: false, monoOption: true,
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
    share: true,
  },
  event: {
    id: 'event', name: 'Event', tagline: 'Atmosphere, people, details',
    identity: { theme: 'dark', bg: '#111111', ink: '#f4f4f2', accent: '#e9c46a', display: 'archivo', body: 'inter' },
    intro: { style: 'story', seconds: 9 },
    categories: ['Arrival', 'The Moment', 'Celebration', 'Details'],
    defaultMode: 'story', chapters: true, monoOption: false,
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
    share: true,
  },
  love: {
    id: 'love', name: 'Love', tagline: 'Couples, engagements, weddings',
    identity: { theme: 'light', bg: '#f6f1ea', ink: '#1f1a17', accent: '#9a7b5c', display: 'cormorant', body: 'inter' },
    intro: { style: 'romance', seconds: 11 },
    categories: ['Ceremony', 'Portraits', 'Celebration'],
    defaultMode: 'story', chapters: true, monoOption: true,
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
    share: true,
  },
  business: {
    id: 'business', name: 'Business', tagline: 'Professional, modern, refined',
    identity: { theme: 'light', bg: '#f4f4f2', ink: '#111111', accent: '#111111', display: 'inter', body: 'inter' },
    intro: { style: 'refined', seconds: 7 },
    categories: [],
    defaultMode: 'gallery', chapters: false, monoOption: false,
    downloads: ['original', 'web', 'ig_portrait', 'square'],
    share: true,
  },
};

// Collections made before the six types existed.
const LEGACY = { gameday: 'sport', signature: 'portrait', classic: 'event', property: 'business' };
const typeId = (id) => (TEMPLATES[id] ? id : LEGACY[id] || 'event');

const INTRO_STYLES = {
  energy: 'Energy — fast cuts, hard masks',
  tender: 'Tender — soft fades, prints',
  editorial: 'Editorial — type and layers',
  story: 'Story — film strip and sequences',
  romance: 'Romance — slow, photo-book pages',
  refined: 'Refined — clean grids and wipes',
};

const FORMATS = {
  original: { label: 'Original', note: 'Full resolution, untouched file' },
  web: { label: 'Web', note: '2048 px, sRGB JPEG' },
  ig_portrait: { label: 'Instagram portrait', w: 1080, h: 1350 },
  ig_story: { label: 'Instagram Story', w: 1080, h: 1920 },
  square: { label: 'Square', w: 1080, h: 1080 },
  wallpaper: { label: 'Mobile wallpaper', w: 1290, h: 2796 },
};

const SOCIAL_TEMPLATES = Object.fromEntries(Object.entries(catalog.TEMPLATES).map(([id, t]) => [id, { label: t.label.en, types: t.types }]));

function get(id) { return TEMPLATES[typeId(id)]; }

const HEX = /^#[0-9a-f]{6}$/i;
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
// Resolved look of a collection: type defaults + photographer overrides.
function identityFor(c) {
  const t = get(c.template);
  const o = (c.settings && c.settings.identity) || {};
  const pick = (k, ok) => (o[k] && ok(o[k]) ? o[k] : t.identity[k]);
  const font = (v) => !!catalog.FONTS[v];
  return {
    theme: o.theme === 'light' || o.theme === 'dark' ? o.theme : o.bg && HEX.test(o.bg) ? (lum(o.bg) > 0.5 ? 'light' : 'dark') : t.identity.theme,
    bg: pick('bg', (v) => HEX.test(v)),
    ink: pick('ink', (v) => HEX.test(v)),
    accent: pick('accent', (v) => HEX.test(v)),
    display: pick('display', font),
    body: pick('body', font),
  };
}
function introFor(c) {
  const t = get(c.template);
  const s = c.settings || {};
  const i = s.introOptions || {};
  return {
    enabled: s.intro !== false,
    style: INTRO_STYLES[i.style] ? i.style : t.intro.style,
    seconds: Math.min(12, Math.max(6, Number(i.seconds) || t.intro.seconds)),
    message: i.message == null ? ['family', 'love'].includes(t.id) : !!i.message,
  };
}

function defaultSettings(templateId) {
  const t = get(templateId);
  return {
    lang: 'is',
    theme: t.identity.theme,
    mono: false,
    intro: true,
    introOptions: { style: null, seconds: null, message: null },
    identity: {},
    music: null,                 // { key, name, bytes } — photographer-licensed audio
    defaultMode: t.defaultMode,
    categories: [...t.categories],
    gameday: { home: '', away: '', homeScore: '', awayScore: '', homeColor: '#ffffff', awayColor: '#8a8a8a', homeLogo: null, awayLogo: null, competition: '' },
    property: { address: '', agency: '' },
    permissions: {
      download: true,
      downloadOriginal: true,
      zip: true,
      formats: [...t.downloads],
      share: t.share,
      social: true,
      socialTemplates: [...catalog.DEFAULTS[t.id]],
      branding: { valthr: true, logos: true, colors: true, title: true, score: true, text: true },
    },
    privacy: {
      access: 'link',            // link | pin | email | public
      allowedEmails: [],
      watermark: false,
      indexable: false,
      downloadPinHash: null,     // optional second PIN required to download
    },
    // Second, weaker link for sharing with guests (weddings, parties).
    guest: { enabled: false, pinHash: null },
    guestPermissions: {
      download: true,
      downloadOriginal: false,
      zip: false,
      formats: ['web', 'ig_portrait', 'ig_story', 'square'],
      share: t.share,
      social: true,
      socialTemplates: [...catalog.DEFAULTS[t.id]],
    },
    proofing: { enabled: false, limit: null, allowExtra: true, instructions: '', guests: false },
    // For sale: every preview is watermarked, nothing clean can be downloaded,
    // and visitors send a purchase request. Paid orders get a private page
    // with the clean files.
    sale: { enabled: false, price: null, allPrice: null, payment: '', note: '' },
  };
}

module.exports = { TEMPLATES, LEGACY, INTRO_STYLES, FORMATS, SOCIAL_TEMPLATES, FONTS: catalog.FONTS, catalog, get, typeId, identityFor, introFor, defaultSettings };
