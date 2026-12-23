import { Router, raw } from 'express';
import {
  bad, notFound, HttpError, now, randToken, sha256, hashPassword, verifyPassword, burnPasswordTime,
  newInviteCode, normInvite, cleanText, fold,
} from './util.js';
import { COOKIE } from './sessions.js';
import { selfView } from './views.js';
import { saveImage, removeMediaFiles } from './media.js';

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const RESERVED = new Set(['me', 'admin', 'twelve', 'api', 'media', 'ws', 'support', 'root', 'system', 'null', 'undefined']);
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw bad('Mật khẩu cần ít nhất 8 ký tự');
  if (pw.length > 200) throw bad('Mật khẩu quá dài');
}

export function authRoutes(ctx) {
  const { db, config, sessions, hub } = ctx;
  const pub = Router();   // không cần đăng nhập
  const priv = Router();  // cần đăng nhập

  function setCookie(res, token) {
    const maxAge = config.limits.sessionDays * 86400;
    res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`);
  }
  const clearCookie = (res) => res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? '; Secure' : ''}`);

  // ---------- Đăng ký (cần mã mời, mỗi mã dùng đúng 1 lần) ----------
  pub.post('/api/auth/register', async (req, res) => {
    ctx.limit(`reg:${ctx.clientIp(req)}`, config.limits.regPerHour, 3600000);
    const b = req.body || {};
    const code = normInvite(b.invite);
    const email = cleanText(b.email, 254, { required: true, label: 'Email' }).toLowerCase();
    const username = cleanText(b.username, 20, { required: true, label: 'Tên người dùng' });
    const display = cleanText(b.display_name, 40, { required: true, label: 'Tên hiển thị' });
    checkPassword(b.password);
    if (!EMAIL_RE.test(email)) throw bad('Email không hợp lệ');
    if (!USERNAME_RE.test(username)) throw bad('Tên người dùng gồm 3–20 ký tự: chữ cái không dấu, số hoặc dấu gạch dưới');
    if (RESERVED.has(username.toLowerCase())) throw bad('Tên người dùng này đã được giữ chỗ');
    const inv = db.prepare('SELECT * FROM invites WHERE code=?').get(code);
    if (!inv || inv.used_at) throw bad('Mã mời không đúng hoặc đã được dùng');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('Email này đã có tài khoản');
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw bad('Tên người dùng đã có người dùng');
    const pass_hash = await hashPassword(b.password);

    let userId;
    try {
      db.transaction(() => {
        // "UPDATE ... WHERE used_at IS NULL" là nơi đảm bảo mã chỉ dùng được 1 lần, kể cả khi 2 người đăng ký cùng lúc
        const claim = db.prepare('UPDATE invites SET used_at=?, used_by=NULL WHERE code=? AND used_at IS NULL').run(now(), code);
        if (claim.changes !== 1) throw bad('Mã mời không đúng hoặc đã được dùng');
        userId = Number(db.prepare('INSERT INTO users(email,username,display_name,search_text,pass_hash,invited_by,created_at) VALUES(?,?,?,?,?,?,?)')
          .run(email, username, display, fold(`${display} ${username}`), pass_hash, inv.owner_id, now()).lastInsertRowid);
        db.prepare('UPDATE invites SET used_by=? WHERE code=?').run(userId, code);
        const ins = db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,?,?)');
        for (let i = 0; i < config.limits.invitesPerUser; i++) ins.run(newInviteCode(), userId, now());
      })();
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw bad('Email hoặc tên người dùng đã có người dùng');
      throw e;
    }
    const s = sessions.create(userId, req);
    setCookie(res, s.token);
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
    res.status(201).json({ user: selfView(user), ...(b.want_token ? { token: s.token } : {}) });
  });

  // ---------- Đăng nhập ----------
  pub.post('/api/auth/login', async (req, res) => {
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase().slice(0, 254);
    ctx.limit(`login-ip:${ctx.clientIp(req)}`, config.limits.loginPerIp, 600000);
    ctx.limit(`login:${email}`, 8, 600000);
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    const ok = u ? await verifyPassword(String(b.password || ''), u.pass_hash) : (await burnPasswordTime(), false);
    if (!ok) throw new HttpError(401, 'Email hoặc mật khẩu không đúng');
    const s = sessions.create(u.id, req);
    setCookie(res, s.token);
    res.json({ user: selfView(u), ...(b.want_token ? { token: s.token } : {}) });
  });

  // ---------- Quên mật khẩu: chưa có dịch vụ mail nên IN LINK RA TERMINAL ----------
  pub.post('/api/auth/forgot', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
    ctx.limit(`forgot-ip:${ctx.clientIp(req)}`, 10, 3600000);
    ctx.limit(`forgot:${email}`, 3, 3600000);
    const u = db.prepare('SELECT id, email FROM users WHERE email=?').get(email);
    if (u) {
      const token = randToken(32);
      db.prepare('INSERT INTO reset_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha256(token), u.id, now() + config.limits.resetMinutes * 60000);
      const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
      ctx.log(`\n🔑  Link đặt lại mật khẩu cho ${u.email} (hiệu lực ${config.limits.resetMinutes} phút):\n    ${base}/#/reset?token=${token}\n`);
    }
    res.json({ ok: true }); // luôn trả lời giống nhau để không lộ email nào có tài khoản
  });

  pub.post('/api/auth/reset', async (req, res) => {
    ctx.limit(`reset:${ctx.clientIp(req)}`, 20, 3600000);
    const token = String(req.body?.token || '');
    checkPassword(req.body?.password);
    const row = db.prepare('SELECT * FROM reset_tokens WHERE token_hash=? AND expires_at>?').get(sha256(token), now());
    if (!row) throw bad('Link đặt lại mật khẩu không hợp lệ hoặc đã hết hạn');
    const hash = await hashPassword(req.body.password);
    db.transaction(() => {
      if (db.prepare('DELETE FROM reset_tokens WHERE token_hash=?').run(row.token_hash).changes !== 1) throw bad('Link đã được dùng');
      db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hash, row.user_id);
      db.prepare('DELETE FROM reset_tokens WHERE user_id=?').run(row.user_id);
    })();
    sessions.revokeAll(row.user_id); // đổi mật khẩu => mọi thiết bị phải đăng nhập lại
    res.json({ ok: true });
  });

  // ---------- Từ đây cần đăng nhập ----------
  priv.post('/api/auth/logout', (req, res) => {
    sessions.revoke(req.user.id, req.sid);
    clearCookie(res);
    res.json({ ok: true });
  });

  priv.get('/api/me', (req, res) => {
    res.json({ user: selfView(req.user), counters: ctx.counters(req.user.id) });
  });

  priv.patch('/api/me', (req, res) => {
    const b = req.body || {};
    const u = req.user;
    const display = b.display_name !== undefined ? cleanText(b.display_name, 40, { required: true, label: 'Tên hiển thị' }) : u.display_name;
    const bio = b.bio !== undefined ? cleanText(b.bio, config.limits.bioChars, { label: 'Giới thiệu' }) : u.bio;
    const priv_ = b.is_private !== undefined ? (b.is_private ? 1 : 0) : u.is_private;
    db.prepare('UPDATE users SET display_name=?, search_text=?, bio=?, is_private=? WHERE id=?').run(display, fold(`${display} ${u.username}`), bio, priv_, u.id);
    if (u.is_private && !priv_) { // chuyển sang công khai: các yêu cầu theo dõi đang chờ tự được chấp nhận
      const pend = db.prepare("SELECT follower_id FROM follows WHERE followee_id=? AND status='pending'").all(u.id);
      db.prepare("UPDATE follows SET status='accepted' WHERE followee_id=? AND status='pending'").run(u.id);
      for (const p of pend) {
        ctx.notifier.remove(u.id, p.follower_id, 'follow_request');
        ctx.notifier.add(p.follower_id, u.id, 'follow_accepted');
        ctx.notifier.add(u.id, p.follower_id, 'follow');
      }
    }
    res.json({ user: selfView(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) });
  });

  priv.put('/api/me/avatar', raw({ type: 'image/*', limit: config.limits.uploadBytes }), async (req, res) => {
    ctx.limit(`avatar:${req.user.id}`, 20, 3600000);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Thiếu dữ liệu ảnh');
    const m = await saveImage(ctx, { ownerId: req.user.id, kind: 'avatar', buf: req.body, square: 512 });
    const old = req.user.avatar_id;
    db.prepare('UPDATE users SET avatar_id=? WHERE id=?').run(m.id, req.user.id);
    if (old) { db.prepare('DELETE FROM media WHERE id=?').run(old); removeMediaFiles(config, [old]); }
    res.json({ avatar: `/media/${m.id}` });
  });

  priv.delete('/api/me/avatar', (req, res) => {
    const old = req.user.avatar_id;
    db.prepare('UPDATE users SET avatar_id=NULL WHERE id=?').run(req.user.id);
    if (old) { db.prepare('DELETE FROM media WHERE id=?').run(old); removeMediaFiles(config, [old]); }
    res.json({ ok: true });
  });

  // ---------- Thiết bị đang đăng nhập ----------
  priv.get('/api/me/sessions', (req, res) => res.json({ items: sessions.list(req.user.id, req.sid) }));
  priv.post('/api/me/sessions/revoke-others', (req, res) => res.json({ revoked: sessions.revokeAll(req.user.id, req.sid) }));
  priv.delete('/api/me/sessions/:id', (req, res) => {
    const id = Number(req.params.id);
    if (id === req.sid) throw bad('Hãy dùng "Đăng xuất" cho thiết bị này');
    if (!sessions.revoke(req.user.id, id)) throw notFound();
    res.json({ ok: true });
  });

  priv.post('/api/me/password', async (req, res) => {
    ctx.limit(`chpw:${req.user.id}`, 10, 3600000);
    const b = req.body || {};
    const u = db.prepare('SELECT pass_hash FROM users WHERE id=?').get(req.user.id);
    if (!(await verifyPassword(String(b.current || ''), u.pass_hash))) throw bad('Mật khẩu hiện tại không đúng');
    checkPassword(b.next);
    db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(await hashPassword(b.next), req.user.id);
    const revoked = sessions.revokeAll(req.user.id, req.sid); // các máy khác bị văng ra
    res.json({ ok: true, revoked });
  });

  // ---------- Mã mời của tôi ----------
  priv.get('/api/me/invites', (req, res) => {
    const items = db.prepare(`SELECT i.code, i.used_at, u.username AS used_by_username FROM invites i LEFT JOIN users u ON u.id=i.used_by
      WHERE i.owner_id=? ORDER BY i.created_at, i.code`).all(req.user.id)
      .map((i) => ({ code: i.code, used: !!i.used_at, used_by: i.used_by_username || null }));
    res.json({ items });
  });

  // ---------- Xóa tài khoản ----------
  priv.post('/api/me/delete', async (req, res) => {
    ctx.limit(`delacc:${req.user.id}`, 5, 3600000);
    const u = db.prepare('SELECT pass_hash FROM users WHERE id=?').get(req.user.id);
    if (!(await verifyPassword(String(req.body?.password || ''), u.pass_hash))) throw bad('Mật khẩu không đúng');
    deleteAccount(req.user.id);
    clearCookie(res);
    res.json({ ok: true });
  });

  function deleteAccount(userId) {
    const media = db.prepare('SELECT id FROM media WHERE owner_id=?').all(userId).map((m) => m.id);
    const touched = new Set();
    db.transaction(() => {
      const convs = db.prepare('SELECT c.id, c.kind, c.owner_id FROM conversations c JOIN conv_members m ON m.conv_id=c.id WHERE m.user_id=?').all(userId);
      for (const c of convs) {
        const others = db.prepare('SELECT user_id FROM conv_members WHERE conv_id=? AND user_id<>? ORDER BY joined_at, user_id').all(c.id, userId).map((r) => r.user_id);
        others.forEach((o) => touched.add(o));
        if (c.kind === 'direct' || !others.length) db.prepare('DELETE FROM conversations WHERE id=?').run(c.id);
        else if (c.owner_id === userId) db.prepare('UPDATE conversations SET owner_id=? WHERE id=?').run(others[0], c.id); // chuyển quyền chủ nhóm
      }
      db.prepare('DELETE FROM users WHERE id=?').run(userId); // các bảng còn lại xóa theo ON DELETE CASCADE
    })();
    hub.closeUser(userId);
    removeMediaFiles(config, media);
    hub.sendMany([...touched], { t: 'conv' });
  }

  return { pub, priv };
}
