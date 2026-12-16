'use strict';
// Automatic design suggestions. Plain heuristics, no ML: they produce a
// sensible draft that the photographer then overrides.

// Pick N reveal frames spread across the collection, alternating orientation
// so the sequence has rhythm (wide, tall, wide...).
function pickRevealFrames(photos, n = 7) {
  const ready = photos.filter((p) => p.status === 'ready');
  if (ready.length <= n) return ready.map((p) => p.id);
  const land = ready.filter((p) => p.orientation !== 'portrait');
  const port = ready.filter((p) => p.orientation === 'portrait');
  const spread = (arr, k) => {
    if (!arr.length || k <= 0) return [];
    const out = [];
    for (let i = 0; i < k; i++) out.push(arr[Math.floor(((i + 0.5) * arr.length) / k)]);
    return [...new Set(out)];
  };
  const wantPort = Math.min(port.length, Math.floor(n / 3));
  const L = spread(land, n - wantPort);
  const P = spread(port, wantPort);
  const seq = [];
  while (L.length || P.length) {
    if (L.length) seq.push(L.shift());
    if (L.length) seq.push(L.shift());
    if (P.length) seq.push(P.shift());
  }
  return seq.slice(0, n).map((p) => p.id);
}

function pickCover(photos) {
  const ready = photos.filter((p) => p.status === 'ready');
  return (ready.find((p) => p.orientation === 'landscape') || ready[0] || {}).id || null;
}

// Story layout: a list of blocks. Each block is a composition type and the
// photo ids it holds. The client renders these as editorial spreads.
//   full     – one landscape, full bleed
//   portrait – one portrait, centred with large margin
//   pair     – two portraits side by side
//   offset   – one landscape + one portrait, asymmetric
//   trio     – three images, editorial grid
//   quote    – text interlude (category / chapter title)
function suggestStory(photos, { categories = [], chapters = false } = {}) {
  const ready = photos.filter((p) => p.status === 'ready');
  const groups = [];
  if (chapters || categories.length) {
    const byCat = new Map();
    for (const p of ready) {
      const k = p.category || '';
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k).push(p);
    }
    const order = [...categories, ''];
    for (const k of order) if (byCat.has(k)) groups.push({ title: k, photos: byCat.get(k) });
    for (const [k, v] of byCat) if (!order.includes(k)) groups.push({ title: k, photos: v });
  } else {
    groups.push({ title: '', photos: ready });
  }

  const blocks = [];
  for (const g of groups) {
    if (g.title) blocks.push({ type: 'quote', text: g.title });
    const queue = [...g.photos];
    let i = 0;
    while (queue.length) {
      const a = queue[0];
      const pattern = i % 5;
      i++;
      if (a.orientation === 'portrait') {
        const nextP = queue.findIndex((p, j) => j > 0 && p.orientation === 'portrait');
        if (nextP > 0 && pattern % 2 === 0) {
          const b = queue.splice(nextP, 1)[0];
          queue.shift();
          blocks.push({ type: 'pair', ids: [a.id, b.id] });
        } else {
          queue.shift();
          const nextL = queue.findIndex((p) => p.orientation !== 'portrait');
          if (nextL >= 0 && pattern === 3) {
            const b = queue.splice(nextL, 1)[0];
            blocks.push({ type: 'offset', ids: [b.id, a.id], flip: blocks.length % 2 === 0 });
          } else {
            blocks.push({ type: 'portrait', ids: [a.id] });
          }
        }
      } else if (pattern === 2 && queue.length >= 3) {
        blocks.push({ type: 'trio', ids: queue.splice(0, 3).map((p) => p.id) });
      } else {
        queue.shift();
        blocks.push({ type: 'full', ids: [a.id] });
      }
    }
  }
  return blocks;
}

module.exports = { pickRevealFrames, pickCover, suggestStory };
