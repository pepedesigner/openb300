import { randomBytes } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { parseYuanToMicro, microToYuan } from '../lib/money.js';

const CODE_RE = /^[A-Z0-9_-]{4,24}$/;

export function mapCoupon(row) {
  return {
    id: row.id,
    code: row.code,
    amountMicro: row.amount_micro,
    amountYuan: microToYuan(row.amount_micro),
    maxUses: row.max_uses,
    usedCount: row.used_count,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function createCouponService({ db, wallet, notifications, now }) {
  function listAdminCoupons() {
    return db.prepare('SELECT * FROM coupons ORDER BY id DESC LIMIT 200').all().map(mapCoupon);
  }

  function createCoupon(body = {}) {
    let code = String(body.code ?? '').trim().toUpperCase();
    if (code) {
      if (!CODE_RE.test(code)) {
        throw new HttpError(400, 'INVALID_CODE', '兑换码需为 4-24 位字母、数字、下划线或短横线');
      }
      const existing = db.prepare('SELECT id FROM coupons WHERE code = ?').get(code);
      if (existing) throw new HttpError(409, 'CODE_TAKEN', '该兑换码已存在');
    } else {
      code = `GPU${randomBytes(3).toString('hex').toUpperCase()}`;
    }

    let amountMicro;
    try {
      amountMicro = parseYuanToMicro(body.amountYuan);
    } catch (err) {
      throw new HttpError(400, 'INVALID_AMOUNT', err.message);
    }
    if (amountMicro < 1_000_000) throw new HttpError(400, 'INVALID_AMOUNT', '面额不能低于 1 元');
    if (amountMicro > 10_000_000_000) throw new HttpError(400, 'INVALID_AMOUNT', '面额不能超过 10000 元');

    const maxUses = Number(body.maxUses ?? 1);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) {
      throw new HttpError(400, 'INVALID_MAX_USES', '可用次数需为 1-100000 的整数');
    }

    let expiresAt = null;
    if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
      const timestamp = Number(body.expiresAt);
      if (!Number.isFinite(timestamp) || timestamp <= now()) {
        throw new HttpError(400, 'INVALID_EXPIRES', '过期时间需晚于当前时间');
      }
      expiresAt = Math.floor(timestamp);
    }

    const res = db.prepare(`
      INSERT INTO coupons (code, amount_micro, max_uses, used_count, status, expires_at, created_at)
      VALUES (?,?,?,0,'active',?,?)
    `).run(code, amountMicro, maxUses, expiresAt, now());
    return mapCoupon(db.prepare('SELECT * FROM coupons WHERE id = ?').get(Number(res.lastInsertRowid)));
  }

  function updateCoupon(id, body = {}) {
    const row = db.prepare('SELECT * FROM coupons WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'COUPON_NOT_FOUND', '兑换码不存在');
    let status = row.status;
    if (body.status !== undefined) {
      if (!['active', 'disabled'].includes(body.status)) {
        throw new HttpError(400, 'INVALID_STATUS', '状态只能为 active 或 disabled');
      }
      status = body.status;
    }
    db.prepare('UPDATE coupons SET status = ? WHERE id = ?').run(status, id);
    return mapCoupon(db.prepare('SELECT * FROM coupons WHERE id = ?').get(id));
  }

  function redeem(userId, body = {}) {
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!code) throw new HttpError(400, 'INVALID_CODE', '请输入兑换码');
    const coupon = db.prepare('SELECT * FROM coupons WHERE code = ?').get(code);
    if (!coupon) throw new HttpError(404, 'COUPON_NOT_FOUND', '兑换码不存在');
    if (coupon.status !== 'active') throw new HttpError(409, 'COUPON_DISABLED', '该兑换码已停用');
    if (coupon.expires_at && coupon.expires_at <= now()) throw new HttpError(409, 'COUPON_EXPIRED', '该兑换码已过期');
    if (coupon.used_count >= coupon.max_uses) throw new HttpError(409, 'COUPON_EXHAUSTED', '该兑换码已被领完');
    const redeemed = db.prepare('SELECT id FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?').get(coupon.id, userId);
    if (redeemed) throw new HttpError(409, 'COUPON_ALREADY_REDEEMED', '你已经兑换过该兑换码');

    db.prepare('INSERT INTO coupon_redemptions (coupon_id, user_id, created_at) VALUES (?,?,?)').run(coupon.id, userId, now());
    db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').run(coupon.id);
    const result = wallet.applyTransaction(userId, coupon.amount_micro, {
      type: 'coupon',
      note: `兑换码 ${coupon.code} 兑换`,
      ref: `coupon:${coupon.id}`,
    });
    notifications?.notify(userId, {
      type: 'coupon',
      title: '兑换码到账',
      message: `兑换码 ${coupon.code} 兑换成功，¥${microToYuan(coupon.amount_micro).toFixed(2)} 已计入余额。`,
      ref: `coupon:${coupon.id}`,
    });
    return {
      code: coupon.code,
      amountMicro: coupon.amount_micro,
      amountYuan: microToYuan(coupon.amount_micro),
      balanceMicro: result.balanceMicro,
      balanceYuan: microToYuan(result.balanceMicro),
    };
  }

  return { listAdminCoupons, createCoupon, updateCoupon, redeem };
}
