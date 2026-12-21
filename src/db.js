import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hashPassword } from './lib/password.js';
import { parseYuanToMicro } from './lib/money.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  balance_micro INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  flag TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gpu_models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  vram_gb INTEGER NOT NULL,
  tier TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS offerings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  region_id INTEGER NOT NULL REFERENCES regions(id),
  gpu_model_id INTEGER NOT NULL REFERENCES gpu_models(id),
  title TEXT NOT NULL,
  gpu_count INTEGER NOT NULL DEFAULT 1,
  vcpu INTEGER NOT NULL,
  ram_gb INTEGER NOT NULL,
  disk_gb INTEGER NOT NULL,
  price_hour_micro INTEGER NOT NULL,
  stock_total INTEGER NOT NULL DEFAULT 0,
  stock_available INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'online',
  tags TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS instances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  offering_id INTEGER NOT NULL REFERENCES offerings(id),
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  region_id INTEGER NOT NULL REFERENCES regions(id),
  gpu_model_id INTEGER NOT NULL REFERENCES gpu_models(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT 'pytorch',
  external_id TEXT,
  ssh_host TEXT,
  ssh_port INTEGER,
  ssh_user TEXT,
  jupyter_url TEXT,
  price_hour_micro INTEGER NOT NULL,
  total_cost_micro INTEGER NOT NULL DEFAULT 0,
  run_ms INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  stopped_at INTEGER,
  stop_reason TEXT,
  terminated_at INTEGER,
  last_billed_at INTEGER,
  auto_stop_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  amount_micro INTEGER NOT NULL,
  balance_after_micro INTEGER NOT NULL,
  ref TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  channel TEXT NOT NULL,
  amount_micro INTEGER NOT NULL,
  status TEXT NOT NULL,
  trade_no TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE TABLE IF NOT EXISTS instance_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id INTEGER NOT NULL REFERENCES instances(id),
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  amount_micro INTEGER NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  coupon_id INTEGER NOT NULL REFERENCES coupons(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  UNIQUE(coupon_id, user_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  ref TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  company TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_info TEXT NOT NULL,
  target_market TEXT NOT NULL,
  gpu_model TEXT NOT NULL,
  gpu_count INTEGER NOT NULL DEFAULT 8,
  workload TEXT NOT NULL,
  budget_month TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  invoice_type TEXT NOT NULL DEFAULT 'special',
  amount_micro INTEGER NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  processed_at INTEGER
);

CREATE TABLE IF NOT EXISTS ssh_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS referral_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_id INTEGER NOT NULL REFERENCES users(id),
  invitee_id INTEGER NOT NULL REFERENCES users(id),
  payment_id INTEGER,
  reward_micro INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'engineer',
  monthly_budget_micro INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  UNIQUE(owner_id, member_phone)
);

CREATE INDEX IF NOT EXISTS idx_instances_user ON instances(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_instance_events_instance ON instance_events(instance_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_inquiries_status ON inquiries(status);
CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id);
CREATE INDEX IF NOT EXISTS idx_ssh_keys_user ON ssh_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_inviter ON referral_rewards(inviter_id);
CREATE INDEX IF NOT EXISTS idx_team_members_owner ON team_members(owner_id);
`;

const REGIONS = [
  ['us-west', '美国·硅谷', '美国', '🇺🇸'],
  ['us-east', '美国·弗吉尼亚', '美国', '🇺🇸'],
  ['eu-fra', '德国·法兰克福', '德国', '🇩🇪'],
  ['ap-tokyo', '日本·东京', '日本', '🇯🇵'],
  ['ap-singapore', '新加坡', '新加坡', '🇸🇬'],
  ['ap-hk', '中国·香港', '中国香港', '🇭🇰'],
];

const GPU_MODELS = [
  ['rtx3090', 'RTX 3090', 24, '消费级'],
  ['rtx4090', 'RTX 4090', 24, '消费级'],
  ['rtx5090', 'RTX 5090', 32, '消费级'],
  ['l4', 'L4', 24, '推理'],
  ['l40s', 'L40S', 48, '专业级'],
  ['a100', 'A100', 80, '企业级'],
  ['h100', 'H100', 80, '旗舰'],
  ['h200', 'H200', 141, '旗舰'],
  ['b200', 'B200', 192, 'Blackwell'],
  ['b300', 'B300', 288, 'Blackwell Ultra'],
];

const PROVIDERS = [
  ['owned', '自营节点', 'owned'],
  ['runpod', 'RunPod', 'upstream'],
  ['vastai', 'Vast.ai', 'upstream'],
  ['lambda', 'Lambda', 'upstream'],
];

const OFFERINGS = [
  { provider: 'vastai', region: 'us-east', model: 'rtx3090', gpuCount: 1, title: 'RTX 3090 单卡 · 极致性价比', vcpu: 8, ramGb: 32, diskGb: 100, priceYuan: '0.99', stock: 60, tags: '低价,训练入门' },
  { provider: 'owned', region: 'ap-singapore', model: 'l4', gpuCount: 1, title: 'L4 推理节点 · 新加坡', vcpu: 8, ramGb: 32, diskGb: 150, priceYuan: '1.10', stock: 12, tags: '推理,低延迟' },
  { provider: 'vastai', region: 'us-west', model: 'rtx4090', gpuCount: 1, title: 'RTX 4090 单卡 · 美西', vcpu: 12, ramGb: 48, diskGb: 100, priceYuan: '1.59', stock: 80, tags: '低价,走量' },
  { provider: 'owned', region: 'us-west', model: 'rtx4090', gpuCount: 1, title: 'RTX 4090 单卡 · 自营美西', vcpu: 16, ramGb: 64, diskGb: 120, priceYuan: '1.80', stock: 12, tags: '热门,国内直连优化' },
  { provider: 'runpod', region: 'us-west', model: 'rtx4090', gpuCount: 1, title: 'RTX 4090 单卡 · RunPod 美西', vcpu: 16, ramGb: 64, diskGb: 120, priceYuan: '1.99', stock: 40, tags: '预装环境,免运维' },
  { provider: 'vastai', region: 'ap-singapore', model: 'rtx4090', gpuCount: 1, title: 'RTX 4090 单卡 · 新加坡', vcpu: 12, ramGb: 48, diskGb: 100, priceYuan: '1.89', stock: 25, tags: '亚太,低延迟' },
  { provider: 'owned', region: 'ap-hk', model: 'rtx4090', gpuCount: 1, title: 'RTX 4090 单卡 · 香港', vcpu: 16, ramGb: 64, diskGb: 150, priceYuan: '2.20', stock: 6, tags: '国内直连,热门' },
  { provider: 'runpod', region: 'us-east', model: 'rtx5090', gpuCount: 1, title: 'RTX 5090 单卡 · RunPod 美东', vcpu: 16, ramGb: 64, diskGb: 150, priceYuan: '2.90', stock: 18, tags: '最新架构' },
  { provider: 'owned', region: 'ap-tokyo', model: 'rtx5090', gpuCount: 1, title: 'RTX 5090 单卡 · 自营东京', vcpu: 16, ramGb: 64, diskGb: 150, priceYuan: '3.20', stock: 6, tags: '亚太,最新架构' },
  { provider: 'owned', region: 'eu-fra', model: 'l40s', gpuCount: 1, title: 'L40S 单卡 · 法兰克福', vcpu: 16, ramGb: 64, diskGb: 200, priceYuan: '4.60', stock: 4, tags: '专业级,欧盟节点' },
  { provider: 'runpod', region: 'us-east', model: 'a100', gpuCount: 1, title: 'A100 80GB 单卡 · 美东', vcpu: 16, ramGb: 128, diskGb: 250, priceYuan: '11.90', stock: 15, tags: '大显存,训练' },
  { provider: 'owned', region: 'ap-hk', model: 'a100', gpuCount: 1, title: 'A100 80GB 单卡 · 香港', vcpu: 16, ramGb: 128, diskGb: 300, priceYuan: '13.90', stock: 2, tags: '大显存,国内直连' },
  { provider: 'lambda', region: 'us-east', model: 'h100', gpuCount: 1, title: 'H100 80GB 单卡 · Lambda', vcpu: 24, ramGb: 192, diskGb: 400, priceYuan: '16.80', stock: 10, tags: '旗舰,训练' },
  { provider: 'owned', region: 'ap-tokyo', model: 'h100', gpuCount: 1, title: 'H100 80GB 单卡 · 自营东京', vcpu: 24, ramGb: 192, diskGb: 400, priceYuan: '18.50', stock: 3, tags: '旗舰,亚太' },
  { provider: 'runpod', region: 'eu-fra', model: 'h200', gpuCount: 1, title: 'H200 141GB 单卡 · 法兰克福', vcpu: 32, ramGb: 256, diskGb: 500, priceYuan: '26.50', stock: 5, tags: '旗舰,超大显存' },
  { provider: 'lambda', region: 'ap-tokyo', model: 'h200', gpuCount: 1, title: 'H200 141GB 单卡 · Lambda 东京', vcpu: 32, ramGb: 256, diskGb: 500, priceYuan: '25.90', stock: 4, tags: '旗舰,亚太' },
];

const BLACKWELL_OFFERINGS = [
  { provider: 'lambda', region: 'us-east', model: 'b200', gpuCount: 1, title: 'B200 192GB 单卡 · Lambda 美东', vcpu: 32, ramGb: 256, diskGb: 800, priceYuan: '29.80', stock: 12, tags: 'Blackwell,192GB HBM3e,美区推理' },
  { provider: 'owned', region: 'us-west', model: 'b300', gpuCount: 1, title: 'B300 288GB 单卡 · 自营美西旗舰', vcpu: 32, ramGb: 256, diskGb: 1000, priceYuan: '36.80', stock: 8, tags: 'Blackwell Ultra,288GB HBM3e,FP4 推理,国内直连优化' },
  { provider: 'owned', region: 'ap-singapore', model: 'b300', gpuCount: 1, title: 'B300 288GB 单卡 · 新加坡低延迟', vcpu: 32, ramGb: 256, diskGb: 1000, priceYuan: '38.50', stock: 6, tags: 'Blackwell Ultra,亚太出海,低延迟' },
  { provider: 'lambda', region: 'us-west', model: 'h200', gpuCount: 8, title: 'H200 8卡整机 · 1128GB NVLink 美西', vcpu: 192, ramGb: 1536, diskGb: 12000, priceYuan: '189.00', stock: 4, tags: '8卡整机,NVLink,高性价比集群' },
  { provider: 'runpod', region: 'eu-fra', model: 'b200', gpuCount: 8, title: 'B200 8卡整机 · 法兰克福 GDPR', vcpu: 192, ramGb: 1536, diskGb: 12000, priceYuan: '228.00', stock: 2, tags: '8卡整机,Blackwell,欧盟 GDPR' },
  { provider: 'owned', region: 'us-west', model: 'b300', gpuCount: 8, title: 'B300 8卡整机 · 2304GB NVLink 美西', vcpu: 192, ramGb: 2048, diskGb: 16000, priceYuan: '278.00', stock: 3, tags: '8卡整机,Blackwell Ultra,NVLink,InfiniBand' },
  { provider: 'owned', region: 'ap-tokyo', model: 'b300', gpuCount: 8, title: 'B300 8卡整机 · 东京亚太旗舰', vcpu: 192, ramGb: 2048, diskGb: 16000, priceYuan: '288.00', stock: 2, tags: '8卡整机,Blackwell Ultra,日韩出海' },
];

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function openDb(dbPath) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  ensureColumn(db, 'instances', 'image', "TEXT NOT NULL DEFAULT 'pytorch'");
  ensureColumn(db, 'instances', 'auto_stop_at', 'INTEGER');
  ensureColumn(db, 'instances', 'ssh_key_id', 'INTEGER');
  ensureColumn(db, 'users', 'low_balance_alert_micro', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'low_balance_alerted_at', 'INTEGER');
  ensureColumn(db, 'users', 'invite_code', 'TEXT');
  ensureColumn(db, 'users', 'invited_by', 'INTEGER');
  const missingInvite = db.prepare("SELECT id FROM users WHERE invite_code IS NULL OR invite_code = ''").all();
  if (missingInvite.length) {
    const upd = db.prepare('UPDATE users SET invite_code = ? WHERE id = ?');
    for (const u of missingInvite) {
      upd.run(`OB3${String(u.id).padStart(3, '0')}A9`, u.id);
    }
  }
  return db;
}

function ensureBlackwellCatalog(db, now = Date.now()) {
  const hasB300 = db.prepare("SELECT id FROM gpu_models WHERE code = 'b300'").get();
  if (!hasB300) {
    const upsertModel = db.prepare('INSERT OR IGNORE INTO gpu_models (code, name, vram_gb, tier) VALUES (?,?,?,?)');
    for (const [code, name, vramGb, tier] of GPU_MODELS) {
      upsertModel.run(code, name, vramGb, tier);
    }
  }

  const existingTitles = new Set(db.prepare('SELECT title FROM offerings').all().map((r) => r.title));
  const regionMap = new Map(db.prepare('SELECT id, code FROM regions').all().map((r) => [r.code, r.id]));
  const modelMap = new Map(db.prepare('SELECT id, code FROM gpu_models').all().map((m) => [m.code, m.id]));
  const providerMap = new Map(db.prepare('SELECT id, code FROM providers').all().map((p) => [p.code, p.id]));

  const insertOffering = db.prepare(`
    INSERT INTO offerings (provider_id, region_id, gpu_model_id, title, gpu_count, vcpu, ram_gb, disk_gb, price_hour_micro, stock_total, stock_available, status, tags, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  for (const o of BLACKWELL_OFFERINGS) {
    if (existingTitles.has(o.title)) continue;
    const providerId = providerMap.get(o.provider);
    const regionId = regionMap.get(o.region);
    const modelId = modelMap.get(o.model);
    if (!providerId || !regionId || !modelId) continue;
    insertOffering.run(
      providerId,
      regionId,
      modelId,
      o.title,
      o.gpuCount ?? 1,
      o.vcpu,
      o.ramGb,
      o.diskGb,
      parseYuanToMicro(o.priceYuan),
      o.stock,
      o.stock,
      'online',
      o.tags,
      now,
    );
  }
}

export function seedDatabase(db) {
  const now = Date.now();
  const existing = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (existing > 0) {
    ensureBlackwellCatalog(db, now);
    return false;
  }

  const regionIds = new Map();
  const insertRegion = db.prepare('INSERT INTO regions (code, name, country, flag) VALUES (?,?,?,?)');
  for (const [code, name, country, flag] of REGIONS) {
    regionIds.set(code, Number(insertRegion.run(code, name, country, flag).lastInsertRowid));
  }

  const modelIds = new Map();
  const insertModel = db.prepare('INSERT INTO gpu_models (code, name, vram_gb, tier) VALUES (?,?,?,?)');
  for (const [code, name, vramGb, tier] of GPU_MODELS) {
    modelIds.set(code, Number(insertModel.run(code, name, vramGb, tier).lastInsertRowid));
  }

  const providerIds = new Map();
  const insertProvider = db.prepare('INSERT INTO providers (code, name, kind) VALUES (?,?,?)');
  for (const [code, name, kind] of PROVIDERS) {
    providerIds.set(code, Number(insertProvider.run(code, name, kind).lastInsertRowid));
  }

  const insertOffering = db.prepare(`
    INSERT INTO offerings (provider_id, region_id, gpu_model_id, title, gpu_count, vcpu, ram_gb, disk_gb, price_hour_micro, stock_total, stock_available, status, tags, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  for (const o of [...OFFERINGS, ...BLACKWELL_OFFERINGS]) {
    insertOffering.run(
      providerIds.get(o.provider),
      regionIds.get(o.region),
      modelIds.get(o.model),
      o.title,
      o.gpuCount ?? 1,
      o.vcpu,
      o.ramGb,
      o.diskGb,
      parseYuanToMicro(o.priceYuan),
      o.stock,
      o.stock,
      'online',
      o.tags,
      now,
    );
  }

  const insertUser = db.prepare('INSERT INTO users (phone, password_hash, role, balance_micro, invite_code, created_at) VALUES (?,?,?,?,?,?)');
  insertUser.run('13800000000', hashPassword('admin123'), 'admin', 0, 'OB3ADMIN', now);
  insertUser.run('13900000000', hashPassword('demo1234'), 'user', 500_000_000, 'OB3DEMO8', now);

  return true;
}
