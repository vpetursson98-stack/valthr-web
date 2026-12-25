/* VALTHR REVEAL — client experience.
   Vanilla JS, no build step. Animation uses the Web Animations API. */
(function () {
  'use strict';

  const B = JSON.parse(document.getElementById('rv-boot').textContent);
  const app = document.getElementById('rv-app');
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BASE = document.documentElement.dataset.base || '/myndir';
  const API = `${BASE}/api/${encodeURIComponent(B.slug)}`;
  const byId = new Map(B.photos.map((p, i) => [p.id, Object.assign(p, { i })]));
  const SIZES = { thumb: 480, md: 1080, lg: 1800, xl: 2560 };
  const I18N = window.RevealI18n;
  const L = B.lang || 'is';
  const t = (k, ...a) => I18N.t(L, k, ...a);

  root.dataset.type = B.type;
  if (B.gameday) {
    root.style.setProperty('--accent-a', B.gameday.homeColor || '#f5f5f5');
    root.style.setProperty('--accent-b', B.gameday.awayColor || '#8a8a8a');
  }

  // ---------------------------------------------------------------- helpers
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };
  const ICON = {
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    down: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/>',
    share: '<path d="M12 15V4m0 0L8 8m4-4 4 4M6 12v8h12v-8"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    left: '<path d="M15 5l-7 7 7 7"/>',
    right: '<path d="M9 5l7 7-7 7"/>',
    play: '<path d="M8 5v14l11-7z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    select: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    replay: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>',
    studio: '<rect x="4" y="3" width="16" height="18"/><path d="M4 15l5-4 4 3 3-2 4 3"/>',
    zip: '<path d="M6 3h9l3 3v15H6zM11 3v2m0 2v2m0 2v2"/><rect x="9.5" y="14" width="3" height="3"/>',
  };
  const icon = (name, label, attrs = {}) => h('button', Object.assign({ class: 'rv-icon', type: 'button', 'aria-label': label, title: label, html: `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>` }, attrs));
  const img = (id, size) => `${API}/i/${id}/${size}`;
  function srcset(p) {
    const longEdge = Math.max(p.w, p.h);
    return Object.entries(SIZES).map(([name, edge]) => {
      const e = Math.min(edge, longEdge);
      const w = p.w >= p.h ? e : Math.round(e * p.w / p.h);
      return `${img(p.id, name)} ${w}w`;
    }).join(', ');
  }
  function picture(p, sizes, { eager = false, cls } = {}) {
    const el = h('img', {
      src: img(p.id, 'md'), srcset: srcset(p), sizes, width: p.w, height: p.h,
      alt: `${B.title} — ${t('photoN', p.i + 1)}`, loading: eager ? 'eager' : 'lazy', decoding: 'async',
      class: cls, draggable: 'false',
    });
    const done = () => el.classList.add('is-loaded');
    if (el.complete && el.naturalWidth) done(); else el.addEventListener('load', done, { once: true });
    return el;
  }
  const fmtBytes = (b) => b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
  const fmtDate = (d, opts) => I18N.fmtDate(L, d, opts);
  function toast(msg, ms = 2600) {
    document.querySelectorAll('.rv-toast').forEach((x) => x.remove());
    const el = h('div', { class: 'rv-toast', role: 'status' }, msg);
    document.body.append(el);
    setTimeout(() => el.remove(), ms);
  }
  const post = (path, body) => fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function preload(src) {
    return new Promise((res) => { const i = new Image(); i.onload = i.onerror = () => res(i); i.src = src; });
  }
  function anim(el, frames, opts) {
    if (!el) return Promise.resolve();
    const a = el.animate(frames, Object.assign({ fill: 'forwards', easing: 'cubic-bezier(.2,.7,.1,1)' }, opts));
    return a.finished.catch(() => {});
  }

  // ------------------------------------------------------------------ state
  const favKey = `rv_fav_${B.id}`;
  const state = {
    mode: localStorage.getItem(`rv_mode_${B.id}`) || B.defaultMode || 'gallery',
    cat: null,
    favOnly: false,
    q: '',
    sort: 'order',
    selecting: false,
    selected: new Set(),
    favs: new Set([...(B.favourites || []), ...JSON.parse(localStorage.getItem(favKey) || '[]')].filter((id) => byId.has(id))),
    mono: B.mono,
  };
  function saveFavs() { localStorage.setItem(favKey, JSON.stringify([...state.favs])); }
  function toggleFav(id, on = !state.favs.has(id)) {
    on ? state.favs.add(id) : state.favs.delete(id);
    saveFavs();
    post('/favourites', { photoId: id, on }).catch(() => {});
    document.querySelectorAll(`[data-fav="${id}"]`).forEach((b) => { b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll(`.rv-tile[data-id="${id}"]`).forEach((t) => t.classList.toggle('is-fav', on));
    updateFavChip();
    renderProofBar();
    renderSaleBar();
  }
  function visible() {
    let list = B.photos.slice();
    if (state.cat) list = list.filter((p) => p.cat === state.cat);
    if (state.favOnly) list = list.filter((p) => state.favs.has(p.id));
    if (state.q) { const q = state.q.toLowerCase(); list = list.filter((p) => (p.fn || '').toLowerCase().includes(q)); }
    if (state.sort === 'time') list.sort((a, b) => (a.t || 0) - (b.t || 0));
    if (state.sort === 'name') list.sort((a, b) => (a.fn || '').localeCompare(b.fn || '', undefined, { numeric: true }));
    return list;
  }

  // =================================================================== INTRO
  const seenKey = `rv_seen_${B.id}`;
  const params = new URLSearchParams(location.search);
  // Reduced motion: no automatic intro, but an explicit replay plays a calm version.
const wantIntro = B.intro && B.photos.length > 0 && (params.has('replay') || (!reduceMotion && !localStorage.getItem(seenKey)));

  async function playIntro(audio) {
    document.body.classList.add('is-locked');
    const io = B.introOptions || {};
    const frameIds = (B.design.reveal && B.design.reveal.length ? B.design.reveal : B.photos.slice(0, 8).map((p) => p.id)).slice(0, 10);
    const big = innerWidth > 1100 || innerHeight > 1100;
    const frame = (p) => ({ src: img(p.id, big ? 'lg' : 'md'), w: p.w, h: p.h, o: p.o });
    const frames = frameIds.map((id) => byId.get(id)).filter(Boolean).map(frame);
    const cover = byId.get(B.design.cover) || B.photos[0];
    const hero = { src: img(cover.id, big ? 'xl' : 'lg'), w: cover.w, h: cover.h, o: cover.o };
    // Start loading the first frames and the hero while the logo plays.
    frames.slice(0, 4).concat(hero).forEach((f) => preload(f.src));
    const gd = B.gameday && B.gameday.home && B.gameday.away ? B.gameday : null;
    const run = window.RevealCinema.play({
      mount: app,
      style: io.style || 'energy',
      seconds: io.seconds || B.introSeconds || 9,
      identity: B.identity,
      reduced: reduceMotion,
      audio,
      frames: frames.length ? frames : [hero],
      hero,
      labels: { skip: t('skipIntro'), dialog: B.title, sound: t('soundToggle') },
      text: {
        eyebrow: B.eyebrow || t('presents'),
        title: B.title,
        teams: gd ? { home: gd.home, away: gd.away, homeColor: gd.homeColor, awayColor: gd.awayColor } : null,
        label: B.collectionLabel || '',
        meta: [B.location, fmtDate(B.date)].filter(Boolean).join('  ·  '),
        message: io.message && B.message ? B.message : '',
        words: captionWords(),
        word: (gd ? gd.home : (B.clientName || B.title || '').split(/[\s&]+/)[0]) || 'VALTHR',
      },
    });
    await run.done;
    localStorage.setItem(seenKey, String(Date.now()));
    if (params.has('replay')) history.replaceState(null, '', location.pathname);
    document.body.classList.remove('is-locked');
  }

  // Asks once whether to play the photographer's music. Browsers block
  // audio without a tap, and sound should never start uninvited.
  function soundChoice() {
    return new Promise((resolve) => {
      const go = (withSound) => {
        let audio = null;
        if (withSound) { audio = new Audio(B.music.url); audio.preload = 'auto'; audio.loop = false; }
        el.remove();
        resolve(audio);
      };
      const el = h('div', { class: 'rc-start', role: 'dialog', 'aria-modal': 'true', 'aria-label': B.title },
        h('div', { class: 'rc-start__inner' },
          h('p', { class: 'rv-eyebrow' }, t('begin')),
          h('h1', { class: 'rc-start__title' }, B.title),
          h('div', { class: 'rc-start__row' },
            h('button', { class: 'rv-btn rv-btn--solid', type: 'button', onclick: () => go(true) }, `♪ ${t('soundOn')}`),
            h('button', { class: 'rv-btn', type: 'button', onclick: () => go(false) }, t('soundOff'))),
          B.music.name ? h('small', null, t('musicCredit', B.music.name)) : null));
      app.append(el);
      el.querySelector('button').focus();
    });
  }

  // Short words laid over the sequence. Sport only: the other identities
  // let the photographs speak.
  function captionWords() {
    if (B.type === 'sport') {
      const gd = B.gameday || {};
      return ['', '', L === 'is' ? 'LEIK' : 'GAME', '', L === 'is' ? 'DAGUR.' : 'DAY.', gd.homeScore !== '' && gd.homeScore != null ? `${gd.homeScore}–${gd.awayScore}` : ''];
    }
    return [];
  }

  // ============================================================ COLLECTION
  let main, gridWrap, filtersEl, favChip;

  function renderCollection() {
    app.innerHTML = '';
    document.body.classList.toggle('is-mono', !!state.mono);
    app.append(hero());
    if (B.message && ['family', 'portrait', 'event', 'love'].includes(B.type)) app.append(note());
    app.append(toolbar());
    main = h('main', { id: 'rv-main', class: 'rv-main', tabindex: '-1' });
    app.append(main);
    renderMode();
    app.append(footer());
  }

  function hero() {
    const cover = byId.get(B.design.cover) || B.photos[0];
    const content = h('div', { class: 'rv-hero__content' });
    content.append(h('p', { class: 'rv-eyebrow', style: { color: 'rgba(245,245,245,.7)' } }, B.eyebrow || 'VALTHR'));
    if (B.gameday && B.gameday.home) {
      const gd = B.gameday;
      const team = (name, color, logo) => h('div', { class: 'rv-score__team' },
        logo ? h('img', { src: logo, alt: '' }) : null,
        h('span', { class: 'rv-score__name', style: { '--c': color } }, name));
      const s = h('div', { class: 'rv-score' }, team(gd.home, gd.homeColor, gd.homeLogo),
        gd.homeScore !== '' && gd.homeScore != null ? h('div', { class: 'rv-score__pts', 'aria-label': `${gd.homeScore}–${gd.awayScore}` }, String(gd.homeScore), h('i', null, '–'), String(gd.awayScore)) : h('div', { class: 'rv-score__pts' }, h('i', null, 'vs')),
        team(gd.away, gd.awayColor, gd.awayLogo));
      if (gd.competition) s.append(h('div', { class: 'rv-score__comp' }, gd.competition));
      s.querySelectorAll('.rv-score__name').forEach((n) => n.style.setProperty('--c', n.style.getPropertyValue('--c')));
      content.append(s);
      content.append(h('p', { class: 'rv-hero__label' }, B.collectionLabel));
    } else if (B.property && B.property.address) {
      content.append(h('h1', { class: 'rv-address rv-display' }, B.property.address));
      content.append(h('p', { class: 'rv-hero__label' }, [B.collectionLabel, B.property.agency].filter(Boolean).join(' · ')));
    } else {
      content.append(h('h1', { class: 'rv-hero__title rv-display' }, B.title));
      content.append(h('p', { class: 'rv-hero__label' }, B.collectionLabel));
    }
    content.append(h('div', { class: 'rv-hero__meta' },
      [B.location, fmtDate(B.date), t('photos', B.stats.count), B.permissions.download ? fmtBytes(B.stats.bytes) : null]
        .filter(Boolean).map((t) => h('span', { class: 'rv-meta' }, t))));
    const el = h('header', { class: 'rv-hero' },
      // The hero is object-fit: cover, so on a tall phone it needs the width
      // that fills the screen height, not just 100vw.
      cover ? picture(cover, `${Math.ceil(Math.max(innerWidth, innerHeight * cover.w / cover.h))}px`, { eager: true, cls: 'rv-hero__img is-loaded' }) : null,
      content,
      h('div', { class: 'rv-hero__cue', 'aria-hidden': 'true' }, t('scroll')));
    if (cover) el.querySelector('img').setAttribute('fetchpriority', 'high');
    if (!reduceMotion && cover) {
      const im = el.querySelector('img');
      anim(im, [{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 2400 });
      [...content.children].forEach((c, i) => anim(c, [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 1000, delay: 150 + i * 90 }));
    }
    return el;
  }

  function note() {
    return h('section', { class: 'rv-note', 'aria-label': t('aNote') },
      h('p', { class: 'rv-eyebrow' }, B.clientName ? t('forName', B.clientName) : t('aNote')),
      h('div', null, h('p', null, B.message), h('div', { class: 'rv-note__sig' }, '— Valþór')));
  }

  function toolbar() {
    const modes = h('div', { class: 'rv-modes', role: 'group', 'aria-label': t('viewingMode') },
      ['gallery', 'story', 'cinema'].map((m) => h('button', { type: 'button', 'aria-pressed': String(state.mode === m), 'data-mode': m, onclick: () => setMode(m) }, t(`mode.${m}`).toUpperCase())));
    const actions = h('div', { class: 'rv-bar__actions' });
    if (B.role === 'guest') actions.append(h('span', { class: 'rv-badge' }, t('guestBadge')));
    if (B.intro) actions.append(icon('replay', t('replay'), { onclick: () => { location.search = '?replay=1'; } }));
    actions.append(icon('select', t('select'), { 'data-act': 'select', 'aria-pressed': 'false', onclick: (e) => toggleSelecting(e.currentTarget) }));
    if (B.permissions.zip) actions.append(icon('zip', t('downloadAll'), { onclick: () => zipMenu(null) }));
    const other = L === 'is' ? 'en' : 'is';
    actions.append(h('button', { class: 'rv-lang', type: 'button', lang: other, 'aria-label': `${t('language')}: ${other === 'is' ? 'Íslenska' : 'English'}`, onclick: () => { const u = new URL(location.href); u.searchParams.set('lang', other); u.searchParams.delete('replay'); location.href = u.toString(); } }, other.toUpperCase()));

    filtersEl = h('div', { class: 'rv-filters', role: 'toolbar', 'aria-label': t('selectionLabel') });
    renderFilters();

    return h('nav', { class: 'rv-bar', 'aria-label': 'Collection' },
      h('div', { class: 'rv-bar__row' },
        h('div', { class: 'rv-bar__brand' },
          h('a', { class: 'rv-bar__logo', href: '/', 'aria-label': `VALTHR · ${t('site.home')}` }, h('img', { src: `${BASE}/static/logo-grunge-dark.png`, alt: 'VALTHR' })),
          h('a', { class: 'rv-bar__title', href: '#rv-main', onclick: (e) => { e.preventDefault(); scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' }); } }, B.title)),
        modes, actions),
      filtersEl);
  }

  function renderFilters() {
    filtersEl.innerHTML = '';
    const chip = (label, pressed, onclick, n) => h('button', { class: 'rv-chip', type: 'button', 'aria-pressed': String(pressed), onclick }, label, n != null ? h('small', null, String(n)) : null);
    filtersEl.append(chip(t('all'), !state.cat && !state.favOnly, () => { state.cat = null; state.favOnly = false; refresh(); }, B.photos.length));
    for (const c of B.categories) filtersEl.append(chip(c, state.cat === c, () => { state.cat = state.cat === c ? null : c; refresh(); }, B.photos.filter((p) => p.cat === c).length));
    favChip = chip(`♥ ${t('favourites')}`, state.favOnly, () => { state.favOnly = !state.favOnly; refresh(); }, state.favs.size);
    filtersEl.append(favChip);
    if (state.mode === 'gallery') {
      const sort = h('select', { class: 'rv-select', 'aria-label': t('sortLabel'), onchange: (e) => { state.sort = e.target.value; renderMode(); } },
        h('option', { value: 'order' }, t('sortCurated')), h('option', { value: 'time' }, t('sortTime')), h('option', { value: 'name' }, t('sortName')));
      sort.value = state.sort;
      filtersEl.append(sort);
      if (B.photos.length > 24) {
        const search = h('input', { class: 'rv-search', type: 'search', placeholder: t('searchFilename'), 'aria-label': t('searchFilename'), value: state.q });
        let st;
        search.addEventListener('input', () => { clearTimeout(st); st = setTimeout(() => { state.q = search.value.trim(); renderMode(); }, 180); });
        filtersEl.append(search);
      }
    }
    if (B.monoOption) filtersEl.append(chip(t('bw'), state.mono, () => { state.mono = !state.mono; document.body.classList.toggle('is-mono', state.mono); renderFilters(); }));
  }
  function updateFavChip() { if (favChip) favChip.querySelector('small').textContent = state.favs.size; }
  function refresh() { renderFilters(); renderMode(); }

  function setMode(m) {
    if (m === 'cinema') return openCinema(visible(), 0);
    state.mode = m;
    localStorage.setItem(`rv_mode_${B.id}`, m);
    document.querySelectorAll('.rv-modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    refresh();
    const bar = document.querySelector('.rv-bar');
    if (bar && bar.getBoundingClientRect().top > 1) return;
    const y = document.querySelector('.rv-hero').offsetHeight;
    scrollTo({ top: y, behavior: 'auto' });
  }

  function renderMode() {
    if (!main) return;
    main.innerHTML = '';
    const list = visible();
    if (!list.length) {
      main.append(h('p', { class: 'rv-empty' }, state.favOnly ? t('noFavourites') : t('noMatch')));
      return;
    }
    if (state.mode === 'story' && !state.q) renderStory(list); else renderGallery(list);
  }

  // ---------------------------------------------------------------- gallery
  let resizeT;
  function renderGallery(list) {
    gridWrap = h('div', { class: `rv-gallery${state.selecting ? ' rv-selecting' : ''}` });
    main.append(gridWrap);
    layoutGallery(list);
    const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(() => gridWrap.isConnected && layoutGallery(list), 120); };
    removeEventListener('resize', renderGallery._r || (() => {}));
    renderGallery._r = onResize;
    addEventListener('resize', onResize);
  }
  function layoutGallery(list) {
    const W = gridWrap.clientWidth - parseFloat(getComputedStyle(gridWrap).paddingLeft) * 2;
    const gap = parseFloat(getComputedStyle(gridWrap).rowGap) || 8;
    const target = W < 520 ? 150 : W < 900 ? 220 : W < 1500 ? 300 : 360;
    gridWrap.innerHTML = '';
    let row = [], ratioSum = 0;
    const flush = (last) => {
      if (!row.length) return;
      const avail = W - gap * (row.length - 1);
      let height = avail / ratioSum;
      if (last && height > target * 1.25) height = target;
      const r = h('div', { class: 'rv-row' });
      row.forEach((p) => r.append(tile(p, Math.floor((p.w / p.h) * height), Math.round(height), list)));
      gridWrap.append(r);
      row = []; ratioSum = 0;
    };
    for (const p of list) {
      row.push(p);
      ratioSum += p.w / p.h;
      if ((W - gap * (row.length - 1)) / ratioSum < target) flush(false);
    }
    flush(true);
  }
  function tile(p, w, hgt, list) {
    const fav = state.favs.has(p.id);
    const el = h('div', {
      class: `rv-tile${fav ? ' is-fav' : ''}${state.selected.has(p.id) ? ' is-selected' : ''}`,
      'data-id': p.id, style: { width: `${w}px`, height: `${hgt}px`, backgroundColor: p.c || '' },
      role: 'button', tabindex: '0', 'aria-label': `${t('openPhoto', p.i + 1)}${p.cat ? `, ${p.cat}` : ''}`,
    });
    el.append(picture(p, `${w}px`));
    el.append(h('span', { class: 'rv-tile__check', 'aria-hidden': 'true' }));
    const favBtn = icon('heart', t('favourite'), { 'data-fav': p.id, 'aria-pressed': String(fav), class: `rv-icon${fav ? ' is-on' : ''}` });
    favBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleFav(p.id); });
    el.append(h('div', { class: 'rv-tile__ui' }, favBtn));
    const open = () => {
      if (state.selecting) return toggleSelect(p.id, el);
      openLightbox(list, list.indexOf(p));
    };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return el;
  }

  // -------------------------------------------------------------- selection
  let selbar;
  function toggleSelecting(btn) {
    state.selecting = !state.selecting;
    if (btn) btn.setAttribute('aria-pressed', String(state.selecting));
    if (!state.selecting) state.selected.clear();
    if (state.mode !== 'gallery' && state.selecting) setMode('gallery');
    else renderMode();
    renderSelbar();
  }
  function toggleSelect(id, el) {
    state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
    el.classList.toggle('is-selected', state.selected.has(id));
    renderSelbar();
  }
  function renderSelbar() {
    if (selbar) selbar.remove();
    selbar = null;
    if (!state.selecting) return;
    const n = state.selected.size;
    selbar = h('div', { class: 'rv-selbar', role: 'region', 'aria-label': t('selectionLabel') },
      h('span', { class: 'rv-selbar__n' }, t('selectedN', n)),
      h('button', { class: 'rv-btn', type: 'button', disabled: !n, 'aria-label': t('favourite'), onclick: () => { state.selected.forEach((id) => toggleFav(id, true)); toast(t('addedFavN', n)); } }, '♥'),
      B.permissions.zip ? h('button', { class: 'rv-btn', type: 'button', disabled: !n, onclick: () => zipMenu([...state.selected]) }, t('download')) : null,
      h('button', { class: 'rv-btn', type: 'button', onclick: () => toggleSelecting(document.querySelector('.rv-bar [data-act="select"]')) }, t('done')));
    document.body.append(selbar);
  }

  // ------------------------------------------------------------------ story
  function renderStory(list) {
    const allowed = new Set(list.map((p) => p.id));
    let blocks = (B.design.story || []).map((b) => b.type === 'quote' ? b : Object.assign({}, b, { ids: (b.ids || []).filter((id) => allowed.has(id)) }))
      .filter((b) => b.type === 'quote' || b.ids.length);
    // Drop chapter titles that have no photographs after them.
    blocks = blocks.filter((b, i) => b.type !== 'quote' || (blocks[i + 1] && blocks[i + 1].type !== 'quote'));
    const used = new Set(blocks.flatMap((b) => b.ids || []));
    list.filter((p) => !used.has(p.id)).forEach((p) => blocks.push({ type: p.o === 'portrait' ? 'portrait' : 'full', ids: [p.id] }));

    const story = h('div', { class: 'rv-story' });
    let n = 0, chapter = 0;
    const fig = (id, sizes) => {
      const p = byId.get(id);
      n++;
      const f = h('figure', { class: 'rv-reveal', style: { aspectRatio: `${p.w} / ${p.h}`, backgroundColor: p.c || '' }, tabindex: '0', role: 'button', 'aria-label': t('openPhoto', p.i + 1) },
        picture(p, sizes), h('figcaption', { class: 'rv-num' }, String(n).padStart(3, '0')));
      const open = () => openLightbox(list, list.indexOf(p));
      f.addEventListener('click', open);
      f.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
      return f;
    };
    for (const b of blocks) {
      const fixed = (ids) => { while (ids.length < 2) ids.push(ids[0]); return ids; };
      let el;
      switch (b.type) {
        case 'quote':
          chapter++;
          el = h('section', { class: 'rv-s-quote rv-reveal' },
            h('p', { class: 'rv-eyebrow' }, B.chapters ? `${t('chapter')} ${String(chapter).padStart(2, '0')}` : `${String(chapter).padStart(2, '0')}`),
            h('h2', { class: 'rv-display' }, b.text));
          break;
        case 'full': el = h('section', { class: 'rv-s-full' }, fig(b.ids[0], '100vw')); break;
        case 'portrait': el = h('section', { class: 'rv-s-portrait' }, fig(b.ids[0], '(max-width:720px) 90vw, 62vh')); break;
        case 'pair': el = b.ids.length > 1 ? h('section', { class: 'rv-s-pair' }, fig(b.ids[0], '50vw'), fig(b.ids[1], '50vw')) : h('section', { class: 'rv-s-portrait' }, fig(b.ids[0], '62vh')); break;
        case 'offset': el = b.ids.length > 1 ? h('section', { class: `rv-s-offset${b.flip ? ' is-flip' : ''}` }, fig(b.ids[0], '(max-width:720px) 100vw, 64vw'), fig(b.ids[1], '(max-width:720px) 70vw, 32vw')) : h('section', { class: 'rv-s-full' }, fig(b.ids[0], '100vw')); break;
        case 'trio':
          el = b.ids.length === 3 ? h('section', { class: 'rv-s-trio' }, fig(b.ids[0], '66vw'), fig(b.ids[1], '33vw'), fig(b.ids[2], '66vw'))
            : h('section', { class: 'rv-s-pair' }, ...fixed(b.ids.slice()).slice(0, 2).map((id) => fig(id, '50vw')));
          break;
        default: continue;
      }
      story.append(el);
    }
    story.append(h('section', { class: 'rv-s-quote rv-s-quote--end rv-reveal' },
      h('p', { class: 'rv-eyebrow' }, t('photos', list.length)),
      h('h2', { class: 'rv-display' }, B.type === 'sport' ? t('end.gameday') : t('end')),
      h('button', { class: 'rv-btn', type: 'button', onclick: () => setMode('gallery') }, t('viewAllGallery'))));
    main.append(story);
    observeReveal(story);
  }
  function observeReveal(scope) {
    const els = scope.querySelectorAll('.rv-reveal');
    if (reduceMotion || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-in')); return; }
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    els.forEach((e) => io.observe(e));
  }

  // -------------------------------------------------------------- lightbox
  function openLightbox(list, index) {
    if (index < 0) index = 0;
    let i = index;
    let zoom = 1, tx = 0, ty = 0;
    const prevFocus = document.activeElement;
    document.body.classList.add('is-locked');
    const track = h('div', { class: 'rv-lb__track' });
    const stage = h('div', { class: 'rv-lb__stage' }, track);
    const count = h('span', { class: 'rv-lb__count', 'aria-live': 'polite' });
    const name = h('span', { class: 'rv-lb__name' });
    const exif = h('span', { class: 'rv-lb__exif' });
    const favBtn = icon('heart', `${t('favourite')} (F)`);
    const top = h('div', { class: 'rv-lb__top' }, count);
    if (B.permissions.social) top.append(icon('studio', t('studio'), { onclick: () => ensureDownloads().then((ok) => ok && window.RevealStudio && RevealStudio.open({ boot: B, api: API, photoId: list[i].id, favs: [...state.favs], selected: [...state.selected] })) }));
    if (B.permissions.share) top.append(icon('share', t('share'), { onclick: () => share(list[i]) }));
    if (B.permissions.download) top.append(icon('down', `${t('download')} (D)`, { onclick: () => downloadMenu(list[i]) }));
    top.append(favBtn, icon('close', `${t('close')} (Esc)`, { onclick: close }));
    const lb = h('div', { class: 'rv-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('viewer') },
      top, stage,
      h('button', { class: 'rv-lb__nav rv-lb__nav--prev', type: 'button', 'aria-label': t('previous'), html: `<svg viewBox="0 0 24 24">${ICON.left}</svg>`, onclick: () => go(-1) }),
      h('button', { class: 'rv-lb__nav rv-lb__nav--next', type: 'button', 'aria-label': t('next'), html: `<svg viewBox="0 0 24 24">${ICON.right}</svg>`, onclick: () => go(1) }),
      h('div', { class: 'rv-lb__bottom' }, h('div', { class: 'rv-lb__info' }, name, exif)));
    stage.append(lb.querySelector('.rv-lb__nav--prev'), lb.querySelector('.rv-lb__nav--next'));
    document.body.append(lb);
    favBtn.addEventListener('click', () => { toggleFav(list[i].id); syncFav(); });
    favBtn.focus({ preventScroll: true });

    const slides = [-1, 0, 1].map(() => h('div', { class: 'rv-lb__slide' }));
    track.append(...slides);
    function fill(slide, idx) {
      slide.innerHTML = '';
      const p = list[idx];
      if (!p) return;
      const el = h('img', { srcset: srcset(p), sizes: '100vw', src: img(p.id, 'lg'), alt: t('photoN', p.i + 1), draggable: 'false' });
      slide.append(el);
    }
    function syncFav() {
      const on = state.favs.has(list[i].id);
      favBtn.classList.toggle('is-on', on);
      favBtn.setAttribute('aria-pressed', String(on));
      favBtn.dataset.fav = list[i].id;
    }
    function render() {
      fill(slides[0], i - 1); fill(slides[1], i); fill(slides[2], i + 1);
      setTrack(0, false);
      resetZoom();
      const p = list[i];
      count.textContent = `${String(i + 1).padStart(3, '0')} / ${String(list.length).padStart(3, '0')}`;
      name.textContent = p.fn || '';
      exif.textContent = [p.cat, p.x].filter(Boolean).join('  ·  ');
      syncFav();
      // warm the next image
      if (list[i + 2]) preload(img(list[i + 2].id, 'lg'));
    }
    function setTrack(dx, animate) {
      track.style.transition = animate ? 'transform .45s cubic-bezier(.2,.7,.1,1)' : 'none';
      track.style.transform = `translateX(calc(-100% + ${dx}px))`;
    }
    function go(d) {
      const ni = i + d;
      if (ni < 0 || ni >= list.length) { setTrack(0, true); return; }
      if (reduceMotion) { i = ni; render(); return; }
      setTrack(-d * stage.clientWidth, true);
      setTimeout(() => { i = ni; render(); }, 420);
    }
    // zoom
    const cur = () => slides[1].querySelector('img');
    function applyZoom() {
      const el = cur();
      if (!el) return;
      el.style.transformOrigin = '50% 50%';
      el.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
      el.style.cursor = zoom > 1 ? 'grab' : 'zoom-in';
    }
    function resetZoom() { zoom = 1; tx = 0; ty = 0; applyZoom(); }
    function zoomAt(z, cx, cy) {
      const el = cur(); if (!el) return;
      const r = el.getBoundingClientRect();
      const ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
      const nz = Math.min(5, Math.max(1, z));
      const k = nz / zoom;
      tx -= ox * (k - 1); ty -= oy * (k - 1);
      zoom = nz;
      if (zoom === 1) { tx = 0; ty = 0; }
      applyZoom();
    }
    stage.addEventListener('dblclick', (e) => zoomAt(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY));
    stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); }, { passive: false });

    // pointer: swipe, pan, pinch, double-tap
    const pts = new Map();
    let start = null, pinch = null, lastTap = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
        start = null;
      } else {
        start = { x: e.clientX, y: e.clientY, tx, ty, t: Date.now() };
      }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        zoomAt(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, pinch.cx, pinch.cy);
        return;
      }
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (zoom > 1) { tx = start.tx + dx; ty = start.ty + dy; applyZoom(); }
      else setTrack(dx, false);
    });
    const end = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) pinch = null; return; }
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      const dt = Date.now() - start.t;
      if (zoom === 1) {
        if (Math.abs(dx) > 60 || (Math.abs(dx) > 20 && dt < 250)) go(dx < 0 ? 1 : -1);
        else if (dy > 120 && Math.abs(dx) < 60) close();
        else setTrack(0, true);
      }
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && e.pointerType === 'touch') {
        if (Date.now() - lastTap < 300) zoomAt(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY);
        lastTap = Date.now();
      }
      start = null;
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    const onKey = (e) => {
      if (document.querySelector('.rv-studio, .rv-sheet')) return;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') close();
      else if (e.key.toLowerCase() === 'f') { toggleFav(list[i].id); syncFav(); }
      else if (e.key.toLowerCase() === 'd' && B.permissions.download) downloadMenu(list[i]);
      else if (e.key === 'Tab') trapFocus(e, lb);
    };
    addEventListener('keydown', onKey);
    function close() {
      removeEventListener('keydown', onKey);
      lb.remove();
      document.body.classList.remove('is-locked');
      const tl = document.querySelector(`.rv-tile[data-id="${list[i].id}"]`);
      if (tl) { tl.scrollIntoView({ block: 'nearest' }); tl.focus({ preventScroll: true }); } else if (prevFocus) prevFocus.focus({ preventScroll: true });
    }
    render();
  }
  function trapFocus(e, scope) {
    const f = [...scope.querySelectorAll('button, [href], input, select, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // ---------------------------------------------------------------- sheets
  function sheet(title, items) {
    const veil = h('div', { class: 'rv-veil' });
    const s = h('div', { class: 'rv-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const close = () => { veil.remove(); s.remove(); removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    veil.addEventListener('click', close);
    s.append(h('div', { class: 'rv-sheet__title' }, title, icon('close', t('close'), { onclick: close })));
    if (typeof items === 'function') { items(s, close); items = []; }
    items.forEach((it) => {
      const el = it.href
        ? h('a', { class: 'rv-sheet__item', href: it.href, download: '' }, h('span', null, it.label), h('small', null, it.note || ''))
        : h('button', { class: 'rv-sheet__item', type: 'button' }, h('span', null, it.label), h('small', null, it.note || ''));
      el.addEventListener('click', () => { if (it.onclick) it.onclick(); setTimeout(close, 50); });
      s.append(el);
    });
    const host = document.querySelector('.rv-lb, .rv-cinema') || document.body;
    host.append(veil, s);
    addEventListener('keydown', onKey, true);
    (s.querySelector('input, textarea') || s.querySelector('.rv-sheet__item'))?.focus();
    const origClose = close;
    return origClose;
  }

  async function downloadMenu(p) {
    if (!(await ensureDownloads())) return;
    const items = B.permissions.formats.map((f) => {
      if (f.w) return { label: f.label, note: `${f.w} × ${f.h} · ${t('adjustCrop')}`, onclick: () => window.RevealStudio && RevealStudio.crop({ boot: B, api: API, photo: p, format: f }) };
      const note = f.id === 'original' ? `${p.w} × ${p.h}` : f.note;
      return { label: f.label, note, href: `${API}/download/${p.id}?f=${f.id}` };
    });
    sheet(t('download'), items);
  }

  async function zipMenu(ids) {
    if (!(await ensureDownloads())) return;
    const n = ids ? ids.length : B.photos.length;
    const fmts = B.permissions.formats.map((f) => f.id);
    const items = [];
    if (fmts.includes('original')) items.push({ label: t('originalFiles'), note: `${t('photos', n)}${ids ? '' : ` · ${fmtBytes(B.stats.bytes)}`}`, onclick: () => submitZip(ids, 'original') });
    if (fmts.includes('web')) items.push({ label: t('webRes'), note: `${t('photos', n)} · 2048 px`, onclick: () => submitZip(ids, 'web') });
    if (!items.length) return toast(t('downloadsOff'));
    sheet(ids ? t('downloadSelection') : t('downloadAll'), items);
  }
  // The server hands back a short-lived link; the ZIP then comes straight
  // from the photo server rather than through valthr.com.
  async function submitZip(ids, f) {
    toast(t('zipPreparing'));
    const r = await post('/zip', { ids: ids || [], f }).catch(() => null);
    const d = r && r.ok ? await r.json().catch(() => null) : null;
    if (!d || !d.url) return toast(r && r.status === 429 ? t('tooMany') : t('studio.failed'));
    location.href = d.url;
  }

  async function share(p) {
    try {
      const r = await post(`/share/${p.id}`, {});
      if (!r.ok) throw new Error();
      const { url } = await r.json();
      if (navigator.share) {
        await navigator.share({ title: B.title, text: `${B.title} — VALTHR`, url }).catch(() => {});
      } else {
        await navigator.clipboard.writeText(url);
        toast(t('linkCopied'));
      }
    } catch { toast(t('shareUnavailable')); }
  }

  // ----------------------------------------------------------- download PIN
  // Resolves true once downloads are allowed. Asks for the PIN at most once.
  function ensureDownloads() {
    if (!B.permissions.downloadLocked) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const close = sheet(t('dl.title'), (s, closeSheet) => {
        const err = h('p', { class: 'rv-form__err', role: 'alert' });
        const input = h('input', { class: 'rv-input', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '12', 'aria-label': t('dl.title') });
        const form = h('form', { class: 'rv-form' }, h('p', { class: 'rv-form__text' }, t('dl.text')), input, err,
          h('button', { class: 'rv-btn rv-btn--solid', type: 'submit' }, t('dl.unlock')));
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          err.textContent = '';
          const r = await post('/unlock-downloads', { pin: input.value }).catch(() => null);
          if (r && r.ok) { B.permissions.downloadLocked = false; finish(true); closeSheet(); return; }
          err.textContent = r && r.status === 429 ? t('tooMany') : t('dl.wrong');
          input.select();
        });
        s.append(form);
      });
      // Closing the sheet any other way cancels.
      const obs = new MutationObserver(() => { if (!document.querySelector('.rv-sheet')) { obs.disconnect(); finish(false); } });
      obs.observe(document.body, { childList: true, subtree: true });
      void close;
    });
  }

  // --------------------------------------------------------------- proofing
  let proofBar;
  function proofCount() { return [...state.favs].filter((id) => byId.has(id)).length; }
  function renderProofBar() {
    const P = B.proofing;
    if (!P) return;
    const n = proofCount();
    const mine = P.mine;
    const over = P.limit && n > P.limit;
    if (!proofBar) {
      proofBar = h('div', { class: 'rv-proof', role: 'region', 'aria-label': t('proof.title') });
      document.body.append(proofBar);
      document.body.classList.add('has-proof');
      // Stay out of the way while the hero fills the screen.
      const heroEl = document.querySelector('.rv-hero');
      if (heroEl && 'IntersectionObserver' in window) {
        new IntersectionObserver(([en]) => proofBar.classList.toggle('is-away', en.intersectionRatio > 0.6), { threshold: [0, 0.6, 1] }).observe(heroEl);
      }
    }
    proofBar.innerHTML = '';
    proofBar.classList.toggle('is-over', !!over);
    const info = h('div', { class: 'rv-proof__info' },
      h('span', { class: 'rv-proof__n' }, `♥ ${t('proof.count', n, P.limit)}`),
      mine && mine.locked ? h('small', null, t('proof.locked'))
        : over ? h('small', null, P.allowExtra ? t('proof.over', n - P.limit) : t('proof.overBlocked', P.limit))
        : mine ? h('small', null, t('proof.submitted', fmtDate(mine.submittedAt, { day: 'numeric', month: 'short' }), mine.count))
        : P.instructions ? h('small', null, P.instructions) : null);
    proofBar.append(info);
    if (!(mine && mine.locked)) {
      proofBar.append(h('button', { class: 'rv-btn rv-btn--solid', type: 'button', disabled: !n || (over && !P.allowExtra), onclick: submitSheet }, mine ? t('proof.resubmit') : t('proof.submit')));
    }
  }
  function submitSheet() {
    const P = B.proofing;
    const n = proofCount();
    if (!n) return toast(t('proof.empty'));
    sheet(`${t('proof.title')} · ${t('proof.count', n, P.limit)}`, (s, closeSheet) => {
      const mine = P.mine || {};
      const name = h('input', { class: 'rv-input', name: 'name', required: true, maxlength: '120', autocomplete: 'name', value: mine.name || (B.role !== 'guest' && B.clientName) || '' });
      const mail = h('input', { class: 'rv-input', name: 'email', type: 'email', maxlength: '200', autocomplete: 'email', value: mine.email || '' });
      const note = h('textarea', { class: 'rv-input', name: 'note', rows: '3', maxlength: '2000', placeholder: t('proof.notePlaceholder') });
      const err = h('p', { class: 'rv-form__err', role: 'alert' });
      const field = (label, el) => h('label', { class: 'rv-field' }, h('span', null, label), el);
      const btn = h('button', { class: 'rv-btn rv-btn--solid', type: 'submit' }, t('proof.send'));
      const form = h('form', { class: 'rv-form' },
        P.limit && n > P.limit && P.allowExtra ? h('p', { class: 'rv-form__text' }, `${t('proof.over', n - P.limit)} ${t('proof.extraNote')}`) : null,
        field(t('proof.name'), name), field(t('proof.email'), mail), field(t('proof.note'), note), err, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        btn.disabled = true; err.textContent = '';
        const r = await post('/selection', { name: name.value, email: mail.value, note: note.value, photoIds: [...state.favs].filter((id) => byId.has(id)) }).catch(() => null);
        btn.disabled = false;
        if (r && r.ok) {
          P.mine = (await r.json()).mine;
          closeSheet();
          renderProofBar();
          toast(t('proof.thanks'), 4200);
          return;
        }
        const code = r ? (await r.json().catch(() => ({}))).error : '';
        if (code === 'locked') { P.mine = Object.assign({}, P.mine, { locked: true }); closeSheet(); renderProofBar(); return; }
        err.textContent = r && r.status === 429 ? t('tooMany') : code === 'over_limit' ? t('proof.overBlocked', P.limit) : code === 'empty' ? t('proof.empty') : t('studio.failed');
      });
      s.append(form);
    });
  }

  // ------------------------------------------------------------------- sale
  // For-sale collections: ♥ marks photos to buy. The request goes to the
  // photographer, who confirms payment; paid requests link to the clean files.
  let saleBar;
  const kr = (n) => I18N.money(L, n);
  function saleQuote(n) {
    const S = B.sale;
    if (S.allPrice && (n >= S.count || (S.price && S.price * n >= S.allPrice))) return { all: true, total: S.allPrice };
    return { all: false, total: S.price ? S.price * n : null };
  }
  function renderSaleBar() {
    const S = B.sale;
    if (!S) return;
    const n = proofCount();
    if (!saleBar) {
      saleBar = h('div', { class: 'rv-proof rv-sale', role: 'region', 'aria-label': t('sale.title') });
      document.body.append(saleBar);
      document.body.classList.add('has-proof');
      const heroEl = document.querySelector('.rv-hero');
      if (heroEl && 'IntersectionObserver' in window) {
        new IntersectionObserver(([en]) => saleBar.classList.toggle('is-away', en.intersectionRatio > 0.6), { threshold: [0, 0.6, 1] }).observe(heroEl);
      }
    }
    saleBar.innerHTML = '';
    const paid = S.mine.find((o) => o.status === 'paid');
    const pending = S.mine.find((o) => o.status === 'requested');
    const q = saleQuote(n);
    const line = n
      ? `♥ ${t('sale.count', n)}${q.total ? ` · ${kr(q.total)}` : ''}`
      : t('sale.title');
    const sub = paid ? t('sale.paidNote')
      : pending ? t('sale.pending', pending.code)
      : n && q.all && n < S.count ? t('sale.allDeal', S.count)
      : S.price ? t('sale.hint', kr(S.price)) : t('sale.hintNoPrice');
    const info = h('div', { class: 'rv-proof__info' }, h('span', { class: 'rv-proof__n' }, line), h('small', null, sub));
    if (pending && !paid) { info.style.cursor = 'pointer'; info.addEventListener('click', () => paymentSheet(pending, S.payment)); }
    saleBar.append(info);
    if (paid) saleBar.append(h('a', { class: 'rv-btn', href: paid.url }, t('sale.openPhotos')));
    if (S.allPrice && !n) saleBar.append(h('button', { class: 'rv-btn', type: 'button', onclick: () => orderSheet(true) }, t('sale.buyAll', kr(S.allPrice))));
    saleBar.append(h('button', { class: 'rv-btn rv-btn--solid', type: 'button', disabled: !n, onclick: () => orderSheet(false) }, t('sale.buy')));
  }
  function orderSheet(all) {
    const S = B.sale;
    const ids = all ? [] : [...state.favs].filter((id) => byId.has(id));
    const n = all ? S.count : ids.length;
    if (!n) return toast(t('sale.empty'));
    const q = all ? { all: true, total: S.allPrice } : saleQuote(n);
    const count = q.all ? S.count : n;
    sheet(`${t('sale.title')} · ${t('sale.count', count)}${q.total ? ` · ${kr(q.total)}` : ''}`, (s, closeSheet) => {
      const name = h('input', { class: 'rv-input', name: 'name', required: true, maxlength: '120', autocomplete: 'name' });
      const mail = h('input', { class: 'rv-input', name: 'email', type: 'email', maxlength: '200', autocomplete: 'email' });
      const phone = h('input', { class: 'rv-input', name: 'phone', type: 'tel', maxlength: '30', autocomplete: 'tel' });
      const note = h('textarea', { class: 'rv-input', name: 'note', rows: '2', maxlength: '1000', placeholder: t('sale.notePlaceholder') });
      const err = h('p', { class: 'rv-form__err', role: 'alert' });
      const field = (label, el) => h('label', { class: 'rv-field' }, h('span', null, label), el);
      const btn = h('button', { class: 'rv-btn rv-btn--solid', type: 'submit' }, t('sale.send'));
      const form = h('form', { class: 'rv-form' },
        h('p', { class: 'rv-form__text' }, t('sale.intro')),
        q.all && !all ? h('p', { class: 'rv-form__text' }, t('sale.allDeal', S.count)) : null,
        S.note ? h('p', { class: 'rv-form__text' }, S.note) : null,
        field(t('proof.name'), name), field(t('sale.email'), mail), field(t('sale.phone'), phone), field(t('proof.note'), note), err, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (!mail.value.trim() && !phone.value.trim()) { err.textContent = t('sale.contactNeeded'); return; }
        btn.disabled = true;
        const r = await post('/order', { name: name.value, email: mail.value, phone: phone.value, note: note.value, photoIds: ids, all }).catch(() => null);
        btn.disabled = false;
        if (r && r.ok) {
          const d = await r.json();
          S.mine.unshift(d.order);
          closeSheet();
          renderSaleBar();
          paymentSheet(d.order, d.payment);
          return;
        }
        const code = r ? (await r.json().catch(() => ({}))).error : '';
        err.textContent = r && r.status === 429 ? t('tooMany') : code === 'contact' ? t('sale.contactNeeded') : code === 'email' ? t('sale.badEmail') : code === 'empty' ? t('sale.empty') : t('studio.failed');
      });
      s.append(form);
    });
  }
  function paymentSheet(order, payment) {
    sheet(t('sale.sentTitle'), (s) => {
      s.append(h('div', { class: 'rv-form' },
        h('p', { class: 'rv-form__text' }, t('sale.sent')),
        h('p', { class: 'rv-pay__ref' }, h('small', null, t('sale.ref')), h('b', null, order.code)),
        order.total ? h('p', { class: 'rv-pay__ref' }, h('small', null, t('sale.total')), h('b', null, kr(order.total))) : null,
        payment ? h('div', { class: 'rv-pay' }, h('small', null, t('sale.howToPay')), h('pre', null, payment)) : null,
        h('p', { class: 'rv-form__text' }, t('sale.after', order.code))));
    });
  }

  // ----------------------------------------------------------------- cinema
  function openCinema(list, index) {
    if (!list.length) return;
    let i = index, playing = !reduceMotion, timer = null, idle = null;
    const DURATION = 5000;
    document.body.classList.add('is-locked');
    const stageEl = h('div', { class: 'rv-cinema__stage' });
    const bar = h('i');
    const count = h('span', { class: 'rv-cinema__count', 'aria-live': 'polite' });
    const playBtn = icon(playing ? 'pause' : 'play', playing ? t('pause') : t('play'), { onclick: () => setPlaying(!playing) });
    const el = h('div', { class: 'rv-cinema', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('mode.cinema') },
      stageEl,
      h('div', { class: 'rv-cinema__ui' }, h('div', { class: 'rv-cinema__progress' }, bar), count,
        icon('left', t('previous'), { onclick: () => go(-1) }), playBtn, icon('right', t('next'), { onclick: () => go(1) }),
        document.fullscreenEnabled ? icon('full', t('fullscreen'), { onclick: () => document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen().catch(() => {}) }) : null,
        icon('close', t('close'), { onclick: close })));
    document.body.append(el);
    playBtn.focus({ preventScroll: true });
    let current = null;
    function show() {
      const p = list[i];
      const s = h('div', { class: 'rv-cinema__slide' }, h('img', { srcset: srcset(p), sizes: '100vw', src: img(p.id, 'lg'), alt: t('photoN', p.i + 1) }));
      stageEl.append(s);
      const im = s.firstChild;
      const reveal = () => requestAnimationFrame(() => {
        s.classList.add('is-on');
        if (current) { const old = current; setTimeout(() => old.remove(), 1300); old.classList.remove('is-on'); }
        current = s;
      });
      if (im.complete) reveal(); else { im.onload = reveal; im.onerror = reveal; }
      count.textContent = `${String(i + 1).padStart(3, '0')} / ${String(list.length).padStart(3, '0')}`;
      if (list[i + 1]) preload(img(list[i + 1].id, 'lg'));
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      bar.getAnimations().forEach((a) => a.cancel());
      if (!playing) return;
      bar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: DURATION, easing: 'linear', fill: 'forwards' });
      timer = setTimeout(() => go(1, true), DURATION);
    }
    function go(d, auto) {
      i = (i + d + list.length) % list.length;
      if (auto && i === 0 && list.length > 1 && !playing) return;
      show();
    }
    function setPlaying(on) {
      playing = on;
      playBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[on ? 'pause' : 'play']}</svg>`;
      playBtn.setAttribute('aria-label', on ? t('pause') : t('play'));
      schedule();
    }
    const wake = () => { el.classList.remove('is-idle'); clearTimeout(idle); idle = setTimeout(() => el.classList.add('is-idle'), 2800); };
    el.addEventListener('pointermove', wake);
    let sx = null;
    stageEl.addEventListener('pointerdown', (e) => { sx = e.clientX; wake(); });
    stageEl.addEventListener('pointerup', (e) => { if (sx == null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); else setPlaying(!playing); });
    const onKey = (e) => {
      wake();
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') { e.preventDefault(); setPlaying(!playing); }
      else if (e.key === 'Escape' && !document.fullscreenElement) close();
      else if (e.key === 'Tab') trapFocus(e, el);
    };
    addEventListener('keydown', onKey);
    function close() {
      clearTimeout(timer); clearTimeout(idle);
      removeEventListener('keydown', onKey);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      el.remove();
      document.body.classList.remove('is-locked');
    }
    wake();
    show();
  }

  // ----------------------------------------------------------------- footer
  function footer() {
    // Same footer as valthr.com, with the collection's size above it.
    return h('footer', { class: 'rv-foot' },
      h('div', { class: 'rv-meta' }, t('photos', B.stats.count), B.permissions.download ? ` · ${fmtBytes(B.stats.bytes)}` : ''),
      h('div', { class: 'rv-sitefoot' },
        h('p', null, 'Valþór Pétursson', h('span', null, `, ${t('site.photography')} © ${new Date().getFullYear()}`)),
        h('div', null,
          h('a', { href: 'https://instagram.com/valthr.photo', target: '_blank', rel: 'noopener noreferrer' }, 'Instagram'),
          h('a', { href: `mailto:${B.contact.email}` }, t('site.email')),
          h('a', { href: '/personuvernd.html' }, t('site.privacy')),
          h('a', { href: '/skilmalar.html' }, t('site.terms')))));
  }

  // expose a small API for studio.js
  window.Reveal = { boot: B, api: API, img, srcset, byId, h, icon, toast, post, sheet, toggleFav, state, t, ensureDownloads };

  // ------------------------------------------------------------------ start
  (async function start() {
    if (wantIntro && window.RevealCinema) {
      // Render the collection underneath so the intro hands over to it.
      renderCollection();
      const audio = B.music ? await soundChoice() : null;
      await playIntro(audio);
    } else {
      renderCollection();
    }
    renderProofBar();
    renderSaleBar();
    if (B.preview) toast(t('preview'));
  })();
})();
