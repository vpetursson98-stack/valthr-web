/* VALTHR REVEAL — shared catalogue: approved fonts, Social Studio formats and
   templates. Loaded by the browser (window.RevealCatalog) and the server.
   A template is data: a reusable layout component (`base`) plus options and
   default text. The components themselves live in studio.js. */
(function (root) {
  'use strict';

  // Self-hosted (public/reveal/fonts). `css` is what canvas and CSS use.
  const FONTS = {
    bigshoulders: { name: 'Big Shoulders (valthr.com)', css: "'Big Shoulders','Arial Narrow',sans-serif", upper: true, weight: 700, lh: 0.95, track: -0.02 },
    bebas: { name: 'Bebas Neue', css: "'Bebas Neue','Arial Narrow',sans-serif", upper: true, weight: 400, lh: 0.9, track: 0.015 },
    archivo: { name: 'Archivo', css: "'Archivo','Arial Narrow',sans-serif", upper: true, weight: 800, stretch: '75%', lh: 0.92, track: -0.01 },
    playfair: { name: 'Playfair Display', css: "'Playfair Display',Georgia,serif", upper: false, weight: 500, lh: 1.0, track: -0.01 },
    cormorant: { name: 'Cormorant Garamond', css: "'Cormorant Garamond',Georgia,serif", upper: false, weight: 400, lh: 1.0, track: 0 },
    fraunces: { name: 'Fraunces', css: "'Fraunces',Georgia,serif", upper: false, weight: 380, lh: 1.02, track: -0.01 },
    inter: { name: 'Inter', css: "'Inter',-apple-system,'Segoe UI',sans-serif", upper: false, weight: 300, lh: 1.02, track: -0.03 },
  };

  // Export sizes. Print sizes are 300 dpi.
  const FORMATS = {
    post: { w: 1080, h: 1350, is: 'Instagram færsla', en: 'Instagram post' },
    story: { w: 1080, h: 1920, is: 'Instagram story', en: 'Instagram Story' },
    square: { w: 1080, h: 1080, is: 'Ferningur', en: 'Square' },
    landscape: { w: 1920, h: 1080, is: 'Lárétt', en: 'Landscape' },
    phone: { w: 1290, h: 2796, is: 'Bakgrunnur í síma', en: 'Phone wallpaper' },
    desktop: { w: 2560, h: 1440, is: 'Bakgrunnur í tölvu', en: 'Desktop wallpaper' },
    a6: { w: 1240, h: 1748, is: 'A6 kort (prent)', en: 'A6 card (print)' },
    a5: { w: 1748, h: 2480, is: 'A5 kort (prent)', en: 'A5 card (print)' },
    a4: { w: 2480, h: 3508, is: 'A4 plakat (prent)', en: 'A4 poster (print)' },
  };
  const SOCIAL = ['post', 'story', 'square', 'landscape'];
  const CARD = ['a6', 'a5', 'post', 'square', 'story'];
  const POSTER = ['post', 'story', 'a5', 'a4', 'square'];
  const ALL = ['post', 'story', 'square', 'landscape', 'phone', 'desktop', 'a6', 'a5', 'a4'];

  // Text fields. Default values may use tokens resolved from the collection:
  // {title} {client} {first} {date} {year} {location} {home} {away}
  // {homeScore} {awayScore} {competition}
  const FIELDS = {
    title: { is: 'Titill', en: 'Title' },
    subtitle: { is: 'Undirtitill', en: 'Subtitle' },
    small: { is: 'Smáletur', en: 'Small text' },
    greeting: { is: 'Kveðja', en: 'Greeting' },
    names: { is: 'Nöfn', en: 'Names' },
    name: { is: 'Nafn', en: 'Name' },
    role: { is: 'Hlutverk / titill', en: 'Role / title' },
    number: { is: 'Númer', en: 'Number' },
    list: { is: 'Listi (ein lína á hvern)', en: 'List (one per line)', multiline: true },
    masthead: { is: 'Haus', en: 'Masthead' },
    home: { is: 'Heimalið', en: 'Home team' },
    away: { is: 'Gestir', en: 'Away team' },
    homeScore: { is: 'Mörk heima', en: 'Home score' },
    awayScore: { is: 'Mörk gesta', en: 'Away score' },
  };

  const L = (is, en) => ({ is, en });
  // id: { base, label, types, photos, formats, fields: {key: default}, opts }
  const TEMPLATES = {
    // ---- universal
    full: { base: 'full', label: L('Heilskjár', 'Fullscreen photograph'), types: ['*'], photos: 1, formats: ALL, fields: { title: L('{title}', '{title}'), small: L('{date} · {location}', '{date} · {location}') } },
    frame: { base: 'frame', label: L('Einfaldur rammi', 'Minimal frame'), types: ['*'], photos: 1, formats: [...CARD, 'a4'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') } },
    cover: { base: 'cover', label: L('Tímaritsforsíða', 'Editorial magazine cover'), types: ['*'], photos: 1, formats: POSTER, fields: { masthead: L('VALTHR', 'VALTHR'), title: L('{title}', '{title}'), small: L('{date}', '{date}') } },
    polaroid: { base: 'polaroid', label: L('Pólaroid', 'Polaroid'), types: ['*'], photos: 1, formats: [...CARD, 'phone'], fields: { title: L('{title}', '{title}') } },
    filmstrip: { base: 'filmstrip', label: L('Filmurönd', 'Film strip'), types: ['*'], photos: 3, formats: ['story', 'post', 'phone', 'a5'], fields: { small: L('{title} · {year}', '{title} · {year}') } },
    collage: { base: 'collage', label: L('Klippimynd', 'Photo collage'), types: ['*'], photos: 3, formats: [...SOCIAL, 'a5', 'a4'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') } },
    poster: { base: 'poster', label: L('Bíóplakat', 'Cinematic poster'), types: ['*'], photos: 1, formats: POSTER, fields: { title: L('{title}', '{title}'), subtitle: L('Ljósmyndir eftir VALTHR', 'A film by VALTHR'), small: L('{location} · {year}', '{location} · {year}') } },
    wallpaper: { base: 'full', label: L('Bakgrunnur', 'Wallpaper'), types: ['*'], photos: 1, formats: ['phone', 'desktop'], fields: {}, opts: { quiet: true } },
    mono: { base: 'full', label: L('Svarthvítt', 'Black-and-white editorial'), types: ['*'], photos: 1, formats: [...SOCIAL, 'a5', 'a4', 'phone'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') }, opts: { mono: true, editorial: true } },
    type: { base: 'type', label: L('Leturhönnun', 'Minimal typography'), types: ['*'], photos: 1, formats: [...SOCIAL, 'a5', 'a4'], fields: { title: L('{title}', '{title}'), small: L('{date} · {location}', '{date} · {location}') } },

    // ---- family
    fam_collage: { base: 'collage', label: L('Fjölskyldumyndir', 'Family photo collage'), types: ['family'], photos: 4, formats: [...SOCIAL, 'a5', 'a4'], fields: { title: L('{title}', '{title}'), small: L('{year}', '{year}') }, opts: { layout: 4 } },
    memories: { base: 'polaroid', label: L('Minningar', 'Family memories'), types: ['family'], photos: 3, formats: [...CARD, 'a4'], fields: { title: L('Minningar {year}', 'Memories {year}') }, opts: { stack: true } },
    xmas: { base: 'card', label: L('Jólakort', 'Christmas card'), types: ['family'], photos: 1, formats: CARD, fields: { greeting: L('Gleðileg jól', 'Merry Christmas'), subtitle: L('og farsælt komandi ár', 'and a happy new year'), names: L('{title}', '{title}') }, opts: { accent: '#9a2b2b' } },
    birthday: { base: 'card', label: L('Afmæliskort', 'Birthday card'), types: ['family'], photos: 1, formats: CARD, fields: { greeting: L('Til hamingju', 'Happy birthday'), subtitle: L('með daginn', '—'), names: L('{first}', '{first}') } },
    name_poster: { base: 'type', label: L('Nafnaplakat', 'Family name poster'), types: ['family'], photos: 1, formats: ['a4', 'a5', 'post', 'square'], fields: { title: L('{title}', '{title}'), small: L('{location} · {year}', '{location} · {year}') }, opts: { big: true } },
    postcard: { base: 'frame', label: L('Póstkort', 'Personalised postcard'), types: ['family'], photos: 1, formats: ['landscape', 'a6', 'a5'], fields: { title: L('Kveðja frá {location}', 'Greetings from {location}'), small: L('{date}', '{date}') }, opts: { postcard: true } },
    book_cover: { base: 'cover', label: L('Forsíða myndabókar', 'Photo book cover'), types: ['family', 'love'], photos: 1, formats: ['square', 'a4', 'a5', 'post'], fields: { masthead: L('{title}', '{title}'), title: L('{year}', '{year}'), small: L('Myndabók', 'Photo book') }, opts: { book: true } },

    // ---- portrait
    fashion_cover: { base: 'cover', label: L('Tískutímarit', 'Fashion magazine cover'), types: ['portrait'], photos: 1, formats: POSTER, fields: { masthead: L('VALTHR', 'VALTHR'), title: L('{title}', '{title}'), list: L('Portrett\nLjós og skuggi\n{year}', 'The portrait issue\nLight & shadow\n{year}') }, opts: { fashion: true } },
    min_portrait: { base: 'frame', label: L('Mínimalískt portrett', 'Minimal editorial portrait'), types: ['portrait'], photos: 1, formats: [...CARD, 'a4'], fields: { title: L('{title}', '{title}'), small: L('{year}', '{year}') }, opts: { wide: true } },
    bw_portrait: { base: 'full', label: L('Svarthvítt portrett', 'Black-and-white portrait'), types: ['portrait'], photos: 1, formats: [...SOCIAL, 'a4', 'phone'], fields: { title: L('{title}', '{title}'), small: L('{year}', '{year}') }, opts: { mono: true, editorial: true, centered: true } },
    branding: { base: 'split', label: L('Persónulegt vörumerki', 'Personal branding post'), types: ['portrait', 'business'], photos: 1, formats: SOCIAL, fields: { name: L('{title}', '{title}'), role: L('Hönnuður', 'Designer'), small: L('valthr.com', 'valthr.com') } },
    portfolio_cover: { base: 'cover', label: L('Forsíða möppu', 'Portfolio cover'), types: ['portrait'], photos: 1, formats: ['a4', 'a5', 'post', 'square'], fields: { masthead: L('Portfolio', 'Portfolio'), title: L('{title}', '{title}'), small: L('{year}', '{year}') }, opts: { portfolio: true } },
    portrait_poster: { base: 'poster', label: L('Portrettplakat', 'Cinematic portrait poster'), types: ['portrait'], photos: 1, formats: POSTER, fields: { title: L('{title}', '{title}'), subtitle: L('Ljósmyndir eftir VALTHR', 'A film by VALTHR'), small: L('{year}', '{year}') } },

    // ---- event
    ev_collage: { base: 'collage', label: L('Hápunktar', 'Event highlight collage'), types: ['event'], photos: 4, formats: [...SOCIAL, 'a4'], fields: { title: L('{title}', '{title}'), small: L('{date} · {location}', '{date} · {location}') }, opts: { layout: 4 } },
    recap: { base: 'collage', label: L('Samantekt', 'Event recap'), types: ['event'], photos: 3, formats: SOCIAL, fields: { title: L('Samantekt', 'Recap'), small: L('{title} · {date}', '{title} · {date}') }, opts: { band: 'top', big: true } },
    ev_thanks: { base: 'card', label: L('Þakkarkort', 'Thank-you card'), types: ['event'], photos: 1, formats: CARD, fields: { greeting: L('Takk fyrir komuna', 'Thank you'), subtitle: L('{title}', 'for coming to {title}'), names: L('{date}', '{date}') } },
    announcement: { base: 'poster', label: L('Tilkynning', 'Event announcement'), types: ['event', 'business'], photos: 1, formats: POSTER, fields: { title: L('{title}', '{title}'), subtitle: L('{date}', '{date}'), small: L('{location}', '{location}') }, opts: { announce: true } },
    ev_poster: { base: 'cover', label: L('Viðburðarplakat', 'Branded event poster'), types: ['event'], photos: 1, formats: POSTER, fields: { masthead: L('{title}', '{title}'), title: L('{date}', '{date}'), small: L('{location}', '{location}') }, opts: { event: true } },
    celebration: { base: 'polaroid', label: L('Gleðistundir', 'Celebration memories'), types: ['event'], photos: 3, formats: [...CARD, 'a4'], fields: { title: L('{title}', '{title}') }, opts: { stack: true } },

    // ---- love
    save_date: { base: 'card', label: L('Takið daginn frá', 'Save the date'), types: ['love'], photos: 1, formats: CARD, fields: { greeting: L('Takið daginn frá', 'Save the date'), names: L('{title}', '{title}'), subtitle: L('{date} · {location}', '{date} · {location}') }, opts: { romance: true } },
    love_thanks: { base: 'card', label: L('Þakkarkort', 'Thank-you card'), types: ['love'], photos: 1, formats: CARD, fields: { greeting: L('Takk fyrir', 'Thank you'), subtitle: L('fyrir að fagna með okkur', 'for celebrating with us'), names: L('{title}', '{title}') }, opts: { romance: true } },
    wedding_news: { base: 'card', label: L('Brúðkaupstilkynning', 'Wedding announcement'), types: ['love'], photos: 1, formats: CARD, fields: { greeting: L('Nýgift', 'Just married'), names: L('{title}', '{title}'), subtitle: L('{date}', '{date}') }, opts: { romance: true, full: true } },
    anniversary: { base: 'type', label: L('Afmælisplakat', 'Anniversary poster'), types: ['love'], photos: 1, formats: ['a4', 'a5', 'post', 'square'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') }, opts: { big: true, italic: true } },
    love_collage: { base: 'collage', label: L('Klippimynd', 'Couples photo collage'), types: ['love'], photos: 3, formats: [...SOCIAL, 'a5'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') } },
    romantic: { base: 'full', label: L('Rómantískt', 'Romantic editorial'), types: ['love'], photos: 1, formats: [...SOCIAL, 'a4', 'phone'], fields: { title: L('{title}', '{title}'), small: L('{date}', '{date}') }, opts: { centered: true, italic: true } },

    // ---- business
    spotlight: { base: 'split', label: L('Starfsmaður í kastljósi', 'Employee spotlight'), types: ['business'], photos: 1, formats: SOCIAL, fields: { name: L('Nafn Nafnsson', 'Jane Doe'), role: L('Verkefnastjóri', 'Project manager'), small: L('Kynnum teymið', 'Meet the team') }, opts: { kicker: true } },
    profile: { base: 'frame', label: L('Prófílmynd', 'Professional profile'), types: ['business'], photos: 1, formats: ['square', 'post'], fields: { title: L('Nafn Nafnsson', 'Jane Doe'), small: L('Verkefnastjóri', 'Project manager') }, opts: { profile: true } },
    brand_post: { base: 'full', label: L('Fyrirtækjafærsla', 'Branded company post'), types: ['business'], photos: 1, formats: SOCIAL, fields: { title: L('{title}', '{title}'), small: L('{client}', '{client}') }, opts: { bar: true } },
    corp_recap: { base: 'collage', label: L('Samantekt viðburðar', 'Corporate event recap'), types: ['business'], photos: 3, formats: SOCIAL, fields: { title: L('{title}', '{title}'), small: L('{date} · {location}', '{date} · {location}') }, opts: { band: 'top' } },
    team_intro: { base: 'lineup', label: L('Kynning á teymi', 'Team introduction'), types: ['business'], photos: 1, formats: SOCIAL, fields: { title: L('Teymið', 'The team'), list: L('Nafn Nafnsson\nNafn Nafnsdóttir\nNafn Nafnsson', 'Jane Doe\nJohn Smith\nAlex Morgan') }, opts: { clean: true } },

    // ---- sport
    gameday: { base: 'scoreboard', label: L('Leikdagur', 'Game Day'), types: ['sport'], photos: 1, formats: [...SOCIAL, 'a4'], fields: { home: L('{home}', '{home}'), away: L('{away}', '{away}'), small: L('{competition}', '{competition}') }, opts: { vs: true } },
    final_score: { base: 'scoreboard', label: L('Lokatölur', 'Final score'), types: ['sport'], photos: 1, formats: [...SOCIAL, 'a4'], fields: { home: L('{home}', '{home}'), away: L('{away}', '{away}'), homeScore: L('{homeScore}', '{homeScore}'), awayScore: L('{awayScore}', '{awayScore}'), small: L('{competition}', '{competition}') } },
    player: { base: 'player', label: L('Leikmaður í kastljósi', 'Player spotlight'), types: ['sport'], photos: 1, formats: [...SOCIAL, 'a4', 'phone'], fields: { name: L('Nafn', 'Player name'), number: L('10', '10'), small: L('{home}', '{home}') } },
    highlights: { base: 'collage', label: L('Hápunktar leiksins', 'Match highlights'), types: ['sport'], photos: 3, formats: SOCIAL, fields: { title: L('{home} {homeScore}–{awayScore} {away}', '{home} {homeScore}–{awayScore} {away}'), small: L('{competition}', '{competition}') }, opts: { colors: true } },
    potm: { base: 'player', label: L('Maður leiksins', 'Player of the match'), types: ['sport'], photos: 1, formats: SOCIAL, fields: { name: L('Nafn', 'Player name'), number: L('10', '10'), small: L('Maður leiksins', 'Player of the match') }, opts: { potm: true } },
    lineup: { base: 'lineup', label: L('Byrjunarlið', 'Starting lineup'), types: ['sport'], photos: 1, formats: ['post', 'story', 'square'], fields: { title: L('Byrjunarlið', 'Starting XI'), list: L('1 Nafn\n2 Nafn\n3 Nafn\n4 Nafn\n5 Nafn', '1 Name\n2 Name\n3 Name\n4 Name\n5 Name') } },
    sport_cover: { base: 'cover', label: L('Íþróttatímarit', 'Sports magazine cover'), types: ['sport'], photos: 1, formats: POSTER, fields: { masthead: L('VALTHR', 'VALTHR'), title: L('{home}', '{home}'), list: L('{home} {homeScore}–{awayScore} {away}\n{competition}', '{home} {homeScore}–{awayScore} {away}\n{competition}') }, opts: { sport: true } },
  };

  // What each collection type shows by default (the photographer can add more).
  const DEFAULTS = {
    sport: ['gameday', 'final_score', 'player', 'highlights', 'potm', 'lineup', 'sport_cover', 'full', 'wallpaper'],
    family: ['fam_collage', 'memories', 'xmas', 'birthday', 'name_poster', 'postcard', 'book_cover', 'polaroid', 'frame', 'wallpaper'],
    portrait: ['fashion_cover', 'min_portrait', 'bw_portrait', 'branding', 'portfolio_cover', 'portrait_poster', 'type', 'wallpaper'],
    event: ['ev_collage', 'recap', 'ev_thanks', 'announcement', 'ev_poster', 'celebration', 'filmstrip', 'full', 'wallpaper'],
    love: ['save_date', 'love_thanks', 'wedding_news', 'anniversary', 'love_collage', 'romantic', 'book_cover', 'polaroid', 'filmstrip', 'wallpaper'],
    business: ['spotlight', 'profile', 'brand_post', 'corp_recap', 'team_intro', 'branding', 'announcement', 'frame', 'full'],
  };

  const api = { FONTS, FORMATS, FIELDS, TEMPLATES, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RevealCatalog = api;
})(typeof window !== 'undefined' ? window : this);
