// WebSocket: nhận sự kiện đẩy từ server. Tự nối lại (lùi dần), và mỗi lần nối lại phát "sync" để các màn hình lấy phần đã lỡ.
import { state, emit, on } from './state.js';
import { get } from './api.js';

let ws = null, retry = 0, timer = null, hb = null, wanted = false, first = true;

function setOnline(v) { if (state.online !== v) { state.online = v; emit('online', v); } }

export function connect() {
  wanted = true;
  if (ws && ws.readyState <= 1) return;
  clearTimeout(timer);
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0; setOnline(true);
    clearInterval(hb); hb = setInterval(() => { try { ws.send('ping'); } catch { /* bỏ qua */ } }, 25000);
    emit('sync', { first }); first = false;
  };
  ws.onmessage = (e) => {
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    if (ev.t && ev.t !== 'hello') emit('ws:' + ev.t, ev);
  };
  ws.onclose = async (e) => {
    clearInterval(hb);
    if (!wanted) return;
    setOnline(false);
    if (e.code === 4001) { // phiên bị thu hồi? hỏi lại server cho chắc
      try { await get('/api/me'); } catch { /* 401 sẽ phát 'unauth' */ }
    }
    if (!wanted) return;
    timer = setTimeout(connect, Math.min(15000, 600 * 2 ** retry++) + Math.random() * 400);
  };
  ws.onerror = () => { try { ws.close(); } catch { /* bỏ qua */ } };
}

export function disconnect() {
  wanted = false; first = true; clearTimeout(timer); clearInterval(hb);
  try { ws && ws.close(); } catch { /* bỏ qua */ }
  ws = null;
}

// Mạng vừa quay lại / mở lại ứng dụng: nối ngay, khỏi đợi hẹn giờ
addEventListener('online', () => { if (wanted) { retry = 0; connect(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && wanted) { if (!ws || ws.readyState > 1) { retry = 0; connect(); } else emit('sync', { first: false }); } });
on('unauth', disconnect);
