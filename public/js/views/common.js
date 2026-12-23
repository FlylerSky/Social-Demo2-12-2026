import { h, avatar, icon, toast, debounce, spinner, empty } from '../dom.js';
import { get, post, del } from '../api.js';
import { state } from '../state.js';

export const VIS = [
  { v: 'public', label: 'Mọi người', icon: 'globe', desc: 'Ai trên Twelve cũng xem được' },
  { v: 'followers', label: 'Người theo dõi', icon: 'users', desc: 'Chỉ những người đang theo dõi bạn' },
  { v: 'close', label: 'Bạn thân', icon: 'star', desc: 'Chỉ những người trong danh sách bạn thân' },
  { v: 'me', label: 'Chỉ mình tôi', icon: 'lock', desc: 'Chỉ bạn xem được' },
];
export const visOf = (v) => VIS.find((x) => x.v === v) || VIS[0];

export function userItem(u, right) {
  return h('a', { class: 'item', href: `#/u/${u.username}` }, avatar(u),
    h('div', { class: 'grow' }, h('div', { class: 'name' }, u.display_name, u.is_private && [' ', icon('lock', 'vis')]), h('div', { class: 'muted small' }, '@' + u.username)),
    right);
}

const FOLLOW_LABEL = { none: 'Theo dõi', pending: 'Đã gửi yêu cầu', accepted: 'Đang theo dõi' };
export function followButton(username, status, { small = true, onChange } = {}) {
  let s = status;
  const b = h('button', { class: `btn ${small ? 'small' : ''} ${s === 'none' ? 'primary' : ''}`, onclick: async (e) => {
    e.preventDefault(); e.stopPropagation();
    b.disabled = true;
    try {
      const r = s === 'none' ? await post(`/api/users/${username}/follow`) : await del(`/api/users/${username}/follow`);
      s = r.status; paint(); onChange && onChange(s);
    } catch (err) { toast(err.message, 'error'); }
    b.disabled = false;
  } });
  function paint() { b.textContent = FOLLOW_LABEL[s]; b.classList.toggle('primary', s === 'none'); }
  paint();
  return b;
}

export function suggestions(title = 'Gợi ý theo dõi') {
  const box = h('div', { class: 'card list' });
  const wrap = h('div', null, h('div', { class: 'section-title' }, title), box);
  get('/api/suggestions').then((r) => {
    if (!r.items.length) return wrap.remove();
    r.items.forEach((u) => box.append(userItem(u, followButton(u.username, 'none'))));
  }).catch(() => wrap.remove());
  return wrap;
}

// Ô tìm người để chọn (nhắn tin, thêm vào nhóm, bạn thân...). Bỏ trống thì liệt kê những người mình đang theo dõi.
export function userPicker(onPick, { exclude = [], placeholder = 'Tìm theo tên hoặc @tên người dùng' } = {}) {
  const out = h('div', { class: 'list card' });
  const input = h('input', { type: 'search', placeholder, 'aria-label': 'Tìm người', autocomplete: 'off' });
  let seq = 0;
  async function run() {
    const my = ++seq, q = input.value.trim();
    out.replaceChildren(spinner());
    try {
      const items = q ? (await get(`/api/search?q=${encodeURIComponent(q)}`)).users : (await get(`/api/users/${state.me.username}/following`)).items;
      if (my !== seq) return;
      const shown = items.filter((u) => !exclude.includes(u.username));
      out.replaceChildren(...(shown.length ? shown.map((u) => h('button', { class: 'item', type: 'button', onclick: () => onPick(u) }, avatar(u),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, u.display_name), h('div', { class: 'muted small' }, '@' + u.username)))) : [empty('Không có kết quả', q ? 'Thử gõ tên khác.' : 'Hãy theo dõi vài người hoặc gõ để tìm.')]));
    } catch (e) { if (my === seq) out.replaceChildren(empty('Không tải được', e.message)); }
  }
  input.addEventListener('input', debounce(run, 250));
  run();
  return { el: h('div', null, input, h('div', { class: 'section-title' }, 'Kết quả'), out), input };
}
