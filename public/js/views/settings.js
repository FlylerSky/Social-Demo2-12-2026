import { h, avatar, icon, timeAgo, fullTime, spinner, empty, toast, modal, confirmBox, prepareImage, copyText } from '../dom.js';
import { get, post, patch, put, del, upload } from '../api.js';
import { state } from '../state.js';
import { userItem, userPicker } from './common.js';

const section = (title, ...kids) => h('div', null, h('div', { class: 'section-title' }, title), h('div', { class: 'card pad stack' }, ...kids));
const field = (label, input) => h('label', { class: 'field' }, h('span', null, label), input);

export function settingsView(root, _m, _q, layout) {
  const me = state.me;

  // ---- hồ sơ ----
  const av = h('div', { class: 'row' });
  const paintAv = () => av.replaceChildren(avatar(state.me, 'l'), h('div', { class: 'stack' },
    h('button', { class: 'btn small', onclick: () => file.click() }, icon('image'), 'Đổi ảnh đại diện'),
    state.me.avatar && h('button', { class: 'btn small danger', onclick: async () => { try { await del('/api/me/avatar'); state.me.avatar = null; paintAv(); } catch (e) { toast(e.message, 'error'); } } }, 'Gỡ ảnh')));
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    try { const r = await upload('/api/me/avatar', await prepareImage(f), 'PUT'); state.me.avatar = r.avatar; paintAv(); toast('Đã đổi ảnh đại diện'); } catch (e) { toast(e.message, 'error'); }
  } });
  const dn = h('input', { type: 'text', maxLength: 40, value: me.display_name });
  const bio = h('textarea', { rows: 3, maxLength: 200, placeholder: 'Vài dòng giới thiệu' }); bio.value = me.bio || '';
  const priv = h('input', { type: 'checkbox', checked: !!me.is_private });
  const perr = h('div', { class: 'err' });
  const profile = section('Hồ sơ', av, file, field('Tên hiển thị', dn), field('Giới thiệu', bio),
    h('label', { class: 'switch' }, h('span', null, h('b', null, 'Tài khoản riêng tư'), h('div', { class: 'hint' }, 'Người khác phải được bạn duyệt mới theo dõi và xem bài của bạn được.')), priv),
    perr, h('button', { class: 'btn primary', onclick: async (e) => {
      e.target.disabled = true; perr.textContent = '';
      try { const r = await patch('/api/me', { display_name: dn.value, bio: bio.value, is_private: priv.checked }); Object.assign(state.me, r.user); toast('Đã lưu hồ sơ'); } catch (x) { perr.textContent = x.message; }
      e.target.disabled = false;
    } }, 'Lưu hồ sơ'));
  paintAv();

  // ---- bạn thân ----
  const closeBox = h('div', { class: 'list' });
  async function loadClose() {
    closeBox.replaceChildren(spinner());
    try {
      const r = await get('/api/close-friends');
      closeBox.replaceChildren(...(r.items.length ? r.items.map((u) => userItem(u, h('button', { class: 'btn small', onclick: async (e) => { e.preventDefault(); await del(`/api/close-friends/${u.username}`); loadClose(); } }, 'Xóa'))) : [empty('Chưa có ai', 'Chỉ những người trong danh sách này xem được bài bạn đặt ở chế độ "Bạn thân".')]));
    } catch (e) { closeBox.replaceChildren(empty('Không tải được', e.message)); }
  }
  const close = section('Bạn thân', closeBox, h('button', { class: 'btn small', onclick: () => {
    const m = modal(userPicker(async (u) => { try { await put(`/api/close-friends/${u.username}`); m.close(); loadClose(); toast(`Đã thêm ${u.display_name}`); } catch (e) { toast(e.message, 'error'); } }).el, { title: 'Thêm bạn thân' });
  } }, icon('plus'), 'Thêm bạn thân'));
  loadClose();

  // ---- mã mời ----
  const inviteBox = h('div', { class: 'codes stack' });
  get('/api/me/invites').then((r) => inviteBox.replaceChildren(...r.items.map((i) => h('div', { class: 'row' },
    h('code', { class: i.used ? 'used' : '' }, i.code), h('span', { class: 'grow muted small' }, i.used ? (i.used_by ? `đã dùng bởi @${i.used_by}` : 'đã dùng') : ''),
    !i.used && h('button', { class: 'btn small', onclick: async () => { toast((await copyText(`${location.origin}/#/register?invite=${i.code}`)) ? 'Đã chép link mời' : 'Không chép được, hãy chép tay mã'); } }, 'Chép link mời'))))).catch(() => {});
  const invites = section('Mã mời của bạn', h('p', { class: 'hint' }, 'Mỗi người có 3 mã, mỗi mã mời được đúng một người.'), inviteBox);

  // ---- thiết bị ----
  const devBox = h('div', { class: 'list' });
  async function loadDevices() {
    try {
      const r = await get('/api/me/sessions');
      devBox.replaceChildren(...r.items.map((s) => h('div', { class: 'item' }, h('div', { class: 'grow' },
        h('div', { class: 'name' }, s.device, s.current && h('span', { class: 'chip' }, 'Thiết bị này')),
        h('div', { class: 'muted small', title: fullTime(s.last_seen) }, `${s.ip || 'không rõ IP'} · hoạt động ${timeAgo(s.last_seen)} trước`)),
        !s.current && h('button', { class: 'btn small danger', onclick: async () => { try { await del(`/api/me/sessions/${s.id}`); loadDevices(); } catch (e) { toast(e.message, 'error'); } } }, 'Đăng xuất'))));
    } catch (e) { devBox.replaceChildren(empty('Không tải được', e.message)); }
  }
  const devices = section('Thiết bị đang đăng nhập', devBox, h('button', { class: 'btn small', onclick: async () => {
    if (!(await confirmBox('Đăng xuất khỏi tất cả thiết bị khác?', { ok: 'Đăng xuất' }))) return;
    try { const r = await post('/api/me/sessions/revoke-others'); toast(`Đã đăng xuất ${r.revoked} thiết bị`); loadDevices(); } catch (e) { toast(e.message, 'error'); }
  } }, 'Đăng xuất các thiết bị khác'));
  loadDevices();

  // ---- đổi mật khẩu ----
  const cur = h('input', { type: 'password', autocomplete: 'current-password' });
  const nw = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8 });
  const pwerr = h('div', { class: 'err' });
  const password = section('Đổi mật khẩu', field('Mật khẩu hiện tại', cur), field('Mật khẩu mới', nw), h('p', { class: 'hint' }, 'Đổi mật khẩu sẽ đăng xuất mọi thiết bị khác.'), pwerr,
    h('button', { class: 'btn', onclick: async (e) => {
      e.target.disabled = true; pwerr.textContent = '';
      try { const r = await post('/api/me/password', { current: cur.value, next: nw.value }); cur.value = ''; nw.value = ''; toast(`Đã đổi mật khẩu, đăng xuất ${r.revoked} thiết bị khác`); loadDevices(); } catch (x) { pwerr.textContent = x.message; }
      e.target.disabled = false;
    } }, 'Đổi mật khẩu'));

  // ---- đã chặn ----
  const blockBox = h('div', { class: 'list' });
  async function loadBlocks() {
    try {
      const r = await get('/api/blocks');
      blockBox.replaceChildren(...(r.items.length ? r.items.map((u) => h('div', { class: 'item' }, avatar(u), h('div', { class: 'grow' }, h('div', { class: 'name' }, u.display_name), h('div', { class: 'muted small' }, '@' + u.username)),
        h('button', { class: 'btn small', onclick: async () => { await del(`/api/blocks/${u.username}`); loadBlocks(); toast('Đã bỏ chặn'); } }, 'Bỏ chặn'))) : [empty('Bạn chưa chặn ai', '')]));
    } catch (e) { blockBox.replaceChildren(empty('Không tải được', e.message)); }
  }
  const blocks = section('Đã chặn', blockBox, h('p', { class: 'hint' }, 'Người bị chặn không biết mình bị chặn: với họ, bạn như không tồn tại.'));
  loadBlocks();

  // ---- xóa tài khoản ----
  const danger = section('Xóa tài khoản', h('p', { class: 'hint' }, 'Xóa vĩnh viễn hồ sơ, bài viết, ảnh, bình luận và tin nhắn của bạn. Không thể khôi phục.'),
    h('button', { class: 'btn danger', onclick: () => {
      const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Nhập mật khẩu để xác nhận' });
      const err = h('div', { class: 'err' });
      const m = modal([h('p', null, 'Tài khoản của bạn sẽ bị xóa ngay.'), pw, err, h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Hủy'),
        h('button', { class: 'btn danger', onclick: async (e) => {
          e.target.disabled = true;
          try { await post('/api/me/delete', { password: pw.value }); m.close(); layout.loggedOut('Tài khoản đã được xóa.'); } catch (x) { err.textContent = x.message; e.target.disabled = false; }
        } }, 'Xóa vĩnh viễn'))], { title: 'Xóa tài khoản?' });
    } }, icon('trash'), 'Xóa tài khoản của tôi'));

  const ver = h('div', { class: 'hint' }, 'Twelve');
  fetch('/version.json').then((r) => r.json()).then((v) => { ver.textContent = `Twelve ${v.version}`; }).catch(() => {});
  root.append(profile, close, invites, devices, password, blocks, danger,
    h('div', { class: 'stack' }, h('div', null), h('button', { class: 'btn block', onclick: () => layout.logout() }, 'Đăng xuất'), ver));
}
