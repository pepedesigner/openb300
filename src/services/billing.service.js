export function createBillingService({ db, wallet, providers, notifications, now }) {
  function accrue(instance, at = now()) {
    const elapsed = Math.max(0, at - instance.last_billed_at);
    if (elapsed <= 0) return { chargedMicro: 0, autoStopped: false, stopped: false };

    const price = instance.price_hour_micro;
    const cost = Math.floor((price * elapsed) / 3_600_000);
    const user = db.prepare('SELECT balance_micro, low_balance_alert_micro, low_balance_alerted_at FROM users WHERE id = ?').get(instance.user_id);

    let charged = 0;
    let autoStopped = false;
    let balanceAfter = user.balance_micro;

    if (user.balance_micro >= cost) {
      charged = cost;
      if (charged > 0) {
        const res = wallet.applyTransaction(instance.user_id, -charged, {
          type: 'consume',
          note: `实例「${instance.name}」按秒计费`,
          ref: `instance:${instance.id}`,
          coalesceMs: 60_000,
        });
        balanceAfter = res.balanceMicro;
      }
    } else {
      const affordableMs = price > 0 ? Math.floor((user.balance_micro * 3_600_000) / price) : elapsed;
      charged = Math.floor((price * Math.min(elapsed, affordableMs)) / 3_600_000);
      if (charged > 0) {
        const res = wallet.applyTransaction(instance.user_id, -charged, {
          type: 'consume',
          note: `实例「${instance.name}」按秒计费`,
          ref: `instance:${instance.id}`,
          coalesceMs: 60_000,
        });
        balanceAfter = res.balanceMicro;
      }
      autoStopped = true;
    }

    if (!autoStopped && charged > 0 && user.low_balance_alert_micro > 0 && !user.low_balance_alerted_at && balanceAfter <= user.low_balance_alert_micro) {
      db.prepare('UPDATE users SET low_balance_alerted_at = ? WHERE id = ?').run(at, instance.user_id);
      notifications?.notify(instance.user_id, {
        type: 'balance',
        title: '账户余额低于预警阈值',
        message: `当前余额 ¥${(balanceAfter / 1_000_000).toFixed(2)}，已低于你设置的预警阈值 ¥${(user.low_balance_alert_micro / 1_000_000).toFixed(2)}，请及时充值以免 B300/GPU 实例中断。`,
        ref: `balance-alert:${at}`,
      });
    }

    const scheduledStop = !autoStopped && Boolean(instance.auto_stop_at) && at >= instance.auto_stop_at;

    db.prepare('UPDATE instances SET total_cost_micro = total_cost_micro + ?, run_ms = run_ms + ?, last_billed_at = ? WHERE id = ?')
      .run(charged, elapsed, at, instance.id);

    if (autoStopped) {
      db.prepare("UPDATE instances SET status = 'stopped', stopped_at = ?, stop_reason = ? WHERE id = ? AND status = 'running'")
        .run(at, '余额不足，系统已自动停机', instance.id);
      db.prepare('INSERT INTO instance_events (instance_id, type, message, created_at) VALUES (?,?,?,?)')
        .run(instance.id, 'auto-stop', '余额不足，系统自动停机', at);
      notifications?.notify(instance.user_id, {
        type: 'instance',
        title: '实例因余额不足自动停机',
        message: `实例「${instance.name}」因余额不足已自动停机，磁盘数据保留，充值后可重新开机。`,
        ref: `instance:${instance.id}`,
      });
    } else if (scheduledStop) {
      db.prepare("UPDATE instances SET status = 'stopped', stopped_at = ?, stop_reason = ? WHERE id = ? AND status = 'running'")
        .run(at, '到达预设运行时长，系统已自动停机', instance.id);
      db.prepare('INSERT INTO instance_events (instance_id, type, message, created_at) VALUES (?,?,?,?)')
        .run(instance.id, 'scheduled-stop', '到达预设运行时长，系统自动停机', at);
      notifications?.notify(instance.user_id, {
        type: 'instance',
        title: '实例已按定时关机自动停机',
        message: `实例「${instance.name}」已到达预设运行时长并自动停机，已停止计费。`,
        ref: `instance:${instance.id}`,
      });
    }

    return { chargedMicro: charged, autoStopped, stopped: autoStopped || scheduledStop };
  }

  async function tick() {
    const at = now();
    const running = db.prepare(`
      SELECT i.*, p.code AS provider_code
      FROM instances i
      JOIN providers p ON p.id = i.provider_id
      WHERE i.status = 'running'
    `).all();

    let chargedTotalMicro = 0;
    let autoStopped = 0;

    for (const inst of running) {
      const result = accrue(inst, at);
      chargedTotalMicro += result.chargedMicro;
      if (result.autoStopped) autoStopped += 1;
      if (result.stopped) {
        try {
          await providers.forCode(inst.provider_code).stop(inst);
        } catch {
          // 上游停机失败不影响本地计费状态
        }
      }
    }

    return { instancesBilled: running.length, chargedTotalMicro, autoStopped };
  }

  return { accrue, tick };
}
