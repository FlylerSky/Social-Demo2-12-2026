// Ảnh: mọi ảnh upload đều được GIẢI MÃ rồi MÃ HÓA LẠI (sharp) nên toàn bộ metadata (EXIF GPS, tên máy,
// thời gian chụp, ICC...) bị loại bỏ; tên file là chuỗi ngẫu nhiên. Ảnh được phục vụ qua đường dẫn có kiểm tra quyền.
import fs from 'node:fs';
import path from 'node:path';
import { Router, raw } from 'express';
import sharp from 'sharp';
import { bad, notFound, randHex, now } from './util.js';
import { canViewPost } from './visibility.js';

const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);
const ID_RE = /^[0-9a-f]{32}$/;

export const mediaFile = (config, id, thumb = false) =>
  path.join(config.dataDir, 'media', id.slice(0, 2), thumb ? `${id}_t.webp` : `${id}.webp`);

export async function processImage(buf, { square = 0, max = 1600, thumb = 640 } = {}) {
  let meta;
  try { meta = await sharp(buf, { limitInputPixels: 60e6 }).metadata(); } catch { throw bad('Không đọc được ảnh này'); }
  if (!FORMATS.has(meta.format)) throw bad('Chỉ nhận ảnh JPEG, PNG, WebP, GIF hoặc AVIF');
  try {
    let p = sharp(buf, { limitInputPixels: 60e6, failOn: 'error' }).rotate(); // xoay đúng chiều theo EXIF rồi bỏ EXIF
    p = square ? p.resize(square, square, { fit: 'cover' }) : p.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
    const { data, info } = await p.webp({ quality: 82 }).toBuffer({ resolveWithObject: true }); // mặc định: không giữ metadata
    const small = await sharp(data).resize({ width: thumb, height: thumb, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    return { full: data, thumb: small, width: info.width, height: info.height };
  } catch (e) { if (e.status) throw e; throw bad('Ảnh bị lỗi hoặc không hỗ trợ'); }
}

async function writeAtomic(file, buf) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randHex(4)}.tmp`;
  await fs.promises.writeFile(tmp, buf);
  await fs.promises.rename(tmp, file);
}

export async function saveImage(ctx, { ownerId, kind, buf, square = 0, max }) {
  const img = await processImage(buf, { square, max });
  const id = randHex(16);
  await writeAtomic(mediaFile(ctx.config, id), img.full);
  await writeAtomic(mediaFile(ctx.config, id, true), img.thumb);
  ctx.db.prepare('INSERT INTO media(id,owner_id,kind,post_id,position,width,height,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, ownerId, kind, null, 0, img.width, img.height, now());
  return { id, width: img.width, height: img.height };
}

export function removeMediaFiles(config, ids) {
  for (const id of ids) {
    if (!ID_RE.test(id)) continue;
    for (const t of [false, true]) fs.promises.unlink(mediaFile(config, id, t)).catch(() => {});
  }
}

export function cleanupOrphans(ctx) {
  const rows = ctx.db.prepare("SELECT id FROM media WHERE kind='post' AND post_id IS NULL AND created_at<?").all(now() - 86400000);
  if (!rows.length) return;
  ctx.db.prepare("DELETE FROM media WHERE kind='post' AND post_id IS NULL AND created_at<?").run(now() - 86400000);
  removeMediaFiles(ctx.config, rows.map((r) => r.id));
}

export function mediaRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  // Upload 1 ảnh (body là dữ liệu ảnh thô). Ảnh chưa gắn vào bài chỉ chủ ảnh thấy và bị dọn sau 24h.
  r.post('/api/media', raw({ type: 'image/*', limit: config.limits.uploadBytes }), async (req, res) => {
    ctx.limit(`upload:${req.user.id}`, 80, 3600000);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Thiếu dữ liệu ảnh');
    const pending = db.prepare("SELECT COUNT(*) n FROM media WHERE owner_id=? AND kind='post' AND post_id IS NULL").get(req.user.id).n;
    if (pending >= 20) throw bad('Có quá nhiều ảnh chưa đăng, hãy đăng bài hoặc đợi ít phút');
    const m = await saveImage(ctx, { ownerId: req.user.id, kind: 'post', buf: req.body });
    res.status(201).json({ id: m.id, width: m.width, height: m.height, url: `/media/${m.id}`, thumb: `/media/${m.id}?s=t` });
  });

  r.get('/media/:id', (req, res) => {
    const id = req.params.id;
    if (!ID_RE.test(id)) throw notFound();
    const m = db.prepare('SELECT * FROM media WHERE id=?').get(id);
    if (!m) throw notFound();
    if (m.kind === 'post') {
      const ok = m.post_id == null ? m.owner_id === req.user.id : canViewPost(db, m.post_id, req.user.id);
      if (!ok) throw notFound(); // không phân biệt "không có" với "không được xem"
    }
    const thumb = req.query.s === 't';
    const etag = `"${id}${thumb ? 't' : ''}"`;
    res.set({ ETag: etag, 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'image/webp',
      // ảnh bài viết luôn hỏi lại server (để thu hồi quyền xem có hiệu lực ngay); avatar/preview đổi id khi đổi ảnh nên cache lâu được
      'Cache-Control': m.kind === 'post' ? 'private, no-cache' : 'private, max-age=86400' });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    const stream = fs.createReadStream(mediaFile(config, id, thumb));
    stream.on('error', () => { if (!res.headersSent) res.status(404).end(); else res.destroy(); });
    stream.pipe(res);
  });
  return r;
}
