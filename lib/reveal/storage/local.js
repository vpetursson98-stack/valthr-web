'use strict';
// Local-disk storage for development and for small single-volume deployments.
// Files live outside the static web root and are only ever reached through
// signed, expiring URLs handled by this module's routes.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const config = require('../config');
const { sign, verify } = require('../security');

const base = path.join(config.dataDir, 'objects');
fs.mkdirSync(base, { recursive: true });

function fullPath(key) {
  const p = path.normalize(path.join(base, key));
  if (!p.startsWith(base + path.sep)) throw new Error('Invalid key');
  return p;
}

module.exports = {
  name: 'local',
  supportsMultipart: false,

  async put(key, buffer, contentType) {
    const p = fullPath(key);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, buffer);
    return { key, bytes: buffer.length, contentType };
  },
  async get(key) {
    return fsp.readFile(fullPath(key));
  },
  stream(key) {
    return fs.createReadStream(fullPath(key));
  },
  async head(key) {
    try {
      const s = await fsp.stat(fullPath(key));
      return { bytes: s.size };
    } catch { return null; }
  },
  async remove(key) {
    await fsp.rm(fullPath(key), { force: true });
  },
  // [{ key, bytes }] for every object under prefix.
  async list(prefix) {
    const root = fullPath(prefix.replace(/\/$/, '') + '/x').replace(/\/x$/, '');
    const out = [];
    const walk = async (dir) => {
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else out.push({ key: path.relative(base, p).split(path.sep).join('/'), bytes: (await fsp.stat(p)).size });
      }
    };
    await walk(root);
    return out;
  },
  async removePrefix(prefix) {
    await fsp.rm(fullPath(prefix.replace(/\/$/, '') + '/x').replace(/\/x$/, ''), { recursive: true, force: true });
  },

  // Signed URL for the browser to PUT an upload straight to <base>/store.
  async uploadUrl(key, contentType) {
    const t = sign({ k: key, op: 'put', ct: contentType, exp: Date.now() + 1000 * 60 * 60 }, 'store');
    return `${config.base}/store/put?t=${encodeURIComponent(t)}`;
  },
  // Signed, expiring read URL. Expiry is rounded to a window so the URL stays
  // identical for a while, which lets the browser cache the image.
  async readUrl(key, { ttl = config.signedUrlTtl, filename } = {}) {
    const window = ttl * 1000;
    const exp = Math.ceil((Date.now() + window) / window) * window;
    const t = sign({ k: key, op: 'get', exp, fn: filename || undefined }, 'store');
    return `${config.base}/store/get?t=${encodeURIComponent(t)}`;
  },

  // Express handlers backing the signed URLs above.
  mount(app) {
    app.put(`${config.base}/store/put`, async (req, res) => {
      const p = verify(req.query.t, 'store');
      if (!p || p.op !== 'put') return res.status(403).end();
      try {
        const dest = fullPath(p.k);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        const tmp = dest + '.part';
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(tmp);
          req.pipe(out);
          out.on('finish', resolve);
          out.on('error', reject);
          req.on('error', reject);
        });
        await fsp.rename(tmp, dest);
        res.setHeader('ETag', '"local"');
        res.status(200).end();
      } catch (e) {
        console.error('[reveal] local put failed', e);
        res.status(500).end();
      }
    });
    app.get(`${config.base}/store/get`, async (req, res) => {
      const p = verify(req.query.t, 'store');
      if (!p || p.op !== 'get') return res.status(403).end();
      let s;
      try { s = await fsp.stat(fullPath(p.k)); } catch { return res.status(404).end(); }
      const remaining = Math.max(0, Math.floor((p.exp - Date.now()) / 1000));
      res.setHeader('Cache-Control', `private, max-age=${remaining}`);
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (p.fn) res.attachment(p.fn);
      res.type(path.extname(p.k) || 'application/octet-stream');
      res.setHeader('Content-Length', s.size);
      fs.createReadStream(fullPath(p.k)).pipe(res);
    });
  },
};
