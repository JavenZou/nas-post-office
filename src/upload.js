import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import busboy from 'busboy';
import { AppError, extensionOf, getClientIp, nowIso, publicFileName, sendJson, uuid } from './util.js';
import { getSettings, hashIp, transaction } from './db.js';
import { getUsedBytes, finalizeUpload, tempPathFor, removeQuiet } from './storage.js';
import { parseBlacklist } from './config.js';
import { BLOCKED_MIME_TYPES, CATEGORIES, classifyLocal, detectMime } from './sniff.js';
import {
  authenticateUploadToken,
  completeUploadSession,
  effectiveTokenStatus,
  ensureUploadSession,
  findSessionForUpload,
  incrementActiveUploads,
  decrementActiveUploads,
  getTokenWithMailbox,
  verifyTokenSecret,
} from './tokens.js';

const HEAD_LIMIT = 4096;

function rateLimit(ctx, key, limit) {
  const hit = ctx.rateLimiter.hit(key, limit);
  if (!hit.allowed) {
    throw new AppError(429, 'RATE_LIMITED', '操作过于频繁，请稍后再试', {
      details: { scope: key.split(':')[0], retryAfterSeconds: hit.retryAfterSec },
      headers: { 'Retry-After': String(hit.retryAfterSec) },
    });
  }
}

function checkUploadRate(ctx, ipHash, token) {
  const settings = getSettings(ctx.db);
  rateLimit(ctx, `ip:${ipHash}`, settings.ip_rate_limit_per_min);
  rateLimit(ctx, 'global:upload', settings.global_rate_limit_per_min);
  if (token) rateLimit(ctx, `token:${token.id}`, settings.token_rate_limit_per_min);
}

function uploadLimits(ctx, token) {
  const settings = getSettings(ctx.db);
  const fresh = ctx.db.prepare('SELECT used_bytes, max_total_size FROM tokens WHERE id = ?').get(token.id);
  const usedBytes = Number(fresh?.used_bytes || 0);
  const tokenTotal = Number(fresh?.max_total_size || token.max_total_size);
  const tokenRemaining = Math.max(0, tokenTotal - usedBytes);
  const globalUsed = getUsedBytes(ctx.db);
  const globalRemaining = Math.max(0, Number(settings.global_quota_bytes) - globalUsed);
  const maxFileSize = Number(token.mailbox_max_file_size || 0);
  const hardLimit = Math.min(maxFileSize, tokenRemaining, globalRemaining);
  let scope = 'file';
  if (hardLimit === tokenRemaining && tokenRemaining < maxFileSize) scope = 'token';
  if (globalRemaining < maxFileSize && globalRemaining < tokenRemaining) scope = 'global';
  return { settings, tokenRemaining, globalRemaining, maxFileSize, hardLimit, scope };
}

function scopeError(scope, hardLimit) {
  if (hardLimit <= 0) {
    if (scope === 'global') {
      return new AppError(507, 'GLOBAL_QUOTA_EXCEEDED', 'NAS 存储配额已满，请联系管理员');
    }
    if (scope === 'token') return new AppError(413, 'TOKEN_QUOTA_EXCEEDED', '本次投递容量已用完');
    return new AppError(413, 'FILE_TOO_LARGE', '文件为空或超过大小限制');
  }
  if (scope === 'token') return new AppError(413, 'TOKEN_QUOTA_EXCEEDED', '本次投递容量不足，无法继续上传');
  if (scope === 'global') return new AppError(507, 'GLOBAL_QUOTA_EXCEEDED', 'NAS 存储配额已满，请联系管理员');
  return new AppError(413, 'FILE_TOO_LARGE', '文件超过单文件大小上限');
}

function cleanOriginalName(name) {
  const base = String(name || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop();
  return publicFileName(base);
}

function storedNameFor(fileId, ext) {
  if (ext && /^[a-z0-9][a-z0-9+_-]{0,15}$/.test(ext)) return `${fileId}.${ext}`;
  return fileId;
}

async function collectHead(headChunks, headLen, chunk) {
  if (headLen >= HEAD_LIMIT) return [headChunks, headLen];
  const remaining = HEAD_LIMIT - headLen;
  headChunks.push(chunk.subarray(0, Math.min(remaining, chunk.length)));
  return [headChunks, headLen + Math.min(remaining, chunk.length)];
}

function mapStreamError(err) {
  if (err instanceof AppError) return err;
  if (['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'ECONNABORTED', 'ERR_STREAM_DESTROYED'].includes(err?.code)) {
    return new AppError(499, 'UPLOAD_ABORTED', '上传已中断');
  }
  if (err?.code === 'ENOSPC') return new AppError(507, 'STORAGE_FULL', 'NAS 磁盘空间不足');
  if (err?.code === 'EACCES' || err?.code === 'EPERM' || err?.code === 'EROFS') {
    return new AppError(500, 'STORAGE_NOT_WRITABLE', '临时目录不可写，请联系管理员检查授权目录权限');
  }
  return new AppError(500, 'UPLOAD_FAILED', '上传处理失败，请重试');
}

/** 流式写临时文件，同时计算大小和 SHA-256。 */
async function streamToTemp(source, tempPath, { hardLimit, scope, enforceLimit }) {
  const hash = crypto.createHash('sha256');
  const headChunks = [];
  let headLen = 0;
  let bytes = 0;
  let exceeded = false;
  const transform = new Transform({
    transform(chunk, _enc, cb) {
      try {
        bytes += chunk.length;
        if (enforceLimit && bytes > hardLimit) {
          // 不再写入磁盘，但继续读空请求，确保客户端能收到明确的 413/507 响应
          exceeded = true;
          cb();
          return;
        }
        hash.update(chunk);
        if (headLen < HEAD_LIMIT) {
          const remaining = HEAD_LIMIT - headLen;
          const piece = chunk.subarray(0, Math.min(remaining, chunk.length));
          headChunks.push(piece);
          headLen += piece.length;
        }
        cb(null, chunk);
      } catch (err) {
        cb(err);
      }
    },
  });
  const out = fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600, flush: true });
  try {
    await pipeline(source, transform, out);
  } catch (err) {
    await removeQuiet(tempPath);
    throw mapStreamError(err);
  }
  return {
    bytes,
    sha256: hash.digest('hex'),
    head: Buffer.concat(headChunks, headLen).subarray(0, HEAD_LIMIT),
    exceeded,
  };
}

/** 解析 multipart/form-data 中的单个文件字段并流式写入临时文件。 */
async function streamMultipart(req, tempPath, { hardLimit, scope }) {
  const filenameFromPart = { value: '' };
  const limit = Math.max(1, Math.floor(hardLimit) + 1);
  return new Promise((resolve, reject) => {
    let bb;
    try {
      bb = busboy({
        headers: req.headers,
        defParamCharset: 'utf8',
        limits: { files: 1, fields: 8, fileSize: limit, parts: 10 },
      });
    } catch {
      reject(new AppError(400, 'INVALID_MULTIPART', '上传表单格式不正确'));
      return;
    }
    let sawFile = false;
    let limitHit = false;
    let failure = null;
    let filePromise = null;
    const fail = (err) => {
      if (!failure) failure = err;
    };

    bb.on('file', (_field, stream, info) => {
      if (sawFile) {
        stream.resume();
        fail(new AppError(400, 'MULTIPLE_FILES', '每次请求只能上传一个文件'));
        return;
      }
      sawFile = true;
      filenameFromPart.value = info.filename || '';
      stream.on('limit', () => {
        limitHit = true;
      });
      filePromise = streamToTemp(stream, tempPath, {
        hardLimit,
        scope,
        enforceLimit: false,
      }).catch((err) => {
        fail(err);
      });
    });
    bb.on('filesLimit', () => fail(new AppError(400, 'MULTIPLE_FILES', '每次请求只能上传一个文件')));
    bb.on('error', () => fail(new AppError(400, 'INVALID_MULTIPART', '上传表单格式不正确')));
    req.on('aborted', () => fail(new AppError(499, 'UPLOAD_ABORTED', '上传已中断')));
    bb.on('close', async () => {
      try {
        if (!sawFile) {
          reject(new AppError(400, 'MISSING_FILE', '请选择要上传的文件'));
          return;
        }
        if (!filePromise) {
          reject(failure || new AppError(400, 'INVALID_MULTIPART', '上传表单格式不正确'));
          return;
        }
        const result = await filePromise;
        if (failure) {
          reject(failure);
          return;
        }
        if (limitHit || result.bytes > hardLimit) {
          reject(scopeError(scope, hardLimit));
          return;
        }
        resolve({ ...result, filename: filenameFromPart.value });
      } catch (err) {
        reject(err);
      }
    });
    req.pipe(bb);
  });
}

function tokenIdOf(params) {
  return typeof params === 'string' ? params : params?.id;
}

export async function handleUploadInfo(ctx, req, res, params) {
  const tokenId = tokenIdOf(params);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const ipHash = hashIp(ctx.db, ip);
  const token = authenticateUploadToken(ctx, req, tokenId);
  const session = ensureUploadSession(ctx, req, res, token, ipHash);
  const settings = getSettings(ctx.db);
  const fresh = ctx.db.prepare('SELECT used_bytes, max_total_size FROM tokens WHERE id = ?').get(token.id);
  const remaining = Math.max(0, Number(fresh.max_total_size) - Number(fresh.used_bytes));
  sendJson(res, 200, {
    mailboxName: token.mailbox_name,
    tokenType: token.type,
    expiresAt: token.expires_at,
    maxFileSize: Number(token.mailbox_max_file_size),
    maxTokenTotal: Number(fresh.max_total_size),
    tokenUsedBytes: Number(fresh.used_bytes),
    tokenRemainingBytes: remaining,
    fileExpireDays: Number(token.mailbox_expire_days),
    blockedExtensions: [...parseBlacklist(settings.extension_blacklist)],
    uploadConcurrency: settings.upload_concurrency,
    oneTime: token.type === 'one_time',
    oneTimeAutoCompleteSeconds: settings.one_time_auto_complete_seconds,
    oneTimeIdleSeconds: settings.one_time_idle_seconds,
    sessionFileCount: Number(session.file_count || 0),
  });
}

export async function handleUpload(ctx, req, res, params) {
  const tokenId = tokenIdOf(params);
  const settingsStart = getSettings(ctx.db);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const ipHash = hashIp(ctx.db, ip);
  // IP 与全局限流先于令牌校验；失败的尝试也计数
  rateLimit(ctx, `ip:${ipHash}`, settingsStart.ip_rate_limit_per_min);
  rateLimit(ctx, 'global:upload', settingsStart.global_rate_limit_per_min);

  const token = authenticateUploadToken(ctx, req, tokenId);
  rateLimit(ctx, `token:${token.id}`, settingsStart.token_rate_limit_per_min);

  const ipHashForSession = ipHash;
  const session = ensureUploadSession(ctx, req, res, token, ipHashForSession);
  const limits = uploadLimits(ctx, token);
  const { settings, tokenRemaining, globalRemaining, maxFileSize, hardLimit, scope } = limits;
  if (hardLimit <= 0) throw scopeError(scope, hardLimit);

  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const isMultipart = contentType.startsWith('multipart/form-data');
  const fileId = uuid();
  const tempPath = tempPathFor(ctx.layout, fileId);
  let rawName = '';
  if (!isMultipart) {
    rawName = String(req.headers['x-file-name'] || '');
    if (!rawName) throw new AppError(400, 'MISSING_FILENAME', '缺少文件名（X-File-Name）');
    try {
      rawName = decodeURIComponent(rawName);
    } catch {
      // 保持原样
    }
    const preName = cleanOriginalName(rawName);
    const preExt = extensionOf(preName);
    if (preExt && parseBlacklist(settings.extension_blacklist).has(preExt)) {
      throw new AppError(415, 'FILE_TYPE_BLOCKED', '不支持上传该类型文件');
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > hardLimit) throw scopeError(scope, hardLimit);
  }

  let activeMarked = false;
  ctx.activeTempPaths.add(tempPath);
  try {
    if (incrementActiveUploads(ctx.db, session.id) !== 1) {
      throw new AppError(410, 'SESSION_EXPIRED', '上传会话已结束，请重新扫描二维码');
    }
    activeMarked = true;

    let streamed;
    if (isMultipart) {
      streamed = await streamMultipart(req, tempPath, { hardLimit, scope });
      rawName = streamed.filename;
    } else {
      streamed = await streamToTemp(req, tempPath, { hardLimit, scope, enforceLimit: true });
      streamed.filename = rawName;
    }
    if (streamed.exceeded) throw scopeError(scope, hardLimit);

    const originalName = cleanOriginalName(streamed.filename || rawName);
    const ext = extensionOf(originalName);
    if (ext && parseBlacklist(settings.extension_blacklist).has(ext)) {
      throw new AppError(415, 'FILE_TYPE_BLOCKED', '不支持上传该类型文件');
    }
    if (streamed.bytes <= 0) throw new AppError(400, 'EMPTY_FILE', '不能上传空文件');
    if (streamed.bytes > maxFileSize) throw new AppError(413, 'FILE_TOO_LARGE', '文件超过单文件大小上限');

    const mime = detectMime(streamed.head, originalName);
    if (BLOCKED_MIME_TYPES.has(mime)) {
      throw new AppError(415, 'FILE_TYPE_BLOCKED', '文件内容属于被禁止的可执行或主动内容类型');
    }
    const category = classifyLocal(mime, originalName);
    const storedName = storedNameFor(fileId, ext);

    const finalized = await ctx.storageMutex.run(() =>
      finalizeUpload(ctx, {
        fileId,
        mailboxId: token.mailbox_id,
        tokenId: token.id,
        sessionId: session.id,
        tempPath,
        originalName,
        storedName,
        size: streamed.bytes,
        mime,
        sha256: streamed.sha256,
        category,
      }),
    );

    const file = finalized.file;
    const sessionAfter = ctx.db.prepare('SELECT file_count FROM upload_sessions WHERE id = ?').get(session.id);
    sendJson(res, 201, {
      file: {
        id: file.id,
        originalName: file.original_name,
        size: Number(file.size),
        mime: file.mime,
        category: file.category,
        createdAt: file.created_at,
        expireAt: file.expire_at,
      },
      tokenRemainingBytes: finalized.tokenRemainingBytes,
      oneTime: token.type === 'one_time',
      sessionFileCount: Number(sessionAfter?.file_count || 0),
    });
  } catch (err) {
    await removeQuiet(tempPath);
    throw err;
  } finally {
    ctx.activeTempPaths.delete(tempPath);
    if (activeMarked) {
      try {
        decrementActiveUploads(ctx.db, session.id);
      } catch (err) {
        console.error('[warn] 更新上传会话失败:', err.message);
      }
    }
  }
}

export async function handleUploadComplete(ctx, req, res, params) {
  const tokenId = tokenIdOf(params);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const ipHash = hashIp(ctx.db, ip);
  const token = getTokenWithMailbox(ctx.db, tokenId);
  if (!token) throw new AppError(404, 'TOKEN_INVALID', '二维码无效');
  const secret = req.headers['x-upload-token'];
  if (typeof secret !== 'string' || !verifyTokenSecret(ctx.db, token, secret)) {
    throw new AppError(404, 'TOKEN_INVALID', '二维码无效');
  }
  const currentStatus = effectiveTokenStatus(token);
  if (currentStatus !== 'active') {
    // 幂等：已失效/已使用/已撤销时直接告知当前状态
    sendJson(res, 200, { ended: true, tokenStatus: currentStatus });
    return;
  }
  const session = findSessionForUpload(ctx, req, token);
  let status = currentStatus;
  if (session) {
    status = completeUploadSession(ctx, req, res, token, session.id, ipHash);
  }
  sendJson(res, 200, { ended: true, tokenStatus: status });
}

export const __test__ = { streamToTemp, uploadLimits, scopeError, CATEGORIES, transaction, nowIso, fsp };
