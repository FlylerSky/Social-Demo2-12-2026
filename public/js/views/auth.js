import { h, logo, dial } from '../dom.js';
import { post } from '../api.js';

const field = (label, input) => h('label', { class: 'field' }, h('span', null, label), input);

function page(title, sub, form, links) {
  return h('div', { class: 'auth' },
    h('div', { class: 'hero' }, h('span', { class: 'logo' }, dial(), 'twelve'), h('p', null, sub)),
    h('div', { class: 'card pad' }, h('h2', null, title), form), links && h('div', { class: 'links' }, links));
}

function formFor(fields, submitLabel, run) {
  const err = h('div', { class: 'err', role: 'alert' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, submitLabel);
  const f = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await run(); } catch (x) { err.textContent = x.message; }
    btn.disabled = false;
  } }, ...fields, err, btn);
  return f;
}

export function loginView(root, query, { onAuthed, notice }) {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, placeholder: 'ban@example.com' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const form = formFor([field('Email', email), field('Mật khẩu', pw)], 'Đăng nhập', async () => {
    const r = await post('/api/auth/login', { email: email.value, password: pw.value });
    onAuthed(r.user);
  });
  root.replaceChildren(page('Đăng nhập', 'Mạng xã hội nhỏ cho những người quen biết nhau.', [notice && h('p', { class: 'hint' }, notice), form],
    [h('a', { href: '#/forgot' }, 'Quên mật khẩu?'), h('a', { href: '#/register' }, 'Có mã mời? Đăng ký')]));
  email.focus();
}

export function registerView(root, query, { onAuthed }) {
  const invite = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', required: true, placeholder: 'TW-XXXX-XXXX', value: query.get('invite') || '' });
  const display = h('input', { type: 'text', maxLength: 40, autocomplete: 'name', required: true });
  const username = h('input', { type: 'text', maxLength: 20, autocomplete: 'username', autocapitalize: 'none', required: true, placeholder: 'chữ không dấu, số, _' });
  const email = h('input', { type: 'email', autocomplete: 'email', required: true });
  const pw = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8, required: true });
  const form = formFor([field('Mã mời', invite), field('Tên hiển thị', display), field('Tên người dùng', username), field('Email', email), field('Mật khẩu (ít nhất 8 ký tự)', pw)], 'Tạo tài khoản', async () => {
    const r = await post('/api/auth/register', { invite: invite.value, display_name: display.value, username: username.value, email: email.value, password: pw.value });
    onAuthed(r.user, true);
  });
  root.replaceChildren(page('Tạo tài khoản', 'Twelve chỉ vào được bằng mã mời, mỗi mã dùng một lần.', form, [h('a', { href: '#/login' }, 'Đã có tài khoản? Đăng nhập')]));
  (invite.value ? display : invite).focus();
}

export function forgotView(root) {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const done = h('p', { class: 'hint hidden' });
  const form = formFor([field('Email đăng ký', email)], 'Tạo link đặt lại mật khẩu', async () => {
    await post('/api/auth/forgot', { email: email.value });
    done.classList.remove('hidden');
    done.textContent = 'Xong. Twelve chưa có dịch vụ gửi email nên link đặt lại mật khẩu được in ra cửa sổ terminal của máy chủ. Hãy nhờ người chạy máy chủ gửi link đó cho bạn.';
  });
  root.replaceChildren(page('Quên mật khẩu', 'Đặt lại mật khẩu bằng link một lần.', [form, done], [h('a', { href: '#/login' }, 'Quay lại đăng nhập')]));
  email.focus();
}

export function resetView(root, query) {
  const token = query.get('token') || '';
  const pw = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8, required: true });
  const form = formFor([field('Mật khẩu mới (ít nhất 8 ký tự)', pw)], 'Đặt mật khẩu mới', async () => {
    await post('/api/auth/reset', { token, password: pw.value });
    location.hash = '#/login?reset=1';
  });
  root.replaceChildren(page('Đặt lại mật khẩu', 'Sau khi đổi, mọi thiết bị đang đăng nhập sẽ bị đăng xuất.', form, [h('a', { href: '#/login' }, 'Quay lại đăng nhập')]));
  pw.focus();
}
