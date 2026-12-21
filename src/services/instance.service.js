import { HttpError, notFound } from '../lib/http.js';
import { microToYuan } from '../lib/money.js';
import { normalizeImage } from '../lib/images.js';
import { mapTransaction } from './wallet.service.js';

const INSTANCE_SELECT = `
SELECT i.*,
       o.title AS offering_title, o.vcpu, o.ram_gb, o.disk_gb, o.gpu_count,
       r.code AS region_code, r.name AS region_name, r.country AS region_country, r.flag AS region_flag,
       m.code AS gpu_code, m.name AS gpu_name, m.vram_gb AS gpu_vram_gb,
       p.code AS provider_code, p.name AS provider_name, p.kind AS provider_kind,
       u.phone AS user_phone,
       k.name AS ssh_key_name
FROM instances i
JOIN offerings o ON o.id = i.offering_id
JOIN regions r ON r.id = i.region_id
JOIN gpu_models m ON m.id = i.gpu_model_id
JOIN providers p ON p.id = i.provider_id
JOIN users u ON u.id = i.user_id
LEFT JOIN ssh_keys k ON k.id = i.ssh_key_id`;

const OFFERING_FOR_RENTAL = `
SELECT o.*,
       p.code AS provider_code, p.name AS provider_name,
       r.code AS region_code, r.name AS region_name,
       m.code AS gpu_code, m.name AS gpu_name
FROM offerings o
JOIN providers p ON p.id = o.provider_id
JOIN regions r ON r.id = o.region_id
JOIN gpu_models m ON m.id = o.gpu_model_id
WHERE o.id = ?`;

export function createInstanceService({ db, providers, billing, now, provisionDelayMs = 1800 }) {
  function loadRaw(id) {
    return db.prepare(`${INSTANCE_SELECT} WHERE i.id = ?`).get(id);
  }

  function recordEvent(instanceId, type, message, at = now()) {
    db.prepare('INSERT INTO instance_events (instance_id, type, message, created_at) VALUES (?,?,?,?)')
      .run(instanceId, type, message, at);
  }

  function mapInstance(row, at = now()) {
    const liveMs = row.status === 'running' ? Math.max(0, at - row.last_billed_at) : 0;
    const image = normalizeImage(row.image) || { code: row.image, name: row.image };
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      image: { code: image.code, name: image.name },
      userId: row.user_id,
      userPhone: row.user_phone,
      offeringId: row.offering_id,
      offeringTitle: row.offering_title,
      region: { code: row.region_code, name: row.region_name, country: row.region_country, flag: row.region_flag },
      gpu: { code: row.gpu_code, name: row.gpu_name, vramGb: row.gpu_vram_gb },
      provider: { code: row.provider_code, name: row.provider_name, kind: row.provider_kind },
      specs: { vcpu: row.vcpu, ramGb: row.ram_gb, diskGb: row.disk_gb, gpuCount: row.gpu_count },
      priceHourMicro: row.price_hour_micro,
      priceHourYuan: microToYuan(row.price_hour_micro),
      totalCostMicro: row.total_cost_micro,
      estimatedCostMicro: row.total_cost_micro + Math.floor((row.price_hour_micro * liveMs) / 3_600_000),
      runMs: row.run_ms + liveMs,
      externalId: row.external_id,
      sshHost: row.ssh_host,
      sshPort: row.ssh_port,
      sshUser: row.ssh_user,
      sshKeyName: row.ssh_key_name ?? null,
      jupyterUrl: row.jupyter_url,
      createdAt: row.created_at,
      startedAt: row.started_at,
      stoppedAt: row.stopped_at,
      stopReason: row.stop_reason,
      terminatedAt: row.terminated_at,
      lastBilledAt: row.last_billed_at,
      autoStopAt: row.auto_stop_at ?? null,
    };
  }

  function requireOwned(userId, id) {
    const row = loadRaw(id);
    if (!row || row.user_id !== userId) throw notFound('INSTANCE_NOT_FOUND', '实例不存在');
    return row;
  }

  function getInstance(userId, id) {
    return mapInstance(requireOwned(userId, id));
  }

  function getInstanceDetail(userId, id) {
    const row = requireOwned(userId, id);
    const events = db.prepare('SELECT * FROM instance_events WHERE instance_id = ? ORDER BY id DESC LIMIT 50')
      .all(id)
      .map((event) => ({ id: event.id, type: event.type, message: event.message, createdAt: event.created_at }));
    const transactions = db.prepare("SELECT * FROM transactions WHERE user_id = ? AND type = 'consume' AND ref = ? ORDER BY id DESC LIMIT 100")
      .all(userId, `instance:${id}`)
      .map(mapTransaction);
    return { item: mapInstance(row), events, transactions };
  }

  function listForUser(userId) {
    const at = now();
    return db.prepare(`${INSTANCE_SELECT} WHERE i.user_id = ? ORDER BY i.id DESC`).all(userId).map((row) => mapInstance(row, at));
  }

  function listAllAdmin() {
    const at = now();
    return db.prepare(`${INSTANCE_SELECT} ORDER BY i.id DESC LIMIT 200`).all().map((row) => mapInstance(row, at));
  }

  function listForUserAdmin(userId) {
    const at = now();
    return db.prepare(`${INSTANCE_SELECT} WHERE i.user_id = ? ORDER BY i.id DESC LIMIT 100`).all(userId).map((row) => mapInstance(row, at));
  }

  function finalizeProvisioning(id) {
    const at = now();
    const result = db.prepare("UPDATE instances SET status = 'running', started_at = ?, last_billed_at = ? WHERE id = ? AND status = 'provisioning'")
      .run(at, at, id);
    if (result.changes > 0) recordEvent(id, 'running', '节点调度完成，实例开始运行', at);
  }

  async function createInstance(userId, body = {}) {
    const offeringId = Number(body.offeringId);
    if (!Number.isInteger(offeringId) || offeringId <= 0) {
      throw new HttpError(400, 'INVALID_OFFERING', '请选择要租用的算力商品');
    }
    const offering = db.prepare(OFFERING_FOR_RENTAL).get(offeringId);
    if (!offering || offering.status !== 'online') throw notFound('OFFERING_NOT_FOUND', '该算力商品不存在或已下架');

    const image = normalizeImage(body.image);
    if (!image) throw new HttpError(400, 'INVALID_IMAGE', '不支持的运行环境 / 镜像');

    const activeCount = db.prepare("SELECT COUNT(*) AS c FROM instances WHERE user_id = ? AND status IN ('provisioning','running','stopped')").get(userId).c;
    if (activeCount >= 10) {
      throw new HttpError(409, 'INSTANCE_LIMIT', '每账号最多同时保有 10 台实例，请先销毁不用的实例');
    }

    let autoStopHours = 0;
    if (body.autoStopHours !== undefined && body.autoStopHours !== null && body.autoStopHours !== '') {
      autoStopHours = Number(body.autoStopHours);
      if (!Number.isFinite(autoStopHours) || autoStopHours < 0 || autoStopHours > 720) {
        throw new HttpError(400, 'INVALID_AUTO_STOP', '定时关机时长需为 0-720 小时（0 表示不限）');
      }
    }

    let sshKey = null;
    if (body.sshKeyId !== undefined && body.sshKeyId !== null && body.sshKeyId !== '') {
      const keyId = Number(body.sshKeyId);
      sshKey = db.prepare('SELECT id, name FROM ssh_keys WHERE id = ? AND user_id = ?').get(keyId, userId);
      if (!sshKey) throw new HttpError(400, 'INVALID_SSH_KEY', '所选 SSH 公钥不存在');
    }

    const user = db.prepare('SELECT id, balance_micro FROM users WHERE id = ?').get(userId);
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', '用户不存在');
    const minCost = Math.ceil(offering.price_hour_micro / 60);
    if (user.balance_micro < minCost) {
      throw new HttpError(402, 'INSUFFICIENT_BALANCE', `余额不足，至少需覆盖 1 分钟费用 ¥${(minCost / 1_000_000).toFixed(2)}，请先充值`);
    }

    const took = db.prepare('UPDATE offerings SET stock_available = stock_available - 1 WHERE id = ? AND stock_available > 0').run(offeringId);
    if (took.changes === 0) throw new HttpError(409, 'SOLD_OUT', '该节点已售罄，请选择其他资源');

    const cleanName = (String(body.name ?? '').trim() || `${offering.gpu_name} · ${offering.region_name}`).slice(0, 40);
    const at = now();
    const autoStopAt = autoStopHours > 0 ? at + Math.round(autoStopHours * 3_600_000) : null;
    const inserted = db.prepare(`
      INSERT INTO instances (user_id, offering_id, provider_id, region_id, gpu_model_id, name, status, image, price_hour_micro, auto_stop_at, ssh_key_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(userId, offeringId, offering.provider_id, offering.region_id, offering.gpu_model_id, cleanName, 'provisioning', image.code, offering.price_hour_micro, autoStopAt, sshKey?.id ?? null, at);
    const instanceId = Number(inserted.lastInsertRowid);
    recordEvent(instanceId, 'create', `创建实例（${image.name} · ${offering.gpu_name}）`, at);
    if (sshKey) {
      recordEvent(instanceId, 'ssh-key', `已注入 SSH 公钥「${sshKey.name}」`, at);
    }
    if (autoStopAt) {
      recordEvent(instanceId, 'auto-stop-config', `已设置自动关机：${autoStopHours} 小时后`, at);
    }

    let connection;
    try {
      connection = await providers.forCode(offering.provider_code).provision({
        instance: { id: instanceId },
        regionCode: offering.region_code,
        gpuCode: offering.gpu_code,
        image: image.code,
        instanceName: cleanName,
      });
    } catch {
      const failedAt = now();
      db.prepare("UPDATE instances SET status = 'terminated', terminated_at = ?, stop_reason = ? WHERE id = ?")
        .run(failedAt, '资源开通失败', instanceId);
      recordEvent(instanceId, 'provision_failed', '节点开通失败，库存已释放', failedAt);
      db.prepare('UPDATE offerings SET stock_available = MIN(stock_total, stock_available + 1) WHERE id = ?').run(offeringId);
      throw new HttpError(502, 'PROVISION_FAILED', '节点开通失败，库存已释放，请稍后重试');
    }

    db.prepare('UPDATE instances SET external_id = ?, ssh_host = ?, ssh_port = ?, ssh_user = ?, jupyter_url = ? WHERE id = ?')
      .run(connection.externalId, connection.sshHost, connection.sshPort, connection.sshUser, connection.jupyterUrl, instanceId);

    if (provisionDelayMs <= 0) {
      finalizeProvisioning(instanceId);
    } else {
      const timer = setTimeout(() => finalizeProvisioning(instanceId), provisionDelayMs);
      timer.unref?.();
    }

    return getInstance(userId, instanceId);
  }

  async function stop(userId, id) {
    const row = requireOwned(userId, id);
    if (row.status !== 'running') throw new HttpError(409, 'INVALID_STATE', '仅运行中的实例可以停机');
    const at = now();
    billing.accrue(row, at);
    const result = db.prepare("UPDATE instances SET status = 'stopped', stopped_at = ?, stop_reason = '用户手动停机' WHERE id = ? AND status = 'running'")
      .run(at, id);
    if (result.changes > 0) recordEvent(id, 'stop', '用户手动停机', at);
    await providers.forCode(row.provider_code).stop(row);
    return getInstance(userId, id);
  }

  async function stopAll(userId) {
    const running = db.prepare("SELECT id FROM instances WHERE user_id = ? AND status = 'running'").all(userId);
    const stoppedIds = [];
    for (const row of running) {
      await stop(userId, row.id);
      stoppedIds.push(row.id);
    }
    return { stoppedCount: stoppedIds.length, stoppedIds };
  }

  async function start(userId, id) {
    const row = requireOwned(userId, id);
    if (row.status !== 'stopped') throw new HttpError(409, 'INVALID_STATE', '仅已停机的实例可以开机');
    const minCost = Math.ceil(row.price_hour_micro / 60);
    const user = db.prepare('SELECT balance_micro FROM users WHERE id = ?').get(userId);
    if (user.balance_micro < minCost) {
      throw new HttpError(402, 'INSUFFICIENT_BALANCE', `余额不足，至少需覆盖 1 分钟费用 ¥${(minCost / 1_000_000).toFixed(2)}，请先充值`);
    }
    await providers.forCode(row.provider_code).start(row);
    const at = now();
    db.prepare("UPDATE instances SET status = 'running', started_at = ?, last_billed_at = ?, stopped_at = NULL, stop_reason = NULL, auto_stop_at = NULL WHERE id = ?")
      .run(at, at, id);
    recordEvent(id, 'start', '实例已开机，恢复计费', at);
    if (row.auto_stop_at) recordEvent(id, 'auto-stop-config', '已重置自动关机设置', at);
    return getInstance(userId, id);
  }

  function setAutoStop(userId, id, body = {}) {
    const row = requireOwned(userId, id);
    if (row.status === 'terminated') throw new HttpError(409, 'INVALID_STATE', '已销毁的实例无法设置定时关机');
    const hours = Number(body.hours ?? 0);
    if (!Number.isFinite(hours) || hours < 0 || hours > 720) {
      throw new HttpError(400, 'INVALID_AUTO_STOP', '定时关机时长需为 0-720 小时（0 表示取消）');
    }
    const at = now();
    const autoStopAt = hours > 0 ? at + Math.round(hours * 3_600_000) : null;
    db.prepare('UPDATE instances SET auto_stop_at = ? WHERE id = ?').run(autoStopAt, id);
    recordEvent(id, 'auto-stop-config', hours > 0 ? `设置自动关机：${hours} 小时后` : '已取消自动关机', at);
    return getInstance(userId, id);
  }

  async function terminate(userId, id) {
    const row = requireOwned(userId, id);
    if (row.status === 'terminated') throw new HttpError(409, 'INVALID_STATE', '实例已销毁');
    const at = now();
    if (row.status === 'running') billing.accrue(row, at);
    db.prepare("UPDATE instances SET status = 'terminated', terminated_at = ?, stop_reason = COALESCE(stop_reason, '用户销毁实例') WHERE id = ?")
      .run(at, id);
    recordEvent(id, 'terminate', '用户销毁实例，资源与库存已释放', at);
    db.prepare('UPDATE offerings SET stock_available = MIN(stock_total, stock_available + 1) WHERE id = ?').run(row.offering_id);
    await providers.forCode(row.provider_code).terminate(row);
    return getInstance(userId, id);
  }

  function reimage(userId, id, body = {}) {
    const row = requireOwned(userId, id);
    if (row.status !== 'stopped') throw new HttpError(409, 'INVALID_STATE', '仅已停机的实例可以重装镜像');
    const image = normalizeImage(body.image);
    if (!image) throw new HttpError(400, 'INVALID_IMAGE', '不支持的运行环境 / 镜像');
    const at = now();
    db.prepare('UPDATE instances SET image = ? WHERE id = ?').run(image.code, id);
    recordEvent(id, 'reimage', `重装系统镜像为「${image.name}」`, at);
    return getInstance(userId, id);
  }

  function rename(userId, id, body = {}) {
    const row = requireOwned(userId, id);
    if (row.status === 'terminated') throw new HttpError(409, 'INVALID_STATE', '已销毁的实例无法重命名');
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 40) throw new HttpError(400, 'INVALID_NAME', '实例名称需为 1-40 个字符');
    const at = now();
    db.prepare('UPDATE instances SET name = ? WHERE id = ?').run(name, id);
    recordEvent(id, 'rename', `实例重命名为「${name}」`, at);
    return getInstance(userId, id);
  }

  return {
    createInstance,
    listForUser,
    listAllAdmin,
    listForUserAdmin,
    getInstance,
    getInstanceDetail,
    stop,
    stopAll,
    start,
    terminate,
    rename,
    reimage,
    setAutoStop,
    finalizeProvisioning,
  };
}
