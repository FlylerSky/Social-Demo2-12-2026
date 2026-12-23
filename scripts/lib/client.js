// Máy khách HTTP nhỏ (giữ cookie) dùng cho dữ liệu mẫu và test tự động.
export class Client {
  constructor(base, ua = 'Twelve-Script/1.0') { this.base = base; this.ua = ua; this.cookie = ''; }

  async req(method, path, body, { raw, binary } = {}) {
    const headers = { 'user-agent': this.ua };
    if (this.cookie) headers.cookie = this.cookie;
    let payload;
    if (raw) { payload = raw.buffer; headers['content-type'] = raw.type; }
    else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
    const res = await fetch(this.base + path, { method, headers, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (k === 'tw_sid') this.cookie = /Max-Age=0/i.test(c) || !v ? '' : `${k}=${v}`;
    }
    if (binary) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b ?? {}); }
  patch(p, b) { return this.req('PATCH', p, b ?? {}); }
  put(p, b) { return this.req('PUT', p, b ?? {}); }
  del(p) { return this.req('DELETE', p); }
  upload(p, buffer, type = 'image/png', method = 'POST') { return this.req(method, p, undefined, { raw: { buffer, type } }); }
}
