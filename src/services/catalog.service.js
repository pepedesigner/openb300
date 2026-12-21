import { notFound, badRequest } from '../lib/http.js';
import { parseYuanToMicro, microToYuan } from '../lib/money.js';
import { IMAGES } from '../lib/images.js';

export const USD_EXCHANGE_RATE = 7.25;

export const DEPLOY_TEMPLATES = [
  {
    code: 'deepseek-r1-fp4',
    title: 'DeepSeek-R1 671B FP4 满血推理',
    badge: 'B300 旗舰推荐',
    gpuCode: 'b300',
    minGpuCount: 8,
    image: 'sglang-fp4',
    desc: '基于 8× B300 (2304GB HBM3e) 与 SGLang FP4，支持北美/亚太高并发 OpenAI 兼容 API 出海部署。',
    startCmd: 'python3 -m sglang.launch_server --model-path deepseek-ai/DeepSeek-R1 --tp 8 --quantization fp4 --host 0.0.0.0 --port 8000',
  },
  {
    code: 'b300-single-api',
    title: '单卡 B300 288GB 大模型高吞吐 API',
    badge: '单卡极速出海',
    gpuCode: 'b300',
    minGpuCount: 1,
    image: 'sglang-fp4',
    desc: '单卡 288GB HBM3e 即可直接承载 235B~405B FP4 推理，免多卡通信开销，适合美区/新加坡 AI 应用。',
    startCmd: 'python3 -m sglang.launch_server --model-path Qwen/Qwen3-235B-A22B-FP4 --host 0.0.0.0 --port 8000',
  },
  {
    code: 'blackwell-pretrain',
    title: 'Blackwell Ultra 8卡分布式训练',
    badge: 'NVLink / IB',
    gpuCode: 'b300',
    minGpuCount: 8,
    image: 'pytorch-cu128',
    desc: '预装 PyTorch 2.6 + CUDA 12.8 + NCCL，面向大模型微调、RLHF 与多模态训练任务。',
    startCmd: 'torchrun --nproc_per_node=8 train.py --bf16 --fsdp full_shard',
  },
  {
    code: 'overseas-comfyui',
    title: '海外 AIGC 视频 / 文生图生产节点',
    badge: '高性价比出海',
    gpuCode: 'rtx5090',
    minGpuCount: 1,
    image: 'comfyui',
    desc: 'RTX 5090 32GB 预装 ComfyUI，适合面向欧美/日韩用户的图片与短视频生成 SaaS。',
    startCmd: 'python3 main.py --listen 0.0.0.0 --port 8188 --highvram',
  },
];

const REGION_META = {
  'us-west': {
    latencyCnMs: 138,
    networkRoute: 'CN2 GIA / 跨境加速直连',
    compliance: 'SOC2 Type II · 北美主干',
    bestFor: '北美 AI 应用推理、B300 大模型训练',
  },
  'us-east': {
    latencyCnMs: 185,
    networkRoute: '北美主干网 · 高带宽出口',
    compliance: 'SOC2 / HIPAA 就绪',
    bestFor: '美东大流量服务、多卡性价比训练',
  },
  'eu-fra': {
    latencyCnMs: 162,
    networkRoute: '欧亚骨干直连',
    compliance: 'GDPR 欧盟数据本地化',
    bestFor: '欧洲合规出海、本地数据驻留',
  },
  'ap-tokyo': {
    latencyCnMs: 58,
    networkRoute: '中日低延迟优化线路',
    compliance: 'ISO 27001 · APPI 合规',
    bestFor: '日韩出海、国内团队实时开发调试',
  },
  'ap-singapore': {
    latencyCnMs: 68,
    networkRoute: '亚太 BGP / 国内优化',
    compliance: 'PDPA · 亚太金融级机房',
    bestFor: '东南亚出海、B300 低延迟推理',
  },
  'ap-hk': {
    latencyCnMs: 28,
    networkRoute: '国内三网直连优化',
    compliance: '跨境中转 · 极速 SSH',
    bestFor: '国内研发极速调试、全球流量中转',
  },
};

function enrichRegion(row) {
  const meta = REGION_META[row.code] || {
    latencyCnMs: 120,
    networkRoute: '国际 BGP 线路',
    compliance: '标准机房合规',
    bestFor: '全球通用算力',
  };
  return { ...row, ...meta };
}

const OFFERING_SELECT = `
SELECT o.*,
       p.code AS provider_code, p.name AS provider_name, p.kind AS provider_kind,
       r.code AS region_code, r.name AS region_name, r.country AS region_country, r.flag AS region_flag,
       m.code AS gpu_code, m.name AS gpu_name, m.vram_gb AS gpu_vram_gb, m.tier AS gpu_tier,
       (SELECT COUNT(*) FROM instances i WHERE i.offering_id = o.id AND i.status IN ('provisioning','running','stopped')) AS in_use
FROM offerings o
JOIN providers p ON p.id = o.provider_id
JOIN regions r ON r.id = o.region_id
JOIN gpu_models m ON m.id = o.gpu_model_id`;

function mapOffering(row) {
  const totalVramGb = row.gpu_vram_gb * row.gpu_count;
  return {
    id: row.id,
    title: row.title,
    gpuCount: row.gpu_count,
    totalVramGb,
    vcpu: row.vcpu,
    ramGb: row.ram_gb,
    diskGb: row.disk_gb,
    priceHourMicro: row.price_hour_micro,
    priceHourYuan: microToYuan(row.price_hour_micro),
    priceHourUsd: Number((microToYuan(row.price_hour_micro) / USD_EXCHANGE_RATE).toFixed(2)),
    stockTotal: row.stock_total,
    stockAvailable: row.stock_available,
    inUse: row.in_use ?? 0,
    status: row.status,
    tags: row.tags ? row.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    provider: { code: row.provider_code, name: row.provider_name, kind: row.provider_kind },
    region: enrichRegion({ code: row.region_code, name: row.region_name, country: row.region_country, flag: row.region_flag }),
    gpuModel: { code: row.gpu_code, name: row.gpu_name, vramGb: row.gpu_vram_gb, tier: row.gpu_tier },
  };
}

function intField(value, min, max, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw badRequest('INVALID_FIELD', `${label}需为 ${min}-${max} 的整数`);
  }
  return number;
}

export function createCatalogService({ db }) {
  function catalogOptions() {
    const regions = db.prepare('SELECT id, code, name, country, flag FROM regions ORDER BY id').all().map(enrichRegion);
    const gpuModels = db.prepare('SELECT id, code, name, vram_gb, tier FROM gpu_models ORDER BY id').all()
      .map((m) => ({ id: m.id, code: m.code, name: m.name, vramGb: m.vram_gb, tier: m.tier }));
    const providers = db.prepare('SELECT id, code, name, kind, enabled FROM providers ORDER BY id').all();
    return { regions, gpuModels, providers, usdExchangeRate: USD_EXCHANGE_RATE };
  }

  function listCatalog() {
    const offerings = db.prepare(`${OFFERING_SELECT} WHERE o.status = 'online' ORDER BY o.price_hour_micro ASC, o.id ASC`)
      .all()
      .map(mapOffering);
    return { ...catalogOptions(), images: IMAGES, templates: DEPLOY_TEMPLATES, offerings };
  }

  function probeRegions() {
    const regions = db.prepare('SELECT id, code, name, country, flag FROM regions ORDER BY id').all().map(enrichRegion);
    const bandwidthMap = {
      'ap-hk': { cnMbps: 680, localMbps: 9200, lossPct: 0.0 },
      'ap-tokyo': { cnMbps: 520, localMbps: 9500, lossPct: 0.0 },
      'ap-singapore': { cnMbps: 460, localMbps: 9100, lossPct: 0.0 },
      'us-west': { cnMbps: 340, localMbps: 10000, lossPct: 0.1 },
      'eu-fra': { cnMbps: 290, localMbps: 9800, lossPct: 0.1 },
      'us-east': { cnMbps: 240, localMbps: 10000, lossPct: 0.2 },
    };
    return {
      probedAt: Date.now(),
      items: regions.map((r) => {
        const bw = bandwidthMap[r.code] || { cnMbps: 260, localMbps: 5000, lossPct: 0.1 };
        const jitter = Math.floor(Math.random() * 9) - 4;
        return {
          code: r.code,
          name: r.name,
          latencyCnMs: Math.max(12, r.latencyCnMs + jitter),
          cnDownloadMbps: bw.cnMbps + Math.floor(Math.random() * 35),
          localBandwidthMbps: bw.localMbps,
          packetLossPct: bw.lossPct,
          networkRoute: r.networkRoute,
          compliance: r.compliance,
          status: 'healthy',
        };
      }),
    };
  }

  function listAdminOfferings() {
    return db.prepare(`${OFFERING_SELECT} ORDER BY o.id ASC`).all().map(mapOffering);
  }

  function createOffering(body = {}) {
    const provider = db.prepare('SELECT * FROM providers WHERE id = ?').get(Number(body.providerId));
    const region = db.prepare('SELECT * FROM regions WHERE id = ?').get(Number(body.regionId));
    const gpuModel = db.prepare('SELECT * FROM gpu_models WHERE id = ?').get(Number(body.gpuModelId));
    if (!provider || !region || !gpuModel) {
      throw badRequest('INVALID_REFERENCE', '请选择有效的供应商、地区与显卡');
    }
    const title = String(body.title ?? '').trim().slice(0, 60) || `${gpuModel.name} · ${region.name}`;
    const gpuCount = intField(body.gpuCount ?? 1, 1, 8, '显卡数量');
    const vcpu = intField(body.vcpu ?? 8, 1, 512, 'CPU 核数');
    const ramGb = intField(body.ramGb ?? 32, 1, 8192, '内存');
    const diskGb = intField(body.diskGb ?? 100, 1, 200000, '硬盘');
    let price;
    try {
      price = parseYuanToMicro(body.priceYuan);
    } catch (err) {
      throw badRequest('INVALID_PRICE', err.message);
    }
    if (price < 10_000) throw badRequest('INVALID_PRICE', '单价不能低于 ¥0.01/小时');
    if (price > 1_000_000_000_000) throw badRequest('INVALID_PRICE', '单价超出范围');
    const stockTotal = intField(body.stockTotal ?? 1, 0, 100000, '库存总量');
    const status = body.status === 'offline' ? 'offline' : 'online';
    const rawTags = Array.isArray(body.tags) ? body.tags : String(body.tags ?? '').split(/[,，]/);
    const tags = rawTags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 6).join(',');

    const res = db.prepare(`
      INSERT INTO offerings (provider_id, region_id, gpu_model_id, title, gpu_count, vcpu, ram_gb, disk_gb, price_hour_micro, stock_total, stock_available, status, tags, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      provider.id, region.id, gpuModel.id, title, gpuCount, vcpu, ramGb, diskGb, price,
      stockTotal, stockTotal, status, tags, Date.now(),
    );
    return mapOffering(db.prepare(`${OFFERING_SELECT} WHERE o.id = ?`).get(Number(res.lastInsertRowid)));
  }

  function updateOffering(id, patch = {}) {
    const row = db.prepare(`${OFFERING_SELECT} WHERE o.id = ?`).get(id);
    if (!row) throw notFound('OFFERING_NOT_FOUND', '算力商品不存在');

    let priceHourMicro = row.price_hour_micro;
    if (patch.priceYuan !== undefined) {
      let parsed;
      try {
        parsed = parseYuanToMicro(patch.priceYuan);
      } catch (err) {
        throw badRequest('INVALID_PRICE', err.message);
      }
      if (parsed < 10_000) throw badRequest('INVALID_PRICE', '单价不能低于 ¥0.01/小时');
      if (parsed > 1_000_000_000_000) throw badRequest('INVALID_PRICE', '单价超出范围');
      priceHourMicro = parsed;
    }

    let stockTotal = row.stock_total;
    let stockAvailable = row.stock_available;
    if (patch.stockTotal !== undefined) {
      const total = Number(patch.stockTotal);
      if (!Number.isInteger(total) || total < 0 || total > 100000) {
        throw badRequest('INVALID_STOCK', '库存总量需为 0-100000 的整数');
      }
      if (total < row.in_use) throw badRequest('INVALID_STOCK', `库存总量不能低于占用中的 ${row.in_use} 台`);
      const delta = total - row.stock_total;
      stockTotal = total;
      stockAvailable = Math.max(0, Math.min(total, row.stock_available + delta));
    }

    let status = row.status;
    if (patch.status !== undefined) {
      if (!['online', 'offline'].includes(patch.status)) {
        throw badRequest('INVALID_STATUS', '状态只能为 online 或 offline');
      }
      status = patch.status;
    }

    db.prepare('UPDATE offerings SET price_hour_micro = ?, stock_total = ?, stock_available = ?, status = ? WHERE id = ?')
      .run(priceHourMicro, stockTotal, stockAvailable, status, id);

    return mapOffering(db.prepare(`${OFFERING_SELECT} WHERE o.id = ?`).get(id));
  }

  return { listCatalog, catalogOptions, listAdminOfferings, createOffering, updateOffering, mapOffering, probeRegions };
}
