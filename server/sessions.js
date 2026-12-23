import { randToken, sha256, now, parseCookies, describeUA } from './util.js';

export const COOKIE = 'tw_sid';

export function makeSessions(ctx) {
  const { db, config } = ctx;
  const ttl = config.limits.sessionDays * 86400000;
  const getQ = db.prepare(`SELECT s.id AS sid, s.last_seen, s.expires_at,
      u.id, u.email, u.username, u.display_name, u.bio, u.avatar_id, u.is_private, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
  const touchQ = db.prepare('UPDATE sessions SET last_seen=?, expires_at=?, ip=?, user_agent=? WHERE id=?');

  return {
    tokenFromReq(req) {
      const c = parseCookies(req.headers.cookie)[COOKIE];
      if (c) return c;
      const a = req.headers.authorization;
      return a && a.startsWith('Bearer ') ? a.slice(7).trim() : null;
    },
    fromToken(token, req) {
      if (!token || token.length > 100) return null;
      const r = getQ.get(sha256(token));
      if (!r) return null;
      const t = now();
      if (r.expires_at < t) { db.prepare('DELETE FROM sessions WHERE id=?').run(r.sid); return null; }
      if (req && t - r.last_seen > 300000) {
        touchQ.run(t, t + ttl, ctx.clientIp(req), (req.headers['user-agent'] || '').slice(0, 300), r.sid);
      }
      const { sid, last_seen, expires_at, ...user } = r;
      return { sid, user };
    },
    create(userId, req) {
      const token = randToken(32), t = now();
      const r = db.prepare('INSERT INTO sessions(user_id,token_hash,user_agent,ip,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?,?)')
        .run(userId, sha256(token), (req.headers['user-agent'] || '').slice(0, 300), ctx.clientIp(req), t, t, t + ttl);
      return { token, id: Number(r.lastInsertRowid) };
    },
    list(userId, currentSid) {
      return db.prepare('SELECT id, user_agent, ip, created_at, last_seen FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen DESC').all(userId, now())
        .map((s) => ({ id: s.id, device: describeUA(s.user_agent), ip: s.ip, created_at: s.created_at, last_seen: s.last_seen, current: s.id === currentSid }));
    },
    revoke(userId, sid) {
      const r = db.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').run(sid, userId);
      if (r.changes) ctx.hub.closeSessions([sid]);
      return r.changes > 0;
    },
    // Xóa mọi phiên của người dùng (trừ phiên hiện tại nếu có) và ngắt WebSocket tương ứng
    revokeAll(userId, exceptSid = 0) {
      const ids = db.prepare('SELECT id FROM sessions WHERE user_id=? AND id<>?').all(userId, exceptSid).map((r) => r.id);
      db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(userId, exceptSid);
      ctx.hub.closeSessions(ids);
      return ids.length;
    },
    purgeExpired() { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now()); db.prepare('DELETE FROM reset_tokens WHERE expires_at<?').run(now()); },
  };
}
