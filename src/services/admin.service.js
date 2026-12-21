import { HttpError } from '../lib/http.js';
import { parseYuanToMicro, microToYuan } from '../lib/money.js';
import { mapTransaction, mapPayment } from './wallet.service.js';

export function createAdminService({ db, wallet, instances, notifications, now }) {
  function overview() {
    const at = now();
    const dayStart = new Date(at);
    dayStart.setHours(0, 0, 0, 0);
    const dayStartMs = dayStart.getTime();

    const scalar = (sql, ...params) => db.prepare(sql).get(...params).v;

    const usersCount = scalar('SELECT COUNT(*) AS v FROM users');
    const runningInstances = scalar("SELECT COUNT(*) AS v FROM instances WHERE status = 'running'");
    const totalInstances = scalar('SELECT COUNT(*) AS v FROM instances');
    const revenueMicro = scalar("SELECT COALESCE(-SUM(amount_micro), 0) AS v FROM transactions WHERE type = 'consume'");
    const todayRevenueMicro = scalar("SELECT COALESCE(-SUM(amount_micro), 0) AS v FROM transactions WHERE type = 'consume' AND created_at >= ?", dayStartMs);
    const walletLiabilityMicro = scalar('SELECT COALESCE(SUM(balance_micro), 0) AS v FROM users');
    const todayNewUsers = scalar('SELECT COUNT(*) AS v FROM users WHERE created_at >= ?', dayStartMs);
    const todayRechargeMicro = scalar("SELECT COALESCE(SUM(amount_micro), 0) AS v FROM transactions WHERE type = 'recharge' AND created_at >= ?", dayStartMs);
    const pendingPayments = scalar("SELECT COUNT(*) AS v FROM payments WHERE status = 'pending'");
    const pendingInquiries = scalar("SELECT COUNT(*) AS v FROM inquiries WHERE status = 'new'");
    const pendingInvoices = scalar("SELECT COUNT(*) AS v FROM invoices WHERE status = 'pending'");

    const recentTransactions = db.prepare(`
      SELECT t.*, u.phone
      FROM transactions t JOIN users u ON u.id = t.user_id
      ORDER BY t.id DESC LIMIT 12
    `).all().map((row) => mapTransaction({ ...row, note: `[${row.phone}] ${row.note || row.ref || ''}` }));

    const days = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = new Date(dayStartMs);
      day.setDate(day.getDate() - offset);
      days.push({
        key: `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`,
        date: `${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`,
        micro: 0,
      });
    }
    const weekStart = new Date(dayStartMs);
    weekStart.setDate(weekStart.getDate() - 6);
    const consumeRows = db.prepare("SELECT amount_micro, created_at FROM transactions WHERE type = 'consume' AND created_at >= ?").all(weekStart.getTime());
    const bucketMap = new Map(days.map((item) => [item.key, item]));
    for (const row of consumeRows) {
      const date = new Date(row.created_at);
      const bucket = bucketMap.get(`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`);
      if (bucket) bucket.micro += -row.amount_micro;
    }
    const revenue7d = days.map((item) => ({ date: item.date, micro: item.micro, yuan: microToYuan(item.micro) }));

    return {
      usersCount,
      runningInstances,
      totalInstances,
      revenueMicro,
      revenueYuan: microToYuan(revenueMicro),
      todayRevenueMicro,
      todayRevenueYuan: microToYuan(todayRevenueMicro),
      walletLiabilityMicro,
      walletLiabilityYuan: microToYuan(walletLiabilityMicro),
      todayNewUsers,
      todayRechargeMicro,
      todayRechargeYuan: microToYuan(todayRechargeMicro),
      pendingPayments,
      pendingInquiries,
      pendingInvoices,
      revenue7d,
      recentTransactions,
    };
  }

  function listPayments() {
    return db.prepare(`
      SELECT p.*, u.phone FROM payments p JOIN users u ON u.id = p.user_id
      ORDER BY p.id DESC LIMIT 200
    `).all().map((row) => ({ ...mapPayment(row), userPhone: row.phone }));
  }

  function listUsers() {
    return db.prepare(`
      SELECT u.id, u.phone, u.role, u.balance_micro, u.created_at,
        (SELECT COUNT(*) FROM instances i WHERE i.user_id = u.id) AS instance_count,
        (SELECT COUNT(*) FROM instances i WHERE i.user_id = u.id AND i.status IN ('provisioning','running','stopped')) AS active_count,
        COALESCE((SELECT -SUM(t.amount_micro) FROM transactions t WHERE t.user_id = u.id AND t.type = 'consume'), 0) AS consumed_micro
      FROM users u
      ORDER BY u.id ASC
    `).all().map((row) => ({
      id: row.id,
      phone: row.phone,
      role: row.role,
      balanceMicro: row.balance_micro,
      balanceYuan: microToYuan(row.balance_micro),
      instanceCount: row.instance_count,
      activeCount: row.active_count,
      consumedMicro: row.consumed_micro,
      consumedYuan: microToYuan(row.consumed_micro),
      createdAt: row.created_at,
    }));
  }

  function adjustUserBalance(userId, body = {}) {
    const user = db.prepare('SELECT id, balance_micro FROM users WHERE id = ?').get(userId);
    if (!user) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
    let deltaMicro;
    try {
      deltaMicro = parseYuanToMicro(body.deltaYuan, { signed: true });
    } catch (err) {
      throw new HttpError(400, 'INVALID_AMOUNT', err.message);
    }
    if (deltaMicro === 0) throw new HttpError(400, 'INVALID_AMOUNT', '调整金额不能为 0');
    if (user.balance_micro + deltaMicro < 0) throw new HttpError(400, 'INVALID_AMOUNT', '调整后余额不能为负数');
    const note = String(body.note ?? '').trim().slice(0, 100) || '管理员调整';
    wallet.applyTransaction(userId, deltaMicro, { type: 'adjust', note, ref: 'admin' });
    const balanceMicro = user.balance_micro + deltaMicro;
    notifications?.notify(userId, {
      type: 'balance',
      title: '账户余额已调整',
      message: deltaMicro > 0
        ? `管理员为你增加了 ¥${microToYuan(deltaMicro).toFixed(2)} 余额（${note}），当前余额 ¥${microToYuan(balanceMicro).toFixed(2)}。`
        : `管理员扣减了 ¥${microToYuan(-deltaMicro).toFixed(2)} 余额（${note}），当前余额 ¥${microToYuan(balanceMicro).toFixed(2)}。`,
      ref: 'admin',
    });
    return { userId, balanceMicro, balanceYuan: microToYuan(balanceMicro) };
  }

  function getUserDetail(userId) {
    const row = db.prepare(`
      SELECT u.id, u.phone, u.role, u.balance_micro, u.created_at,
        (SELECT COUNT(*) FROM instances i WHERE i.user_id = u.id) AS instance_count,
        (SELECT COUNT(*) FROM instances i WHERE i.user_id = u.id AND i.status IN ('provisioning','running','stopped')) AS active_count,
        COALESCE((SELECT -SUM(t.amount_micro) FROM transactions t WHERE t.user_id = u.id AND t.type = 'consume'), 0) AS consumed_micro
      FROM users u WHERE u.id = ?
    `).get(userId);
    if (!row) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
    const transactions = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100')
      .all(userId)
      .map(mapTransaction);
    return {
      user: {
        id: row.id,
        phone: row.phone,
        role: row.role,
        balanceMicro: row.balance_micro,
        balanceYuan: microToYuan(row.balance_micro),
        instanceCount: row.instance_count,
        activeCount: row.active_count,
        consumedMicro: row.consumed_micro,
        consumedYuan: microToYuan(row.consumed_micro),
        createdAt: row.created_at,
      },
      instances: instances.listForUserAdmin(userId),
      transactions,
    };
  }

  function listInstances() {
    return instances.listAllAdmin();
  }

  return { overview, listUsers, adjustUserBalance, getUserDetail, listInstances, listPayments };
}
