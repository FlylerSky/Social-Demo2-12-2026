// Kênh WebSocket: chỉ để ĐẨY sự kiện xuống máy khách (tin mới, đã xem, thông báo).
// Việc GỬI dữ liệu đi qua HTTP có idempotency nên mất kết nối không làm mất/lặp tin.
import { WebSocketServer } from 'ws';

export function createHub(ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const byUser = new Map(); // userId -> Set<ws>

  const reject = (socket, code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`); socket.destroy(); };

  function attach(server) {
    server.on('upgrade', (req, socket, head) => {
      if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
      const origin = req.headers.origin;
      if (origin) {
        let ok = false;
        try { ok = new URL(origin).host === req.headers.host; } catch {}
        if (!ok) return reject(socket, 403, 'Forbidden');
      }
      const s = ctx.sessions.fromToken(ctx.sessions.tokenFromReq(req));
      if (!s) return reject(socket, 401, 'Unauthorized');
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.userId = s.user.id; ws.sid = s.sid; ws.alive = true;
        if (!byUser.has(ws.userId)) byUser.set(ws.userId, new Set());
        byUser.get(ws.userId).add(ws);
        ws.on('pong', () => { ws.alive = true; });
        ws.on('message', () => { ws.alive = true; }); // client gửi "ping" ứng dụng
        ws.on('error', () => {});
        ws.on('close', () => { const set = byUser.get(ws.userId); set?.delete(ws); if (set && !set.size) byUser.delete(ws.userId); });
        ws.send(JSON.stringify({ t: 'hello' }));
      });
    });
  }

  const beat = setInterval(() => {
    for (const set of byUser.values()) for (const ws of set) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false; try { ws.ping(); } catch {}
    }
  }, 30000);
  beat.unref();

  return {
    attach,
    send(userId, event) {
      const set = byUser.get(userId); if (!set) return;
      const data = JSON.stringify(event);
      for (const ws of set) if (ws.readyState === 1) ws.send(data);
    },
    sendMany(userIds, event) { for (const id of new Set(userIds)) this.send(id, event); },
    closeSessions(sids) {
      const want = new Set(sids);
      for (const set of byUser.values()) for (const ws of set) if (want.has(ws.sid)) ws.close(4001, 'session revoked');
    },
    closeUser(userId) { for (const ws of byUser.get(userId) || []) ws.close(4001, 'closed'); },
    close() { clearInterval(beat); for (const set of byUser.values()) for (const ws of set) ws.terminate(); wss.close(); },
  };
}
