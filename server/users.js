import { Router } from 'express';
import { bad, notFound, now, fold, likeEscape } from './util.js';
import { BLOCKED, POST_VISIBLE, isBlocked } from './visibility.js';
import { userView, avatarUrl } from './views.js';

export function userRoutes(ctx) {
  const { db, hub, notifier } = ctx;
  const r = Router();

  // Người bị chặn (cả hai chiều) được coi như KHÔNG TỒN TẠI: trả 404 giống hệt tài khoản không có thật.
  function findUser(username, me) {
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username).slice(0, 40));
    if (!u || (u.id !== me && isBlocked(db, me, u.id))) throw notFound('Không tìm thấy người dùng');
    return u;
  }
  const canSeeContent = (u, me, status) => u.id === me || !u.is_private || status === 'accepted';

  r.get('/api/users/:username', (req, res) => {
    const me = req.user.id;
    const u = findUser(req.params.username, me);
    const mine = db.prepare('SELECT status FROM follows WHERE follower_id=? AND followee_id=?').get(me, u.id);
    const followsMe = !!db.prepare("SELECT 1 FROM follows WHERE follower_id=? AND followee_id=? AND status='accepted'").get(u.id, me);
    const close = !!db.prepare('SELECT 1 FROM close_friends WHERE owner_id=? AND friend_id=?').get(me, u.id);
    const locked = !canSeeContent(u, me, mine?.status);
    const cnt = (sql, ...a) => db.prepare(sql).get(...a).n;
    res.json({
      user: { ...userView(u), bio: u.bio, created_at: u.created_at },
      is_me: u.id === me,
      locked,
      relation: { following: mine?.status || 'none', follows_me: followsMe, close_friend: close },
      counts: {
        followers: cnt("SELECT COUNT(*) n FROM follows WHERE followee_id=? AND status='accepted'", u.id),
        following: cnt("SELECT COUNT(*) n FROM follows WHERE follower_id=? AND status='accepted'", u.id),
        posts: locked ? null : db.prepare(`SELECT COUNT(*) n FROM posts p JOIN users au ON au.id=p.author_id WHERE p.author_id=@a AND ${POST_VISIBLE}`).get({ a: u.id, me }).n,
      },
    });
  });

  function listFollows(kind) {
    return (req, res) => {
      const me = req.user.id;
      const u = findUser(req.params.username, me);
      const mine = db.prepare('SELECT status FROM follows WHERE follower_id=? AND followee_id=?').get(me, u.id);
      if (!canSeeContent(u, me, mine?.status)) return res.json({ locked: true, items: [], next: null });
      const [self, other] = kind === 'followers' ? ['followee_id', 'follower_id'] : ['follower_id', 'followee_id'];
      const lim = 40, before = Number(req.query.before) || 0;
      const rows = db.prepare(`SELECT f.id AS fid, x.* FROM follows f JOIN users x ON x.id=f.${other}
        WHERE f.${self}=@t AND f.status='accepted' AND (@before=0 OR f.id<@before) AND NOT ${BLOCKED('@me', 'x.id')}
        ORDER BY f.id DESC LIMIT @lim`).all({ t: u.id, me, before, lim: lim + 1 });
      const more = rows.length > lim;
      const items = rows.slice(0, lim);
      res.json({ locked: false, items: items.map(userView), next: more ? items[items.length - 1].fid : null });
    };
  }
  r.get('/api/users/:username/followers', listFollows('followers'));
  r.get('/api/users/:username/following', listFollows('following'));

  // ---------- Theo dõi ----------
  r.post('/api/users/:username/follow', (req, res) => {
    const me = req.user.id;
    ctx.limit(`follow:${me}`, 120, 3600000);
    const u = findUser(req.params.username, me);
    if (u.id === me) throw bad('Bạn không thể tự theo dõi mình');
    const ex = db.prepare('SELECT status FROM follows WHERE follower_id=? AND followee_id=?').get(me, u.id);
    if (ex) return res.json({ status: ex.status });
    const status = u.is_private ? 'pending' : 'accepted';
    db.prepare('INSERT INTO follows(follower_id,followee_id,status,created_at) VALUES(?,?,?,?)').run(me, u.id, status, now());
    notifier.add(u.id, me, status === 'pending' ? 'follow_request' : 'follow');
    res.json({ status });
  });

  r.delete('/api/users/:username/follow', (req, res) => { // bỏ theo dõi HOẶC hủy yêu cầu đã gửi
    const me = req.user.id;
    const u = findUser(req.params.username, me);
    db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(me, u.id);
    notifier.remove(u.id, me, 'follow');
    notifier.remove(u.id, me, 'follow_request');
    res.json({ status: 'none' });
  });

  r.delete('/api/me/followers/:id', (req, res) => { // xóa một người khỏi danh sách người theo dõi tôi
    const f = Number(req.params.id);
    db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(f, req.user.id);
    notifier.remove(req.user.id, f, 'follow');
    res.json({ ok: true });
  });

  r.get('/api/follow-requests', (req, res) => {
    const rows = db.prepare(`SELECT u.* FROM follows f JOIN users u ON u.id=f.follower_id
      WHERE f.followee_id=@me AND f.status='pending' AND NOT ${BLOCKED('@me', 'u.id')} ORDER BY f.id DESC LIMIT 100`).all({ me: req.user.id });
    res.json({ items: rows.map(userView) });
  });
  r.post('/api/follow-requests/:id/accept', (req, res) => {
    const me = req.user.id, who = Number(req.params.id);
    const c = db.prepare("UPDATE follows SET status='accepted' WHERE follower_id=? AND followee_id=? AND status='pending'").run(who, me);
    if (!c.changes) throw notFound();
    notifier.remove(me, who, 'follow_request');
    notifier.add(me, who, 'follow');
    notifier.add(who, me, 'follow_accepted');
    res.json({ ok: true });
  });
  r.delete('/api/follow-requests/:id', (req, res) => {
    const me = req.user.id, who = Number(req.params.id);
    db.prepare("DELETE FROM follows WHERE follower_id=? AND followee_id=? AND status='pending'").run(who, me);
    notifier.remove(me, who, 'follow_request');
    res.json({ ok: true });
  });

  // ---------- Chặn ----------
  r.get('/api/blocks', (req, res) => {
    const rows = db.prepare('SELECT u.* FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC').all(req.user.id);
    res.json({ items: rows.map(userView) });
  });
  r.post('/api/blocks/:username', (req, res) => {
    const me = req.user.id;
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(req.params.username).slice(0, 40));
    if (!u) throw notFound('Không tìm thấy người dùng');
    if (u.id === me) throw bad('Bạn không thể tự chặn mình');
    db.transaction(() => {
      db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)').run(me, u.id, now());
      db.prepare('DELETE FROM follows WHERE (follower_id=? AND followee_id=?) OR (follower_id=? AND followee_id=?)').run(me, u.id, u.id, me);
      db.prepare('DELETE FROM close_friends WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?)').run(me, u.id, u.id, me);
      db.prepare('DELETE FROM notifications WHERE (user_id=? AND actor_id=?) OR (user_id=? AND actor_id=?)').run(me, u.id, u.id, me);
    })();
    // KHÔNG gửi gì cho người bị chặn. Chỉ báo cho các thiết bị của tôi cập nhật.
    hub.send(me, { t: 'conv' });
    hub.send(me, { t: 'counters', ...ctx.counters(me) });
    res.json({ ok: true });
  });
  r.delete('/api/blocks/:username', (req, res) => {
    const u = db.prepare('SELECT id FROM users WHERE username=?').get(String(req.params.username).slice(0, 40));
    if (u) db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').run(req.user.id, u.id);
    hub.send(req.user.id, { t: 'conv' });
    res.json({ ok: true });
  });

  // ---------- Bạn thân (danh sách những người được xem bài "bạn thân" của tôi) ----------
  r.get('/api/close-friends', (req, res) => {
    const rows = db.prepare(`SELECT u.* FROM close_friends c JOIN users u ON u.id=c.friend_id WHERE c.owner_id=@me AND NOT ${BLOCKED('@me', 'u.id')} ORDER BY c.created_at DESC`).all({ me: req.user.id });
    res.json({ items: rows.map(userView) });
  });
  r.put('/api/close-friends/:username', (req, res) => {
    const u = findUser(req.params.username, req.user.id);
    if (u.id === req.user.id) throw bad('Bạn không thể thêm chính mình');
    db.prepare('INSERT OR IGNORE INTO close_friends(owner_id,friend_id,created_at) VALUES(?,?,?)').run(req.user.id, u.id, now());
    res.json({ ok: true });
  });
  r.delete('/api/close-friends/:username', (req, res) => {
    const u = db.prepare('SELECT id FROM users WHERE username=?').get(String(req.params.username).slice(0, 40));
    if (u) db.prepare('DELETE FROM close_friends WHERE owner_id=? AND friend_id=?').run(req.user.id, u.id);
    res.json({ ok: true });
  });

  // ---------- Tìm kiếm người + hashtag ----------
  r.get('/api/search', (req, res) => {
    const me = req.user.id;
    ctx.limit(`search:${me}`, 120, 60000);
    const raw = String(req.query.q || '').trim().slice(0, 60);
    if (!raw) return res.json({ users: [], tags: [] });
    const wantTag = raw.startsWith('#');
    const q = fold(raw.replace(/^[#@]+/, ''));
    if (!q) return res.json({ users: [], tags: [] });
    const users = wantTag ? [] : db.prepare(`SELECT u.* FROM users u WHERE u.id<>@me AND u.search_text LIKE @any ESCAPE '\\' AND NOT ${BLOCKED('@me', 'u.id')}
      ORDER BY (u.username LIKE @pre ESCAPE '\\') DESC, (u.search_text LIKE @pre ESCAPE '\\') DESC, u.username LIMIT 20`)
      .all({ me, any: `%${likeEscape(q)}%`, pre: `${likeEscape(q)}%` });
    const tags = db.prepare(`SELECT t.tag FROM (SELECT DISTINCT tag FROM post_tags WHERE tag LIKE @pre ESCAPE '\\' LIMIT 40) t
      WHERE EXISTS(SELECT 1 FROM post_tags pt JOIN posts p ON p.id=pt.post_id JOIN users au ON au.id=p.author_id WHERE pt.tag=t.tag AND ${POST_VISIBLE})
      LIMIT 10`).all({ me, pre: `${likeEscape(raw.replace(/^[#@]+/, '').toLowerCase())}%` }).map((x) => x.tag);
    res.json({ users: users.map(userView), tags });
  });

  // Gợi ý người để theo dõi (người mới tham gia mà mình chưa theo dõi)
  r.get('/api/suggestions', (req, res) => {
    const rows = db.prepare(`SELECT u.* FROM users u WHERE u.id<>@me AND NOT ${BLOCKED('@me', 'u.id')}
      AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=@me AND f.followee_id=u.id) ORDER BY u.id DESC LIMIT 12`).all({ me: req.user.id });
    res.json({ items: rows.map(userView) });
  });

  return r;
}
