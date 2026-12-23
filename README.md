# Twelve

Mạng xã hội nhỏ cho nhóm bạn bè — bản **chạy thật đầu tiên**: đăng ký bằng mã mời, bảng tin, nhắn tin realtime, thông báo. Làm dạng web, xem tốt trên điện thoại, chạy trên máy bằng một hai lệnh, và được viết để phát triển tiếp (xem [Lộ trình](#lộ-trình-lên-vài-chục-nghìn-người)).

## Patch note

### 0.1.0 — bản đầu tiên
- Tài khoản: mã mời dùng 1 lần (mỗi người 3 mã), đăng nhập email + mật khẩu, quên mật khẩu (in link ra terminal), quản lý thiết bị đăng nhập, xóa tài khoản.
- Bạn bè: theo dõi (tài khoản riêng tư phải duyệt), bạn thân, chặn.
- Bài viết: chữ + tối đa 4 ảnh, 4 chế độ xem, thích / bình luận / trả lời / chia sẻ lại, sửa (hiện "đã chỉnh sửa") / xóa, @tag, #hashtag, link bấm được + khung xem trước, ảnh được xóa sạch metadata (không lộ vị trí).
- Bảng tin theo người mình theo dõi (cuộn tới đâu tải tới đó), tìm người và hashtag.
- Nhắn riêng + nhắn nhóm realtime, "đã xem", chống mất/trùng tin khi mạng chập chờn, thông báo.

> Quy ước của dự án: mỗi lần cập nhật code thì nâng số phiên bản (`package.json` và `public/version.json` phải cùng một số) và thêm mục patch note ở đầu mục này.

---

## Chạy thử với dữ liệu mẫu (2 lệnh)

Cần [Node.js](https://nodejs.org) **bản 22 trở lên** (khuyên dùng bản LTS mới nhất). Kiểm tra bằng `node -v`.

```bash
npm install
npm run demo
```

Mở http://localhost:3000. Terminal cũng in sẵn địa chỉ để mở trên **điện thoại** (cùng Wi-Fi), dạng `http://192.168.x.x:3000`.

Tài khoản mẫu, mật khẩu chung **`demo1234`**:

| Email | Tên | Ghi chú |
|---|---|---|
| annguyen@twelve.test | An Nguyễn | có đủ loại bài (công khai / người theo dõi / bạn thân / chỉ mình tôi), 1 mã mời còn dùng được |
| binh@twelve.test | Bình Trần | bạn thân của An, bài 3 ảnh |
| chi@twelve.test | Chi Lê | **tài khoản riêng tư**, đang có yêu cầu theo dõi chờ duyệt (đăng nhập Chi → Thông báo) |
| dung@twelve.test | Dũng Phạm | chia sẻ lại bài của An |
| hoa@twelve.test | Hoa Võ | bài 4 ảnh, chưa theo dõi ai ngoài An và Bình |

Mẹo thử nhanh: mở 2 trình duyệt (một cửa sổ ẩn danh), đăng nhập 2 tài khoản, nhắn tin cho nhau và xem tin tới ngay, "đã xem", thông báo thích/bình luận. Thử tắt Wi-Fi rồi gửi tin: tin nằm ở trạng thái "đang gửi" và tự gửi khi có mạng, không bị mất hay gửi hai lần.

Dữ liệu demo nằm riêng ở `data-demo/`. Làm lại từ đầu: `npm run demo -- --reset`.

## Chạy thật cho bạn bè

```bash
npm install
npm start
```

Lần đầu chưa có ai, terminal in một **mã mời gốc** để đăng ký người đầu tiên (người này nhận 3 mã để mời tiếp). Cần thêm mã gốc: `npm run invite` (hoặc `npm run invite 5`). Dữ liệu nằm ở `data/`.

Để bạn bè ở ngoài mạng nhà vào được, cần một địa chỉ **HTTPS** trỏ về máy chạy Twelve (ví dụ Cloudflare Tunnel, Tailscale Funnel, hoặc một VPS rẻ với Caddy/nginx). Khi đó đặt các biến môi trường:

```bash
COOKIE_SECURE=1 TRUST_PROXY=1 PUBLIC_URL=https://twelve.ten-mien-cua-ban.com npm start
```

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 3000 | Cổng |
| `HOST` | 0.0.0.0 | Địa chỉ lắng nghe (đặt `127.0.0.1` nếu chỉ cho proxy truy cập) |
| `DATA_DIR` | `./data` | Nơi lưu CSDL và ảnh |
| `PUBLIC_URL` | (theo request) | Dùng để dựng link "quên mật khẩu" |
| `COOKIE_SECURE` | tắt | Bật (`1`) khi chạy sau HTTPS |
| `TRUST_PROXY` | tắt | Bật (`1`) khi đứng sau proxy, để lấy đúng IP người dùng |

**Quên mật khẩu:** chưa có dịch vụ gửi mail nên server in link đặt lại ra terminal (hiệu lực 60 phút, dùng 1 lần). Người quên nhắn bạn, bạn chép link gửi lại.

**Sao lưu:** tắt server rồi chép cả thư mục `data/` (gồm `twelve.db` và `media/`).

## Đã làm đúng theo yêu cầu như thế nào

**Tài khoản**
- Mã mời chỉ dùng được 1 lần, kể cả khi hai người đăng ký cùng lúc (khóa ở một câu lệnh `UPDATE ... WHERE used_at IS NULL` trong transaction). Người dùng thấy ai đã dùng mã nào ở *Cài đặt → Mã mời*, có nút chép link mời `#/register?invite=...`.
- Mật khẩu băm bằng scrypt. Phiên đăng nhập là cookie HttpOnly, trong CSDL chỉ lưu bản băm của token.
- *Cài đặt → Thiết bị đang đăng nhập*: xem từng thiết bị, đăng xuất từ xa có hiệu lực ngay (kể cả ngắt kết nối realtime). **Đổi mật khẩu hoặc đặt lại mật khẩu thì mọi thiết bị khác bị đăng xuất.**
- Xóa tài khoản (cần nhập lại mật khẩu) xóa sạch bài, ảnh, bình luận, tin nhắn, thông báo. Nhóm chat mà người đó làm chủ được chuyển cho thành viên lâu nhất.

**Bạn bè, bạn thân, chặn**
- Tài khoản riêng tư: người lạ chỉ thấy tên, ảnh, giới thiệu; theo dõi thì thành "đang chờ", chủ tài khoản duyệt ở *Thông báo*. Chuyển sang công khai thì các yêu cầu đang chờ tự được chấp nhận.
- Bạn thân là danh sách do mình quản lý (từ trang người đó hoặc *Cài đặt*); chỉ họ xem được bài ở chế độ "Bạn thân" và họ không được báo gì.
- **Chặn:** hai bên không thấy nhau ở đâu cả (trang cá nhân, bài, bình luận, tìm kiếm, nhắc tên, thông báo). Chặn xóa luôn các theo dõi và bạn thân giữa hai người. Người bị chặn mở trang của người chặn sẽ nhận **đúng thông báo "không tìm thấy" như với tài khoản không tồn tại**, không có thông báo nào gửi cho họ. Với tin nhắn riêng, người bị chặn vẫn gửi được bình thường (không có lỗi lạ) nhưng tin không tới nơi; người chặn thì không còn thấy cuộc trò chuyện đó. Tin gửi trong lúc bị chặn không "hiện lại" nếu sau này bỏ chặn.

**Bài viết**
- Quyền xem được kiểm tra **mỗi lần đọc** ở một chỗ duy nhất (`server/visibility.js`), không cache. Vì vậy đổi chế độ xem, bỏ theo dõi hay chặn có hiệu lực ngay, kể cả với **ảnh** của bài: ảnh được phục vụ qua đường dẫn kiểm tra quyền theo bài chứ không phải file công khai.
- Đổi chế độ xem không đánh dấu "đã chỉnh sửa"; sửa nội dung thì có. Chỉ sửa được chữ và chế độ xem (muốn đổi ảnh thì đăng lại).
- Chia sẻ lại chỉ áp dụng cho bài công khai của tài khoản công khai. Nếu bài gốc đổi sang riêng tư hoặc bị xóa, bài chia sẻ hiện "Bài viết gốc không còn khả dụng".
- @tên chỉ báo cho người **thực sự xem được** bài đó (không để lộ nội dung riêng tư qua thông báo).
- **Ảnh không lộ vị trí:** mọi ảnh được giải mã rồi mã hóa lại phía server, bỏ toàn bộ metadata (GPS, tên máy, giờ chụp...), tên file là chuỗi ngẫu nhiên. Trình duyệt cũng nén lại ảnh trước khi gửi (một lớp bảo vệ nữa). Có test dùng ảnh gắn GPS thật.
- **Khung xem trước link** do server tải trang về, nên đã chống SSRF: chỉ http/https cổng 80/443, mọi IP đích phải là IP công cộng (kiểm tra ngay lúc kết nối, nên DNS rebinding vô tác dụng), giới hạn chuyển hướng/dung lượng/thời gian. Ảnh xem trước được tải về và mã hóa lại như ảnh thường, người xem không bao giờ kết nối trực tiếp tới trang lạ.

**Nhắn tin không mất, không trùng**
- Gửi tin bằng HTTP kèm `client_id` do máy khách sinh; cơ sở dữ liệu có ràng buộc duy nhất `(cuộc trò chuyện, người gửi, client_id)`, nên gửi lại bao nhiêu lần cũng chỉ có 1 tin.
- Tin chưa được server xác nhận nằm trong hàng đợi lưu ở `localStorage`, gửi tuần tự đúng thứ tự, tự thử lại (lùi dần) và gửi tiếp cả sau khi đóng/mở lại trang.
- WebSocket chỉ để đẩy tin xuống. Nối lại sau khi rớt mạng thì máy khách hỏi "có gì mới hơn tin số N" nên không sót tin.
- "Đã xem": cuộc trò chuyện riêng hiện "Đã xem"; nhóm hiện "Đã xem bởi ...". Thành viên mới vào nhóm không đọc được lịch sử trước khi vào. Chỉ chủ nhóm thêm/xóa thành viên và đổi tên; ai cũng rời được.

## Về `package-lock.json`

Dự án **cố ý không dùng lockfile** (`.npmrc` có `package-lock=false`, phiên bản các thư viện chính được ghim cố định trong `package.json`). Lý do: `better-sqlite3` đã kèm sẵn bản dựng nhị phân cho Windows/macOS/Linux, nhưng khi có lockfile thì npm cố biên dịch lại bằng node-gyp (cần trình biên dịch C++) và dễ báo lỗi cài đặt. Sau này nếu muốn dùng lockfile, hãy thử `npm ci` trên máy sạch trước khi tin vào nó.

## Cấu trúc

```
server/         Express + SQLite (better-sqlite3) + WebSocket (ws) + sharp (ảnh)
  visibility.js   quy tắc "ai xem được gì" (một chỗ duy nhất)
  auth.js sessions.js users.js posts.js chat.js notify.js media.js linkpreview.js realtime.js
public/         giao diện (ES modules thuần, không cần build)
  js/richtext.js  tách link/@/# dùng chung cho cả server và trình duyệt
  js/outbox.js    hàng đợi tin nhắn chống mất/trùng
scripts/        demo.js, seed.js (dữ liệu mẫu qua chính API), invite.js
test/           test tích hợp (server thật + WebSocket)
```

## Kiểm thử

```bash
npm test
```

13 test tích hợp chạy server thật với CSDL tạm: mã mời dùng 1 lần (cả khi đăng ký đồng thời), thiết bị/đổi mật khẩu/quên mật khẩu/xóa tài khoản, ma trận quyền xem và hiệu lực ngay, chặn, ảnh xóa EXIF GPS, link xem trước, chống SSRF, phân trang bảng tin, nhắn tin (gửi trùng, đã xem, nhóm, đồng bộ sau rớt mạng), WebSocket, CSRF.

Giao diện cũng đã được chạy thử trên trình duyệt headless (khổ điện thoại, desktop, chế độ tối) cho các luồng chính, kể cả ngắt mạng lúc đang gửi tin.

## Giới hạn hiện tại

- Không có thông báo đẩy khi đã đóng ứng dụng (chỉ thấy khi đang mở).
- Chưa gửi ảnh trong tin nhắn; chưa có trang quản trị (xem/khóa tài khoản) — hiện làm bằng cách sửa trực tiếp CSDL.
- Giới hạn tần suất (chống spam, dò mật khẩu) lưu trong bộ nhớ nên reset khi khởi động lại.
- Tin nhắn không mã hóa đầu-cuối (người quản trị máy chủ đọc được CSDL).
- Chạy một tiến trình trên một máy.

## Lộ trình lên vài chục nghìn người

Code đã tách sẵn các điểm cần thay, chưa cần viết lại:

1. **CSDL:** SQLite chế độ WAL đủ dùng cho hàng nghìn người hoạt động. Khi cần nhiều máy, chuyển sang PostgreSQL: các câu SQL đều chuẩn, tham số hóa và nằm trong các module route; các chỉ mục đã đặt sẵn cho phân trang kiểu keyset (`id < cursor`).
2. **Bảng tin:** hiện tính lúc đọc (fan-out on read) từ chỉ mục `posts(author_id, id)`. Khi người dùng đông thì thêm bảng `feed_items` ghi khi đăng bài (fan-out on write); `visibility.js` vẫn là nơi quyết định cuối cùng ai được xem.
3. **Realtime nhiều máy:** `server/realtime.js` giữ kết nối trong bộ nhớ; thêm Redis pub/sub là chạy được nhiều tiến trình.
4. **Ảnh:** chuyển `media/` sang S3/R2 và đặt CDN phía trước (giữ bước kiểm tra quyền bằng URL ký thời hạn ngắn); xử lý ảnh đưa vào hàng đợi công việc.
5. **Xem trước link:** đưa vào hàng đợi nền, cache theo URL (đã có bảng `link_previews`).
6. **Giới hạn tần suất:** chuyển sang Redis; thêm gửi email thật cho quên mật khẩu; thêm trang quản trị.
