import { h, avatar, icon, timeAgo, spinner, empty, infinite, toast } from '../dom.js';
import { get, post, del } from '../api.js';
import { setCounters, on } from '../state.js';
import { userItem } from './common.js';

const TEXT = {
  like: 'đã thích bài viết của bạn', comment: 'đã bình luận bài viết của bạn', reply: 'đã trả lời bình luận của bạn',
  mention: 'đã nhắc đến bạn', follow: 'đã bắt đầu theo dõi bạn', follow_request: 'muốn theo dõi bạn', follow_accepted: 'đã chấp nhận yêu cầu theo dõi của bạn',
};

export function notifItem(n) {
  const toPost = n.post && ['like', 'comment', 'reply', 'mention'].includes(n.type);
  const href = toPost ? `#/post/${n.post.id}` : `#/u/${n.actor.username}`;
  const quote = n.comment ? n.comment.snippet : n.type === 'mention' && n.post ? n.post.snippet : n.type === 'like' && n.post ? n.post.snippet : '';
  return h('a', { class: `item notif ${n.read ? '' : 'unread'}`, href }, avatar(n.actor),
    h('div', { class: 'grow' },
      h('p', null, h('b', null, n.actor.display_name), ' ', TEXT[n.type] || 'có hoạt động mới', toPost || !['like', 'comment', 'reply', 'mention'].includes(n.type) ? '' : h('span', { class: 'muted' }, ' (bài viết không còn khả dụng)')),
      quote && h('p', { class: 'small' }, h('q', null, quote)),
      h('div', { class: 'muted small' }, timeAgo(n.created_at))));
}

export function notificationsView(root) {
  const reqBox = h('div');
  const list = h('div', { class: 'card list hidden' }), tail = h('div');
  root.append(reqBox, h('div', { class: 'section-title' }, 'Gần đây'), list, tail);

  get('/api/follow-requests').then((r) => {
    if (!r.items.length) return;
    const box = h('div', { class: 'card list' });
    reqBox.append(h('div', { class: 'section-title' }, `Yêu cầu theo dõi (${r.items.length})`), box);
    for (const u of r.items) {
      const row = userItem(u, h('span', { class: 'row' },
        h('button', { class: 'btn small primary', onclick: async (e) => { e.preventDefault(); try { await post(`/api/follow-requests/${u.id}/accept`); row.remove(); toast('Đã chấp nhận'); } catch (x) { toast(x.message, 'error'); } } }, 'Chấp nhận'),
        h('button', { class: 'btn small', onclick: async (e) => { e.preventDefault(); try { await del(`/api/follow-requests/${u.id}`); row.remove(); } catch (x) { toast(x.message, 'error'); } } }, 'Từ chối')));
      box.append(row);
    }
  }).catch(() => {});

  let before = 0, first = true;
  const stop = infinite(tail, async () => {
    const r = await get(`/api/notifications?before=${before}`);
    list.classList.remove('hidden');
    if (first && !r.items.length) list.replaceChildren(empty('Chưa có thông báo', 'Khi ai đó thích, bình luận, nhắc đến hoặc theo dõi bạn, bạn sẽ thấy ở đây.'));
    r.items.forEach((n) => list.append(notifItem(n)));
    if (first) { first = false; if (r.unread) post('/api/notifications/read').then(() => setCounters({ notifications: 0 })).catch(() => {}); }
    before = r.next;
    return !!r.next;
  });
  const off = on('ws:notification', (e) => {
    list.classList.remove('hidden');
    list.querySelector('.empty')?.remove();
    list.prepend(notifItem(e.notification));
    post('/api/notifications/read').then(() => setCounters({ notifications: 0 })).catch(() => {});
  });
  return () => { stop(); off(); };
}
