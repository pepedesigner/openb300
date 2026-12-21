import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { loadConfig } from './src/config.js';

const SNAPSHOT_PATHNAME = 'openb300/db.sqlite';
const LAZY_TICK_MS = 30_000;
const isVercel = Boolean(process.env.VERCEL);

function hasBlobStore() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

async function streamToBuffer(stream) {
  if (stream && typeof stream.getReader === 'function') {
    const reader = stream.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function restoreSnapshot(dbPath) {
  if (!hasBlobStore() || existsSync(dbPath)) return false;
  try {
    const { get } = await import('@vercel/blob');
    const result = await get(SNAPSHOT_PATHNAME, { access: 'private', useCache: false });
    if (!result) return false;
    const buffer = await streamToBuffer(result.stream);
    if (buffer.length === 0) return false;
    mkdirSync(dirname(dbPath), { recursive: true });
    writeFileSync(dbPath, buffer);
    return true;
  } catch (err) {
    console.error('[blob:restore]', err?.message || err);
    return false;
  }
}

async function saveSnapshot(app, dbPath) {
  if (!hasBlobStore()) return;
  app.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const data = readFileSync(dbPath);
  const { put } = await import('@vercel/blob');
  await put(SNAPSHOT_PATHNAME, data, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/octet-stream',
    cacheControlMaxAge: 60,
  });
}

let runtimePromise = null;

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const config = loadConfig(process.env);
      const dbPath = isVercel ? '/tmp/openb300.db' : config.dbPath;
      const restored = await restoreSnapshot(dbPath);
      let savedChanges = 0;

      const app = createApp({
        dbPath,
        sessionSecret: config.sessionSecret,
        paymentMock: config.paymentMock,
        provisionDelayMs: isVercel ? 0 : config.provisionDelayMs,
        tickIntervalMs: config.tickIntervalMs,
        lazyTickMs: isVercel ? LAZY_TICK_MS : 0,
        seed: true,
        async afterRequest() {
          if (!hasBlobStore()) return;
          const changes = app.db.prepare('SELECT total_changes() AS c').get().c;
          if (changes === savedChanges) return;
          savedChanges = changes;
          try {
            await saveSnapshot(app, dbPath);
          } catch (err) {
            savedChanges = -1;
            console.error('[blob:save]', err?.message || err);
          }
        },
      });

      savedChanges = app.db.prepare('SELECT total_changes() AS c').get().c;
      if (!restored && hasBlobStore()) {
        try {
          await saveSnapshot(app, dbPath);
        } catch (err) {
          console.error('[blob:save:init]', err?.message || err);
        }
      }
      return { app, config, dbPath };
    })();
  }
  return runtimePromise;
}

export default async function handler(req, res) {
  const { app } = await getRuntime();
  await app.handleRequest(req, res);
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
const isDirectRun = !isVercel && entryPath === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { app, config } = await getRuntime();

  app.server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[启动失败] 端口 ${config.port} 已被其他进程占用。`);
      console.error(`请先查看占用进程: lsof -nP -iTCP:${config.port} -sTCP:LISTEN`);
      console.error('释放端口后重试，或使用 PORT=3001 npm start 换一个端口。');
    } else {
      console.error('[启动失败]', err);
    }
    process.exit(1);
  });

  app.server.listen(config.port, config.host, () => {
    console.log(`OpenB300 环球算力 已启动: http://localhost:${config.port}`);
    console.log(`数据库: ${config.dbPath}`);
    console.log(`支付渠道: ${config.paymentMock ? '演示模式 (PAYMENT_MOCK=1)' : '已关闭演示支付'}`);
    app.startMetering();
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
