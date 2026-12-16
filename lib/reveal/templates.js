'use strict';
// Delivery experiences. Each template sets defaults; every value can be
// overridden per collection in settings/design.
const TEMPLATES = {
  gameday: {
    id: 'gameday',
    name: 'The Game Day',
    tagline: 'Sports campaign',
    intro: true,
    introSeconds: 8,
    theme: 'dark',
    eyebrow: 'VALTHR PRESENTS',
    collectionLabel: 'THE GAME DAY COLLECTION',
    categories: ['Action', 'Emotion', 'Supporters', 'Behind the Scenes'],
    defaultMode: 'story',
    social: ['post', 'story', 'wallpaper', 'matchday', 'collage'],
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
  },
  event: {
    id: 'event',
    name: 'The Event',
    tagline: 'Chapters and moments',
    intro: true,
    introSeconds: 8,
    theme: 'dark',
    eyebrow: 'VALTHR PRESENTS',
    collectionLabel: 'THE EVENT COLLECTION',
    categories: ['Arrival', 'The Moment', 'Celebration', 'Details'],
    defaultMode: 'story',
    chapters: true,
    social: ['post', 'story', 'wallpaper', 'collage'],
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
  },
  property: {
    id: 'property',
    name: 'The Property',
    tagline: 'Architectural presentation',
    intro: true,
    introSeconds: 6,
    theme: 'light',
    eyebrow: 'VALTHR — PROPERTY',
    collectionLabel: 'PROPERTY PHOTOGRAPHY',
    categories: ['Exterior', 'Interior', 'Drone'],
    defaultMode: 'gallery',
    social: ['post', 'story'],
    downloads: ['original', 'web'],
  },
  signature: {
    id: 'signature',
    name: 'The Signature',
    tagline: 'Digital photo book',
    intro: true,
    introSeconds: 9,
    theme: 'dark',
    eyebrow: 'VALTHR — SIGNATURE',
    collectionLabel: 'A PORTRAIT COLLECTION',
    categories: [],
    defaultMode: 'story',
    monoOption: true,
    social: ['post', 'story', 'wallpaper'],
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
  },
  classic: {
    id: 'classic',
    name: 'The Classic',
    tagline: 'Fast gallery, no introduction',
    intro: false,
    introSeconds: 0,
    theme: 'dark',
    eyebrow: 'VALTHR',
    collectionLabel: 'COLLECTION',
    categories: [],
    defaultMode: 'gallery',
    social: ['post', 'story', 'wallpaper'],
    downloads: ['original', 'web', 'ig_portrait', 'ig_story', 'square', 'wallpaper'],
  },
};

const FORMATS = {
  original: { label: 'Original', note: 'Full resolution, untouched file' },
  web: { label: 'Web', note: '2048 px, sRGB JPEG' },
  ig_portrait: { label: 'Instagram portrait', w: 1080, h: 1350 },
  ig_story: { label: 'Instagram Story', w: 1080, h: 1920 },
  square: { label: 'Square', w: 1080, h: 1080 },
  wallpaper: { label: 'Mobile wallpaper', w: 1290, h: 2796 },
};

const SOCIAL_TEMPLATES = {
  post: { label: 'Instagram post', w: 1080, h: 1350 },
  story: { label: 'Instagram Story', w: 1080, h: 1920 },
  wallpaper: { label: 'Wallpaper', w: 1290, h: 2796 },
  matchday: { label: 'Matchday graphic', w: 1080, h: 1350 },
  collage: { label: 'Collage', w: 1080, h: 1350 },
};

function get(id) { return TEMPLATES[id] || TEMPLATES.classic; }

function defaultSettings(templateId) {
  const t = get(templateId);
  return {
    lang: 'is',
    theme: t.theme,
    mono: false,
    intro: t.intro,
    defaultMode: t.defaultMode,
    categories: [...t.categories],
    gameday: { home: '', away: '', homeScore: '', awayScore: '', homeColor: '#ffffff', awayColor: '#8a8a8a', homeLogo: null, awayLogo: null, competition: '' },
    property: { address: '', agency: '' },
    permissions: {
      download: true,
      downloadOriginal: true,
      zip: true,
      formats: [...t.downloads],
      share: true,
      social: true,
      socialTemplates: [...t.social],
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
      share: true,
      social: true,
      socialTemplates: t.social.filter((x) => x !== 'matchday'),
    },
    proofing: { enabled: false, limit: null, allowExtra: true, instructions: '', guests: false },
  };
}

module.exports = { TEMPLATES, FORMATS, SOCIAL_TEMPLATES, get, defaultSettings };
