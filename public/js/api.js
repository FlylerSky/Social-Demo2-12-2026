import { state, emit } from './state.js';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(method, path, body) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, opts); } catch { throw new ApiError(0, 'Không kết nối được máy chủ'); }
  let data = null;
  try { data = await res.json(); } catch { /* không có nội dung */ }
  if (!res.ok) {
    if (res.status === 401 && state.me) emit('unauth');
    throw new ApiError(res.status, (data && data.error) || 'Có lỗi xảy ra');
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const patch = (p, b = {}) => api('PATCH', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);

// Gửi một ảnh dạng dữ liệu thô
export async function upload(path, blob, method = 'POST') {
  let res;
  try { res = await fetch(path, { method, body: blob, credentials: 'same-origin', headers: { 'content-type': blob.type || 'image/jpeg' } }); }
  catch { throw new ApiError(0, 'Không kết nối được máy chủ'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || 'Tải ảnh lên thất bại');
  return data;
}
