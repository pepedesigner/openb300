import { randomInt } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { parseYuanToMicro, microToYuan } from '../lib/money.js';

export const PAYMENT_CHANNELS = {
  alipay: '支付宝',
  wechat: '微信支付',
  bank: '企业对公转账',
};

const BANK_ACCOUNT = {
  accountName: '北京环球智算云科技有限公司（OpenB300 结算专户）',
  bankName: '招商银行北京中关村支行',
  accountNo: '1109 8824 6610 801',
  cnaps: '308100005027',
};

export function mapTransaction(row) {
  return {
    id: row.id,
    type: row.type,
    amountMicro: row.amount_micro,
    amountYuan: microToYuan(row.amount_micro),
    balanceAfterMicro: row.balance_after_micro,
    balanceAfterYuan: microToYuan(row.balance_after_micro),
    ref: row.ref,
    note: row.note,
    createdAt: row.created_at,
  };
}

export function mapPayment(row) {
  return {
    id: row.id,
    channel: row.channel,
    channelLabel: PAYMENT_CHANNELS[row.channel] || row.channel,
    amountMicro: row.amount_micro,
    amountYuan: microToYuan(row.amount_micro),
    status: row.status,
    tradeNo: row.trade_no,
    bankInfo: row.channel === 'bank' ? { ...BANK_ACCOUNT, remark: row.trade_no } : null,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

export function createWalletService({ db, notifications, now }) {
  function applyTransaction(userId, deltaMicro, { type, note = null, ref = null, coalesceMs = 0 } = {}) {
    const user = db.prepare('SELECT id, balance_micro, low_balance_alert_micro FROM users WHERE id = ?').get(userId);
    if (!user) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
    const balanceAfter = user.balance_micro + deltaMicro;
    if (balanceAfter < 0) throw new HttpError(402, 'INSUFFICIENT_BALANCE', '余额不足');
    const at = now();
    if (deltaMicro > 0 && user.low_balance_alert_micro > 0 && balanceAfter > user.low_balance_alert_micro) {
      db.prepare('UPDATE users SET balance_micro = ?, low_balance_alerted_at = NULL WHERE id = ?').run(balanceAfter, userId);
    } else {
      db.prepare('UPDATE users SET balance_micro = ? WHERE id = ?').run(balanceAfter, userId);
    }

    if (coalesceMs > 0 && type === 'consume' && ref) {
      const latest = db.prepare('SELECT id, type, ref, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);
      if (latest && latest.type === 'consume' && latest.ref === ref && at - latest.created_at < coalesceMs) {
        db.prepare('UPDATE transactions SET amount_micro = amount_micro + ?, balance_after_micro = ?, note = ?, created_at = ? WHERE id = ?')
          .run(deltaMicro, balanceAfter, note, at, latest.id);
        return { balanceMicro: balanceAfter, transactionId: latest.id };
      }
    }

    const res = db.prepare(`
      INSERT INTO transactions (user_id, type, amount_micro, balance_after_micro, ref, note, created_at)
      VALUES (?,?,?,?,?,?,?)
    `).run(userId, type, deltaMicro, balanceAfter, ref, note, at);
    return { balanceMicro: balanceAfter, transactionId: Number(res.lastInsertRowid) };
  }

  function getWallet(userId) {
    const user = db.prepare('SELECT id, balance_micro, low_balance_alert_micro, invite_code FROM users WHERE id = ?').get(userId);
    const transactions = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100')
      .all(userId)
      .map(mapTransaction);
    const totalsRow = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'recharge' THEN amount_micro ELSE 0 END), 0) AS recharge_micro,
        COALESCE(SUM(CASE WHEN type = 'coupon' THEN amount_micro ELSE 0 END), 0) AS coupon_micro,
        COALESCE(SUM(CASE WHEN type = 'referral' THEN amount_micro ELSE 0 END), 0) AS referral_micro,
        COALESCE(-SUM(CASE WHEN type = 'consume' THEN amount_micro ELSE 0 END), 0) AS consume_micro
      FROM transactions WHERE user_id = ?
    `).get(userId);
    const invitedCount = db.prepare('SELECT COUNT(*) AS c FROM users WHERE invited_by = ?').get(userId).c;
    const rewards = db.prepare(`
      SELECT r.*, u.phone AS invitee_phone
      FROM referral_rewards r
      JOIN users u ON u.id = r.invitee_id
      WHERE r.inviter_id = ?
      ORDER BY r.id DESC LIMIT 30
    `).all(userId).map((r) => ({
      id: r.id,
      inviteePhone: r.invitee_phone,
      rewardMicro: r.reward_micro,
      note: r.note,
      createdAt: r.created_at,
    }));
    return {
      balanceMicro: user.balance_micro,
      balanceYuan: microToYuan(user.balance_micro),
      lowBalanceAlertMicro: user.low_balance_alert_micro ?? 0,
      lowBalanceAlertYuan: microToYuan(user.low_balance_alert_micro ?? 0),
      totals: {
        rechargeMicro: totalsRow.recharge_micro,
        couponMicro: totalsRow.coupon_micro,
        referralMicro: totalsRow.referral_micro,
        consumeMicro: totalsRow.consume_micro,
      },
      referral: {
        inviteCode: user.invite_code || '',
        invitedCount,
        commissionRate: 0.05,
        totalRewardMicro: rewards.reduce((s, x) => s + x.rewardMicro, 0),
        rewards,
      },
      transactions,
    };
  }

  function updateSettings(userId, body = {}) {
    const raw = body.lowBalanceAlertYuan ?? 0;
    let alertMicro = 0;
    if (String(raw).trim() !== '' && Number(raw) !== 0) {
      try {
        alertMicro = parseYuanToMicro(raw);
      } catch (err) {
        throw new HttpError(400, 'INVALID_AMOUNT', err.message);
      }
      if (alertMicro < 0 || alertMicro > 1_000_000_000_000) {
        throw new HttpError(400, 'INVALID_AMOUNT', '预警阈值需在 ¥0 ~ ¥1,000,000 之间');
      }
    }
    db.prepare('UPDATE users SET low_balance_alert_micro = ?, low_balance_alerted_at = NULL WHERE id = ?')
      .run(alertMicro, userId);
    return {
      lowBalanceAlertMicro: alertMicro,
      lowBalanceAlertYuan: microToYuan(alertMicro),
    };
  }

  function getPaymentRow(id) {
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
  }

  function getPayment(userId, id) {
    const row = getPaymentRow(id);
    if (!row || row.user_id !== userId) throw new HttpError(404, 'PAYMENT_NOT_FOUND', '支付单不存在');
    return mapPayment(row);
  }

  function createPayment(userId, body = {}) {
    const channel = String(body.channel ?? '');
    if (!PAYMENT_CHANNELS[channel]) throw new HttpError(400, 'INVALID_CHANNEL', '不支持的支付渠道');
    let amountMicro;
    try {
      amountMicro = parseYuanToMicro(body.amountYuan);
    } catch (err) {
      throw new HttpError(400, 'INVALID_AMOUNT', err.message);
    }
    const minMicro = channel === 'bank' ? 100_000_000 : 1_000_000;
    const maxMicro = channel === 'bank' ? 500_000_000_000 : 10_000_000_000;
    if (amountMicro < minMicro) {
      throw new HttpError(400, 'INVALID_AMOUNT', channel === 'bank' ? '企业对公转账单次最低 ¥100' : '单次充值金额不能低于 1 元');
    }
    if (amountMicro > maxMicro) {
      throw new HttpError(400, 'INVALID_AMOUNT', channel === 'bank' ? '单次对公转账不能超过 ¥500,000（更大额度请联系专属顾问）' : '单次充值金额不能超过 10000 元');
    }
    const tradeNo = `PAY${now()}${randomInt(0, 1_000_000).toString().padStart(6, '0')}`;
    const res = db.prepare('INSERT INTO payments (user_id, channel, amount_micro, status, trade_no, created_at) VALUES (?,?,?,?,?,?)')
      .run(userId, channel, amountMicro, 'pending', tradeNo, now());
    return getPayment(userId, Number(res.lastInsertRowid));
  }

  function payPayment(userId, id, { mock = false } = {}) {
    const row = getPaymentRow(id);
    if (!row || row.user_id !== userId) throw new HttpError(404, 'PAYMENT_NOT_FOUND', '支付单不存在');
    if (row.status !== 'pending') throw new HttpError(409, 'PAYMENT_NOT_PENDING', '支付单已处理，请勿重复支付');
    if (!mock) throw new HttpError(400, 'PAYMENT_CHANNEL_NOT_CONFIGURED', '真实支付渠道尚未配置');
    const at = now();
    db.prepare("UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ?").run(at, id);
    const channelLabel = PAYMENT_CHANNELS[row.channel];
    const result = applyTransaction(userId, row.amount_micro, {
      type: 'recharge',
      note: `充值 · ${channelLabel}（演示）`,
      ref: `payment:${row.trade_no}`,
    });
    notifications?.notify(userId, {
      type: 'recharge',
      title: '充值到账',
      message: `${channelLabel}充值 ¥${microToYuan(row.amount_micro).toFixed(2)} 已到账，当前余额 ¥${microToYuan(result.balanceMicro).toFixed(2)}。`,
      ref: `payment:${row.trade_no}`,
    });

    const payer = db.prepare('SELECT id, phone, invited_by FROM users WHERE id = ?').get(userId);
    if (payer?.invited_by) {
      const rewardMicro = Math.floor(row.amount_micro * 0.05);
      if (rewardMicro > 0) {
        const masked = payer.phone.length === 11 ? `${payer.phone.slice(0, 3)}****${payer.phone.slice(7)}` : payer.phone;
        const note = `好友 ${masked} 充值 ¥${microToYuan(row.amount_micro).toFixed(2)} 的 5% 返佣`;
        const refResult = applyTransaction(payer.invited_by, rewardMicro, {
          type: 'referral',
          note,
          ref: `referral:${row.trade_no}`,
        });
        db.prepare('INSERT INTO referral_rewards (inviter_id, invitee_id, payment_id, reward_micro, note, created_at) VALUES (?,?,?,?,?,?)')
          .run(payer.invited_by, userId, id, rewardMicro, note, at);
        notifications?.notify(payer.invited_by, {
          type: 'referral',
          title: '邀请返佣已到账',
          message: `${note}，已发放 ¥${microToYuan(rewardMicro).toFixed(2)} 至钱包，当前余额 ¥${microToYuan(refResult.balanceMicro).toFixed(2)}。`,
          ref: `referral:${row.trade_no}`,
        });
      }
    }

    return getPayment(userId, id);
  }

  function cancelPayment(userId, id) {
    const row = getPaymentRow(id);
    if (!row || row.user_id !== userId) throw new HttpError(404, 'PAYMENT_NOT_FOUND', '支付单不存在');
    if (row.status !== 'pending') throw new HttpError(409, 'PAYMENT_NOT_PENDING', '仅待支付的充值单可以取消');
    db.prepare("UPDATE payments SET status = 'cancelled' WHERE id = ?").run(id);
    return getPayment(userId, id);
  }

  function listPayments(userId) {
    return db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId).map(mapPayment);
  }

  return { applyTransaction, getWallet, updateSettings, createPayment, payPayment, cancelPayment, getPayment, listPayments };
}
