import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, addDaysIso, nowIso } from './util.js';
import { getSettings, writeAudit } from './db.js';
import {
  moveFile,
  pathExists,
  recyclePath,
  removeQuiet,
  resolveActivePath,
  safeEnsureMailboxDir,
  resolveStorageRoot,
  PRIMARY_ROOT_ID,
} from './storage.js';
import { cleanupUploadSessions } from './tokens.js';
import { cleanupAdminSessions } from './security.js';

export function getFileRow(ctx, fileId) {
  return ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) || null;
}

/** 取文件物理路径；recycled 在回收站，active 在收件箱目录。 */
export async function physicalPathOf(ctx, file) {
  if (file.status === 'active' || file.status === 'staging') {
    const root = await resolveStorageRoot(ctx, file.root_id || PRIMARY_ROOT_ID);
    return resolveActivePath({ root: root.path }, file);
  }
  if (file.status === 'recycled') return recyclePath(ctx.layout, file);
  return null;
}

async function recycleUnlocked(ctx, file, { actor, ipHash, nowMs, onMissing = 'error' }) {
  const now = nowIso(nowMs);
  const settings = getSettings(ctx.db);
  let src;
  try {
    src = await physicalPathOf(ctx, file);
  } catch (err) {
    if (onMissing === 'markDeleted' && err?.code !== 'ROOT_UNAVAILABLE') {
      ctx.db
        .prepare("UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, file.id);
      return { ...file, status: 'deleted' };
    }
    throw err;
  }
  if (!src || !(await pathExists(src))) {
    if (onMissing === 'markDeleted') {
      ctx.db
        .prepare("UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, file.id);
      return { ...file, status: 'deleted' };
    }
    throw new AppError(404, 'FILE_MISSING', '文件不存在或已被移动');
  }
  const dest = recyclePath(ctx.layout, file);
  await moveFile(src, dest);
  const purgeAt = addDaysIso(Number(settings.recycle_days), nowMs);
  try {
    ctx.db
      .prepare(
        `UPDATE files
         SET status = 'recycled', storage_area = 'recycle', relative_path = ?, recycled_at = ?, purge_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(`recycle/${file.id}`, now, purgeAt, now, file.id);
  } catch (err) {
    await moveFile(dest, src).catch(() => {});
    throw err;
  }
  writeAudit(ctx.db, {
    actor,
    action: 'file.recycle',
    target: file.id,
    detail: { mailboxId: file.mailbox_id, originalName: file.original_name, size: file.size },
    ipHash,
  });
  return getFileRow(ctx, file.id);
}

export async function recycleFile(ctx, fileId, { actor = 'admin', ipHash = null, nowMs = Date.now(), onMissing = 'error' } = {}) {
  return ctx.storageMutex.run(async () => {
    const file = getFileRow(ctx, fileId);
    if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
    if (file.status === 'recycled') return file;
    if (file.status !== 'active') {
      if (file.status === 'deleted') throw new AppError(409, 'FILE_DELETED', '文件已删除');
      throw new AppError(409, 'FILE_BUSY', '文件当前不可删除，请稍后重试');
    }
    return recycleUnlocked(ctx, file, { actor, ipHash, nowMs, onMissing });
  });
}

export async function restoreFile(ctx, fileId, { actor = 'admin', ipHash = null, nowMs = Date.now() } = {}) {
  return ctx.storageMutex.run(async () => {
    const db = ctx.db;
    const file = getFileRow(ctx, fileId);
    if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
    if (file.status !== 'recycled') {
      throw new AppError(409, 'FILE_NOT_RECYCLED', '只有回收站中的文件可以恢复');
    }
    const mailbox = db.prepare('SELECT * FROM mailboxes WHERE id = ?').get(file.mailbox_id);
    if (!mailbox) throw new AppError(404, 'MAILBOX_NOT_FOUND', '原投递箱不存在，无法恢复');
    const src = recyclePath(ctx.layout, file);
    if (!(await pathExists(src))) throw new AppError(404, 'FILE_MISSING', '回收站中的文件已不存在');
    const mailboxRootId = mailbox.root_id || PRIMARY_ROOT_ID;
    const root = await resolveStorageRoot(ctx, mailboxRootId);
    const dir = await safeEnsureMailboxDir({ root: root.path }, mailbox.target_dir);
    const dest = path.join(dir, file.stored_name);
    if (await pathExists(dest)) throw new AppError(409, 'FILE_EXISTS', '目标收件箱中已存在同名文件');
    const now = nowIso(nowMs);
    const expireAt = addDaysIso(Number(mailbox.default_expire_days), nowMs);
    await moveFile(src, dest);
    try {
      db.prepare(
        `UPDATE files
         SET status = 'active', storage_area = 'shared', root_id = ?, relative_path = ?,
             recycled_at = NULL, purge_at = NULL, expire_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(mailboxRootId, `${mailbox.target_dir}/${file.stored_name}`, expireAt, now, file.id);
    } catch (err) {
      await moveFile(dest, src).catch(() => {});
      throw err;
    }
    writeAudit(db, {
      actor,
      action: 'file.restore',
      target: file.id,
      detail: { mailboxId: file.mailbox_id, rootId: mailboxRootId, originalName: file.original_name, expireAt },
      ipHash,
    });
    return getFileRow(ctx, file.id);
  });
}

async function purgeUnlocked(ctx, file, { actor, ipHash, allowActive = false, nowMs = Date.now() }) {
  const db = ctx.db;
  if (file.status === 'deleted') return file;
  if (file.status === 'recycled') {
    const src = recyclePath(ctx.layout, file);
    await removeQuiet(src);
  } else if (file.status === 'active' || file.status === 'staging') {
    if (!allowActive) throw new AppError(409, 'FILE_NOT_RECYCLED', '请先移入回收站再彻底删除');
    let src = null;
    try {
      src = await physicalPathOf(ctx, file);
    } catch {
      src = null;
    }
    if (src) await removeQuiet(src);
  } else {
    throw new AppError(409, 'FILE_STATE', '文件状态不允许删除');
  }
  const now = nowIso(nowMs);
  db.prepare("UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, file.id);
  writeAudit(db, {
    actor,
    action: 'file.purge',
    target: file.id,
    detail: { mailboxId: file.mailbox_id, originalName: file.original_name, size: file.size },
    ipHash,
  });
  return getFileRow(ctx, file.id);
}

export async function purgeFile(ctx, fileId, { actor = 'admin', ipHash = null, allowActive = false, nowMs = Date.now() } = {}) {
  return ctx.storageMutex.run(async () => {
    const file = getFileRow(ctx, fileId);
    if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
    return purgeUnlocked(ctx, file, { actor, ipHash, allowActive, nowMs });
  });
}

export async function updateFileMeta(ctx, fileId, patch, { actor = 'admin', ipHash = null } = {}) {
  const db = ctx.db;
  const file = getFileRow(ctx, fileId);
  if (!file) throw new AppError(404, 'FILE_NOT_FOUND', '文件不存在');
  if (file.status === 'deleted') throw new AppError(409, 'FILE_DELETED', '文件已删除');
  const sets = [];
  const params = [];
  const detail = {};
  if (patch.category !== undefined) {
    const categories = ['image', 'video', 'document', 'other'];
    if (!categories.includes(patch.category)) throw new AppError(400, 'INVALID_CATEGORY', '分类不合法');
    sets.push('category = ?');
    params.push(patch.category);
    detail.category = patch.category;
  }
  if (patch.expireAt !== undefined) {
    const time = Date.parse(patch.expireAt);
    if (!Number.isFinite(time)) throw new AppError(400, 'INVALID_EXPIRE_AT', '有效期时间不合法');
    sets.push('expire_at = ?');
    params.push(new Date(time).toISOString());
    detail.expireAt = new Date(time).toISOString();
  }
  if (!sets.length) throw new AppError(400, 'NO_CHANGES', '没有可更新的字段');
  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(fileId);
  db.prepare(`UPDATE files SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  writeAudit(db, {
    actor,
    action: 'file.update',
    target: fileId,
    detail: { mailboxId: file.mailbox_id, ...detail },
    ipHash,
  });
  return getFileRow(ctx, fileId);
}

/**
 * 后台清理：过期令牌、空闲会话、到期文件、回收站清理、陈旧临时文件、过期管理员会话、审计日志。
 * 可重复执行，失败的单条任务不会中断整个清理。
 */
export async function runCleanup(ctx, { nowMs = Date.now(), log = false } = {}) {
  const db = ctx.db;
  const now = nowIso(nowMs);
  const settings = getSettings(db);
  const result = {
    tokensExpired: 0,
    sessionsEnded: 0,
    filesRecycled: 0,
    filesPurged: 0,
    tempRemoved: 0,
    adminSessionsRemoved: 0,
    auditRemoved: 0,
    errors: 0,
  };

  try {
    result.tokensExpired = db
      .prepare("UPDATE tokens SET status = 'expired' WHERE status = 'active' AND expires_at <= ?")
      .run(now).changes;
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 令牌清理失败:', err.message);
  }

  try {
    result.sessionsEnded = cleanupUploadSessions(ctx, settings, nowMs);
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 会话清理失败:', err.message);
  }

  let expiredFiles = [];
  try {
    expiredFiles = db
      .prepare("SELECT * FROM files WHERE status = 'active' AND expire_at <= ? ORDER BY expire_at ASC LIMIT 200")
      .all(now);
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 查询过期文件失败:', err.message);
  }
  for (const file of expiredFiles) {
    try {
      await recycleFile(ctx, file.id, {
        actor: 'system',
        nowMs,
        onMissing: 'markDeleted',
      });
      result.filesRecycled += 1;
    } catch (err) {
      result.errors += 1;
      console.error(`[cleanup] 文件 ${file.id} 移入回收站失败:`, err.message);
    }
  }

  let purgeFiles = [];
  try {
    purgeFiles = db
      .prepare("SELECT * FROM files WHERE status = 'recycled' AND purge_at IS NOT NULL AND purge_at <= ? ORDER BY purge_at ASC LIMIT 200")
      .all(now);
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 查询回收站失败:', err.message);
  }
  for (const file of purgeFiles) {
    try {
      await purgeFile(ctx, file.id, { actor: 'system', nowMs });
      result.filesPurged += 1;
    } catch (err) {
      result.errors += 1;
      console.error(`[cleanup] 文件 ${file.id} 彻底删除失败:`, err.message);
    }
  }

  // 清理超过 24 小时仍残留的临时文件（跳过当前正在上传的）
  try {
    const entries = await fsp.readdir(ctx.layout.tmpDir, { withFileTypes: true });
    const cutoff = nowMs - 24 * 60 * 60 * 1000;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const abs = path.join(ctx.layout.tmpDir, entry.name);
      if (ctx.activeTempPaths.has(abs)) continue;
      try {
        const st = await fsp.stat(abs);
        if (st.mtimeMs <= cutoff) {
          await fsp.rm(abs, { force: true });
          result.tempRemoved += 1;
        }
      } catch {
        // 文件可能刚被移动
      }
    }
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 临时文件清理失败:', err.message);
  }

  try {
    result.adminSessionsRemoved = cleanupAdminSessions(db, now);
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 管理员会话清理失败:', err.message);
  }

  try {
    const cutoff = nowIso(nowMs - Number(settings.audit_retention_days) * 24 * 60 * 60 * 1000);
    result.auditRemoved = db.prepare('DELETE FROM audit_logs WHERE created_at <= ?').run(cutoff).changes;
  } catch (err) {
    result.errors += 1;
    console.error('[cleanup] 审计日志清理失败:', err.message);
  }

  ctx.rateLimiter.prune(nowMs);
  if (log && (result.filesRecycled || result.filesPurged || result.tempRemoved || result.errors)) {
    console.log(
      `[cleanup] 令牌过期 ${result.tokensExpired}，会话结束 ${result.sessionsEnded}，文件回收 ${result.filesRecycled}，彻底删除 ${result.filesPurged}，临时文件 ${result.tempRemoved}，错误 ${result.errors}`,
    );
  }
  return result;
}
