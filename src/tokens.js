import crypto from 'node:crypto';
import {
  AppError,
  addSecondsIso,
  appendSetCookie,
  getDirectPublicOrigin,
  getRequestOrigin,
  isHttpsRequest,
  nowIso,
  parseCookies,
  serializeCookie,
  timingSafeEqualString,
  uuid,
} from './util.js';
import { deriveTokenSecret, hashTokenSecret, transaction, writeAudit } from './db.js';

const UPLOAD_COOKIE_PREFIX = 'po_us_';

export function uploadCookieName(tokenId) {
  return `${UPLOAD_COOKIE_PREFIX}${tokenId}`;
}

export function publicBaseUrlFor(ctx, req, settings) {
  try {
    if (settings.public_base_url) return settings.public_base_url;
    const direct = getDirectPublicOrigin(req, ctx.config);
    if (direct) return direct;
    return getRequestOrigin(req, ctx.config.trustProxy, '');
  } catch {
    throw new AppError(400, 'BAD_HOST', '无法生成上传链接，请在设置中填写上传链接主机地址');
  }
}

export function tokenLink(ctx, req, settings, tokenId, secret) {
  const base = publicBaseUrlFor(ctx, req, settings);
  return `${base}/u/${tokenId}#${secret}`;
}

export function getTokenWithMailbox(db, tokenId) {
  if (typeof tokenId !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(tokenId)) return null;
  const row = db
    .prepare(
      `SELECT t.*, m.name AS mailbox_name, m.target_dir AS mailbox_target_dir,
              m.max_file_size AS mailbox_max_file_size, m.default_expire_days AS mailbox_expire_days,
              m.status AS mailbox_status, m.one_time_enabled AS mailbox_one_time_enabled
       FROM tokens t JOIN mailboxes m ON m.id = t.mailbox_id
       WHERE t.id = ?`,
    )
    .get(tokenId);
  return row || null;
}

export function verifyTokenSecret(db, token, secret) {
  if (!token || typeof secret !== 'string' || !secret) return false;
  const expected = token.token_hash;
  const actual = hashTokenSecret(db, secret);
  return timingSafeEqualString(actual, expected);
}

/** 尝试由服务器内部密钥恢复上传密钥；旧版本随机密钥令牌返回 null。 */
export function recoverTokenSecret(db, token) {
  if (!token || typeof token.id !== 'string') return null;
  try {
    const secret = deriveTokenSecret(db, token.id);
    return verifyTokenSecret(db, token, secret) ? secret : null;
  } catch {
    return null;
  }
}

export function effectiveTokenStatus(token, now = nowIso()) {
  if (!token) return 'invalid';
  if (token.status === 'revoked') return 'revoked';
  if (token.status === 'used') return 'used';
  if (token.status === 'expired') return 'expired';
  if (token.status === 'active' && token.expires_at <= now) return 'expired';
  return token.status;
}

/** 校验令牌状态；失效时抛 AppError。不会校验令牌密钥。 */
export function assertTokenUsable(db, token) {
  const now = nowIso();
  if (!token) throw new AppError(404, 'TOKEN_INVALID', '二维码无效');
  if (token.mailbox_status !== 'active') throw new AppError(409, 'MAILBOX_DISABLED', '投递箱已停用');
  if (token.status === 'revoked') throw new AppError(410, 'TOKEN_REVOKED', '二维码已被撤销');
  if (token.status === 'used') throw new AppError(410, 'TOKEN_USED', '一次性二维码已使用');
  if (token.status === 'expired' || token.expires_at <= now) {
    if (token.status === 'active') {
      db.prepare("UPDATE tokens SET status = 'expired' WHERE id = ? AND status = 'active'").run(token.id);
    }
    throw new AppError(410, 'TOKEN_EXPIRED', '二维码已过期');
  }
  return true;
}

/** 校验上传凭据：tokenId + 密钥头 + 状态 + 投递箱。 */
export function authenticateUploadToken(ctx, req, tokenId) {
  const token = getTokenWithMailbox(ctx.db, tokenId);
  if (!token) throw new AppError(404, 'TOKEN_INVALID', '二维码无效');
  const secret = req.headers['x-upload-token'];
  if (typeof secret !== 'string' || !verifyTokenSecret(ctx.db, token, secret)) {
    throw new AppError(404, 'TOKEN_INVALID', '二维码无效');
  }
  assertTokenUsable(ctx.db, token);
  return token;
}

function getSessionCookie(req, tokenId) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[uploadCookieName(tokenId)] || null;
}

function setSessionCookie(ctx, req, res, tokenId, sessionId, token) {
  const secure = ctx.secureCookies(req);
  const maxAge = Math.max(60, Math.floor((Date.parse(token.expires_at) - Date.now()) / 1000));
  appendSetCookie(
    res,
    serializeCookie(uploadCookieName(tokenId), sessionId, {
      path: `/api/upload/${tokenId}`,
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      maxAge,
    }),
  );
}

function clearSessionCookie(ctx, req, res, tokenId) {
  appendSetCookie(
    res,
    serializeCookie(uploadCookieName(tokenId), '', {
      path: `/api/upload/${tokenId}`,
      httpOnly: true,
      sameSite: 'Lax',
      secure: ctx.secureCookies(req),
      maxAge: 0,
    }),
  );
}

/** 取得当前请求上传会话；没有则创建（一次性二维码需保证令牌仍 active）。 */
export function ensureUploadSession(ctx, req, res, token, ipHash) {
  const db = ctx.db;
  const now = nowIso();
  const cookieSessionId = getSessionCookie(req, token.id);

  if (cookieSessionId) {
    const s = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(cookieSessionId);
    if (s && s.token_id === token.id && s.status === 'open') {
      db.prepare('UPDATE upload_sessions SET last_activity_at = ? WHERE id = ?').run(now, s.id);
      return { ...s, last_activity_at: now };
    }
  }

  if (token.type === 'one_time') {
    // 一次性令牌：复用当前唯一处于 open 的会话（允许页面刷新后继续）
    const open = db
      .prepare("SELECT * FROM upload_sessions WHERE token_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1")
      .get(token.id);
    if (open) {
      db.prepare('UPDATE upload_sessions SET last_activity_at = ? WHERE id = ?').run(now, open.id);
      setSessionCookie(ctx, req, res, token.id, open.id, token);
      return { ...open, last_activity_at: now };
    }
    // 若曾经有会话成功上传过，但令牌状态因异常仍是 active，则按已使用处理
    const usedSession = db
      .prepare('SELECT 1 AS x FROM upload_sessions WHERE token_id = ? AND file_count > 0 LIMIT 1')
      .get(token.id);
    if (usedSession) {
      db.prepare("UPDATE tokens SET status = 'used', used_at = COALESCE(used_at, ?) WHERE id = ? AND status = 'active'").run(
        now,
        token.id,
      );
      throw new AppError(410, 'TOKEN_USED', '一次性二维码已使用');
    }
  }

  const id = uuid();
  db.prepare(
    `INSERT INTO upload_sessions
     (id, token_id, mailbox_id, ip_hash, started_at, last_activity_at, status)
     VALUES (?, ?, ?, ?, ?, ?, 'open')`,
  ).run(id, token.id, token.mailbox_id, ipHash || null, now, now);
  setSessionCookie(ctx, req, res, token.id, id, token);
  return db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(id);
}

export function findSessionForUpload(ctx, req, token) {
  const cookieSessionId = getSessionCookie(req, token.id);
  if (cookieSessionId) {
    const s = ctx.db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(cookieSessionId);
    if (s && s.token_id === token.id && s.status === 'open') return s;
  }
  if (token.type === 'one_time') {
    return (
      ctx.db
        .prepare("SELECT * FROM upload_sessions WHERE token_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1")
        .get(token.id) || null
    );
  }
  return null;
}

export function incrementActiveUploads(db, sessionId) {
  return db
    .prepare(
      "UPDATE upload_sessions SET active_uploads = active_uploads + 1, last_activity_at = ? WHERE id = ? AND status = 'open'",
    )
    .run(nowIso(), sessionId).changes;
}

export function decrementActiveUploads(db, sessionId) {
  db.prepare(
    'UPDATE upload_sessions SET active_uploads = MAX(0, active_uploads - 1), last_activity_at = ? WHERE id = ?',
  ).run(nowIso(), sessionId);
}

/**
 * 结束上传会话。一次性令牌在已有成功上传时立即失效。
 * 幂等：会话已结束且令牌已使用时返回 ended。
 */
export function completeUploadSession(ctx, req, res, token, sessionId, ipHash) {
  const db = ctx.db;
  const now = nowIso();
  const session = sessionId
    ? db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(sessionId)
    : null;
  if (session && session.token_id !== token.id) {
    throw new AppError(404, 'SESSION_NOT_FOUND', '上传会话不存在');
  }
  if (session && session.status === 'open' && Number(session.active_uploads) > 0) {
    throw new AppError(409, 'UPLOAD_IN_PROGRESS', '仍有文件正在上传，请等待上传完成');
  }
  const result = transaction(db, () => {
    let tokenStatus = effectiveTokenStatus(token, now);
    if (session && session.status === 'open') {
      db.prepare(
        "UPDATE upload_sessions SET status = 'ended', ended_at = ?, last_activity_at = ? WHERE id = ? AND status = 'open'",
      ).run(now, now, session.id);
      if (token.type === 'one_time' && token.status === 'active') {
        const count = Number(
          db.prepare('SELECT file_count FROM upload_sessions WHERE id = ?').get(session.id)?.file_count || 0,
        );
        if (count > 0) {
          db.prepare("UPDATE tokens SET status = 'used', used_at = ? WHERE id = ? AND status = 'active'").run(now, token.id);
          tokenStatus = 'used';
        }
      }
    }
    return tokenStatus;
  });
  if (session) clearSessionCookie(ctx, req, res, token.id);
  if (result === 'used' && session?.status === 'open') {
    writeAudit(db, {
      actor: 'visitor',
      action: 'token.used',
      target: token.id,
      detail: { mailboxId: token.mailbox_id, sessionId: session.id },
      ipHash: ipHash || session?.ip_hash || null,
    });
  }
  return result;
}

/** 定时任务：结束空闲上传会话；一次性令牌有成功上传则失效。 */
export function cleanupUploadSessions(ctx, settings, nowMs = Date.now()) {
  const db = ctx.db;
  const now = nowIso(nowMs);
  const cutoff = nowIso(nowMs - Number(settings.one_time_idle_seconds) * 1000);
  const stale = db
    .prepare(
      `SELECT s.*, t.type AS token_type, t.status AS token_status
       FROM upload_sessions s JOIN tokens t ON t.id = s.token_id
       WHERE s.status = 'open' AND s.active_uploads = 0 AND s.last_activity_at <= ?`,
    )
    .all(cutoff);
  for (const s of stale) {
    transaction(db, () => {
      db.prepare(
        "UPDATE upload_sessions SET status = 'ended', ended_at = ?, last_activity_at = ? WHERE id = ? AND status = 'open'",
      ).run(now, now, s.id);
      if (s.token_type === 'one_time' && s.file_count > 0) {
        db.prepare("UPDATE tokens SET status = 'used', used_at = COALESCE(used_at, ?) WHERE id = ? AND status = 'active'").run(
          now,
          s.token_id,
        );
      }
    });
  }
  return stale.length;
}

export function secureCookieForRequest(ctx, req, settings) {
  return isHttpsRequest(req, ctx.config.trustProxy, settings.public_base_url || '');
}

export { addSecondsIso, crypto };
