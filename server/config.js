// Cấu hình tập trung. Mọi thứ chỉnh được bằng biến môi trường (xem README).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(o = {}) {
  const env = process.env;
  const pick = (k, envKey, def) => (o[k] !== undefined ? o[k] : env[envKey] !== undefined ? env[envKey] : def);
  return {
    port: Number(pick('port', 'PORT', 3000)),
    host: pick('host', 'HOST', '0.0.0.0'),
    dataDir: path.resolve(pick('dataDir', 'DATA_DIR', path.join(ROOT, 'data'))),
    publicDir: path.join(ROOT, 'public'),
    // Địa chỉ công khai, dùng để dựng link "quên mật khẩu". Bỏ trống thì lấy theo request.
    publicUrl: String(pick('publicUrl', 'PUBLIC_URL', '')).replace(/\/$/, ''),
    cookieSecure: String(pick('cookieSecure', 'COOKIE_SECURE', '')) === '1', // bật khi chạy sau HTTPS
    trustProxy: String(pick('trustProxy', 'TRUST_PROXY', '')) === '1',       // bật khi đứng sau nginx/Caddy...
    quiet: !!o.quiet,
    allowPrivateFetch: !!o.allowPrivateFetch, // CHỈ cho test tự động (không đọc từ biến môi trường)
    limits: {
      postChars: 2000,
      commentChars: 1000,
      messageChars: 4000,
      bioChars: 200,
      images: 4,
      uploadBytes: 12 * 1024 * 1024,
      groupMembers: 100,
      sessionDays: 30,
      resetMinutes: 60,
      invitesPerUser: 3,
      regPerHour: 15,     // đăng ký tối đa / giờ / IP
      loginPerIp: 40,     // đăng nhập tối đa / 10 phút / IP
      apiPerMin: 1200,    // tổng số yêu cầu API / phút / IP
      ...o.limits,
    },
  };
}
