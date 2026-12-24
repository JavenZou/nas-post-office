import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import QRCode from 'qrcode';
import {
  AppError,
  addDaysIso,
  addSecondsIso,
  escapeLike,
  getClientIp,
  nowIso,
  parseBoolean,
  randomToken,
  readJsonBody,
  sendJson,
  timingSafeEqualString,
  uuid,
} from './util.js';
import {
  createAdminSession,
  verifyPassword,
  checkPasswordPolicy,
  clearAdminCookie,
  setAdminCookie,
  revokeAdminSession,
} from './security.js';
import {
  getSettings,
  hashIp,
  hashTokenSecret,
  deriveTokenSecret,
  writeAudit,
  getAdminUser,
  createOrUpdateAdmin,
  updateSettings,
  transaction,
} from './db.js';
import {
  getTokenWithMailbox,
  publicBaseUrlFor,
  tokenLink,
  effectiveTokenStatus,
  recoverTokenSecret,
} from './tokens.js';
import {
  getUsedBytes,
  normalizeTargetDir,
  safeEnsureMailboxDir,
  listStorageRoots,
  resolveStorageRoot,
  browseStorageDirs,
  publicRoot,
  PRIMARY_ROOT_ID,
  rootDisplayName,
} from './storage.js';
import {
  getFileRow,
  physicalPathOf,
  recycleFile,
  restoreFile,
  purgeFile,
  updateFileMeta,
} from './files.js';

const APP_VERSION = '0.1.0';

function intField(value, name, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new AppError(400, 'VALIDATION_ERROR', `${name} 必须是 ${min}–${max} 之间的整数`);
  }
  return n;
}

function cleanName(value, fieldName, max = 80) {
  if (typeof value !== 'string') throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} 必须是字符串`);
  const name = value.trim();
  if (!name) throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} 不能为空`);
  if (name.length > max) throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} 不能超过 ${max} 个字符`);
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} 包含非法字符`);
  return name;
}

function pickField(body, ...names) {
  for (const name of names) {
    if (body[name] !== undefined) return body[name];
  }
  return undefined;
}

function serializeMailbox(row) {
  return {
    id: row.id,
    name: row.name,
    rootId: row.root_id || PRIMARY_ROOT_ID,
    rootName: rootDisplayName(row.root_id || PRIMARY_ROOT_ID),
    targetDir: row.target_dir,
    maxFileSize: Number(row.max_file_size),
    maxTokenTotal: Number(row.max_token_total),
    defaultExpireDays: Number(row.default_expire_days),
    oneTimeEnabled: !!row.one_time_enabled,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    fileCount: Number(row.file_count || 0),
    recycleCount: Number(row.recycle_count || 0),
    activeTokenCount: Number(row.active_token_count || 0),
  };
}

function serializeToken(db, row, now = nowIso()) {
  const status = effectiveTokenStatus(row, now);
  let inUse = false;
  if (status === 'active') {
    inUse = !!db
      .prepare("SELECT 1 AS x FROM upload_sessions WHERE token_id = ? AND status = 'open' AND file_count > 0 LIMIT 1")
      .get(row.id);
  }
  const displayStatus = status === 'active' ? (inUse ? 'in_use' : 'unused') : status;
  return {
    id: row.id,
    mailboxId: row.mailbox_id,
    mailboxName: row.mailbox_name,
    type: row.type,
    label: row.label,
    status,
    displayStatus,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    usedAt: row.used_at,
    revokedAt: row.revoked_at,
    maxTotalSize: Number(row.max_total_size),
    usedBytes: Number(row.used_bytes),
    secretReplayable: !!recoverTokenSecret(db, row),
  };
}

function serializeFile(row) {
  return {
    id: row.id,
    mailboxId: row.mailbox_id,
    mailboxName: row.mailbox_name,
    rootId: row.root_id || PRIMARY_ROOT_ID,
    rootName: rootDisplayName(row.root_id || PRIMARY_ROOT_ID),
    originalName: row.original_name,
    size: Number(row.size),
    mime: row.mime,
    sha256: row.sha256,
    category: row.category,
    status: row.status,
    expireAt: row.expire_at,
    recycledAt: row.recycled_at,
    purgeAt: row.purge_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getMailbox(ctx, id) {
  const row = ctx.db.prepare('SELECT * FROM mailboxes WHERE id = ?').get(id);
  if (!row) throw new AppError(404, 'MAILBOX_NOT_FOUND', '投递箱不存在');
  return row;
}

// ---------------------------------------------------------------------------
// 初始化 / 登录 / 登出
// ---------------------------------------------------------------------------

export async function handleAdminStatus(ctx, req, res) {
  const user = getAdminUser(ctx.db);
  const session = ctx.authenticateAdmin(req);
  sendJson(res, 200, {
    setupRequired: !user,
    authenticated: !!session,
    version: APP_VERSION,
    csrfToken: session?.csrf_token || null,
  });
}

export async function handleAdminSetup(ctx, req, res) {
  if (getAdminUser(ctx.db)) throw new AppError(409, 'ALREADY_INITIALIZED', '管理员已初始化，请直接登录');
  const body = await readJsonBody(req);
  const code = String(pickField(body, 'setupCode', 'setup_code') || '');
  const password = body.password;
  if (!ctx.setupCode || !timingSafeEqualString(code, ctx.setupCode)) {
    throw new AppError(403, 'INVALID_SETUP_CODE', '安装码不正确，请查看服务启动日志');
  }
  checkPasswordPolicy(password);
  createOrUpdateAdmin(ctx.db, password);
  ctx.setupCode = null;
  const settings = getSettings(ctx.db);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const session = createAdminSession(ctx.db, hashIp(ctx.db, ip), settings.admin_session_hours, ctx.secureCookies(req));
  setAdminCookie(res, session.cookie);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'admin.setup',
    target: 'admin',
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { ok: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
}

export async function handleAdminLogin(ctx, req, res) {
  const user = getAdminUser(ctx.db);
  if (!user) throw new AppError(409, 'SETUP_REQUIRED', '请先完成管理员初始化');
  const body = await readJsonBody(req);
  const password = body.password;
  if (typeof password !== 'string' || !verifyPassword(password, user)) {
    const ip = getClientIp(req, ctx.config.trustProxy);
    writeAudit(ctx.db, {
      actor: 'anonymous',
      action: 'admin.login_failed',
      target: 'admin',
      ipHash: hashIp(ctx.db, ip),
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', '管理员口令不正确');
  }
  const settings = getSettings(ctx.db);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const session = createAdminSession(ctx.db, hashIp(ctx.db, ip), settings.admin_session_hours, ctx.secureCookies(req));
  setAdminCookie(res, session.cookie);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'admin.login',
    target: 'admin',
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { ok: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
}

export async function handleAdminLogout(ctx, req, res, _params, session) {
  revokeAdminSession(ctx.db, session.id);
  setAdminCookie(res, clearAdminCookie(ctx.secureCookies(req)));
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'admin.logout',
    target: 'admin',
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { ok: true });
}

export async function handleAdminMe(ctx, req, res, _params, session) {
  const settings = getSettings(ctx.db);
  sendJson(res, 200, {
    authenticated: true,
    csrfToken: session.csrf_token,
    version: APP_VERSION,
    runtime: {
      sharedRoot: ctx.layout.root,
      dataDir: ctx.config.dataDir,
      publicBaseUrl: settings.public_base_url,
      trustProxy: !!ctx.config.trustProxy,
      node: process.version,
      appBuild: ctx.config.appBuild || '',
      databaseEncrypted: true,
    },
  });
}

export async function handleAdminPassword(ctx, req, res, _params, session) {
  const body = await readJsonBody(req);
  const user = getAdminUser(ctx.db);
  if (!user || typeof body.currentPassword !== 'string' || !verifyPassword(body.currentPassword, user)) {
    throw new AppError(401, 'INVALID_CURRENT_PASSWORD', '当前口令不正确');
  }
  checkPasswordPolicy(body.newPassword);
  createOrUpdateAdmin(ctx.db, body.newPassword);
  ctx.db.prepare('DELETE FROM admin_sessions').run();
  setAdminCookie(res, clearAdminCookie(ctx.secureCookies(req)));
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'admin.password_change',
    target: 'admin',
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { ok: true, reauthRequired: true });
}

// ---------------------------------------------------------------------------
// 投递箱
// ---------------------------------------------------------------------------

const MAILBOX_LIST_SQL = `
  SELECT m.*,
    (SELECT COUNT(*) FROM files f WHERE f.mailbox_id = m.id AND f.status = 'active') AS file_count,
    (SELECT COUNT(*) FROM files f WHERE f.mailbox_id = m.id AND f.status = 'recycled') AS recycle_count,
    (SELECT COUNT(*) FROM tokens t WHERE t.mailbox_id = m.id AND t.status = 'active' AND t.expires_at > ?) AS active_token_count
  FROM mailboxes m`;
const MAILBOX_LIST_WHERE = ' WHERE m.id = ?';

export async function handleMailboxList(ctx, req, res) {
  const now = nowIso();
  const rows = ctx.db.prepare(`${MAILBOX_LIST_SQL} ORDER BY m.created_at DESC`).all(now);
  sendJson(res, 200, { mailboxes: rows.map(serializeMailbox) });
}

export async function handleMailboxGet(ctx, req, res, params) {
  const row = ctx.db.prepare(`${MAILBOX_LIST_SQL}${MAILBOX_LIST_WHERE}`).get(nowIso(), params.id);
  if (!row) throw new AppError(404, 'MAILBOX_NOT_FOUND', '投递箱不存在');
  sendJson(res, 200, { mailbox: serializeMailbox(row) });
}

function readMailboxInput(body, settings, existing = null) {
  const name = body.name !== undefined ? cleanName(body.name, '投递箱名称', 80) : existing?.name;
  if (!name) throw new AppError(400, 'VALIDATION_ERROR', '请填写投递箱名称');

  let targetDir = existing?.target_dir;
  const targetInput = pickField(body, 'targetDir', 'target_dir');
  if (targetInput !== undefined) targetDir = normalizeTargetDir(targetInput);
  if (!targetDir) throw new AppError(400, 'VALIDATION_ERROR', '请填写目标目录');

  let rootId = existing?.root_id || PRIMARY_ROOT_ID;
  const rootInput = pickField(body, 'rootId', 'root_id');
  if (rootInput !== undefined && rootInput !== null && rootInput !== '') {
    if (typeof rootInput !== 'string') throw new AppError(400, 'VALIDATION_ERROR', '共享文件夹标识必须是字符串');
    rootId = rootInput;
  }

  const maxFileSize =
    body.maxFileSize !== undefined || body.max_file_size !== undefined
      ? intField(pickField(body, 'maxFileSize', 'max_file_size'), '单文件上限', 1024, 100 * 1024 ** 3)
      : existing?.max_file_size ?? settings.default_max_file_size;
  const maxTokenTotal =
    body.maxTokenTotal !== undefined || body.max_token_total !== undefined
      ? intField(pickField(body, 'maxTokenTotal', 'max_token_total'), '单令牌累计上限', 1024, 100 * 1024 ** 3)
      : existing?.max_token_total ?? settings.default_max_token_total;
  const defaultExpireDays =
    body.defaultExpireDays !== undefined || body.default_expire_days !== undefined
      ? intField(pickField(body, 'defaultExpireDays', 'default_expire_days'), '默认文件有效期', 1, 3650)
      : existing?.default_expire_days ?? settings.default_file_expire_days;

  let oneTimeEnabled = existing ? !!existing.one_time_enabled : true;
  const oneTimeInput = pickField(body, 'oneTimeEnabled', 'one_time_enabled');
  if (oneTimeInput !== undefined) oneTimeEnabled = parseBoolean(oneTimeInput);

  let status = existing?.status || 'active';
  if (body.status !== undefined) {
    if (!['active', 'disabled'].includes(body.status)) {
      throw new AppError(400, 'VALIDATION_ERROR', '投递箱状态只能是 active 或 disabled');
    }
    status = body.status;
  }
  return { name, rootId, targetDir, maxFileSize, maxTokenTotal, defaultExpireDays, oneTimeEnabled, status };
}

export async function handleMailboxCreate(ctx, req, res, _params, session) {
  const body = await readJsonBody(req);
  const settings = getSettings(ctx.db);
  const input = readMailboxInput(body, settings);
  const root = await resolveStorageRoot(ctx, input.rootId);
  await safeEnsureMailboxDir({ root: root.path }, input.targetDir);
  const id = uuid();
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO mailboxes
       (id, name, root_id, target_dir, max_file_size, max_token_total, default_expire_days, one_time_enabled, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.name,
      input.rootId,
      input.targetDir,
      input.maxFileSize,
      input.maxTokenTotal,
      input.defaultExpireDays,
      input.oneTimeEnabled ? 1 : 0,
      input.status,
      now,
      now,
    );
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'mailbox.create',
    target: id,
    detail: { name: input.name, rootId: input.rootId, targetDir: input.targetDir },
    ipHash: hashIp(ctx.db, ip),
  });
  const row = ctx.db.prepare(`${MAILBOX_LIST_SQL}${MAILBOX_LIST_WHERE}`).get(now, id);
  sendJson(res, 201, { mailbox: serializeMailbox(row) });
}

export async function handleMailboxUpdate(ctx, req, res, params, session) {
  const existing = getMailbox(ctx, params.id);
  const body = await readJsonBody(req);
  const settings = getSettings(ctx.db);
  const input = readMailboxInput(body, settings, existing);
  if (input.rootId !== existing.root_id || input.targetDir !== existing.target_dir) {
    const root = await resolveStorageRoot(ctx, input.rootId);
    await safeEnsureMailboxDir({ root: root.path }, input.targetDir);
  }
  const now = nowIso();
  ctx.db
    .prepare(
      `UPDATE mailboxes SET name = ?, root_id = ?, target_dir = ?, max_file_size = ?, max_token_total = ?,
       default_expire_days = ?, one_time_enabled = ?, status = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      input.name,
      input.rootId,
      input.targetDir,
      input.maxFileSize,
      input.maxTokenTotal,
      input.defaultExpireDays,
      input.oneTimeEnabled ? 1 : 0,
      input.status,
      now,
      params.id,
    );
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'mailbox.update',
    target: params.id,
    detail: {
      name: input.name,
      status: input.status,
      rootId: input.rootId,
      targetDir: input.targetDir,
      maxFileSize: input.maxFileSize,
      maxTokenTotal: input.maxTokenTotal,
      defaultExpireDays: input.defaultExpireDays,
      oneTimeEnabled: input.oneTimeEnabled,
    },
    ipHash: hashIp(ctx.db, ip),
  });
  const row = ctx.db.prepare(`${MAILBOX_LIST_SQL}${MAILBOX_LIST_WHERE}`).get(now, params.id);
  sendJson(res, 200, { mailbox: serializeMailbox(row) });
}

export async function handleMailboxDelete(ctx, req, res, params, session) {
  const mailbox = getMailbox(ctx, params.id);
  const nonDeleted = ctx.db
    .prepare("SELECT COUNT(*) AS c FROM files WHERE mailbox_id = ? AND status <> 'deleted'")
    .get(mailbox.id).c;
  if (Number(nonDeleted) > 0) {
    throw new AppError(409, 'MAILBOX_NOT_EMPTY', '投递箱内仍有文件（含回收站），请先彻底删除或转移文件后再删除投递箱');
  }
  transaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM files WHERE mailbox_id = ? AND status = 'deleted'").run(mailbox.id);
    ctx.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(mailbox.id);
  });
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'mailbox.delete',
    target: mailbox.id,
    detail: { name: mailbox.name, targetDir: mailbox.target_dir },
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------------------
// 令牌与二维码
// ---------------------------------------------------------------------------

export async function handleTokenList(ctx, req, res) {
  const url = new URL(req.url, 'http://localhost');
  const mailboxId = url.searchParams.get('mailboxId');
  const now = nowIso();
  const rows = mailboxId
    ? ctx.db
        .prepare(
          `SELECT t.*, m.name AS mailbox_name FROM tokens t JOIN mailboxes m ON m.id = t.mailbox_id
           WHERE t.mailbox_id = ? ORDER BY t.created_at DESC`,
        )
        .all(mailboxId)
    : ctx.db
        .prepare(
          `SELECT t.*, m.name AS mailbox_name FROM tokens t JOIN mailboxes m ON m.id = t.mailbox_id
           ORDER BY t.created_at DESC LIMIT 500`,
        )
        .all();
  sendJson(res, 200, { tokens: rows.map((r) => serializeToken(ctx.db, r, now)) });
}

export async function handleTokenCreate(ctx, req, res, _params, session) {
  const body = await readJsonBody(req);
  const mailboxId = pickField(body, 'mailboxId', 'mailbox_id');
  if (typeof mailboxId !== 'string' || !mailboxId) throw new AppError(400, 'VALIDATION_ERROR', '请选择投递箱');
  const mailbox = getMailbox(ctx, mailboxId);
  if (mailbox.status !== 'active') throw new AppError(409, 'MAILBOX_DISABLED', '投递箱已停用，无法生成二维码');
  const type = body.type === 'one_time' || body.type === 'oneTime' ? 'one_time' : body.type === 'normal' ? 'normal' : null;
  if (!type) throw new AppError(400, 'VALIDATION_ERROR', '二维码类型不合法');
  if (type === 'one_time' && !mailbox.one_time_enabled) {
    throw new AppError(400, 'ONE_TIME_DISABLED', '该投递箱未开启一次性二维码');
  }
  const settings = getSettings(ctx.db);
  const ttlSeconds =
    body.ttlSeconds !== undefined || body.ttl_seconds !== undefined
      ? intField(pickField(body, 'ttlSeconds', 'ttl_seconds'), '令牌有效期（秒）', 600, 7200)
      : Number(settings.default_token_ttl_seconds);
  const label =
    body.label !== undefined && body.label !== null && body.label !== ''
      ? cleanName(String(body.label), '二维码备注', 80)
      : null;
  const now = nowIso();
  const expiresAt = addSecondsIso(ttlSeconds);
  const id = uuid();
  const secret = deriveTokenSecret(ctx.db, id);
  const tokenHash = hashTokenSecret(ctx.db, secret);
  ctx.db
    .prepare(
      `INSERT INTO tokens
       (id, token_hash, mailbox_id, type, label, expires_at, max_total_size, used_bytes, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?)`,
    )
    .run(id, tokenHash, mailboxId, type, label, expiresAt, mailbox.max_token_total, now);
  const row = getTokenWithMailbox(ctx.db, id);
  let link;
  try {
    link = tokenLink(ctx, req, settings, id, secret);
  } catch (err) {
    ctx.db.prepare('DELETE FROM tokens WHERE id = ?').run(id);
    throw err;
  }
  const base = publicBaseUrlFor(ctx, req, settings);
  const warnings = [];
  if (!settings.public_base_url) {
    warnings.push(
      `尚未在设置中填写“上传链接主机地址”，当前二维码使用自动地址 ${base} 生成；如果手机无法访问，请填写 NAS 直连地址或 HTTPS 域名后重新生成。`,
    );
  }
  if (!base.startsWith('https://')) {
    warnings.push('当前上传链接不是 HTTPS，建议在生产环境配置反向代理 HTTPS 后再生成投递二维码。');
  }
  let qrSvg;
  try {
    qrSvg = await QRCode.toString(link, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 512,
      color: { dark: '#1d2a24', light: '#ffffff' },
    });
  } catch (err) {
    ctx.db.prepare('DELETE FROM tokens WHERE id = ?').run(id);
    throw err;
  }
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'token.create',
    target: id,
    detail: { mailboxId, type, ttlSeconds, expiresAt },
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 201, {
    token: serializeToken(ctx.db, row, now),
    link,
    qrSvg,
    qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}`,
    baseUrl: base,
    warnings,
  });
}

export async function handleTokenQr(ctx, req, res, params) {
  const token = getTokenWithMailbox(ctx.db, params.id);
  if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', '二维码不存在');
  const secret = recoverTokenSecret(ctx.db, token);
  if (!secret) {
    throw new AppError(
      409,
      'TOKEN_SECRET_UNAVAILABLE',
      '这张二维码生成于旧版本，未保存可恢复密钥，无法再次展示；请撤销后重新生成。',
    );
  }
  const settings = getSettings(ctx.db);
  const link = tokenLink(ctx, req, settings, token.id, secret);
  const base = publicBaseUrlFor(ctx, req, settings);
  const now = nowIso();
  const status = effectiveTokenStatus(token, now);
  const statusLabels = { revoked: '已撤销', used: '已使用', expired: '已过期' };
  const warnings = [];
  if (status !== 'active') {
    warnings.push(`该二维码当前状态为“${statusLabels[status] || status}”，扫码将无法上传；如需继续使用，请生成新的二维码。`);
  }
  if (token.mailbox_status !== 'active') {
    warnings.push('该二维码所属投递箱已停用，扫码将无法上传。');
  }
  if (!settings.public_base_url) {
    warnings.push(
      `尚未在设置中填写“上传链接主机地址”，当前二维码使用自动地址 ${base} 生成；如果手机无法访问，请填写 NAS 直连地址或 HTTPS 域名后重新生成。`,
    );
  }
  if (!base.startsWith('https://')) {
    warnings.push('当前上传链接不是 HTTPS，建议在生产环境配置反向代理 HTTPS。');
  }
  const qrSvg = await QRCode.toString(link, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 512,
    color: { dark: '#1d2a24', light: '#ffffff' },
  });
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'token.reveal',
    target: token.id,
    detail: { mailboxId: token.mailbox_id, type: token.type, status },
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, {
    token: serializeToken(ctx.db, token, now),
    link,
    qrSvg,
    qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}`,
    baseUrl: base,
    warnings,
    replayed: true,
  });
}

export async function handleTokenRevoke(ctx, req, res, params, session) {
  const token = getTokenWithMailbox(ctx.db, params.id);
  if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', '二维码不存在');
  const status = effectiveTokenStatus(token);
  if (status === 'revoked') {
    sendJson(res, 200, { token: serializeToken(ctx.db, token), revoked: true });
    return;
  }
  if (status !== 'active') {
    throw new AppError(409, 'TOKEN_NOT_ACTIVE', '只有有效中的二维码可以撤销');
  }
  const now = nowIso();
  transaction(ctx.db, () => {
    ctx.db.prepare("UPDATE tokens SET status = 'revoked', revoked_at = ? WHERE id = ? AND status = 'active'").run(now, token.id);
    ctx.db
      .prepare("UPDATE upload_sessions SET status = 'ended', ended_at = ?, last_activity_at = ? WHERE token_id = ? AND status = 'open'")
      .run(now, now, token.id);
  });
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'token.revoke',
    target: token.id,
    detail: { mailboxId: token.mailbox_id },
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { token: serializeToken(ctx.db, getTokenWithMailbox(ctx.db, token.id)), revoked: true });
}

// ---------------------------------------------------------------------------
// 文件
// ---------------------------------------------------------------------------

export async function handleFilesList(ctx, req, res) {
  const url = new URL(req.url, 'http://localhost');
  const mailboxId = url.searchParams.get('mailboxId');
  const status = url.searchParams.get('status') || 'active';
  const category = url.searchParams.get('type') || url.searchParams.get('category');
  const search = (url.searchParams.get('search') || '').trim();
  const fromRaw = url.searchParams.get('from');
  const toRaw = url.searchParams.get('to');
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20));
  const where = [];
  const params = [];
  if (mailboxId) {
    where.push('f.mailbox_id = ?');
    params.push(mailboxId);
  }
  if (status !== 'all') {
    if (!['active', 'recycled', 'deleted', 'staging'].includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', '文件状态筛选不合法');
    }
    where.push('f.status = ?');
    params.push(status);
  }
  if (category) {
    if (!['image', 'video', 'document', 'other'].includes(category)) {
      throw new AppError(400, 'VALIDATION_ERROR', '文件类型筛选不合法');
    }
    where.push('f.category = ?');
    params.push(category);
  }
  if (search) {
    where.push("f.original_name LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(search)}%`);
  }
  if (fromRaw) {
    const t = Date.parse(fromRaw);
    if (!Number.isFinite(t)) throw new AppError(400, 'VALIDATION_ERROR', '起始时间不合法');
    where.push('f.created_at >= ?');
    params.push(new Date(t).toISOString());
  }
  if (toRaw) {
    const t = Date.parse(toRaw);
    if (!Number.isFinite(t)) throw new AppError(400, 'VALIDATION_ERROR', '结束时间不合法');
    where.push('f.created_at <= ?');
    params.push(new Date(t).toISOString());
  }
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = Number(
    ctx.db.prepare(`SELECT COUNT(*) AS c FROM files f JOIN mailboxes m ON m.id = f.mailbox_id${whereSql}`).get(...params).c,
  );
  const rows = ctx.db
    .prepare(
      `SELECT f.*, m.name AS mailbox_name FROM files f JOIN mailboxes m ON m.id = f.mailbox_id
       ${whereSql} ORDER BY f.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  sendJson(res, 200, {
    files: rows.map(serializeFile),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
}

export async function handleFileDownload(ctx, req, res, params, session) {
  const file = getFileRow(ctx, params.id);
  if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
  if (file.status === 'deleted') throw new AppError(404, 'FILE_DELETED', '文件已删除');
  let abs;
  try {
    abs = await physicalPathOf(ctx, file);
  } catch {
    abs = null;
  }
  if (!abs) throw new AppError(404, 'FILE_MISSING', '文件不存在或已被移动');
  let st;
  try {
    st = await fsp.stat(abs);
  } catch {
    throw new AppError(404, 'FILE_MISSING', '文件不存在或已被移动');
  }
  if (!st.isFile()) throw new AppError(404, 'FILE_MISSING', '文件不存在或已被移动');
  const ip = getClientIp(req, ctx.config.trustProxy);
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'file.download',
    target: file.id,
    detail: { mailboxId: file.mailbox_id, originalName: file.original_name },
    ipHash: hashIp(ctx.db, ip),
  });
  const safeAscii = 'file';
  const encoded = encodeURIComponent(file.original_name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', st.size);
  res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`);
  res.setHeader('Cache-Control', 'no-store');
  try {
    await pipeline(fs.createReadStream(abs), res);
  } catch {
    if (!res.writableEnded) res.destroy();
  }
}

export async function handleFilePatch(ctx, req, res, params, session) {
  const body = await readJsonBody(req);
  const ip = getClientIp(req, ctx.config.trustProxy);
  const file = await updateFileMeta(
    ctx,
    params.id,
    { category: body.category, expireAt: pickField(body, 'expireAt', 'expire_at') },
    { actor: 'admin', ipHash: hashIp(ctx.db, ip) },
  );
  const row = ctx.db
    .prepare('SELECT f.*, m.name AS mailbox_name FROM files f JOIN mailboxes m ON m.id = f.mailbox_id WHERE f.id = ?')
    .get(file.id);
  sendJson(res, 200, { file: serializeFile(row) });
}

export async function handleFileDelete(ctx, req, res, params, session) {
  const url = new URL(req.url, 'http://localhost');
  const permanent = ['1', 'true', 'yes'].includes(String(url.searchParams.get('permanent') || '').toLowerCase());
  const ip = getClientIp(req, ctx.config.trustProxy);
  const ipHash = hashIp(ctx.db, ip);
  if (permanent) {
    const file = await purgeFile(ctx, params.id, { actor: 'admin', ipHash, allowActive: true });
    sendJson(res, 200, { file: serializeFile(getFileWithMailbox(ctx, file.id)), permanent: true });
    return;
  }
  const file = getFileRow(ctx, params.id);
  if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
  if (file.status === 'active') {
    const updated = await recycleFile(ctx, file.id, { actor: 'admin', ipHash });
    sendJson(res, 200, { file: serializeFile(getFileWithMailbox(ctx, updated.id)), permanent: false });
    return;
  }
  if (file.status === 'recycled') {
    throw new AppError(409, 'FILE_RECYCLED', '文件已在回收站，如需彻底删除请使用 permanent=1');
  }
  if (file.status === 'deleted') {
    throw new AppError(409, 'FILE_DELETED', '文件已删除');
  }
  throw new AppError(409, 'FILE_BUSY', '文件当前不可删除');
}

function getFileWithMailbox(ctx, id) {
  const row = ctx.db
    .prepare('SELECT f.*, m.name AS mailbox_name FROM files f JOIN mailboxes m ON m.id = f.mailbox_id WHERE f.id = ?')
    .get(id);
  if (!row) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
  return row;
}

export async function handleFileAction(ctx, req, res, params, session) {
  const action = params.action;
  const ip = getClientIp(req, ctx.config.trustProxy);
  const ipHash = hashIp(ctx.db, ip);
  let file;
  if (action === 'recycle') {
    file = await recycleFile(ctx, params.id, { actor: 'admin', ipHash });
    sendJson(res, 200, { file: serializeFile(getFileWithMailbox(ctx, file.id)) });
    return;
  }
  if (action === 'restore') {
    file = await restoreFile(ctx, params.id, { actor: 'admin', ipHash });
    sendJson(res, 200, { file: serializeFile(getFileWithMailbox(ctx, file.id)) });
    return;
  }
  if (action === 'purge') {
    file = await purgeFile(ctx, params.id, { actor: 'admin', ipHash, allowActive: false });
    sendJson(res, 200, { file: serializeFile(getFileWithMailbox(ctx, file.id)) });
    return;
  }
  throw new AppError(404, 'ACTION_NOT_FOUND', '不支持的文件操作');
}

export async function handleFileBatch(ctx, req, res, session) {
  const body = await readJsonBody(req);
  const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : [];
  if (!ids.length || ids.length > 200) throw new AppError(400, 'VALIDATION_ERROR', '请选择 1–200 个文件');
  const action = body.action;
  if (!['recycle', 'restore', 'purge'].includes(action)) {
    throw new AppError(400, 'VALIDATION_ERROR', '批量操作不合法');
  }
  const ipHash = hashIp(ctx.db, getClientIp(req, ctx.config.trustProxy));
  const results = [];
  for (const id of ids) {
    try {
      if (action === 'recycle') await recycleFile(ctx, id, { actor: 'admin', ipHash });
      else if (action === 'restore') await restoreFile(ctx, id, { actor: 'admin', ipHash });
      else await purgeFile(ctx, id, { actor: 'admin', ipHash, allowActive: false });
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, error: { code: err.code || 'ERROR', message: err.expose === false ? '操作失败' : err.message } });
    }
  }
  sendJson(res, 200, {
    results,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  });
}

// ---------------------------------------------------------------------------
// 设置、统计、日志
// ---------------------------------------------------------------------------

export async function handleSettingsGet(ctx, req, res) {
  const settings = getSettings(ctx.db);
  sendJson(res, 200, {
    settings,
    runtime: {
      sharedRoot: ctx.layout.root,
      dataDir: ctx.config.dataDir,
      trustProxy: !!ctx.config.trustProxy,
      version: APP_VERSION,
      appBuild: ctx.config.appBuild || '',
      databaseEncrypted: true,
    },
  });
}

export async function handleSettingsUpdate(ctx, req, res, _params, session) {
  const body = await readJsonBody(req);
  const ip = getClientIp(req, ctx.config.trustProxy);
  let settings;
  try {
    settings = getSettings(ctx.db);
    const patch = {};
    if (body.settings && typeof body.settings === 'object') Object.assign(patch, body.settings);
    for (const key of Object.keys(body)) {
      if (key !== 'settings') patch[key] = body[key];
    }
    const changed = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) changed[key] = value;
    }
    settings = updateSettings(ctx.db, changed);
  } catch (err) {
    if (err.code === 'UNKNOWN_SETTING') throw new AppError(400, 'VALIDATION_ERROR', err.message);
    throw new AppError(400, 'VALIDATION_ERROR', err.message);
  }
  writeAudit(ctx.db, {
    actor: 'admin',
    action: 'settings.update',
    target: 'settings',
    detail: { keys: Object.keys(body.settings || body) },
    ipHash: hashIp(ctx.db, ip),
  });
  sendJson(res, 200, { settings });
}

export async function handleStorageRoots(ctx, req, res) {
  const roots = await listStorageRoots(ctx);
  sendJson(res, 200, { roots: roots.map(publicRoot) });
}

export async function handleStorageDirs(ctx, req, res) {
  const url = new URL(req.url, 'http://localhost');
  const rootId = url.searchParams.get('root') || PRIMARY_ROOT_ID;
  const relPath = url.searchParams.get('path') || '';
  const result = await browseStorageDirs(ctx, rootId, relPath);
  sendJson(res, 200, result);
}

export async function handleAuditList(ctx, req, res) {
  const url = new URL(req.url, 'http://localhost');
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '50', 10) || 50));
  const action = url.searchParams.get('action');
  const where = [];
  const params = [];
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = Number(ctx.db.prepare(`SELECT COUNT(*) AS c FROM audit_logs${whereSql}`).get(...params).c);
  const rows = ctx.db
    .prepare(`SELECT * FROM audit_logs${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  sendJson(res, 200, {
    logs: rows.map((r) => ({
      id: r.id,
      actor: r.actor,
      action: r.action,
      target: r.target,
      detail: r.detail ? JSON.parse(r.detail) : null,
      ipHash: r.ip_hash,
      createdAt: r.created_at,
    })),
    page,
    pageSize,
    total,
  });
}

export async function handleStats(ctx, req, res) {
  const db = ctx.db;
  const settings = getSettings(db);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const todayStart = start.toISOString();
  const todayUploads = Number(db.prepare('SELECT COUNT(*) AS c FROM files WHERE created_at >= ?').get(todayStart).c);
  const activeFiles = Number(db.prepare("SELECT COUNT(*) AS c FROM files WHERE status = 'active'").get().c);
  const recycledFiles = Number(db.prepare("SELECT COUNT(*) AS c FROM files WHERE status = 'recycled'").get().c);
  const activeMailboxes = Number(db.prepare("SELECT COUNT(*) AS c FROM mailboxes WHERE status = 'active'").get().c);
  const totalMailboxes = Number(db.prepare('SELECT COUNT(*) AS c FROM mailboxes').get().c);
  const totalTokens = Number(db.prepare("SELECT COUNT(*) AS c FROM tokens WHERE status = 'active' AND expires_at > ?").get(nowIso()).c);
  const usedBytes = getUsedBytes(db);
  let disk = null;
  try {
    const st = await fsp.statfs(ctx.layout.root);
    disk = { freeBytes: Number(st.bavail) * Number(st.bsize), totalBytes: Number(st.blocks) * Number(st.bsize) };
  } catch {
    disk = null;
  }
  sendJson(res, 200, {
    stats: {
      todayUploads,
      activeFiles,
      recycledFiles,
      activeMailboxes,
      totalMailboxes,
      activeTokens: totalTokens,
      usedBytes,
      globalQuotaBytes: Number(settings.global_quota_bytes),
      disk,
    },
  });
}

export const __adminTest__ = { serializeToken, serializeFile, cleanName };
