import { createHash, randomBytes } from 'node:crypto';
import { HttpError, badRequest, notFound } from '../lib/http.js';
import { parseYuanToMicro, microToYuan } from '../lib/money.js';

const INQUIRY_STATUSES = ['new', 'contacted', 'quoted', 'closed'];
const INVOICE_TYPES = { special: '增值税专用发票', normal: '增值税普通发票' };
const INVOICE_STATUSES = ['pending', 'issued', 'rejected'];

function mapInquiry(row) {
  return {
    id: row.id,
    userId: row.user_id ?? null,
    userPhone: row.user_phone ?? null,
    company: row.company,
    contactName: row.contact_name,
    contactInfo: row.contact_info,
    targetMarket: row.target_market,
    gpuModel: row.gpu_model,
    gpuCount: row.gpu_count,
    workload: row.workload,
    budgetMonth: row.budget_month,
    notes: row.notes,
    status: row.status,
    adminNote: row.admin_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapInvoice(row) {
  return {
    id: row.id,
    userId: row.user_id,
    userPhone: row.user_phone ?? null,
    title: row.title,
    taxId: row.tax_id,
    invoiceType: row.invoice_type,
    invoiceTypeLabel: INVOICE_TYPES[row.invoice_type] || row.invoice_type,
    amountMicro: row.amount_micro,
    amountYuan: microToYuan(row.amount_micro),
    email: row.email,
    status: row.status,
    adminNote: row.admin_note,
    createdAt: row.created_at,
    processedAt: row.processed_at ?? null,
  };
}

function mapSshKey(row) {
  return {
    id: row.id,
    name: row.name,
    publicKey: row.public_key,
    fingerprint: row.fingerprint,
    createdAt: row.created_at,
  };
}

function computeFingerprint(publicKey) {
  const parts = publicKey.trim().split(/\s+/);
  const keyBody = parts[1] || publicKey.trim();
  const digest = createHash('sha256').update(keyBody).digest('base64').replace(/=+$/, '');
  return `SHA256:${digest.slice(0, 32)}`;
}

export function createEnterpriseService({ db, notifications, now }) {
  /* ---------- Overseas / B300 Cluster Inquiries ---------- */

  function createInquiry(user, body = {}) {
    const company = String(body.company ?? '').trim().slice(0, 80);
    const contactName = String(body.contactName ?? '').trim().slice(0, 40);
    const contactInfo = String(body.contactInfo ?? '').trim().slice(0, 80);
    const targetMarket = String(body.targetMarket ?? '北美').trim().slice(0, 40);
    const gpuModel = String(body.gpuModel ?? 'B300').trim().slice(0, 40);
    const gpuCount = Number(body.gpuCount ?? 8);
    const workload = String(body.workload ?? '大模型训练 / 推理').trim().slice(0, 60);
    const budgetMonth = String(body.budgetMonth ?? '').trim().slice(0, 40);
    const notes = String(body.notes ?? '').trim().slice(0, 500);

    if (!company) throw badRequest('INVALID_COMPANY', '请填写企业或团队名称');
    if (!contactName) throw badRequest('INVALID_CONTACT', '请填写联系人称呼');
    if (!contactInfo) throw badRequest('INVALID_CONTACT_INFO', '请填写手机号、微信或企业邮箱');
    if (!Number.isInteger(gpuCount) || gpuCount < 1 || gpuCount > 4096) {
      throw badRequest('INVALID_GPU_COUNT', '卡数需为 1-4096 的整数');
    }

    const at = now();
    const res = db.prepare(`
      INSERT INTO inquiries (user_id, company, contact_name, contact_info, target_market, gpu_model, gpu_count, workload, budget_month, notes, status, admin_note, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      user?.id ?? null,
      company,
      contactName,
      contactInfo,
      targetMarket,
      gpuModel,
      gpuCount,
      workload,
      budgetMonth,
      notes,
      'new',
      '',
      at,
      at,
    );
    const id = Number(res.lastInsertRowid);
    if (user?.id) {
      notifications?.notify(user.id, {
        type: 'inquiry',
        title: '出海集群预约已提交',
        message: `已收到 ${company} 的 ${gpuCount}× ${gpuModel}（${targetMarket}）方案预约，专属算力顾问将在 2 小时内联系你。`,
        ref: `inquiry:${id}`,
      });
    }
    return mapInquiry(db.prepare('SELECT * FROM inquiries WHERE id = ?').get(id));
  }

  function listUserInquiries(userId) {
    return db.prepare('SELECT * FROM inquiries WHERE user_id = ? ORDER BY id DESC LIMIT 30')
      .all(userId)
      .map(mapInquiry);
  }

  function listAdminInquiries() {
    return db.prepare(`
      SELECT q.*, u.phone AS user_phone
      FROM inquiries q
      LEFT JOIN users u ON u.id = q.user_id
      ORDER BY q.id DESC LIMIT 200
    `).all().map(mapInquiry);
  }

  function updateInquiry(id, body = {}) {
    const row = db.prepare('SELECT * FROM inquiries WHERE id = ?').get(id);
    if (!row) throw notFound('INQUIRY_NOT_FOUND', '咨询记录不存在');
    const status = body.status !== undefined ? String(body.status) : row.status;
    if (!INQUIRY_STATUSES.includes(status)) {
      throw badRequest('INVALID_STATUS', '无效的跟进状态');
    }
    const adminNote = body.adminNote !== undefined ? String(body.adminNote).trim().slice(0, 300) : row.admin_note;
    const at = now();
    db.prepare('UPDATE inquiries SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?')
      .run(status, adminNote, at, id);

    if (row.user_id && status !== row.status) {
      const statusText = { new: '待跟进', contacted: '顾问已联系', quoted: '已出具报价方案', closed: '已完成' }[status] || status;
      notifications?.notify(row.user_id, {
        type: 'inquiry',
        title: '出海方案预约状态更新',
        message: `你的 ${row.gpu_count}× ${row.gpu_model} 预约状态已更新为「${statusText}」${adminNote ? `：${adminNote}` : '。'}`,
        ref: `inquiry:${id}`,
      });
    }
    return mapInquiry(db.prepare('SELECT * FROM inquiries WHERE id = ?').get(id));
  }

  /* ---------- Domestic VAT Invoices ---------- */

  function invoiceQuota(userId) {
    const totalRechargeMicro = db.prepare("SELECT COALESCE(SUM(amount_micro), 0) AS v FROM transactions WHERE user_id = ? AND type = 'recharge'").get(userId).v;
    const usedMicro = db.prepare("SELECT COALESCE(SUM(amount_micro), 0) AS v FROM invoices WHERE user_id = ? AND status IN ('pending', 'issued')").get(userId).v;
    const availableMicro = Math.max(0, totalRechargeMicro - usedMicro);
    return { totalRechargeMicro, usedMicro, availableMicro };
  }

  function getUserInvoices(userId) {
    const items = db.prepare('SELECT * FROM invoices WHERE user_id = ? ORDER BY id DESC LIMIT 50')
      .all(userId)
      .map(mapInvoice);
    return { items, quota: invoiceQuota(userId) };
  }

  function createInvoice(userId, body = {}) {
    const title = String(body.title ?? '').trim().slice(0, 100);
    const taxId = String(body.taxId ?? '').trim().toUpperCase().slice(0, 30);
    const invoiceType = body.invoiceType === 'normal' ? 'normal' : 'special';
    const email = String(body.email ?? '').trim().slice(0, 100);

    if (!title) throw badRequest('INVALID_TITLE', '请填写发票抬头（公司全称）');
    if (taxId.length < 15 || !/^[A-Z0-9]+$/.test(taxId)) {
      throw badRequest('INVALID_TAX_ID', '请填写有效的 15-20 位纳税人识别号');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw badRequest('INVALID_EMAIL', '请填写有效的电子发票接收邮箱');
    }

    let amountMicro;
    try {
      amountMicro = parseYuanToMicro(body.amountYuan);
    } catch (err) {
      throw badRequest('INVALID_AMOUNT', err.message);
    }
    if (amountMicro < 10_000_000) {
      throw badRequest('INVALID_AMOUNT', '单次开票金额不能低于 ¥10.00');
    }

    const quota = invoiceQuota(userId);
    if (amountMicro > quota.availableMicro) {
      throw new HttpError(409, 'EXCEEDS_INVOICE_QUOTA', `可开票额度不足，当前剩余可开票金额 ¥${microToYuan(quota.availableMicro).toFixed(2)}`);
    }

    const at = now();
    const res = db.prepare(`
      INSERT INTO invoices (user_id, title, tax_id, invoice_type, amount_micro, email, status, admin_note, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)
    `).run(userId, title, taxId, invoiceType, amountMicro, email, 'pending', '', at);
    const id = Number(res.lastInsertRowid);

    notifications?.notify(userId, {
      type: 'invoice',
      title: '开票申请已提交',
      message: `已收到 ${title} ¥${microToYuan(amountMicro).toFixed(2)} ${INVOICE_TYPES[invoiceType]}申请，审核后将发送至 ${email}。`,
      ref: `invoice:${id}`,
    });
    return mapInvoice(db.prepare('SELECT * FROM invoices WHERE id = ?').get(id));
  }

  function listAdminInvoices() {
    return db.prepare(`
      SELECT inv.*, u.phone AS user_phone
      FROM invoices inv
      JOIN users u ON u.id = inv.user_id
      ORDER BY inv.id DESC LIMIT 200
    `).all().map(mapInvoice);
  }

  function updateInvoice(id, body = {}) {
    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
    if (!row) throw notFound('INVOICE_NOT_FOUND', '开票记录不存在');
    const status = String(body.status ?? '');
    if (!INVOICE_STATUSES.includes(status)) {
      throw badRequest('INVALID_STATUS', '无效的开票状态');
    }
    const adminNote = body.adminNote !== undefined ? String(body.adminNote).trim().slice(0, 200) : row.admin_note;
    const at = now();
    db.prepare('UPDATE invoices SET status = ?, admin_note = ?, processed_at = ? WHERE id = ?')
      .run(status, adminNote, status === 'pending' ? null : at, id);

    if (status !== row.status) {
      const label = status === 'issued' ? '已开具并发送至邮箱' : status === 'rejected' ? '已驳回' : '待审核';
      notifications?.notify(row.user_id, {
        type: 'invoice',
        title: `发票申请${label}`,
        message: `${row.title} ¥${microToYuan(row.amount_micro).toFixed(2)} ${label}${adminNote ? `（${adminNote}）` : '。'}`,
        ref: `invoice:${id}`,
      });
    }
    return mapInvoice(db.prepare('SELECT * FROM invoices WHERE id = ?').get(id));
  }

  /* ---------- SSH Public Keys ---------- */

  function listSshKeys(userId) {
    return db.prepare('SELECT * FROM ssh_keys WHERE user_id = ? ORDER BY id DESC').all(userId).map(mapSshKey);
  }

  function createSshKey(userId, body = {}) {
    const name = String(body.name ?? '').trim().slice(0, 40);
    const publicKey = String(body.publicKey ?? '').trim();
    if (!name) throw badRequest('INVALID_NAME', '请填写公钥名称（如 MacBook-Pro）');
    if (!/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+)\s+[A-Za-z0-9+/=]{20,}/.test(publicKey)) {
      throw badRequest('INVALID_SSH_KEY', '请粘贴合法的 OpenSSH 公钥（以 ssh-ed25519 / ssh-rsa 开头）');
    }
    const count = db.prepare('SELECT COUNT(*) AS c FROM ssh_keys WHERE user_id = ?').get(userId).c;
    if (count >= 10) {
      throw new HttpError(409, 'SSH_KEY_LIMIT', '每账号最多保存 10 个 SSH 公钥');
    }
    const fingerprint = computeFingerprint(publicKey);
    const at = now();
    const res = db.prepare('INSERT INTO ssh_keys (user_id, name, public_key, fingerprint, created_at) VALUES (?,?,?,?,?)')
      .run(userId, name, publicKey, fingerprint, at);
    return mapSshKey(db.prepare('SELECT * FROM ssh_keys WHERE id = ?').get(Number(res.lastInsertRowid)));
  }

  function deleteSshKey(userId, id) {
    const row = db.prepare('SELECT * FROM ssh_keys WHERE id = ?').get(id);
    if (!row || row.user_id !== userId) throw notFound('SSH_KEY_NOT_FOUND', 'SSH 公钥不存在');
    db.prepare('DELETE FROM ssh_keys WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  /* ---------- Developer API Keys ---------- */

  function hashApiKey(secretKey) {
    return createHash('sha256').update(secretKey).digest('hex');
  }

  function mapApiKey(row) {
    return {
      id: row.id,
      name: row.name,
      keyPrefix: row.key_prefix,
      lastUsedAt: row.last_used_at ?? null,
      createdAt: row.created_at,
    };
  }

  function listApiKeys(userId) {
    return db.prepare('SELECT * FROM api_keys WHERE user_id = ? ORDER BY id DESC').all(userId).map(mapApiKey);
  }

  function createApiKey(userId, body = {}) {
    const name = String(body.name ?? '').trim().slice(0, 40);
    if (!name) throw badRequest('INVALID_NAME', '请填写密钥名称（如 生产推理自动扩缩容）');
    const count = db.prepare('SELECT COUNT(*) AS c FROM api_keys WHERE user_id = ?').get(userId).c;
    if (count >= 10) throw new HttpError(409, 'API_KEY_LIMIT', '每账号最多创建 10 个 API 密钥');
    const raw = `ob3_${randomBytes(24).toString('hex')}`;
    const keyPrefix = `${raw.slice(0, 12)}...${raw.slice(-4)}`;
    const keyHash = hashApiKey(raw);
    const at = now();
    const res = db.prepare('INSERT INTO api_keys (user_id, name, key_prefix, key_hash, created_at) VALUES (?,?,?,?,?)')
      .run(userId, name, keyPrefix, keyHash, at);
    return {
      ...mapApiKey(db.prepare('SELECT * FROM api_keys WHERE id = ?').get(Number(res.lastInsertRowid))),
      secretKey: raw,
    };
  }

  function deleteApiKey(userId, id) {
    const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
    if (!row || row.user_id !== userId) throw notFound('API_KEY_NOT_FOUND', 'API 密钥不存在');
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  function authenticateApiKey(token) {
    if (!token || !token.startsWith('ob3_')) throw new HttpError(401, 'UNAUTHORIZED', '无效的 API 密钥');
    const row = db.prepare('SELECT id, user_id FROM api_keys WHERE key_hash = ?').get(hashApiKey(token));
    if (!row) throw new HttpError(401, 'UNAUTHORIZED', 'API 密钥不存在或已吊销');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', '用户不存在');
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now(), row.id);
    return user;
  }

  /* ---------- Enterprise Team Members & Quotas ---------- */

  const TEAM_ROLES = { engineer: '研发工程师', finance: '财务只读' };

  function mapTeamMember(row) {
    return {
      id: row.id,
      phone: row.member_phone,
      name: row.member_name,
      role: row.role,
      roleLabel: TEAM_ROLES[row.role] || row.role,
      monthlyBudgetMicro: row.monthly_budget_micro,
      monthlyBudgetYuan: microToYuan(row.monthly_budget_micro),
      status: row.status,
      createdAt: row.created_at,
    };
  }

  function listTeamMembers(ownerId) {
    return db.prepare('SELECT * FROM team_members WHERE owner_id = ? ORDER BY id DESC').all(ownerId).map(mapTeamMember);
  }

  function addTeamMember(ownerId, body = {}) {
    const phone = String(body.phone ?? '').trim();
    const name = String(body.name ?? '').trim().slice(0, 30);
    const role = body.role === 'finance' ? 'finance' : 'engineer';
    if (!/^1[3-9]\d{9}$/.test(phone)) throw badRequest('INVALID_PHONE', '请输入正确的 11 位成员手机号');
    if (!name) throw badRequest('INVALID_NAME', '请填写成员姓名或备注');
    let budgetMicro = 0;
    const rawBudget = body.monthlyBudgetYuan ?? '0';
    if (String(rawBudget).trim() !== '' && Number(rawBudget) !== 0) {
      try {
        budgetMicro = parseYuanToMicro(rawBudget);
      } catch (err) {
        throw badRequest('INVALID_BUDGET', err.message);
      }
      if (budgetMicro < 0 || budgetMicro > 10_000_000_000_000) {
        throw badRequest('INVALID_BUDGET', '月度配额超出范围');
      }
    }
    const count = db.prepare('SELECT COUNT(*) AS c FROM team_members WHERE owner_id = ?').get(ownerId).c;
    if (count >= 20) throw new HttpError(409, 'TEAM_LIMIT', '单个企业主账号最多添加 20 名团队成员');
    const exists = db.prepare('SELECT id FROM team_members WHERE owner_id = ? AND member_phone = ?').get(ownerId, phone);
    if (exists) throw new HttpError(409, 'MEMBER_EXISTS', '该手机号已在你的团队列表中');
    const at = now();
    const res = db.prepare(`
      INSERT INTO team_members (owner_id, member_phone, member_name, role, monthly_budget_micro, status, created_at)
      VALUES (?,?,?,?,?,?,?)
    `).run(ownerId, phone, name, role, budgetMicro, 'active', at);
    return mapTeamMember(db.prepare('SELECT * FROM team_members WHERE id = ?').get(Number(res.lastInsertRowid)));
  }

  function removeTeamMember(ownerId, id) {
    const row = db.prepare('SELECT * FROM team_members WHERE id = ?').get(id);
    if (!row || row.owner_id !== ownerId) throw notFound('MEMBER_NOT_FOUND', '团队成员不存在');
    db.prepare('DELETE FROM team_members WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  return {
    createInquiry,
    listUserInquiries,
    listAdminInquiries,
    updateInquiry,
    getUserInvoices,
    createInvoice,
    listAdminInvoices,
    updateInvoice,
    listSshKeys,
    createSshKey,
    deleteSshKey,
    listApiKeys,
    createApiKey,
    deleteApiKey,
    authenticateApiKey,
    listTeamMembers,
    addTeamMember,
    removeTeamMember,
  };
}
