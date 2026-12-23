import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

export const now = () => Date.now();

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (m = 'Yêu cầu không hợp lệ') => new HttpError(400, m);
export const unauth = (m = 'Bạn cần đăng nhập') => new HttpError(401, m);
export const forbidden = (m = 'Không được phép') => new HttpError(403, m);
export const notFound = (m = 'Không tìm thấy') => new HttpError(404, m);

export const randToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const randHex = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- Mật khẩu: scrypt (có sẵn trong Node, không cần thư viện native) ----
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
const DUMMY = await hashPassword('dummy-password-for-timing');
export async function verifyPassword(pw, stored) {
  try {
    const [alg, s, k] = String(stored || DUMMY).split('$');
    if (alg !== 'scrypt') return false;
    const key = Buffer.from(k, 'base64');
    const got = await scrypt(pw, Buffer.from(s, 'base64'), key.length, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(got, key) && stored !== undefined && stored !== null;
  } catch { return false; }
}
export const burnPasswordTime = () => verifyPassword('x', DUMMY);

// ---- Mã mời: bỏ ký tự dễ nhầm (0/O, 1/I) ----
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newInviteCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHA[crypto.randomInt(ALPHA.length)];
  return `TW-${s.slice(0, 4)}-${s.slice(4)}`;
}
export const normInvite = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^TW/, '').replace(/^(.{4})(.{4})$/, 'TW-$1-$2');

// ---- Cookie ----
export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// ---- Giới hạn tần suất (trong bộ nhớ; nhiều máy chủ thì chuyển sang Redis) ----
export function makeLimiter() {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, 60000).unref();
  return function limit(key, max, windowMs) {
    const t = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < t) { e = { n: 0, reset: t + windowMs }; hits.set(key, e); }
    if (++e.n > max) throw new HttpError(429, 'Bạn thao tác quá nhanh, thử lại sau ít phút');
  };
}

// ---- Tên thiết bị từ User-Agent ----
export function describeUA(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux|X11/.test(ua) ? 'Linux' : 'Thiết bị lạ';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /node|undici|curl/i.test(ua) ? 'Ứng dụng' : 'Trình duyệt';
  return `${br} trên ${os}`;
}

export const clipText = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export const likeEscape = (s) => s.replace(/[\\%_]/g, '\\$&');

export function cleanText(v, max, { required = false, label = 'Nội dung' } = {}) {
  let s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '') : '';
  s = s.trim();
  if (required && !s) throw bad(`${label} không được để trống`);
  if ([...s].length > max) throw bad(`${label} tối đa ${max} ký tự`);
  return s;
}

// bỏ dấu tiếng Việt + chữ thường, để gõ "binh" vẫn tìm ra "Bình"
export const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
