import { h, $, avatar, icon, rich, timeAgo, fullTime, toast, modal, confirmBox, sheet, spinner, empty, infinite, prepareImage, uid, debounce } from '../dom.js';
import { get, post, patch, del, upload } from '../api.js';
import { state } from '../state.js';
import { extract } from '../richtext.js';
import { VIS, visOf, suggestions } from './common.js';

// ---------- xem ảnh phóng to ----------
function lightbox(images, start) {
  let i = start;
  const img = h('img', { alt: '' });
  const show = () => { img.src = images[i].url; prev.classList.toggle('hidden', i === 0); next.classList.toggle('hidden', i === images.length - 1); };
  const prev = h('button', { class: 'icon-btn nav prev', 'aria-label': 'Ảnh trước', onclick: (e) => { e.stopPropagation(); i--; show(); } }, icon('back'));
  const next = h('button', { class: 'icon-btn nav next', 'aria-label': 'Ảnh sau', onclick: (e) => { e.stopPropagation(); i++; show(); } }, icon('next'));
  const m = modal([img, prev, next, h('button', { class: 'icon-btn close', 'aria-label': 'Đóng', onclick: () => m.close() }, icon('x'))], { className: 'lightbox', backdropClass: 'lightbox' });
  m.el.style.setProperty('background', 'transparent'); m.el.style.setProperty('padding', '0'); m.el.style.setProperty('max-width', 'none'); m.el.style.setProperty('width', '100%');
  m.el.addEventListener('click', () => m.close());
  show();
}

function pics(images) {
  if (!images.length) return null;
  const grid = h('div', { class: `pics n${images.length}` }, images.map((im, i) =>
    h('img', { src: images.length === 1 ? im.url : im.thumb, alt: 'Ảnh trong bài viết', width: im.width, height: im.height, loading: 'lazy', onclick: () => lightbox(images, i) })));
  return grid;
}

function linkPreview(pv) {
  if (!pv) return null;
  return h('a', { class: 'lp', href: pv.url, target: '_blank', rel: 'noopener noreferrer nofollow ugc' },
    pv.image && h('img', { src: pv.image, alt: '', loading: 'lazy' }),
    h('div', { class: 't' }, h('span', null, pv.site), pv.title && h('b', null, pv.title), pv.description && h('span', null, pv.description.length > 140 ? pv.description.slice(0, 139) + '…' : pv.description)));
}

// ---------- thẻ bài viết ----------
export function postCard(initial, { onRemove, detail = false, onChange } = {}) {
  let p = initial;
  let el = build();
  const swap = () => { const n = build(); el.replaceWith(n); el = n; onChange && onChange(p); };

  function build() {
    const a = p.author, vis = visOf(p.visibility);
    const head = h('div', { class: 'post-head' },
      h('a', { href: `#/u/${a.username}` }, avatar(a)),
      h('div', { class: 'who' },
        h('a', { class: 'name', href: `#/u/${a.username}` }, a.display_name),
        h('div', { class: 'muted small' }, '@' + a.username, ' · ',
          h('a', { class: 'muted', href: `#/post/${p.id}`, title: fullTime(p.created_at) }, timeAgo(p.created_at)), ' · ',
          h('span', { class: 'vis', title: vis.label }, icon(vis.icon)),
          p.edited && [' · ', h('span', { class: 'edited', title: fullTime(p.edited_at) }, 'đã chỉnh sửa')])),
      h('button', { class: 'icon-btn', 'aria-label': 'Tùy chọn bài viết', onclick: menu }, icon('dots')));

    let embedded = null;
    if (p.is_repost) {
      const o = p.repost;
      embedded = !o || o.unavailable
        ? h('div', { class: 'repost muted' }, 'Bài viết gốc không còn khả dụng.')
        : h('div', { class: 'repost' },
          h('div', { class: 'row' }, h('a', { href: `#/u/${o.author.username}` }, avatar(o.author, 's')),
            h('div', { class: 'grow' }, h('a', { class: 'name', href: `#/u/${o.author.username}` }, o.author.display_name), h('span', { class: 'muted small' }, ' @' + o.author.username + ' · ' + timeAgo(o.created_at)))),
          o.body && h('div', { class: 'post-body' }, rich(o.body)), pics(o.images), linkPreview(o.preview),
          h('a', { class: 'small', href: `#/post/${o.id}` }, 'Xem bài gốc'));
    }

    const act = (cls, ic, n, label, fn) => h('button', { class: `act ${cls}`, 'aria-label': label, onclick: fn }, icon(ic), n > 0 ? String(n) : '');
    return h('article', { class: 'card post', dataset: { id: p.id } }, head,
      p.body && h('div', { class: `post-body ${detail ? 'big' : ''}` }, rich(p.body)),
      pics(p.images), linkPreview(p.preview), embedded,
      h('div', { class: 'actions-row' },
        act(p.liked ? 'liked' : '', 'heart', p.like_count, p.liked ? 'Bỏ thích' : 'Thích', toggleLike),
        act('', 'comment', p.comment_count, 'Bình luận', () => { if (detail) $('.cbox textarea')?.focus(); else location.hash = `#/post/${p.id}`; }),
        p.visibility === 'public' && act('', 'share', p.share_count, 'Chia sẻ lại', share)));
  }

  async function toggleLike() {
    const was = p.liked;
    p = { ...p, liked: !was, like_count: p.like_count + (was ? -1 : 1) }; swap();
    try { const r = await (was ? del : post)(`/api/posts/${p.id}/like`); p = { ...p, liked: r.liked, like_count: r.like_count }; }
    catch (e) { p = { ...p, liked: was, like_count: p.like_count + (was ? 1 : -1) }; toast(e.message, 'error'); }
    swap();
  }

  function share() {
    sheet([
      { icon: 'share', label: 'Chia sẻ ngay', run: () => doShare('') },
      { icon: 'edit', label: 'Chia sẻ kèm suy nghĩ', run: () => {
        const ta = h('textarea', { rows: 3, placeholder: 'Viết gì đó về bài này...' });
        const m = modal([ta, h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Hủy'),
          h('button', { class: 'btn primary', onclick: async () => { await doShare(ta.value); m.close(); } }, 'Chia sẻ'))], { title: 'Chia sẻ lại' });
      } },
    ]);
  }
  async function doShare(text) {
    try {
      const vis = localStorage.getItem('tw_vis') || 'public';
      await post('/api/posts', { repost_of: p.id, body: text, visibility: vis === 'me' ? 'public' : vis });
      p = { ...p, share_count: p.share_count + 1 }; swap(); toast('Đã chia sẻ lên trang của bạn');
    } catch (e) { toast(e.message, 'error'); }
  }

  function menu() {
    if (p.mine) {
      sheet([
        { icon: 'edit', label: 'Sửa bài viết', run: edit },
        { icon: visOf(p.visibility).icon, label: 'Đổi chế độ xem', run: changeVis },
        { icon: 'trash', label: 'Xóa bài viết', danger: true, run: remove },
      ]);
    } else {
      sheet([
        { icon: 'user', label: `Xem trang của @${p.author.username}`, run: () => { location.hash = `#/u/${p.author.username}`; } },
        { icon: 'block', label: `Chặn @${p.author.username}`, danger: true, run: async () => {
          if (!(await confirmBox(`Chặn @${p.author.username}? Hai bên sẽ không còn thấy nhau trên Twelve.`, { ok: 'Chặn', danger: true }))) return;
          try { await post(`/api/blocks/${p.author.username}`); el.remove(); toast('Đã chặn'); } catch (e) { toast(e.message, 'error'); }
        } },
      ]);
    }
  }

  function changeVis() {
    sheet(VIS.map((o) => ({ icon: o.icon, label: o.label + (o.v === p.visibility ? '  ✓' : ''), run: async () => {
      try { const r = await patch(`/api/posts/${p.id}`, { visibility: o.v }); p = r.post; swap(); toast(`Đã đổi: ${o.label}`); } catch (e) { toast(e.message, 'error'); }
    } })), 'Ai được xem bài này?');
  }

  function edit() {
    const ta = h('textarea', { rows: 5, maxLength: 2000 }); ta.value = p.body;
    const err = h('div', { class: 'err' });
    const m = modal([ta, err, h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => m.close() }, 'Hủy'),
      h('button', { class: 'btn primary', onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await patch(`/api/posts/${p.id}`, { body: ta.value }); p = r.post; swap(); m.close(); } catch (x) { err.textContent = x.message; e.target.disabled = false; }
      } }, 'Lưu'))], { title: 'Sửa bài viết' });
  }

  async function remove() {
    if (!(await confirmBox('Xóa bài viết này? Không thể khôi phục.', { ok: 'Xóa', danger: true }))) return;
    try { await del(`/api/posts/${p.id}`); el.remove(); onRemove && onRemove(p); toast('Đã xóa bài viết'); } catch (e) { toast(e.message, 'error'); }
  }

  return { get el() { return el; }, update(patchObj) { p = { ...p, ...patchObj }; swap(); }, get post() { return p; } };
}

// ---------- ô soạn bài ----------
export function composer(onPosted) {
  const s = { vis: localStorage.getItem('tw_vis') || 'public', imgs: [], busy: false, lastUrl: null, seq: 0 };
  const ta = h('textarea', { rows: 2, maxLength: 2000, placeholder: 'Bạn đang nghĩ gì?', 'aria-label': 'Nội dung bài viết', oninput: () => { grow(); refresh(); lookupLink(); } });
  const thumbs = h('div', { class: 'thumbs hidden' });
  const pvBox = h('div');
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', onchange: () => { addFiles([...file.files]); file.value = ''; } });
  const visBtn = h('button', { class: 'btn small', type: 'button', onclick: pickVis });
  const photoBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Thêm ảnh', onclick: () => file.click() }, icon('image'));
  const postBtn = h('button', { class: 'btn primary small', type: 'button', onclick: submit }, 'Đăng');
  const counter = h('span', { class: 'hint' });
  const el = h('div', { class: 'card composer' }, ta, thumbs, pvBox, h('div', { class: 'bar' }, photoBtn, visBtn, h('span', { class: 'grow' }), counter, postBtn), file);

  function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 320) + 'px'; }
  function paintVis() { const o = visOf(s.vis); visBtn.replaceChildren(icon(o.icon), o.label); }
  function refresh() {
    const left = 2000 - [...ta.value].length;
    counter.textContent = left < 200 ? String(left) : '';
    postBtn.disabled = s.busy || (!ta.value.trim() && !s.imgs.length) || s.imgs.some((i) => !i.id);
    photoBtn.disabled = s.imgs.length >= 4;
  }
  function pickVis() {
    sheet(VIS.map((o) => ({ icon: o.icon, label: `${o.label} — ${o.desc}`, run: () => { s.vis = o.v; localStorage.setItem('tw_vis', o.v); paintVis(); } })), 'Ai được xem bài này?');
  }
  function paintThumbs() {
    thumbs.classList.toggle('hidden', !s.imgs.length);
    thumbs.replaceChildren(...s.imgs.map((i) => h('div', { class: `thumb ${i.id ? 'done' : ''}` }, h('img', { src: i.local, alt: '' }),
      h('button', { type: 'button', 'aria-label': 'Bỏ ảnh', onclick: () => { s.imgs = s.imgs.filter((x) => x !== i); paintThumbs(); refresh(); } }, icon('x')))));
  }
  async function addFiles(files) {
    for (const f of files) {
      if (s.imgs.length >= 4) { toast('Mỗi bài tối đa 4 ảnh'); break; }
      const item = { local: URL.createObjectURL(f), id: null };
      s.imgs.push(item); paintThumbs(); refresh();
      try { const blob = await prepareImage(f); item.id = (await upload('/api/media', blob)).id; }
      catch (e) { s.imgs = s.imgs.filter((x) => x !== item); toast(e.message, 'error'); }
      paintThumbs(); refresh();
    }
  }
  const lookupLink = debounce(async () => {
    const url = extract(ta.value).urls[0] || null;
    if (url === s.lastUrl) return;
    s.lastUrl = url; const my = ++s.seq;
    if (!url) return pvBox.replaceChildren();
    try {
      const r = await get(`/api/link-preview?url=${encodeURIComponent(url)}`);
      if (my === s.seq) pvBox.replaceChildren(...(r.preview ? [h('div', { class: 'lp-wrap' }, linkPreview(r.preview))] : []));
    } catch { /* không có xem trước thì thôi */ }
  }, 700);

  async function submit() {
    s.busy = true; refresh();
    try {
      const r = await post('/api/posts', { body: ta.value, visibility: s.vis, images: s.imgs.map((i) => i.id) });
      ta.value = ''; s.imgs = []; s.lastUrl = null; pvBox.replaceChildren(); paintThumbs(); grow();
      onPosted(r.post);
    } catch (e) { toast(e.message, 'error'); }
    s.busy = false; refresh();
  }
  paintVis(); refresh();
  return el;
}

// ---------- danh sách bài có cuộn tải thêm ----------
function postList(root, loader, emptyNode) {
  const list = h('div'), tail = h('div');
  root.append(list, tail);
  let before = 0, first = true;
  const stop = infinite(tail, async () => {
    const r = await loader(before);
    if (first && !r.items.length) { list.append(emptyNode); }
    first = false;
    for (const p of r.items) list.append(postCard(p).el);
    before = r.next;
    return !!r.next;
  });
  return { list, stop };
}

export function feedView(root) {
  const holder = h('div');
  root.append(composer((p) => { holder.querySelector('.empty-feed')?.remove(); holder.prepend(postCard(p).el); toast('Đã đăng'); }), holder);
  const emptyNode = h('div', { class: 'empty-feed' }, empty('Bảng tin của bạn còn trống', 'Theo dõi vài người để thấy bài của họ ở đây.'), suggestions());
  return postList(holder, (before) => get(`/api/feed?before=${before}`), emptyNode).stop;
}

export function tagView(root, { 1: tag }) {
  const t = decodeURIComponent(tag);
  root.append(h('h2', null, '#' + t));
  return postList(root, (before) => get(`/api/hashtags/${encodeURIComponent(t)}/posts?before=${before}`), empty('Chưa có bài nào', `Không có bài viết nào bạn xem được với #${t}.`)).stop;
}

export { postList };

// ---------- chi tiết bài + bình luận ----------
export async function postView(root, { 1: id }) {
  root.append(spinner());
  let post;
  try { post = (await get(`/api/posts/${id}`)).post; }
  catch (e) { root.replaceChildren(empty('Không xem được bài viết', 'Bài viết đã bị xóa, chuyển sang riêng tư, hoặc bạn không có quyền xem.')); return; }
  root.replaceChildren();
  const card = postCard(post, { detail: true, onRemove: () => { location.hash = '#/'; } });
  const list = h('div', { class: 'card pad' });
  const more = h('button', { class: 'btn small hidden', onclick: () => loadMore() }, 'Xem thêm bình luận');
  let after = 0, replyTo = null;
  const replyBar = h('div', { class: 'replying hidden' });
  const ta = h('textarea', { rows: 1, maxLength: 1000, placeholder: 'Viết bình luận...', 'aria-label': 'Bình luận', oninput: () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; } });
  const send = h('button', { class: 'btn primary small', onclick: submit }, 'Gửi');
  const box = h('div', null, replyBar, h('div', { class: 'cbox' }, ta, send));

  function commentEl(c, isReply) {
    const el = h('div', null);
    const repliesBox = h('div', { class: 'replies' });
    const body = h('div', { class: 'comment' }, h('a', { href: `#/u/${c.author.username}` }, avatar(c.author, 's')),
      h('div', { class: 'grow' },
        h('div', { class: 'bubble' }, h('a', { class: 'name', href: `#/u/${c.author.username}` }, c.author.display_name), h('div', null, rich(c.body))),
        h('div', { class: 'meta' }, h('span', { title: fullTime(c.created_at) }, timeAgo(c.created_at)),
          h('button', { onclick: () => setReply(c, isReply) }, 'Trả lời'),
          c.can_delete && h('button', { onclick: async () => {
            if (!(await confirmBox('Xóa bình luận này?', { ok: 'Xóa', danger: true }))) return;
            try { await del(`/api/comments/${c.id}`); el.remove(); card.update({ comment_count: Math.max(0, card.post.comment_count - 1 - (c.replies?.length || 0)) }); } catch (e) { toast(e.message, 'error'); }
          } }, 'Xóa'))));
    for (const r of c.replies || []) repliesBox.append(commentEl(r, true));
    el.append(body, repliesBox);
    el.repliesBox = repliesBox; el.cid = c.id;
    return el;
  }
  const byId = new Map();
  function addComment(c) { const e = commentEl(c, !!c.parent_id); byId.set(c.id, e); return e; }

  function setReply(c, isReply) {
    replyTo = { id: c.id, parent: c.parent_id || c.id, name: c.author.username };
    replyBar.classList.remove('hidden');
    replyBar.replaceChildren(h('span', null, `Đang trả lời ${c.author.display_name}`), h('button', { class: 'btn small', onclick: clearReply }, 'Hủy'));
    ta.value = isReply ? `@${c.author.username} ` : ''; ta.focus();
  }
  function clearReply() { replyTo = null; replyBar.classList.add('hidden'); }

  async function submit() {
    const text = ta.value.trim(); if (!text) return;
    send.disabled = true;
    try {
      const r = await post(`/api/posts/${post.id}/comments`, { body: text, parent_id: replyTo?.id });
      const c = r.comment;
      if (c.parent_id && byId.has(c.parent_id)) byId.get(c.parent_id).repliesBox.append(commentEl(c, true));
      else { list.querySelector('.empty')?.remove(); list.insertBefore(addComment(c), more); }
      ta.value = ''; ta.style.height = 'auto'; clearReply();
      card.update({ comment_count: card.post.comment_count + 1 });
    } catch (e) { toast(e.message, 'error'); }
    send.disabled = false;
  }

  async function loadMore() {
    more.disabled = true;
    try {
      const r = await get(`/api/posts/${post.id}/comments?after=${after}`);
      for (const c of r.items) list.insertBefore(addComment(c), more);
      after = r.next || after;
      more.classList.toggle('hidden', !r.next);
      if (!list.querySelector('.comment') && !r.items.length) list.insertBefore(h('div', { class: 'empty muted' }, 'Chưa có bình luận nào. Hãy là người đầu tiên.'), more);
    } catch (e) { toast(e.message, 'error'); }
    more.disabled = false;
  }
  list.append(h('div', { class: 'name' }, 'Bình luận'), more);
  root.append(card.el, list, box);
  loadMore();
}
