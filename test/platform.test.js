import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createProviders } from '../src/providers/index.js';

async function startApp(options = {}) {
  let clock = 1_800_000_000_000;
  const app = createApp({
    dbPath: ':memory:',
    provisionDelayMs: 0,
    now: () => clock,
    ...options,
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  async function request(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json, ok: json.ok };
  }

  return {
    app,
    base,
    request,
    advance(ms) {
      clock += ms;
    },
    async close() {
      await app.close();
    },
  };
}

async function login(ctx, phone, password) {
  const res = await ctx.request('POST', '/api/auth/login', { body: { phone, password } });
  assert.equal(res.status, 200);
  return res.json.data.token;
}

const HOUR = 3_600_000;

test('注册、登录与权限校验', async () => {
  const ctx = await startApp();
  try {
    const badPhone = await ctx.request('POST', '/api/auth/register', { body: { phone: '12345', password: 'secret123' } });
    assert.equal(badPhone.status, 400);

    const reg = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000001', password: 'secret123' } });
    assert.equal(reg.status, 200);
    const { token, user } = reg.json.data;
    assert.equal(user.phone, '13700000001');
    assert.equal(user.balanceMicro, 0);
    assert.ok(token);

    const dup = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000001', password: 'secret123' } });
    assert.equal(dup.status, 409);

    const wrong = await ctx.request('POST', '/api/auth/login', { body: { phone: '13700000001', password: 'wrong-pass' } });
    assert.equal(wrong.status, 401);

    const me = await ctx.request('GET', '/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.phone, '13700000001');

    const noAuth = await ctx.request('GET', '/api/auth/me');
    assert.equal(noAuth.status, 401);

    const forbidden = await ctx.request('GET', '/api/admin/overview', { token });
    assert.equal(forbidden.status, 403);
  } finally {
    await ctx.close();
  }
});

test('算力目录包含全球节点与多来源商品', async () => {
  const ctx = await startApp();
  try {
    const res = await ctx.request('GET', '/api/catalog');
    assert.equal(res.status, 200);
    const { regions, gpuModels, providers, offerings } = res.json.data;
    assert.equal(regions.length, 6);
    assert.equal(gpuModels.length, 10);
    assert.ok(gpuModels.some((m) => m.code === 'b300' && m.vramGb === 288));
    assert.ok(gpuModels.some((m) => m.code === 'b200' && m.vramGb === 192));
    assert.ok(providers.some((p) => p.kind === 'owned'));
    assert.ok(providers.some((p) => p.kind === 'upstream'));
    assert.equal(offerings.length, 23);
    assert.ok(offerings.some((o) => o.gpuModel.code === 'b300' && o.gpuCount === 8 && o.totalVramGb === 2304));
    assert.ok(regions.every((r) => typeof r.latencyCnMs === 'number' && r.networkRoute && r.compliance));

    const featured = offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');
    assert.ok(featured);
    assert.equal(featured.gpuModel.name, 'RTX 4090');
    assert.equal(featured.vcpu, 16);
    assert.equal(featured.stockAvailable, 12);
    assert.ok(featured.tags.includes('国内直连优化'));
  } finally {
    await ctx.close();
  }
});

test('充值、租用、按秒计费、停机、开机与销毁释放库存', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const offering = catalog.offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');

    const startBalance = (await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro;
    assert.equal(startBalance, 500_000_000);

    const created = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, name: '训练机 A' } });
    assert.equal(created.status, 200);
    const inst = created.json.data;
    assert.equal(inst.status, 'running');
    assert.equal(inst.name, '训练机 A');
    assert.equal(inst.priceHourMicro, 1_800_000);
    assert.equal(inst.sshHost, 'ssh.us-west.openb300.net');
    assert.equal(inst.sshPort, 20000 + (inst.id % 20000));
    assert.equal(inst.sshUser, 'root');
    assert.match(inst.jupyterUrl, /^https:\/\/us-west\.openb300\.net\/jupyter\//);

    const afterCreate = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.equal(afterCreate.offerings.find((o) => o.id === offering.id).stockAvailable, 11);

    ctx.advance(HOUR);
    await ctx.app.services.billing.tick();

    let wallet = (await ctx.request('GET', '/api/wallet', { token })).json.data;
    assert.equal(wallet.balanceMicro, startBalance - 1_800_000);
    const consumeRows = wallet.transactions.filter((t) => t.type === 'consume');
    assert.equal(consumeRows.length, 1);
    assert.equal(consumeRows[0].amountMicro, -1_800_000);

    let current = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data.item;
    assert.equal(current.totalCostMicro, 1_800_000);
    assert.equal(current.runMs, HOUR);

    const stopped = await ctx.request('POST', `/api/instances/${inst.id}/stop`, { token, body: {} });
    assert.equal(stopped.status, 200);
    assert.equal(stopped.json.data.item.status, 'stopped');

    const balanceAfterStop = (await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro;
    ctx.advance(2 * HOUR);
    await ctx.app.services.billing.tick();
    const balanceWhileStopped = (await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro;
    assert.equal(balanceWhileStopped, balanceAfterStop);

    const restarted = await ctx.request('POST', `/api/instances/${inst.id}/start`, { token, body: {} });
    assert.equal(restarted.status, 200);
    assert.equal(restarted.json.data.item.status, 'running');

    ctx.advance(HOUR / 2);
    await ctx.app.services.billing.tick();

    wallet = (await ctx.request('GET', '/api/wallet', { token })).json.data;
    assert.equal(wallet.balanceMicro, balanceAfterStop - 900_000);

    const terminated = await ctx.request('POST', `/api/instances/${inst.id}/terminate`, { token, body: {} });
    assert.equal(terminated.status, 200);
    assert.equal(terminated.json.data.item.status, 'terminated');

    const afterTerminate = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.equal(afterTerminate.offerings.find((o) => o.id === offering.id).stockAvailable, 12);

    const forbidden = await ctx.request('POST', `/api/instances/${inst.id}/stop`, { token, body: {} });
    assert.equal(forbidden.status, 409);
  } finally {
    await ctx.close();
  }
});

test('模拟支付充值流程与幂等保护', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const before = (await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro;

    const created = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '100', channel: 'alipay' } });
    assert.equal(created.status, 200);
    const payment = created.json.data;
    assert.equal(payment.status, 'pending');
    assert.equal(payment.amountMicro, 100_000_000);
    assert.equal((await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro, before);

    const paid = await ctx.request('POST', `/api/wallet/payments/${payment.id}/pay`, { token, body: {} });
    assert.equal(paid.status, 200);
    assert.equal(paid.json.data.status, 'paid');
    assert.equal((await ctx.request('GET', '/api/wallet', { token })).json.data.balanceMicro, before + 100_000_000);

    const again = await ctx.request('POST', `/api/wallet/payments/${payment.id}/pay`, { token, body: {} });
    assert.equal(again.status, 409);

    const tooSmall = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '0.5', channel: 'alipay' } });
    assert.equal(tooSmall.status, 400);
    const badChannel = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '10', channel: 'paypal' } });
    assert.equal(badChannel.status, 400);
  } finally {
    await ctx.close();
  }
});

test('余额不足时自动停机且库存可回收', async () => {
  const ctx = await startApp();
  try {
    const reg = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000002', password: 'secret123' } });
    const token = reg.json.data.token;
    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const h200 = catalog.offerings.find((o) => o.gpuModel.code === 'h200' && o.region.code === 'eu-fra');
    assert.ok(h200);
    assert.equal(h200.stockAvailable, 5);

    const noBalance = await ctx.request('POST', '/api/instances', { token, body: { offeringId: h200.id } });
    assert.equal(noBalance.status, 402);

    const pay = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '10', channel: 'wechat' } });
    await ctx.request('POST', `/api/wallet/payments/${pay.json.data.id}/pay`, { token, body: {} });

    const created = await ctx.request('POST', '/api/instances', { token, body: { offeringId: h200.id } });
    assert.equal(created.status, 200);
    const inst = created.json.data;
    assert.equal(inst.status, 'running');
    assert.equal(inst.name, 'H200 · 德国·法兰克福');

    ctx.advance(2 * HOUR);
    await ctx.app.services.billing.tick();

    const wallet = (await ctx.request('GET', '/api/wallet', { token })).json.data;
    assert.ok(wallet.balanceMicro >= 0 && wallet.balanceMicro < 1000);

    const current = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data.item;
    assert.equal(current.status, 'stopped');
    assert.match(current.stopReason, /余额不足/);
    assert.ok(current.totalCostMicro > 9_900_000 && current.totalCostMicro <= 10_000_000);

    const restart = await ctx.request('POST', `/api/instances/${inst.id}/start`, { token, body: {} });
    assert.equal(restart.status, 402);

    const terminated = await ctx.request('POST', `/api/instances/${inst.id}/terminate`, { token, body: {} });
    assert.equal(terminated.status, 200);
    const after = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.equal(after.offerings.find((o) => o.id === h200.id).stockAvailable, 5);
  } finally {
    await ctx.close();
  }
});

test('实例镜像、详情时间线、重命名与支付取消', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.ok(Array.isArray(catalog.images));
    assert.ok(catalog.images.some((i) => i.code === 'comfyui'));
    const offering = catalog.offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');

    const badImage = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, image: 'windows' } });
    assert.equal(badImage.status, 400);

    const created = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, name: '绘图机', image: 'comfyui' } });
    assert.equal(created.status, 200);
    const inst = created.json.data;
    assert.equal(inst.image.code, 'comfyui');
    assert.equal(inst.image.name, 'ComfyUI');
    assert.ok(inst.externalId);

    ctx.advance(HOUR);
    await ctx.app.services.billing.tick();

    const detail = await ctx.request('GET', `/api/instances/${inst.id}`, { token });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.item.totalCostMicro, 1_800_000);
    assert.ok(detail.json.data.events.some((e) => e.type === 'create'));
    assert.ok(detail.json.data.events.some((e) => e.type === 'running'));
    assert.equal(detail.json.data.transactions.length, 1);
    assert.equal(detail.json.data.transactions[0].amountMicro, -1_800_000);

    const renamed = await ctx.request('PATCH', `/api/instances/${inst.id}`, { token, body: { name: 'ComfyUI 绘图机' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.data.item.name, 'ComfyUI 绘图机');
    const invalidName = await ctx.request('PATCH', `/api/instances/${inst.id}`, { token, body: { name: '' } });
    assert.equal(invalidName.status, 400);

    await ctx.request('POST', `/api/instances/${inst.id}/stop`, { token, body: {} });
    await ctx.request('POST', `/api/instances/${inst.id}/start`, { token, body: {} });
    await ctx.request('POST', `/api/instances/${inst.id}/terminate`, { token, body: {} });

    const finalDetail = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data;
    const types = finalDetail.events.map((e) => e.type);
    for (const type of ['create', 'running', 'rename', 'stop', 'start', 'terminate']) {
      assert.ok(types.includes(type), `missing event ${type}`);
    }
    const renameTerminated = await ctx.request('PATCH', `/api/instances/${inst.id}`, { token, body: { name: 'x' } });
    assert.equal(renameTerminated.status, 409);

    const createdPay = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '50', channel: 'alipay' } });
    assert.equal(createdPay.status, 200);
    const cancelled = await ctx.request('POST', `/api/wallet/payments/${createdPay.json.data.id}/cancel`, { token, body: {} });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.data.status, 'cancelled');
    const payCancelled = await ctx.request('POST', `/api/wallet/payments/${createdPay.json.data.id}/pay`, { token, body: {} });
    assert.equal(payCancelled.status, 409);
    const cancelAgain = await ctx.request('POST', `/api/wallet/payments/${createdPay.json.data.id}/cancel`, { token, body: {} });
    assert.equal(cancelAgain.status, 409);
  } finally {
    await ctx.close();
  }
});

test('管理后台新增算力商品与概览补充指标', async () => {
  const ctx = await startApp();
  try {
    const adminToken = await login(ctx, '13800000000', 'admin123');
    const userToken = await login(ctx, '13900000000', 'demo1234');

    const registered = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000003', password: 'secret123' } });
    assert.equal(registered.status, 200);

    const paidPay = await ctx.request('POST', '/api/wallet/payments', { token: userToken, body: { amountYuan: '66', channel: 'wechat' } });
    await ctx.request('POST', `/api/wallet/payments/${paidPay.json.data.id}/pay`, { token: userToken, body: {} });
    const pendingPay = await ctx.request('POST', '/api/wallet/payments', { token: userToken, body: { amountYuan: '30', channel: 'alipay' } });
    assert.equal(pendingPay.status, 200);

    const overview = (await ctx.request('GET', '/api/admin/overview', { token: adminToken })).json.data;
    assert.equal(overview.todayNewUsers, 1);
    assert.equal(overview.todayRechargeMicro, 66_000_000);
    assert.equal(overview.pendingPayments, 1);
    assert.equal(overview.revenue7d.length, 7);
    assert.ok(overview.revenue7d.every((day) => typeof day.date === 'string' && typeof day.micro === 'number'));

    const options = (await ctx.request('GET', '/api/admin/offerings', { token: adminToken })).json.data;
    assert.ok(Array.isArray(options.regions) && Array.isArray(options.gpuModels) && Array.isArray(options.providers));

    const owned = options.providers.find((p) => p.code === 'owned');
    const tokyo = options.regions.find((r) => r.code === 'ap-tokyo');
    const rtx4090 = options.gpuModels.find((m) => m.code === 'rtx4090');

    const createdOffer = await ctx.request('POST', '/api/admin/offerings', {
      token: adminToken,
      body: {
        providerId: owned.id,
        regionId: tokyo.id,
        gpuModelId: rtx4090.id,
        title: 'RTX 4090 夜间特惠 · 东京',
        vcpu: 16,
        ramGb: 64,
        diskGb: 100,
        priceYuan: '1.99',
        stockTotal: 3,
        tags: '特惠,夜间',
        status: 'online',
      },
    });
    assert.equal(createdOffer.status, 200);
    assert.equal(createdOffer.json.data.title, 'RTX 4090 夜间特惠 · 东京');
    assert.equal(createdOffer.json.data.priceHourMicro, 1_990_000);
    assert.equal(createdOffer.json.data.stockAvailable, 3);
    assert.deepEqual(createdOffer.json.data.tags, ['特惠', '夜间']);

    const publicCatalog = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.equal(publicCatalog.offerings.length, 24);
    assert.ok(publicCatalog.offerings.some((o) => o.id === createdOffer.json.data.id));

    const rentNew = await ctx.request('POST', '/api/instances', { token: userToken, body: { offeringId: createdOffer.json.data.id, image: 'vllm' } });
    assert.equal(rentNew.status, 200);
    assert.equal(rentNew.json.data.image.code, 'vllm');

    const badReference = await ctx.request('POST', '/api/admin/offerings', {
      token: adminToken,
      body: { providerId: 999, regionId: tokyo.id, gpuModelId: rtx4090.id, priceYuan: '1' },
    });
    assert.equal(badReference.status, 400);

    const forbidden = await ctx.request('POST', '/api/admin/offerings', { token: userToken, body: {} });
    assert.equal(forbidden.status, 403);
  } finally {
    await ctx.close();
  }
});

test('短信验证码登录（演示固定验证码）与自动注册', async () => {
  const ctx = await startApp();
  try {
    const badCode = await ctx.request('POST', '/api/auth/login-sms', { body: { phone: '13700000004', code: '111111' } });
    assert.equal(badCode.status, 401);

    const codeRes = await ctx.request('POST', '/api/auth/sms-code', { body: { phone: '13700000004' } });
    assert.equal(codeRes.status, 200);
    assert.equal(codeRes.json.data.code, '000000');

    const login = await ctx.request('POST', '/api/auth/login-sms', { body: { phone: '13700000004', code: '000000' } });
    assert.equal(login.status, 200);
    assert.equal(login.json.data.registered, true);
    assert.equal(login.json.data.user.phone, '13700000004');

    const again = await ctx.request('POST', '/api/auth/login-sms', { body: { phone: '13700000004', code: '000000' } });
    assert.equal(again.status, 200);
    assert.equal(again.json.data.registered, false);

    const me = await ctx.request('GET', '/api/auth/me', { token: again.json.data.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.phone, '13700000004');

    const demo = await ctx.request('POST', '/api/auth/login-sms', { body: { phone: '13900000000', code: '000000' } });
    assert.equal(demo.status, 200);
    assert.equal(demo.json.data.registered, false);
    assert.equal(demo.json.data.user.role, 'user');
  } finally {
    await ctx.close();
  }
});

test('兑换码创建、兑换与后台充值订单列表', async () => {
  const ctx = await startApp();
  try {
    const adminToken = await login(ctx, '13800000000', 'admin123');
    const userToken = await login(ctx, '13900000000', 'demo1234');

    const created = await ctx.request('POST', '/api/admin/coupons', {
      token: adminToken,
      body: { code: 'gpu-50', amountYuan: '50', maxUses: 2 },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.data.code, 'GPU-50');
    assert.equal(created.json.data.amountMicro, 50_000_000);
    assert.equal(created.json.data.usedCount, 0);

    const duplicate = await ctx.request('POST', '/api/admin/coupons', {
      token: adminToken,
      body: { code: 'GPU-50', amountYuan: '10' },
    });
    assert.equal(duplicate.status, 409);

    const before = (await ctx.request('GET', '/api/wallet', { token: userToken })).json.data.balanceMicro;
    const redeemed = await ctx.request('POST', '/api/wallet/redeem', { token: userToken, body: { code: 'gpu-50' } });
    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.json.data.amountMicro, 50_000_000);
    assert.equal((await ctx.request('GET', '/api/wallet', { token: userToken })).json.data.balanceMicro, before + 50_000_000);

    const wallet = (await ctx.request('GET', '/api/wallet', { token: userToken })).json.data;
    assert.equal(wallet.transactions[0].type, 'coupon');

    const repeat = await ctx.request('POST', '/api/wallet/redeem', { token: userToken, body: { code: 'GPU-50' } });
    assert.equal(repeat.status, 409);

    const reg = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000005', password: 'secret123' } });
    const second = await ctx.request('POST', '/api/wallet/redeem', { token: reg.json.data.token, body: { code: 'GPU-50' } });
    assert.equal(second.status, 200);

    const reg2 = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000006', password: 'secret123' } });
    const exhausted = await ctx.request('POST', '/api/wallet/redeem', { token: reg2.json.data.token, body: { code: 'GPU-50' } });
    assert.equal(exhausted.status, 409);

    const auto = await ctx.request('POST', '/api/admin/coupons', { token: adminToken, body: { amountYuan: '20' } });
    assert.equal(auto.status, 200);
    assert.match(auto.json.data.code, /^GPU[0-9A-F]{6}$/);

    const disabled = await ctx.request('PATCH', `/api/admin/coupons/${auto.json.data.id}`, {
      token: adminToken,
      body: { status: 'disabled' },
    });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.data.status, 'disabled');
    const redeemDisabled = await ctx.request('POST', '/api/wallet/redeem', { token: userToken, body: { code: auto.json.data.code } });
    assert.equal(redeemDisabled.status, 409);

    const pay = await ctx.request('POST', '/api/wallet/payments', { token: userToken, body: { amountYuan: '30', channel: 'alipay' } });
    assert.equal(pay.status, 200);
    const payments = (await ctx.request('GET', '/api/admin/payments', { token: adminToken })).json.data.items;
    assert.equal(payments.length, 1);
    assert.equal(payments[0].userPhone, '13900000000');
    assert.equal(payments[0].status, 'pending');

    const forbidden = await ctx.request('GET', '/api/admin/coupons', { token: userToken });
    assert.equal(forbidden.status, 403);
  } finally {
    await ctx.close();
  }
});

test('定时关机：租用预设、到点自动停机与手动设置', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const offering = catalog.offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');

    const bad = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, autoStopHours: 9999 } });
    assert.equal(bad.status, 400);

    const created = await ctx.request('POST', '/api/instances', {
      token,
      body: { offeringId: offering.id, name: '限时训练', autoStopHours: 0.5 },
    });
    assert.equal(created.status, 200);
    const inst = created.json.data;
    assert.ok(inst.autoStopAt > 0);

    ctx.advance(20 * 60 * 1000);
    await ctx.app.services.billing.tick();
    let current = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data.item;
    assert.equal(current.status, 'running');

    ctx.advance(15 * 60 * 1000);
    await ctx.app.services.billing.tick();
    current = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data.item;
    assert.equal(current.status, 'stopped');
    assert.match(current.stopReason, /预设运行时长/);

    const detail = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data;
    assert.ok(detail.events.some((e) => e.type === 'scheduled-stop'));

    const restarted = await ctx.request('POST', `/api/instances/${inst.id}/start`, { token, body: {} });
    assert.equal(restarted.status, 200);
    assert.equal(restarted.json.data.item.status, 'running');
    assert.equal(restarted.json.data.item.autoStopAt, null);

    const set = await ctx.request('POST', `/api/instances/${inst.id}/auto-stop`, { token, body: { hours: 2 } });
    assert.equal(set.status, 200);
    assert.ok(set.json.data.item.autoStopAt > 0);

    const cleared = await ctx.request('POST', `/api/instances/${inst.id}/auto-stop`, { token, body: { hours: 0 } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.data.item.autoStopAt, null);
  } finally {
    await ctx.close();
  }
});

test('消息通知：充值、兑换、自动停机通知与已读', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const adminToken = await login(ctx, '13800000000', 'admin123');

    const pay = await ctx.request('POST', '/api/wallet/payments', { token, body: { amountYuan: '20', channel: 'alipay' } });
    await ctx.request('POST', `/api/wallet/payments/${pay.json.data.id}/pay`, { token, body: {} });

    await ctx.request('POST', '/api/admin/coupons', { token: adminToken, body: { code: 'NB10', amountYuan: '10', maxUses: 5 } });
    await ctx.request('POST', '/api/wallet/redeem', { token, body: { code: 'NB10' } });

    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const offering = catalog.offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');
    await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, autoStopHours: 0.5 } });
    ctx.advance(HOUR);
    await ctx.app.services.billing.tick();

    const list = (await ctx.request('GET', '/api/notifications', { token })).json.data;
    assert.ok(list.unread >= 3);
    assert.ok(list.items.some((n) => n.type === 'recharge' && n.title === '充值到账'));
    assert.ok(list.items.some((n) => n.type === 'coupon'));
    assert.ok(list.items.some((n) => n.type === 'instance' && /定时/.test(n.title)));

    const me = (await ctx.request('GET', '/api/auth/me', { token })).json.data;
    assert.equal(me.unreadNotifications, list.unread);
    const wallet = (await ctx.request('GET', '/api/wallet', { token })).json.data;
    assert.ok(wallet.totals.rechargeMicro >= 20_000_000);
    assert.equal(wallet.totals.couponMicro, 10_000_000);

    const firstUnread = list.items.find((n) => !n.read);
    const read = await ctx.request('POST', `/api/notifications/${firstUnread.id}/read`, { token, body: {} });
    assert.equal(read.status, 200);
    assert.equal(read.json.data.read, true);
    assert.equal((await ctx.request('GET', '/api/notifications', { token })).json.data.unread, list.unread - 1);

    const allRead = await ctx.request('POST', '/api/notifications/read-all', { token, body: {} });
    assert.equal(allRead.status, 200);
    assert.equal((await ctx.request('GET', '/api/notifications', { token })).json.data.unread, 0);

    const reg = await ctx.request('POST', '/api/auth/register', { body: { phone: '13700000007', password: 'secret123' } });
    const otherRead = await ctx.request('POST', `/api/notifications/${firstUnread.id}/read`, { token: reg.json.data.token, body: {} });
    assert.equal(otherRead.status, 404);
  } finally {
    await ctx.close();
  }
});

test('实例重装镜像、实例数量上限与后台用户详情', async () => {
  const ctx = await startApp();
  try {
    const token = await login(ctx, '13900000000', 'demo1234');
    const adminToken = await login(ctx, '13800000000', 'admin123');
    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const offering = catalog.offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');

    const created = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, image: 'pytorch' } });
    const inst = created.json.data;

    const runningReimage = await ctx.request('POST', `/api/instances/${inst.id}/reimage`, { token, body: { image: 'ubuntu' } });
    assert.equal(runningReimage.status, 409);

    await ctx.request('POST', `/api/instances/${inst.id}/stop`, { token, body: {} });
    const badImage = await ctx.request('POST', `/api/instances/${inst.id}/reimage`, { token, body: { image: 'nope' } });
    assert.equal(badImage.status, 400);
    const reimaged = await ctx.request('POST', `/api/instances/${inst.id}/reimage`, { token, body: { image: 'ubuntu' } });
    assert.equal(reimaged.status, 200);
    assert.equal(reimaged.json.data.item.image.code, 'ubuntu');
    const detail = (await ctx.request('GET', `/api/instances/${inst.id}`, { token })).json.data;
    assert.ok(detail.events.some((e) => e.type === 'reimage'));

    const bulk = catalog.offerings.find((o) => o.priceHourMicro === 1_590_000);
    for (let i = 0; i < 9; i += 1) {
      const res = await ctx.request('POST', '/api/instances', { token, body: { offeringId: bulk.id, name: `批量 ${i}` } });
      assert.equal(res.status, 200);
    }
    const over = await ctx.request('POST', '/api/instances', { token, body: { offeringId: offering.id, name: '第 11 台' } });
    assert.equal(over.status, 409);

    const detailRes = await ctx.request('GET', '/api/admin/users/2', { token: adminToken });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.json.data.user.phone, '13900000000');
    assert.ok(detailRes.json.data.instances.length >= 10);
    assert.ok(Array.isArray(detailRes.json.data.transactions));

    const adjusted = await ctx.request('POST', '/api/admin/users/2/balance', { token: adminToken, body: { deltaYuan: '12', note: '补偿' } });
    assert.equal(adjusted.status, 200);
    const notes = (await ctx.request('GET', '/api/notifications', { token })).json.data.items;
    assert.ok(notes.some((n) => n.type === 'balance'));

    const notFound = await ctx.request('GET', '/api/admin/users/9999', { token: adminToken });
    assert.equal(notFound.status, 404);
    const forbidden = await ctx.request('GET', '/api/admin/users/2', { token });
    assert.equal(forbidden.status, 403);
  } finally {
    await ctx.close();
  }
});

test('认证接口限流', async () => {
  const ctx = await startApp();
  try {
    for (let i = 0; i < 30; i += 1) {
      const res = await ctx.request('POST', '/api/auth/login', { body: { phone: '13900000000', password: 'wrong-pass' } });
      assert.equal(res.status, 401);
    }
    const limited = await ctx.request('POST', '/api/auth/login', { body: { phone: '13900000000', password: 'demo1234' } });
    assert.equal(limited.status, 429);
  } finally {
    await ctx.close();
  }
});

test('管理后台：概览、用户余额调整、商品调价与上下架', async () => {
  const ctx = await startApp();
  try {
    const adminToken = await login(ctx, '13800000000', 'admin123');
    const userToken = await login(ctx, '13900000000', 'demo1234');

    const overview = await ctx.request('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.data.usersCount, 2);
    assert.equal(overview.json.data.runningInstances, 0);
    assert.equal(overview.json.data.walletLiabilityMicro, 500_000_000);

    const users = (await ctx.request('GET', '/api/admin/users', { token: adminToken })).json.data.items;
    assert.equal(users.length, 2);
    const demoUser = users.find((u) => u.phone === '13900000000');

    const adjusted = await ctx.request('POST', `/api/admin/users/${demoUser.id}/balance`, {
      token: adminToken,
      body: { deltaYuan: '100', note: '活动赠送' },
    });
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.json.data.balanceMicro, 600_000_000);

    const negativeTooMuch = await ctx.request('POST', `/api/admin/users/${demoUser.id}/balance`, {
      token: adminToken,
      body: { deltaYuan: '-99999', note: '测试' },
    });
    assert.equal(negativeTooMuch.status, 400);

    const offerings = (await ctx.request('GET', '/api/admin/offerings', { token: adminToken })).json.data.items;
    const target = offerings.find((o) => o.priceHourMicro === 1_800_000 && o.provider.code === 'owned' && o.region.code === 'us-west');

    const updated = await ctx.request('PATCH', `/api/admin/offerings/${target.id}`, {
      token: adminToken,
      body: { priceYuan: '2.50', stockTotal: 20, status: 'online' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data.priceHourMicro, 2_500_000);
    assert.equal(updated.json.data.stockTotal, 20);
    assert.equal(updated.json.data.stockAvailable, 20);

    const offline = await ctx.request('PATCH', `/api/admin/offerings/${target.id}`, {
      token: adminToken,
      body: { status: 'offline' },
    });
    assert.equal(offline.status, 200);
    const publicCatalog = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.ok(!publicCatalog.offerings.some((o) => o.id === target.id));

    const rentOffline = await ctx.request('POST', '/api/instances', { token: userToken, body: { offeringId: target.id } });
    assert.equal(rentOffline.status, 404);

    const nonAdmin = await ctx.request('PATCH', `/api/admin/offerings/${target.id}`, {
      token: userToken,
      body: { priceYuan: '0.01' },
    });
    assert.equal(nonAdmin.status, 403);
  } finally {
    await ctx.close();
  }
});

test('企业出海 B300 集群预约与管理员跟进通知', async () => {
  const ctx = await startApp();
  try {
    const userToken = await login(ctx, '13900000000', 'demo1234');
    const adminToken = await login(ctx, '13800000000', 'admin123');

    const guest = await ctx.request('POST', '/api/inquiries', {
      body: {
        company: '海帆智算',
        contactName: '林总',
        contactInfo: '13600001111',
        targetMarket: '北美（美西 / 美东）',
        gpuModel: 'B300',
        gpuCount: 16,
        budgetMonth: '20万-100万/月',
      },
    });
    assert.equal(guest.status, 200);
    assert.equal(guest.json.data.status, 'new');
    assert.equal(guest.json.data.userId, null);

    const mine = await ctx.request('POST', '/api/inquiries', {
      token: userToken,
      body: {
        company: '星海大模型',
        contactName: '张工',
        contactInfo: '13900000000',
        targetMarket: '欧洲（法兰克福 GDPR）',
        gpuModel: 'B300',
        gpuCount: 8,
        notes: '需要国内增值税专票与 IB 组网',
      },
    });
    assert.equal(mine.status, 200);
    const inqId = mine.json.data.id;

    const userList = await ctx.request('GET', '/api/inquiries/mine', { token: userToken });
    assert.equal(userList.status, 200);
    assert.equal(userList.json.data.items.length, 1);

    const adminList = await ctx.request('GET', '/api/admin/inquiries', { token: adminToken });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.json.data.items.length, 2);

    const updated = await ctx.request('PATCH', `/api/admin/inquiries/${inqId}`, {
      token: adminToken,
      body: { status: 'quoted', adminNote: '已发送 8×B300 美西/欧洲报价单' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data.status, 'quoted');

    const notifs = await ctx.request('GET', '/api/notifications', { token: userToken });
    assert.ok(notifs.json.data.items.some((n) => n.ref === `inquiry:${inqId}` && n.message.includes('已出具报价方案')));
  } finally {
    await ctx.close();
  }
});

test('国内增值税发票申请、额度校验与管理员审核开具', async () => {
  const ctx = await startApp();
  try {
    const userToken = await login(ctx, '13900000000', 'demo1234');
    const adminToken = await login(ctx, '13800000000', 'admin123');

    const noQuota = await ctx.request('POST', '/api/wallet/invoices', {
      token: userToken,
      body: { title: '星海科技', taxId: '91110108MA01234567', invoiceType: 'special', amountYuan: '100', email: 'fin@example.com' },
    });
    assert.equal(noQuota.status, 409);

    const pay = await ctx.request('POST', '/api/wallet/payments', { token: userToken, body: { amountYuan: '500', channel: 'alipay' } });
    await ctx.request('POST', `/api/wallet/payments/${pay.json.data.id}/pay`, { token: userToken, body: {} });

    const created = await ctx.request('POST', '/api/wallet/invoices', {
      token: userToken,
      body: { title: '北京星海智算科技有限公司', taxId: '91110108MA01234567', invoiceType: 'special', amountYuan: '300', email: 'fin@example.com' },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.data.status, 'pending');

    const invList = await ctx.request('GET', '/api/wallet/invoices', { token: userToken });
    assert.equal(invList.json.data.quota.availableMicro, 200_000_000);

    const issued = await ctx.request('PATCH', `/api/admin/invoices/${created.json.data.id}`, {
      token: adminToken,
      body: { status: 'issued', adminNote: '数电专票已发邮箱' },
    });
    assert.equal(issued.status, 200);
    assert.equal(issued.json.data.status, 'issued');
  } finally {
    await ctx.close();
  }
});

test('SSH 公钥管理与 B300 实例注入', async () => {
  const ctx = await startApp();
  try {
    const userToken = await login(ctx, '13900000000', 'demo1234');

    const badKey = await ctx.request('POST', '/api/ssh-keys', {
      token: userToken,
      body: { name: 'Bad', publicKey: 'not-a-valid-key' },
    });
    assert.equal(badKey.status, 400);

    const added = await ctx.request('POST', '/api/ssh-keys', {
      token: userToken,
      body: {
        name: 'MacBook-Pro',
        publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockTestPublicKeyForOpenB300Overseas dev@openb300',
      },
    });
    assert.equal(added.status, 200);
    const keyId = added.json.data.id;
    assert.match(added.json.data.fingerprint, /^SHA256:/);

    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const b300 = catalog.offerings.find((o) => o.gpuModel.code === 'b300' && o.gpuCount === 1);
    assert.ok(b300);

    const created = await ctx.request('POST', '/api/instances', {
      token: userToken,
      body: { offeringId: b300.id, image: 'sglang-fp4', sshKeyId: keyId },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.data.sshKeyName, 'MacBook-Pro');
    assert.equal(created.json.data.image.code, 'sglang-fp4');

    const detail = await ctx.request('GET', `/api/instances/${created.json.data.id}`, { token: userToken });
    assert.ok(detail.json.data.events.some((e) => e.type === 'ssh-key' && e.message.includes('MacBook-Pro')));

    const deleted = await ctx.request('DELETE', `/api/ssh-keys/${keyId}`, { token: userToken });
    assert.equal(deleted.status, 200);
    assert.equal((await ctx.request('GET', '/api/ssh-keys', { token: userToken })).json.data.items.length, 0);
  } finally {
    await ctx.close();
  }
});

test('企业对公转账大额充值、API 密钥鉴权、节点探测与批量停机', async () => {
  const ctx = await startApp();
  try {
    const userToken = await login(ctx, '13900000000', 'demo1234');

    const tooSmallBank = await ctx.request('POST', '/api/wallet/payments', {
      token: userToken,
      body: { amountYuan: '50', channel: 'bank' },
    });
    assert.equal(tooSmallBank.status, 400);

    const bankPay = await ctx.request('POST', '/api/wallet/payments', {
      token: userToken,
      body: { amountYuan: '50000', channel: 'bank' },
    });
    assert.equal(bankPay.status, 200);
    assert.equal(bankPay.json.data.channel, 'bank');
    assert.ok(bankPay.json.data.bankInfo?.accountNo);
    assert.equal(bankPay.json.data.bankInfo?.remark, bankPay.json.data.tradeNo);

    const bankPaid = await ctx.request('POST', `/api/wallet/payments/${bankPay.json.data.id}/pay`, { token: userToken, body: {} });
    assert.equal(bankPaid.status, 200);
    assert.equal(bankPaid.json.data.status, 'paid');

    const probe = await ctx.request('GET', '/api/network/probe');
    assert.equal(probe.status, 200);
    assert.equal(probe.json.data.items.length, 6);
    assert.ok(probe.json.data.items.every((r) => r.latencyCnMs > 0 && r.cnDownloadMbps > 0));

    const keyCreated = await ctx.request('POST', '/api/api-keys', {
      token: userToken,
      body: { name: '海外推理自动扩缩容' },
    });
    assert.equal(keyCreated.status, 200);
    const apiKey = keyCreated.json.data.secretKey;
    assert.match(apiKey, /^ob3_/);

    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    assert.ok(Array.isArray(catalog.templates) && catalog.templates.length >= 4);
    const b300 = catalog.offerings.find((o) => o.gpuModel.code === 'b300' && o.gpuCount === 1);

    const inst1 = await ctx.request('POST', '/api/instances', { token: apiKey, body: { offeringId: b300.id, image: 'sglang-fp4' } });
    const inst2 = await ctx.request('POST', '/api/instances', { token: apiKey, body: { offeringId: b300.id, image: 'pytorch-cu128' } });
    assert.equal(inst1.status, 200);
    assert.equal(inst2.status, 200);

    const stopped = await ctx.request('POST', '/api/instances/stop-all', { token: apiKey, body: {} });
    assert.equal(stopped.status, 200);
    assert.equal(stopped.json.data.stoppedCount, 2);

    const revoked = await ctx.request('DELETE', `/api/api-keys/${keyCreated.json.data.id}`, { token: userToken });
    assert.equal(revoked.status, 200);

    const afterRevoke = await ctx.request('GET', '/api/instances', { token: apiKey });
    assert.equal(afterRevoke.status, 401);
  } finally {
    await ctx.close();
  }
});

test('低余额预警阈值通知与管理后台供应商状态', async () => {
  const ctx = await startApp();
  try {
    const userToken = await login(ctx, '13900000000', 'demo1234');
    const adminToken = await login(ctx, '13800000000', 'admin123');

    const providers = await ctx.request('GET', '/api/admin/providers', { token: adminToken });
    assert.equal(providers.status, 200);
    assert.equal(providers.json.data.items.length, 4);
    assert.ok(providers.json.data.items.some((p) => p.code === 'owned' && p.status === 'healthy'));

    const setThreshold = await ctx.request('PATCH', '/api/wallet/settings', {
      token: userToken,
      body: { lowBalanceAlertYuan: '480' },
    });
    assert.equal(setThreshold.status, 200);
    assert.equal(setThreshold.json.data.lowBalanceAlertMicro, 480_000_000);

    const catalog = (await ctx.request('GET', '/api/catalog')).json.data;
    const b300 = catalog.offerings.find((o) => o.gpuModel.code === 'b300' && o.gpuCount === 1);
    const created = await ctx.request('POST', '/api/instances', { token: userToken, body: { offeringId: b300.id } });
    assert.equal(created.status, 200);

    ctx.advance(HOUR);
    await ctx.app.services.billing.tick();

    const notifs = await ctx.request('GET', '/api/notifications', { token: userToken });
    assert.ok(notifs.json.data.items.some((n) => n.title === '账户余额低于预警阈值'));
  } finally {
    await ctx.close();
  }
});

test('邀请码注册立赠 ¥20、好友充值 5% 自动返佣与团队成员管理', async () => {
  const ctx = await startApp();
  try {
    const inviterToken = await login(ctx, '13900000000', 'demo1234');
    const inviterWalletBefore = (await ctx.request('GET', '/api/wallet', { token: inviterToken })).json.data;
    const inviteCode = inviterWalletBefore.referral.inviteCode;
    assert.equal(inviteCode, 'OB3DEMO8');

    const reg = await ctx.request('POST', '/api/auth/register', {
      body: { phone: '13700009999', password: 'secret123', inviteCode },
    });
    assert.equal(reg.status, 200);
    assert.equal(reg.json.data.user.balanceMicro, 20_000_000);

    const inviteeToken = reg.json.data.token;
    const pay = await ctx.request('POST', '/api/wallet/payments', {
      token: inviteeToken,
      body: { amountYuan: '1000', channel: 'alipay' },
    });
    await ctx.request('POST', `/api/wallet/payments/${pay.json.data.id}/pay`, { token: inviteeToken, body: {} });

    const inviterWalletAfter = (await ctx.request('GET', '/api/wallet', { token: inviterToken })).json.data;
    assert.equal(inviterWalletAfter.balanceMicro, inviterWalletBefore.balanceMicro + 50_000_000);
    assert.equal(inviterWalletAfter.referral.invitedCount, 1);
    assert.equal(inviterWalletAfter.referral.totalRewardMicro, 50_000_000);

    const added = await ctx.request('POST', '/api/team/members', {
      token: inviterToken,
      body: { name: '算法工程师-王工', phone: '13611112222', role: 'engineer', monthlyBudgetYuan: '20000' },
    });
    assert.equal(added.status, 200);
    assert.equal(added.json.data.monthlyBudgetMicro, 20_000_000_000);

    const dup = await ctx.request('POST', '/api/team/members', {
      token: inviterToken,
      body: { name: '重复', phone: '13611112222', role: 'finance' },
    });
    assert.equal(dup.status, 409);

    const removed = await ctx.request('DELETE', `/api/team/members/${added.json.data.id}`, { token: inviterToken });
    assert.equal(removed.status, 200);
  } finally {
    await ctx.close();
  }
});

test('上游供应商配置环境变量后自动激活真实适配器', () => {
  const providers = createProviders({ RUNPOD_API_KEY: 'rp_test_key', LAMBDA_API_KEY: 'lam_test_key' });
  const health = providers.listHealth();
  assert.equal(health.find((p) => p.code === 'runpod').mode, 'live-adapter');
  assert.equal(health.find((p) => p.code === 'lambda').mode, 'live-adapter');
  assert.equal(health.find((p) => p.code === 'vastai').mode, 'mock');
});
