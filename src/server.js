import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, parseBlacklist, TOKEN_TTL_MIN, TOKEN_TTL_MAX } from './config.js';
import {
  AppError,
  Mutex,
  SlidingWindowLimiter,
  getClientIp,
  isHttpsRequest,
  nowIso,
  redirect,
  sendAppError,
  sendJson,
  sendText,
} from './util.js';
import { getAdminUser, getSettings, hashIp, openDatabase } from './db.js';
import { initStorage, recoverStaging } from './storage.js';
import { authenticateAdmin, requireAdmin } from './security.js';
import { hashTokenSecret } from './db.js';
import { runCleanup } from './files.js';
import { handleUploadInfo, handleUpload, handleUploadComplete } from './upload.js';
import {
  handleAdminStatus,
  handleAdminSetup,
  handleAdminLogin,
  handleAdminLogout,
  handleAdminMe,
  handleAdminPassword,
  handleMailboxList,
  handleMailboxGet,
  handleMailboxCreate,
  handleMailboxUpdate,
  handleMailboxDelete,
  handleTokenList,
  handleTokenCreate,
  handleTokenQr,
  handleTokenRevoke,
  handleFilesList,
  handleFileDownload,
  handleFilePatch,
  handleFileDelete,
  handleFileAction,
  handleFileBatch,
  handleSettingsGet,
  handleSettingsUpdate,
  handleAuditList,
  handleStats,
  handleStorageRoots,
  handleStorageDirs,
} from './admin.js';

const ASSET_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function generateSetupCode() {
  const raw = crypto.randomBytes(8).toString('hex').toUpperCase();
  return raw.match(/.{1,4}/g).join('-');
}

export async function createApp(options = {}) {
  const config = loadConfig(options);
  const db = openDatabase(config);
  const layout = await initStorage(config.sharedRoot);

  const ctx = {
    config,
    db,
    layout,
    extraRootsDir: null,
    storageMutex: new Mutex(),
    rateLimiter: new SlidingWindowLimiter(60 * 1000),
    adminLimiter: new SlidingWindowLimiter(15 * 60 * 1000),
    activeTempPaths: new Set(),
    setupCode: null,
    secureCookies(req) {
      let base = '';
      try {
        base = getSettings(db).public_base_url || '';
      } catch {
        base = '';
      }
      return isHttpsRequest(req, config.trustProxy, base);
    },
    authenticateAdmin(req) {
      return authenticateAdmin(db, req);
    },
  };

  // 平台通过“应用设置 > 可访问文件夹”授权的目录，通常以软链接暴露在应用安装目录的 shared 下。
  if (config.extraRootsDir) {
    await fsp.mkdir(config.extraRootsDir, { recursive: true, mode: 0o750 });
    ctx.extraRootsDir = await fsp.realpath(config.extraRootsDir);
  }

  // 首次运行：生成安装码（管理员初始化用）。若通过环境变量提供了管理员口令，则直接跳过。
  const adminUser = getAdminUser(db);
  if (!adminUser) {
    ctx.setupCode = config.setupCode || generateSetupCode();
    if (!config.quiet) {
      console.log('============================================================');
      console.log(' NAS 小邮局 首次启动：请打开 /admin/ 并使用下面的安装码初始化');
      console.log(` 安装码: ${ctx.setupCode}`);
      console.log(' 安装码仅在本次进程启动期间有效，初始化后立即失效。');
      console.log('============================================================');
    }
  }

  await recoverStaging(ctx);
  if (!config.quiet) {
    console.log(`[start] 应用目录（数据库）: ${config.dataDir}`);
    console.log(`[start] 共享授权目录: ${layout.root}`);
  }

  let cleaning = false;
  async function runCleanupNow(opts = {}) {
    if (cleaning) return null;
    cleaning = true;
    try {
      return await runCleanup(ctx, { nowMs: opts.nowMs ?? Date.now(), log: opts.log ?? !config.quiet });
    } finally {
      cleaning = false;
    }
  }

  if (config.cleanupOnStart) {
    setImmediate(() => {
      runCleanupNow().catch((err) => console.error('[cleanup] 启动清理失败:', err.message));
    });
  }
  let cleanupTimer = null;
  if (Number.isFinite(config.cleanupIntervalMs) && config.cleanupIntervalMs >= 1000) {
    cleanupTimer = setInterval(() => {
      runCleanupNow().catch((err) => console.error('[cleanup] 定时清理失败:', err.message));
    }, config.cleanupIntervalMs);
    cleanupTimer.unref?.();
  }

  function frameAncestorsFor(req) {
    const embed = !!config.allowEmbed || !!config.frameAncestors;
    if (!embed) return null;
    if (config.frameAncestors) return config.frameAncestors;
    const ancestors = new Set([
      "'self'",
      'http://localhost:*',
      'https://localhost:*',
      'http://127.0.0.1:*',
      'https://127.0.0.1:*',
    ]);
    try {
      if (req.headers.host) {
        const url = new URL(`http://${req.headers.host}`);
        if (url.hostname) {
          ancestors.add(`http://${url.hostname}:*`);
          ancestors.add(`https://${url.hostname}:*`);
        }
      }
    } catch {
      // Host 不合法时仅保留本机来源
    }
    return [...ancestors].join(' ');
  }

  function applySecurityHeaders(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const frameAncestors = frameAncestorsFor(req);
    if (!frameAncestors) res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors ${frameAncestors || "'none'"}`,
    );
    if (ctx.secureCookies(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
  }

  async function serveFile(req, res, absPath, contentType) {
    let st;
    try {
      st = await fsp.stat(absPath);
    } catch {
      throw new AppError(404, 'NOT_FOUND', '页面不存在');
    }
    if (!st.isFile()) throw new AppError(404, 'NOT_FOUND', '页面不存在');
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    res.setHeader('Content-Length', st.size);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(absPath);
      stream.on('error', reject);
      stream.on('end', resolve);
      stream.pipe(res);
    });
  }

  async function handleStatic(req, res, pathname) {
    if (pathname === '/' || pathname === '') {
      redirect(res, '/admin/');
      return true;
    }
    if (pathname === '/admin' || pathname === '/admin/') {
      await serveFile(req, res, path.join(config.publicDir, 'admin', 'index.html'), 'text/html; charset=utf-8');
      return true;
    }
    if (pathname === '/privacy' || pathname === '/privacy/') {
      await serveFile(req, res, path.join(config.publicDir, 'privacy', 'index.html'), 'text/html; charset=utf-8');
      return true;
    }
    if (pathname === '/support' || pathname === '/support/') {
      await serveFile(req, res, path.join(config.publicDir, 'support', 'index.html'), 'text/html; charset=utf-8');
      return true;
    }
    const assetMatch = /^\/assets\/([A-Za-z0-9._-]+)$/.exec(pathname);
    if (assetMatch) {
      const name = assetMatch[1];
      if (name.includes('..')) throw new AppError(404, 'NOT_FOUND', '资源不存在');
      const abs = path.join(config.publicDir, 'assets', name);
      const type = ASSET_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
      await serveFile(req, res, abs, type);
      return true;
    }
    const uploadMatch = /^\/u\/([A-Za-z0-9-]{8,64})$/.exec(pathname);
    if (uploadMatch) {
      await serveFile(req, res, path.join(config.publicDir, 'upload', 'index.html'), 'text/html; charset=utf-8');
      return true;
    }
    return false;
  }

  function adminRateLimit(ctxArg, req, scope, limit) {
    const ip = getClientIp(req, config.trustProxy);
    const ipHash = hashIp(db, ip);
    const hit = ctxArg.adminLimiter.hit(`${scope}:${ipHash}`, limit);
    if (!hit.allowed) {
      throw new AppError(429, 'RATE_LIMITED', '操作过于频繁，请稍后再试', {
        details: { scope, retryAfterSeconds: hit.retryAfterSec },
        headers: { 'Retry-After': String(hit.retryAfterSec) },
      });
    }
  }

  // 路由表：[method, regex, handler, {admin:boolean, mutating:boolean, rate?:function}]
  const routes = [
    ['GET', /^\/healthz$/, async (c, req, res) => sendJson(res, 200, { ok: true, version: '0.1.0' })],
    ['GET', /^\/api\/admin\/status$/, handleAdminStatus],
    ['POST', /^\/api\/admin\/setup$/, handleAdminSetup, { rate: (c, req) => adminRateLimit(c, req, 'setup', 5) }],
    ['POST', /^\/api\/admin\/login$/, handleAdminLogin, { rate: (c, req) => adminRateLimit(c, req, 'login', 10) }],

    ['GET', /^\/api\/admin\/me$/, handleAdminMe, { admin: true }],
    ['POST', /^\/api\/admin\/logout$/, handleAdminLogout, { admin: true, mutating: true }],
    ['POST', /^\/api\/admin\/password$/, handleAdminPassword, { admin: true, mutating: true }],

    ['GET', /^\/api\/admin\/mailboxes$/, handleMailboxList, { admin: true }],
    ['POST', /^\/api\/admin\/mailboxes$/, handleMailboxCreate, { admin: true, mutating: true }],
    ['GET', /^\/api\/admin\/mailboxes\/([A-Za-z0-9-]+)$/, handleMailboxGet, { admin: true }],
    ['PUT', /^\/api\/admin\/mailboxes\/([A-Za-z0-9-]+)$/, handleMailboxUpdate, { admin: true, mutating: true }],
    ['DELETE', /^\/api\/admin\/mailboxes\/([A-Za-z0-9-]+)$/, handleMailboxDelete, { admin: true, mutating: true }],

    ['GET', /^\/api\/admin\/tokens$/, handleTokenList, { admin: true }],
    ['POST', /^\/api\/admin\/tokens$/, handleTokenCreate, { admin: true, mutating: true }],
    ['GET', /^\/api\/admin\/tokens\/([A-Za-z0-9-]+)\/qrcode$/, handleTokenQr, { admin: true }],
    ['POST', /^\/api\/admin\/tokens\/([A-Za-z0-9-]+)\/revoke$/, handleTokenRevoke, { admin: true, mutating: true }],

    ['GET', /^\/api\/admin\/files$/, handleFilesList, { admin: true }],
    ['POST', /^\/api\/admin\/files\/batch$/, handleFileBatch, { admin: true, mutating: true }],
    ['GET', /^\/api\/admin\/files\/([A-Za-z0-9-]+)\/download$/, handleFileDownload, { admin: true }],
    ['PATCH', /^\/api\/admin\/files\/([A-Za-z0-9-]+)$/, handleFilePatch, { admin: true, mutating: true }],
    ['DELETE', /^\/api\/admin\/files\/([A-Za-z0-9-]+)$/, handleFileDelete, { admin: true, mutating: true }],
    ['POST', /^\/api\/admin\/files\/([A-Za-z0-9-]+)\/(recycle|restore|purge)$/, handleFileAction, { admin: true, mutating: true }],

    ['GET', /^\/api\/admin\/settings$/, handleSettingsGet, { admin: true }],
    ['PUT', /^\/api\/admin\/settings$/, handleSettingsUpdate, { admin: true, mutating: true }],
    ['GET', /^\/api\/admin\/stats$/, handleStats, { admin: true }],
    ['GET', /^\/api\/admin\/audit$/, handleAuditList, { admin: true }],
    ['GET', /^\/api\/admin\/storage\/roots$/, handleStorageRoots, { admin: true }],
    ['GET', /^\/api\/admin\/storage\/dirs$/, handleStorageDirs, { admin: true }],

    ['GET', /^\/api\/upload\/([A-Za-z0-9-]{8,64})$/, handleUploadInfo],
    ['POST', /^\/api\/upload\/([A-Za-z0-9-]{8,64})$/, handleUpload],
    ['POST', /^\/api\/upload\/([A-Za-z0-9-]{8,64})\/complete$/, handleUploadComplete],
  ];

  async function handler(req, res) {
    const started = Date.now();
    const rawUrl = req.url || '/';
    let pathname = '/';
    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }
    applySecurityHeaders(req, res);

    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (await handleStatic(req, res, pathname)) return;
      }

      for (const entry of routes) {
        const [method, regex, routeHandler, opts = {}] = entry;
        if (req.method !== method) continue;
        const match = regex.exec(pathname);
        if (!match) continue;

        let session = null;
        if (opts.admin) {
          const mutating = !!opts.mutating;
          session = requireAdmin(db, req, config, { mutating });
        }
        if (opts.rate) opts.rate(ctx, req);
        const params = { id: match[1], action: match[2] };
        await routeHandler(ctx, req, res, params, session);
        return;
      }

      if (pathname.startsWith('/api/')) {
        throw new AppError(404, 'NOT_FOUND', '接口不存在');
      }
      throw new AppError(404, 'NOT_FOUND', '页面不存在');
    } catch (err) {
      if (res.headersSent) {
        if (!res.writableEnded) res.destroy();
      } else {
        // 上传/请求体尚未读完就被拒绝时，要求连接在响应后关闭，避免继续接收无意义的数据
        if (!req.complete) res.setHeader('Connection', 'close');
        sendAppError(res, err);
      }
    } finally {
      if (config.logRequests && !config.quiet) {
        const safePath = pathname
          .replace(/^\/u\/[A-Za-z0-9-]{8,64}$/, '/u/:token')
          .replace(/^\/api\/upload\/[A-Za-z0-9-]{8,64}/, '/api/upload/:token');
        const ms = Date.now() - started;
        console.log(`[http] ${req.method} ${safePath} ${res.statusCode} ${ms}ms`);
      }
    }
  }

  const server = http.createServer(handler);
  server.requestTimeout = 0; // 大文件上传允许长时间传输，由令牌 TTL 与客户端中断控制
  server.headersTimeout = 60_000;
  server.keepAliveTimeout = 65_000;

  function listen(port = config.port, host = config.host) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : port);
      });
    });
  }

  async function close() {
    if (cleanupTimer) clearInterval(cleanupTimer);
    await new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') {
        setTimeout(() => server.closeAllConnections(), 100).unref?.();
      }
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
    try {
      db.close();
    } catch {
      // ignore
    }
  }

  return {
    server,
    ctx,
    db,
    config,
    listen,
    close,
    runCleanupNow,
    publicDirForTest: config.publicDir,
  };
}
