import { h, avatar, icon, spinner, empty, toast, modal, confirmBox, sheet } from '../dom.js';
import { get, post, put, del } from '../api.js';
import { state } from '../state.js';
import { followButton, userItem } from './common.js';
import { postList } from './feed.js';

function usersModal(title, url) {
  const list = h('div', { class: 'list card' });
  const more = h('button', { class: 'btn small block hidden' }, 'Xem thêm');
  const m = modal([list, h('div', { class: 'section-title' }, ''), more], { title });
  let next = 0;
  async function load() {
    more.disabled = true;
    try {
      const r = await get(`${url}?before=${next}`);
      if (r.locked) list.replaceChildren(empty('Tài khoản riêng tư', 'Theo dõi để xem danh sách này.'));
      else { r.items.forEach((u) => list.append(userItem(u))); if (!list.children.length) list.append(empty('Chưa có ai', '')); }
      next = r.next || 0; more.classList.toggle('hidden', !r.next);
    } catch (e) { toast(e.message, 'error'); }
    more.disabled = false;
  }
  list.addEventListener('click', (e) => { if (e.target.closest('a')) m.close(); });
  more.onclick = load; list.append(spinner()); load().then(() => list.querySelector('.spinner')?.remove());
}

export async function profileView(root, { 1: username }) {
  let stop = null;
  async function render() {
    stop && stop(); stop = null;
    root.replaceChildren(spinner());
    let d;
    try { d = await get(`/api/users/${encodeURIComponent(username)}`); }
    catch { root.replaceChildren(empty('Không tìm thấy người dùng', 'Tài khoản này không tồn tại.')); return; }
    root.replaceChildren();
    const u = d.user;
    const actions = h('div', { class: 'profile-actions' });
    if (d.is_me) {
      actions.append(h('a', { class: 'btn', href: '#/settings' }, icon('gear'), 'Chỉnh sửa hồ sơ'));
    } else {
      actions.append(
        followButton(u.username, d.relation.following, { small: false, onChange: (s) => { if (s === 'accepted' || s === 'none') render(); } }),
        h('button', { class: 'btn', onclick: async (e) => {
          e.target.disabled = true;
          try { const r = await post('/api/conversations/direct', { username: u.username }); location.hash = `#/messages/${r.conversation.id}`; }
          catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
        } }, icon('chat'), 'Nhắn tin'),
        h('button', { class: 'icon-btn', 'aria-label': 'Thêm tùy chọn', onclick: () => sheet([
          { icon: 'star', label: d.relation.close_friend ? 'Xóa khỏi bạn thân' : 'Thêm vào bạn thân', run: async () => {
            try { await (d.relation.close_friend ? del : put)(`/api/close-friends/${u.username}`); toast(d.relation.close_friend ? 'Đã xóa khỏi bạn thân' : 'Đã thêm vào bạn thân'); render(); } catch (e) { toast(e.message, 'error'); }
          } },
          { icon: 'block', label: `Chặn @${u.username}`, danger: true, run: async () => {
            if (!(await confirmBox(`Chặn @${u.username}? Hai bên sẽ không còn thấy nhau trên Twelve.`, { ok: 'Chặn', danger: true }))) return;
            try { await post(`/api/blocks/${u.username}`); toast('Đã chặn'); location.hash = '#/'; } catch (e) { toast(e.message, 'error'); }
          } },
        ]) }, icon('dots')));
    }
    const cnt = (n, label, fn) => h('button', { onclick: fn }, h('b', null, n === null ? '–' : String(n)), h('span', { class: 'muted small' }, label));
    root.append(h('div', { class: 'card profile-head' },
      avatar(u, 'l'),
      h('h2', null, u.display_name, u.is_private && [' ', icon('lock', 'vis')]),
      h('div', { class: 'muted' }, '@' + u.username),
      u.bio && h('p', null, u.bio),
      h('div', { class: 'counts' },
        cnt(d.counts.posts, 'bài viết', () => {}),
        cnt(d.counts.followers, 'người theo dõi', () => usersModal('Người theo dõi', `/api/users/${u.username}/followers`)),
        cnt(d.counts.following, 'đang theo dõi', () => usersModal('Đang theo dõi', `/api/users/${u.username}/following`))),
      actions,
      d.relation.follows_me && !d.is_me && h('div', { class: 'hint' }, 'Đang theo dõi bạn')));
    root.append(h('div', { class: 'section-title' }, 'Bài viết'));
    if (d.locked) {
      root.append(h('div', { class: 'card' }, empty('Tài khoản riêng tư', 'Theo dõi và chờ được chấp nhận để xem bài viết.')));
      // vẫn có thể có bài "bạn thân" xem được: thử tải, nếu có thì hiện
    }
    const holder = h('div'); root.append(holder);
    stop = postList(holder, (before) => get(`/api/users/${encodeURIComponent(u.username)}/posts?before=${before}`),
      d.locked ? h('span') : empty('Chưa có bài viết', d.is_me ? 'Bài bạn đăng sẽ hiện ở đây.' : 'Chưa có bài nào bạn xem được.')).stop;
  }
  await render();
  return () => stop && stop();
}
