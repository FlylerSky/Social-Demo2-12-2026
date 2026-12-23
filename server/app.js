import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { openDb } from './db.js';
import { loadConfig } from './config.js';
import { makeLimiter, HttpError, newInviteCode, now } from './util.js';
import { makeSessions } from './sessions.js';
import { createHub } from './realtime.js';
import { makeNotifier } from './notify.js';
import { authRoutes } from './auth.js';
import { userRoutes } from './users.js';
import { postRoutes } from './posts.js';
import { chatRoutes } from './chat.js';
import { mediaRoutes, cleanupOrphans } from './media.js';
import { makeLinkPreview } from './linkpreview.js';

export function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config.dataDir);
  const ctx = { db, config, limit: makeLimiter(), log: (...a) => { if (!config.quiet) console.log(...a); } };
  ctx.clientIp = (req) => String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  ctx.sessions = makeSessions(ctx);
  ctx.hub = createHub(ctx);
  ctx.notifier = makeNotifier(ctx);
  ctx.previews = makeLinkPreview(ctx);

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
    });
    next();
  });

  // Chống CSRF: yêu cầu ghi dữ liệu phải cùng nguồn (cookie đã là SameSite=Lax)
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin) { let ok = false; try { ok = new URL(origin).host === req.headers.host; } catch {} if (!ok) return res.status(403).json({ error: 'Nguồn yêu cầu không hợp lệ' }); }
    next();
  });
  app.use('/api', express.json({ limit: '64kb' }));
  app.use('/api', (req, res, next) => { ctx.limit(`api:${ctx.clientIp(req)}`, config.limits.apiPerMin, 60000); res.set('Cache-Control', 'no-store'); next(); });

  const auth = authRoutes(ctx);
  app.use(auth.pub);
  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // ---- từ đây yêu cầu đăng nhập ----
  const requireAuth = (req, res, next) => {
    const s = ctx.sessions.fromToken(ctx.sessions.tokenFromReq(req), req);
    if (!s) return res.status(401).json({ error: 'Bạn cần đăng nhập' });
    req.user = s.user; req.sid = s.sid;
    next();
  };
  app.use(['/api', '/media'], requireAuth);
  app.use(auth.priv);
  app.use(userRoutes(ctx));
  app.use(postRoutes(ctx));
  app.use(mediaRoutes(ctx));
  app.use(ctx.notifier.routes);
  app.use(chatRoutes(ctx));
  app.use(ctx.previews.router);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy' }));

  app.use(express.static(config.publicDir, { etag: true, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Dữ liệu gửi lên quá lớn' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dữ liệu gửi lên không đúng định dạng' });
    console.error('[lỗi]', req.method, req.url, err);
    res.status(500).json({ error: 'Máy chủ gặp lỗi, vui lòng thử lại' });
  });

  const server = http.createServer(app);
  ctx.hub.attach(server);

  // Mã mời gốc cho người đầu tiên: nếu chưa có ai và chưa có mã nào thì tạo và in ra terminal
  function bootstrapInvite() {
    const users = db.prepare('SELECT COUNT(*) n FROM users').get().n;
    const free = db.prepare('SELECT code FROM invites WHERE owner_id IS NULL AND used_at IS NULL').get();
    if (users === 0 && !free) {
      const code = newInviteCode();
      db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,NULL,?)').run(code, now());
      return code;
    }
    return users === 0 ? free.code : null;
  }

  const timers = [];
  const maintain = () => { try { ctx.sessions.purgeExpired(); cleanupOrphans(ctx); } catch (e) { console.error(e); } };
  maintain();
  timers.push(setInterval(maintain, 3600000).unref());

  fs.mkdirSync(path.join(config.dataDir, 'media'), { recursive: true });
  return {
    app, server, db, ctx, config, bootstrapInvite,
    listen: () => new Promise((resolve) => server.listen(config.port, config.host, () => resolve(server.address().port))),
    close: () => new Promise((resolve) => { timers.forEach(clearInterval); ctx.hub.close(); server.close(() => { db.close(); resolve(); }); server.closeAllConnections?.(); }),
  };
}
