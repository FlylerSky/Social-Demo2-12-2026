// Bộ tách văn bản: link, @nhắc tên, #hashtag. Dùng chung cho server (lưu hashtag, gửi thông báo)
// và trình duyệt (hiển thị) để hai bên luôn hiểu giống nhau.
const RE = /(https?:\/\/[^\s<>"']+|(?<![\p{L}\p{N}_.\/@])www\.[^\s<>"']+)|(?<![\p{L}\p{N}_@])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])|(?<![\p{L}\p{N}_&#\/])#([\p{L}\p{N}_]{1,50})/gu;

function trimUrl(u) {
  for (;;) {
    const c = u[u.length - 1];
    if (!c) break;
    if ('.,;:!?\'"'.includes(c)) { u = u.slice(0, -1); continue; }
    const pairs = { ')': '(', ']': '[', '}': '{' };
    if (pairs[c] && (u.split(c).length > u.split(pairs[c]).length)) { u = u.slice(0, -1); continue; }
    break;
  }
  return u;
}

export function normalizeUrl(raw) {
  const s = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch { return null; }
}

// -> [{t:'text',v}, {t:'url',v,href}, {t:'mention',v:'ten'}, {t:'tag',v:'tag'}]
export function tokenize(text) {
  const out = [];
  const re = new RegExp(RE.source, RE.flags);
  let last = 0, m;
  while ((m = re.exec(text))) {
    let piece = m[0];
    if (m[1]) {
      piece = trimUrl(piece);
      re.lastIndex = m.index + piece.length;
    }
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[1]) {
      const href = normalizeUrl(piece);
      if (href) out.push({ t: 'url', v: piece, href }); else out.push({ t: 'text', v: piece });
    } else if (m[2]) out.push({ t: 'mention', v: m[2] });
    else out.push({ t: 'tag', v: m[3] });
    last = m.index + piece.length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

export function extract(text) {
  const urls = [], mentions = new Set(), tags = new Set();
  for (const k of tokenize(text)) {
    if (k.t === 'url') urls.push(k.href);
    else if (k.t === 'mention') mentions.add(k.v.toLowerCase());
    else if (k.t === 'tag') tags.add(k.v.toLowerCase());
  }
  return { urls, mentions: [...mentions], tags: [...tags] };
}
