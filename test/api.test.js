// Test tích hợp: chạy server thật (SQLite tạm) và kiểm tra các yêu cầu quan trọng nhất qua HTTP + WebSocket.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { Client } from '../scripts/lib/client.js';
import { isPublicIp, parseHtmlMeta } from '../server/linkpreview.js';

let t, base, logs = [], site, siteUrl, siteHits = 0;
const png = (w = 120, h = 80, c = '#3355ff') => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
let n = 0;
async function newUser(name, invite) {
  const c = new Client(base, `Mozilla/5.0 (Windows NT 10.0) Chrome/120 test-${name}`);
  const root = invite || (await t.db.prepare('SELECT 1').get(), makeRoot());
  const r = await c.post('/api/auth/register', { invite: root, email: `${name}@test.vn`, username: name, display_name: `Tên ${name}`, password: 'matkhau123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  c.user = r.data.user;
  return c;
}
function makeRoot() {
  const code = `TW-ROOT-${String(++n).padStart(4, '0').replace(/0/g, 'A')}`.slice(0, 12);
  t.db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,NULL,?)').run(code, Date.now());
  return code;
}
const wsOpen = (c) => new Promise((resolve, reject) => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: c.cookie } });
  ws.events = [];
  ws.on('message', (d) => ws.events.push(JSON.parse(d)));
  ws.on('open', () => resolve(ws)); ws.on('error', reject);
});
const until = async (fn, ms = 2000) => { const s = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - s > ms) throw new Error('hết thời gian chờ'); await new Promise((r) => setTimeout(r, 20)); } };

before(async () => {
  site = http.createServer(async (req, res) => {
    siteHits++;
    if (req.url === '/page') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<html><head><title>Trang thường</title><meta property="og:title" content="Tiêu đề &amp; thử"><meta property="og:description" content="Mô tả"><meta property="og:image" content="/img.png"></head></html>`);
    } else if (req.url === '/img.png') { res.setHeader('content-type', 'image/png'); res.end(await png(400, 200, '#ff8800')); }
    else if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', '/page'); res.end(); }
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${site.address().port}`;
  t = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'twelve-test-')), port: 0, host: '127.0.0.1', quiet: true, allowPrivateFetch: true, limits: { regPerHour: 1e6, loginPerIp: 1e6, apiPerMin: 1e6 } });
  t.ctx.log = (...a) => logs.push(a.join(' '));
  base = `http://127.0.0.1:${await t.listen()}`;
});
after(async () => { await t.close(); site.close(); });

test('chặn SSRF: IP nội bộ không bao giờ được coi là công cộng', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '172.20.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '100.64.0.1', '0.0.0.0'])
    assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicIp(ip), true, ip);
});

test('đọc thẻ og: của trang web', () => {
  const m = parseHtmlMeta('<title>A</title><meta property=og:title content="Xin &amp; chào"><meta name="description" content="d"><meta property="og:image" content="/x.jpg">', 'https://ex.com/a/b');
  assert.deepEqual(m, { title: 'Xin & chào', description: 'd', site: 'ex.com', image: 'https://ex.com/x.jpg' });
});

test('tài khoản: mã mời dùng 1 lần, mỗi người có 3 mã', async () => {
  const anon = new Client(base);
  assert.equal((await anon.post('/api/auth/register', { invite: 'SAI-MA', email: 'a@b.vn', username: 'abc', display_name: 'A', password: 'matkhau123' })).status, 400);
  const root = makeRoot();
  const [r1, r2] = await Promise.all([1, 2].map((i) => new Client(base).post('/api/auth/register', { invite: root, email: `race${i}@t.vn`, username: `race${i}`, display_name: 'R', password: 'matkhau123' })));
  assert.deepEqual([r1.status, r2.status].sort(), [201, 400], 'đăng ký đồng thời cùng 1 mã chỉ được 1 người');
  const ok = r1.status === 201 ? r1 : r2;
  assert.equal(ok.data.user.username.startsWith('race'), true);
  const c = new Client(base); await c.post('/api/auth/login', { email: `${ok.data.user.username}@t.vn`, password: 'matkhau123' });
  const inv = (await c.get('/api/me/invites')).data.items;
  assert.equal(inv.length, 3);
  const friend = await newUser('friend1', inv[0].code);
  assert.equal(friend.user.username, 'friend1');
  assert.equal((await new Client(base).post('/api/auth/register', { invite: inv[0].code.toLowerCase(), email: 'x@t.vn', username: 'xyz', display_name: 'X', password: 'matkhau123' })).status, 400);
  assert.equal((await c.get('/api/me/invites')).data.items.filter((i) => i.used).length, 1);
});

test('đăng nhập, thiết bị, đổi mật khẩu văng máy khác, quên mật khẩu, xóa tài khoản', async () => {
  const a = await newUser('devuser');
  const wrong = await new Client(base).post('/api/auth/login', { email: 'devuser@test.vn', password: 'saimatkhau' });
  assert.equal(wrong.status, 401);
  const b = new Client(base, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17) Safari/604.1'); assert.equal((await b.post('/api/auth/login', { email: 'devuser@test.vn', password: 'matkhau123' })).status, 200);
  const c = new Client(base, 'Mozilla/5.0 (Linux; Android 14) Chrome/120'); await c.post('/api/auth/login', { email: 'devuser@test.vn', password: 'matkhau123' });
  const list = (await a.get('/api/me/sessions')).data.items;
  assert.equal(list.length, 3); assert.equal(list.filter((s) => s.current).length, 1);
  assert.ok(list.some((s) => s.device.includes('iOS')) && list.some((s) => s.device.includes('Android')));
  const wsB = await wsOpen(b);
  const bId = list.find((s) => s.device.includes('iOS')).id;
  assert.equal((await a.del(`/api/me/sessions/${bId}`)).status, 200);
  assert.equal((await b.get('/api/me')).status, 401, 'đăng xuất từ xa có hiệu lực ngay');
  await until(() => wsB.readyState === 3);
  // đổi mật khẩu: máy khác văng ra, máy đang đổi vẫn còn
  assert.equal((await a.post('/api/me/password', { current: 'sai-roi-nhe', next: 'matkhaumoi1' })).status, 400);
  assert.equal((await a.post('/api/me/password', { current: 'matkhau123', next: 'matkhaumoi1' })).status, 200);
  assert.equal((await c.get('/api/me')).status, 401);
  assert.equal((await a.get('/api/me')).status, 200);
  // quên mật khẩu: link in ra terminal
  logs = [];
  const f = new Client(base);
  assert.equal((await f.post('/api/auth/forgot', { email: 'khong-ton-tai@x.vn' })).status, 200);
  assert.equal(logs.length, 0, 'email lạ không sinh link nhưng vẫn trả lời giống hệt');
  await f.post('/api/auth/forgot', { email: 'devuser@test.vn' });
  const token = /reset\?token=([\w-]+)/.exec(logs.join('\n'))[1];
  assert.equal((await f.post('/api/auth/reset', { token, password: 'matkhau-reset9' })).status, 200);
  assert.equal((await f.post('/api/auth/reset', { token, password: 'matkhau-reset9' })).status, 400, 'link chỉ dùng được 1 lần');
  assert.equal((await a.get('/api/me')).status, 401, 'đặt lại mật khẩu thì mọi thiết bị phải đăng nhập lại');
  assert.equal((await f.post('/api/auth/login', { email: 'devuser@test.vn', password: 'matkhau-reset9' })).status, 200);
  // xóa tài khoản
  await f.post('/api/posts', { body: 'bài sắp bị xóa' });
  assert.equal((await f.post('/api/me/delete', { password: 'sai' })).status, 400);
  assert.equal((await f.post('/api/me/delete', { password: 'matkhau-reset9' })).status, 200);
  assert.equal((await new Client(base).post('/api/auth/login', { email: 'devuser@test.vn', password: 'matkhau-reset9' })).status, 401);
  assert.equal(t.db.prepare("SELECT COUNT(*) n FROM posts WHERE body='bài sắp bị xóa'").get().n, 0);
});

test('bài viết: chế độ xem đổi là có hiệu lực ngay, theo dõi/riêng tư/bạn thân', async () => {
  const [owner, fan, mate, stranger] = [await newUser('owner'), await newUser('fan'), await newUser('mate'), await newUser('stranger')];
  await fan.post('/api/users/owner/follow'); await mate.post('/api/users/owner/follow');
  await owner.put('/api/close-friends/mate');
  const post = (await owner.post('/api/posts', { body: 'xin chào #twelve', visibility: 'public' })).data.post;
  const see = async (c) => (await c.get(`/api/posts/${post.id}`)).status;
  const seq = async () => [await see(owner), await see(fan), await see(mate), await see(stranger)];
  assert.deepEqual(await seq(), [200, 200, 200, 200]);
  await owner.patch(`/api/posts/${post.id}`, { visibility: 'followers' });
  assert.deepEqual(await seq(), [200, 200, 200, 404]);
  await owner.patch(`/api/posts/${post.id}`, { visibility: 'close' });
  assert.deepEqual(await seq(), [200, 404, 200, 404]);
  await owner.patch(`/api/posts/${post.id}`, { visibility: 'me' });
  assert.deepEqual(await seq(), [200, 404, 404, 404]);
  await owner.patch(`/api/posts/${post.id}`, { visibility: 'public' });
  assert.deepEqual(await seq(), [200, 200, 200, 200]);
  // đổi chế độ xem không đánh dấu "đã chỉnh sửa", sửa nội dung thì có
  assert.equal((await owner.get(`/api/posts/${post.id}`)).data.post.edited, false);
  const ed = (await owner.patch(`/api/posts/${post.id}`, { body: 'đã sửa #twelve #moi' })).data.post;
  assert.equal(ed.edited, true);
  assert.equal((await stranger.get('/api/hashtags/moi/posts')).data.items.length, 1);
  assert.equal((await stranger.patch(`/api/posts/${post.id}`, { body: 'hack' })).status, 404, 'không sửa được bài người khác');
  // bỏ theo dõi thì bài "người theo dõi" biến mất ngay khỏi bảng tin
  await owner.post('/api/posts', { body: 'chỉ follower', visibility: 'followers' });
  assert.ok((await fan.get('/api/feed')).data.items.some((p) => p.body === 'chỉ follower'));
  await fan.del('/api/users/owner/follow');
  assert.ok(!(await fan.get('/api/feed')).data.items.some((p) => p.body === 'chỉ follower'));
  // tài khoản riêng tư phải duyệt
  await owner.patch('/api/me', { is_private: true });
  assert.equal((await stranger.post('/api/users/owner/follow')).data.status, 'pending');
  assert.equal((await stranger.get(`/api/posts/${post.id}`)).status, 404, 'tài khoản riêng tư: chưa được duyệt thì chưa thấy bài, kể cả bài công khai');
  const reqs = (await owner.get('/api/follow-requests')).data.items;
  assert.equal(reqs[0].username, 'stranger');
  await owner.post(`/api/follow-requests/${reqs[0].id}/accept`);
  assert.equal((await stranger.get(`/api/posts/${post.id}`)).status, 200);
  assert.ok((await stranger.get('/api/notifications')).data.items.some((x) => x.type === 'follow_accepted'));
});

test('chặn: hai bên coi như không tồn tại, người bị chặn không biết', async () => {
  const a = await newUser('blkA'), b = await newUser('blkB'), c = await newUser('blkC');
  await a.post('/api/users/blkB/follow'); await b.post('/api/users/blkA/follow');
  const p = (await a.post('/api/posts', { body: 'bài của A' })).data.post;
  const pb = (await b.post('/api/posts', { body: 'bài của B' })).data.post;
  await c.post(`/api/posts/${p.id}/comments`, { body: 'c bình luận' });
  const cm = (await b.post(`/api/posts/${p.id}/comments`, { body: 'b bình luận' })).data.comment;
  const dm = (await b.post('/api/conversations/direct', { username: 'blkA' })).data.conversation;
  await b.post(`/api/conversations/${dm.id}/messages`, { body: 'trước khi chặn', client_id: 'before-block-1' });
  assert.equal((await a.post('/api/blocks/blkB')).status, 200);
  const unknown = await b.get('/api/users/khong_co_that');
  const blocked = await b.get('/api/users/blkA');
  assert.equal(blocked.status, 404); assert.deepEqual(blocked.data, unknown.data, 'bị chặn trả lời giống hệt "không có người này"');
  assert.equal((await a.get('/api/users/blkB')).status, 404);
  assert.equal((await b.get(`/api/posts/${p.id}`)).status, 404);
  assert.equal((await a.get(`/api/posts/${pb.id}`)).status, 404);
  assert.equal((await b.post('/api/users/blkA/follow')).status, 404);
  assert.ok(!(await b.get('/api/feed')).data.items.some((x) => x.id === p.id));
  assert.ok(!(await a.get('/api/feed')).data.items.some((x) => x.id === pb.id));
  assert.equal((await b.get('/api/search?q=blkA')).data.users.length, 0);
  assert.equal((await a.get('/api/search?q=blkB')).data.users.length, 0);
  const comments = (await c.get(`/api/posts/${p.id}/comments`)).data.items;
  assert.equal(comments.length, 2, 'người thứ ba vẫn thấy cả hai bình luận');
  assert.equal((await a.get(`/api/posts/${p.id}/comments`)).data.items.some((x) => x.id === cm.id), false, 'A không thấy bình luận của B');
  // tin nhắn: A không còn thấy cuộc trò chuyện; B vẫn gửi được "bình thường" nhưng A không nhận được gì
  assert.equal((await a.get('/api/conversations')).data.items.length, 0);
  assert.equal((await a.get(`/api/conversations/${dm.id}/messages`)).status, 404);
  const ws = await wsOpen(a);
  const send = await b.post(`/api/conversations/${dm.id}/messages`, { body: 'tin sau khi bị chặn', client_id: 'after-block-1' });
  assert.equal(send.status, 201);
  assert.equal((await b.get(`/api/conversations/${dm.id}/messages`)).data.items.length, 2, 'B vẫn thấy tin của mình, không có dấu hiệu bị chặn');
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(!ws.events.some((e) => e.t === 'message'), 'A không nhận tin nào');
  ws.close();
  assert.equal((await a.get('/api/blocks')).data.items[0].username, 'blkB');
  await a.del('/api/blocks/blkB');
  assert.equal((await b.get('/api/users/blkA')).status, 200);
  const after = (await a.get(`/api/conversations/${dm.id}/messages`)).data.items.map((m) => m.body);
  assert.deepEqual(after, ['trước khi chặn'], 'tin gửi trong lúc bị chặn không "hiện lại" sau khi bỏ chặn');
});

test('ảnh: xóa metadata/GPS, tối đa 4 ảnh, ảnh theo quyền xem của bài', async () => {
  const u = await newUser('photog'), other = await newUser('viewer');
  const jpg = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#cc2200' } }).jpeg()
    .withExif({ IFD0: { Make: 'BiMatCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '10/1 46/1 30/1', GPSLongitudeRef: 'E', GPSLongitude: '106/1 40/1 0/1' } }).toBuffer();
  assert.ok((await sharp(jpg).metadata()).exif, 'ảnh gốc có EXIF');
  assert.ok(jpg.includes(Buffer.from('BiMatCam')));
  const up = (await u.upload('/api/media', jpg, 'image/jpeg')).data;
  const served = await u.req('GET', up.url, undefined, { binary: true });
  assert.equal(served.status, 200);
  assert.equal((await sharp(served.buffer).metadata()).exif, undefined, 'ảnh trả về không còn EXIF');
  assert.ok(!served.buffer.includes(Buffer.from('BiMatCam')));
  assert.equal((await other.req('GET', up.url, undefined, { binary: true })).status, 404, 'ảnh chưa đăng chỉ chủ ảnh thấy');
  assert.equal((await u.upload('/api/media', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'image/svg+xml')).status, 400);
  assert.equal((await u.upload('/api/media', Buffer.from('không phải ảnh'), 'image/png')).status, 400);
  const ids = []; for (let i = 0; i < 5; i++) ids.push((await u.upload('/api/media', await png(100 + i, 100), 'image/png')).data.id);
  assert.equal((await u.post('/api/posts', { body: 'quá nhiều ảnh', images: ids })).status, 400);
  const post = (await u.post('/api/posts', { body: 'ảnh đây', images: [up.id, ...ids.slice(0, 3)], visibility: 'followers' })).data.post;
  assert.equal(post.images.length, 4);
  assert.equal((await u.post('/api/posts', { body: 'dùng lại ảnh', images: [up.id] })).status, 400, 'ảnh chỉ gắn được vào 1 bài');
  assert.equal((await other.req('GET', post.images[0].url, undefined, { binary: true })).status, 404);
  await other.post('/api/users/photog/follow');
  assert.equal((await other.req('GET', post.images[0].url, undefined, { binary: true })).status, 200);
  await u.patch(`/api/posts/${post.id}`, { visibility: 'me' });
  assert.equal((await other.req('GET', post.images[0].url, undefined, { binary: true })).status, 404, 'đổi sang "chỉ mình tôi" thì ảnh cũng khóa ngay');
});

test('link xem trước, hashtag, @tag, chia sẻ lại, bình luận trả lời, thông báo', async () => {
  const a = await newUser('lp_a'), b = await newUser('lp_b');
  await b.post('/api/users/lp_a/follow');
  const wsB = await wsOpen(b);
  const post = (await a.post('/api/posts', { body: `Xem này ${siteUrl}/redir nhé @lp_b #Vui_Ve` })).data.post;
  assert.equal(post.preview.title, 'Tiêu đề & thử');
  assert.ok(post.preview.image.startsWith('/media/'));
  assert.equal((await b.req('GET', post.preview.image, undefined, { binary: true })).status, 200);
  assert.equal((await a.get('/api/link-preview?url=http://127.0.0.1:1/x')).data.preview, null, 'link hỏng không làm hỏng gì');
  assert.equal((await b.get('/api/hashtags/vui_ve/posts')).data.items[0].id, post.id);
  assert.equal((await b.get('/api/search?q=%23vui')).data.tags[0], 'vui_ve');
  const nb = (await b.get('/api/notifications')).data.items;
  assert.ok(nb.some((x) => x.type === 'mention' && x.actor.username === 'lp_a'));
  await until(() => wsB.events.some((e) => e.t === 'notification' && e.notification.type === 'mention'));
  // thích / bình luận / trả lời
  await b.post(`/api/posts/${post.id}/like`); await b.post(`/api/posts/${post.id}/like`);
  assert.equal((await a.get(`/api/posts/${post.id}`)).data.post.like_count, 1, 'thích 2 lần vẫn tính 1');
  const c1 = (await b.post(`/api/posts/${post.id}/comments`, { body: 'hay quá' })).data.comment;
  const rep = (await a.post(`/api/posts/${post.id}/comments`, { body: 'cảm ơn', parent_id: c1.id })).data.comment;
  assert.equal(rep.parent_id, c1.id);
  const tree = (await b.get(`/api/posts/${post.id}/comments`)).data.items;
  assert.equal(tree[0].replies[0].body, 'cảm ơn');
  const na = (await a.get('/api/notifications')).data.items.map((x) => x.type);
  assert.ok(na.includes('like') && na.includes('comment'));
  assert.ok((await b.get('/api/notifications')).data.items.some((x) => x.type === 'reply'));
  await b.del(`/api/posts/${post.id}/like`);
  assert.ok(!(await a.get('/api/notifications')).data.items.some((x) => x.type === 'like'), 'bỏ thích thì thông báo cũng mất');
  // chia sẻ lại
  const rp = (await b.post('/api/posts', { repost_of: post.id, body: 'chia sẻ nè' })).data.post;
  assert.equal(rp.repost.id, post.id);
  assert.equal((await a.get(`/api/posts/${post.id}`)).data.post.share_count, 1);
  await a.patch(`/api/posts/${post.id}`, { visibility: 'me' });
  assert.equal((await b.get(`/api/posts/${rp.id}`)).data.post.repost.unavailable, true, 'bài gốc đổi sang riêng tư thì bài chia sẻ không còn hiện nội dung');
  await a.del(`/api/posts/${post.id}`);
  assert.equal((await b.get(`/api/posts/${rp.id}`)).data.post.repost.unavailable, true);
  wsB.close();
});

test('bảng tin: mới nhất trên cùng, phân trang không sót không trùng', async () => {
  const a = await newUser('pg_a'), b = await newUser('pg_b');
  await b.post('/api/users/pg_a/follow');
  for (let i = 1; i <= 25; i++) await a.post('/api/posts', { body: `bài số ${i}` });
  const seen = []; let before = 0;
  for (let k = 0; k < 5; k++) {
    const r = (await b.get(`/api/feed?before=${before}`)).data;
    seen.push(...r.items.map((p) => p.body));
    if (!r.next) break; before = r.next;
  }
  assert.equal(seen.length, 25); assert.equal(new Set(seen).size, 25);
  assert.equal(seen[0], 'bài số 25'); assert.equal(seen[24], 'bài số 1');
});

test('nhắn tin: không mất, không trùng, đã xem, nhóm, realtime', async () => {
  const a = await newUser('chat_a'), b = await newUser('chat_b'), c = await newUser('chat_c');
  const wsA = await wsOpen(a), wsB = await wsOpen(b);
  const conv = (await a.post('/api/conversations/direct', { username: 'chat_b' })).data.conversation;
  assert.equal((await a.post('/api/conversations/direct', { username: 'chat_b' })).data.conversation.id, conv.id, 'chỉ 1 cuộc trò chuyện cho mỗi cặp');
  // gửi lại cùng client_id (mạng chập chờn) => vẫn đúng 1 tin
  const s1 = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'xin chào', client_id: 'cid-0000001' });
  const s2 = await a.post(`/api/conversations/${conv.id}/messages`, { body: 'xin chào', client_id: 'cid-0000001' });
  assert.equal(s1.status, 201); assert.equal(s2.data.duplicate, true); assert.equal(s2.data.message.id, s1.data.message.id);
  assert.equal((await b.get(`/api/conversations/${conv.id}/messages`)).data.items.length, 1);
  await until(() => wsB.events.some((e) => e.t === 'message' && e.message.body === 'xin chào'));
  assert.equal(wsB.events.filter((e) => e.t === 'message').length, 1, 'B nhận đúng 1 lần');
  assert.equal((await b.get('/api/counters')).data.messages, 1);
  // đã xem
  assert.equal((await b.post(`/api/conversations/${conv.id}/read`, { upto: s1.data.message.id })).data.messages, 0);
  await until(() => wsA.events.some((e) => e.t === 'read' && e.user_id === b.user.id && e.upto === s1.data.message.id));
  const det = (await a.get(`/api/conversations/${conv.id}`)).data;
  assert.equal(det.members.find((m) => m.user.id === b.user.id).last_read_id, s1.data.message.id);
  // đồng bộ sau khi mất kết nối: chỉ lấy tin mới hơn mốc
  await b.post(`/api/conversations/${conv.id}/messages`, { body: 'tin 2', client_id: 'cid-0000002' });
  await b.post(`/api/conversations/${conv.id}/messages`, { body: 'tin 3', client_id: 'cid-0000003' });
  const missed = (await a.get(`/api/conversations/${conv.id}/messages?after=${s1.data.message.id}`)).data.items;
  assert.deepEqual(missed.map((m) => m.body), ['tin 2', 'tin 3']);
  assert.equal((await a.post(`/api/conversations/${conv.id}/messages`, { body: '', client_id: 'cid-0000004' })).status, 400);
  assert.equal((await c.get(`/api/conversations/${conv.id}/messages`)).status, 404, 'người ngoài không đọc được');
  // nhóm
  const g = (await a.post('/api/conversations/group', { name: 'Nhóm thử', usernames: ['chat_b'] })).data.conversation;
  await a.post(`/api/conversations/${g.id}/messages`, { body: 'tin cũ của nhóm', client_id: 'grp-0000001' });
  assert.equal((await b.post(`/api/conversations/${g.id}/members`, { username: 'chat_c' })).status, 403, 'chỉ chủ nhóm mới thêm được');
  assert.equal((await a.post(`/api/conversations/${g.id}/members`, { username: 'chat_c' })).status, 200);
  const cMsgs = (await c.get(`/api/conversations/${g.id}/messages`)).data.items.map((m) => m.body);
  assert.ok(!cMsgs.includes('tin cũ của nhóm'), 'người mới vào không đọc được lịch sử trước đó');
  assert.ok(cMsgs.some((x) => x.includes('đã thêm')));
  const wsC = await wsOpen(c);
  await b.post(`/api/conversations/${g.id}/messages`, { body: 'chào C', client_id: 'grp-0000002' });
  await until(() => wsC.events.some((e) => e.t === 'message' && e.message.body === 'chào C'));
  assert.equal((await b.del(`/api/conversations/${g.id}/members/${c.user.id}`)).status, 403);
  assert.equal((await a.del(`/api/conversations/${g.id}/members/${c.user.id}`)).status, 200);
  assert.equal((await c.get(`/api/conversations/${g.id}/messages`)).status, 404, 'bị xóa khỏi nhóm là hết quyền đọc');
  assert.equal((await a.get('/api/conversations')).data.items.length, 2);
  [wsA, wsB, wsC].forEach((w) => w.close());
});

test('WebSocket cần đăng nhập và đúng nguồn', async () => {
  await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(base.replace('http', 'ws') + '/ws'); w.on('open', res); w.on('error', rej); }));
  const u = await newUser('wsuser');
  await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: u.cookie, origin: 'http://evil.example' } }); w.on('open', res); w.on('error', rej); }));
  const ws = await wsOpen(u); await until(() => ws.events.some((e) => e.t === 'hello')); ws.close();
});

test('bảo mật cơ bản: CSRF theo Origin, XSS không chạy được, quá dài bị từ chối', async () => {
  const u = await newUser('sec_user');
  const r = await fetch(`${base}/api/posts`, { method: 'POST', headers: { cookie: u.cookie, 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{"body":"x"}' });
  assert.equal(r.status, 403);
  const p = (await u.post('/api/posts', { body: '<img src=x onerror=alert(1)> <script>alert(1)</script> javascript:alert(1)' })).data.post;
  assert.ok(p.body.includes('<script>'), 'server lưu nguyên văn; client luôn hiển thị bằng textContent');
  assert.equal((await u.post('/api/posts', { body: 'a'.repeat(2001) })).status, 400);
  const csp = (await fetch(`${base}/api/health`)).headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self'"));
});

test('chế độ thật: server KHÔNG bao giờ kết nối tới địa chỉ nội bộ khi lấy xem trước link (SSRF)', async () => {
  const prod = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'twelve-ssrf-')), port: 0, host: '127.0.0.1', quiet: true }); // allowPrivateFetch mặc định tắt
  const pbase = `http://127.0.0.1:${await prod.listen()}`;
  try {
    prod.db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,NULL,?)').run('TW-SSRF-0001', Date.now());
    const c = new Client(pbase);
    assert.equal((await c.post('/api/auth/register', { invite: 'TW-SSRF-0001', email: 's@t.vn', username: 'ssrf1', display_name: 'S', password: 'matkhau123' })).status, 201);
    const before = siteHits;
    for (const u of [`${siteUrl}/page`, 'http://localhost:1/x', 'http://[::1]/x', 'http://169.254.169.254/latest/meta-data/', 'http://2130706433/x', 'http://0x7f.1/x']) {
      assert.equal((await c.get(`/api/link-preview?url=${encodeURIComponent(u)}`)).data.preview, null, u);
    }
    const post = (await c.post('/api/posts', { body: `thử ${siteUrl}/page` })).data.post;
    assert.equal(post.preview, null);
    assert.equal(siteHits, before, 'trang nội bộ không hề nhận được yêu cầu nào');
  } finally { await prod.close(); }
});
