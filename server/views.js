export const avatarUrl = (id) => (id ? `/media/${id}` : null);

export const userView = (r) => ({
  id: r.id, username: r.username, display_name: r.display_name,
  avatar: avatarUrl(r.avatar_id), is_private: !!r.is_private,
});
export const selfView = (r) => ({ ...userView(r), email: r.email, bio: r.bio, created_at: r.created_at });

// lấy cột người dùng từ hàng JOIN (prefix u_)
export const joinedUser = (r, p = 'u_') => ({
  id: r[p + 'id'], username: r[p + 'username'], display_name: r[p + 'display_name'], avatar: avatarUrl(r[p + 'avatar_id']),
});
