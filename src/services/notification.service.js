import { HttpError } from '../lib/http.js';

export function mapNotification(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    ref: row.ref,
    read: Boolean(row.read_at),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

export function createNotificationService({ db, now }) {
  function notify(userId, { type, title, message, ref = null }) {
    const at = now();
    const res = db.prepare(`
      INSERT INTO notifications (user_id, type, title, message, ref, created_at)
      VALUES (?,?,?,?,?,?)
    `).run(userId, type, title, message, ref, at);
    return { id: Number(res.lastInsertRowid), createdAt: at };
  }

  function unreadCount(userId) {
    return db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId).c;
  }

  function listForUser(userId) {
    const items = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50')
      .all(userId)
      .map(mapNotification);
    return { items, unread: unreadCount(userId) };
  }

  function markRead(userId, id) {
    const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    if (!row || row.user_id !== userId) throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', '消息不存在');
    if (!row.read_at) db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(now(), id);
    return mapNotification(db.prepare('SELECT * FROM notifications WHERE id = ?').get(id));
  }

  function markAllRead(userId) {
    db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), userId);
    return { unread: 0 };
  }

  return { notify, unreadCount, listForUser, markRead, markAllRead };
}
