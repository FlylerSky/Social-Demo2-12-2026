// Hàng đợi tin nhắn chưa gửi được. Mỗi tin có client_id cố định; server chống trùng theo client_id,
// nên gửi lại bao nhiêu lần (mạng đứt giữa chừng, đóng tab rồi mở lại) cũng không bị gửi đôi, và tin không bị mất.
import { state, emit, on } from './state.js';
import { api } from './api.js';
import { uid } from './dom.js';

let items = [], pumping = false, backoff = 0, timer = null, owner = null;
const key = () => `tw_outbox_${state.me.id}`;
const save = () => { try { localStorage.setItem(key(), JSON.stringify(items)); } catch { /* hết chỗ lưu thì thôi */ } };

export function loadOutbox() {
  if (!state.me) return;
  owner = state.me.id;
  try { items = JSON.parse(localStorage.getItem(key()) || '[]'); } catch { items = []; }
  items.forEach((i) => { if (i.failed === undefined) i.failed = false; });
  pump();
}
export function resetOutbox() { items = []; owner = null; clearTimeout(timer); }
export const pendingFor = (conv) => items.filter((i) => i.conv === conv);

export function enqueue(conv, body) {
  const it = { cid: 'c' + uid().replace(/-/g, ''), conv, body, ts: Date.now(), failed: false };
  items.push(it); save(); emit('outbox:change'); pump();
  return it;
}
export function retry(cid) { const it = items.find((i) => i.cid === cid); if (it) { it.failed = false; save(); emit('outbox:change'); pump(); } }
export function discard(cid) { items = items.filter((i) => i.cid !== cid); save(); emit('outbox:change'); }
export function ack(cid) { if (items.some((i) => i.cid === cid)) { items = items.filter((i) => i.cid !== cid); save(); emit('outbox:change'); } }

async function pump() {
  if (pumping || !state.me || owner !== state.me.id) return;
  pumping = true; clearTimeout(timer);
  try {
    for (;;) {
      const it = items.find((i) => !i.failed); // gửi tuần tự theo thứ tự đã gõ
      if (!it) break;
      try {
        const r = await api('POST', `/api/conversations/${it.conv}/messages`, { body: it.body, client_id: it.cid });
        items = items.filter((x) => x !== it); save(); backoff = 0;
        emit('outbox:sent', { item: it, message: r.message }); emit('outbox:change');
      } catch (e) {
        if (e.status === 401) break;
        if (e.status === 0 || e.status >= 500 || e.status === 429) { // mạng/máy chủ lỗi tạm thời: giữ lại, thử lại sau
          backoff = Math.min(15000, (backoff || 1000) * 2);
          timer = setTimeout(pump, backoff); break;
        }
        it.failed = true; it.error = e.message; save(); emit('outbox:change'); // lỗi vĩnh viễn (bị xóa khỏi nhóm...)
      }
    }
  } finally { pumping = false; }
}

on('sync', () => { backoff = 0; pump(); });
addEventListener('online', () => { backoff = 0; pump(); });
