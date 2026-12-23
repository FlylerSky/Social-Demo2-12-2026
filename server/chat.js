// Nhắn tin. Nguyên tắc "không mất tin, không trùng tin":
//  - Gửi bằng HTTP kèm client_id do máy khách tạo; (nhóm, người gửi, client_id) là UNIQUE nên gửi lại bao nhiêu lần
//    cũng chỉ có đúng 1 tin. Máy khách giữ tin chưa được xác nhận trong hàng đợi (localStorage) và tự gửi lại.
//  - WebSocket chỉ để đẩy tin tới ngay; mất kết nối thì khi nối lại máy khách hỏi "sau tin số N có gì mới".
import { Router } from 'express';
import { bad, notFound, forbidden, now, cleanText } from './util.js';
import { BLOCKED, isBlocked } from './visibility.js';
import { userView, joinedUser } from './views.js';

const CID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MSG_SELECT = `SELECT m.*, u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name, u.avatar_id AS u_avatar_id
  FROM messages m LEFT JOIN users u ON u.id=m.sender_id`;
// Tin nhắn mà @me được thấy: sau mốc tham gia, không phải tin "ẩn" của người đã chặn mình, và (trong nhóm) không của người chặn nhau.
const MSG_VISIBLE = `m.conv_id=@c AND m.id>@since AND (m.shadow=0 OR m.sender_id=@me)
  AND (@direct=1 OR m.sender_id IS NULL OR m.sender_id=@me OR NOT ${BLOCKED('@me', 'm.sender_id')})`;

export function chatRoutes(ctx) {
  const { db, hub, config } = ctx;
  const L = config.limits;
  const r = Router();

  const iBlocked = (me, other) => !!db.prepare('SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?').get(me, other);

  function access(id, me) {
    const c = db.prepare(`SELECT c.*, cm.since_message_id, cm.last_read_id FROM conversations c
      JOIN conv_members cm ON cm.conv_id=c.id AND cm.user_id=@me WHERE c.id=@id`).get({ id: Number(id) || 0, me });
    if (!c) throw notFound('Cuộc trò chuyện không tồn tại');
    if (c.kind === 'direct') {
      c.peer_id = db.prepare('SELECT user_id FROM conv_members WHERE conv_id=? AND user_id<>?').get(c.id, me)?.user_id;
      if (c.peer_id && iBlocked(me, c.peer_id)) throw notFound('Cuộc trò chuyện không tồn tại'); // người chặn coi như không còn cuộc trò chuyện này
    }
    return c;
  }

  const msgView = (m, me) => ({
    id: m.id, conv_id: m.conv_id, kind: m.kind, body: m.body, created_at: m.created_at,
    sender: m.sender_id ? joinedUser(m) : null,
    ...(m.sender_id === me ? { client_id: m.client_id } : {}),
  });

  function lastMessage(c, me) {
    const m = db.prepare(`${MSG_SELECT} WHERE ${MSG_VISIBLE} ORDER BY m.id DESC LIMIT 1`).get({ c: c.id, since: c.since_message_id, me, direct: c.kind === 'direct' ? 1 : 0 });
    return m ? msgView(m, me) : null;
  }
  function unreadIn(c, me) {
    return db.prepare(`SELECT COUNT(*) n FROM messages m WHERE ${MSG_VISIBLE} AND m.id>@read AND m.sender_id IS NOT NULL AND m.sender_id<>@me`)
      .get({ c: c.id, since: c.since_message_id, me, direct: c.kind === 'direct' ? 1 : 0, read: c.last_read_id }).n;
  }

  function convView(c, me) {
    const last = lastMessage(c, me);
    const v = { id: c.id, kind: c.kind, name: c.name, owner_id: c.owner_id, last_message: last, unread: unreadIn(c, me), updated_at: last?.created_at || c.created_at, last_read_id: c.last_read_id };
    if (c.kind === 'direct') {
      const p = db.prepare('SELECT u.* FROM conv_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conv_id=? AND cm.user_id<>?').get(c.id, me);
      v.peer = p ? userView(p) : null;
      v.title = p ? p.display_name : 'Người dùng';
    } else {
      v.title = c.name;
      v.members_count = db.prepare('SELECT COUNT(*) n FROM conv_members WHERE conv_id=?').get(c.id).n;
    }
    return v;
  }

  const myConvs = (me) => db.prepare(`SELECT c.*, cm.since_message_id, cm.last_read_id FROM conv_members cm JOIN conversations c ON c.id=cm.conv_id
    WHERE cm.user_id=@me AND NOT (c.kind='direct' AND EXISTS(SELECT 1 FROM conv_members o JOIN blocks b ON b.blocker_id=@me AND b.blocked_id=o.user_id WHERE o.conv_id=c.id AND o.user_id<>@me))
    ORDER BY c.last_message_id DESC, c.id DESC LIMIT 150`).all({ me });

  function unreadConvCount(me) {
    return myConvs(me).filter((c) => unreadIn(c, me) > 0).length;
  }
  ctx.counters = (uid) => ({ notifications: ctx.notifier.unread(uid), messages: unreadConvCount(uid) });

  function addSystem(convId, text) {
    const id = Number(db.prepare("INSERT INTO messages(conv_id,sender_id,kind,body,created_at) VALUES(?,NULL,'system',?,?)").run(convId, text, now()).lastInsertRowid);
    db.prepare('UPDATE conversations SET last_message_id=? WHERE id=?').run(id, convId);
    return id;
  }
  const memberIds = (convId) => db.prepare('SELECT user_id FROM conv_members WHERE conv_id=?').all(convId).map((x) => x.user_id);
  const pushConv = (convId, extra = []) => hub.sendMany([...memberIds(convId), ...extra], { t: 'conv', conv_id: convId });

  r.get('/api/counters', (req, res) => res.json(ctx.counters(req.user.id)));

  r.get('/api/conversations', (req, res) => {
    res.json({ items: myConvs(req.user.id).map((c) => convView(c, req.user.id)) });
  });

  r.get('/api/conversations/:id', (req, res) => {
    const me = req.user.id;
    const c = access(req.params.id, me);
    const members = db.prepare(`SELECT u.*, cm.last_read_id FROM conv_members cm JOIN users u ON u.id=cm.user_id
      WHERE cm.conv_id=@c AND (u.id=@me OR @direct=1 OR NOT ${BLOCKED('@me', 'u.id')}) ORDER BY cm.joined_at, u.id`).all({ c: c.id, me, direct: c.kind === 'direct' ? 1 : 0 });
    // Với tin nhắn riêng: nếu mình bị chặn thì không bao giờ có dấu "đã xem" từ phía kia
    const hideReads = c.kind === 'direct' && c.peer_id && isBlocked(db, me, c.peer_id);
    res.json({
      conversation: convView(c, me),
      members: members.map((u) => ({ user: userView(u), owner: u.id === c.owner_id, last_read_id: u.id === me ? u.last_read_id : hideReads ? 0 : u.last_read_id })),
    });
  });

  r.post('/api/conversations/direct', (req, res) => {
    const me = req.user.id;
    ctx.limit(`newconv:${me}`, 60, 3600000);
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(req.body?.username || '').slice(0, 40));
    if (!u || (u.id !== me && isBlocked(db, me, u.id))) throw notFound('Không tìm thấy người dùng');
    if (u.id === me) throw bad('Bạn không thể nhắn tin cho chính mình');
    const key = `${Math.min(me, u.id)}:${Math.max(me, u.id)}`;
    let c = db.prepare('SELECT id FROM conversations WHERE direct_key=?').get(key);
    if (!c) {
      db.transaction(() => {
        const id = Number(db.prepare("INSERT INTO conversations(kind,direct_key,created_at) VALUES('direct',?,?)").run(key, now()).lastInsertRowid);
        const ins = db.prepare('INSERT INTO conv_members(conv_id,user_id,joined_at) VALUES(?,?,?)');
        ins.run(id, me, now()); ins.run(id, u.id, now());
        c = { id };
      })();
    }
    res.json({ conversation: convView(access(c.id, me), me) });
  });

  r.post('/api/conversations/group', (req, res) => {
    const me = req.user.id;
    ctx.limit(`newconv:${me}`, 60, 3600000);
    const name = cleanText(req.body?.name, 60, { required: true, label: 'Tên nhóm' });
    const names = [...new Set((Array.isArray(req.body?.usernames) ? req.body.usernames : []).map((s) => String(s).slice(0, 40)))];
    if (names.length + 1 > L.groupMembers) throw bad(`Nhóm tối đa ${L.groupMembers} thành viên`);
    const users = names.map((n) => {
      const u = db.prepare('SELECT * FROM users WHERE username=?').get(n);
      if (!u || u.id === me || isBlocked(db, me, u.id)) throw notFound(`Không tìm thấy người dùng "${n}"`);
      return u;
    });
    let id;
    db.transaction(() => {
      id = Number(db.prepare("INSERT INTO conversations(kind,name,owner_id,created_at) VALUES('group',?,?,?)").run(name, me, now()).lastInsertRowid);
      const ins = db.prepare('INSERT INTO conv_members(conv_id,user_id,joined_at) VALUES(?,?,?)');
      ins.run(id, me, now());
      for (const u of users) ins.run(id, u.id, now());
      addSystem(id, `${req.user.display_name} đã tạo nhóm`);
    })();
    pushConv(id);
    res.status(201).json({ conversation: convView(access(id, me), me) });
  });

  r.patch('/api/conversations/:id', (req, res) => {
    const me = req.user.id;
    const c = access(req.params.id, me);
    if (c.kind !== 'group') throw bad('Chỉ đổi tên được nhóm');
    if (c.owner_id !== me) throw forbidden('Chỉ chủ nhóm mới đổi được tên nhóm');
    const name = cleanText(req.body?.name, 60, { required: true, label: 'Tên nhóm' });
    db.prepare('UPDATE conversations SET name=? WHERE id=?').run(name, c.id);
    addSystem(c.id, `${req.user.display_name} đã đổi tên nhóm thành "${name}"`);
    pushConv(c.id);
    res.json({ conversation: convView(access(c.id, me), me) });
  });

  r.post('/api/conversations/:id/members', (req, res) => {
    const me = req.user.id;
    const c = access(req.params.id, me);
    if (c.kind !== 'group') throw bad('Chỉ thêm thành viên vào nhóm');
    if (c.owner_id !== me) throw forbidden('Chỉ chủ nhóm mới thêm được thành viên');
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(req.body?.username || '').slice(0, 40));
    if (!u || isBlocked(db, me, u.id)) throw notFound('Không tìm thấy người dùng');
    if (db.prepare('SELECT 1 FROM conv_members WHERE conv_id=? AND user_id=?').get(c.id, u.id)) throw bad('Người này đã ở trong nhóm');
    if (memberIds(c.id).length >= L.groupMembers) throw bad(`Nhóm tối đa ${L.groupMembers} thành viên`);
    db.transaction(() => {
      const last = db.prepare('SELECT last_message_id FROM conversations WHERE id=?').get(c.id).last_message_id;
      // thành viên mới chỉ thấy tin từ lúc được thêm vào (không đọc được lịch sử cũ)
      db.prepare('INSERT INTO conv_members(conv_id,user_id,since_message_id,last_read_id,joined_at) VALUES(?,?,?,?,?)').run(c.id, u.id, last, last, now());
      addSystem(c.id, `${req.user.display_name} đã thêm ${u.display_name} vào nhóm`);
    })();
    pushConv(c.id);
    res.json({ ok: true });
  });

  r.delete('/api/conversations/:id/members/:userId', (req, res) => {
    const me = req.user.id, target = Number(req.params.userId) || 0;
    const c = access(req.params.id, me);
    if (c.kind !== 'group') throw bad('Chỉ áp dụng cho nhóm');
    if (target !== me && c.owner_id !== me) throw forbidden('Chỉ chủ nhóm mới xóa được thành viên');
    const t = db.prepare('SELECT u.display_name FROM conv_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conv_id=? AND cm.user_id=?').get(c.id, target);
    if (!t) throw notFound('Người này không ở trong nhóm');
    const before = memberIds(c.id);
    let deleted = false;
    db.transaction(() => {
      db.prepare('DELETE FROM conv_members WHERE conv_id=? AND user_id=?').run(c.id, target);
      const rest = db.prepare('SELECT user_id FROM conv_members WHERE conv_id=? ORDER BY joined_at, user_id').all(c.id);
      if (!rest.length) { db.prepare('DELETE FROM conversations WHERE id=?').run(c.id); deleted = true; return; }
      if (c.owner_id === target) db.prepare('UPDATE conversations SET owner_id=? WHERE id=?').run(rest[0].user_id, c.id); // chủ nhóm rời thì chuyển quyền
      addSystem(c.id, target === me ? `${t.display_name} đã rời nhóm` : `${req.user.display_name} đã xóa ${t.display_name} khỏi nhóm`);
    })();
    hub.sendMany(before, { t: 'conv', conv_id: c.id });
    res.json({ ok: true, deleted });
  });

  // ---------- tin nhắn ----------
  r.get('/api/conversations/:id/messages', (req, res) => {
    const me = req.user.id;
    const c = access(req.params.id, me);
    const p = { c: c.id, since: c.since_message_id, me, direct: c.kind === 'direct' ? 1 : 0 };
    const after = Number(req.query.after) || 0;
    if (after) { // đồng bộ lại sau khi mất kết nối: mọi tin có id > after
      const rows = db.prepare(`${MSG_SELECT} WHERE ${MSG_VISIBLE} AND m.id>@after ORDER BY m.id LIMIT 200`).all({ ...p, after });
      return res.json({ items: rows.map((m) => msgView(m, me)), has_more: rows.length === 200 });
    }
    const lim = Math.min(Number(req.query.limit) || 30, 60), before = Number(req.query.before) || 0;
    const rows = db.prepare(`${MSG_SELECT} WHERE ${MSG_VISIBLE} AND (@before=0 OR m.id<@before) ORDER BY m.id DESC LIMIT @lim`).all({ ...p, before, lim: lim + 1 });
    const more = rows.length > lim;
    res.json({ items: rows.slice(0, lim).reverse().map((m) => msgView(m, me)), has_more: more });
  });

  r.post('/api/conversations/:id/messages', (req, res) => {
    const me = req.user.id;
    ctx.limit(`msg:${me}`, 150, 60000);
    const c = access(req.params.id, me);
    const body = cleanText(req.body?.body, L.messageChars, { required: true, label: 'Tin nhắn' });
    const clientId = String(req.body?.client_id || '');
    if (!CID_RE.test(clientId)) throw bad('Thiếu mã tin nhắn (client_id)');
    const dup = () => db.prepare(`${MSG_SELECT} WHERE m.conv_id=? AND m.sender_id=? AND m.client_id=?`).get(c.id, me, clientId);
    const existing = dup();
    if (existing) return res.json({ message: msgView(existing, me), duplicate: true });

    // Tin riêng mà mình bị chặn: vẫn báo "đã gửi" như bình thường nhưng không tới người kia (người bị chặn không được biết)
    const shadow = c.kind === 'direct' && c.peer_id && isBlocked(db, me, c.peer_id) ? 1 : 0;
    let id;
    try {
      db.transaction(() => {
        id = Number(db.prepare("INSERT INTO messages(conv_id,sender_id,client_id,kind,body,shadow,created_at) VALUES(?,?,?,'text',?,?,?)").run(c.id, me, clientId, body, shadow, now()).lastInsertRowid);
        db.prepare('UPDATE conversations SET last_message_id=? WHERE id=?').run(id, c.id);
        db.prepare('UPDATE conv_members SET last_read_id=? WHERE conv_id=? AND user_id=?').run(id, c.id, me);
      })();
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) { const d = dup(); if (d) return res.json({ message: msgView(d, me), duplicate: true }); }
      throw e;
    }
    const m = db.prepare(`${MSG_SELECT} WHERE m.id=?`).get(id);
    const view = msgView(m, me);
    hub.send(me, { t: 'message', message: view }); // các thiết bị khác của chính mình
    if (!shadow) {
      for (const uid of memberIds(c.id)) {
        if (uid === me || (c.kind === 'group' && isBlocked(db, me, uid))) continue;
        hub.send(uid, { t: 'message', message: msgView(m, uid) });
        hub.send(uid, { t: 'counters', messages: unreadConvCount(uid) });
      }
    }
    res.status(201).json({ message: view, duplicate: false });
  });

  r.post('/api/conversations/:id/read', (req, res) => {
    const me = req.user.id;
    const c = access(req.params.id, me);
    const last = db.prepare('SELECT last_message_id FROM conversations WHERE id=?').get(c.id).last_message_id;
    const upto = Math.min(Number(req.body?.upto) || 0, last);
    const ch = db.prepare('UPDATE conv_members SET last_read_id=? WHERE conv_id=? AND user_id=? AND last_read_id<?').run(upto, c.id, me, upto);
    if (ch.changes) {
      for (const uid of memberIds(c.id)) {
        if (uid === me) continue;
        if (isBlocked(db, me, uid)) continue; // không để lộ hoạt động giữa hai người đã chặn nhau
        hub.send(uid, { t: 'read', conv_id: c.id, user_id: me, upto });
      }
      hub.send(me, { t: 'counters', messages: unreadConvCount(me) });
    }
    res.json({ ok: true, messages: unreadConvCount(me) });
  });

  return r;
}
