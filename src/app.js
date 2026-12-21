import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, seedDatabase } from './db.js';
import { createRouter } from './lib/router.js';
import { HttpError } from './lib/http.js';
import { registerRoutes } from './routes/index.js';
import { createAuthService } from './services/auth.service.js';
import { createWalletService } from './services/wallet.service.js';
import { createCatalogService } from './services/catalog.service.js';
import { createBillingService } from './services/billing.service.js';
import { createInstanceService } from './services/instance.service.js';
import { createAdminService } from './services/admin.service.js';
import { createCouponService } from './services/coupon.service.js';
import { createNotificationService } from './services/notification.service.js';
import { createEnterpriseService } from './services/enterprise.service.js';
import { createProviders } from './providers/index.js';

const PUBLIC_DIR = resolve(fileURLToPath(new URL('../public/', import.meta.url)));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(body);
}

function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return Promise.resolve(req.body);
    }
    try {
      const parsed = JSON.parse(String(req.body));
      return Promise.resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
    } catch {
      return Promise.reject(new HttpError(400, 'INVALID_JSON', '请求体不是合法的 JSON'));
    }
  }
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        rejectPromise(new HttpError(413, 'PAYLOAD_TOO_LARGE', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolvePromise({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolvePromise(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch {
        rejectPromise(new HttpError(400, 'INVALID_JSON', '请求体不是合法的 JSON'));
      }
    });
    req.on('error', rejectPromise);
  });
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '方法不允许' } });
    return;
  }
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: '路径无效' } });
    return;
  }
  if (relative === '/') relative = '/index.html';
  const target = resolve(PUBLIC_DIR, '.' + relative);
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + '/')) {
    sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: '禁止访问' } });
    return;
  }
  let filePath = target;
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(PUBLIC_DIR, 'index.html');
  }
  const ext = extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

export function createApp(options = {}) {
  const config = {
    dbPath: options.dbPath ?? ':memory:',
    sessionSecret: options.sessionSecret ?? 'openb300-dev-secret-change-me',
    paymentMock: options.paymentMock ?? true,
    provisionDelayMs: options.provisionDelayMs ?? 1800,
    tickIntervalMs: options.tickIntervalMs ?? 5000,
    lazyTickMs: options.lazyTickMs ?? 0,
    afterRequest: options.afterRequest ?? null,
    seed: options.seed ?? true,
  };
  const now = options.now ?? (() => Date.now());

  const db = openDb(config.dbPath);
  if (config.seed) seedDatabase(db);

  const providers = createProviders();
  const notifications = createNotificationService({ db, now });
  const wallet = createWalletService({ db, notifications, now });
  const auth = createAuthService({ db, secret: config.sessionSecret, wallet, notifications, now });
  const catalog = createCatalogService({ db });
  const billing = createBillingService({ db, wallet, providers, notifications, now });
  const instances = createInstanceService({ db, providers, billing, now, provisionDelayMs: config.provisionDelayMs });
  const admin = createAdminService({ db, wallet, instances, notifications, now });
  const coupons = createCouponService({ db, wallet, notifications, now });
  const enterprise = createEnterpriseService({ db, notifications, now });

  const router = createRouter();
  registerRoutes(router, { auth, wallet, catalog, instances, admin, coupons, notifications, enterprise, providers, config });

  let lastLazyTickAt = 0;
  const rateBuckets = new Map();

  function checkRateLimit(key, limit, windowMs) {
    const at = now();
    let bucket = rateBuckets.get(key);
    if (!bucket || at - bucket.start >= windowMs) {
      bucket = { start: at, count: 0 };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    if (rateBuckets.size > 5000) {
      for (const [bucketKey, value] of rateBuckets) {
        if (at - value.start >= windowMs) rateBuckets.delete(bucketKey);
      }
    }
    return bucket.count <= limit;
  }

  async function runAfterRequest() {
    if (typeof config.afterRequest !== 'function') return;
    try {
      await config.afterRequest();
    } catch (err) {
      console.error('[afterRequest]', err);
    }
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/')) {
      serveStatic(req, res, pathname);
      return;
    }

    if (config.lazyTickMs > 0 && pathname !== '/api/health') {
      const at = now();
      if (at - lastLazyTickAt >= config.lazyTickMs) {
        lastLazyTickAt = at;
        try {
          await billing.tick();
        } catch (err) {
          console.error('[tick]', err);
        }
      }
    }

    try {
      if (['/api/auth/login', '/api/auth/login-sms', '/api/auth/register', '/api/auth/sms-code'].includes(pathname)) {
        const forwarded = req.headers['x-forwarded-for'];
        const ip = (typeof forwarded === 'string' && forwarded ? forwarded.split(',')[0] : req.socket?.remoteAddress || 'unknown').trim();
        if (!checkRateLimit(`auth:${ip}`, 30, 60_000)) {
          throw new HttpError(429, 'RATE_LIMITED', '操作过于频繁，请 1 分钟后再试');
        }
      }
      const matched = router.match(req.method, pathname);
      if (!matched) throw new HttpError(404, 'NOT_FOUND', '接口不存在');
      const { route, params } = matched;

      let user = null;
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
      const resolveUser = (t) => (t && t.startsWith('ob3_') ? enterprise.authenticateApiKey(t) : auth.authenticate(t));
      if (route.auth) {
        user = resolveUser(token);
        if (route.auth === 'admin' && user.role !== 'admin') {
          throw new HttpError(403, 'FORBIDDEN', '需要管理员权限');
        }
      } else if (token) {
        try {
          user = resolveUser(token);
        } catch {
          user = null;
        }
      }

      const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readJsonBody(req) : {};
      const query = Object.fromEntries(url.searchParams.entries());
      const data = await route.handler({ req, res, params, query, body, user, config });
      await runAfterRequest();
      sendJson(res, 200, { ok: true, data: data ?? null });
    } catch (err) {
      await runAfterRequest();
      if (err instanceof HttpError) {
        sendJson(res, err.status, { ok: false, error: { code: err.code, message: err.message } });
      } else {
        console.error('[error]', err);
        sendJson(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
      }
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[fatal]', err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
      }
    });
  });

  let meterTimer = null;
  function startMetering() {
    if (meterTimer) return;
    meterTimer = setInterval(() => {
      billing.tick().catch((err) => console.error('[meter]', err));
    }, config.tickIntervalMs);
    meterTimer.unref?.();
  }
  function stopMetering() {
    if (meterTimer) clearInterval(meterTimer);
    meterTimer = null;
  }
  function close() {
    stopMetering();
    return new Promise((resolvePromise) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // 已关闭
        }
        resolvePromise();
      });
    });
  }

  return {
    server,
    db,
    config,
    services: { auth, wallet, catalog, providers, billing, instances, admin, coupons, notifications, enterprise },
    handleRequest,
    startMetering,
    stopMetering,
    close,
  };
}
