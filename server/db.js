// SQLite (chế độ WAL) - đủ cho vài chục nghìn người dùng nếu chạy 1 máy chủ.
// Toàn bộ truy vấn nằm trong các module route; muốn đổi sang Postgres sau này chỉ cần thay lớp này + các câu SQL.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const MIGRATIONS = [`
CREATE TABLE users(
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  avatar_id TEXT,
  is_private INTEGER NOT NULL DEFAULT 0,
  pass_hash TEXT NOT NULL,
  invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

-- owner_id NULL = mã gốc do quản trị tạo bằng "npm run invite"
CREATE TABLE invites(
  code TEXT PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX invites_owner ON invites(owner_id);

CREATE TABLE sessions(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE reset_tokens(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE follows(
  id INTEGER PRIMARY KEY,
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('accepted','pending')),
  created_at INTEGER NOT NULL,
  UNIQUE(follower_id, followee_id)
);
CREATE INDEX follows_followee ON follows(followee_id, status, id);

CREATE TABLE blocks(
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(blocker_id, blocked_id)
) WITHOUT ROWID;
CREATE INDEX blocks_blocked ON blocks(blocked_id);

CREATE TABLE close_friends(
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id, friend_id)
) WITHOUT ROWID;
CREATE INDEX close_friends_friend ON close_friends(friend_id);

CREATE TABLE posts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','followers','close','me')),
  is_repost INTEGER NOT NULL DEFAULT 0,
  repost_of INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  preview_url TEXT,
  created_at INTEGER NOT NULL,
  edited_at INTEGER
);
CREATE INDEX posts_author ON posts(author_id, id DESC);
CREATE INDEX posts_repost ON posts(repost_of);

CREATE TABLE post_tags(
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY(tag, post_id)
) WITHOUT ROWID;
CREATE INDEX post_tags_post ON post_tags(post_id);

CREATE TABLE likes(
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX likes_user ON likes(user_id);

CREATE TABLE comments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_post ON comments(post_id, parent_id, id);
CREATE INDEX comments_author ON comments(author_id);

-- kind: post (ảnh bài viết) | avatar | preview (ảnh khung xem trước link)
CREATE TABLE media(
  id TEXT PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('post','avatar','preview')),
  post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX media_post ON media(post_id, position);
CREATE INDEX media_owner ON media(owner_id, kind);

CREATE TABLE link_previews(
  url TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  title TEXT, description TEXT, site TEXT,
  image_id TEXT,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE conversations(
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('direct','group')),
  name TEXT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  direct_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  last_message_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE conv_members(
  conv_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  since_message_id INTEGER NOT NULL DEFAULT 0,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(conv_id, user_id)
) WITHOUT ROWID;
CREATE INDEX conv_members_user ON conv_members(user_id);

CREATE TABLE messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conv_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,
  kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','system')),
  body TEXT NOT NULL,
  shadow INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX messages_conv ON messages(conv_id, id);
-- chống gửi trùng: cùng (nhóm, người gửi, client_id) chỉ tồn tại 1 tin
CREATE UNIQUE INDEX messages_dedupe ON messages(conv_id, sender_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX notifications_user ON notifications(user_id, id DESC);
CREATE INDEX notifications_actor ON notifications(actor_id);
CREATE UNIQUE INDEX notifications_uniq ON notifications(user_id, actor_id, type, IFNULL(post_id,0), IFNULL(comment_id,0));
`];

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'twelve.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  let v = db.pragma('user_version', { simple: true });
  for (; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    db.exec(MIGRATIONS[v]);
    db.pragma(`user_version = ${v + 1}`);
    db.exec('COMMIT');
  }
  return db;
}
