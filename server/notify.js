import { Router } from 'express';
import { now, clipText } from './util.js';
import { isBlocked, POST_VISIBLE } from './visibility.js';
import { joinedUser } from './views.js';

export function makeNotifier(ctx) {
  const { db, hub } = ctx;
  const ins = db.prepare('INSERT OR IGNORE INTO notifications(user_id,actor_id,type,post_id,comment_id,created_at) VALUES(?,?,?,?,?,?)');
  const unreadQ = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL');
  const postQ = db.prepare(`SELECT p.id, p.body FROM posts p JOIN users au ON au.id=p.author_id WHERE p.id=@id AND ${POST_VISIBLE}`);
  const commentQ = db.prepare('SELECT body FROM comments WHERE id=?');
  const rowQ = `SELECT n.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name, u.avatar_id AS u_avatar_id
    FROM notifications n JOIN users u ON u.id=n.actor_id`;

  const unread = (userId) => unreadQ.get(userId).n;

  function toView(r, me) {
    let post = null, comment = null;
    if (r.post_id) {
      const p = postQ.get({ id: r.post_id, me });
      if (p) post = { id: p.id, snippet: clipText(p.body.replace(/\s+/g, ' '), 90) || '[ảnh]' };
    }
    if (post && r.comment_id) {
      const c = commentQ.get(r.comment_id);
      if (c) comment = { id: r.comment_id, snippet: clipText(c.body.replace(/\s+/g, ' '), 90) };
    }
    return { id: r.id, type: r.type, actor: joinedUser(r), post, comment, created_at: r.created_at, read: !!r.read_at };
  }

  const api = {
    unread,
    add(userId, actorId, type, postId = null, commentId = null) {
      if (userId === actorId || isBlocked(db, userId, actorId)) return;
      const r = ins.run(userId, actorId, type, postId, commentId, now());
      if (!r.changes) return;
      const row = db.prepare(`${rowQ} WHERE n.id=?`).get(r.lastInsertRowid);
      hub.send(userId, { t: 'notification', notification: toView(row, userId), unread: unread(userId) });
    },
    remove(userId, actorId, type, postId = null, commentId = null) {
      const r = db.prepare('DELETE FROM notifications WHERE user_id=? AND actor_id=? AND type=? AND IFNULL(post_id,0)=? AND IFNULL(comment_id,0)=?')
        .run(userId, actorId, type, postId ?? 0, commentId ?? 0);
      if (r.changes) hub.send(userId, { t: 'counters', notifications: unread(userId) });
    },
    list(me, before, limit = 30) {
      const rows = db.prepare(`${rowQ} WHERE n.user_id=@me AND (@before=0 OR n.id<@before)
        AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=@me AND b.blocked_id=n.actor_id) OR (b.blocker_id=n.actor_id AND b.blocked_id=@me))
        ORDER BY n.id DESC LIMIT @lim`).all({ me, before, lim: limit + 1 });
      const more = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => toView(r, me));
      return { items, next: more ? items[items.length - 1].id : null };
    },
  };

  const r = Router();
  r.get('/api/notifications', (req, res) => {
    const out = api.list(req.user.id, Number(req.query.before) || 0);
    res.json({ ...out, unread: unread(req.user.id) });
  });
  r.post('/api/notifications/read', (req, res) => {
    db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(now(), req.user.id);
    hub.send(req.user.id, { t: 'counters', notifications: 0 });
    res.json({ ok: true });
  });
  api.routes = r;
  return api;
}
