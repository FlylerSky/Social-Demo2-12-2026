import { Router } from 'express';
import { bad, notFound, forbidden, now, cleanText } from './util.js';
import { POST_VISIBLE, BLOCKED, isBlocked, canViewPost } from './visibility.js';
import { avatarUrl, joinedUser } from './views.js';
import { extract } from '../public/js/richtext.js';
import { removeMediaFiles } from './media.js';

const VIS = new Set(['public', 'followers', 'close', 'me']);

const BASE = `SELECT p.*, au.username, au.display_name, au.avatar_id, au.is_private AS author_private,
  (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS like_count,
  (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comment_count,
  (SELECT COUNT(*) FROM posts r WHERE r.repost_of=p.id) AS share_count,
  EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=@me) AS liked
  FROM posts p JOIN users au ON au.id=p.author_id`;

export function postRoutes(ctx) {
  const { db, notifier, previews, config, hub } = ctx;
  const L = config.limits;
  const r = Router();

  // ---------- dựng dữ liệu trả về ----------
  function hydrate(rows, me, nested = false) {
    if (!rows.length) return [];
    const ids = JSON.stringify(rows.map((x) => x.id));
    const imgs = new Map();
    for (const m of db.prepare('SELECT id, post_id, width, height FROM media WHERE post_id IN (SELECT value FROM json_each(?)) ORDER BY position').all(ids)) {
      if (!imgs.has(m.post_id)) imgs.set(m.post_id, []);
      imgs.get(m.post_id).push({ id: m.id, width: m.width, height: m.height, url: `/media/${m.id}`, thumb: `/media/${m.id}?s=t` });
    }
    const pv = previews.cached([...new Set(rows.map((x) => x.preview_url).filter(Boolean))]);
    const origins = new Map();
    if (!nested) {
      const oids = JSON.stringify([...new Set(rows.filter((x) => x.is_repost && x.repost_of).map((x) => x.repost_of))]);
      const orows = db.prepare(`${BASE} WHERE p.id IN (SELECT value FROM json_each(@ids)) AND ${POST_VISIBLE}`).all({ ids: oids, me });
      for (const o of hydrate(orows, me, true)) origins.set(o.id, o);
    }
    return rows.map((x) => ({
      id: x.id,
      author: { id: x.author_id, username: x.username, display_name: x.display_name, avatar: avatarUrl(x.avatar_id) },
      body: x.body, visibility: x.visibility, created_at: x.created_at, edited: !!x.edited_at, edited_at: x.edited_at,
      images: imgs.get(x.id) || [],
      preview: x.preview_url ? pv.get(x.preview_url) || null : null,
      like_count: x.like_count, comment_count: x.comment_count, share_count: x.share_count,
      liked: !!x.liked, mine: x.author_id === me,
      is_repost: !!x.is_repost,
      repost: x.is_repost ? origins.get(x.repost_of) || { unavailable: true } : undefined,
    }));
  }

  function listPage(where, params, me, before, limit = 20) {
    const rows = db.prepare(`${BASE} WHERE ${POST_VISIBLE} AND (@before=0 OR p.id<@before) AND ${where} ORDER BY p.id DESC LIMIT @lim`)
      .all({ ...params, me, before, lim: limit + 1 });
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return { items: hydrate(page, me), next: more ? page[page.length - 1].id : null };
  }

  function visiblePost(id, me) {
    const row = db.prepare(`${BASE} WHERE p.id=@id AND ${POST_VISIBLE}`).get({ id: Number(id) || 0, me });
    if (!row) throw notFound('Bài viết không tồn tại hoặc bạn không có quyền xem');
    return row;
  }

  // ---------- tag / hashtag / link ----------
  function applyText(postId, body, me, oldMentions = []) {
    const ex = extract(body);
    db.prepare('DELETE FROM post_tags WHERE post_id=?').run(postId);
    const ins = db.prepare('INSERT OR IGNORE INTO post_tags(post_id,tag) VALUES(?,?)');
    for (const t of ex.tags) ins.run(postId, t);
    const url = ex.urls[0] ? previews.stripHash(ex.urls[0]) : null;
    db.prepare('UPDATE posts SET preview_url=? WHERE id=?').run(url, postId);
    return { ex, url };
  }

  function notifyMentions(postId, me, mentions, skip = []) {
    for (const name of mentions) {
      if (skip.includes(name)) continue;
      const u = db.prepare('SELECT id FROM users WHERE username=?').get(name);
      // chỉ báo cho người thực sự xem được bài, kẻo lộ nội dung riêng tư; người chặn nhau cũng không được báo
      if (u && u.id !== me && !isBlocked(db, me, u.id) && canViewPost(db, postId, u.id)) notifier.add(u.id, me, 'mention', postId);
    }
  }

  const withTimeout = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(res, ms))]);

  // ---------- đăng bài ----------
  r.post('/api/posts', async (req, res) => {
    const me = req.user.id;
    ctx.limit(`post:${me}`, 60, 3600000);
    const b = req.body || {};
    if (b.visibility !== undefined && !VIS.has(b.visibility)) throw bad('Chế độ xem không hợp lệ');
    const visibility = b.visibility || 'public';
    const body = cleanText(b.body, L.postChars, { label: 'Bài viết' });
    const imageIds = [...new Set((Array.isArray(b.images) ? b.images : []).map(String))];
    if (imageIds.length > L.images) throw bad(`Tối đa ${L.images} ảnh mỗi bài`);

    let repostOf = null;
    if (b.repost_of) {
      let o = visiblePost(b.repost_of, me);
      if (o.is_repost) { if (!o.repost_of) throw bad('Bài gốc không còn'); o = visiblePost(o.repost_of, me); }
      if (o.visibility !== 'public' || o.author_private) throw bad('Chỉ chia sẻ lại được bài công khai');
      if (imageIds.length) throw bad('Bài chia sẻ lại không đính kèm ảnh');
      repostOf = o.id;
    }
    if (!body && !imageIds.length && !repostOf) throw bad('Bài viết đang trống');
    if (imageIds.length) {
      const ok = db.prepare("SELECT COUNT(*) n FROM media WHERE kind='post' AND owner_id=@me AND post_id IS NULL AND id IN (SELECT value FROM json_each(@ids))")
        .get({ me, ids: JSON.stringify(imageIds) }).n;
      if (ok !== imageIds.length) throw bad('Có ảnh không hợp lệ hoặc đã được dùng, hãy tải lại ảnh');
    }

    let postId, info;
    db.transaction(() => {
      postId = Number(db.prepare('INSERT INTO posts(author_id,body,visibility,is_repost,repost_of,created_at) VALUES(?,?,?,?,?,?)')
        .run(me, body, visibility, repostOf ? 1 : 0, repostOf, now()).lastInsertRowid);
      const up = db.prepare('UPDATE media SET post_id=?, position=? WHERE id=?');
      imageIds.forEach((id, i) => up.run(postId, i, id));
      info = applyText(postId, body, me);
    })();
    notifyMentions(postId, me, info.ex.mentions);
    if (info.url) await withTimeout(previews.resolve(info.url).catch(() => null), 4500); // chờ ngắn để bài hiện luôn khung xem trước
    res.status(201).json({ post: hydrate([db.prepare(`${BASE} WHERE p.id=@id`).get({ id: postId, me })], me)[0] });
  });

  r.get('/api/posts/:id', (req, res) => {
    res.json({ post: hydrate([visiblePost(req.params.id, req.user.id)], req.user.id)[0] });
  });

  // ---------- sửa / đổi chế độ xem / xóa ----------
  r.patch('/api/posts/:id', async (req, res) => {
    const me = req.user.id;
    const p = db.prepare('SELECT * FROM posts WHERE id=?').get(Number(req.params.id) || 0);
    if (!p || p.author_id !== me) throw notFound('Bài viết không tồn tại');
    const b = req.body || {};
    let { body, visibility, edited_at: editedAt } = p;
    let changedBody = false;
    if (b.visibility !== undefined) {
      if (!VIS.has(b.visibility)) throw bad('Chế độ xem không hợp lệ');
      visibility = b.visibility; // có hiệu lực ngay: mọi truy vấn đọc đều kiểm tra lại quyền
    }
    if (b.body !== undefined) {
      body = cleanText(b.body, L.postChars, { label: 'Bài viết' });
      const hasImg = db.prepare('SELECT 1 FROM media WHERE post_id=?').get(p.id);
      if (!body && !hasImg && !p.is_repost) throw bad('Bài viết đang trống');
      changedBody = body !== p.body;
      if (changedBody) editedAt = now();
    }
    let url = p.preview_url;
    const before = extract(p.body).mentions;
    db.transaction(() => {
      db.prepare('UPDATE posts SET body=?, visibility=?, edited_at=? WHERE id=?').run(body, visibility, editedAt, p.id);
      if (changedBody) url = applyText(p.id, body, me).url;
    })();
    if (changedBody) {
      notifyMentions(p.id, me, extract(body).mentions, before);
      if (url) await withTimeout(previews.resolve(url).catch(() => null), 4500);
    }
    res.json({ post: hydrate([db.prepare(`${BASE} WHERE p.id=@id`).get({ id: p.id, me })], me)[0] });
  });

  r.delete('/api/posts/:id', (req, res) => {
    const id = Number(req.params.id) || 0;
    const p = db.prepare('SELECT author_id FROM posts WHERE id=?').get(id);
    if (!p || p.author_id !== req.user.id) throw notFound('Bài viết không tồn tại');
    const media = db.prepare('SELECT id FROM media WHERE post_id=?').all(id).map((m) => m.id);
    db.prepare('DELETE FROM posts WHERE id=?').run(id); // bình luận, lượt thích, thông báo xóa theo; bài chia sẻ lại thành "bài gốc không còn"
    removeMediaFiles(config, media);
    res.json({ ok: true });
  });

  // ---------- thích ----------
  const likeState = (id, me) => ({
    liked: !!db.prepare('SELECT 1 FROM likes WHERE post_id=? AND user_id=?').get(id, me),
    like_count: db.prepare('SELECT COUNT(*) n FROM likes WHERE post_id=?').get(id).n,
  });
  r.post('/api/posts/:id/like', (req, res) => {
    const me = req.user.id;
    const p = visiblePost(req.params.id, me);
    ctx.limit(`like:${me}`, 600, 3600000);
    if (db.prepare('INSERT OR IGNORE INTO likes(post_id,user_id,created_at) VALUES(?,?,?)').run(p.id, me, now()).changes) notifier.add(p.author_id, me, 'like', p.id);
    res.json(likeState(p.id, me));
  });
  r.delete('/api/posts/:id/like', (req, res) => {
    const me = req.user.id;
    const p = visiblePost(req.params.id, me);
    db.prepare('DELETE FROM likes WHERE post_id=? AND user_id=?').run(p.id, me);
    notifier.remove(p.author_id, me, 'like', p.id);
    res.json(likeState(p.id, me));
  });

  // ---------- bình luận ----------
  const commentView = (c, me, postAuthor) => ({
    id: c.id, post_id: c.post_id, parent_id: c.parent_id, body: c.body, created_at: c.created_at,
    author: joinedUser(c), mine: c.author_id === me, can_delete: c.author_id === me || postAuthor === me,
  });
  const CSEL = `SELECT c.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name, u.avatar_id AS u_avatar_id
    FROM comments c JOIN users u ON u.id=c.author_id`;

  r.get('/api/posts/:id/comments', (req, res) => {
    const me = req.user.id;
    const p = visiblePost(req.params.id, me);
    const after = Number(req.query.after) || 0, lim = 20;
    const tops = db.prepare(`${CSEL} WHERE c.post_id=@pid AND c.parent_id IS NULL AND c.id>@after AND NOT ${BLOCKED('@me', 'c.author_id')} ORDER BY c.id LIMIT @lim`)
      .all({ pid: p.id, after, me, lim: lim + 1 });
    const more = tops.length > lim;
    const page = tops.slice(0, lim);
    const replies = db.prepare(`${CSEL} WHERE c.parent_id IN (SELECT value FROM json_each(@ids)) AND NOT ${BLOCKED('@me', 'c.author_id')} ORDER BY c.id`)
      .all({ ids: JSON.stringify(page.map((c) => c.id)), me });
    const by = new Map();
    for (const x of replies) { if (!by.has(x.parent_id)) by.set(x.parent_id, []); by.get(x.parent_id).push(commentView(x, me, p.author_id)); }
    res.json({
      items: page.map((c) => ({ ...commentView(c, me, p.author_id), replies: by.get(c.id) || [] })),
      next: more ? page[page.length - 1].id : null,
    });
  });

  r.post('/api/posts/:id/comments', (req, res) => {
    const me = req.user.id;
    const p = visiblePost(req.params.id, me);
    ctx.limit(`comment:${me}`, 120, 3600000);
    const body = cleanText(req.body?.body, L.commentChars, { required: true, label: 'Bình luận' });
    let parentId = null, replyTo = null;
    if (req.body?.parent_id) {
      const par = db.prepare('SELECT * FROM comments WHERE id=? AND post_id=?').get(Number(req.body.parent_id) || 0, p.id);
      if (!par || isBlocked(db, me, par.author_id)) throw notFound('Bình luận không tồn tại');
      parentId = par.parent_id ?? par.id; // chỉ 2 cấp: trả lời một câu trả lời thì gắn vào bình luận gốc
      replyTo = par.author_id;
    }
    const id = Number(db.prepare('INSERT INTO comments(post_id,author_id,parent_id,body,created_at) VALUES(?,?,?,?,?)').run(p.id, me, parentId, body, now()).lastInsertRowid);
    if (replyTo) notifier.add(replyTo, me, 'reply', p.id, id);
    if (p.author_id !== replyTo) notifier.add(p.author_id, me, 'comment', p.id, id);
    for (const name of extract(body).mentions) {
      const u = db.prepare('SELECT id FROM users WHERE username=?').get(name);
      if (u && u.id !== me && u.id !== replyTo && u.id !== p.author_id && canViewPost(db, p.id, u.id)) notifier.add(u.id, me, 'mention', p.id, id);
    }
    const row = db.prepare(`${CSEL} WHERE c.id=?`).get(id);
    res.status(201).json({ comment: { ...commentView(row, me, p.author_id), replies: [] } });
  });

  r.delete('/api/comments/:id', (req, res) => {
    const me = req.user.id;
    const c = db.prepare('SELECT c.id, c.author_id, p.author_id AS post_author FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=?').get(Number(req.params.id) || 0);
    if (!c) throw notFound('Bình luận không tồn tại');
    if (c.author_id !== me && c.post_author !== me) throw forbidden('Bạn không thể xóa bình luận này');
    db.prepare('DELETE FROM comments WHERE id=?').run(c.id);
    res.json({ ok: true });
  });

  // ---------- bảng tin, trang cá nhân, hashtag ----------
  r.get('/api/feed', (req, res) => {
    const me = req.user.id;
    res.json(listPage(`(p.author_id=@me OR p.author_id IN (SELECT followee_id FROM follows WHERE follower_id=@me AND status='accepted'))`, {}, me, Number(req.query.before) || 0));
  });

  r.get('/api/users/:username/posts', (req, res) => {
    const me = req.user.id;
    const u = db.prepare('SELECT id FROM users WHERE username=?').get(String(req.params.username).slice(0, 40));
    if (!u || (u.id !== me && isBlocked(db, me, u.id))) throw notFound('Không tìm thấy người dùng');
    res.json(listPage('p.author_id=@a', { a: u.id }, me, Number(req.query.before) || 0));
  });

  r.get('/api/hashtags/:tag/posts', (req, res) => {
    const tag = String(req.params.tag).slice(0, 60).toLowerCase();
    res.json({ tag, ...listPage('p.id IN (SELECT post_id FROM post_tags WHERE tag=@tag)', { tag }, req.user.id, Number(req.query.before) || 0) });
  });

  return r;
}
