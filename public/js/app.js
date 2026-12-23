import { h, $, icon, logo, empty, toast, spinner, avatar } from './dom.js';
import { get, post } from './api.js';
import { state, on, emit, setCounters } from './state.js';
import { connect, disconnect } from './realtime.js';
import { loadOutbox, resetOutbox } from './outbox.js';
import { loginView, registerView, forgotView, resetView } from './views/auth.js';
import { feedView, tagView, postView } from './views/feed.js';
import { profileView } from './views/profile.js';
import { searchView } from './views/search.js';
import { notificationsView } from './views/notifications.js';
import { messagesView, chatView } from './views/messages.js';
import { settingsView } from './views/settings.js';

const app = document.getElementById('app');
const AUTH_ROUTES = { login: loginView, register: registerView, forgot: forgotView, reset: resetView };

const ROUTES = [
  [/^\/$/, { title: '', tab: 'home', view: feedView }],
  [/^\/search$/, { title: 'Tìm kiếm', tab: 'search', view: searchView }],
  [/^\/tag\/([^/]+)$/, { title: 'Hashtag', tab: 'search', back: true, view: tagView }],
  [/^\/u\/([^/]+)$/, { title: 'Trang cá nhân', tab: 'me', back: true, view: profileView }],
  [/^\/post\/(\d+)$/, { title: 'Bài viết', back: true, view: postView }],
  [/^\/notifications$/, { title: 'Thông báo', tab: 'notif', view: notificationsView }],
  [/^\/messages$/, { title: 'Tin nhắn', tab: 'chat', view: messagesView }],
  [/^\/messages\/(\d+)$/, { title: 'Tin nhắn', tab: 'chat', chat: true, view: chatView }],
  [/^\/settings$/, { title: 'Cài đặt', back: true, view: settingsView }],
];

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path: path || '/', query: new URLSearchParams(qs) };
}

// ---------------- khung giao diện sau khi đăng nhập ----------------
let shell = null, cleanup = null, navSeq = 0, notice = '';

function buildShell() {
  const title = h('h1', null);
  const back = h('button', { class: 'icon-btn hidden', 'aria-label': 'Quay lại', onclick: () => (history.length > 1 ? history.back() : (location.hash = '#/')) }, icon('back'));
  const top = h('header', { class: 'top' }, back, logo(), title, h('a', { class: 'icon-btn', href: '#/settings', 'aria-label': 'Cài đặt' }, icon('gear')));
  const offline = h('div', { class: 'offline hidden', role: 'status' }, 'Mất kết nối, đang thử nối lại…');
  const view = h('main', { class: 'main', id: 'view' });
  const tab = (id, href, ic, label) => h('a', { class: 'tab', href, dataset: { tab: id } }, icon(ic), h('span', null, label), h('span', { class: 'badge hidden' }));
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Điều hướng chính' },
    tab('home', '#/', 'home', 'Trang chủ'), tab('search', '#/search', 'search', 'Tìm kiếm'), tab('chat', '#/messages', 'chat', 'Tin nhắn'),
    tab('notif', '#/notifications', 'bell', 'Thông báo'), tab('me', `#/u/${state.me.username}`, 'user', 'Cá nhân'));
  app.replaceChildren(top, offline, view, tabs);
  return { top, title, back, offline, view, tabs };
}

function paintCounters() {
  if (!shell) return;
  const set = (id, n) => { const b = $(`[data-tab="${id}"] .badge`, shell.tabs); b.textContent = n > 99 ? '99+' : String(n); b.classList.toggle('hidden', !n); };
  set('chat', state.counters.messages); set('notif', state.counters.notifications);
  const n = state.counters.messages + state.counters.notifications;
  document.title = (n ? `(${n}) ` : '') + 'Twelve';
}
on('counters', paintCounters);
on('online', (v) => shell && shell.offline.classList.toggle('hidden', v));

const layout = {
  chat(on_) { document.body.classList.toggle('in-chat', on_); shell && shell.view.classList.toggle('chat', on_); },
  async logout() { try { await post('/api/auth/logout'); } catch { /* vẫn thoát */ } layout.loggedOut(); },
  loggedOut(msg = '') { endSession(); notice = msg; location.hash = '#/login'; route(); },
};

async function route() {
  const seq = ++navSeq;
  cleanup && cleanup(); cleanup = null;
  const { path, query } = parseHash();
  const authName = path.replace(/^\//, '');

  if (!state.me) {
    const v = AUTH_ROUTES[authName];
    if (!v) { location.replace('#/login'); return; }
    document.body.classList.remove('in-chat');
    v(app, query, { onAuthed: startSession, notice: query.get('reset') ? 'Đã đặt lại mật khẩu. Hãy đăng nhập.' : notice });
    notice = '';
    return;
  }
  if (AUTH_ROUTES[authName]) { location.replace('#/'); return; }

  const found = ROUTES.map(([re, r]) => [re.exec(path), r]).find(([m]) => m);
  shell.view.replaceChildren();
  layout.chat(false);
  window.scrollTo(0, 0);
  if (!found) { shell.title.textContent = 'Twelve'; shell.view.append(empty('Không tìm thấy trang', 'Đường dẫn này không tồn tại.')); return; }
  const [m, r] = found;
  shell.title.textContent = r.title;
  shell.back.classList.toggle('hidden', !r.back);
  let tabId = r.tab;
  if (r.tab === 'me' && m[1].toLowerCase() !== state.me.username.toLowerCase()) tabId = '';
  shell.tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tabId));
  try {
    const c = await r.view(shell.view, m, query, layout);
    if (seq !== navSeq) { c && c(); return; }
    cleanup = c || null;
  } catch (e) {
    if (seq === navSeq) shell.view.replaceChildren(empty('Có lỗi xảy ra', e.message));
  }
}

// ---------------- phiên đăng nhập ----------------
function startSession(user) {
  state.me = user;
  shell = buildShell();
  paintCounters();
  loadOutbox();
  connect();
  get('/api/me').then((r) => { Object.assign(state.me, r.user); setCounters(r.counters); }).catch(() => {});
  if (['login', 'register', 'forgot', 'reset'].includes(parseHash().path.replace(/^\//, ''))) location.hash = '#/';
  route();
}
function endSession() {
  cleanup && cleanup(); cleanup = null;
  disconnect(); resetOutbox();
  state.me = null; state.counters = { notifications: 0, messages: 0 };
  shell = null; document.body.classList.remove('in-chat'); document.title = 'Twelve';
}

on('unauth', () => { if (state.me) layout.loggedOut('Phiên đăng nhập đã hết hạn hoặc bị đăng xuất từ thiết bị khác. Hãy đăng nhập lại.'); });

// ---------------- sự kiện realtime ----------------
on('ws:counters', (e) => { const { t, ...c } = e; setCounters(c); });
on('sync', () => { get('/api/counters').then(setCounters).catch(() => {}); });

const NOTIF_TEXT = { like: 'đã thích bài viết của bạn', comment: 'đã bình luận bài viết của bạn', reply: 'đã trả lời bình luận của bạn', mention: 'đã nhắc đến bạn', follow: 'đã theo dõi bạn', follow_request: 'muốn theo dõi bạn', follow_accepted: 'đã chấp nhận yêu cầu theo dõi' };
on('ws:notification', (e) => {
  setCounters({ notifications: e.unread });
  if (parseHash().path === '/notifications') return;
  const n = e.notification;
  const t = toast(`${n.actor.display_name} ${NOTIF_TEXT[n.type] || 'có hoạt động mới'}`);
  t.style.setProperty('cursor', 'pointer');
  t.addEventListener('click', () => { location.hash = n.post && n.type !== 'follow' ? `#/post/${n.post.id}` : '#/notifications'; });
});
on('ws:message', (e) => {
  const m = e.message;
  if (!m.sender || m.sender.id === state.me?.id) return;
  if (parseHash().path === `/messages/${m.conv_id}`) return;
  const t = toast(`${m.sender.display_name}: ${m.body.length > 60 ? m.body.slice(0, 59) + '…' : m.body}`);
  t.style.setProperty('cursor', 'pointer');
  t.addEventListener('click', () => { location.hash = `#/messages/${m.conv_id}`; });
});

addEventListener('hashchange', route);

// ---------------- khởi động ----------------
(async function boot() {
  app.replaceChildren(spinner());
  try { const r = await get('/api/me'); state.me = null; startSession(r.user); setCounters(r.counters); }
  catch { state.me = null; if (!parseHash().path.replace(/^\//, '').match(/^(login|register|forgot|reset)$/)) location.replace('#/login'); route(); }
})();
