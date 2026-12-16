/* VALTHR SOCIAL STUDIO + manual crop tool.
   Preview draws the 1800 px derivative on a canvas. Export asks the server for
   each slot cropped from the ORIGINAL at exact output size, then composites
   overlays on top. The stored original is never changed. */
(function () {
  'use strict';
  const R = () => window.Reveal;
  const T = (k, ...a) => (window.Reveal && window.Reveal.t ? window.Reveal.t(k, ...a) : k);

  const TEMPLATES = {
    post: { label: 'Post', w: 1080, h: 1350 },
    story: { label: 'Story', w: 1080, h: 1920 },
    wallpaper: { label: 'Wallpaper', w: 1290, h: 2796 },
    matchday: { label: 'Matchday', w: 1080, h: 1350 },
    collage: { label: 'Collage', w: 1080, h: 1350 },
  };

  const fontsReady = () => Promise.all([
    document.fonts.load('100px "Bebas Neue"'),
    document.fonts.load('600 30px "Inter"'),
  ]).catch(() => {});

  const imageCache = new Map();
  function loadImage(src) {
    if (imageCache.has(src)) return imageCache.get(src);
    const p = new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
    imageCache.set(src, p);
    return p;
  }

  // ----------------------------------------------------------- slot maths
  // A slot shows part of a photo. scale is relative to "cover" (1 = just
  // fills the slot). cx/cy is the visible centre in 0..1 image coords.
  function visibleRect(slot, sw, sh) {
    const p = slot.photo;
    const cover = Math.max(sw / p.w, sh / p.h);
    const s = cover * slot.scale;
    const vw = sw / s / p.w, vh = sh / s / p.h; // normalised visible size
    let x = slot.cx - vw / 2, y = slot.cy - vh / 2;
    x = Math.min(1 - vw, Math.max(0, x)); y = Math.min(1 - vh, Math.max(0, y));
    slot.cx = x + vw / 2; slot.cy = y + vh / 2;
    return { x, y, w: vw, h: vh };
  }
  function drawSlot(ctx, image, slot, r, mono) {
    const v = visibleRect(slot, r.w, r.h);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    if (mono) ctx.filter = 'grayscale(1) contrast(1.05)';
    ctx.drawImage(image, v.x * image.naturalWidth, v.y * image.naturalHeight, v.w * image.naturalWidth, v.h * image.naturalHeight, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  // --------------------------------------------------------------- layouts
  function slotsFor(tpl, W, H, n) {
    if (tpl === 'matchday') return [{ x: 0, y: 0, w: W, h: Math.round(H * 0.7) }];
    if (tpl === 'collage') {
      const g = Math.round(W * 0.012), pad = Math.round(W * 0.045), bottom = Math.round(H * 0.16);
      const iw = W - pad * 2, ih = H - pad - bottom;
      if (n >= 3) {
        const topH = Math.round((ih - g) * 0.58);
        const half = Math.round((iw - g) / 2);
        return [{ x: pad, y: pad, w: iw, h: topH }, { x: pad, y: pad + topH + g, w: half, h: ih - topH - g }, { x: pad + half + g, y: pad + topH + g, w: iw - half - g, h: ih - topH - g }];
      }
      const half = Math.round((ih - g) / 2);
      return [{ x: pad, y: pad, w: iw, h: half }, { x: pad, y: pad + half + g, w: iw, h: ih - half - g }];
    }
    return [{ x: 0, y: 0, w: W, h: H }];
  }

  // -------------------------------------------------------------- overlays
  function fitText(ctx, text, maxW, size, font) {
    let s = size;
    ctx.font = font(s);
    while (ctx.measureText(text).width > maxW && s > 12) { s -= 2; ctx.font = font(s); }
    return s;
  }
  const bebas = (s) => `${s}px "Bebas Neue", "Arial Narrow", sans-serif`;
  const inter = (s, w = 600) => `${w} ${s}px Inter, Arial, sans-serif`;
  function spaced(ctx, text, x, y, spacing, align = 'left') {
    if ('letterSpacing' in ctx) {
      ctx.letterSpacing = `${spacing}px`;
      ctx.textAlign = align; ctx.fillText(text, x, y); ctx.letterSpacing = '0px';
      return;
    }
    ctx.textAlign = align; ctx.fillText(text.split('').join(' '), x, y);
  }

  async function drawOverlays(ctx, st, W, H, assets) {
    const B = st.boot, o = st.opts, gd = B.gameday || {};
    const pad = Math.round(W * 0.07);
    const meta = [B.location, B.date && new Date(B.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join('  ·  ').toUpperCase();
    const hasTeams = !!(gd.home && gd.away);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f5f5f5';

    if (st.tpl === 'matchday') {
      const top = Math.round(H * 0.7);
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, top, W, H - top);
      if (o.colors && hasTeams) {
        ctx.fillStyle = gd.homeColor || '#f5f5f5'; ctx.fillRect(0, top, W / 2, Math.round(H * 0.008));
        ctx.fillStyle = gd.awayColor || '#8a8a8a'; ctx.fillRect(W / 2, top, W / 2, Math.round(H * 0.008));
      }
      ctx.fillStyle = '#8a8a8a';
      ctx.font = inter(Math.round(W * 0.018));
      spaced(ctx, (o.text && st.text ? st.text : (gd.competition || 'FULL TIME')).toUpperCase(), W / 2, top + H * 0.06, W * 0.006, 'center');
      ctx.fillStyle = '#f5f5f5';
      if (hasTeams) {
        const scoreText = o.score && gd.homeScore !== '' && gd.homeScore != null ? `${gd.homeScore} — ${gd.awayScore}` : 'VS';
        ctx.font = bebas(Math.round(W * 0.16));
        ctx.textAlign = 'center';
        ctx.fillText(scoreText, W / 2, top + H * 0.2);
        const scoreW = ctx.measureText(scoreText).width;
        const side = (W - scoreW) / 2 - pad * 1.2;
        const nameSize = Math.round(W * 0.06);
        let s = fitText(ctx, gd.home.toUpperCase(), side, nameSize, bebas);
        ctx.font = bebas(s); ctx.textAlign = 'left'; ctx.fillText(gd.home.toUpperCase(), pad, top + H * 0.19);
        s = fitText(ctx, gd.away.toUpperCase(), side, nameSize, bebas);
        ctx.font = bebas(s); ctx.textAlign = 'right'; ctx.fillText(gd.away.toUpperCase(), W - pad, top + H * 0.19);
        if (o.logos) {
          const ls = Math.round(W * 0.075);
          if (assets.homeLogo) drawContain(ctx, assets.homeLogo, pad, top + H * 0.08, ls, ls);
          if (assets.awayLogo) drawContain(ctx, assets.awayLogo, W - pad - ls, top + H * 0.08, ls, ls);
        }
      } else if (o.title) {
        const s = fitText(ctx, B.title.toUpperCase(), W - pad * 2, Math.round(W * 0.1), bebas);
        ctx.font = bebas(s); ctx.textAlign = 'center'; ctx.fillText(B.title.toUpperCase(), W / 2, top + H * 0.19);
      }
      ctx.fillStyle = '#6b6b6b';
      ctx.font = inter(Math.round(W * 0.016));
      spaced(ctx, meta, W / 2, H - H * 0.035, W * 0.004, 'center');
      if (o.valthr && assets.logo) drawBrand(ctx, assets.logo, pad, Math.round(H * 0.035), W * 0.13);
      return;
    }

    if (st.tpl === 'collage') {
      const base = H - Math.round(H * 0.16) + Math.round(H * 0.075);
      if (o.title) {
        const t = (hasTeams ? `${gd.home} — ${gd.away}` : B.title).toUpperCase();
        const s = fitText(ctx, t, W * 0.62, Math.round(W * 0.075), bebas);
        ctx.font = bebas(s); ctx.textAlign = 'left'; ctx.fillStyle = '#f5f5f5';
        ctx.fillText(t, Math.round(W * 0.045), base);
      }
      ctx.fillStyle = '#8a8a8a'; ctx.font = inter(Math.round(W * 0.017));
      spaced(ctx, (o.text && st.text ? st.text : meta).toUpperCase(), Math.round(W * 0.045), base + H * 0.04, W * 0.004);
      if (o.valthr && assets.logo) drawBrand(ctx, assets.logo, W - Math.round(W * 0.045) - W * 0.15, base - W * 0.05, W * 0.15);
      return;
    }

    // post / story / wallpaper
    const lines = [];
    if (o.text && st.text) lines.push('text');
    if (o.title) lines.push('title');
    if (lines.length || (o.score && hasTeams)) {
      // A short, functional scrim so text stays legible on bright photographs.
      const g = ctx.createLinearGradient(0, H * 0.55, 0, H);
      g.addColorStop(0, 'rgba(10,10,10,0)'); g.addColorStop(1, 'rgba(10,10,10,.72)');
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.55, W, H * 0.45);
    }
    const bottomPad = st.tpl === 'wallpaper' ? H * 0.12 : st.tpl === 'story' ? H * 0.11 : pad;
    let y = H - bottomPad;
    ctx.fillStyle = '#f5f5f5';
    if (o.colors && hasTeams) {
      const bh = Math.round(W * 0.012);
      ctx.fillStyle = gd.homeColor; ctx.fillRect(pad, y + bh * 1.5, W * 0.12, bh);
      ctx.fillStyle = gd.awayColor; ctx.fillRect(pad + W * 0.13, y + bh * 1.5, W * 0.12, bh);
      ctx.fillStyle = '#f5f5f5';
    }
    if (meta) {
      ctx.font = inter(Math.round(W * 0.019)); ctx.fillStyle = 'rgba(245,245,245,.75)';
      spaced(ctx, meta, pad, y, W * 0.005);
      y -= W * 0.05;
    }
    ctx.fillStyle = '#f5f5f5';
    if (o.title) {
      const t = (hasTeams ? `${gd.home} — ${gd.away}` : B.title).toUpperCase();
      const s = fitText(ctx, t, W - pad * 2, Math.round(W * (st.tpl === 'post' ? 0.12 : 0.13)), bebas);
      ctx.font = bebas(s); ctx.textAlign = 'left'; ctx.fillText(t, pad, y);
      y -= s * 0.95;
    }
    if (o.score && hasTeams && gd.homeScore !== '' && gd.homeScore != null) {
      const s = Math.round(W * 0.2);
      ctx.font = bebas(s); ctx.textAlign = 'left';
      ctx.fillText(`${gd.homeScore}–${gd.awayScore}`, pad, y);
      y -= s * 0.9;
    }
    if (o.text && st.text) {
      ctx.font = inter(Math.round(W * 0.02)); ctx.fillStyle = 'rgba(245,245,245,.85)';
      spaced(ctx, st.text.toUpperCase(), pad, y, W * 0.006);
    }
    const topY = st.tpl === 'wallpaper' ? H * 0.06 : st.tpl === 'story' ? H * 0.06 : pad;
    if (o.valthr && assets.logo) drawBrand(ctx, assets.logo, pad, topY, W * 0.14);
    if (o.logos && hasTeams) {
      const ls = Math.round(W * 0.075);
      let x = W - pad - ls;
      if (assets.awayLogo) { drawContain(ctx, assets.awayLogo, x, topY, ls, ls); x -= ls + W * 0.02; }
      if (assets.homeLogo) drawContain(ctx, assets.homeLogo, x, topY, ls, ls);
    }
  }
  function drawContain(ctx, im, x, y, w, h) {
    const s = Math.min(w / im.naturalWidth, h / im.naturalHeight);
    const dw = im.naturalWidth * s, dh = im.naturalHeight * s;
    ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  // The VALTHR logo is white on black; 'screen' drops the black.
  function drawBrand(ctx, im, x, y, w) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(im, x, y, w, w * im.naturalHeight / im.naturalWidth);
    ctx.restore();
  }

  // ------------------------------------------------------------ the editor
  function editor({ title, tpl, W, H, slots, onExport, panel, boot, mono }) {
    const { h, icon } = R();
    const canvas = h('canvas', { 'aria-label': T('studio.hint') });
    const wrap = h('div', { class: 'rv-studio__canvaswrap' }, canvas, h('div', { class: 'rv-studio__hint' }, T('studio.hint')));
    const panelEl = h('div', { class: 'rv-studio__panel' });
    const exportBtn = h('button', { class: 'rv-btn rv-btn--solid', type: 'button' }, T('studio.download'));
    const shareBtn = navigator.canShare ? h('button', { class: 'rv-btn', type: 'button' }, T('studio.saveShare')) : null;
    const root = h('div', { class: 'rv-studio', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'rv-studio__top' }, h('h2', null, title), icon('close', T('close'), { onclick: () => close() })),
      h('div', { class: 'rv-studio__body' }, wrap, panelEl),
      h('div', { class: 'rv-studio__foot' }, shareBtn, exportBtn));
    document.body.append(root);
    const ctx = canvas.getContext('2d');
    const st = { W, H, slots, active: 0, tpl, mono };
    let previewScale = 1;
    let assets = {};

    function size() {
      const r = wrap.getBoundingClientRect();
      const maxW = r.width - 24, maxH = r.height - 40;
      previewScale = Math.min(maxW / st.W, maxH / st.H, 1);
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(st.W * previewScale * dpr);
      canvas.height = Math.round(st.H * previewScale * dpr);
      canvas.style.width = `${Math.round(st.W * previewScale)}px`;
      canvas.style.height = `${Math.round(st.H * previewScale)}px`;
      ctx.setTransform(canvas.width / st.W, 0, 0, canvas.height / st.H, 0, 0);
      draw();
    }
    let drawing = false;
    async function draw() {
      if (drawing) { draw.again = true; return; }
      drawing = true;
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, 0, st.W, st.H);
      const rects = st.rects();
      for (let i = 0; i < rects.length; i++) {
        const slot = st.slots[i];
        if (!slot || !slot.photo) continue;
        try {
          const im = await loadImage(R().img(slot.photo.id, 'lg'));
          drawSlot(ctx, im, slot, rects[i], st.mono);
        } catch { /* ignore */ }
      }
      if (st.overlays) await st.overlays(ctx, st.W, st.H, assets);
      if (rects.length > 1) {
        const r = rects[st.active];
        ctx.strokeStyle = 'rgba(245,245,245,.9)'; ctx.lineWidth = 3 / previewScale;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      }
      drawing = false;
      if (draw.again) { draw.again = false; draw(); }
    }

    // interaction
    const pts = new Map();
    let drag = null, pinch = null;
    const toCanvas = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / previewScale, y: (e.clientY - r.top) / previewScale }; };
    function slotAt(pt) { return st.rects().findIndex((r) => pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h); }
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
      const pt = toCanvas(e);
      const idx = slotAt(pt);
      if (idx >= 0 && idx !== st.active) { st.active = idx; syncZoom(); renderPanel(); draw(); }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: st.slots[st.active].scale }; drag = null; }
      else { const s = st.slots[st.active]; drag = { x: e.clientX, y: e.clientY, cx: s.cx, cy: s.cy }; }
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
      if (!drag) return;
      const r = st.rects()[st.active];
      const v = visibleRect(s, r.w, r.h);
      s.cx = drag.cx - (e.clientX - drag.x) / previewScale / r.w * v.w;
      s.cy = drag.cy - (e.clientY - drag.y) / previewScale / r.h * v.h;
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

    function renderPanel() {
      panelEl.innerHTML = '';
      panelEl.append(h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, T('studio.zoom')), zoomInput));
      if (panel) panel(panelEl, st, { draw, size, renderPanel });
    }

    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    addEventListener('keydown', onKey, true);
    const onResize = () => size();
    addEventListener('resize', onResize);
    function close() { removeEventListener('keydown', onKey, true); removeEventListener('resize', onResize); root.remove(); }

    async function run(kind) {
      exportBtn.disabled = true; if (shareBtn) shareBtn.disabled = true;
      const old = exportBtn.textContent; exportBtn.textContent = T('studio.rendering');
      try { await onExport(st, kind, assets); } catch (e) { console.error(e); R().toast(T('studio.failed')); }
      exportBtn.disabled = false; if (shareBtn) shareBtn.disabled = false; exportBtn.textContent = old;
    }
    exportBtn.addEventListener('click', () => run('download'));
    if (shareBtn) shareBtn.addEventListener('click', () => run('share'));

    st.setAssets = (a) => { assets = a; draw(); };
    st.redraw = draw;
    st.resize = size;
    st.close = close;
    requestAnimationFrame(() => { renderPanel(); size(); });
    canvas.focus({ preventScroll: true });
    return st;
  }

  async function exportCanvas(st, boot, api, assets) {
    const out = document.createElement('canvas');
    out.width = st.W; out.height = st.H;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, st.W, st.H);
    const rects = st.rects();
    await Promise.all(rects.map(async (r, i) => {
      const s = st.slots[i]; if (!s || !s.photo) return;
      const v = visibleRect(s, r.w, r.h);
      const q = new URLSearchParams({ x: v.x.toFixed(5), y: v.y.toFixed(5), w: v.w.toFixed(5), h: v.h.toFixed(5), W: Math.round(r.w), H: Math.round(r.h), mono: st.mono ? '1' : '0' });
      const res = await fetch(`${api}/render/${s.photo.id}?${q}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('render failed');
      const bmp = await createImageBitmap(await res.blob());
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h);
    }));
    if (st.overlays) await st.overlays(ctx, st.W, st.H, assets);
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

  // ======================================================== public API
  window.RevealStudio = {
    // Manual crop for a fixed social/download format.
    crop({ boot, api, photo, format }) {
      const slot = { photo, scale: 1, cx: 0.5, cy: 0.5 };
      const st = editor({
        title: `${format.label} · ${format.w} × ${format.h}`, tpl: 'crop', W: format.w, H: format.h, slots: [slot], boot, mono: R().state.mono,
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
      st.rects = () => [{ x: 0, y: 0, w: st.W, h: st.H }];
    },

    // Full Social Studio.
    async open({ boot, api, photoId, favs = [], selected = [] }) {
      const B = boot;
      const allowed = (B.permissions.socialTemplates || []).filter((t) => TEMPLATES[t] && (t !== 'matchday' || B.gameday));
      if (!allowed.length) return R().toast(T('studio.notEnabled'));
      const br = B.permissions.branding || {};
      const startPhoto = R().byId.get(photoId) || B.photos[0];
      const pool = [...new Set([photoId, ...selected, ...favs, ...B.photos.slice(0, 60).map((p) => p.id)])].map((id) => R().byId.get(id)).filter(Boolean);
      const extra = pool.filter((p) => p.id !== startPhoto.id);
      let tpl = allowed[0];
      const mk = (p) => ({ photo: p, scale: 1, cx: 0.5, cy: 0.42 });
      const allSlots = [mk(startPhoto), mk(extra[0] || startPhoto), mk(extra[1] || startPhoto)];
      const opts = {
        valthr: br.valthr !== false, logos: br.logos !== false && !!B.gameday, colors: br.colors !== false && !!B.gameday,
        title: br.title !== false, score: br.score !== false && !!B.gameday, text: false,
      };
      const state = { text: '', collageN: 3 };
      await fontsReady();

      const st = editor({
        title: T('studio.title'), tpl, W: TEMPLATES[tpl].w, H: TEMPLATES[tpl].h, slots: allSlots, boot, mono: R().state.mono,
        onExport: async (s, kind, assets) => {
          const blob = await exportCanvas(s, B, api, assets);
          await deliver(blob, `VALTHR_${B.slug}_${s.tpl}.jpg`, kind);
          R().post('/event', { type: 'social', photoId: s.slots[0].photo.id }).catch(() => {});
        },
        panel: (el, s, ctl) => {
          const { h } = R();
          const chip = (label, on, fn) => h('button', { class: 'rv-chip', type: 'button', 'aria-pressed': String(on), onclick: fn }, label);
          el.append(h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, T('studio.format')),
            h('div', { class: 'rv-studio__opts' }, allowed.map((t) => chip(T(`studio.${t}`), s.tpl === t, () => {
              s.tpl = t; s.W = TEMPLATES[t].w; s.H = TEMPLATES[t].h; s.active = 0; ctl.renderPanel(); ctl.size();
            })))));
          if (s.tpl === 'collage') {
            el.append(h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, T('studio.layout')),
              h('div', { class: 'rv-studio__opts' }, chip(T('studio.photos2'), state.collageN === 2, () => { state.collageN = 2; s.active = 0; ctl.renderPanel(); ctl.draw(); }),
                chip(T('studio.photos3'), state.collageN === 3, () => { state.collageN = 3; ctl.renderPanel(); ctl.draw(); }))));
          }
          const thumbs = h('div', { class: 'rv-studio__thumbs' }, pool.slice(0, 60).map((p) => {
            const b = h('button', { type: 'button', 'aria-pressed': String(s.slots[s.active].photo.id === p.id), 'aria-label': T('studio.usePhoto', p.i + 1) },
              h('img', { src: R().img(p.id, 'thumb'), alt: '', loading: 'lazy' }));
            b.addEventListener('click', () => { s.slots[s.active] = mk(p); ctl.renderPanel(); ctl.draw(); });
            return b;
          }));
          el.append(h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, s.rects().length > 1 ? T('studio.frameHint', s.active + 1) : T('studio.photograph')), thumbs));
          const toggle = (key, label) => {
            const input = h('input', { type: 'checkbox' }); input.checked = !!opts[key];
            input.addEventListener('change', () => { opts[key] = input.checked; ctl.renderPanel(); ctl.draw(); });
            return h('label', { class: 'rv-studio__toggle' }, h('span', null, label), input);
          };
          const tg = h('div', { class: 'rv-studio__group' }, h('span', { class: 'rv-label' }, T('studio.elements')));
          if (br.title !== false) tg.append(toggle('title', B.gameday && B.gameday.home ? T('studio.teams') : T('studio.titleEl')));
          if (B.gameday && br.score !== false && B.gameday.homeScore !== '') tg.append(toggle('score', T('studio.score')));
          if (B.gameday && br.logos !== false && (B.gameday.homeLogo || B.gameday.awayLogo)) tg.append(toggle('logos', T('studio.logos')));
          if (B.gameday && br.colors !== false) tg.append(toggle('colors', T('studio.colours')));
          if (br.text !== false) tg.append(toggle('text', T('studio.customText')));
          if (br.valthr !== false) tg.append(toggle('valthr', T('studio.mark')));
          el.append(tg);
          if (opts.text) {
            const t = h('input', { class: 'rv-studio__text', maxlength: '48', placeholder: B.template === 'gameday' ? 'MATCHDAY 12' : T('studio.placeholder'), value: state.text, 'aria-label': T('studio.customText') });
            t.addEventListener('input', () => { state.text = t.value; s.text = t.value; ctl.draw(); });
            el.append(t);
          }
        },
      });
      st.opts = opts;
      st.boot = B;
      st.rects = () => slotsFor(st.tpl, st.W, st.H, state.collageN).slice(0, st.tpl === 'collage' ? state.collageN : 1);
      st.overlays = (ctx, W, H, assets) => drawOverlays(ctx, Object.assign(st, { text: state.text }), W, H, assets);
      const a = {};
      await Promise.all([
        loadImage('/assets/logo.jpg').then((i) => { a.logo = i; }).catch(() => {}),
        B.gameday && B.gameday.homeLogo ? loadImage(B.gameday.homeLogo).then((i) => { a.homeLogo = i; }).catch(() => {}) : null,
        B.gameday && B.gameday.awayLogo ? loadImage(B.gameday.awayLogo).then((i) => { a.awayLogo = i; }).catch(() => {}) : null,
      ]);
      st.setAssets(a);
    },
  };
})();
