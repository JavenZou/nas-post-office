import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DAY_MS } from './config.js';

export class AppError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers || {};
    this.expose = options.expose !== false;
  }
}

export function uuid() {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

export function addDaysIso(days, from = Date.now()) {
  return new Date(from + days * DAY_MS).toISOString();
}

export function addSecondsIso(seconds, from = Date.now()) {
  return new Date(from + seconds * 1000).toISOString();
}

export function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function timingSafeEqualString(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function escapeLike(input) {
  return String(input).replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    let value = part.slice(idx + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // 保留原值
    }
    if (!(name in out)) out[name] = value;
  }
  return out;
}

export function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function appendSetCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', [cookie]);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookie]);
  else res.setHeader('Set-Cookie', [prev, cookie]);
}

export function getClientIp(req, trustProxy = false) {
  let ip = req.socket?.remoteAddress || '';
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      ip = xff.split(',')[0].trim();
    } else if (typeof req.headers['x-real-ip'] === 'string') {
      ip = req.headers['x-real-ip'].trim();
    }
  }
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (!ip) ip = 'unknown';
  return ip.slice(0, 128);
}

export function isHttpsRequest(req, trustProxy = false, publicBaseUrl = '') {
  if (req.socket?.encrypted) return true;
  if (trustProxy) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (proto === 'https') return true;
  }
  if (publicBaseUrl) {
    try {
      return new URL(publicBaseUrl).protocol === 'https:';
    } catch {
      // ignore
    }
  }
  return false;
}

export function getRequestOrigin(req, trustProxy = false, publicBaseUrl = '') {
  if (publicBaseUrl) return publicBaseUrl;
  const host = req.headers.host;
  if (!host || !/^[a-zA-Z0-9.\-:\[\]]+$/.test(host)) {
    throw new AppError(400, 'BAD_HOST', '请求 Host 不合法');
  }
  const proto = isHttpsRequest(req, trustProxy, '') ? 'https' : 'http';
  return `${proto}://${host}`;
}

/**
 * 当管理员从绿联云 App 的网关入口打开管理端时，请求 Host 往往是平台入口地址，
 * 直接把它写进二维码会导致手机浏览器打开平台桌面并被拦截。
 * 如果部署时声明了应用自身的公开端口（UPK 包会声明），二维码默认改用
 * “同一主机名 + 应用直连端口 + 明文 HTTP”，绕过平台入口网关。
 * 需要 HTTPS 反向代理时必须显式配置“上传链接主机地址”，这一点会在管理端提示。
 */
export function getDirectPublicOrigin(req, config) {
  const port = config?.publicPort;
  if (!port) return '';
  const host = req.headers.host;
  if (!host) return '';
  let url;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return '';
  }
  const scheme = config.publicScheme || 'http';
  return `${scheme}://${url.hostname}:${port}`;
}

export async function readRequestBody(req, maxBytes = 1024 * 1024) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError(413, 'BODY_TOO_LARGE', '请求体过大');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new AppError(413, 'BODY_TOO_LARGE', '请求体过大');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const type = String(req.headers['content-type'] || '');
  if (type && !type.toLowerCase().startsWith('application/json')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', '请求必须是 application/json');
  }
  const buf = await readRequestBody(req, maxBytes);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed;
  } catch {
    throw new AppError(400, 'INVALID_JSON', '请求 JSON 格式不正确');
  }
}

export function sendJson(res, status, body, headers = {}) {
  if (res.writableEnded) return;
  const payload = Buffer.from(JSON.stringify(body));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', payload.length);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(payload);
}

export function sendAppError(res, err) {
  if (res.writableEnded) return;
  if (err instanceof AppError) {
    for (const [k, v] of Object.entries(err.headers || {})) res.setHeader(k, v);
    sendJson(res, err.status, {
      error: {
        code: err.code,
        message: err.expose ? err.message : '服务器内部错误',
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }
  console.error('[error]', err);
  sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: '服务器内部错误，请稍后重试' } });
}

export function sendText(res, status, text, headers = {}) {
  if (res.writableEnded) return;
  const payload = Buffer.from(text);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', payload.length);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(payload);
}

export function redirect(res, location, status = 302) {
  res.statusCode = status;
  res.setHeader('Location', location);
  res.setHeader('Content-Length', '0');
  res.end();
}

/** 简单滑动窗口限流器（单进程内存）。 */
export class SlidingWindowLimiter {
  constructor(windowMs, maxKeys = 50000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.hits = new Map();
  }

  hit(key, limit, now = Date.now()) {
    const cutoff = now - this.windowMs;
    let arr = this.hits.get(key);
    if (!arr) {
      arr = [];
      this.hits.set(key, arr);
    }
    while (arr.length && arr[0] <= cutoff) arr.shift();
    if (arr.length >= limit) {
      const retryAfterMs = arr[0] + this.windowMs - now;
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }
    arr.push(now);
    if (this.hits.size > this.maxKeys) this.prune(now);
    return { allowed: true, remaining: limit - arr.length, retryAfterSec: 0 };
  }

  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, arr] of this.hits) {
      while (arr.length && arr[0] <= cutoff) arr.shift();
      if (!arr.length) this.hits.delete(key);
    }
  }

  clear() {
    this.hits.clear();
  }
}

/** 互斥锁：把异步临界区串行化。 */
export class Mutex {
  constructor() {
    this.tail = Promise.resolve();
  }

  run(fn) {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export function isWithin(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function existsSyncSafe(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${units[i]}`;
}

export function parseBoolean(value, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

export function parsePositiveInt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return null;
  return n;
}

export function truncate(str, max) {
  const s = String(str ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

export function isoOrNull(value) {
  return value ? String(value) : null;
}

export function publicFileName(name) {
  // 保留原始文件名，但清除控制字符与路径分隔符
  const cleaned = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim();
  return (cleaned || '未命名文件').slice(0, 255);
}

export function extensionOf(name) {
  const base = publicFileName(name);
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}
