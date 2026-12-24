import crypto from 'node:crypto';
import { AppError, appendSetCookie, parseCookies, serializeCookie, timingSafeEqualString, uuid, nowIso, addSecondsIso, sha256Hex } from './util.js';

const ADMIN_COOKIE = 'po_admin';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

export function checkPasswordPolicy(password) {
  if (typeof password !== 'string') throw new AppError(400, 'WEAK_PASSWORD', '管理员口令必须是字符串');
  if (password.length < 8) throw new AppError(400, 'WEAK_PASSWORD', '管理员口令至少 8 位');
  if (password.length > 256) throw new AppError(400, 'WEAK_PASSWORD', '管理员口令过长');
  if (!password.trim()) throw new AppError(400, 'WEAK_PASSWORD', '管理员口令不能全为空白');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  });
  return {
    hash: hash.toString('hex'),
    salt: salt.toString('hex'),
    params: JSON.stringify({ N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p, keylen: SCRYPT_PARAMS.keylen }),
  };
}

export function verifyPassword(password, row) {
  if (!row || typeof password !== 'string') return false;
  let params;
  try {
    params = JSON.parse(row.password_params);
  } catch {
    return false;
  }
  const expected = Buffer.from(row.password_hash, 'hex');
  const salt = Buffer.from(row.password_salt, 'hex');
  let actual;
  try {
    actual = crypto.scryptSync(password, salt, params.keylen || expected.length, {
      N: params.N,
      r: params.r,
      p: params.p,
      maxmem: 64 * 1024 * 1024,
    });
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function authenticateAdmin(db, req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[ADMIN_COOKIE];
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const session = db
    .prepare(
      `SELECT id, token_hash, csrf_token, ip_hash, expires_at, created_at, last_seen_at
       FROM admin_sessions WHERE token_hash = ?`,
    )
    .get(tokenHash);
  if (!session) return null;
  if (session.expires_at <= nowIso()) {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(session.id);
    return null;
  }
  // 每 5 分钟更新一次活跃时间，避免每个请求都写库
  const lastSeen = session.last_seen_at ? Date.parse(session.last_seen_at) : 0;
  if (Date.now() - lastSeen > 5 * 60 * 1000) {
    db.prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), session.id);
  }
  return session;
}

export function createAdminSession(db, ipHash, ttlHours, secure) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const id = uuid();
  const now = nowIso();
  const expiresAt = addSecondsIso(Math.max(1, ttlHours) * 3600);
  db.prepare(
    `INSERT INTO admin_sessions (id, token_hash, csrf_token, ip_hash, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, sha256Hex(token), csrf, ipHash || null, expiresAt, now, now);
  const cookie = serializeCookie(ADMIN_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: !!secure,
    maxAge: Math.max(1, ttlHours) * 3600,
  });
  return { id, csrfToken: csrf, expiresAt, cookie };
}

export function adminCookieName() {
  return ADMIN_COOKIE;
}

export function clearAdminCookie(secure) {
  return serializeCookie(ADMIN_COOKIE, '', {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: !!secure,
    maxAge: 0,
  });
}

export function setAdminCookie(res, cookie) {
  appendSetCookie(res, cookie);
}

function checkOrigin(db, req, config) {
  const origin = req.headers.origin;
  if (!origin) return; // curl / 同源导航等
  const allowed = new Set();
  try {
    const parsedOrigin = new URL(origin);
    if (req.headers.host && parsedOrigin.host === req.headers.host) return;
  } catch {
    throw new AppError(403, 'BAD_ORIGIN', '请求来源不被允许');
  }
  if (config.publicBaseUrl) {
    try {
      allowed.add(new URL(config.publicBaseUrl).origin);
    } catch {
      // ignore
    }
  }
  const row = db.prepare("SELECT value FROM settings WHERE key = 'public_base_url'").get();
  if (row?.value) {
    try {
      allowed.add(new URL(row.value).origin);
    } catch {
      // ignore
    }
  }
  if (!allowed.has(origin)) {
    throw new AppError(403, 'BAD_ORIGIN', '请求来源不被允许');
  }
}

/**
 * 管理端鉴权。mutating=true 时要求 X-CSRF-Token 且校验 Origin。
 */
export function requireAdmin(db, req, config, { mutating = false } = {}) {
  checkOrigin(db, req, config);
  const session = authenticateAdmin(db, req);
  if (!session) throw new AppError(401, 'UNAUTHENTICATED', '请先登录管理端');
  if (mutating) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      throw new AppError(405, 'METHOD_NOT_ALLOWED', '不支持的请求方法');
    }
    const csrf = req.headers['x-csrf-token'];
    if (typeof csrf !== 'string' || !timingSafeEqualString(csrf, session.csrf_token)) {
      throw new AppError(403, 'CSRF_FAILED', 'CSRF 校验失败，请刷新页面后重试', {
        details: undefined,
      });
    }
  }
  return session;
}

export function revokeAdminSession(db, sessionId) {
  db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(sessionId);
}

export function cleanupAdminSessions(db, now = nowIso()) {
  return db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now).changes;
}
