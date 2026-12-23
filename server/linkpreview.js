// Khung xem trước link (tiêu đề + ảnh) do SERVER lấy, nên phải chống SSRF:
// chỉ http/https cổng 80/443, mọi địa chỉ IP đích phải là IP công cộng (kiểm tra ngay lúc kết nối nên DNS-rebinding
// vô tác dụng), giới hạn chuyển hướng/dung lượng/thời gian. Ảnh preview được tải về và mã hóa lại như ảnh thường,
// nên người xem không bao giờ kết nối trực tiếp tới trang lạ (không lộ IP, không bị theo dõi).
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { Router } from 'express';
import { bad, now } from './util.js';
import { saveImage } from './media.js';

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['2001::', 32], ['2002::', 16], ['64:ff9b::', 96], ['100::', 64]]) blocked.addSubnet(a, p, 'ipv6');

export function isPublicIp(ip) {
  const fam = net.isIP(ip);
  if (!fam) return false;
  if (fam === 6) {
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (m) return isPublicIp(m[1]);
  }
  return !blocked.check(ip, fam === 4 ? 'ipv4' : 'ipv6');
}

const UA = 'Mozilla/5.0 (compatible; TwelveLinkPreview/0.1)';

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => {
    const l = e.toLowerCase();
    if (l === 'amp') return '&'; if (l === 'lt') return '<'; if (l === 'gt') return '>';
    if (l === 'quot') return '"'; if (l === 'apos') return "'"; if (l === 'nbsp') return ' ';
    const n = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    try { return String.fromCodePoint(n); } catch { return ''; }
  });
}
const tidy = (s, n) => decodeEntities(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

export function parseHtmlMeta(html, baseUrl) {
  const head = html.slice(0, 400000);
  const metas = {};
  for (const m of head.matchAll(/<meta\s+([^>]*?)\/?>/gi)) {
    const attrs = {};
    for (const a of m[1].matchAll(/([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4];
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content !== undefined && !(key in metas)) metas[key] = attrs.content;
  }
  const t = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const host = new URL(baseUrl).hostname.replace(/^www\./, '');
  const title = tidy(metas['og:title'] || metas['twitter:title'] || (t && t[1]), 200);
  const description = tidy(metas['og:description'] || metas['twitter:description'] || metas.description, 300);
  const site = tidy(metas['og:site_name'], 80) || host;
  let image = null;
  const imgRaw = metas['og:image'] || metas['og:image:url'] || metas['twitter:image'] || metas['twitter:image:src'];
  if (imgRaw) { try { const u = new URL(decodeEntities(imgRaw).trim(), baseUrl); if (/^https?:$/.test(u.protocol)) image = u.href; } catch {} }
  return { title, description, site, image };
}

export function makeLinkPreview(ctx) {
  const { db, config } = ctx;
  const allowPrivate = !!config.allowPrivateFetch; // chỉ dùng trong test tự động

  function guardedLookup(hostname, options, cb) {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!addrs.length || (!allowPrivate && !addrs.every((a) => isPublicIp(a.address)))) return cb(new Error('Địa chỉ không được phép'));
      if (options && options.all) cb(null, addrs); else cb(null, addrs[0].address, addrs[0].family);
    });
  }

  function once(u, { maxBytes, accept, timeoutMs, truncate }) {
    return new Promise((resolve, reject) => {
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return reject(new Error('url'));
      if (u.port && !['80', '443'].includes(u.port) && !allowPrivate) return reject(new Error('port'));
      const bare = u.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(bare) && !allowPrivate && !isPublicIp(bare)) return reject(new Error('ip'));
      const req = (u.protocol === 'https:' ? https : http).request(u, {
        method: 'GET', lookup: guardedLookup, agent: false,
        headers: { 'User-Agent': UA, Accept: accept, 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'vi,en;q=0.8' },
      }, (res) => {
        const status = res.statusCode;
        if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u) }); }
        if (status !== 200) { res.resume(); return reject(new Error('status ' + status)); }
        let stream = res;
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        else if (enc && enc !== 'identity') { res.resume(); return reject(new Error('encoding')); }
        const chunks = []; let size = 0, done = false;
        const finish = (err) => { if (done) return; done = true; req.destroy(); err ? reject(err) : resolve({ body: Buffer.concat(chunks), headers: res.headers, url: u }); };
        stream.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) { if (truncate) { chunks.push(c.subarray(0, c.length - (size - maxBytes))); return finish(); } return finish(new Error('too big')); }
          chunks.push(c);
        });
        stream.on('end', () => finish());
        stream.on('error', finish);
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end();
    });
  }

  async function get(url, opts) {
    const deadline = Date.now() + opts.timeoutMs;
    let u = new URL(url);
    for (let i = 0; i <= 3; i++) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('timeout');
      const r = await once(u, { ...opts, timeoutMs: left });
      if (r.redirect) { u = r.redirect; continue; }
      return r;
    }
    throw new Error('redirects');
  }

  const inflight = new Map();
  const view = (r) => (r && r.ok ? { url: r.url, title: r.title, description: r.description, site: r.site, image: r.image_id ? `/media/${r.image_id}` : null } : null);
  const stripHash = (s) => { const u = new URL(s); u.hash = ''; return u.href; };

  async function fetchFresh(url) {
    const row = { url, ok: 0, title: null, description: null, site: null, image_id: null, fetched_at: now() };
    try {
      const r = await get(url, { maxBytes: 600000, accept: 'text/html,application/xhtml+xml', timeoutMs: 6000, truncate: true });
      if (!/html|xml/i.test(String(r.headers['content-type'] || ''))) throw new Error('not html');
      const ct = /charset=([\w-]+)/i.exec(String(r.headers['content-type'] || ''));
      let html;
      try { html = new TextDecoder(ct ? ct[1] : 'utf-8').decode(r.body); } catch { html = r.body.toString('utf8'); }
      const meta = parseHtmlMeta(html, r.url.href);
      if (meta.title || meta.description || meta.image) {
        Object.assign(row, { ok: 1, title: meta.title || null, description: meta.description || null, site: meta.site });
        if (meta.image) {
          try {
            const img = await get(meta.image, { maxBytes: 6 * 1024 * 1024, accept: 'image/*', timeoutMs: 6000 });
            row.image_id = (await saveImage(ctx, { ownerId: null, kind: 'preview', buf: img.body, max: 800 })).id;
          } catch { /* không có ảnh thì thôi */ }
        }
      }
    } catch (e) { if (process.env.TW_DEBUG) console.error('[preview]', url, e.message); /* ok=0: nhớ là link này không lấy được, đỡ gọi lại liên tục */ }
    db.prepare(`INSERT INTO link_previews(url,ok,title,description,site,image_id,fetched_at) VALUES(@url,@ok,@title,@description,@site,@image_id,@fetched_at)
      ON CONFLICT(url) DO UPDATE SET ok=@ok,title=@title,description=@description,site=@site,image_id=@image_id,fetched_at=@fetched_at`).run(row);
    return row;
  }

  async function resolve(rawUrl) {
    let url;
    try { url = stripHash(rawUrl); } catch { return null; }
    if (url.length > 2000) return null;
    const c = db.prepare('SELECT * FROM link_previews WHERE url=?').get(url);
    if (c && now() - c.fetched_at < (c.ok ? 7 * 86400000 : 600000)) return view(c);
    if (!inflight.has(url)) inflight.set(url, fetchFresh(url).finally(() => inflight.delete(url)));
    return view(await inflight.get(url));
  }

  // Lấy cache cho một loạt URL (dùng khi dựng danh sách bài)
  function cached(urls) {
    const map = new Map();
    if (!urls.length) return map;
    const rows = db.prepare(`SELECT * FROM link_previews WHERE ok=1 AND url IN (${urls.map(() => '?').join(',')})`).all(...urls);
    for (const r of rows) map.set(r.url, view(r));
    return map;
  }

  const router = Router();
  router.get('/api/link-preview', async (req, res) => {
    ctx.limit(`lp:${req.user.id}`, 40, 60000);
    const url = String(req.query.url || '');
    if (!/^https?:\/\//i.test(url)) throw bad('Link không hợp lệ');
    res.json({ preview: await resolve(url) });
  });

  return { resolve, cached, stripHash, router, parseHtmlMeta };
}
