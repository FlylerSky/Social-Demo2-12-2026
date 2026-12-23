// Quy tắc "ai được thấy gì" nằm ĐÚNG MỘT CHỖ này và được đánh giá lúc đọc (không cache),
// nên đổi chế độ xem của bài / chặn / bỏ theo dõi có hiệu lực ngay lập tức.
export const BLOCKED = (a, b) =>
  `EXISTS(SELECT 1 FROM blocks bk WHERE (bk.blocker_id=${a} AND bk.blocked_id=${b}) OR (bk.blocker_id=${b} AND bk.blocked_id=${a}))`;
export const FOLLOWS = (a, b) =>
  `EXISTS(SELECT 1 FROM follows fw WHERE fw.follower_id=${a} AND fw.followee_id=${b} AND fw.status='accepted')`;

// Dùng với alias: posts p, users au (tác giả); tham số @me
export const POST_VISIBLE = `(p.author_id=@me OR (NOT ${BLOCKED('@me', 'p.author_id')} AND (
  (p.visibility='public' AND (au.is_private=0 OR ${FOLLOWS('@me', 'p.author_id')}))
  OR (p.visibility='followers' AND ${FOLLOWS('@me', 'p.author_id')})
  OR (p.visibility='close' AND EXISTS(SELECT 1 FROM close_friends cf WHERE cf.owner_id=p.author_id AND cf.friend_id=@me))
)))`;

export function isBlocked(db, a, b) {
  return !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(a, b, b, a);
}

export function canViewPost(db, postId, me) {
  return !!db.prepare(`SELECT 1 FROM posts p JOIN users au ON au.id=p.author_id WHERE p.id=@id AND ${POST_VISIBLE}`).get({ id: postId, me });
}

export function isFollowing(db, follower, followee) {
  return !!db.prepare("SELECT 1 FROM follows WHERE follower_id=? AND followee_id=? AND status='accepted'").get(follower, followee);
}
