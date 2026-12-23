// Dựng DOM an toàn: chữ luôn đi qua textNode/textContent, không bao giờ innerHTML với dữ liệu người dùng.
import { tokenize } from './richtext.js';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const $ = (sel, root = document) => root.querySelector(sel);

// ---- biểu tượng (chuỗi tĩnh do mình viết, không phải dữ liệu người dùng) ----
const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z"/>',
  bell: '<path d="M6 17v-6a6 6 0 1 1 12 0v6l1.5 2h-15L6 17z"/><path d="M10 21h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  heart: '<path d="M12 20.5s-8.500-5-9.500-10.700C2 6.400 4.200 4 7 4c2.200 0 3.800 1.200 5 3 1.200-1.800 2.800-3 5-3 2.800 0 5 2.400 4.500 5.800C20.500 15.500 12 20.500 12 20.500z"/>',
  comment: '<path d="M4 5h16v11H9l-5 4V5z"/>',
  share: '<path d="M17 3l4 4-4 4"/><path d="M3 11V9a2 2 0 0 1 2-2h16"/><path d="M7 21l-4-4 4-4"/><path d="M21 13v2a2 2 0 0 1-2 2H3"/>',
  dots: '<circle cx="5" cy="12" r="1.700"/><circle cx="12" cy="12" r="1.700"/><circle cx="19" cy="12" r="1.700"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.800"/><path d="M21 16l-5-5-8 9"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.500 3 14.500 0 18M12 3c-3 3.500-3 14.500 0 18"/>',
  users: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-3.600 2.800-6 6.500-6s6.500 2.400 6.500 6"/><path d="M16 4.500a3.500 3.500 0 0 1 0 7M18 14.500c2.200.700 3.500 2.600 3.500 5.500"/>',
  star: '<path d="M12 3l2.800 5.800 6.200.9-4.500 4.400 1.100 6.200L12 17.400 6.400 20.300l1.100-6.200L3 9.700l6.200-.9L12 3z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4 18-7z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7"/>',
  gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
  block: '<circle cx="12" cy="12" r="9"/><path d="M5.600 5.600l12.800 12.800"/>',
};
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ic ' + cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name] || '';
  if (name === 'dots') s.setAttribute('class', 'ic fill ' + cls);
  return s;
}

export function dial() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 64 64'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<circle class="dial-face" cx="32" cy="32" r="29"/><path class="dial-hand" d="M32 32V12"/><circle class="dial-pin" cx="32" cy="32" r="4"/>';
  return s;
}
export const logo = (href = '#/') => h('a', { class: 'logo', href, 'aria-label': 'Twelve' }, dial(), 'twelve');

export function avatar(user, size = '') {
  if (user && user.avatar) return h('img', { class: `avatar ${size}`, src: user.avatar, alt: '', loading: 'lazy' });
  const initials = ((user && (user.display_name || user.username)) || '?').trim().split(/\s+/).slice(-2).map((w) => [...w][0]).join('').toUpperCase();
  return h('span', { class: `avatar ${size}`, 'aria-hidden': 'true' }, initials);
}

// ---- thời gian ----
export function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return 'vừa xong';
  if (s < 3600) return `${Math.round(s / 60)} phút`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} ngày`;
  const d = new Date(ms);
  return d.toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export const fullTime = (ms) => new Date(ms).toLocaleString('vi-VN');
export const clock = (ms) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
export function dayLabel(ms) {
  const d = new Date(ms), t = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, t)) return 'Hôm nay';
  const y = new Date(t); y.setDate(t.getDate() - 1);
  if (same(d, y)) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
}

// ---- văn bản giàu: link, @nhắc, #hashtag (không dùng innerHTML) ----
export function rich(text) {
  const frag = document.createDocumentFragment();
  for (const k of tokenize(text)) {
    if (k.t === 'text') frag.append(k.v);
    else if (k.t === 'mention') frag.append(h('a', { href: `#/u/${k.v}` }, '@' + k.v));
    else if (k.t === 'tag') frag.append(h('a', { href: `#/tag/${encodeURIComponent(k.v)}` }, '#' + k.v));
    else {
      const shown = k.v.replace(/^https?:\/\//, '').replace(/\/$/, '');
      frag.append(h('a', { href: k.href, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, shown.length > 44 ? shown.slice(0, 43) + '…' : shown));
    }
  }
  return frag;
}

// ---- toast ----
let toasts;
export function toast(msg, kind = '', ms = 3200) {
  if (!toasts) { toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toasts); }
  const t = h('div', { class: `toast ${kind}` }, msg);
  toasts.append(t);
  setTimeout(() => t.remove(), ms);
  return t;
}

// ---- hộp thoại ----
export function modal(content, { title, className = '', backdropClass = '' } = {}) {
  const dlg = h('div', { class: `dialog ${className}`, role: 'dialog', 'aria-modal': 'true' }, title && h('h2', null, title), content);
  const back = h('div', { class: `backdrop ${backdropClass}` }, dlg);
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => { if (closed) return; closed = true; back.remove(); document.removeEventListener('keydown', onKey); if (![...document.querySelectorAll('.backdrop')].length) document.body.classList.remove('lock'); prevFocus && prevFocus.focus && prevFocus.focus(); modalApi.onClose && modalApi.onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const modalApi = { close, el: dlg, onClose: null };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  document.body.classList.add('lock');
  document.body.append(back);
  const f = dlg.querySelector('input, textarea, select'); if (f) f.focus({ preventScroll: true });
  return modalApi;
}

export function confirmBox(message, { ok = 'Đồng ý', danger = false, title = 'Xác nhận' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); m.close(); };
    const m = modal([h('p', null, message), h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => finish(false) }, 'Hủy'),
      h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => finish(true) }, ok))], { title });
    m.onClose = () => finish(false);
  });
}

// Bảng chọn hành động (hợp với điện thoại)
export function sheet(items, title) {
  const m = modal(h('div', { class: 'sheet' }, items.filter(Boolean).map((it) =>
    h('button', { class: `item ${it.danger ? 'danger' : ''}`, onclick: () => { m.close(); it.run(); } }, it.icon && icon(it.icon), h('span', null, it.label)))), { title });
  return m;
}

export function spinner() { return h('div', { class: 'spinner', role: 'progress', 'aria-label': 'Đang tải' }); }
export const empty = (title, text) => h('div', { class: 'empty' }, h('b', null, title), text);

// Tự gọi loader khi cuộn tới cuối danh sách
export function infinite(container, load) {
  let done = false, busy = false;
  const sentinel = h('div', { class: 'sentinel' });
  const spin = spinner();
  container.append(sentinel);
  async function more() {
    if (done || busy) return;
    busy = true; sentinel.before(spin);
    try { done = !(await load()); } catch (e) { toast(e.message, 'error'); done = true; }
    spin.remove(); busy = false;
    if (!done && sentinel.isConnected && sentinel.getBoundingClientRect().top < innerHeight + 300) more();
  }
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting) more(); }, { rootMargin: '400px' });
  io.observe(sentinel);
  more();
  return () => { io.disconnect(); done = true; };
}

// Co ảnh trước khi gửi: đỡ tốn mạng điện thoại và (thêm một lớp nữa) bỏ metadata ngay trên máy
export async function prepareImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || (file.size < 900 * 1024 && file.type !== 'image/jpeg')) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    return blob && blob.size < file.size * 1.2 ? blob : file;
  } catch { return file; }
}

// crypto.randomUUID không có khi mở bằng http://IP-trong-mạng-LAN, nên dùng getRandomValues
export const uid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function copyText(text) {
  try { if (navigator.clipboard && isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* thử cách cũ */ }
  const t = h('textarea', { value: text }); t.style.setProperty('position', 'fixed'); t.style.setProperty('opacity', '0');
  document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* bỏ qua */ }
  t.remove(); return ok;
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
