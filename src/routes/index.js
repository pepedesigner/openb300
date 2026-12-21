import { HttpError } from '../lib/http.js';

export function registerRoutes(router, deps) {
  const { auth, wallet, catalog, instances, admin, coupons, notifications, enterprise, providers, config } = deps;

  router.get('/api/health', () => ({ status: 'ok', time: new Date().toISOString() }));

  router.post('/api/auth/register', ({ body }) => auth.register(body || {}));
  router.post('/api/auth/login', ({ body }) => auth.login(body || {}));
  router.post('/api/auth/sms-code', ({ body }) => auth.requestSmsCode(body || {}));
  router.post('/api/auth/login-sms', ({ body }) => auth.loginWithSms(body || {}));
  router.get('/api/auth/me', ({ user }) => ({
    user: auth.publicUser(user),
    unreadNotifications: notifications.unreadCount(user.id),
  }), { auth: 'user' });

  router.get('/api/catalog', () => catalog.listCatalog());
  router.get('/api/network/probe', () => catalog.probeRegions());

  router.get('/api/instances', ({ user }) => ({
    items: instances.listForUser(user.id),
    balanceMicro: user.balance_micro,
    lowBalanceAlertMicro: user.low_balance_alert_micro ?? 0,
    unreadNotifications: notifications.unreadCount(user.id),
  }), { auth: 'user' });
  router.post('/api/instances', ({ user, body }) => instances.createInstance(user.id, body || {}), { auth: 'user' });
  router.post('/api/instances/stop-all', ({ user }) => instances.stopAll(user.id), { auth: 'user' });
  router.get('/api/instances/:id', ({ user, params }) => instances.getInstanceDetail(user.id, Number(params.id)), { auth: 'user' });
  router.patch('/api/instances/:id', ({ user, params, body }) => ({
    item: instances.rename(user.id, Number(params.id), body || {}),
  }), { auth: 'user' });
  router.post('/api/instances/:id/stop', async ({ user, params }) => ({
    item: await instances.stop(user.id, Number(params.id)),
  }), { auth: 'user' });
  router.post('/api/instances/:id/start', async ({ user, params }) => ({
    item: await instances.start(user.id, Number(params.id)),
  }), { auth: 'user' });
  router.post('/api/instances/:id/terminate', async ({ user, params }) => ({
    item: await instances.terminate(user.id, Number(params.id)),
  }), { auth: 'user' });
  router.post('/api/instances/:id/auto-stop', ({ user, params, body }) => ({
    item: instances.setAutoStop(user.id, Number(params.id), body || {}),
  }), { auth: 'user' });
  router.post('/api/instances/:id/reimage', ({ user, params, body }) => ({
    item: instances.reimage(user.id, Number(params.id), body || {}),
  }), { auth: 'user' });

  router.get('/api/notifications', ({ user }) => notifications.listForUser(user.id), { auth: 'user' });
  router.post('/api/notifications/read-all', ({ user }) => notifications.markAllRead(user.id), { auth: 'user' });
  router.post('/api/notifications/:id/read', ({ user, params }) => notifications.markRead(user.id, Number(params.id)), { auth: 'user' });

  router.get('/api/wallet', ({ user }) => ({
    ...wallet.getWallet(user.id),
    unreadNotifications: notifications.unreadCount(user.id),
  }), { auth: 'user' });
  router.patch('/api/wallet/settings', ({ user, body }) => wallet.updateSettings(user.id, body || {}), { auth: 'user' });
  router.post('/api/wallet/payments', ({ user, body }) => wallet.createPayment(user.id, body || {}), { auth: 'user' });
  router.get('/api/wallet/payments', ({ user }) => ({ items: wallet.listPayments(user.id) }), { auth: 'user' });
  router.post('/api/wallet/payments/:id/pay', ({ user, params }) => {
    if (!config.paymentMock) throw new HttpError(403, 'PAYMENT_MOCK_DISABLED', '演示支付已关闭，请接入真实支付渠道');
    return wallet.payPayment(user.id, Number(params.id), { mock: true });
  }, { auth: 'user' });
  router.post('/api/wallet/payments/:id/cancel', ({ user, params }) => wallet.cancelPayment(user.id, Number(params.id)), { auth: 'user' });
  router.post('/api/wallet/redeem', ({ user, body }) => coupons.redeem(user.id, body || {}), { auth: 'user' });
  router.get('/api/wallet/invoices', ({ user }) => enterprise.getUserInvoices(user.id), { auth: 'user' });
  router.post('/api/wallet/invoices', ({ user, body }) => enterprise.createInvoice(user.id, body || {}), { auth: 'user' });

  router.get('/api/ssh-keys', ({ user }) => ({ items: enterprise.listSshKeys(user.id) }), { auth: 'user' });
  router.post('/api/ssh-keys', ({ user, body }) => enterprise.createSshKey(user.id, body || {}), { auth: 'user' });
  router.delete('/api/ssh-keys/:id', ({ user, params }) => enterprise.deleteSshKey(user.id, Number(params.id)), { auth: 'user' });

  router.get('/api/api-keys', ({ user }) => ({ items: enterprise.listApiKeys(user.id) }), { auth: 'user' });
  router.post('/api/api-keys', ({ user, body }) => enterprise.createApiKey(user.id, body || {}), { auth: 'user' });
  router.delete('/api/api-keys/:id', ({ user, params }) => enterprise.deleteApiKey(user.id, Number(params.id)), { auth: 'user' });

  router.get('/api/team/members', ({ user }) => ({ items: enterprise.listTeamMembers(user.id) }), { auth: 'user' });
  router.post('/api/team/members', ({ user, body }) => enterprise.addTeamMember(user.id, body || {}), { auth: 'user' });
  router.delete('/api/team/members/:id', ({ user, params }) => enterprise.removeTeamMember(user.id, Number(params.id)), { auth: 'user' });

  router.post('/api/inquiries', ({ user, body }) => enterprise.createInquiry(user, body || {}));
  router.get('/api/inquiries/mine', ({ user }) => ({ items: enterprise.listUserInquiries(user.id) }), { auth: 'user' });

  router.get('/api/admin/overview', () => admin.overview(), { auth: 'admin' });
  router.get('/api/admin/providers', () => ({ items: providers.listHealth() }), { auth: 'admin' });
  router.get('/api/admin/inquiries', () => ({ items: enterprise.listAdminInquiries() }), { auth: 'admin' });
  router.patch('/api/admin/inquiries/:id', ({ params, body }) => enterprise.updateInquiry(Number(params.id), body || {}), { auth: 'admin' });
  router.get('/api/admin/invoices', () => ({ items: enterprise.listAdminInvoices() }), { auth: 'admin' });
  router.patch('/api/admin/invoices/:id', ({ params, body }) => enterprise.updateInvoice(Number(params.id), body || {}), { auth: 'admin' });
  router.get('/api/admin/payments', () => ({ items: admin.listPayments() }), { auth: 'admin' });
  router.get('/api/admin/coupons', () => ({ items: coupons.listAdminCoupons() }), { auth: 'admin' });
  router.post('/api/admin/coupons', ({ body }) => coupons.createCoupon(body || {}), { auth: 'admin' });
  router.patch('/api/admin/coupons/:id', ({ params, body }) => coupons.updateCoupon(Number(params.id), body || {}), { auth: 'admin' });
  router.get('/api/admin/users', () => ({ items: admin.listUsers() }), { auth: 'admin' });
  router.get('/api/admin/users/:id', ({ params }) => admin.getUserDetail(Number(params.id)), { auth: 'admin' });
  router.post('/api/admin/users/:id/balance', ({ params, body }) => admin.adjustUserBalance(Number(params.id), body || {}), { auth: 'admin' });
  router.get('/api/admin/offerings', () => ({
    items: catalog.listAdminOfferings(),
    ...catalog.catalogOptions(),
  }), { auth: 'admin' });
  router.post('/api/admin/offerings', ({ body }) => catalog.createOffering(body || {}), { auth: 'admin' });
  router.patch('/api/admin/offerings/:id', ({ params, body }) => catalog.updateOffering(Number(params.id), body || {}), { auth: 'admin' });
  router.get('/api/admin/instances', () => ({ items: admin.listInstances() }), { auth: 'admin' });
}
