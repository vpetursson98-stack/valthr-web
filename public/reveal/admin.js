/* VALTHR REVEAL — admin single-page app. Vanilla JS, no build step. */
(function () {
  'use strict';
  const app = document.getElementById('rva-app');
  const BASE = '/admin/reveal';
  let META = null;

  // ------------------------------------------------------------ helpers
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };
  async function api(path, opts = {}) {
    const init = { method: opts.method || 'GET', headers: { 'x-reveal': '1' }, credentials: 'same-origin' };
    if (opts.body !== undefined) {
      if (opts.body instanceof FormData) init.body = opts.body;
      else { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    }
    const r = await fetch(`${BASE}/api${path}`, init);
    if (r.status === 401) { location.href = `${BASE}/login`; throw new Error('signed out'); }
    const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
    if (!r.ok) throw new Error((data && data.error) || `Request failed (${r.status})`);
    return data;
  }
  function toast(msg, err) {
    document.querySelectorAll('.rva-toast').forEach((t) => t.remove());
    const t = h('div', { class: `rva-toast${err ? ' is-err' : ''}`, role: 'status' }, msg);
    document.body.append(t);
    setTimeout(() => t.remove(), err ? 5000 : 2400);
  }
  const fmtBytes = (b) => !b ? '—' : b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`;
  const fmtDate = (t) => t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const nav = (path) => { history.pushState(null, '', BASE + path); route(); };
  const link = (path, attrs, ...kids) => h('a', Object.assign({ href: BASE + path, onclick: (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); nav(path); } }, attrs), ...kids);
  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('Copied'));
  const field = (label, input, { cls = '', hint } = {}) => h('div', { class: `rva-field ${cls}` }, h('label', null, label), input, hint ? h('small', null, hint) : null);
  const check = (label, checked, onchange) => h('label', { class: 'rva-check' }, h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), label);

  function topbar() {
    return h('header', { class: 'rva-top' },
      link('/', null, h('img', { src: `${document.documentElement.dataset.base || '/myndir'}/static/logo-grunge-white.png`, alt: 'VALTHR' })),
      h('span', { class: 'rva-eyebrow' }, 'REVEAL'),
      h('span', { class: 'sp' }),
      h('a', { class: 'rva-btn rva-btn--sm', href: '/', target: '_blank' }, 'valthr.com'),
      h('form', { method: 'post', action: `${BASE}/logout` }, h('button', { class: 'rva-btn rva-btn--sm' }, 'Sign out')));
  }

  // ------------------------------------------------------------- router
  window.addEventListener('popstate', route);
  async function route() {
    if (!META) META = await api('/meta');
    const path = location.pathname.replace(BASE, '') || '/';
    const m = path.match(/^\/c\/([^/]+)(?:\/([a-z]+))?/);
    stopPolling();
    if (m) return collectionView(m[1], m[2] || 'photos');
    return listView();
  }

  // ======================================================== LIST
  async function listView() {
    const showArchived = new URLSearchParams(location.search).has('archived');
    const list = await api(`/collections${showArchived ? '?archived=1' : ''}`);
    app.innerHTML = '';
    app.append(topbar());
    const wrap = h('main', { class: 'rva-wrap' });
    app.append(wrap);

    let tpl = 'event';
    const title = h('input', { class: 'rva-input', placeholder: 'e.g. Jónsson family, Our wedding, Keflavík — Tindastóll', 'aria-label': 'Title', required: true });
    const tpls = h('div', { class: 'rva-new' }, META.templates.map((t) => h('button', {
      type: 'button', class: 'rva-tpl', 'aria-pressed': String(t.id === tpl),
      onclick: (e) => { tpl = t.id; tpls.querySelectorAll('.rva-tpl').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); },
    }, typeSwatch(t), h('b', null, t.name), h('span', null, t.tagline))));
    const form = h('form', { class: 'rva-newform', onsubmit: async (e) => {
      e.preventDefault();
      if (!title.value.trim()) return title.focus();
      const c = await api('/collections', { method: 'POST', body: { title: title.value.trim(), template: tpl } });
      nav(`/c/${c.id}/photos`);
    } },
    h('div', { class: 'rva-head' }, h('div', null, h('p', { class: 'rva-eyebrow' }, 'Step 1'), h('h1', { class: 'rva-h1' }, 'New collection'))),
    h('div', { style: { display: 'flex', gap: '8px', maxWidth: '720px' } }, title, h('button', { class: 'rva-btn rva-btn--solid' }, 'Create and upload')),
    tpls);
    wrap.append(form);

    wrap.append(h('div', { class: 'rva-head', style: { marginTop: '40px' } },
      h('h2', { class: 'rva-h1' }, showArchived ? 'All collections' : 'Collections'),
      h('a', { class: 'rva-btn rva-btn--sm', href: showArchived ? BASE : `${BASE}?archived=1` }, showArchived ? 'Hide archived' : 'Show archived')));
    if (!list.length) wrap.append(h('p', { class: 'rva-muted' }, 'No collections yet.'));
    const l = h('div', { class: 'rva-list' });
    for (const c of list) {
      const tName = (META.templates.find((t) => t.id === c.template) || {}).name;
      l.append(link(`/c/${c.id}/photos`, { class: 'rva-item' },
        c.cover ? h('img', { src: c.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'ph' }),
        h('div', null, h('div', { class: 'rva-item__t' }, c.title), h('small', null, [tName, c.client_name, c.event_date].filter(Boolean).join(' · '))),
        h('span', { class: `rva-status rva-status--${c.status}` }, c.status),
        h('span', null, `${c.photo_count} photos`),
        h('span', { class: 'rva-muted' }, `${c.visits} visits`),
        h('span', { class: 'rva-muted' }, fmtBytes(c.bytes))));
    }
    wrap.append(l);
    wrap.append(backupLine());
    title.focus();
  }

  // Database backup status, with a button to take one now.
  function backupLine() {
    const b = META.backup || {};
    const ago = (t) => { const hrs = Math.floor((Date.now() - t) / 3600000); return hrs < 1 ? 'less than an hour ago' : hrs < 48 ? `${hrs} h ago` : `${Math.floor(hrs / 24)} days ago`; };
    const stale = !b.last || Date.now() - b.last.at > 2 * 86400000;
    const text = !b.enabled ? 'Database backups are off (REVEAL_BACKUP=off).'
      : b.last ? `Last database backup ${ago(b.last.at)} · ${b.last.collections} collections · ${fmtBytes(b.last.bytes)}`
      : 'No database backup yet.';
    const msg = h('span', { class: stale && b.enabled ? 'rva-warn' : 'rva-muted' }, text + (b.storage === 'local' ? ' (stored on the same disk — use R2 in production)' : ''));
    const btn = h('button', { class: 'rva-btn rva-btn--sm', onclick: async () => {
      btn.disabled = true; btn.textContent = 'Backing up…';
      try {
        const r = await api('/backup', { method: 'POST', body: {} });
        META.backup.last = { at: Date.now(), key: r.key, bytes: r.bytes, collections: r.collections };
        toast('Backup saved'); btn.closest('.rva-backup').replaceWith(backupLine());
      } catch (e) { toast(e.message || 'Backup failed'); btn.disabled = false; btn.textContent = 'Back up now'; }
    } }, 'Back up now');
    return h('div', { class: 'rva-backup' }, msg, b.enabled ? btn : null);
  }

  // ==================================================== COLLECTION
  const STEPS = [
    ['details', 'Details'], ['photos', 'Photos'], ['design', 'Design'], ['highlights', 'Highlights'],
    ['permissions', 'Permissions'], ['preview', 'Preview'], ['publish', 'Publish'], ['deliver', 'Deliver'],
  ];
  let C = null, PHOTOS = [], pollTimer = null;
  function stopPolling() { clearTimeout(pollTimer); pollTimer = null; }

  async function collectionView(id, step) {
    const data = await api(`/collections/${id}`);
    C = data.collection; PHOTOS = data.photos;
    app.innerHTML = '';
    app.append(topbar());
    const wrap = h('main', { class: 'rva-wrap' });
    app.append(wrap);
    const tName = (META.templates.find((t) => t.id === C.template) || {}).name;
    wrap.append(h('div', { class: 'rva-head' },
      h('div', null, h('p', { class: 'rva-eyebrow' }, [tName, C.status].join(' · ')), h('h1', { class: 'rva-h1' }, C.title)),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('a', { class: 'rva-btn', href: `${C.previewUrl}?replay=1`, target: '_blank' }, 'Open as client ↗'),
        C.settings.proofing.enabled ? link(`/c/${id}/selections`, { class: 'rva-btn' }, 'Selections') : null,
        C.settings.sale.enabled || (C.orders && (C.orders.requested || C.orders.paid))
          ? link(`/c/${id}/orders`, { class: `rva-btn${C.orders && C.orders.requested ? ' rva-btn--solid' : ''}` }, `Orders${C.orders && C.orders.requested ? ` · ${C.orders.requested} new` : ''}`) : null,
        link(`/c/${id}/analytics`, { class: 'rva-btn' }, 'Analytics'))));
    const done = {
      details: !!(C.client_name || C.event_date), photos: PHOTOS.length > 0, design: true,
      highlights: !!C.design.cover, permissions: true, publish: C.status === 'published', deliver: !!C.settings.deliveredAt,
    };
    wrap.append(h('nav', { class: 'rva-steps', 'aria-label': 'Workflow' }, STEPS.map(([k, label], i) =>
      link(`/c/${id}/${k}`, { 'aria-current': step === k ? 'page' : null, class: done[k] ? 'is-done' : '' }, h('b', null, String(i + 1)), label))));
    const body = h('section');
    wrap.append(body);
    const views = { details, photos, design, highlights, permissions, preview, publish, deliver, analytics, selections, orders };
    await (views[step] || photos)(body);
  }

  async function save(patch, msg = 'Saved') {
    try {
      C = await api(`/collections/${C.id}`, { method: 'PATCH', body: patch });
      toast(msg);
      return C;
    } catch (e) { toast(e.message, true); throw e; }
  }

  function saveBar(getPatch, label = 'Save') {
    return h('div', { class: 'rva-savebar' }, h('span', null, 'Changes are saved when you press save.'),
      h('button', { class: 'rva-btn rva-btn--solid', type: 'submit' }, label));
  }

  // Every collection is deleted automatically: retention.js on the server.
  function expiryHint() {
    const r = C.retention || {};
    const base = `After this date the link shows a closed page. Leave empty for ${r.retentionDays || 365} days after publishing.`;
    if (!C.delete_at) return `${base} Automatic deletion is off on this server.`;
    return `${base} Photos and all collection data are deleted automatically on ${fmtDate(C.delete_at)}${C.status === 'draft' ? ' if this draft is not touched again' : ` (${r.graceDays || 30} days after expiry)`}.`;
  }

  // ------------------------------------------------------- 1 details
  function details(body) {
    const v = (k) => C[k] || '';
    const inp = (k, attrs = {}) => h('input', Object.assign({ name: k, value: v(k) }, attrs));
    const expires = C.expires_at ? new Date(C.expires_at).toISOString().slice(0, 10) : '';
    const form = h('form', { class: 'rva-form', onsubmit: async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const patch = Object.fromEntries(fd.entries());
      patch.expires_at = patch.expires_at || null;
      patch.settings = { lang: patch.lang };
      delete patch.lang;
      await save(patch);
    } },
    field('Collection title', inp('title', { required: true }), { cls: 'rva-field--full', hint: 'Shown large in the reveal. For Game Day the team names come from Design.' }),
    field('Collection label', inp('subtitle', { placeholder: 'THE GAME DAY COLLECTION' }), { hint: 'Leave empty to use the template default.' }),
    field('Client language', h('select', { name: 'lang' }, h('option', { value: 'is' }, 'Íslenska'), h('option', { value: 'en' }, 'English')), { hint: 'Collection, gate page, email and card. Visitors can switch with the IS/EN button.' }),
    field('Link name', inp('slug'), { hint: `valthr.com/myndir/${C.slug}/… — the secret part after it is added automatically.` }),
    h('div', { class: 'rva-section rva-label' }, 'Client'),
    field('Client name', inp('client_name'), { cls: 'rva-field--4' }),
    field('Client email', inp('client_email', { type: 'email' }), { cls: 'rva-field--4' }),
    field('Phone', inp('client_phone', { type: 'tel' }), { cls: 'rva-field--4' }),
    h('div', { class: 'rva-section rva-label' }, 'Event'),
    field('Event name', inp('event_name'), { cls: 'rva-field--4' }),
    field('Location', inp('location'), { cls: 'rva-field--4' }),
    field('Date', inp('event_date', { type: 'date' }), { cls: 'rva-field--4' }),
    field('Personal message', h('textarea', { name: 'message', value: v('message') }), { cls: 'rva-field--full', hint: 'Appears in the collection (Signature and Event show it as a full page) and in the delivery email.' }),
    field('Expires', h('input', { type: 'date', name: 'expires_at', value: expires }), { hint: expiryHint() }),
    saveBar());
    form.querySelector('[name=lang]').value = C.settings.lang || 'is';
    body.append(form);
  }

  // ------------------------------------------------------- 2 photos
  const uploader = { queue: [], active: 0, paused: false, done: 0, failed: [], bytesTotal: 0, bytesDone: 0, collectionId: null };
  const CONCURRENCY = 4;

  function photos(body) {
    const drop = h('div', { class: 'rva-drop' },
      h('p', { class: 'rva-h2' }, 'Drop photographs or a Lightroom export folder'),
      h('p', { class: 'rva-muted' }, 'JPEG, PNG, TIFF or WebP. Files go straight to storage; originals are never altered.'),
      h('div', { style: { display: 'flex', gap: '8px' } },
        h('label', { class: 'rva-btn rva-btn--solid' }, 'Choose files', h('input', { type: 'file', multiple: true, accept: 'image/*', hidden: true, onchange: (e) => { enqueue([...e.target.files]); e.target.value = ''; } })),
        h('label', { class: 'rva-btn' }, 'Choose folder', h('input', { type: 'file', multiple: true, webkitdirectory: true, hidden: true, onchange: (e) => { enqueue([...e.target.files]); e.target.value = ''; } }))));
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('is-over')));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault();
      const files = await filesFromDrop(e.dataTransfer);
      enqueue(files);
    });
    const queueEl = h('div', { class: 'rva-queue', hidden: true });
    body.append(drop, queueEl);
    uploader.render = () => renderQueue(queueEl);
    uploader.render();

    // grid + tools
    const sel = new Set();
    let lastClicked = null;
    const tools = h('div', { class: 'rva-tools' });
    const grid = h('div', { class: 'rva-grid', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Photographs' });
    body.append(tools, grid);

    function renderTools() {
      tools.innerHTML = '';
      const ready = PHOTOS.filter((p) => p.status === 'ready').length;
      const processing = PHOTOS.filter((p) => p.status === 'queued' || p.status === 'processing' || p.status === 'uploading').length;
      const failed = PHOTOS.filter((p) => p.status === 'failed').length;
      const hiddenN = PHOTOS.filter((p) => p.hidden).length;
      tools.append(h('span', null, `${PHOTOS.length} photos`), h('span', { class: 'rva-muted' }, `${ready} ready${processing ? ` · ${processing} processing` : ''}${hiddenN ? ` · ${hiddenN} hidden from guests` : ''}`));
      if (failed) tools.append(h('button', { class: 'rva-btn rva-btn--sm rva-btn--danger', onclick: async () => { await api(`/collections/${C.id}/photos/retry`, { method: 'POST', body: {} }); refresh(); } }, `Retry ${failed} failed`));
      tools.append(h('span', { class: 'sp' }));
      if (sel.size) {
        const cats = C.settings.categories || [];
        const catSel = h('select', { class: 'rva-input', style: { width: 'auto', minHeight: '30px', padding: '0 8px' }, 'aria-label': 'Category' },
          h('option', { value: '' }, 'Set category…'), cats.map((c) => h('option', { value: c }, c)), h('option', { value: '__none' }, 'No category'));
        catSel.addEventListener('change', async () => {
          if (!catSel.value) return;
          const category = catSel.value === '__none' ? null : catSel.value;
          await api(`/collections/${C.id}/photos/update`, { method: 'POST', body: { ids: [...sel], category } });
          PHOTOS.forEach((p) => { if (sel.has(p.id)) p.category = category; });
          toast(`${sel.size} updated`); renderGrid(); renderTools();
        });
        const setHidden = async (hidden) => {
          await api(`/collections/${C.id}/photos/update`, { method: 'POST', body: { ids: [...sel], hidden } });
          PHOTOS.forEach((p) => { if (sel.has(p.id)) p.hidden = hidden; });
          toast(hidden ? `${sel.size} hidden from guests` : `${sel.size} visible to guests`); renderGrid(); renderTools();
        };
        const anyShown = PHOTOS.some((p) => sel.has(p.id) && !p.hidden);
        tools.append(h('span', null, `${sel.size} selected`), catSel,
          h('button', { class: 'rva-btn rva-btn--sm', title: 'Guests on the guest link do not see hidden photographs. The client still does.', onclick: () => setHidden(anyShown) }, anyShown ? 'Hide from guests' : 'Show to guests'),
          h('button', { class: 'rva-btn rva-btn--sm', onclick: () => { sel.clear(); renderGrid(); renderTools(); } }, 'Clear'),
          h('button', { class: 'rva-btn rva-btn--sm rva-btn--danger', onclick: async () => {
            if (!confirm(`Delete ${sel.size} photographs? This removes the originals from storage.`)) return;
            await api(`/collections/${C.id}/photos/delete`, { method: 'POST', body: { ids: [...sel] } });
            sel.clear(); refresh();
          } }, 'Delete'));
      } else {
        tools.append(
          h('button', { class: 'rva-btn rva-btn--sm', onclick: () => sortBy('time') }, 'Sort by time taken'),
          h('button', { class: 'rva-btn rva-btn--sm', onclick: () => sortBy('name') }, 'Sort by filename'),
          h('button', { class: 'rva-btn rva-btn--sm', onclick: () => { PHOTOS.forEach((p) => sel.add(p.id)); renderGrid(); renderTools(); } }, 'Select all'));
        const aiOk = META.ai && META.ai.enabled && META.ai.templates.includes(C.template) && (C.settings.categories || []).length >= 2;
        const uncategorized = PHOTOS.filter((p) => p.status === 'ready' && !p.category).length;
        if (aiOk && uncategorized) {
          tools.append(h('button', { class: 'rva-btn rva-btn--sm', title: `Sends a small preview of each photo without a category to ${META.ai.model} and sets the suggested category. Categories you set yourself are never changed.`, onclick: async () => {
            const r = await api(`/collections/${C.id}/ai-categories`, { method: 'POST', body: {} });
            toast(`AI is sorting ${r.queued} photos…`);
            aiPolls = 60; refresh();
          } }, `✦ Suggest categories (${uncategorized})`));
        }
      }
    }
    async function sortBy(kind) {
      const sorted = PHOTOS.slice().sort(kind === 'time' ? (a, b) => (a.taken_at || 0) - (b.taken_at || 0) : (a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));
      PHOTOS = sorted;
      await api(`/collections/${C.id}/reorder`, { method: 'POST', body: { ids: sorted.map((p) => p.id), sort: true } });
      toast('Order saved'); renderGrid();
    }
    let dragId = null;
    function renderGrid() {
      grid.innerHTML = '';
      const revealSet = new Set(C.design.reveal || []);
      for (const p of PHOTOS) {
        const el = h('div', { class: `rva-ph${sel.has(p.id) ? ' is-sel' : ''}`, role: 'option', 'aria-selected': String(sel.has(p.id)), tabindex: '0', draggable: 'true', 'data-id': p.id, title: p.filename },
          p.thumb ? h('img', { src: p.thumb, alt: '', loading: 'lazy' }) : h('span', { class: `rva-ph__state${p.status === 'failed' ? ' rva-ph__state--failed' : ''}`, title: p.error || '' }, p.status),
          C.design.cover === p.id ? h('span', { class: 'rva-badge' }, 'Cover') : null,
          revealSet.has(p.id) ? h('span', { class: 'rva-badge rva-badge--reveal' }, 'Reveal') : null,
          p.hidden ? h('span', { class: 'rva-badge rva-badge--hidden', title: 'Hidden from guests' }, 'Hidden') : null,
          h('div', { class: 'rva-ph__meta' }, h('span', null, p.filename),
            p.category && p.category_source === 'ai'
              ? h('span', { class: 'rva-ai', title: 'Suggested by AI. Select the photo and set a category to change it.' }, `✦ ${p.category}`)
              : h('span', null, p.category || '')));
        el.addEventListener('click', (e) => {
          const ids = PHOTOS.map((x) => x.id);
          if (e.shiftKey && lastClicked) {
            const [a, b] = [ids.indexOf(lastClicked), ids.indexOf(p.id)].sort((x, y) => x - y);
            ids.slice(a, b + 1).forEach((id) => sel.add(id));
          } else if (sel.has(p.id)) sel.delete(p.id); else sel.add(p.id);
          lastClicked = p.id;
          renderGrid(); renderTools();
        });
        el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); el.click(); } });
        el.addEventListener('dragstart', (e) => { dragId = p.id; el.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.id); });
        el.addEventListener('dragend', () => { el.classList.remove('is-drag'); grid.querySelectorAll('.is-target').forEach((x) => x.classList.remove('is-target')); });
        el.addEventListener('dragover', (e) => { if (!dragId) return; e.preventDefault(); grid.querySelectorAll('.is-target').forEach((x) => x.classList.remove('is-target')); el.classList.add('is-target'); });
        el.addEventListener('drop', async (e) => {
          if (!dragId || dragId === p.id) return;
          e.preventDefault(); e.stopPropagation();
          const moving = sel.has(dragId) ? PHOTOS.filter((x) => sel.has(x.id)) : PHOTOS.filter((x) => x.id === dragId);
          const rest = PHOTOS.filter((x) => !moving.includes(x));
          const at = rest.findIndex((x) => x.id === p.id);
          rest.splice(at < 0 ? rest.length : at, 0, ...moving);
          PHOTOS = rest; dragId = null;
          renderGrid();
          await api(`/collections/${C.id}/reorder`, { method: 'POST', body: { ids: PHOTOS.map((x) => x.id) } });
        });
        grid.append(el);
      }
    }
    let aiPolls = 0;
    async function refresh() {
      const d = await api(`/collections/${C.id}/photos`);
      // keep local order for items we already have
      PHOTOS = d.photos;
      C.design = d.design;
      [...sel].forEach((id) => { if (!PHOTOS.find((p) => p.id === id)) sel.delete(id); });
      renderGrid(); renderTools();
      if (aiPolls > 0) aiPolls = PHOTOS.some((p) => p.status === 'ready' && !p.category) ? aiPolls - 1 : 0;
      const busy = PHOTOS.some((p) => ['queued', 'processing', 'uploading'].includes(p.status)) || uploader.active || uploader.queue.length || aiPolls > 0;
      stopPolling();
      if (busy && document.body.contains(grid)) pollTimer = setTimeout(refresh, 2500);
    }
    uploader.onProgress = () => { if (!pollTimer) pollTimer = setTimeout(refresh, 1500); };
    renderGrid(); renderTools();
    refresh();
  }

  async function filesFromDrop(dt) {
    const out = [];
    const entries = [...dt.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return [...dt.files];
    async function walk(entry, prefix) {
      if (entry.isFile) {
        const f = await new Promise((res, rej) => entry.file(res, rej));
        out.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
        } while (batch.length);
      }
    }
    for (const e of entries) await walk(e, '');
    return out;
  }

  function enqueue(files) {
    const ok = files.filter((f) => /\.(jpe?g|png|tiff?|webp)$/i.test(f.name) && !f.name.startsWith('.'));
    if (!ok.length) return toast('No supported images found', true);
    if (uploader.collectionId && uploader.collectionId !== C.id && (uploader.queue.length || uploader.active)) return toast('Another collection is still uploading. Wait for it to finish.', true);
    uploader.collectionId = C.id;
    for (const f of ok) { uploader.queue.push({ file: f, tries: 0, loaded: 0 }); uploader.bytesTotal += f.size; }
    toast(`${ok.length} photographs queued`);
    pump();
  }
  function pump() {
    uploader.render && uploader.render();
    while (!uploader.paused && uploader.active < CONCURRENCY && uploader.queue.length) {
      const job = uploader.queue.shift();
      uploader.active++;
      uploadOne(job).then(() => { uploader.done++; }).catch((e) => {
        job.tries++;
        uploader.bytesDone -= job.loaded; job.loaded = 0;
        if (job.tries < 3 && e.retryable !== false) uploader.queue.push(job);
        else uploader.failed.push({ job, error: e.message });
      }).finally(() => {
        uploader.active--;
        uploader.onProgress && uploader.onProgress();
        pump();
      });
    }
    if (!uploader.active && !uploader.queue.length && uploader.done) {
      window.onbeforeunload = null;
    } else if (uploader.active) {
      window.onbeforeunload = () => 'Uploads are still running.';
    }
  }
  function xhrPut(url, blob, contentType, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url);
      if (contentType) x.setRequestHeader('Content-Type', contentType);
      x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x.getResponseHeader('ETag')) : reject(Object.assign(new Error(`Storage refused upload (${x.status})`), { retryable: x.status >= 500 })));
      x.onerror = () => reject(new Error('Network error'));
      x.send(blob);
    });
  }
  async function uploadOne(job) {
    const f = job.file;
    const cid = uploader.collectionId;
    const init = await api(`/collections/${cid}/uploads/init`, { method: 'POST', body: { filename: f.name, size: f.size, type: f.type || 'image/jpeg', relativePath: f.webkitRelativePath || f.name } });
    const track = (loaded) => { uploader.bytesDone += loaded - job.loaded; job.loaded = loaded; uploader.render && uploader.render(); };
    try {
      if (init.mode === 'multipart') {
        const parts = [];
        const n = Math.ceil(f.size / init.partSize);
        let base = 0;
        for (let i = 0; i < n; i++) {
          const { url } = await api(`/collections/${cid}/uploads/${init.photoId}/part`, { method: 'POST', body: { uploadId: init.uploadId, partNumber: i + 1 } });
          const chunk = f.slice(i * init.partSize, (i + 1) * init.partSize);
          const etag = await xhrPut(url, chunk, null, (l) => track(base + l));
          base += chunk.size;
          parts.push({ partNumber: i + 1, etag });
        }
        await api(`/collections/${cid}/uploads/${init.photoId}/complete`, { method: 'POST', body: { uploadId: init.uploadId, parts } });
      } else {
        await xhrPut(init.url, f, init.contentType, track);
        await api(`/collections/${cid}/uploads/${init.photoId}/complete`, { method: 'POST', body: {} });
      }
    } catch (e) {
      api(`/collections/${cid}/uploads/${init.photoId}/abort`, { method: 'POST', body: { uploadId: init.uploadId } }).catch(() => {});
      throw e;
    }
  }
  function renderQueue(el) {
    const total = uploader.done + uploader.active + uploader.queue.length + uploader.failed.length;
    if (!total || !document.body.contains(el)) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '';
    const pct = uploader.bytesTotal ? Math.min(100, (uploader.bytesDone / uploader.bytesTotal) * 100) : 0;
    const running = uploader.active || uploader.queue.length;
    el.append(h('div', { class: 'rva-queue__row' },
      h('b', null, running ? (uploader.paused ? 'Paused' : 'Uploading') : 'Upload finished'),
      h('span', null, `${uploader.done} / ${total} files`),
      h('span', { class: 'rva-muted' }, `${fmtBytes(uploader.bytesDone)} of ${fmtBytes(uploader.bytesTotal)}`),
      h('span', { class: 'sp' }),
      running ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => { uploader.paused = !uploader.paused; pump(); } }, uploader.paused ? 'Resume' : 'Pause') : null,
      uploader.failed.length ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => { uploader.failed.forEach(({ job }) => { job.tries = 0; uploader.queue.push(job); }); uploader.failed = []; pump(); } }, `Retry ${uploader.failed.length} failed`) : null,
      !running ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => { Object.assign(uploader, { done: 0, failed: [], bytesTotal: 0, bytesDone: 0 }); uploader.render(); } }, 'Clear') : null),
    h('div', { class: 'rva-progress', role: 'progressbar', 'aria-valuenow': String(Math.round(pct)), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i', { style: { width: `${pct}%` } })));
    if (uploader.failed.length) el.append(h('div', { class: 'rva-failed' }, uploader.failed.map((f) => h('div', null, `${f.job.file.name}: ${f.error}`))));
  }

  // ------------------------------------------------------- 3 design
  function typeSwatch(t) {
    const id = t.identity || {};
    return h('i', { class: 'rva-swatch', style: { background: id.bg, color: id.ink, fontFamily: (META.fonts[id.display] || {}).css } }, 'Aa');
  }
  function design(body) {
    const s = C.settings;
    const gd = s.gameday || {};
    const io = s.introOptions || {};
    const idn = s.identity || {};
    const template = C.template;
    const type = META.templates.find((t) => t.id === template) || META.templates[0];
    const tpls = h('div', { class: 'rva-new', style: { gridColumn: '1/-1' } }, META.templates.map((t) => h('button', {
      type: 'button', class: 'rva-tpl', 'aria-pressed': String(t.id === template),
      onclick: async () => {
        if (t.id === template) return;
        if (!confirm(`Switch to ${t.name}? Look, intro and Studio templates change to the ${t.name} defaults. Photos, text, privacy and links stay.`)) return;
        await save({ template: t.id }, `Type: ${t.name}`); route();
      },
    }, typeSwatch(t), h('b', null, t.name), h('span', null, t.tagline))));
    const colour = (name, label, fallback) => {
      const input = h('input', { type: 'color', name, value: idn[name] || fallback });
      const own = h('input', { type: 'checkbox', name: `${name}_own`, checked: !!idn[name] });
      input.addEventListener('input', () => { own.checked = true; });
      return h('div', { class: 'rva-field rva-field--3' }, h('label', null, label),
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, input, h('label', { class: 'rva-check', style: { margin: 0 } }, own, 'Custom')));
    };
    const fontSelect = (name, def) => h('select', { name },
      h('option', { value: '' }, `Type default (${(META.fonts[def] || {}).name || def})`),
      Object.entries(META.fonts).map(([k, f]) => h('option', { value: k, selected: idn[name] === k }, f.name)));
    const secs = h('input', { type: 'range', name: 'seconds', min: '6', max: '12', step: '1', value: String(io.seconds || type.intro.seconds) });
    const secsOut = h('output', null, `${secs.value} s`);
    secs.addEventListener('input', () => { secsOut.textContent = `${secs.value} s`; });

    const form = h('form', { class: 'rva-form', onsubmit: async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const ident = {};
      for (const k of ['bg', 'ink', 'accent']) ident[k] = fd.get(`${k}_own`) === 'on' ? fd.get(k) : null;
      ident.display = fd.get('display') || null;
      ident.body = fd.get('body') || null;
      ident.theme = null;
      const patch = {
        settings: {
          intro: fd.get('intro') === 'on', mono: fd.get('mono') === 'on', defaultMode: fd.get('defaultMode'),
          introOptions: {
            style: fd.get('style') || null,
            seconds: Number(fd.get('seconds')) === type.intro.seconds && !io.seconds ? null : Number(fd.get('seconds')),
            message: fd.get('introMessage') === 'on',
          },
          identity: ident,
          categories: String(fd.get('categories') || '').split(',').map((x) => x.trim()).filter(Boolean),
        },
      };
      if (template === 'sport') patch.settings.gameday = {
        home: fd.get('home'), away: fd.get('away'), homeScore: fd.get('homeScore'), awayScore: fd.get('awayScore'),
        homeColor: fd.get('homeColor'), awayColor: fd.get('awayColor'), competition: fd.get('competition'),
      };
      await save(patch);
      route();
    } },
    h('div', { class: 'rva-label', style: { gridColumn: '1/-1' } }, 'Collection type'),
    tpls,
    h('div', { class: 'rva-section rva-label' }, 'Identity'),
    h('p', { class: 'rva-muted', style: { gridColumn: '1/-1', margin: 0 } }, `Defaults come from ${type.name}. Change only what this client needs.`),
    colour('bg', 'Background', type.identity.bg),
    colour('ink', 'Text', type.identity.ink),
    colour('accent', 'Accent', type.identity.accent),
    field('Display typeface', fontSelect('display', type.identity.display), { cls: 'rva-field--3' }),
    field('Body typeface', fontSelect('body', type.identity.body), { cls: 'rva-field--3' }),
    field('Opens in', h('select', { name: 'defaultMode' }, ['gallery', 'story'].map((m) => h('option', { value: m }, m[0].toUpperCase() + m.slice(1)))), { cls: 'rva-field--3' }),
    h('div', { class: 'rva-field rva-field--6' }, h('label', null, 'Options'),
      template === 'portrait' || template === 'family' ? h('label', { class: 'rva-check' }, h('input', { type: 'checkbox', name: 'mono', checked: s.mono }), 'Black and white by default') : null),
    h('div', { class: 'rva-section rva-label' }, 'Cinematic introduction'),
    h('div', { class: 'rva-field rva-field--3' }, h('label', null, 'Intro'), h('label', { class: 'rva-check' }, h('input', { type: 'checkbox', name: 'intro', checked: s.intro }), 'Play the intro')),
    field('Style', h('select', { name: 'style' }, h('option', { value: '' }, `Type default (${type.intro.style})`), Object.entries(META.introStyles).map(([k, l]) => h('option', { value: k, selected: io.style === k }, l))), { cls: 'rva-field--5' }),
    h('div', { class: 'rva-field rva-field--4' }, h('label', null, 'Length'), h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, secs, secsOut)),
    h('div', { class: 'rva-field rva-field--6' }, h('label', null, 'Personal message'),
      h('label', { class: 'rva-check' }, h('input', { type: 'checkbox', name: 'introMessage', checked: io.message == null ? ['family', 'love'].includes(template) : io.message }), 'Show the message from Details in the intro'),
      h('small', null, C.message ? `“${C.message.slice(0, 80)}${C.message.length > 80 ? '…' : ''}”` : 'No message written yet (Details).')),
    musicField(),
    h('div', { class: 'rva-field rva-field--full' }, h('label', null, 'Intro photographs'),
      h('small', null, 'Choose and order them in Highlights. The intro plays them in that order and ends on the cover.')),
    field('Categories / chapters', h('input', { name: 'categories', value: (s.categories || []).join(', ') }), { cls: 'rva-field--full', hint: 'Comma separated, in the order they should appear. Assign photos to them in step 2.' }));
    form.querySelector('[name=defaultMode]').value = s.defaultMode || 'story';

    if (template === 'sport') {
      form.append(h('div', { class: 'rva-section rva-label' }, 'Match'),
        field('Home team', h('input', { name: 'home', value: gd.home || '' }), { cls: 'rva-field--4' }),
        field('Score', h('input', { name: 'homeScore', value: gd.homeScore || '', inputmode: 'numeric' }), { cls: 'rva-field--2 rva-field--3' }),
        field('Colour', h('input', { type: 'color', name: 'homeColor', value: gd.homeColor || '#ffffff' }), { cls: 'rva-field--3' }),
        logoField('home', gd.homeLogo),
        field('Away team', h('input', { name: 'away', value: gd.away || '' }), { cls: 'rva-field--4' }),
        field('Score', h('input', { name: 'awayScore', value: gd.awayScore || '', inputmode: 'numeric' }), { cls: 'rva-field--3' }),
        field('Colour', h('input', { type: 'color', name: 'awayColor', value: gd.awayColor || '#8a8a8a' }), { cls: 'rva-field--3' }),
        logoField('away', gd.awayLogo),
        field('Competition / round', h('input', { name: 'competition', value: gd.competition || '' }), { cls: 'rva-field--full' }));
    }
    form.append(saveBar());
    body.append(form);
  }
  function musicField() {
    const m = C.settings.music;
    const input = h('input', { type: 'file', accept: 'audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,.mp3,.m4a', hidden: true, onchange: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 15 * 1024 * 1024) return toast('Max 15 MB', true);
      const fd = new FormData(); fd.append('file', f);
      try { C = await api(`/collections/${C.id}/music`, { method: 'POST', body: fd }); toast('Music saved'); route(); } catch (err) { toast(err.message, true); }
    } });
    return h('div', { class: 'rva-field rva-field--6' }, h('label', null, 'Music (optional)'),
      m ? h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
        h('audio', { controls: true, preload: 'none', src: `${BASE}/api/collections/${C.id}/music`, style: { height: '32px', maxWidth: '220px' } }),
        h('span', { class: 'rva-muted' }, m.name),
        h('label', { class: 'rva-btn rva-btn--sm' }, 'Replace', input),
        h('button', { type: 'button', class: 'rva-btn rva-btn--sm', onclick: async () => { C = await api(`/collections/${C.id}/music`, { method: 'DELETE' }); toast('Music removed'); route(); } }, 'Remove'))
        : h('label', { class: 'rva-btn rva-btn--sm', style: { alignSelf: 'flex-start' } }, 'Upload MP3 / M4A', input),
      h('small', null, 'Only music you hold a licence for. Clients choose sound on or off before the intro; it never autoplays.'));
  }
  function logoField(side, current) {
    const preview = h('img', { src: current ? `${BASE}/api/collections/${C.id}/logo/${side}?t=${Date.now()}` : '', alt: '', style: { width: '40px', height: '40px', objectFit: 'contain', display: current ? 'block' : 'none' } });
    const input = h('input', { type: 'file', accept: 'image/png,image/svg+xml,image/webp,image/jpeg', hidden: true, onchange: async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const fd = new FormData(); fd.append('file', f);
      try {
        const res = await api(`/collections/${C.id}/logo/${side}`, { method: 'POST', body: fd });
        const picked = res.logoColours; delete res.logoColours; C = res;
        toast(picked ? 'Logo saved · theme colours taken from the logo' : 'Logo saved · team colour taken from the logo');
        route();
      } catch (err) { toast(err.message, true); }
    } });
    return h('div', { class: 'rva-field rva-field--2', style: { gridColumn: 'span 2' } }, h('label', null, 'Logo'),
      h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, preview, h('label', { class: 'rva-btn rva-btn--sm' }, current ? 'Replace' : 'Upload', input)));
  }

  // --------------------------------------------------- 4 highlights
  function highlights(body) {
    const ready = PHOTOS.filter((p) => p.status === 'ready');
    if (!ready.length) { body.append(h('p', { class: 'rva-muted' }, 'Upload photographs first. Highlights are suggested automatically once they are processed.')); return; }
    let reveal = (C.design.reveal || []).filter((id) => ready.find((p) => p.id === id));
    let cover = C.design.cover;
    const manual = C.design.manual || {};
    const thumb = (p, extra = {}) => h('div', Object.assign({ class: 'rva-ph', tabindex: '0', role: 'button', title: p.filename }, extra), h('img', { src: p.thumb, alt: p.filename, loading: 'lazy' }));
    const revealStrip = h('div', { class: 'rva-strip' });
    function renderReveal() {
      revealStrip.innerHTML = '';
      reveal.forEach((id, i) => {
        const p = ready.find((x) => x.id === id);
        if (!p) return;
        const t = thumb(p);
        t.append(h('span', { class: 'rva-badge' }, String(i + 1)),
          h('div', { class: 'rva-ph__meta' },
            h('button', { type: 'button', 'aria-label': 'Move earlier', onclick: (e) => { e.stopPropagation(); if (i) { [reveal[i - 1], reveal[i]] = [reveal[i], reveal[i - 1]]; renderReveal(); } } }, '←'),
            h('button', { type: 'button', 'aria-label': 'Remove', onclick: (e) => { e.stopPropagation(); reveal.splice(i, 1); renderReveal(); renderAll(); } }, '✕'),
            h('button', { type: 'button', 'aria-label': 'Move later', onclick: (e) => { e.stopPropagation(); if (i < reveal.length - 1) { [reveal[i + 1], reveal[i]] = [reveal[i], reveal[i + 1]]; renderReveal(); } } }, '→')));
        revealStrip.append(t);
      });
      if (!reveal.length) revealStrip.append(h('p', { class: 'rva-muted' }, 'No reveal frames. Pick 5–10 below.'));
    }
    const all = h('div', { class: 'rva-grid' });
    function renderAll() {
      all.innerHTML = '';
      for (const p of ready) {
        const t = thumb(p, { class: `rva-ph${reveal.includes(p.id) ? ' is-sel' : ''}` });
        if (cover === p.id) t.append(h('span', { class: 'rva-badge' }, 'Cover'));
        t.append(h('div', { class: 'rva-ph__meta' },
          h('button', { type: 'button', onclick: (e) => { e.stopPropagation(); cover = p.id; renderAll(); } }, cover === p.id ? '★ Cover' : '☆ Cover'),
          h('span', null, p.orientation || '')));
        t.addEventListener('click', () => {
          if (reveal.includes(p.id)) reveal = reveal.filter((x) => x !== p.id);
          else if (reveal.length < 10) reveal.push(p.id);
          else return toast('The reveal holds up to 10 photographs', true);
          renderReveal(); renderAll();
        });
        all.append(t);
      }
    }
    body.append(
      h('div', { class: 'rva-head' },
        h('div', null, h('h2', { class: 'rva-h2' }, 'Cinematic reveal'), h('p', { class: 'rva-muted' }, manual.reveal ? 'Hand-picked.' : 'Suggested automatically: spread across the collection, alternating orientation.')),
        h('div', { style: { display: 'flex', gap: '8px' } },
          h('button', { class: 'rva-btn', onclick: async () => { C = await api(`/collections/${C.id}/autodesign`, { method: 'POST', body: { reset: ['reveal', 'cover', 'story'] } }); toast('Suggestions regenerated'); route(); } }, 'Regenerate suggestions'),
          h('button', { class: 'rva-btn rva-btn--solid', onclick: async () => { await save({ design: { reveal, cover } }, 'Highlights saved'); } }, 'Save highlights'))),
      revealStrip,
      h('p', { class: 'rva-muted', style: { margin: '20px 0 12px' } }, 'Click a photograph to add or remove it from the reveal. Use ☆ to set the cover.'),
      all,
      h('div', { class: 'rva-head', style: { marginTop: '36px' } },
        h('div', null, h('h2', { class: 'rva-h2' }, 'Story layout'), h('p', { class: 'rva-muted' }, `${(C.design.story || []).length} editorial blocks, built from orientation and categories. ${manual.story ? '' : 'Rebuilt automatically when photos or categories change.'}`))));
    renderReveal(); renderAll();
  }

  // -------------------------------------------------- 5 permissions
  function permissions(body) {
    const s = C.settings;
    const pm = s.permissions, pv = s.privacy;
    const formats = META.formats;
    const form = h('form', { class: 'rva-form', onsubmit: async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const patch = {
        settings: {
          privacy: {
            access: fd.get('access'), watermark: fd.get('watermark') === 'on',
            allowedEmails: String(fd.get('allowedEmails') || '').split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean),
          },
          permissions: {
            download: fd.get('download') === 'on', downloadOriginal: fd.get('downloadOriginal') === 'on', zip: fd.get('zip') === 'on',
            share: fd.get('share') === 'on', social: fd.get('social') === 'on',
            formats: fd.getAll('formats'), socialTemplates: fd.getAll('socialTemplates'),
            branding: Object.fromEntries(['valthr', 'logos', 'colors', 'title', 'score', 'text'].map((k) => [k, fd.getAll('branding').includes(k)])),
          },
        },
      };
      patch.settings.sale = {
        enabled: fd.get('saleEnabled') === 'on', price: fd.get('salePrice'), allPrice: fd.get('saleAllPrice'),
        payment: String(fd.get('salePayment') || '').trim(), note: String(fd.get('saleNote') || '').trim(),
      };
      if (patch.settings.sale.enabled && !patch.settings.sale.payment) return toast('Write how buyers pay (bank account or Aur) before turning sales on', true);
      const gp = s.guestPermissions;
      patch.settings.guest = { enabled: fd.get('guestEnabled') === 'on' };
      patch.settings.guestPermissions = {
        download: fd.get('g_download') === 'on', downloadOriginal: fd.get('g_downloadOriginal') === 'on', zip: fd.get('g_zip') === 'on',
        share: fd.get('g_share') === 'on', social: fd.get('g_social') === 'on',
        formats: fd.getAll('g_formats'), socialTemplates: gp.socialTemplates,
      };
      patch.settings.proofing = {
        enabled: fd.get('pfEnabled') === 'on', limit: Number(fd.get('pfLimit')) || null, allowExtra: fd.get('pfExtra') === 'on',
        guests: fd.get('pfGuests') === 'on', instructions: String(fd.get('pfInstructions') || '').trim(),
      };
      const gpin = String(fd.get('guestPin') || '').trim();
      if (gpin) patch.guestPin = gpin;
      if (fd.get('guestPinClear') === 'on') patch.guestPin = '';
      const dpin = String(fd.get('downloadPin') || '').trim();
      if (dpin) patch.downloadPin = dpin;
      if (fd.get('downloadPinClear') === 'on') patch.downloadPin = '';
      const pin = String(fd.get('pin') || '').trim();
      if (patch.settings.privacy.access === 'pin') {
        if (pin) patch.pin = pin;
        else if (!C.has_pin) return toast('Set a PIN for PIN access', true);
      }
      await save(patch);
      route();
    } });
    const radio = (name, value, label, hint, current) => h('label', { class: 'rva-check', style: { alignItems: 'flex-start' } },
      h('input', { type: 'radio', name, value, checked: current === value, style: { marginTop: '3px' } }), h('span', null, label, hint ? h('small', { style: { display: 'block', color: 'var(--muted)', fontSize: '12px', marginTop: '2px' } }, hint) : null));
    const cb = (name, value, label, on) => h('label', { class: 'rva-check' }, h('input', { type: 'checkbox', name, value, checked: on }), label);
    form.append(
      h('div', { class: 'rva-field rva-field--full' }, h('label', null, 'Who can open the collection'),
        radio('access', 'link', 'Anyone with the private link', 'Unlisted. The link contains a random 96-bit key.', pv.access),
        radio('access', 'pin', 'Private link + PIN', 'Good for printed QR cards and youth teams.', pv.access),
        radio('access', 'email', 'Private link + email code', 'Only the client email and the addresses below. A one-time code is emailed.', pv.access),
        C.template === 'family' ? h('small', null, 'Family collections cannot be public. Children\u2019s photographs stay behind a private link.')
          : radio('access', 'public', 'Public', 'Anyone who knows valthr.com/myndir/' + C.slug + '. Still not indexed by search engines.', pv.access)),
      field('PIN', h('input', { name: 'pin', placeholder: C.has_pin ? `Current: ${C.pin || 'set'} — type to change` : '4–8 digits', inputmode: 'numeric', maxlength: '12', autocomplete: 'off' }), { cls: 'rva-field--4' }),
      field('Allowed emails', h('input', { name: 'allowedEmails', value: (pv.allowedEmails || []).join(', ') }), { cls: 'rva-field--8', hint: 'For email access. The client email is always allowed.' }),
      h('div', { class: 'rva-field rva-field--full' }, h('label', null, 'Previews'), cb('watermark', 'on', 'Watermark all previews (originals stay clean)', pv.watermark)),
      h('div', { class: 'rva-section rva-label' }, 'For sale'),
      h('div', { class: 'rva-field rva-field--full' },
        cb('saleEnabled', 'on', 'Sell the photographs in this collection', s.sale.enabled),
        h('small', null, 'Every preview gets the watermark, downloads and Social Studio switch off, and visitors mark photos with ♥ and send a purchase request with a payment reference. When the money arrives, mark the order paid under Orders: the buyer gets a page with the clean files. Leave this off for clients who have paid for the shoot.')),
      field('Price per photo (kr)', h('input', { name: 'salePrice', type: 'number', min: '0', step: '100', value: s.sale.price || '', placeholder: 'e.g. 1500' }), { cls: 'rva-field--4' }),
      field('All photos (kr)', h('input', { name: 'saleAllPrice', type: 'number', min: '0', step: '100', value: s.sale.allPrice || '', placeholder: 'Optional, e.g. 6000' }), { cls: 'rva-field--4', hint: 'Optional package price. Anyone whose selection reaches it gets every photo.' }),
      field('How to pay', h('textarea', { name: 'salePayment', rows: '3', maxlength: '1000', placeholder: 'e.g.\nMillifærsla: 0123-26-012345, kt. 010101-0000\neða Aur í 823-7412' }, s.sale.payment || ''), { cls: 'rva-field--full', hint: 'Shown to the buyer with their reference number. Write it in their language.' }),
      field('Note for buyers', h('input', { name: 'saleNote', maxlength: '300', value: s.sale.note || '', placeholder: 'Optional, e.g. Myndirnar eru til einkanota.' }), { cls: 'rva-field--full' }),
      field('Download PIN', h('input', { name: 'downloadPin', placeholder: C.has_download_pin ? `Current: ${C.download_pin || 'set'} — type to change` : 'None', inputmode: 'numeric', maxlength: '12', autocomplete: 'off' }), { cls: 'rva-field--4', hint: 'Viewing stays open; downloading asks for this PIN once per browser. Use it to hold back files until the invoice is paid.' }),
      C.has_download_pin ? h('div', { class: 'rva-field rva-field--4' }, h('label', null, '\u00a0'), cb('downloadPinClear', 'on', 'Remove download PIN', false)) : null,
      h('div', { class: 'rva-section rva-label' }, 'Downloads'),
      h('div', { class: 'rva-field' }, cb('download', 'on', 'Allow downloads', pm.download), cb('downloadOriginal', 'on', 'Allow original files', pm.downloadOriginal), cb('zip', 'on', 'Allow ZIP of all / selected', pm.zip)),
      h('div', { class: 'rva-field' }, h('label', null, 'Formats offered'), Object.entries(formats).map(([k, f]) => cb('formats', k, `${f.label}${f.w ? ` · ${f.w}×${f.h}` : ''}`, (pm.formats || []).includes(k)))),
      h('div', { class: 'rva-section rva-label' }, 'Sharing and Social Studio'),
      h('div', { class: 'rva-field' }, cb('share', 'on', 'Allow sharing single photographs', pm.share), cb('social', 'on', 'Enable Social Studio', pm.social),
        h('label', { style: { marginTop: '10px' } }, `Templates for ${C.template}`),
        Object.entries(META.social).filter(([k, t]) => t.types.includes(C.template) || (META.socialDefaults[C.template] || []).includes(k)).map(([k, t]) => cb('socialTemplates', k, t.label, (pm.socialTemplates || []).includes(k))),
        h('details', { style: { marginTop: '8px' } }, h('summary', { class: 'rva-muted', style: { cursor: 'pointer' } }, 'Other templates'),
          Object.entries(META.social).filter(([k, t]) => !(t.types.includes(C.template) || (META.socialDefaults[C.template] || []).includes(k))).map(([k, t]) => cb('socialTemplates', k, `${t.label}${t.types[0] !== '*' ? ` · ${t.types.join(', ')}` : ''}`, (pm.socialTemplates || []).includes(k))))),
      h('div', { class: 'rva-field' }, h('label', null, 'Branding options'),
        [['valthr', 'VALTHR mark (client can switch it off)'], ['text', 'Edit text on templates'], ...(C.template === 'sport' ? [['logos', 'Club logos']] : [])].map(([k, l]) => cb('branding', k, l, (pm.branding || {})[k] !== false))),
      h('div', { class: 'rva-section rva-label' }, 'Guest link'),
      h('div', { class: 'rva-field rva-field--full' },
        cb('guestEnabled', 'on', 'Give guests their own link', s.guest.enabled),
        h('small', null, 'For weddings, parties and family events. Guests get a separate link with fewer rights, never see photographs you hide in Photos, and do not see the personal message. Revoking it does not affect the client link.')),
      field('Guest PIN', h('input', { name: 'guestPin', placeholder: C.has_guest_pin ? `Current: ${C.guest_pin || 'set'} — type to change` : 'Optional', inputmode: 'numeric', maxlength: '12', autocomplete: 'off' }), { cls: 'rva-field--4', hint: 'Optional. Good when the guest QR is on tables at the venue.' }),
      C.has_guest_pin ? h('div', { class: 'rva-field rva-field--4' }, h('label', null, '\u00a0'), cb('guestPinClear', 'on', 'Remove guest PIN', false)) : null,
      h('div', { class: 'rva-field' }, h('label', null, 'Guests may'),
        cb('g_download', 'on', 'Download', s.guestPermissions.download), cb('g_downloadOriginal', 'on', 'Download original files', s.guestPermissions.downloadOriginal),
        cb('g_zip', 'on', 'Download ZIP', s.guestPermissions.zip), cb('g_share', 'on', 'Share single photographs', s.guestPermissions.share), cb('g_social', 'on', 'Use Social Studio', s.guestPermissions.social),
        h('small', null, 'Never more than the client: anything switched off above stays off for guests.')),
      h('div', { class: 'rva-field' }, h('label', null, 'Guest formats'), Object.entries(formats).map(([k, f]) => cb('g_formats', k, `${f.label}${f.w ? ` · ${f.w}×${f.h}` : ''}`, (s.guestPermissions.formats || []).includes(k)))),
      C.guestLink ? h('div', { class: 'rva-field rva-field--full' },
        h('div', { class: 'rva-linkbox' }, h('input', { class: 'rva-input', readonly: true, value: C.guestLink }), h('button', { type: 'button', class: 'rva-btn', onclick: () => copy(C.guestLink) }, 'Copy'),
          h('button', { type: 'button', class: 'rva-btn rva-btn--danger', onclick: async () => {
            if (!confirm('Revoke the guest link? Every guest loses access. The client link keeps working.')) return;
            C = await api(`/collections/${C.id}/rotate-guest`, { method: 'POST', body: {} }); toast('New guest link created'); route();
          } }, 'Revoke guest link')),
        h('small', null, h('a', { href: `${C.previewUrl}?as=guest`, target: '_blank' }, 'Preview as a guest ↗'))) : null,
      h('div', { class: 'rva-section rva-label' }, 'Proofing'),
      h('div', { class: 'rva-field rva-field--full' },
        cb('pfEnabled', 'on', 'Ask the client to choose photographs for retouching or an album', s.proofing.enabled),
        h('small', null, 'The client marks favourites with ♥ and presses "Senda val". You get an email and the list appears under Selections, ready to paste into Lightroom.')),
      field('Included in package', h('input', { name: 'pfLimit', type: 'number', min: '0', value: s.proofing.limit || '', placeholder: 'No limit' }), { cls: 'rva-field--4' }),
      h('div', { class: 'rva-field rva-field--8' }, h('label', null, 'Rules'),
        cb('pfExtra', 'on', 'Allow choosing more than the package (extras priced separately)', s.proofing.allowExtra !== false),
        cb('pfGuests', 'on', 'Guests can also submit selections', s.proofing.guests)),
      field('Instructions', h('input', { name: 'pfInstructions', value: s.proofing.instructions || '', maxlength: '200', placeholder: 't.d. Veldu 30 myndir í albúmið fyrir 1. júní' }), { cls: 'rva-field--full', hint: 'Shown in the selection bar. Write it in the client\'s language.' }),
      h('div', { class: 'rva-section rva-label' }, 'Link'),
      h('div', { class: 'rva-field rva-field--full' },
        h('div', { class: 'rva-linkbox' }, h('input', { class: 'rva-input', readonly: true, value: C.link }), h('button', { type: 'button', class: 'rva-btn', onclick: () => copy(C.link) }, 'Copy'),
          h('button', { type: 'button', class: 'rva-btn rva-btn--danger', onclick: async () => {
            if (!confirm('Revoke the current link? Everyone who has it, and every open session, loses access. A new link is created.')) return;
            C = await api(`/collections/${C.id}/rotate`, { method: 'POST', body: {} }); toast('New link created'); route();
          } }, 'Revoke and replace'))),
      saveBar());
    body.append(form);
  }

  // ------------------------------------------------------ 6 preview
  function preview(body) {
    const url = `${C.previewUrl}?replay=1`;
    const frame = (w, hgt, scale, label) => {
      const box = h('div', { class: 'rva-frame', style: { width: `${w * scale}px`, height: `${hgt * scale}px` } },
        h('iframe', { src: url, title: `${label} preview`, style: { width: `${w}px`, height: `${hgt}px`, transform: `scale(${scale})` }, loading: 'lazy' }));
      return h('div', null, h('p', { class: 'rva-label', style: { marginBottom: '8px' } }, `${label} · ${w}×${hgt}`), box);
    };
    const avail = Math.min(innerWidth - 48, 1272);
    const dScale = Math.min(0.62, (avail - 300) / 1440);
    body.append(
      h('div', { class: 'rva-head' }, h('p', { class: 'rva-muted' }, 'Previews are not counted as visits. They work before publishing.'),
        h('button', { class: 'rva-btn', onclick: () => { body.innerHTML = ''; preview(body); } }, 'Replay both')),
      h('div', { class: 'rva-previews' }, frame(390, 844, 0.72, 'Mobile'), frame(1440, 900, Math.max(0.3, dScale), 'Desktop')));
  }

  // ------------------------------------------------------ 7 publish
  function publish(body) {
    const ready = PHOTOS.filter((p) => p.status === 'ready').length;
    const failed = PHOTOS.filter((p) => p.status === 'failed').length;
    const busy = PHOTOS.length - ready - failed;
    const pv = C.settings.privacy;
    const items = [
      [ready ? 'ok' : 'err', `${ready} photographs ready${busy ? `, ${busy} still processing` : ''}`],
      [failed ? 'err' : 'ok', failed ? `${failed} failed to process (retry in Photos)` : 'No processing errors'],
      [C.design.cover ? 'ok' : 'warn', C.design.cover ? 'Cover selected' : 'No cover yet'],
      [C.template === 'sport' && !(C.settings.gameday.home && C.settings.gameday.away) ? 'warn' : 'ok', C.template === 'sport' ? `Teams: ${C.settings.gameday.home || '?'} — ${C.settings.gameday.away || '?'}` : 'Design set'],
      [(C.design.reveal || []).length >= 4 || !C.settings.intro ? 'ok' : 'warn', C.settings.intro ? `Intro: ${(C.design.reveal || []).length} photographs` : 'Intro off'],
      [pv.access === 'pin' && !C.has_pin ? 'err' : 'ok', `Access: ${{ link: 'private link', pin: 'link + PIN', email: 'link + email code', public: 'public' }[pv.access]}`],
      [C.expires_at && C.expires_at < Date.now() ? 'err' : 'ok', C.expires_at ? `Expires ${fmtDate(C.expires_at)}` : `Expires ${(C.retention || {}).retentionDays || 365} days after publishing`],
      [C.delete_at && C.delete_at - Date.now() < 30 * 864e5 ? 'warn' : 'ok', C.delete_at ? `Deleted automatically ${fmtDate(C.delete_at)}` : 'Automatic deletion off'],
    ];
    const act = (path, label, cls = 'rva-btn', confirmText) => h('button', { class: cls, onclick: async () => {
      if (confirmText && !confirm(confirmText)) return;
      const r = await api(`/collections/${C.id}/${path}`, { method: 'POST', body: {} });
      if (path === 'duplicate') { toast('Duplicated'); return nav(`/c/${r.id}/details`); }
      C = r; toast(label); route();
    } }, label);
    body.append(
      h('ul', { class: 'rva-check-list' }, items.map(([cls, t]) => h('li', { class: cls === 'ok' ? '' : cls }, t))),
      h('div', { style: { display: 'flex', gap: '8px', margin: '24px 0', flexWrap: 'wrap' } },
        C.status === 'published' ? act('unpublish', 'Unpublish') : act('publish', 'Publish', 'rva-btn rva-btn--solid'),
        act('duplicate', 'Duplicate'),
        C.status === 'archived' ? act('restore', 'Restore') : act('archive', 'Archive', 'rva-btn', 'Archive this collection? The link stops working until you restore it.'),
        h('button', { class: 'rva-btn rva-btn--danger', onclick: async () => {
          if (prompt(`Type DELETE to permanently remove "${C.title}" and all its files.`) !== 'DELETE') return;
          await api(`/collections/${C.id}`, { method: 'DELETE' }); toast('Deleted'); nav('/');
        } }, 'Delete')),
      C.status === 'published' ? h('div', null, h('p', { class: 'rva-label', style: { marginBottom: '8px' } }, 'Client link'),
        h('div', { class: 'rva-linkbox' }, h('input', { class: 'rva-input', readonly: true, value: C.link }), h('button', { class: 'rva-btn', onclick: () => copy(C.link) }, 'Copy'), link(`/c/${C.id}/deliver`, { class: 'rva-btn rva-btn--solid' }, 'Deliver →'))) : null);
  }

  // ------------------------------------------------------ 8 deliver
  function deliver(body) {
    const to = h('input', { class: 'rva-input', type: 'email', value: C.client_email || '', placeholder: 'client@example.com', 'aria-label': 'Send to' });
    const sendBtn = h('button', { class: 'rva-btn rva-btn--solid', disabled: C.status !== 'published', onclick: async () => {
      sendBtn.disabled = true;
      try {
        const r = await api(`/collections/${C.id}/email`, { method: 'POST', body: { to: to.value } });
        toast(r.simulated ? 'Email not configured (RESEND_API_KEY). Logged on the server instead.' : `Sent to ${to.value}`, r.simulated);
      } catch (e) { toast(e.message, true); }
      sendBtn.disabled = false;
    } }, 'Send delivery email');
    body.append(h('div', { class: 'rva-cols' },
      h('div', null,
        h('h2', { class: 'rva-h2', style: { marginBottom: '12px' } }, 'Email'),
        C.status !== 'published' ? h('p', { class: 'rva-error', style: { marginBottom: '12px' } }, 'Publish the collection before sending.') : null,
        C.settings.deliveredAt ? h('p', { class: 'rva-muted', style: { marginBottom: '12px' } }, `Last sent to ${C.settings.deliveredTo} on ${fmtDate(C.settings.deliveredAt)}`) : null,
        h('div', { class: 'rva-linkbox', style: { marginBottom: '16px' } }, to, sendBtn),
        h('iframe', { src: `${BASE}/print/${C.id}/email`, title: 'Email preview', style: { width: '100%', height: '720px', border: '1px solid var(--line)', background: '#0a0a0a' } })),
      h('div', null,
        h('h2', { class: 'rva-h2', style: { marginBottom: '12px' } }, 'QR and printed card'),
        h('div', { class: 'rva-qr' }, h('img', { src: `${BASE}/api/collections/${C.id}/qr.svg`, alt: 'QR code for the client link' })),
        h('div', { style: { display: 'flex', gap: '8px', margin: '14px 0 28px', flexWrap: 'wrap' } },
          h('a', { class: 'rva-btn', href: `${BASE}/api/collections/${C.id}/qr.svg?light=1`, download: `VALTHR_${C.slug}_qr.svg` }, 'Download QR (SVG)'),
          h('a', { class: 'rva-btn rva-btn--solid', href: `${BASE}/print/${C.id}/card`, target: '_blank' }, 'Open printable card')),
        h('p', { class: 'rva-label', style: { marginBottom: '8px' } }, 'Link'),
        h('div', { class: 'rva-linkbox' }, h('input', { class: 'rva-input', readonly: true, value: C.link }), h('button', { class: 'rva-btn', onclick: () => copy(C.link) }, 'Copy')),
        C.settings.privacy.access === 'pin' && C.pin ? h('p', { style: { marginTop: '12px' } }, 'PIN: ', h('b', null, C.pin)) : null,
        C.download_pin ? h('p', { style: { marginTop: '6px' } }, 'Download PIN: ', h('b', null, C.download_pin)) : null,
        C.guestLink ? h('div', { style: { marginTop: '36px' } },
          h('h2', { class: 'rva-h2', style: { marginBottom: '12px' } }, 'Guest link'),
          h('div', { class: 'rva-qr' }, h('img', { src: `${BASE}/api/collections/${C.id}/qr.svg?link=guest`, alt: 'QR code for the guest link' })),
          h('div', { style: { display: 'flex', gap: '8px', margin: '14px 0', flexWrap: 'wrap' } },
            h('a', { class: 'rva-btn', href: `${BASE}/api/collections/${C.id}/qr.svg?light=1&link=guest`, download: `VALTHR_${C.slug}_guest_qr.svg` }, 'Download guest QR (SVG)'),
            h('a', { class: 'rva-btn rva-btn--solid', href: `${BASE}/print/${C.id}/card?link=guest`, target: '_blank' }, 'Open guest card')),
          h('div', { class: 'rva-linkbox' }, h('input', { class: 'rva-input', readonly: true, value: C.guestLink }), h('button', { class: 'rva-btn', onclick: () => copy(C.guestLink) }, 'Copy')),
          C.guest_pin ? h('p', { style: { marginTop: '12px' } }, 'Guest PIN: ', h('b', null, C.guest_pin)) : null,
          h('p', { class: 'rva-muted', style: { marginTop: '8px', fontSize: '12px' } }, 'The delivery email includes this link so the client can pass it on.')) : null)));
  }

  // ------------------------------------------------------- orders
  async function orders(body) {
    const list = await api(`/collections/${C.id}/orders`);
    const sl = C.settings.sale;
    const kr = (n) => n ? `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} kr` : '—';
    const paidTotal = list.filter((o) => o.status === 'paid').reduce((s, o) => s + (o.total || 0), 0);
    body.append(h('div', { class: 'rva-head' },
      h('div', null, h('h2', { class: 'rva-h2' }, 'Orders'),
        h('p', { class: 'rva-muted' }, sl.enabled ? `For sale · ${sl.price ? `${kr(sl.price)} per photo` : 'no price set'}${sl.allPrice ? ` · all for ${kr(sl.allPrice)}` : ''} · paid so far ${kr(paidTotal)}` : 'Sales are off. Turn them on in Permissions.')),
      link(`/c/${C.id}/permissions`, { class: 'rva-btn' }, 'Sale settings')));
    if (!list.length) { body.append(h('p', { class: 'rva-muted' }, 'No purchase requests yet. They appear here when a visitor presses "Senda beiðni".')); return; }
    const setStatus = async (o, status, msg) => {
      const r = await api(`/collections/${C.id}/orders/${o.id}/status`, { method: 'POST', body: { status } });
      toast(r.emailed ? `${msg} · link emailed to ${o.email}` : msg); route();
    };
    for (const o of list) {
      const label = { requested: 'waiting for payment', paid: 'paid', cancelled: 'cancelled' }[o.status];
      const card = h('article', { class: 'rva-sel' },
        h('div', { class: 'rva-sel__head' },
          h('div', null,
            h('b', null, `${o.code} · ${o.name}`),
            h('div', { class: 'rva-muted', style: { fontSize: '12px', marginTop: '4px' } },
              [o.email, o.phone].filter(Boolean).join(' · ') || 'no contact'),
            h('div', { class: 'rva-muted', style: { fontSize: '12px', marginTop: '4px' } },
              `${o.count} photographs · ${kr(o.total)} · ${new Date(o.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${o.paid_at ? ` · paid ${new Date(o.paid_at).toLocaleDateString('en-GB')}` : ''}`)),
          h('span', { class: `rva-status rva-status--${o.status === 'paid' ? 'published' : o.status === 'cancelled' ? 'archived' : 'draft'}` }, label)),
        o.note ? h('blockquote', { class: 'rva-sel__note' }, o.note) : null,
        h('div', { class: 'rva-sel__strip' }, o.photos.map((p) => h('img', { src: p.thumb, alt: p.filename, title: p.filename, loading: 'lazy' }))),
        h('div', { class: 'rva-sel__actions' },
          o.status === 'requested' ? h('button', { class: 'rva-btn rva-btn--solid rva-btn--sm', onclick: () => {
            if (!confirm(`Mark ${o.code} as paid (${kr(o.total)})? ${o.name} gets access to ${o.count} clean photographs.`)) return;
            setStatus(o, 'paid', `${o.code} marked paid`);
          } }, 'Mark paid') : null,
          o.status === 'paid' ? h('button', { class: 'rva-btn rva-btn--solid rva-btn--sm', title: 'Send this to the buyer by SMS, Messenger or email', onclick: () => copy(o.link) }, 'Copy buyer link') : null,
          o.status === 'paid' && o.email && META.email ? h('button', { class: 'rva-btn rva-btn--sm', onclick: async () => {
            await api(`/collections/${C.id}/orders/${o.id}/email`, { method: 'POST', body: {} }); toast(`Link emailed to ${o.email}`);
          } }, 'Email link') : null,
          o.status === 'paid' ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => {
            if (!confirm(`Undo payment for ${o.code}? The buyer loses access to the clean photographs.`)) return;
            setStatus(o, 'requested', `${o.code} back to waiting`);
          } }, 'Undo paid') : null,
          o.status === 'requested' ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => {
            if (!confirm(`Cancel ${o.code}?`)) return;
            setStatus(o, 'cancelled', `${o.code} cancelled`);
          } }, 'Cancel') : null,
          o.status === 'cancelled' ? h('button', { class: 'rva-btn rva-btn--sm', onclick: () => setStatus(o, 'requested', `${o.code} reopened`) }, 'Reopen') : null,
          h('button', { class: 'rva-btn rva-btn--sm', title: 'Lightroom Classic: Library → Filter → Text → Filename → Contains, then paste', onclick: () => copy(o.lightroom) }, 'Filenames for Lightroom'),
          o.status !== 'paid' ? h('button', { class: 'rva-btn rva-btn--sm rva-btn--danger', onclick: async () => {
            if (!confirm(`Delete ${o.code} from ${o.name}?`)) return;
            await api(`/collections/${C.id}/orders/${o.id}`, { method: 'DELETE' }); route();
          } }, 'Delete') : null));
      body.append(card);
    }
  }

  // --------------------------------------------------- selections
  async function selections(body) {
    const list = await api(`/collections/${C.id}/selections`);
    const pf = C.settings.proofing;
    body.append(h('div', { class: 'rva-head' },
      h('div', null, h('h2', { class: 'rva-h2' }, 'Selections'),
        h('p', { class: 'rva-muted' }, pf.enabled ? `Proofing is on${pf.limit ? ` · ${pf.limit} included` : ''}${pf.guests ? ' · guests can submit' : ''}.` : 'Proofing is off. Turn it on in Permissions.')),
      link(`/c/${C.id}/permissions`, { class: 'rva-btn' }, 'Proofing settings')));
    if (!list.length) { body.append(h('p', { class: 'rva-muted' }, 'No selections yet. They appear here as soon as someone presses "Senda val".')); return; }
    for (const s of list) {
      const over = pf.limit && s.count > pf.limit;
      const card = h('article', { class: 'rva-sel' },
        h('div', { class: 'rva-sel__head' },
          h('div', null,
            h('b', null, s.name), s.email ? h('a', { href: `mailto:${s.email}`, class: 'rva-muted', style: { marginLeft: '10px' } }, s.email) : null,
            h('div', { class: 'rva-muted', style: { fontSize: '12px', marginTop: '4px' } },
              `${s.count} photographs${over ? ` (${s.count - pf.limit} over package)` : ''} · ${new Date(s.submitted_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${s.versions > 1 ? ` · version ${s.versions}` : ''}`)),
          h('span', { class: `rva-status rva-status--${s.status === 'locked' ? 'published' : 'draft'}` }, s.status === 'locked' ? 'locked' : 'open')),
        s.note ? h('blockquote', { class: 'rva-sel__note' }, s.note) : null,
        h('div', { class: 'rva-sel__strip' }, s.photos.map((p) => h('img', { src: p.thumb, alt: p.filename, title: p.filename, loading: 'lazy' }))),
        h('div', { class: 'rva-sel__actions' },
          h('button', { class: 'rva-btn rva-btn--solid rva-btn--sm', title: 'Lightroom Classic: Library → Filter → Text → Filename → Contains, then paste', onclick: () => copy(s.lightroom) }, 'Copy filenames for Lightroom'),
          h('a', { class: 'rva-btn rva-btn--sm', href: `${BASE}/api/collections/${C.id}/selections/${s.id}/csv` }, 'CSV'),
          h('button', { class: 'rva-btn rva-btn--sm', onclick: async () => {
            await api(`/collections/${C.id}/selections/${s.id}/status`, { method: 'POST', body: { locked: s.status !== 'locked' } });
            toast(s.status === 'locked' ? 'Unlocked: the client can change it again' : 'Locked: the client can no longer change it'); route();
          } }, s.status === 'locked' ? 'Unlock' : 'Lock'),
          h('button', { class: 'rva-btn rva-btn--sm rva-btn--danger', onclick: async () => {
            if (!confirm(`Delete the selection from ${s.name}?`)) return;
            await api(`/collections/${C.id}/selections/${s.id}`, { method: 'DELETE' }); route();
          } }, 'Delete')),
        h('details', null, h('summary', { class: 'rva-muted', style: { fontSize: '12px', cursor: 'pointer' } }, 'Filenames'),
          h('pre', { class: 'rva-sel__files' }, s.photos.map((p) => p.filename).join('\n'))));
      body.append(card);
    }
  }

  // ---------------------------------------------------- analytics
  async function analytics(body) {
    const s = await api(`/collections/${C.id}/stats`);
    const tile = (label, value) => h('div', { class: 'rva-tile' }, h('span', { class: 'rva-label' }, label), h('b', null, String(value)));
    body.append(h('div', { class: 'rva-tiles' },
      tile('Visits', s.visits), tile('Downloads', s.downloads), tile('ZIP downloads', s.zips),
      tile('Shares', s.shares), tile('Guest visits', s.guestVisits || 0), tile('Selections', s.selections || 0), tile('Last visit', s.last ? fmtDate(s.last) : '—'),
      tile('Originals', fmtBytes(s.storage.originals)), tile('Previews', fmtBytes(s.storage.derivatives))));
    const days = s.byDay.slice().reverse();
    const max = Math.max(1, ...days.map((d) => d.n));
    if (days.length) body.append(h('h2', { class: 'rva-h2', style: { marginBottom: '12px' } }, 'Visits per day'),
      h('div', { class: 'rva-bars', role: 'img', 'aria-label': days.map((d) => `${d.d}: ${d.n}`).join(', ') }, days.map((d) => h('i', { style: { height: `${(d.n / max) * 100}%` }, title: `${d.d}: ${d.n}` }))),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--muted)', margin: '6px 0 32px' } }, h('span', null, days[0].d), h('span', null, days[days.length - 1].d)));
    const list = (title, items) => h('div', { style: { marginBottom: '32px' } }, h('h2', { class: 'rva-h2', style: { marginBottom: '12px' } }, title),
      items.length ? h('div', { class: 'rva-top-list' }, items.map((i) => h('figure', null, h('img', { src: i.thumb, alt: '' }), h('figcaption', null, `${i.n} · ${i.filename || ''}`)))) : h('p', { class: 'rva-muted' }, 'Nothing yet.'));
    body.append(list('Most downloaded', s.topDownloads), list('Most favourited', s.topFavourites),
      h('p', { class: 'rva-muted', style: { fontSize: '12px', maxWidth: '640px' } }, 'Counted with an anonymous random cookie per browser. No IP addresses, user agents or third-party trackers are stored.'));
  }

  route().catch((e) => { app.textContent = e.message; });
})();
