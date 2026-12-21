import { randomBytes } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signToken, verifyToken } from '../lib/token.js';

const PHONE_RE = /^1[3-9]\d{9}$/;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEMO_SMS_CODE = '000000';
const INVITEE_BONUS_MICRO = 20_000_000; // 新人受邀注册立赠 ¥20

function generateInviteCode() {
  return `OB3${randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
}

export function createAuthService({ db, secret, wallet, notifications, now }) {
  function publicUser(row) {
    return {
      id: row.id,
      phone: row.phone,
      role: row.role,
      inviteCode: row.invite_code || '',
      balanceMicro: row.balance_micro,
      balanceYuan: row.balance_micro / 1_000_000,
      createdAt: row.created_at,
    };
  }

  function tokenFor(row) {
    const issuedAt = now();
    return signToken({ sub: row.id, role: row.role, iat: issuedAt, exp: issuedAt + TOKEN_TTL_MS }, secret);
  }

  function resolveInviter(inviteCode) {
    const clean = String(inviteCode ?? '').trim().toUpperCase();
    if (!clean) return null;
    return db.prepare('SELECT id, phone, invite_code FROM users WHERE invite_code = ?').get(clean) || null;
  }

  function applySignupBonus(newUserId, inviter) {
    if (!inviter || !wallet) return;
    wallet.applyTransaction(newUserId, INVITEE_BONUS_MICRO, {
      type: 'referral',
      note: `受邀注册礼金（邀请码 ${inviter.invite_code}）`,
      ref: `invite:${inviter.id}`,
    });
    notifications?.notify(newUserId, {
      type: 'referral',
      title: '受邀注册礼金 ¥20.00 已到账',
      message: `感谢通过邀请码 ${inviter.invite_code} 加入 OpenB300，¥20.00 出海算力体验金已发放至钱包。`,
      ref: `invite:${inviter.id}`,
    });
    notifications?.notify(inviter.id, {
      type: 'referral',
      title: '新好友通过你的邀请注册成功',
      message: `好友已使用你的邀请码注册 OpenB300，后续每次充值你将自动获得 5% 算力返佣。`,
      ref: `invitee:${newUserId}`,
    });
  }

  function register(body) {
    const phone = String(body.phone ?? '').trim();
    const password = String(body.password ?? '');
    if (!PHONE_RE.test(phone)) throw new HttpError(400, 'INVALID_PHONE', '请输入正确的 11 位手机号');
    if (password.length < 6 || password.length > 64) throw new HttpError(400, 'INVALID_PASSWORD', '密码长度需为 6-64 位');
    const existing = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
    if (existing) throw new HttpError(409, 'PHONE_TAKEN', '该手机号已注册，请直接登录');
    const inviter = resolveInviter(body.inviteCode);
    const res = db.prepare("INSERT INTO users (phone, password_hash, role, balance_micro, invite_code, invited_by, created_at) VALUES (?, ?, 'user', 0, ?, ?, ?)")
      .run(phone, hashPassword(password), generateInviteCode(), inviter?.id ?? null, now());
    const userId = Number(res.lastInsertRowid);
    if (inviter) applySignupBonus(userId, inviter);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return { token: tokenFor(row), user: publicUser(row) };
  }

  function login(body) {
    const phone = String(body.phone ?? '').trim();
    const password = String(body.password ?? '');
    const row = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '手机号或密码错误');
    }
    return { token: tokenFor(row), user: publicUser(row) };
  }

  function requestSmsCode(body = {}) {
    const phone = String(body.phone ?? '').trim();
    if (!PHONE_RE.test(phone)) throw new HttpError(400, 'INVALID_PHONE', '请输入正确的 11 位手机号');
    return { phone, code: DEMO_SMS_CODE, demo: true, message: '演示环境验证码固定为 000000' };
  }

  function loginWithSms(body = {}) {
    const phone = String(body.phone ?? '').trim();
    const code = String(body.code ?? '').trim();
    if (!PHONE_RE.test(phone)) throw new HttpError(400, 'INVALID_PHONE', '请输入正确的 11 位手机号');
    if (code !== DEMO_SMS_CODE) throw new HttpError(401, 'INVALID_CODE', '验证码错误或已过期');
    let row = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    let registered = false;
    if (!row) {
      const inviter = resolveInviter(body.inviteCode);
      const res = db.prepare("INSERT INTO users (phone, password_hash, role, balance_micro, invite_code, invited_by, created_at) VALUES (?, 'sms-login', 'user', 0, ?, ?, ?)")
        .run(phone, generateInviteCode(), inviter?.id ?? null, now());
      const userId = Number(res.lastInsertRowid);
      if (inviter) applySignupBonus(userId, inviter);
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      registered = true;
    }
    return { token: tokenFor(row), user: publicUser(row), registered };
  }

  function authenticate(token) {
    const payload = verifyToken(token, secret, now());
    if (!payload) throw new HttpError(401, 'UNAUTHORIZED', '登录已失效，请重新登录');
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    if (!row) throw new HttpError(401, 'UNAUTHORIZED', '用户不存在，请重新登录');
    return row;
  }

  return { register, login, requestSmsCode, loginWithSms, authenticate, publicUser };
}
