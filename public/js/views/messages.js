import { h, avatar, icon, rich, timeAgo, clock, dayLabel, fullTime, spinner, empty, toast, modal, confirmBox, debounce } from '../dom.js';
import { get, post, patch, del } from '../api.js';
import { state, on, setCounters } from '../state.js';
import { enqueue, pendingFor, retry, discard, ack } from '../outbox.js';
import { userPicker } from './common.js';

const groupAvatar = (size = '') => h('span', { class: `avatar ${size}` }, icon('users'));
const convAvatar = (c) => (c.kind === 'direct' ? avatar(c.peer || { display_name: '?' }) : groupAvatar());

function snippet(c) {
  const m = c.last_message;
  if (!m) return c.kind === 'group' ? 'Nhóm mới' : 'Hãy gửi lời chào';
  if (m.kind === 'system') return m.body;
  const mine = m.sender && m.sender.id === state.me.id;
  return (mine ? 'Bạn: ' : c.kind === 'group' && m.sender ? `${m.sender.display_name}: ` : '') + m.body;
}

// ---------------- danh sách cuộc trò chuyện ----------------
export function messagesView(root) {
  const list = h('div', { class: 'card list' });
  root.append(list, h('button', { class: 'fab', 'aria-label': 'Tin nhắn mới', onclick: newChat }, icon('edit')));
  let alive = true;
  async function load() {
    try {
      const r = await get('/api/conversations');
      if (!alive) return;
      list.replaceChildren(...(r.items.length ? r.items.map((c) => h('a', { class: `item conv ${c.unread ? 'unread' : ''}`, href: `#/messages/${c.id}` },
        convAvatar(c),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, c.title), h('div', { class: 'last' }, snippet(c))),
        h('div', { class: 'muted small' }, c.last_message ? timeAgo(c.last_message.created_at) : ''),
        c.unread > 0 && h('span', { class: 'pill' }, c.unread > 99 ? '99+' : c.unread))) : [empty('Chưa có cuộc trò chuyện', 'Bấm nút bút chì để nhắn cho ai đó hoặc tạo nhóm.')]));
    } catch (e) { list.replaceChildren(empty('Không tải được tin nhắn', e.message)); }
  }
  list.append(spinner());
  load();
  const reload = debounce(load, 200);
  const offs = ['ws:message', 'ws:conv', 'ws:read', 'sync', 'outbox:sent'].map((ev) => on(ev, reload));
  return () => { alive = false; offs.forEach((f) => f()); };
}

function newChat() {
  const body = h('div');
  const m = modal(body, { title: 'Tin nhắn mới' });
  const tabs = h('div', { class: 'row' });
  const panel = h('div');
  const mk = (label, fn) => { const b = h('button', { class: 'btn small', onclick: () => { tabs.querySelectorAll('button').forEach((x) => x.classList.remove('primary')); b.classList.add('primary'); panel.replaceChildren(); fn(); } }, label); return b; };
  const direct = mk('Nhắn riêng', () => {
    panel.append(userPicker(async (u) => {
      try { const r = await post('/api/conversations/direct', { username: u.username }); m.close(); location.hash = `#/messages/${r.conversation.id}`; } catch (e) { toast(e.message, 'error'); }
    }).el);
  });
  const group = mk('Tạo nhóm', () => {
    const name = h('input', { type: 'text', maxLength: 60, placeholder: 'Tên nhóm', 'aria-label': 'Tên nhóm' });
    const picked = h('div', { class: 'picked' }); const chosen = [];
    const err = h('div', { class: 'err' });
    const paint = () => picked.replaceChildren(...chosen.map((u) => h('span', { class: 'chip' }, u.display_name, h('button', { 'aria-label': 'Bỏ', onclick: () => { chosen.splice(chosen.indexOf(u), 1); paint(); } }, '×'))));
    const go = h('button', { class: 'btn primary block', onclick: async () => {
      go.disabled = true; err.textContent = '';
      try { const r = await post('/api/conversations/group', { name: name.value, usernames: chosen.map((u) => u.username) }); m.close(); location.hash = `#/messages/${r.conversation.id}`; }
      catch (e) { err.textContent = e.message; go.disabled = false; }
    } }, 'Tạo nhóm');
    panel.append(name, h('div', { class: 'section-title' }, 'Thêm thành viên'), picked,
      userPicker((u) => { if (!chosen.some((x) => x.id === u.id)) { chosen.push(u); paint(); } }).el, err, h('div', { class: 'section-title' }, ''), go);
  });
  tabs.append(direct, group);
  body.append(tabs, h('div', { class: 'section-title' }, ''), panel);
  direct.click();
}

// ---------------- một cuộc trò chuyện ----------------
export async function chatView(root, { 1: idStr }, _q, layout) {
  const convId = Number(idStr);
  layout.chat(true);
  root.replaceChildren(spinner());
  let conv, members = [], msgs = [], hasMore = false, loadingOlder = false, myRead = 0, alive = true;
  const reads = new Map();

  async function loadDetails() {
    const d = await get(`/api/conversations/${convId}`);
    conv = d.conversation; members = d.members;
    for (const mm of members) reads.set(mm.user.id, mm.last_read_id);
    myRead = reads.get(state.me.id) || 0;
  }
  try {
    await loadDetails();
    const r = await get(`/api/conversations/${convId}/messages`);
    msgs = r.items; hasMore = r.has_more;
  } catch { layout.chat(false); root.replaceChildren(empty('Không tìm thấy cuộc trò chuyện', 'Cuộc trò chuyện không tồn tại hoặc bạn không còn trong đó.')); return; }
  if (!alive) return;

  const isGroup = () => conv.kind === 'group';
  const headTitle = h('b', null);
  const info = h('button', { class: 'icon-btn', 'aria-label': 'Thông tin nhóm', onclick: groupInfo }, icon('users'));
  const peerLink = () => (!isGroup() && conv.peer ? `#/u/${conv.peer.username}` : null);
  const head = h('div', { class: 'chat-head' }, h('a', { class: 'icon-btn', href: '#/messages', 'aria-label': 'Quay lại' }, icon('back')),
    h('a', { class: 'row grow', href: peerLink() || '#/messages/' + convId, onclick: (e) => { if (isGroup()) { e.preventDefault(); groupInfo(); } } }, convAvatar(conv), headTitle), isGroup() && info);
  const box = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const ta = h('textarea', { rows: 1, maxLength: 4000, placeholder: 'Nhắn tin...', 'aria-label': 'Nội dung tin nhắn', enterkeyhint: 'send',
    oninput: () => grow(),
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } } });
  const sendBtn = h('button', { class: 'btn primary', 'aria-label': 'Gửi', onclick: send }, icon('send'));
  root.replaceChildren(head, box, h('div', { class: 'composer-chat' }, ta, sendBtn));
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };

  const topSentinel = h('div', { class: 'sentinel' });
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting) loadOlder(); }, { root: box, rootMargin: '200px' });

  function statusLine() {
    const pend = pendingFor(convId);
    if (pend.length) {
      const failed = pend.find((p) => p.failed);
      if (failed) return h('div', { class: 'status' }, 'Chưa gửi được: ' + failed.error, h('button', { onclick: () => retry(failed.cid) }, 'Gửi lại'), h('button', { onclick: () => discard(failed.cid) }, 'Xóa'));
      return h('div', { class: 'status' }, state.online ? 'Đang gửi…' : 'Đang chờ có mạng để gửi…');
    }
    const last = msgs[msgs.length - 1];
    if (!last || last.kind !== 'text' || !last.sender || last.sender.id !== state.me.id) return null;
    const seen = members.filter((m) => m.user.id !== state.me.id && (reads.get(m.user.id) || 0) >= last.id).map((m) => m.user.display_name);
    if (!isGroup()) return h('div', { class: 'status' }, seen.length ? 'Đã xem' : 'Đã gửi');
    return h('div', { class: 'status' }, seen.length ? `Đã xem bởi ${seen.length > 3 ? seen.slice(0, 3).join(', ') + ` và ${seen.length - 3} người khác` : seen.join(', ')}` : 'Đã gửi');
  }

  function render({ stick } = {}) {
    headTitle.textContent = conv.title;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const prevH = box.scrollHeight, prevTop = box.scrollTop;
    const frag = document.createDocumentFragment();
    if (hasMore) frag.append(topSentinel);
    let lastDay = '', lastSender = null;
    const mineId = state.me.id;
    const bubble = (m, extra = '') => {
      const mine = m.sender && m.sender.id === mineId;
      const showName = isGroup() && !mine && m.sender && lastSender !== m.sender.id;
      return h('div', { class: `msg ${mine ? 'me' : ''} ${extra}`, title: fullTime(m.created_at) }, showName && h('span', { class: 'from' }, m.sender.display_name), rich(m.body));
    };
    for (const m of msgs) {
      const d = dayLabel(m.created_at);
      if (d !== lastDay) { frag.append(h('div', { class: 'day' }, d)); lastDay = d; lastSender = null; }
      if (m.kind === 'system') { frag.append(h('div', { class: 'sys' }, m.body)); lastSender = null; continue; }
      frag.append(bubble(m)); lastSender = m.sender ? m.sender.id : null;
    }
    for (const p of pendingFor(convId)) frag.append(h('div', { class: `msg me ${p.failed ? 'failed' : 'pending'}` }, rich(p.body)));
    const st = statusLine(); if (st) frag.append(st);
    box.replaceChildren(frag);
    if (hasMore) io.observe(topSentinel);
    if (stick || nearBottom) box.scrollTop = box.scrollHeight;
    else box.scrollTop = prevTop + (box.scrollHeight - prevH) * (loadingOlder ? 1 : 0);
  }

  async function loadOlder() {
    if (loadingOlder || !hasMore || !msgs.length) return;
    loadingOlder = true;
    try {
      const r = await get(`/api/conversations/${convId}/messages?before=${msgs[0].id}`);
      msgs = [...r.items, ...msgs]; hasMore = r.has_more;
      render();
    } catch (e) { toast(e.message, 'error'); }
    loadingOlder = false;
  }

  function addMessage(m) {
    if (m.conv_id !== convId || msgs.some((x) => x.id === m.id)) return false;
    if (m.client_id) ack(m.client_id);
    msgs.push(m); msgs.sort((a, b) => a.id - b.id);
    return true;
  }

  const markRead = debounce(async () => {
    if (!alive || document.hidden || !msgs.length) return;
    const last = msgs[msgs.length - 1].id;
    if (last <= myRead) return;
    myRead = last;
    try { const r = await post(`/api/conversations/${convId}/read`, { upto: last }); setCounters({ messages: r.messages }); } catch { /* lần sau thử lại */ }
  }, 300);

  function send() {
    const text = ta.value.trim();
    if (!text) return;
    enqueue(convId, text);
    ta.value = ''; grow(); render({ stick: true }); ta.focus();
  }

  async function catchUp() { // sau khi mất kết nối: lấy phần đã lỡ
    try {
      const last = msgs.length ? msgs[msgs.length - 1].id : 0;
      const r = last ? await get(`/api/conversations/${convId}/messages?after=${last}`) : await get(`/api/conversations/${convId}/messages`);
      let changed = false; r.items.forEach((m) => { changed = addMessage(m) || changed; });
      await loadDetails();
      render({ stick: changed }); markRead();
    } catch (e) { if (e.status === 404) location.hash = '#/messages'; }
  }

  async function groupInfo() {
    await loadDetails().catch(() => {});
    const owner = conv.owner_id === state.me.id;
    const body = h('div');
    const m = modal(body, { title: conv.title });
    const paint = () => {
      const memberList = h('div', { class: 'card list' }, members.map((mm) => h('div', { class: 'item' }, avatar(mm.user),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, mm.user.display_name, mm.user.id === state.me.id && ' (bạn)'), h('div', { class: 'muted small' }, '@' + mm.user.username + (mm.owner ? ' · chủ nhóm' : ''))),
        owner && mm.user.id !== state.me.id && h('button', { class: 'btn small danger', onclick: async () => {
          if (!(await confirmBox(`Xóa ${mm.user.display_name} khỏi nhóm?`, { ok: 'Xóa', danger: true }))) return;
          try { await del(`/api/conversations/${convId}/members/${mm.user.id}`); await loadDetails(); render(); paint(); } catch (e) { toast(e.message, 'error'); }
        } }, 'Xóa'))));
      const nameIn = h('input', { type: 'text', maxLength: 60, value: conv.name || '' });
      body.replaceChildren(
        owner && h('div', { class: 'row' }, nameIn, h('button', { class: 'btn small', onclick: async () => {
          try { const r = await patch(`/api/conversations/${convId}`, { name: nameIn.value }); conv = r.conversation; await loadDetails(); render(); toast('Đã đổi tên nhóm'); } catch (e) { toast(e.message, 'error'); }
        } }, 'Lưu')),
        h('div', { class: 'section-title' }, `Thành viên (${members.length})`), memberList,
        owner && h('div', null, h('div', { class: 'section-title' }, 'Thêm thành viên'),
          userPicker(async (u) => { try { await post(`/api/conversations/${convId}/members`, { username: u.username }); await loadDetails(); render(); paint(); toast(`Đã thêm ${u.display_name}`); } catch (e) { toast(e.message, 'error'); } },
            { exclude: members.map((x) => x.user.username) }).el),
        h('div', { class: 'actions' }, h('button', { class: 'btn danger', onclick: async () => {
          if (!(await confirmBox('Rời khỏi nhóm này?', { ok: 'Rời nhóm', danger: true }))) return;
          try { await del(`/api/conversations/${convId}/members/${state.me.id}`); m.close(); location.hash = '#/messages'; } catch (e) { toast(e.message, 'error'); }
        } }, 'Rời nhóm')));
    };
    paint();
  }

  const offs = [
    on('ws:message', (e) => { if (addMessage(e.message)) { render({ stick: true }); if (e.message.sender && e.message.sender.id !== state.me.id) markRead(); } }),
    on('outbox:sent', ({ message }) => { if (addMessage(message)) render({ stick: true }); else render(); }),
    on('outbox:change', () => render({ stick: true })),
    on('ws:read', (e) => { if (e.conv_id === convId) { reads.set(e.user_id, e.upto); render(); } }),
    on('ws:conv', async (e) => { if (!e.conv_id || e.conv_id === convId) { try { await loadDetails(); const r = await get(`/api/conversations/${convId}/messages?after=${msgs.length ? msgs[msgs.length - 1].id : 0}`); r.items.forEach(addMessage); render({ stick: true }); } catch (x) { if (x.status === 404) location.hash = '#/messages'; } } }),
    on('sync', catchUp),
  ];
  const onVis = () => { if (!document.hidden) markRead(); };
  document.addEventListener('visibilitychange', onVis);

  render({ stick: true });
  markRead();
  return () => { alive = false; io.disconnect(); offs.forEach((f) => f()); document.removeEventListener('visibilitychange', onVis); layout.chat(false); };
}
