// Dữ liệu mẫu: dựng bằng chính API của server (nên cũng là một bài thử toàn bộ luồng chạy thật).
import sharp from 'sharp';
import { Client } from './lib/client.js';
import { newInviteCode } from '../server/util.js';

export const DEMO_PASSWORD = 'demo1234';
export const DEMO_USERS = [
  ['an', 'annguyen', 'An Nguyễn', 'Người dựng Twelve. Thích cà phê và code.', false],
  ['binh', 'binh', 'Bình Trần', 'Chụp ảnh đường phố cuối tuần.', false],
  ['chi', 'chi', 'Chi Lê', 'Tài khoản riêng tư: duyệt mới cho theo dõi.', true],
  ['dung', 'dung', 'Dũng Phạm', 'Chạy bộ buổi sáng.', false],
  ['hoa', 'hoa', 'Hoa Võ', 'Đi đâu cũng mang theo máy ảnh.', false],
];

const PALETTES = [['#ff9a3c', '#ff4e6a', '#2b1e6b'], ['#3ad6c4', '#2a7bf0', '#14183d'], ['#ffd34e', '#ff7b54', '#6a2c70'], ['#9be15d', '#00b09b', '#12305a'], ['#f6a6ff', '#6a82fb', '#1b1740'], ['#ffe29f', '#ffa99f', '#48466d']];
async function art(i, w = 1200, h = 800) {
  const [a, b, c] = PALETTES[i % PALETTES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
  <rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * (0.25 + (i % 3) * 0.22)}" cy="${h * 0.38}" r="${h * 0.14}" fill="#fff" opacity=".85"/>
  <path d="M0 ${h * 0.72} L${w * 0.22} ${h * 0.46} L${w * 0.42} ${h * 0.68} L${w * 0.64} ${h * 0.4} L${w * 0.86} ${h * 0.7} L${w} ${h * 0.55} V${h} H0Z" fill="${c}" opacity=".92"/>
  <path d="M0 ${h * 0.85} Q${w * 0.3} ${h * 0.75} ${w * 0.55} ${h * 0.86} T${w} ${h * 0.82} V${h} H0Z" fill="${c}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
async function face(letter, i) {
  const [a, b] = PALETTES[i % PALETTES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="256" height="256" fill="url(#g)"/><circle cx="128" cy="100" r="46" fill="#fff" opacity=".9"/><path d="M40 256c0-60 40-92 88-92s88 32 88 92z" fill="#fff" opacity=".9"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export async function seedDemo(base, db) {
  const root = () => { const code = newInviteCode(); db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,NULL,?)').run(code, Date.now()); return code; };
  const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const users = {};
  const inviteFrom = async (name) => (ok(await users[name].get('/api/me/invites'), 'mã mời')).items.find((i) => !i.used).code;
  const makers = { an: () => root(), binh: () => inviteFrom('an'), chi: () => inviteFrom('binh'), dung: () => inviteFrom('an'), hoa: () => root() };

  for (const [i, [key, u, name, bio, priv]] of DEMO_USERS.entries()) {
    const c = new Client(base, `Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1 demo-${u}`);
    ok(await c.post('/api/auth/register', { invite: await makers[key](), email: `${u}@twelve.test`, username: u, display_name: name, password: DEMO_PASSWORD }), 'đăng ký ' + u);
    ok(await c.patch('/api/me', { bio, is_private: priv }), 'hồ sơ ' + u);
    ok(await c.upload('/api/me/avatar', await face(name, i), 'image/png', 'PUT'), 'avatar ' + u);
    users[key] = c; c.me = key;
  }
  const { an, binh, chi, dung, hoa } = users;
  const A = async (...a) => ok(await a[0], a[1]);

  // theo dõi (chi là tài khoản riêng tư nên cần duyệt; dung để "đang chờ" cho bạn tự bấm duyệt)
  for (const [x, y] of [[an, 'binh'], [binh, 'annguyen'], [dung, 'annguyen'], [hoa, 'annguyen'], [hoa, 'binh'], [an, 'dung'], [binh, 'dung'], [an, 'chi'], [binh, 'chi']]) await A(x.post(`/api/users/${y}/follow`), 'follow');
  const reqs = (await A(chi.get('/api/follow-requests'), 'yêu cầu')).items;
  for (const r of reqs.filter((r) => ['annguyen', 'binh'].includes(r.username))) await A(chi.post(`/api/follow-requests/${r.id}/accept`), 'duyệt');
  await A(dung.post('/api/users/chi/follow'), 'follow chi'); // chi chưa duyệt => còn "đang chờ"
  await A(chi.post('/api/users/annguyen/follow'), 'chi theo dõi an');
  await A(an.put('/api/close-friends/binh'), 'bạn thân'); await A(binh.put('/api/close-friends/annguyen'), 'bạn thân');

  const up = async (c, ids) => { const out = []; for (const i of ids) out.push((await A(c.upload('/api/media', await art(i), 'image/png'), 'ảnh')).id); return out; };
  const P = async (c, body, extra = {}) => (await A(c.post('/api/posts', { body, ...extra }), 'đăng bài')).post;

  // link xem trước nạp sẵn để chạy được cả khi không có mạng
  db.prepare("INSERT OR REPLACE INTO link_previews(url,ok,title,description,site,image_id,fetched_at) VALUES('https://example.com/',1,'Example Domain','Trang ví dụ dùng cho tài liệu. Đây là khung xem trước link do Twelve tự tạo.','example.com',NULL,?)").run(Date.now() + 30 * 86400000);

  const p1 = await P(an, 'Chào cả nhà, Twelve chạy rồi! 🎉 Đây là bản nhỏ để thử với bạn bè. #twelve #khoidau', { images: await up(an, [0]) });
  await P(an, 'Cuối tuần này đi Đà Lạt, ai đi cùng không? #dalat', { visibility: 'followers', images: await up(an, [3, 4]) });
  await P(an, 'Chỉ bạn thân biết thôi nhé: mình sắp đổi việc 🤫', { visibility: 'close' });
  await P(an, 'Ghi chú riêng của mình: nhớ mua cà phê.', { visibility: 'me' });
  await P(an, 'Đọc cái này hay lắm: https://example.com/ (thử khung xem trước link) #doc', {});
  const p2 = await P(binh, 'Quán cà phê mới ở quận 1 ☕ ánh sáng đẹp lắm. @annguyen xem này! #cafe #saigon', { images: await up(binh, [1, 2, 5]) });
  await P(chi, 'Bài đăng của tài khoản riêng tư: chỉ người theo dõi mới thấy. #riengtu');
  await P(dung, 'Sáng nay chạy 10km, chân muốn rụng 😅 #chaybo');
  const p3 = await P(hoa, 'Album Hội An 📸 mình thích nhất tấm cuối. #dulich #hoian', { images: await up(hoa, [2, 0, 5, 1]) });
  await A(dung.post('/api/posts', { repost_of: p1.id, body: 'Ủng hộ bản nhỏ này!', visibility: 'public' }), 'chia sẻ lại');

  // tương tác
  for (const c of [binh, dung, hoa]) await A(c.post(`/api/posts/${p1.id}/like`), 'thích');
  for (const c of [an, hoa, chi]) await A(c.post(`/api/posts/${p2.id}/like`), 'thích');
  await A(an.post(`/api/posts/${p3.id}/like`), 'thích');
  const c1 = (await A(binh.post(`/api/posts/${p1.id}/comments`, { body: 'Chạy mượt đấy! Mình thử rồi, nhắn tin cũng ổn.' }), 'bình luận')).comment;
  await A(an.post(`/api/posts/${p1.id}/comments`, { body: 'Cảm ơn @binh nhé, còn vài chỗ cần chỉnh.', parent_id: c1.id }), 'trả lời');
  await A(dung.post(`/api/posts/${p1.id}/comments`, { body: 'Cho mình xin mã mời cho bạn mình với.' }), 'bình luận');
  await A(an.post(`/api/posts/${p2.id}/comments`, { body: 'Đẹp quá, cuối tuần rủ nhau đi!' }), 'bình luận');

  // nhắn tin
  const dm = (await A(an.post('/api/conversations/direct', { username: 'binh' }), 'tin riêng')).conversation;
  const say = async (c, conv, body, n) => (await A(c.post(`/api/conversations/${conv}/messages`, { body, client_id: `demo-${conv}-${n}-${c.me}` }), 'gửi tin')).message;
  await say(an, dm.id, 'Bình ơi, thử Twelve chưa?', 1);
  await say(binh, dm.id, 'Rồi, mượt phết. Ảnh up lên có bị lộ vị trí không đấy?', 2);
  await say(an, dm.id, 'Không, server xóa hết EXIF/GPS rồi 😎', 3);
  const lastB = await say(binh, dm.id, 'Quá đỉnh. Tối nay cà phê nhé?', 4);
  await A(an.post(`/api/conversations/${dm.id}/read`, { upto: lastB.id }), 'đã xem');
  await say(an, dm.id, 'Ok, 7 giờ ở quán hôm trước.', 5);
  const g = (await A(an.post('/api/conversations/group', { name: 'Hội bạn Twelve', usernames: ['binh', 'dung', 'hoa'] }), 'nhóm')).conversation;
  await say(an, g.id, 'Chào cả nhóm! Đây là nhóm thử nghiệm.', 1);
  const gm = await say(hoa, g.id, 'Hoa đây, thấy tin rồi nha 👋', 2);
  await A(binh.post(`/api/conversations/${g.id}/read`, { upto: gm.id }), 'đã xem');
  await A(dung.post(`/api/conversations/${g.id}/read`, { upto: gm.id }), 'đã xem');
  await say(dung, g.id, 'Dũng cũng ở đây. Ai chạy bộ sáng mai không?', 3);

  // dàn trải thời gian cho giống thật (đã đăng từ vài giờ đến vài ngày trước)
  const now = Date.now();
  const spread = (table, step) => { const max = db.prepare(`SELECT MAX(id) m FROM ${table}`).get().m; db.prepare(`UPDATE ${table} SET created_at = ? - (? - id) * ?`).run(now, max, step); };
  spread('posts', 5400000); spread('comments', 1200000); spread('messages', 240000); spread('notifications', 900000);
  return users;
}
