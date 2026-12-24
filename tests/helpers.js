import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

export const ADMIN_PASSWORD = 'test-password-123';

/**
 * 选择一个不会被 WHATWG fetch 判定为“bad port”的随机本地端口。
 * 端口 0 在部分 Windows 环境下可能分配到 10080 等 fetch 禁止的端口，导致测试偶发失败。
 */
export async function listenSafe(app) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    try {
      await app.listen(port, '127.0.0.1');
      return port;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
    }
  }
  throw new Error('无法找到可用的本地测试端口');
}

export async function makeApp(overrides = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'postoffice-test-'));
  const extraRootsDir = overrides.extraRootsDir ?? path.join(root, 'extra-roots');
  await fsp.mkdir(extraRootsDir, { recursive: true });
  const app = await createApp({
    dataDir: path.join(root, 'data'),
    sharedRoot: path.join(root, 'shared'),
    extraRootsDir,
    adminPassword: ADMIN_PASSWORD,
    quiet: true,
    cleanupOnStart: false,
    cleanupIntervalMs: 0,
    logRequests: false,
    ...overrides,
  });
  const port = await listenSafe(app);
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    app,
    root,
    dataDir: path.join(root, 'data'),
    sharedRoot: path.join(root, 'shared'),
    extraRootsDir,
    baseUrl,
    async close() {
      await app.close();
      await fsp.rm(root, { recursive: true, force: true });
    },
  };
}

export function cookiesFrom(res) {
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

export function mergeCookies(...values) {
  const map = new Map();
  for (const value of values) {
    for (const part of String(value || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      const name = part.slice(0, idx).trim();
      if (name) map.set(name, part.slice(idx + 1).trim());
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

export async function adminLogin(baseUrl, password = ADMIN_PASSWORD) {
  const res = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { res, data, cookie: '', csrf: '' };
  }
  return { res, data, cookie: cookiesFrom(res), csrf: data.csrfToken };
}

export async function adminFetch(baseUrl, session, pathname, { method = 'GET', body, headers = {}, csrf = true } = {}) {
  const h = { ...headers };
  if (session.cookie) h.cookie = session.cookie;
  if (body !== undefined && typeof body !== 'string' && !(body instanceof FormData)) {
    h['content-type'] = 'application/json';
  }
  if (csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && session.csrf) {
    h['x-csrf-token'] = session.csrf;
  }
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers: h,
    body:
      body === undefined
        ? undefined
        : typeof body === 'string' || body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
}

export async function createMailbox(baseUrl, session, overrides = {}) {
  const res = await adminFetch(baseUrl, session, '/api/admin/mailboxes', {
    method: 'POST',
    body: {
      name: '家庭投递箱',
      targetDir: 'Family/Uploads',
      maxFileSize: 2 * 1024 * 1024,
      maxTokenTotal: 4 * 1024 * 1024,
      defaultExpireDays: 30,
      oneTimeEnabled: true,
      ...overrides,
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`createMailbox failed ${res.status}: ${JSON.stringify(data)}`);
  return data.mailbox;
}

export async function createToken(baseUrl, session, mailboxId, overrides = {}) {
  const res = await adminFetch(baseUrl, session, '/api/admin/tokens', {
    method: 'POST',
    body: { mailboxId, type: 'normal', ttlSeconds: 600, ...overrides },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`createToken failed ${res.status}: ${JSON.stringify(data)}`);
  const url = new URL(data.link);
  const secret = url.hash.slice(1);
  const tokenId = url.pathname.split('/').pop();
  return { ...data, tokenId, secret };
}

export async function openUploadPage(baseUrl, token) {
  const res = await fetch(`${baseUrl}/api/upload/${token.tokenId}`, {
    headers: { 'x-upload-token': token.secret },
  });
  const data = await res.json();
  return { res, data, cookie: cookiesFrom(res) };
}

export async function rawUpload(baseUrl, token, cookie, filename, buffer, extra = {}) {
  return fetch(`${baseUrl}/api/upload/${token.tokenId}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-upload-token': token.secret,
      'x-file-name': encodeURIComponent(filename),
      ...(cookie ? { cookie } : {}),
      ...extra,
    },
    body: buffer,
  });
}

export function jpegBuffer(size = 2048) {
  const buf = Buffer.alloc(size, 0xab);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

export function pdfBuffer(size = 2048) {
  const buf = Buffer.alloc(size, 0x20);
  Buffer.from('%PDF-1.7\n').copy(buf, 0);
  return buf;
}

export async function completeUpload(baseUrl, token, cookie) {
  return fetch(`${baseUrl}/api/upload/${token.tokenId}/complete`, {
    method: 'POST',
    headers: { 'x-upload-token': token.secret, ...(cookie ? { cookie } : {}) },
  });
}

export async function cleanupSession(app, nowMs = Date.now()) {
  return app.runCleanupNow({ nowMs, log: false });
}
