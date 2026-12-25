/* VALTHR SOCIAL STUDIO + manual crop tool.

   Templates are data (catalog.js). Each names a layout component (`base`)
   below. A component turns (W, H, config) into a composition:
     { paper, slots: [{x,y,w,h,rot,frame?}], over(ctx) }
   The same composition paints the preview and the export, so they match.
   Preview uses the 1800 px derivative; export asks the server for each slot
   cropped from the ORIGINAL at exact output size. Originals never change. */
(function () {
  'use strict';
  const R = () => window.Reveal;
  const T = (k, ...a) => (window.Reveal && window.Reveal.t ? window.Reveal.t(k, ...a) : k);
  const CAT = () => window.RevealCatalog;
  const LOGO = `${document.documentElement.dataset.base || '/myndir'}/static/logo-mark.png`;

  const imageCache = new Map();
  function loadImage(src) {
    if (imageCache.has(src)) return imageCache.get(src);
    const p = new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
    imageCache.set(src, p);
    return p;
  }
  const hasItalic = (id) => ['playfair', 'cormorant', 'fraunces'].includes(id);
  async function fontsFor(fontId, italic) {
    const f = CAT().FONTS[fontId];
    const loads = [document.fonts.load('500 40px Inter'), document.fonts.load('300 40px Inter')];
    if (f) {
      loads.push(document.fonts.load(`${f.weight} 80px ${f.css}`));
      if (italic && hasItalic(fontId)) loads.push(document.fonts.load(`italic ${f.weight} 80px ${f.css}`));
    }
    await Promise.all(loads).catch(() => {});
  }

  // ----------------------------------------------------------- slot maths
  // A slot shows part of a photo. scale is relative to "cover" (1 = just
  // fills the slot). cx/cy is the visible centre in 0..1 image coords.
  function visibleRect(slot, sw, sh) {
    const p = slot.photo;
    const cover = Math.max(sw / p.w, sh / p.h);
    const s = cover * slot.scale;
    const vw = Math.min(1, sw / s / p.w), vh = Math.min(1, sh / s / p.h);
    let x = slot.cx - vw / 2, y = slot.cy - vh / 2;
    x = Math.min(1 - vw, Math.max(0, x)); y = Math.min(1 - vh, Math.max(0, y));
    slot.cx = x + vw / 2; slot.cy = y + vh / 2;
    return { x, y, w: vw, h: vh };
  }
  function withRot(ctx, r, fn) {
    ctx.save();
    if (r.rot) { ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.rotate(r.rot); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2)); }
    fn();
    ctx.restore();
  }
  // src: { img, sx, sy, sw, sh } in the source's own pixels.
  function paintSlot(ctx, src, r, mono) {
    withRot(ctx, r, () => {
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      if (mono) ctx.filter = 'grayscale(1) contrast(1.05)';
      ctx.drawImage(src.img, src.sx, src.sy, src.sw, src.sh, r.x, r.y, r.w, r.h);
    });
  }

  // ------------------------------------------------------------------ text
  function setFont(ctx, f, size, o = {}) {
    const italic = o.italic && hasItalic(o.id) ? 'italic ' : '';
    ctx.font = `${italic}${o.weight || f.weight} ${Math.round(size)}px ${f.css}`;
    if ('fontStretch' in ctx) ctx.fontStretch = f.stretch ? 'condensed' : 'normal';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.track != null ? o.track : f.track || 0) * size}px`;
  }
  function reset(ctx) { if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'; if ('fontStretch' in ctx) ctx.fontStretch = 'normal'; ctx.filter = 'none'; ctx.globalAlpha = 1; }
  function wrap(ctx, text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const t = line ? `${line} ${w}` : w;
        if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
      }
      out.push(line);
    }
    return out;
  }
  // Fit text into maxW × maxLines, shrinking from `size`. Returns a block.
  function block(ctx, text, o) {
    const f = o.font;
    const upper = o.upper != null ? o.upper : f.upper;
    const s0 = upper ? String(text || '').toUpperCase() : String(text || '');
    let size = o.size;
    const min = o.min || 10;
    let lines;
    for (;;) {
      setFont(ctx, f, size, o);
      lines = o.maxLines === 1 ? [s0.replace(/\n/g, ' ')] : wrap(ctx, s0, o.maxW);
      const widest = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
      if ((lines.length <= (o.maxLines || 2) && widest <= o.maxW) || size <= min) break;
      size = Math.max(min, size * 0.94);
    }
    const lh = size * (o.lh || f.lh || 1.05);
    const w = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
    reset(ctx);
    return { lines, size, lh, o, w, h: lines.join('') ? size * 0.78 + (lines.length - 1) * lh + size * 0.08 : 0 };
  }
  // Draw a block with its cap top at y. align: left|center|right.
  function drawBlock(ctx, b, x, y, align = 'left', color) {
    if (!b || !b.lines.join('')) return 0;
    setFont(ctx, b.o.font, b.size, b.o);
    ctx.fillStyle = color || '#fff';
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    b.lines.forEach((l, i) => ctx.fillText(l, x, y + b.size * 0.78 + i * b.lh));
    reset(ctx);
    return b.h;
  }
  const BODY = () => CAT().FONTS.inter;
  // Small tracked caps in the body font.
  function small(ctx, text, maxW, size, extra = {}) {
    return block(ctx, text, Object.assign({ font: BODY(), size, maxW, maxLines: 2, upper: true, weight: 500, track: 0.22, lh: 1.5 }, extra));
  }

  function scrim(ctx, W, H, pos, k = 0.7) {
    let g;
    if (pos === 'top') { g = ctx.createLinearGradient(0, 0, 0, H * 0.5); g.addColorStop(0, `rgba(0,0,0,${k})`); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.5); return; }
    if (pos === 'middle') { ctx.fillStyle = `rgba(0,0,0,${k * 0.45})`; ctx.fillRect(0, 0, W, H); return; }
    g = ctx.createLinearGradient(0, H * 0.45, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${k})`);
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.45, W, H * 0.55);
  }

  const logoTints = new Map();
  function tinted(im, color) {
    if (logoTints.has(color)) return logoTints.get(color);
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
    logoTints.set(color, c);
    return c;
  }
  function drawMark(ctx, cfg, x, y, w, color, align = 'left') {
    if (!cfg.valthr || !cfg.assets.logo) return;
    const im = tinted(cfg.assets.logo, color);
    const h = w * im.height / im.width;
    ctx.drawImage(im, align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, y, w, h);
  }
  function drawContain(ctx, im, x, y, w, h) {
    const s = Math.min(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  const lum = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const disp = (cfg, size, maxW, maxLines, extra = {}) => Object.assign({ font: cfg.font, id: cfg.fontId, italic: cfg.italic, size, maxW, maxLines }, extra);

  // ============================================================ components
  // cfg: { W, H, u, pad, t, opts, f (fields), font, fontId, italic, ink,
  //        paper, inkOnPhoto, accent, pos, variant, gd, assets, valthr, logos }
  const C = {};

  C.full = (cfg) => {
    const { W, H, u, pad, f, opts } = cfg;
    return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
      const color = cfg.inkOnPhoto;
      if (opts.quiet) { drawMark(ctx, cfg, W / 2, H - pad - u * 2, W * 0.12, 'rgba(255,255,255,.85)', 'center'); return; }
      if (opts.bar) {
        const bh = Math.round(H * 0.11);
        scrim(ctx, W, H - bh, 'top', 0.45);
        drawBlock(ctx, small(ctx, f.small, W * 0.6, W * 0.018), pad, pad, 'left', '#fff');
        ctx.fillStyle = cfg.paper; ctx.fillRect(0, H - bh, W, bh);
        const tb = block(ctx, f.title, disp(cfg, bh * 0.4, W * 0.62, 1));
        drawBlock(ctx, tb, pad, H - bh / 2 - tb.h / 2, 'left', cfg.ink);
        drawMark(ctx, cfg, W - pad, H - bh / 2 - W * 0.012, W * 0.12, cfg.ink, 'right');
        return;
      }
      const centered = opts.centered || cfg.variant === 1;
      const pos = cfg.pos;
      scrim(ctx, W, H, pos, opts.editorial ? 0.55 : 0.68);
      const maxW = W - pad * 2;
      const tb = block(ctx, f.title, disp(cfg, W * (opts.editorial ? 0.085 : 0.12), maxW, 2));
      const sb = small(ctx, f.small, maxW, W * 0.019);
      const gap = u * 2.2;
      const total = tb.h + (sb.h ? gap + sb.h : 0);
      let y = pos === 'top' ? pad * 1.6 : pos === 'middle' ? (H - total) / 2 : H - pad * (H > W * 1.5 ? 2.2 : 1.2) - total;
      const x = centered ? W / 2 : pad, al = centered ? 'center' : 'left';
      if (opts.editorial && sb.h) { y += drawBlock(ctx, sb, x, y, al, color) + gap; drawBlock(ctx, tb, x, y, al, color); }
      else { y += drawBlock(ctx, tb, x, y, al, color) + gap; drawBlock(ctx, sb, x, y, al, color); }
      drawMark(ctx, cfg, centered ? W / 2 : pad, pos === 'top' ? H - pad - W * 0.03 : pad, W * 0.11, color, centered ? 'center' : 'left');
    } };
  };

  C.frame = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    if (opts.postcard && W > H) {
      const m = u * 5;
      return { paper: cfg.paper, slots: [{ x: m, y: m, w: W * 0.6 - m, h: H - m * 2 }], over(ctx) {
        const x = W * 0.6 + u * 4, mw = W - x - m;
        ctx.fillStyle = cfg.ink; ctx.globalAlpha = 0.25; ctx.fillRect(x - u * 2, m, Math.max(1, u * 0.15), H - m * 2); ctx.globalAlpha = 1;
        drawBlock(ctx, block(ctx, f.title, disp(cfg, H * 0.09, mw, 4)), x, m + u * 2, 'left', cfg.ink);
        const sb = small(ctx, f.small, mw, H * 0.026);
        drawBlock(ctx, sb, x, H - m - sb.h - u * 6, 'left', cfg.ink);
        drawMark(ctx, cfg, x, H - m - u * 3, W * 0.07, cfg.ink);
      } };
    }
    const m = opts.wide ? u * 11 : u * 6.5;
    const textH = opts.wide ? H * 0.12 : H * 0.17;
    const top = cfg.variant === 1;
    const ph = H - m * 2 - textH;
    return { paper: cfg.paper, slots: [{ x: m, y: top ? m + textH : m, w: W - m * 2, h: ph }], over(ctx) {
      const centered = opts.wide || opts.profile;
      const x = centered ? W / 2 : m, al = centered ? 'center' : 'left';
      const ty = top ? m + u * 1.5 : m + ph + u * 3.5;
      const tb = block(ctx, f.title, disp(cfg, opts.wide ? W * 0.045 : W * 0.075, W - m * 2 - (centered ? 0 : W * 0.18), 1));
      const h1 = drawBlock(ctx, tb, x, ty, al, cfg.ink);
      drawBlock(ctx, small(ctx, f.small, W - m * 2, W * 0.017), x, ty + h1 + u * 1.8, al, cfg.ink);
      if (!centered) drawMark(ctx, cfg, W - m, ty + u * 0.6, W * 0.1, cfg.ink, 'right');
      else drawMark(ctx, cfg, W / 2, H - m * 0.62 - W * 0.012, W * 0.07, cfg.ink, 'center');
    } };
  };

  C.cover = (cfg) => {
    const { W, H, u, pad, f, opts } = cfg;
    if (opts.book) {
      const m = u * 9, side = Math.min(W - m * 2, H * 0.58);
      const y0 = (H - side) / 2 + u * 2;
      return { paper: cfg.paper, slots: [{ x: (W - side) / 2, y: y0, w: side, h: side }], over(ctx) {
        const mb = block(ctx, f.masthead, disp(cfg, W * 0.075, W - m * 2, 2));
        drawBlock(ctx, mb, W / 2, Math.max(m * 0.8, y0 - mb.h - u * 5), 'center', cfg.ink);
        drawBlock(ctx, small(ctx, [f.title, f.small].filter(Boolean).join('  ·  '), W - m * 2, W * 0.018), W / 2, y0 + side + u * 5, 'center', cfg.ink);
        drawMark(ctx, cfg, W / 2, H - m * 0.7, W * 0.08, cfg.ink, 'center');
      } };
    }
    return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
      const color = cfg.inkOnPhoto;
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.3); g.addColorStop(0, 'rgba(0,0,0,.42)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.3);
      scrim(ctx, W, H, 'bottom', 0.6);
      const bottomMast = cfg.variant === 1;
      // Masthead fills the width on one line, like a magazine nameplate.
      const mb = block(ctx, f.masthead, disp(cfg, W * 0.3, W - pad * 2, 1, { italic: cfg.italic && !opts.sport, track: cfg.font.upper ? 0.01 : -0.02 }));
      const mastColor = opts.event && cfg.accent && lum(cfg.accent) > 0.3 ? cfg.accent : color;
      if (!bottomMast) drawBlock(ctx, mb, W / 2, pad * 0.9, 'center', mastColor);
      const lines = String(f.list || '').split('\n').filter(Boolean);
      let ly = bottomMast ? pad * 1.4 : pad * 0.9 + mb.h + u * 5;
      for (const l of lines.slice(0, 5)) ly += drawBlock(ctx, small(ctx, l, W * 0.36, W * 0.02, { track: 0.14 }), pad, ly, 'left', color) + u * 2.4;
      const sb = small(ctx, f.small, W - pad * 2, W * 0.018);
      const tb = block(ctx, f.title, disp(cfg, W * 0.11, W - pad * 2, 2));
      let y = H - pad - (bottomMast ? mb.h + u * 3 : 0) - tb.h - (sb.h ? sb.h + u * 2 : 0);
      y += drawBlock(ctx, tb, pad, y, 'left', color) + u * 2;
      drawBlock(ctx, sb, pad, y, 'left', color);
      if (bottomMast) drawBlock(ctx, mb, W / 2, H - pad - mb.h, 'center', mastColor);
      drawMark(ctx, cfg, W - pad, bottomMast ? pad * 1.4 : ly, W * 0.09, color, 'right');
    } };
  };

  C.polaroid = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const n = opts.stack ? 3 : 1;
    const short = Math.min(W, H);
    const pw = n === 1 ? Math.min(W * 0.76, H * 0.6) : short * (W > H ? 0.42 : 0.5);
    const border = pw * 0.055, chin = pw * 0.22;
    const centres = n === 1 ? [[W / 2, H * 0.47, -0.03]] : W > H
      ? [[W * 0.3, H * 0.47, -0.07], [W * 0.52, H * 0.5, 0.04], [W * 0.73, H * 0.46, -0.02]]
      : [[W * 0.4, H * 0.29, -0.06], [W * 0.6, H * 0.5, 0.05], [W * 0.44, H * 0.71, -0.025]];
    const slots = centres.map(([cx, cy, rot]) => {
      const bh = pw + border + chin;
      const r = { x: cx - pw / 2, y: cy - bh / 2 + border, w: pw, h: pw, rot, chin, border };
      r.frame = (ctx) => withRot(ctx, r, () => {
        ctx.shadowColor = 'rgba(0,0,0,.22)'; ctx.shadowBlur = u * 3; ctx.shadowOffsetY = u * 0.8;
        ctx.fillStyle = '#fbfaf7';
        ctx.fillRect(r.x - border, r.y - border, pw + border * 2, bh);
        ctx.shadowColor = 'transparent';
      });
      return r;
    });
    return { paper: cfg.paper, slots, over(ctx) {
      const r = slots[slots.length - 1];
      withRot(ctx, r, () => {
        const tb = block(ctx, f.title, disp(cfg, r.chin * 0.42, r.w * 0.9, 1, { italic: true }));
        drawBlock(ctx, tb, r.x + r.w / 2, r.y + r.h + (r.chin - r.border) / 2 - tb.h / 2 + r.border * 0.3, 'center', '#2a2420');
      });
      drawMark(ctx, cfg, W / 2, H - u * 7, W * 0.08, cfg.ink, 'center');
    } };
  };

  C.filmstrip = (cfg) => {
    const { W, H, u, f } = cfg;
    const land = W > H, n = 3;
    const rail = (land ? H : W) * 0.09, g = u * 1.6;
    const slots = [];
    if (land) {
      const fw = (W - g * (n + 1)) / n;
      for (let i = 0; i < n; i++) slots.push({ x: g + i * (fw + g), y: rail, w: fw, h: H - rail * 2 });
    } else {
      const top = u * 4, bottom = H * 0.1;
      const fh = (H - top - bottom - g * (n - 1)) / n;
      for (let i = 0; i < n; i++) slots.push({ x: rail, y: top + i * (fh + g), w: W - rail * 2, h: fh });
    }
    return { paper: '#0d0c0b', slots, over(ctx) {
      ctx.fillStyle = 'rgba(245,240,230,.9)';
      const hole = rail * 0.34, step = hole * 2.1;
      if (land) for (let x = step / 2; x < W; x += step) { ctx.fillRect(x, rail * 0.33, hole, hole * 0.75); ctx.fillRect(x, H - rail * 0.33 - hole * 0.75, hole, hole * 0.75); }
      else for (let y = u * 3; y < H * 0.9; y += step) { ctx.fillRect(rail * 0.33, y, hole * 0.75, hole); ctx.fillRect(W - rail * 0.33 - hole * 0.75, y, hole * 0.75, hole); }
      const amber = 'rgba(232,170,60,.9)';
      const sb = small(ctx, f.small, W * 0.7, (land ? H : W) * 0.022, { track: 0.3 });
      if (land) drawBlock(ctx, sb, W / 2, H - rail * 0.9, 'center', amber);
      else {
        drawBlock(ctx, sb, rail, H - H * 0.1 + u * 3, 'left', amber);
        drawMark(ctx, cfg, W - rail, H - H * 0.1 + u * 3, W * 0.1, 'rgba(245,240,230,.85)', 'right');
      }
    } };
  };

  C.collage = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const n = opts.layout === 4 ? 4 : 3;
    const g = u * 1.4, m = u * 4.5;
    const band = opts.big ? H * 0.2 : H * 0.15;
    const bandTop = opts.band === 'top';
    const x0 = m, y0 = bandTop ? band : m, iw = W - m * 2, ih = H - band - m;
    const alt = cfg.variant === 1;
    let slots;
    if (n === 3 && !alt) {
      const tH = (ih - g) * 0.58, hw = (iw - g) / 2;
      slots = [{ x: x0, y: y0, w: iw, h: tH }, { x: x0, y: y0 + tH + g, w: hw, h: ih - tH - g }, { x: x0 + hw + g, y: y0 + tH + g, w: iw - hw - g, h: ih - tH - g }];
    } else if (n === 3) {
      const lw = (iw - g) * 0.6, hh = (ih - g) / 2;
      slots = [{ x: x0, y: y0, w: lw, h: ih }, { x: x0 + lw + g, y: y0, w: iw - lw - g, h: hh }, { x: x0 + lw + g, y: y0 + hh + g, w: iw - lw - g, h: ih - hh - g }];
    } else if (!alt) {
      const hw = (iw - g) / 2, hh = (ih - g) / 2;
      slots = [0, 1, 2, 3].map((i) => ({ x: x0 + (i % 2) * (hw + g), y: y0 + Math.floor(i / 2) * (hh + g), w: hw, h: hh }));
    } else {
      const tH = (ih - g) * 0.64, tw = (iw - g * 2) / 3;
      slots = [{ x: x0, y: y0, w: iw, h: tH }, ...[0, 1, 2].map((i) => ({ x: x0 + i * (tw + g), y: y0 + tH + g, w: tw, h: ih - tH - g }))];
    }
    return { paper: cfg.paper, slots, over(ctx) {
      const by = bandTop ? 0 : H - band;
      const tb = block(ctx, f.title, disp(cfg, opts.big ? band * 0.5 : band * 0.36, iw * 0.72, opts.big ? 1 : 2));
      const sb = small(ctx, f.small, iw * 0.72, W * 0.017);
      const total = tb.h + (sb.h ? u * 1.6 + sb.h : 0);
      let y = by + (band - total) / 2 + (bandTop ? m * 0.3 : -m * 0.15);
      y += drawBlock(ctx, tb, m, y, 'left', cfg.ink) + u * 1.6;
      drawBlock(ctx, sb, m, y, 'left', cfg.ink);
      if (opts.colors && cfg.gd && cfg.gd.homeColor) {
        const bh = u * 0.9, bw = W * 0.09;
        ctx.fillStyle = cfg.gd.homeColor; ctx.fillRect(W - m - bw * 2 - u, by + band / 2 - bh / 2, bw, bh);
        ctx.fillStyle = cfg.gd.awayColor || '#888'; ctx.fillRect(W - m - bw, by + band / 2 - bh / 2, bw, bh);
      } else drawMark(ctx, cfg, W - m, by + band / 2 - W * 0.012, W * 0.1, cfg.ink, 'right');
    } };
  };

  C.poster = (cfg) => {
    const { W, H, u, pad, f, opts } = cfg;
    return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
      const color = cfg.inkOnPhoto;
      const pos = cfg.pos;
      scrim(ctx, W, H, pos, 0.78);
      const maxW = W - pad * 2;
      const sub = small(ctx, f.subtitle, maxW, W * (opts.announce ? 0.026 : 0.019), { track: 0.32 });
      const tb = block(ctx, f.title, disp(cfg, W * 0.16, maxW, 2));
      const sb = small(ctx, f.small, maxW, W * 0.017, { track: 0.4 });
      const total = (sub.h ? sub.h + u * 3 : 0) + tb.h + u * 3.4 + sb.h;
      let y = pos === 'top' ? pad * 1.5 : pos === 'middle' ? (H - total) / 2 : H - H * 0.1 - total;
      if (sub.h) y += drawBlock(ctx, sub, W / 2, y, 'center', color) + u * 3;
      y += drawBlock(ctx, tb, W / 2, y, 'center', color) + u * 3.4;
      if (sb.h) {
        ctx.fillStyle = color; ctx.globalAlpha = 0.5; ctx.fillRect(W / 2 - W * 0.04, y - u * 1.6, W * 0.08, Math.max(1, u * 0.18)); ctx.globalAlpha = 1;
        drawBlock(ctx, sb, W / 2, y + u * 0.6, 'center', color);
      }
      drawMark(ctx, cfg, W / 2, pos === 'top' ? H - pad - W * 0.02 : pad, W * 0.1, color, 'center');
    } };
  };

  C.type = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const m = u * 6, big = opts.big, alt = cfg.variant === 1;
    const tAreaH = big ? H * 0.34 : H * 0.28;
    const pw = W * (big ? 0.64 : 0.72);
    const ph = H - m * 2 - tAreaH - u * 6;
    return { paper: cfg.paper, slots: [{ x: alt ? m : (W - pw) / 2, y: alt ? m : m + tAreaH, w: alt ? W - m * 2 : pw, h: ph }], over(ctx) {
      const tb = block(ctx, f.title, disp(cfg, W * (big ? 0.2 : 0.15), W - m * 2, big ? 3 : 2, { italic: cfg.italic || opts.italic }));
      drawBlock(ctx, tb, W / 2, alt ? m + ph + u * 4 : m + (tAreaH - tb.h) / 2, 'center', cfg.ink);
      const sb = small(ctx, f.small, W - m * 2, W * 0.017, { track: 0.32 });
      drawBlock(ctx, sb, W / 2, H - m - sb.h, 'center', cfg.ink);
      drawMark(ctx, cfg, W / 2, alt ? H - m - sb.h - u * 6 : m * 0.55, W * 0.07, cfg.ink, 'center');
    } };
  };

  C.card = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const greetColor = opts.accent && lum(cfg.paper) > 0.5 ? opts.accent : cfg.ink;
    const it = opts.romance || cfg.italic;
    if (opts.full) {
      return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
        const c = cfg.inkOnPhoto;
        scrim(ctx, W, H, 'middle', 0.85);
        const gb = block(ctx, f.greeting, disp(cfg, W * 0.13, W * 0.84, 2, { italic: it }));
        const nb = block(ctx, f.names, disp(cfg, W * 0.075, W * 0.84, 2, { italic: it }));
        const sb = small(ctx, f.subtitle, W * 0.8, W * 0.02);
        let y = (H - (gb.h + u * 5 + nb.h + u * 4 + sb.h)) / 2;
        y += drawBlock(ctx, gb, W / 2, y, 'center', c) + u * 5;
        y += drawBlock(ctx, nb, W / 2, y, 'center', c) + u * 4;
        drawBlock(ctx, sb, W / 2, y, 'center', c);
        drawMark(ctx, cfg, W / 2, H - u * 8, W * 0.08, c, 'center');
      } };
    }
    const inset = cfg.variant === 1;
    const m = inset ? u * 7 : 0;
    const ph = H * (inset ? 0.56 : 0.6);
    return { paper: cfg.paper, slots: [{ x: m, y: m, w: W - m * 2, h: ph }], over(ctx) {
      const area = H - m - ph;
      const gb = block(ctx, f.greeting, disp(cfg, W * 0.1, W * 0.84, 2, { italic: it }));
      const sub = f.subtitle && f.subtitle !== '—' ? f.subtitle : '';
      const sb = block(ctx, sub, disp(cfg, W * 0.036, W * 0.8, 2, { italic: hasItalic(cfg.fontId), upper: false, weight: 400, track: 0 }));
      const nb = small(ctx, f.names, W * 0.8, W * 0.019, { track: 0.3 });
      const total = gb.h + (sb.h ? u * 2.6 + sb.h : 0) + u * 5 + nb.h;
      let y = m + ph + (area - total) / 2 - u;
      y += drawBlock(ctx, gb, W / 2, y, 'center', greetColor);
      if (sb.h) y += u * 2.6 + drawBlock(ctx, sb, W / 2, y + u * 2.6, 'center', cfg.ink);
      drawBlock(ctx, nb, W / 2, y + u * 5, 'center', cfg.ink);
      drawMark(ctx, cfg, W / 2, H - u * 5.5, W * 0.06, cfg.ink, 'center');
    } };
  };

  C.split = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const tall = H > W * 1.4, flip = cfg.variant === 1;
    let slot, tx, ty, tw, th;
    if (tall) {
      const ph = H * 0.62;
      slot = { x: 0, y: flip ? H - ph : 0, w: W, h: ph };
      tx = u * 7; ty = flip ? u * 8 : ph + u * 7; tw = W - u * 14; th = H - ph - u * 14;
    } else {
      const pw = W * 0.54;
      slot = { x: flip ? W - pw : 0, y: 0, w: pw, h: H };
      tx = flip ? u * 6 : pw + u * 6; ty = u * 7; tw = W - pw - u * 12; th = H - u * 14;
    }
    return { paper: cfg.paper, slots: [slot], over(ctx) {
      const kb = small(ctx, f.small, tw, W * 0.017, { track: 0.28 });
      drawBlock(ctx, kb, tx, ty, 'left', cfg.ink);
      if (opts.kicker) { ctx.fillStyle = cfg.accent && lum(cfg.accent) !== lum(cfg.paper) ? cfg.accent : cfg.ink; ctx.fillRect(tx, ty + kb.h + u * 2, u * 6, Math.max(2, u * 0.35)); }
      const nb = block(ctx, f.name, disp(cfg, W * (tall ? 0.11 : 0.082), tw, 3));
      const rb = block(ctx, f.role, { font: BODY(), size: W * 0.026, maxW: tw, maxLines: 2, upper: false, weight: 300, track: 0 });
      const total = nb.h + u * 3 + rb.h;
      const y = tall ? ty + kb.h + u * 6 : ty + th - total - u * 6;
      drawBlock(ctx, nb, tx, y, 'left', cfg.ink);
      drawBlock(ctx, rb, tx, y + nb.h + u * 3, 'left', cfg.ink);
      drawMark(ctx, cfg, tx + tw, tall ? ty : ty + th - W * 0.02, W * 0.09, cfg.ink, 'right');
    } };
  };

  function teamColours(ctx, cfg, x, y, w, h) {
    const gd = cfg.gd || {};
    if (!gd.homeColor && !gd.awayColor) return;
    if (w >= h) { ctx.fillStyle = gd.homeColor || '#f5f5f5'; ctx.fillRect(x, y, w / 2, h); ctx.fillStyle = gd.awayColor || '#8a8a8a'; ctx.fillRect(x + w / 2, y, w / 2, h); }
    else { ctx.fillStyle = gd.homeColor || '#f5f5f5'; ctx.fillRect(x, y, w, h / 2); ctx.fillStyle = gd.awayColor || '#8a8a8a'; ctx.fillRect(x, y + h / 2, w, h / 2); }
  }

  C.scoreboard = (cfg) => {
    const { W, H, u, pad, f, opts } = cfg;
    const land = W > H;
    const ph = land ? H : Math.round(H * (H > W * 1.5 ? 0.66 : 0.7));
    return { paper: '#0a0a0a', slots: [{ x: 0, y: 0, w: land ? W * 0.6 : W, h: ph }], over(ctx) {
      const bx = land ? W * 0.6 : 0, by = land ? 0 : ph, bw = land ? W * 0.4 : W, bh = land ? H : H - ph;
      const bar = Math.max(4, u * 0.8);
      ctx.fillStyle = '#0a0a0a'; ctx.fillRect(bx, by, bw, bh);
      teamColours(ctx, cfg, bx, by, land ? bar : bw, land ? bh : bar);
      const cx = bx + bw / 2;
      const hasScore = !opts.vs && f.homeScore !== '' && f.homeScore != null && f.awayScore !== '' && f.awayScore != null;
      const score = hasScore ? `${f.homeScore}–${f.awayScore}` : 'VS';
      const comp = small(ctx, f.small, bw - pad * 2, Math.min(W, H) * 0.02, { track: 0.32 });
      const sz = block(ctx, score, disp(cfg, bh * (land ? 0.2 : 0.42), bw * 0.5, 1, { italic: false }));
      const nameSize = Math.min(W, H) * (land ? 0.07 : 0.065);
      if (land) {
        let y = by + bh * 0.2;
        y += drawBlock(ctx, comp, cx, y, 'center', '#8a8a8a') + u * 6;
        y += drawBlock(ctx, block(ctx, f.home, disp(cfg, nameSize, bw - pad * 2, 1)), cx, y, 'center', '#f5f5f5') + u * 3;
        y += drawBlock(ctx, sz, cx, y, 'center', '#f5f5f5') + u * 3;
        drawBlock(ctx, block(ctx, f.away, disp(cfg, nameSize, bw - pad * 2, 1)), cx, y, 'center', '#f5f5f5');
      } else {
        drawBlock(ctx, comp, cx, by + bh * 0.14, 'center', '#8a8a8a');
        const sy = by + bh * 0.32;
        drawBlock(ctx, sz, cx, sy, 'center', '#f5f5f5');
        const side = (bw - sz.w) / 2 - pad * 1.1;
        const hb = block(ctx, f.home, disp(cfg, nameSize, side, 2));
        const ab = block(ctx, f.away, disp(cfg, nameSize, side, 2));
        const mid = sy + sz.h / 2;
        drawBlock(ctx, hb, pad, mid - hb.h / 2, 'left', '#f5f5f5');
        drawBlock(ctx, ab, W - pad, mid - ab.h / 2, 'right', '#f5f5f5');
        if (cfg.logos) {
          const ls = W * 0.075;
          if (cfg.assets.homeLogo) drawContain(ctx, cfg.assets.homeLogo, pad, mid - hb.h / 2 - ls - u * 2, ls, ls);
          if (cfg.assets.awayLogo) drawContain(ctx, cfg.assets.awayLogo, W - pad - ls, mid - ab.h / 2 - ls - u * 2, ls, ls);
        }
      }
      drawMark(ctx, cfg, pad, pad, Math.min(W, H) * 0.12, '#f5f5f5');
    } };
  };

  C.player = (cfg) => {
    const { W, H, u, pad, f, opts } = cfg;
    return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
      const color = cfg.inkOnPhoto;
      scrim(ctx, W, H, 'bottom', 0.8);
      if (f.number) {
        const nb = block(ctx, f.number, disp(cfg, Math.min(W, H) * 0.5, W * 0.6, 1, { italic: false }));
        setFont(ctx, nb.o.font, nb.size, nb.o);
        ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = Math.max(2, u * 0.35); ctx.strokeStyle = 'rgba(255,255,255,.55)';
        ctx.strokeText(nb.lines[0], W - pad * 0.6, pad + nb.size * 0.78);
        reset(ctx);
      }
      const maxW = W - pad * 2;
      const kb = small(ctx, f.small, maxW, W * 0.02, { track: 0.3 });
      const nb = block(ctx, f.name, disp(cfg, W * 0.15, maxW, 2));
      let y = H - pad * (H > W * 1.5 ? 2 : 1.1) - nb.h - kb.h - u * 3;
      if (opts.potm) { ctx.fillStyle = cfg.accent && lum(cfg.accent) < 0.9 ? cfg.accent : '#e9c46a'; ctx.fillRect(pad, y - u * 3, u * 8, Math.max(3, u * 0.5)); }
      y += drawBlock(ctx, kb, pad, y, 'left', color) + u * 3;
      drawBlock(ctx, nb, pad, y, 'left', color);
      teamColours(ctx, cfg, 0, H - Math.max(4, u * 0.8), W, Math.max(4, u * 0.8));
      drawMark(ctx, cfg, pad, pad, W * 0.12, color);
    } };
  };

  C.lineup = (cfg) => {
    const { W, H, u, f, opts } = cfg;
    const tall = H > W * 1.3;
    const ink = opts.clean ? cfg.ink : '#f5f5f5';
    return { slots: [{ x: 0, y: 0, w: W, h: H }], over(ctx) {
      const px = tall ? 0 : W * 0.48, py = tall ? H * 0.46 : 0, pw = tall ? W : W * 0.52, ph = tall ? H * 0.54 : H;
      ctx.fillStyle = opts.clean ? cfg.paper : 'rgba(8,8,8,.86)'; ctx.fillRect(px, py, pw, ph);
      const m = u * 6;
      let y = py + m;
      y += drawBlock(ctx, block(ctx, f.title, disp(cfg, W * 0.09, pw - m * 2, 2)), px + m, y, 'left', ink) + u * 4;
      const rows = String(f.list || '').split('\n').filter(Boolean).slice(0, 14);
      const avail = py + ph - m - y - u * 6;
      const rs = Math.min(W * 0.034, avail / Math.max(1, rows.length) / 1.55);
      rows.forEach((row, i) => drawBlock(ctx, block(ctx, row, { font: BODY(), size: rs, maxW: pw - m * 2, maxLines: 1, upper: !opts.clean, weight: opts.clean ? 300 : 500, track: opts.clean ? 0 : 0.06 }), px + m, y + i * rs * 1.55, 'left', ink));
      if (!opts.clean) teamColours(ctx, cfg, px, py, tall ? pw : Math.max(4, u * 0.8), tall ? Math.max(4, u * 0.8) : ph);
      drawMark(ctx, cfg, px + pw - m, py + ph - m - W * 0.02, W * 0.1, ink, 'right');
    } };
  };

  // ---------------------------------------------------------- composition
  const VARIANTS = { frame: 2, cover: 2, collage: 2, type: 2, card: 2, split: 2, full: 2 };
  const POS = ['full', 'poster'];

  function compose(st) {
    const t = st.template, W = st.W, H = st.H;
    const u = Math.min(W, H) / 100;
    const cfg = {
      W, H, u, pad: u * 6.5, t, opts: t.opts || {}, f: st.fields, font: CAT().FONTS[st.font] || CAT().FONTS.inter, fontId: st.font,
      italic: !!(t.opts && t.opts.italic) || !!st.italic,
      ink: st.ink, paper: st.paper, inkOnPhoto: st.inkPhoto, accent: st.accent,
      pos: st.pos, variant: st.variant, gd: st.boot.gameday, assets: st.assets || {}, valthr: st.valthr, logos: st.logos,
    };
    return (C[t.base] || C.full)(cfg);
  }

  // Paints a composition. sources[i] = { img, sx, sy, sw, sh } or null.
  function paint(ctx, st, comp, sources, preview) {
    ctx.save();
    ctx.fillStyle = comp.paper || '#0a0a0a';
    ctx.fillRect(0, 0, st.W, st.H);
    comp.slots.forEach((r, i) => {
      if (r.frame) r.frame(ctx);
      if (sources[i]) paintSlot(ctx, sources[i], r, preview && st.mono);
      else withRot(ctx, r, () => { ctx.fillStyle = 'rgba(128,128,128,.25)'; ctx.fillRect(r.x, r.y, r.w, r.h); });
    });
    reset(ctx);
    comp.over(ctx);
    reset(ctx);
    ctx.restore();
  }

  // ------------------------------------------------------------ the editor
  function editor({ title, W, H, slots, onExport, panel, mono }) {
    const { h, icon } = R();
    const canvas = h('canvas', { 'aria-label': T('studio.hint') });
    const wrapEl = h('div', { class: 'rv-studio__canvaswrap' }, canvas, h('div', { class: 'rv-studio__hint' }, T('studio.hint')));
    const panelEl = h('div', { class: 'rv-studio__panel' });
    const exportBtn = h('button', { class: 'rv-btn rv-btn--solid', type: 'button' }, T('studio.download'));
    const shareBtn = navigator.canShare ? h('button', { class: 'rv-btn', type: 'button' }, T('studio.saveShare')) : null;
    const sizeEl = h('span', { class: 'rv-studio__size' });
    const root = h('div', { class: 'rv-studio', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'rv-studio__top' }, h('h2', null, title), icon('close', T('close'), { onclick: () => close() })),
      h('div', { class: 'rv-studio__body' }, wrapEl, panelEl),
      h('div', { class: 'rv-studio__foot' }, sizeEl, shareBtn, exportBtn));
    document.body.append(root);
    const ctx = canvas.getContext('2d');
    const st = { W, H, slots, active: 0, mono, root };
    let previewScale = 1;

    function size() {
      const r = wrapEl.getBoundingClientRect();
      const maxW = r.width - 24, maxH = r.height - 40;
      previewScale = Math.min(maxW / st.W, maxH / st.H, 1);
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(st.W * previewScale * dpr);
      canvas.height = Math.round(st.H * previewScale * dpr);
      canvas.style.width = `${Math.round(st.W * previewScale)}px`;
      canvas.style.height = `${Math.round(st.H * previewScale)}px`;
      sizeEl.textContent = `${st.W} × ${st.H} px`;
      draw();
    }
    let drawing = false;
    async function draw() {
      if (drawing) { draw.again = true; return; }
      drawing = true;
      try {
        const comp = st.compose();
        st.comp = comp;
        const sources = await Promise.all(comp.slots.map(async (r, i) => {
          const slot = st.slots[i];
          if (!slot || !slot.photo) return null;
          try {
            const im = await loadImage(R().img(slot.photo.id, 'lg'));
            const v = visibleRect(slot, r.w, r.h);
            return { img: im, sx: v.x * im.naturalWidth, sy: v.y * im.naturalHeight, sw: v.w * im.naturalWidth, sh: v.h * im.naturalHeight };
          } catch { return null; }
        }));
        ctx.setTransform(canvas.width / st.W, 0, 0, canvas.height / st.H, 0, 0);
        paint(ctx, st, comp, sources, true);
        if (comp.slots.length > 1) {
          const r = comp.slots[st.active];
          if (r) withRot(ctx, r, () => { ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 3 / previewScale; ctx.setLineDash([10 / previewScale, 6 / previewScale]); ctx.strokeRect(r.x, r.y, r.w, r.h); });
        }
        st.drawn = (st.drawn || 0) + 1;
      } finally {
        drawing = false;
      }
      if (draw.again) { draw.again = false; draw(); }
    }

    // interaction
    const pts = new Map();
    let drag = null, pinch = null;
    const toCanvas = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / previewScale, y: (e.clientY - r.top) / previewScale }; };
    const local = (r, p) => {
      if (!r.rot) return p;
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, c = Math.cos(-r.rot), s = Math.sin(-r.rot);
      return { x: cx + (p.x - cx) * c - (p.y - cy) * s, y: cy + (p.x - cx) * s + (p.y - cy) * c };
    };
    function slotAt(pt) {
      const rs = (st.comp && st.comp.slots) || [];
      for (let i = rs.length - 1; i >= 0; i--) { const r = rs[i], q = local(r, pt); if (q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h) return i; }
      return -1;
    }
    function zoomBy(k) {
      const s = st.slots[st.active];
      if (!s) return;
      s.scale = Math.min(6, Math.max(1, s.scale * k));
      zoomInput.value = s.scale;
      draw();
    }
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const idx = slotAt(toCanvas(e));
      if (idx >= 0 && idx !== st.active) { st.active = idx; syncZoom(); renderPanel(); draw(); }
      const s = st.slots[st.active];
      if (!s) return;
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: s.scale }; drag = null; }
      else drag = { x: e.clientX, y: e.clientY, cx: s.cx, cy: s.cy };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const s = st.slots[st.active];
      if (!s || !s.photo) return;
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        s.scale = Math.min(6, Math.max(1, pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
        zoomInput.value = s.scale; draw(); return;
      }
      if (!drag || !st.comp) return;
      const r = st.comp.slots[st.active];
      if (!r) return;
      const v = visibleRect(s, r.w, r.h);
      let dx = (e.clientX - drag.x) / previewScale, dy = (e.clientY - drag.y) / previewScale;
      if (r.rot) { const c = Math.cos(-r.rot), sn = Math.sin(-r.rot); [dx, dy] = [dx * c - dy * sn, dx * sn + dy * c]; }
      s.cx = drag.cx - dx / r.w * v.w;
      s.cy = drag.cy - dy / r.h * v.h;
      draw();
    });
    const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) drag = null; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.06 : 1 / 1.06); }, { passive: false });
    canvas.tabIndex = 0;
    canvas.addEventListener('keydown', (e) => {
      const s = st.slots[st.active]; if (!s) return;
      const step = 0.02 / s.scale;
      if (e.key === 'ArrowLeft') s.cx -= step; else if (e.key === 'ArrowRight') s.cx += step;
      else if (e.key === 'ArrowUp') s.cy -= step; else if (e.key === 'ArrowDown') s.cy += step;
      else if (e.key === '+' || e.key === '=') return zoomBy(1.08); else if (e.key === '-') return zoomBy(1 / 1.08);
      else return;
      e.preventDefault(); draw();
    });

    const zoomInput = h('input', { type: 'range', min: '1', max: '4', step: '0.01', value: '1', class: 'rv-studio__zoom', 'aria-label': T('studio.zoom') });
    zoomInput.addEventListener('input', () => { const s = st.slots[st.active]; if (s) { s.scale = Number(zoomInput.value); draw(); } });
    function syncZoom() { const s = st.slots[st.active]; zoomInput.value = s ? s.scale : 1; }
    const zoomGroup = () => h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, T('studio.zoom')), zoomInput);

    function renderPanel() {
      const keep = panelEl.scrollTop;
      panelEl.innerHTML = '';
      if (panel) panel(panelEl, st, { draw, size, renderPanel, zoom: zoomGroup() });
      else panelEl.append(zoomGroup());
      panelEl.scrollTop = keep;
    }

    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    addEventListener('keydown', onKey, true);
    const onResize = () => size();
    addEventListener('resize', onResize);
    function close() { removeEventListener('keydown', onKey, true); removeEventListener('resize', onResize); root.remove(); }

    async function run(kind) {
      exportBtn.disabled = true; if (shareBtn) shareBtn.disabled = true;
      const old = exportBtn.textContent; exportBtn.textContent = T('studio.rendering');
      try { await onExport(st, kind); } catch (e) { console.error(e); R().toast(T('studio.failed')); }
      exportBtn.disabled = false; if (shareBtn) shareBtn.disabled = false; exportBtn.textContent = old;
    }
    exportBtn.addEventListener('click', () => run('download'));
    if (shareBtn) shareBtn.addEventListener('click', () => run('share'));

    Object.assign(st, { redraw: draw, resize: size, close, renderPanel, syncZoom });
    st.start = () => requestAnimationFrame(() => { renderPanel(); size(); canvas.focus({ preventScroll: true }); });
    return st;
  }

  // Export: each slot from the original at exact size, then the same paint().
  async function exportCanvas(st, api) {
    const comp = st.compose();
    const out = document.createElement('canvas');
    out.width = st.W; out.height = st.H;
    const ctx = out.getContext('2d');
    const sources = await Promise.all(comp.slots.map(async (r, i) => {
      const s = st.slots[i]; if (!s || !s.photo) return null;
      const v = visibleRect(s, r.w, r.h);
      const q = new URLSearchParams({ x: v.x.toFixed(5), y: v.y.toFixed(5), w: v.w.toFixed(5), h: v.h.toFixed(5), W: Math.max(64, Math.round(r.w)), H: Math.max(64, Math.round(r.h)), mono: st.mono ? '1' : '0' });
      const res = await fetch(`${api}/render/${s.photo.id}?${q}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('render failed');
      const bmp = await createImageBitmap(await res.blob());
      return { img: bmp, sx: 0, sy: 0, sw: bmp.width, sh: bmp.height };
    }));
    paint(ctx, st, comp, sources, false);
    return new Promise((res) => out.toBlob(res, 'image/jpeg', 0.93));
  }

  async function deliver(blob, filename, kind) {
    const file = new File([blob], filename, { type: 'image/jpeg' });
    if (kind === 'share' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename }).catch(() => {});
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Token values for template text.
  function tokens(B) {
    const L = B.lang === 'en' ? 'en' : 'is';
    const gd = B.gameday || {};
    const client = B.clientName || B.title || '';
    const date = B.date && window.RevealI18n ? window.RevealI18n.fmtDate(L, B.date) : '';
    return {
      title: B.title || '', client, first: client.split(/\s+(?:&|og|and)\s+|\s+/)[0] || client,
      date, year: B.date ? String(new Date(B.date).getFullYear()) : String(new Date().getFullYear()),
      location: B.location || '', home: gd.home || '', away: gd.away || '',
      homeScore: gd.homeScore != null ? String(gd.homeScore) : '', awayScore: gd.awayScore != null ? String(gd.awayScore) : '',
      competition: gd.competition || B.eventName || '',
    };
  }
  const fill = (s, tk) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => (tk[k] != null ? tk[k] : ''))
    .split('\n').map((l) => l.replace(/^\s*·\s*|\s*·\s*$/g, '').trim()).join('\n').trim();

  // ======================================================== public API
  window.RevealStudio = {
    // Manual crop for a fixed download format.
    crop({ api, photo, format }) {
      const slot = { photo, scale: 1, cx: 0.5, cy: 0.5 };
      const st = editor({
        title: `${format.label} · ${format.w} × ${format.h}`, W: format.w, H: format.h, slots: [slot], mono: R().state.mono,
        onExport: async (s, kind) => {
          const v = visibleRect(slot, s.W, s.H);
          const q = new URLSearchParams({ f: format.id, x: v.x.toFixed(5), y: v.y.toFixed(5), w: v.w.toFixed(5), h: v.h.toFixed(5), mono: s.mono ? '1' : '0' });
          const url = `${api}/download/${photo.id}?${q}`;
          if (kind === 'share') {
            const r = await fetch(url, { credentials: 'same-origin' });
            return deliver(await r.blob(), `${photo.fn.replace(/\.[^.]+$/, '')}_${format.id}.jpg`, 'share');
          }
          const a = document.createElement('a'); a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove();
          R().toast(T('studio.renderingOriginal'));
        },
      });
      st.boot = R().boot;
      st.compose = () => ({ paper: '#0a0a0a', slots: [{ x: 0, y: 0, w: st.W, h: st.H }], over() {} });
      st.start();
    },

    // Full Social Studio: photos → template → personalise → download.
    async open({ boot, api, photoId, favs = [], selected = [] }) {
      const B = boot;
      const K = CAT();
      const lang = B.lang === 'en' ? 'en' : 'is';
      const allowed = (B.permissions.socialTemplates || []).filter((tid) => K.TEMPLATES[tid]
        && !(K.TEMPLATES[tid].base === 'scoreboard' && !(B.gameday && B.gameday.home)));
      if (!allowed.length) return R().toast(T('studio.notEnabled'));
      const br = B.permissions.branding || {};
      const id = B.identity || {};
      const startPhoto = R().byId.get(photoId) || B.photos[0];
      const pool = [...new Set([photoId, ...selected, ...favs, ...B.photos.slice(0, 80).map((p) => p.id)])].map((x) => R().byId.get(x)).filter(Boolean);
      const mk = (p) => ({ photo: p, scale: 1, cx: 0.5, cy: 0.42 });
      const picks = [startPhoto, ...pool.filter((p) => p.id !== startPhoto.id)];
      const slots = [0, 1, 2, 3].map((i) => mk(picks[i] || startPhoto));
      const tk = tokens(B);
      const edited = {};
      const lightType = (id.theme || 'dark') === 'light';
      const palette = [...new Set([id.ink, id.bg, id.accent, '#ffffff', '#0a0a0a', '#f4f2ee', '#1f1a17', '#9a2b2b'].map((c) => String(c || '').toLowerCase()).filter((c) => /^#[0-9a-f]{6}$/.test(c)))];

      const st = editor({
        title: T('studio.title'), W: 1080, H: 1350, slots, mono: R().state.mono,
        onExport: async (s, kind) => {
          const blob = await exportCanvas(s, api);
          await deliver(blob, `VALTHR_${B.slug}_${s.tplId}_${s.fmt}.jpg`, kind);
          R().post('/event', { type: 'social', photoId: s.slots[0].photo.id }).catch(() => {});
        },
        panel: (el, s, ctl) => panelUI(el, s, ctl),
      });
      Object.assign(st, { boot: B, valthr: br.valthr !== false, logos: br.logos !== false, accent: id.accent, pos: 'bottom', variant: 0, italic: false });

      const PAPER_BASES = ['frame', 'polaroid', 'collage', 'type', 'card', 'split'];
      function useTemplate(tid, keepFormat) {
        const t = K.TEMPLATES[tid];
        st.tplId = tid; st.template = t;
        if (!keepFormat || !t.formats.includes(st.fmt)) st.fmt = t.formats[0];
        const f = K.FORMATS[st.fmt]; st.W = f.w; st.H = f.h;
        st.fields = {};
        for (const [k, v] of Object.entries(t.fields || {})) st.fields[k] = edited[k] != null ? edited[k] : fill(v[lang] != null ? v[lang] : v.en, tk);
        // Font: the photographer's pick, else the template's character, else the identity.
        st.font = st.fontPinned || (t.types.includes('sport') ? 'bebas' : id.display || 'inter');
        st.mono = !!(t.opts && t.opts.mono) || !!st.monoPinned || R().state.mono;
        st.onPaper = PAPER_BASES.includes(t.base) || !!(t.opts && (t.opts.book || t.opts.bar || t.opts.clean));
        const defPaper = lightType ? id.bg : '#f4f2ee';
        st.paper = st.paperPinned || defPaper;
        st.ink = st.inkPinned || (lum(st.paper) > 0.5 ? (lightType ? id.ink : '#141414') : '#f5f5f5');
        st.inkPhoto = st.inkPhotoPinned || '#ffffff';
        if (!VARIANTS[t.base]) st.variant = 0;
        st.active = Math.min(st.active, Math.max(0, (t.photos || 1) - 1));
      }
      st.compose = () => compose(st);
      st.useTemplate = useTemplate;
      useTemplate(allowed[0]);

      function panelUI(el, s, ctl) {
        const { h } = R();
        const t = s.template;
        const chip = (label, on, fn, extra = {}) => h('button', Object.assign({ class: 'rv-chip', type: 'button', 'aria-pressed': String(!!on), onclick: fn }, extra), label);
        const group = (label, ...kids) => h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, label), ...kids);
        const relayout = () => { ctl.renderPanel(); ctl.size(); };
        const redraw = () => ctl.draw();

        // 1. Template
        el.append(group(T('studio.template'), h('div', { class: 'rv-studio__tpls' }, allowed.map((tid) => {
          const tt = K.TEMPLATES[tid];
          return chip(tt.label[lang] || tt.label.en, s.tplId === tid, async () => {
            useTemplate(tid, true);
            await fontsFor(s.font, true);
            relayout();
          }, { class: 'rv-chip rv-studio__tpl', 'data-tpl': tid });
        }))));
        // 2. Format
        el.append(group(T('studio.format'), h('div', { class: 'rv-studio__opts' }, t.formats.map((fid) => {
          const f = K.FORMATS[fid];
          return chip(f[lang] || f.en, s.fmt === fid, () => { s.fmt = fid; s.W = f.w; s.H = f.h; relayout(); }, { title: `${f.w} × ${f.h}`, 'data-fmt': fid });
        }))));
        // 3. Photographs
        const n = Math.max(1, (s.comp && s.comp.slots.length) || t.photos || 1);
        if (n > 1) el.append(group(T('studio.frame'), h('div', { class: 'rv-studio__opts' }, Array.from({ length: n }, (_, i) => chip(String(i + 1), s.active === i, () => { s.active = i; s.syncZoom(); ctl.renderPanel(); redraw(); })))));
        const cur = s.slots[s.active];
        el.append(group(n > 1 ? T('studio.frameHint', s.active + 1) : T('studio.photograph'), h('div', { class: 'rv-studio__thumbs' }, pool.slice(0, 80).map((p) => {
          const b = h('button', { type: 'button', 'aria-pressed': String(!!cur && cur.photo.id === p.id), 'aria-label': T('studio.usePhoto', p.i + 1) },
            h('img', { src: R().img(p.id, 'thumb'), alt: '', loading: 'lazy' }));
          b.addEventListener('click', () => { s.slots[s.active] = mk(p); s.syncZoom(); ctl.renderPanel(); redraw(); });
          return b;
        }))));
        el.append(ctl.zoom);
        // 4. Text
        const keys = Object.keys(t.fields || {});
        if (keys.length && br.text !== false) {
          const fields = h('div', { class: 'rv-studio__fields' });
          for (const k of keys) {
            const meta = K.FIELDS[k] || { en: k };
            const input = meta.multiline
              ? h('textarea', { class: 'rv-studio__text', rows: '4', maxlength: '400' })
              : h('input', { class: 'rv-studio__text', maxlength: k === 'number' || /Score/.test(k) ? '4' : '80' });
            input.value = s.fields[k] || '';
            input.dataset.field = k;
            input.addEventListener('input', () => { s.fields[k] = input.value; edited[k] = input.value; redraw(); });
            fields.append(h('label', { class: 'rv-studio__field' }, h('span', null, meta[lang] || meta.en), input));
          }
          el.append(group(T('studio.text'), fields));
        }
        // 5. Typography (approved fonts only)
        const fontRow = h('div', { class: 'rv-studio__opts' }, Object.entries(K.FONTS).map(([fid, f]) => chip(f.name, s.font === fid, async () => {
          s.font = fid; s.fontPinned = fid; await fontsFor(fid, true); ctl.renderPanel(); redraw();
        }, { style: `font-family:${f.css};font-weight:${Math.min(600, f.weight)};font-size:15px;text-transform:none;letter-spacing:0` })));
        let italicRow = null;
        if (hasItalic(s.font) && !(t.opts && t.opts.italic)) {
          const i = h('input', { type: 'checkbox' }); i.checked = !!s.italic;
          i.addEventListener('change', async () => { s.italic = i.checked; await fontsFor(s.font, true); redraw(); });
          italicRow = h('label', { class: 'rv-studio__toggle' }, h('span', null, T('studio.italic')), i);
        }
        el.append(group(T('studio.font'), fontRow, italicRow));
        // 6. Colour
        const swatches = (current, set) => h('div', { class: 'rv-studio__swatches' }, palette.map((c) => h('button', {
          type: 'button', class: 'rv-studio__swatch', style: `background:${c}`, 'aria-pressed': String(String(current).toLowerCase() === c), 'aria-label': c,
          onclick: () => { set(c); ctl.renderPanel(); redraw(); },
        })));
        const cg = group(T('studio.colour'));
        if (s.onPaper) {
          cg.append(h('span', { class: 'rv-studio__sub' }, T('studio.textColour')), swatches(s.ink, (c) => { s.ink = c; s.inkPinned = c; }));
          cg.append(h('span', { class: 'rv-studio__sub' }, T('studio.paper')), swatches(s.paper, (c) => { s.paper = c; s.paperPinned = c; }));
        } else {
          cg.append(h('span', { class: 'rv-studio__sub' }, T('studio.textColour')), swatches(s.inkPhoto, (c) => { s.inkPhoto = c; s.inkPhotoPinned = c; }));
        }
        el.append(cg);
        // 7. Composition
        const o = t.opts || {};
        const comp = [];
        if (POS.includes(t.base) && !o.quiet && !o.bar) comp.push(h('div', { class: 'rv-studio__opts' }, ['top', 'middle', 'bottom'].map((p) => chip(T(`studio.${p}`), s.pos === p, () => { s.pos = p; ctl.renderPanel(); redraw(); }))));
        if (VARIANTS[t.base] && !o.postcard && !o.book && !o.full && !o.quiet && !o.bar && !o.centered) comp.push(h('div', { class: 'rv-studio__opts' }, [0, 1].map((v) => chip(`${T('studio.variant')} ${v + 1}`, s.variant === v, () => { s.variant = v; ctl.renderPanel(); redraw(); }))));
        if (comp.length) el.append(group(T('studio.layout'), ...comp));
        // 8. Elements
        const toggle = (label, on, set) => {
          const input = h('input', { type: 'checkbox' }); input.checked = !!on;
          input.addEventListener('change', () => { set(input.checked); redraw(); });
          return h('label', { class: 'rv-studio__toggle' }, h('span', null, label), input);
        };
        const tg = group(T('studio.elements'));
        if (br.valthr !== false) tg.append(toggle(T('studio.mark'), s.valthr, (v) => { s.valthr = v; }));
        if (t.base === 'scoreboard' && B.gameday && (B.gameday.homeLogo || B.gameday.awayLogo) && br.logos !== false) tg.append(toggle(T('studio.logos'), s.logos, (v) => { s.logos = v; }));
        if (!o.mono) tg.append(toggle(T('studio.bw'), s.mono, (v) => { s.mono = v; s.monoPinned = v; }));
        el.append(tg);
      }

      // Assets: the VALTHR mark and any approved team logos.
      const a = {};
      await Promise.all([
        loadImage(LOGO).then((i) => { a.logo = i; }).catch(() => {}),
        B.gameday && B.gameday.homeLogo ? loadImage(B.gameday.homeLogo).then((i) => { a.homeLogo = i; }).catch(() => {}) : null,
        B.gameday && B.gameday.awayLogo ? loadImage(B.gameday.awayLogo).then((i) => { a.awayLogo = i; }).catch(() => {}) : null,
        fontsFor(st.font, true),
      ]);
      st.assets = a;
      st.start();
      window.RevealStudio._open = st; // for tests
    },
    _internal: { compose, paint, C, tokens, fill },
  };
})();
