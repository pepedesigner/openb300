export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || '0.0.0.0',
    dbPath: env.DB_PATH || './data/openb300.db',
    sessionSecret: env.SESSION_SECRET || 'openb300-dev-secret-change-me',
    paymentMock: env.PAYMENT_MOCK !== '0',
    tickIntervalMs: Number(env.TICK_INTERVAL_MS || 5000),
    provisionDelayMs: Number(env.PROVISION_DELAY_MS ?? 1800),
  };
}
