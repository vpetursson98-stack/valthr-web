/* VALTHR REVEAL — cinematic introduction engine.
   Modular: an intro is scenes (logo → title → message → sequence → hero),
   and the sequence is a list of reusable shots. A style decides pacing,
   easing, logo/title treatment and which shots it uses. Web Animations API,
   no dependencies. */
(function () {
  'use strict';

  const EASE = {
    sharp: 'cubic-bezier(.86,0,.12,1)',
    out: 'cubic-bezier(.2,.7,.1,1)',
    soft: 'cubic-bezier(.4,.1,.2,1)',
    slow: 'cubic-bezier(.45,.05,.2,1)',
  };

  // parts: share of the total time; the photo sequence gets what is left.
  const STYLES = {
    energy: { logo: 'slash', title: 'slam', ease: 'sharp', cam: 1.18, parts: { logo: 0.12, title: 0.17, message: 0.12, hero: 0.16 }, shots: ['rapid', 'wipe:diag', 'split:3', 'layered', 'blinds', 'wipe:up', 'rapid', 'wipe:left'], flash: true },
    tender: { logo: 'soft', title: 'soft', ease: 'soft', cam: 1.07, parts: { logo: 0.13, title: 0.18, message: 0.15, hero: 0.18 }, shots: ['fade', 'stack', 'iris', 'fade', 'book', 'fade'], grain: true },
    editorial: { logo: 'crop', title: 'editorial', ease: 'out', cam: 1.09, parts: { logo: 0.12, title: 0.18, message: 0.13, hero: 0.17 }, shots: ['layered', 'split:2', 'blinds', 'wipe:left', 'fade', 'split:2'] },
    story: { logo: 'slash', title: 'stack', ease: 'out', cam: 1.12, parts: { logo: 0.11, title: 0.17, message: 0.12, hero: 0.15 }, shots: ['filmstrip', 'split:2', 'rapid', 'wipe:right', 'grid', 'wipe:up'] },
    romance: { logo: 'soft', title: 'romance', ease: 'slow', cam: 1.05, parts: { logo: 0.12, title: 0.19, message: 0.15, hero: 0.19 }, shots: ['fade', 'book', 'iris', 'layered', 'book', 'fade'], grain: true },
    refined: { logo: 'rule', title: 'clean', ease: 'out', cam: 1.04, parts: { logo: 0.12, title: 0.18, message: 0.12, hero: 0.16 }, shots: ['split:2', 'wipe:up', 'grid', 'fade', 'wipe:left'] },
  };
  // How many photographs a shot consumes.
  const NEED = { rapid: 5, 'split:2': 2, 'split:3': 3, stack: 3, filmstrip: 5, grid: 4 };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function el(tag, cls, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (const k in attrs) {
      if (k === 'style') Object.assign(e.style, attrs[k]);
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    return e;
  }
  const cache = new Map();
  function preload(src, timeout = 1500) {
    if (!cache.has(src)) cache.set(src, new Promise((res) => { const i = new Image(); i.decoding = 'async'; i.onload = i.onerror = () => res(i); i.src = src; }));
    return Promise.race([cache.get(src), wait(timeout)]);
  }

  function play(o) {
    const style = STYLES[o.style] || STYLES.energy;
    const reduced = !!o.reduced;
    const total = Math.max(6, Math.min(12, o.seconds || 9)) * 1000;
    const ease = EASE[style.ease];
    const id = o.identity || {};
    const light = id.theme === 'light';

    const root = el('div', `rc rc--${o.style}${light ? ' rc--light' : ''}${style.grain && !reduced ? ' rc--grain' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.labels.dialog });
    const stage = el('div', 'rc__stage');
    const progress = el('div', 'rc__progress');
    const skipBtn = el('button', 'rc__skip', { type: 'button', text: o.labels.skip });
    root.append(stage, progress, skipBtn);
    let soundBtn = null;
    if (o.audio) {
      soundBtn = el('button', 'rc__sound', { type: 'button', 'aria-pressed': 'true', 'aria-label': o.labels.sound, text: '♪' });
      soundBtn.addEventListener('click', () => { o.audio.muted = !o.audio.muted; soundBtn.setAttribute('aria-pressed', String(!o.audio.muted)); });
      root.append(soundBtn);
    }
    o.mount.append(root);

    let skipped = false, resolveSkip;
    const skipP = new Promise((r) => { resolveSkip = r; });
    const skip = () => { if (!skipped) { skipped = true; resolveSkip(); } };
    skipBtn.addEventListener('click', skip);
    const onKey = (e) => { if (['Escape', 'Enter', ' '].includes(e.key)) { e.preventDefault(); skip(); } };
    addEventListener('keydown', onKey);

    const A = (node, frames, opts) => {
      if (!node || skipped) return Promise.resolve();
      return node.animate(frames, Object.assign({ fill: 'forwards', easing: ease }, opts)).finished.catch(() => {});
    };
    const hold = (ms) => Promise.race([wait(ms), skipP]);
    const camFrames = (k = style.cam) => reduced ? [{ transform: 'none' }, { transform: 'none' }]
      : [{ transform: `scale(${k}) translate3d(${(Math.random() - 0.5) * 2}%, ${(Math.random() - 0.5) * 2}%, 0)` }, { transform: 'scale(1) translate3d(0,0,0)' }];

    // ---------------------------------------------------------- layers
    const layers = [];
    function layer(cls = '') {
      const l = el('div', `rc__layer ${cls}`);
      stage.append(l);
      layers.push(l);
      return l;
    }
    function settle(keep = 1) { while (layers.length > keep) layers.shift().remove(); }
    function photo(f, cls = '') {
      const im = el('img', `rc__img ${cls}`, { alt: '', src: f.src, draggable: 'false' });
      return im;
    }
    function camera(im, d) { A(im, camFrames(), { duration: d * 1.8, easing: 'cubic-bezier(.2,.6,.2,1)' }); }

    // ----------------------------------------------------------- shots
    const SHOTS = {
      async wipe(fs, d, dir = 'left') {
        const l = layer(); const im = photo(fs[0]); l.append(im);
        const from = {
          left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)', up: 'inset(100% 0 0 0)', down: 'inset(0 0 100% 0)',
        }[dir];
        camera(im, d);
        if (dir === 'diag') await A(l, [{ clipPath: 'polygon(0 0, 0 0, 0 0)' }, { clipPath: 'polygon(0 0, 220% 0, 0 220%)' }], { duration: d * 0.55 });
        else await A(l, [{ clipPath: from }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 0.55 });
        settle(); await hold(d * 0.45);
      },
      async iris(fs, d) {
        const l = layer(); const im = photo(fs[0]); l.append(im);
        camera(im, d);
        await A(l, [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }], { duration: d * 0.65 });
        settle(); await hold(d * 0.35);
      },
      async fade(fs, d) {
        const l = layer(); const im = photo(fs[0]); l.append(im);
        camera(im, d);
        const fr = style.grain && !reduced
          ? [{ opacity: 0, filter: 'brightness(1.7) contrast(.9)' }, { opacity: 1, filter: 'brightness(1) contrast(1)' }]
          : [{ opacity: 0 }, { opacity: 1 }];
        await A(l, fr, { duration: d * 0.6, easing: 'ease-in-out' });
        settle(); await hold(d * 0.4);
      },
      async blinds(fs, d) {
        const n = innerWidth > innerHeight ? 6 : 4;
        const l = layer('rc__blinds');
        l.style.background = 'transparent';
        const strips = [];
        for (let i = 0; i < n; i++) {
          const s = el('div', 'rc__strip', { style: { left: `${(i / n) * 100}%`, width: `${100 / n + 0.2}%` } });
          const im = photo(fs[0]);
          im.style.width = `${n * 100}%`; im.style.left = `${-i * 100}%`;
          s.append(im); l.append(s); strips.push(s);
        }
        const last = strips.map((s, i) => A(s, [{ clipPath: i % 2 ? 'inset(0 0 100% 0)' : 'inset(100% 0 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 0.42, delay: i * d * 0.05 }));
        await Promise.all(last);
        settle(); await hold(d * 0.25);
      },
      async split(fs, d, n = 2) {
        const tall = innerHeight > innerWidth;
        const l = layer(`rc__split rc__split--${tall ? 'rows' : 'cols'}`);
        A(l, [{ opacity: 0 }, { opacity: 1 }], { duration: d * 0.16, easing: 'linear' });
        const panes = fs.slice(0, n).map((f, i) => {
          const p = el('div', 'rc__pane'); const im = photo(f); p.append(im); l.append(p);
          camera(im, d);
          return A(p, [{ clipPath: i % 2 ? 'inset(0 0 100% 0)' : 'inset(100% 0 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 0.45, delay: i * d * 0.12 });
        });
        await Promise.all(panes);
        settle(); await hold(d * 0.3);
      },
      async grid(fs, d) {
        const l = layer('rc__grid');
        A(l, [{ opacity: 0 }, { opacity: 1 }], { duration: d * 0.16, easing: 'linear' });
        const tiles = fs.slice(0, 4).map((f, i) => {
          const t = el('div', 'rc__tile'); const im = photo(f); t.append(im); l.append(t);
          camera(im, d);
          return A(t, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 0.4, delay: i * d * 0.09 });
        });
        await Promise.all(tiles);
        settle(); await hold(d * 0.3);
      },
      async rapid(fs, d) {
        const l = layer();
        const each = Math.max(90, Math.min(170, (d * 0.8) / fs.length));
        for (let i = 0; i < fs.length; i++) {
          if (skipped) return;
          const im = photo(fs[i]); l.append(im);
          if (style.flash && i === 0 && !reduced) A(l, [{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }], { duration: 260, easing: 'ease-out' });
          A(im, [{ transform: `scale(${1.06 + i * 0.01})` }, { transform: 'scale(1)' }], { duration: each * 2, easing: 'linear' });
          if (l.children.length > 2) l.firstChild.remove();
          await hold(each);
        }
        settle(); await hold(Math.max(0, d - each * fs.length));
      },
      async layered(fs, d, word) {
        const l = layer('rc__layered');
        const w = el('div', 'rc__bigword', { text: word || '' });
        const box = el('div', `rc__inset${fs[0].o === 'landscape' ? ' rc__inset--wide' : ''}`);
        const im = photo(fs[0]); box.append(im);
        l.append(w, box);
        A(w, [{ transform: 'translate3d(6%,0,0)' }, { transform: 'translate3d(-6%,0,0)' }], { duration: d * 1.4, easing: 'linear' });
        await A(l, [{ opacity: 0 }, { opacity: 1 }], { duration: d * 0.18, easing: 'linear' });
        camera(im, d);
        await A(box, [{ clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: d * 0.45 });
        settle(); await hold(d * 0.35);
      },
      async filmstrip(fs, d) {
        const l = layer('rc__film');
        const strip = el('div', 'rc__filmstrip');
        fs.forEach((f) => { const fr = el('div', 'rc__frame'); fr.style.aspectRatio = `${f.w} / ${f.h}`; fr.append(photo(f)); strip.append(fr); });
        l.append(strip);
        await A(l, [{ opacity: 0 }, { opacity: 1 }], { duration: d * 0.12, easing: 'linear' });
        const dist = Math.max(0, strip.scrollWidth - innerWidth * 0.8);
        await Promise.race([A(strip, [{ transform: `translate3d(${innerWidth * 0.12}px,0,0)` }, { transform: `translate3d(${-dist}px,0,0)` }], { duration: d * 0.88, easing: 'cubic-bezier(.4,0,.3,1)' }), skipP]);
        settle();
      },
      async stack(fs, d) {
        const l = layer('rc__stackbg');
        const rots = [-6, 4, -2, 7];
        const prints = fs.slice(0, 3).map((f, i) => {
          const p = el('div', 'rc__print'); p.style.aspectRatio = `${f.w} / ${f.h}`;
          p.append(photo(f)); l.append(p);
          const x = (i - 1) * Math.min(14, innerWidth / 70);
          return A(p, [
            { opacity: 0, transform: `translate(-50%,-44%) translate(${x}vw, 6vh) rotate(${rots[i] * 2}deg) scale(1.08)` },
            { opacity: 1, transform: `translate(-50%,-50%) translate(${x}vw, 0) rotate(${rots[i]}deg) scale(1)` },
          ], { duration: d * 0.38, delay: i * d * 0.17 });
        });
        await A(l, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'linear' });
        await Promise.all(prints);
        settle(); await hold(d * 0.12);
      },
      async book(fs, d) {
        const top = layers[layers.length - 1];
        if (!top || reduced) return SHOTS.fade(fs, d);
        // New page underneath; the current page turns away on its left edge.
        const l = el('div', 'rc__layer'); const im = photo(fs[0]); l.append(im);
        stage.insertBefore(l, top); layers.splice(layers.length - 1, 0, l);
        camera(im, d);
        const shade = el('div', 'rc__shade'); top.append(shade);
        top.style.transformOrigin = 'left center';
        A(shade, [{ opacity: 0 }, { opacity: 0.55 }], { duration: d * 0.6, easing: 'ease-in' });
        await A(top, [{ transform: 'perspective(2200px) rotateY(0deg)' }, { transform: 'perspective(2200px) rotateY(-100deg)' }], { duration: d * 0.6, easing: 'cubic-bezier(.55,.05,.4,1)' });
        top.remove(); layers.splice(layers.indexOf(top), 1);
        await hold(d * 0.4);
      },
    };

    // ----------------------------------------------------------- scenes
    const LOGO = `${document.documentElement.dataset.base || '/myndir'}/static/logo-mark.png`;
    async function sceneLogo(d) {
      const wrap = el('div', 'rc__logo');
      const logo = el('img', 'rc__logoimg', { src: LOGO, alt: 'VALTHR' });
      const rule = el('div', 'rc__rule');
      wrap.append(logo, rule); stage.append(wrap);
      await Promise.race([preload(LOGO, 700)]);
      const kind = reduced ? 'soft' : style.logo;
      if (kind === 'slash') {
        A(logo, [{ clipPath: 'inset(0 50% 0 50%)', opacity: 0 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }], { duration: d * 0.42 });
        await A(rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: d * 0.38, delay: d * 0.1 });
        await hold(d * 0.15);
        A(rule, [{ transform: 'scaleX(1)', transformOrigin: 'right' }, { transform: 'scaleX(0)', transformOrigin: 'right' }], { duration: d * 0.2 });
        await A(wrap, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.06)' }], { duration: d * 0.22, easing: 'ease-in' });
      } else if (kind === 'crop') {
        A(logo, [{ transform: 'translateY(105%)' }, { transform: 'translateY(0)' }], { duration: d * 0.45 });
        await hold(d * 0.6);
        await A(logo, [{ transform: 'translateY(0)' }, { transform: 'translateY(-105%)' }], { duration: d * 0.3, easing: EASE.sharp });
      } else if (kind === 'rule') {
        await A(rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: d * 0.35 });
        await A(logo, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: d * 0.3 });
        await hold(d * 0.15);
        await A(wrap, [{ opacity: 1 }, { opacity: 0 }], { duration: d * 0.2, easing: 'linear' });
      } else {
        await A(wrap, [{ opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: d * 0.5, easing: 'ease-out' });
        await hold(d * 0.2);
        await A(wrap, [{ opacity: 1 }, { opacity: 0 }], { duration: d * 0.3, easing: 'ease-in' });
      }
      wrap.remove();
    }

    function titleBlock() {
      const t = o.text;
      const b = el('div', `rc__title rc__title--${style.title}`);
      const lines = [];
      const line = (content, cls = '') => {
        const outer = el('div', `rc__line ${cls}`); const inner = el('span');
        if (typeof content === 'string') inner.textContent = content; else inner.append(content);
        outer.append(inner); b.append(outer); lines.push(inner);
        return outer;
      };
      if (t.eyebrow) line(t.eyebrow, 'rc__eyebrow');
      if (t.teams) {
        const bar = el('div', 'rc__bar');
        bar.append(el('i', null, { style: { background: t.teams.homeColor } }), el('i', null, { style: { background: t.teams.awayColor } }));
        b.append(bar);
        line(t.teams.home, 'rc__big');
        line(t.teams.away, 'rc__big rc__big--away');
      } else {
        line(t.title, 'rc__big');
      }
      if (t.label) line(t.label, 'rc__label');
      if (t.meta) line(t.meta, 'rc__meta');
      return { b, lines };
    }
    async function sceneTitle(d) {
      const { b, lines } = titleBlock();
      stage.append(b);
      const kind = reduced ? 'soft' : style.title;
      const bars = b.querySelectorAll('.rc__bar i');
      bars.forEach((x, i) => A(x, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: d * 0.35, delay: i * 90 }));
      const inT = d * (kind === 'slam' ? 0.3 : 0.42);
      if (kind === 'slam' || kind === 'clean' || kind === 'editorial') {
        await Promise.all(lines.map((l, i) => A(l, [{ transform: 'translateY(108%)' }, { transform: 'translateY(0)' }], { duration: inT, delay: i * d * 0.05 })));
      } else if (kind === 'stack') {
        await Promise.all(lines.map((l, i) => A(l, [{ transform: 'translateX(-30%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: inT, delay: i * d * 0.06 })));
      } else if (kind === 'romance') {
        await Promise.all(lines.map((l, i) => A(l, [{ opacity: 0, letterSpacing: '.18em', filter: 'blur(6px)' }, { opacity: 1, letterSpacing: 'normal', filter: 'blur(0)' }], { duration: inT * 1.2, delay: i * d * 0.08, easing: 'ease-out' })));
      } else {
        await Promise.all(lines.map((l, i) => A(l, [{ opacity: 0, transform: 'translateY(14px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: inT, delay: i * d * 0.07, easing: 'ease-out' })));
      }
      await hold(d * 0.28);
      if (kind === 'slam' || kind === 'clean' || kind === 'editorial') await Promise.all(lines.map((l, i) => A(l, [{ transform: 'translateY(0)' }, { transform: 'translateY(-108%)' }], { duration: d * 0.18, delay: i * 30, easing: EASE.sharp })));
      else await A(b, [{ opacity: 1 }, { opacity: 0 }], { duration: d * 0.2, easing: 'ease-in' });
      b.remove();
    }

    async function sceneMessage(d) {
      const msg = el('div', 'rc__message');
      const words = String(o.text.message).trim().split(/\s+/).slice(0, 40);
      const spans = words.map((w) => { const s = el('span', null, { text: `${w} ` }); msg.append(s); return s; });
      stage.append(msg);
      const per = Math.min(120, (d * 0.45) / spans.length);
      spans.forEach((s, i) => A(s, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 500, delay: i * per, easing: 'ease-out' }));
      await hold(d * 0.82);
      await A(msg, [{ opacity: 1 }, { opacity: 0 }], { duration: d * 0.18, easing: 'ease-in' });
      msg.remove();
    }

    function plan(frames, time) {
      const pattern = reduced ? ['fade'] : style.shots;
      const shots = [];
      let i = 0, k = 0;
      const want = Math.max(3, Math.min(pattern.length, Math.round(time / (style.ease === 'sharp' ? 650 : 900))));
      while (shots.length < want && frames.length) {
        const s = pattern[k % pattern.length];
        const n = NEED[s] || 1;
        const fs = [];
        for (let j = 0; j < n; j++) fs.push(frames[(i + j) % frames.length]);
        i += n; k++;
        shots.push({ s, fs });
      }
      return shots;
    }

    async function sceneSequence(d) {
      const shots = plan(o.frames, d);
      const weight = (s) => (s === 'filmstrip' || s === 'stack' || s === 'rapid' ? 1.5 : s.startsWith('split') || s === 'grid' || s === 'book' ? 1.15 : 1);
      const sum = shots.reduce((a, x) => a + weight(x.s), 0);
      const words = o.text.words || [];
      const caption = el('div', 'rc__caption');
      for (let n = 0; n < shots.length; n++) {
        if (skipped) return;
        const { s, fs } = shots[n];
        await Promise.all(fs.map((f) => preload(f.src, 900)));
        const dur = (d * weight(s)) / sum;
        const [name, arg] = s.split(':');
        const run = SHOTS[name](fs, dur, name === 'layered' ? (words.find(Boolean) || o.text.word) : arg && (isNaN(arg) ? arg : Number(arg)));
        if (words[n]) {
          caption.textContent = words[n];
          if (!caption.isConnected) root.insertBefore(caption, progress);
          A(caption, [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 380 });
        } else if (caption.isConnected) caption.remove();
        await run;
      }
      caption.remove();
    }

    async function sceneHero(d) {
      const l = layer('rc__hero'); const im = photo(o.hero); l.append(im);
      const shade = el('div', 'rc__heroshade');
      const { b, lines } = titleBlock();
      b.classList.add('rc__title--hero');
      l.append(shade, b);
      A(im, reduced ? [{ transform: 'none' }, { transform: 'none' }] : [{ transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: d * 1.6, easing: 'cubic-bezier(.2,.6,.2,1)' });
      const reveal = style.logo === 'soft' || reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : style.ease === 'sharp' ? [{ clipPath: 'inset(50% 0 50% 0)' }, { clipPath: 'inset(0 0 0 0)' }] : [{ clipPath: 'inset(8% 8% 8% 8%)', opacity: 0 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }];
      await A(l, reveal, { duration: d * 0.4 });
      settle();
      await Promise.all(lines.map((x, i) => A(x, [{ opacity: 0, transform: 'translateY(30%)' }, { opacity: 1, transform: 'none' }], { duration: d * 0.35, delay: i * d * 0.05, easing: EASE.out })));
      await hold(d * 0.25);
    }

    // ------------------------------------------------------------- run
    const P = style.parts;
    const hasMsg = !!(o.text.message && String(o.text.message).trim());
    const T = {
      logo: total * P.logo, title: total * P.title,
      message: hasMsg ? total * P.message : 0, hero: total * P.hero,
    };
    T.seq = Math.max(1600, total - T.logo - T.title - T.message - T.hero);
    A(progress, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: total, easing: 'linear' });
    if (o.audio) { o.audio.volume = 0; o.audio.play().then(() => fadeAudio(0.9, 1200)).catch(() => {}); }

    function fadeAudio(to, ms) {
      const a = o.audio; if (!a) return Promise.resolve();
      const from = a.volume, t0 = performance.now();
      return new Promise((res) => {
        const tick = (t) => { const k = Math.min(1, (t - t0) / ms); a.volume = from + (to - from) * k; if (k < 1) requestAnimationFrame(tick); else res(); };
        requestAnimationFrame(tick);
      });
    }

    const done = (async () => {
      const run = async () => {
        await sceneLogo(T.logo); if (skipped) return;
        await sceneTitle(T.title); if (skipped) return;
        if (hasMsg) { await sceneMessage(T.message); if (skipped) return; }
        await sceneSequence(T.seq); if (skipped) return;
        await sceneHero(T.hero);
      };
      await Promise.race([run(), skipP]);
      removeEventListener('keydown', onKey);
      if (o.audio) fadeAudio(0, skipped ? 500 : 1600).then(() => o.audio.pause());
      // The gallery hero sets its own type underneath; drop ours first so the
      // two titles never sit on top of each other during the cross-fade.
      const type = root.querySelectorAll('.rc__title, .rc__caption');
      if (!skipped && type.length) await Promise.all([...type].map((n) => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {})));
      await root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: skipped ? 350 : 800, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {});
      root.remove();
      return { skipped };
    })();
    return { done, skip };
  }

  window.RevealCinema = { play, STYLES: Object.keys(STYLES) };
})();
