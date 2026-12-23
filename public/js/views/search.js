import { h, icon, spinner, empty, debounce } from '../dom.js';
import { get } from '../api.js';
import { userItem, suggestions, followButton } from './common.js';

export function searchView(root, m, query) {
  const input = h('input', { type: 'search', placeholder: 'Tìm người hoặc #hashtag', 'aria-label': 'Tìm kiếm', autocomplete: 'off', value: query.get('q') || '' });
  const out = h('div');
  root.append(input, out);
  let seq = 0;
  async function run() {
    const q = input.value.trim(), my = ++seq;
    if (!q) { out.replaceChildren(suggestions('Người bạn có thể biết')); return; }
    out.replaceChildren(spinner());
    try {
      const r = await get(`/api/search?q=${encodeURIComponent(q)}`);
      if (my !== seq) return;
      out.replaceChildren();
      if (r.tags.length) out.append(h('div', { class: 'section-title' }, 'Hashtag'), h('div', { class: 'card pad row' }, ...r.tags.map((t) => h('a', { class: 'chip', href: `#/tag/${encodeURIComponent(t)}` }, '#' + t))));
      if (r.users.length) out.append(h('div', { class: 'section-title' }, 'Mọi người'), h('div', { class: 'card list' }, r.users.map((u) => userItem(u, followButton(u.username, 'none')))));
      if (!r.tags.length && !r.users.length) out.append(empty('Không tìm thấy gì', 'Thử gõ tên khác, hoặc bỏ dấu cũng được.'));
    } catch (e) { if (my === seq) out.replaceChildren(empty('Không tìm kiếm được', e.message)); }
  }
  input.addEventListener('input', debounce(run, 250));
  run(); input.focus();
}
