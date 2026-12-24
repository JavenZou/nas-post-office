import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError, addDaysIso, isWithin, nowIso } from './util.js';
import { writeAudit, transaction, getSettings } from './db.js';

export const STATE_DIR_NAME = '.postoffice';
export const PRIMARY_ROOT_ID = 'primary';
export const EXTRA_ROOT_PREFIX = 'extra:';

function isUuidLike(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(value);
}

export function rootDisplayName(rootId) {
  if (!rootId || rootId === PRIMARY_ROOT_ID) return '主共享文件夹';
  if (rootId.startsWith(EXTRA_ROOT_PREFIX)) return rootId.slice(EXTRA_ROOT_PREFIX.length) || '已授权文件夹';
  return rootId;
}

/**
 * 初始化共享目录下的隔离区：<sharedRoot>/.postoffice/{tmp,recycle}
 * 不把数据库放进共享目录；临时文件与回收站放在共享目录内是为了保证与目标目录同文件系统，可原子 rename。
 */
export async function initStorage(sharedRoot) {
  await fsp.mkdir(sharedRoot, { recursive: true, mode: 0o750 });
  const root = await fsp.realpath(sharedRoot);
  const stateDir = path.join(root, STATE_DIR_NAME);
  await fsp.mkdir(stateDir, { recursive: true, mode: 0o700 });
  const tmpDir = path.join(stateDir, 'tmp');
  const recycleDir = path.join(stateDir, 'recycle');
  await fsp.mkdir(tmpDir, { recursive: true, mode: 0o700 });
  await fsp.mkdir(recycleDir, { recursive: true, mode: 0o700 });
  const realTmp = await fsp.realpath(tmpDir);
  const realRecycle = await fsp.realpath(recycleDir);
  if (!isWithin(root, realTmp) || !isWithin(root, realRecycle)) {
    throw new Error('共享目录隔离区解析到授权根目录之外');
  }
  return { root, stateDir, tmpDir: realTmp, recycleDir: realRecycle };
}

function normalizeRelativeDir(input, { allowEmpty = false } = {}) {
  if (typeof input !== 'string') throw new AppError(400, 'INVALID_TARGET_DIR', '目录必须是字符串');
  const raw = input.trim().replace(/\\/g, '/');
  if (!raw) {
    if (allowEmpty) return '';
    throw new AppError(400, 'INVALID_TARGET_DIR', '请填写授权目录下的相对子目录');
  }
  if (raw.includes('//')) throw new AppError(400, 'INVALID_TARGET_DIR', '目录不能包含连续的斜杠');
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new AppError(400, 'INVALID_TARGET_DIR', '目录必须是相对路径，不能以 / 或盘符开头');
  }
  const segments = raw.split('/').filter((s) => s !== '');
  if (!segments.length) throw new AppError(400, 'INVALID_TARGET_DIR', '目录不合法');
  if (segments.length > 10) throw new AppError(400, 'INVALID_TARGET_DIR', '目录层级过深');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目录不能包含 . 或 ..');
    }
    if (seg.startsWith('.')) {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目录不能使用隐藏目录（以 . 开头）');
    }
    if (seg.startsWith('#')) {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目录不能使用以 # 开头的系统保留目录');
    }
    if (seg.length > 100) throw new AppError(400, 'INVALID_TARGET_DIR', '目录名过长');
    if (/[<>:"|?*\u0000-\u001f]/.test(seg)) {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目录名包含非法字符');
    }
    if (/[. ]$/.test(seg)) {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目录名不能以空格或点结尾');
    }
    if (seg.toLowerCase() === STATE_DIR_NAME) {
      throw new AppError(400, 'INVALID_TARGET_DIR', '该目录为应用保留目录');
    }
  }
  return segments.join('/');
}

/** 校验收件箱相对子目录；返回规范化的 a/b 形式。 */
export function normalizeTargetDir(input) {
  return normalizeRelativeDir(input, { allowEmpty: false });
}

/** 校验浏览目录用途的相对路径；允许空字符串表示根目录。 */
export function normalizeBrowsePath(input) {
  return normalizeRelativeDir(input ?? '', { allowEmpty: true });
}

/**
 * 逐段确保相对目录存在（或只校验已存在目录），且每一段都不逃逸出授权根目录。
 * 返回最终目录的真实绝对路径。
 */
async function ensureDirWithin(rootPath, targetDir, { create = true } = {}) {
  const segments = normalizeTargetDir(targetDir).split('/');
  const rootReal = await fsp.realpath(rootPath);
  let cur = rootReal;
  for (const seg of segments) {
    const next = path.join(cur, seg);
    let st;
    try {
      st = await fsp.lstat(next);
    } catch (err) {
      if (err.code !== 'ENOENT' || !create) {
        if (err.code === 'ENOENT' && !create) {
          throw new AppError(404, 'DIR_NOT_FOUND', '目录不存在');
        }
        throw err;
      }
      try {
        await fsp.mkdir(next, { mode: 0o750 });
      } catch (mkErr) {
        if (mkErr.code !== 'EEXIST') throw mkErr;
      }
      st = await fsp.lstat(next);
    }
    if (st.isSymbolicLink() || st.isDirectory()) {
      // Windows 的目录联接可能被 lstat 当作目录，因此对每个已存在目录都校验 realpath
      const real = await fsp.realpath(next);
      if (!isWithin(rootReal, real)) {
        throw new AppError(400, 'INVALID_TARGET_DIR', '目标目录符号链接/联接指向授权目录之外');
      }
      const realSt = await fsp.stat(real);
      if (!realSt.isDirectory()) throw new AppError(400, 'INVALID_TARGET_DIR', '目标路径不是目录');
      cur = real;
    } else {
      throw new AppError(400, 'INVALID_TARGET_DIR', '目标路径已存在且不是目录');
    }
  }
  const real = await fsp.realpath(cur);
  if (!isWithin(rootReal, real)) {
    throw new AppError(400, 'INVALID_TARGET_DIR', '目标目录解析到授权目录之外');
  }
  return real;
}

export async function safeEnsureMailboxDir(storage, targetDir) {
  return ensureDirWithin(storage.root, targetDir, { create: true });
}

export async function resolveExistingMailboxDir(rootPath, targetDir) {
  return ensureDirWithin(rootPath, targetDir, { create: false });
}

async function checkWritable(dirPath) {
  try {
    await fsp.access(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function validateExtraRootName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name === '.' ||
    name === '..' ||
    name.startsWith('.') ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new AppError(400, 'INVALID_ROOT', '共享文件夹标识不合法');
  }
  return name;
}

function publicRoot(root) {
  return {
    id: root.id,
    name: root.name,
    kind: root.kind,
    available: root.available,
    writable: root.writable,
    isPrimary: root.kind === 'primary',
  };
}

async function describeExtraRoot(ctx, name) {
  try {
    validateExtraRootName(name);
  } catch {
    return null;
  }
  const id = `${EXTRA_ROOT_PREFIX}${name}`;
  const base = {
    id,
    name: ctx.config?.extraRootLabels?.[name] || name,
    kind: 'extra',
    path: null,
    available: false,
    writable: false,
  };
  if (!ctx.extraRootsDir) return base;
  const candidate = path.join(ctx.extraRootsDir, name);
  if (path.dirname(candidate) !== ctx.extraRootsDir) return base;
  let st;
  try {
    st = await fsp.lstat(candidate);
  } catch {
    return base;
  }
  if (!st.isDirectory() && !st.isSymbolicLink()) return base;
  let real;
  try {
    real = await fsp.realpath(candidate);
    const stat = await fsp.stat(real);
    if (!stat.isDirectory()) return base;
  } catch {
    return base;
  }
  return {
    ...base,
    path: real,
    available: true,
    writable: await checkWritable(real),
  };
}

function primaryRootName(ctx) {
  return ctx.config?.primaryRootLabel || '主共享文件夹';
}

/** 整卷根目录（/volume1、/volume2 等）不应作为可选共享根展示，避免用户在投递箱里误选整个存储空间。 */
function isVolumeRootName(name) {
  return /^volume\d+$/i.test(String(name || '').trim());
}

/** 解析一个共享根目录；primary 为安装时选择的主共享文件夹，extra:* 为平台应用的已授权文件夹。 */
export async function resolveStorageRoot(ctx, rootId = PRIMARY_ROOT_ID) {
  if (!rootId || rootId === PRIMARY_ROOT_ID) {
    return {
      id: PRIMARY_ROOT_ID,
      name: primaryRootName(ctx),
      kind: 'primary',
      path: ctx.layout.root,
      available: true,
      writable: await checkWritable(ctx.layout.root),
    };
  }
  if (typeof rootId !== 'string' || !rootId.startsWith(EXTRA_ROOT_PREFIX)) {
    throw new AppError(400, 'INVALID_ROOT', '共享文件夹不存在或未授权');
  }
  const name = rootId.slice(EXTRA_ROOT_PREFIX.length);
  const root = await describeExtraRoot(ctx, name);
  if (!root || !root.available || !root.path) {
    throw new AppError(404, 'ROOT_UNAVAILABLE', '已授权的共享文件夹当前不可用，请检查应用的可访问文件夹设置');
  }
  return root;
}

/** 列出所有可用根目录；平台已授权但容器暂时不可读的目录会以 available=false 显示，便于排查。 */
export async function listStorageRoots(ctx) {
  const roots = [];
  roots.push({
    id: PRIMARY_ROOT_ID,
    name: primaryRootName(ctx),
    kind: 'primary',
    path: ctx.layout.root,
    available: true,
    writable: await checkWritable(ctx.layout.root),
  });
  if (ctx.extraRootsDir) {
    let entries = [];
    try {
      entries = await fsp.readdir(ctx.extraRootsDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('#')) continue;
      if (entry.isFile()) continue;
      const root = await describeExtraRoot(ctx, entry.name);
      if (!root) continue;
      if (root.available && root.path === ctx.layout.root) continue;
      roots.push(root);
    }
  }
  roots.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'primary' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  // 隐藏整卷根目录（volume1/volume2…），并按显示名去重；主根排在前面，优先保留。
  // 典型场景：主共享文件夹和某个额外参数指向同一个文件夹，显示名相同，只留主根。
  const seenNames = new Set();
  return roots.filter((root) => {
    if (isVolumeRootName(root.name)) return false;
    if (seenNames.has(root.name)) return false;
    seenNames.add(root.name);
    return true;
  });
}

/** 浏览某个共享根目录下的子目录（只返回普通目录，跳过隐藏目录与符号链接目录）。 */
export async function browseStorageDirs(ctx, rootId, relPathInput = '') {
  const root = await resolveStorageRoot(ctx, rootId || PRIMARY_ROOT_ID);
  const rel = normalizeBrowsePath(relPathInput || '');
  const dir = rel ? await resolveExistingMailboxDir(root.path, rel) : root.path;
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      throw new AppError(403, 'ROOT_UNREADABLE', '当前共享文件夹没有读取权限');
    }
    throw err;
  }
  const directories = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name.startsWith('#')) continue;
    try {
      normalizeTargetDir(entry.name);
    } catch {
      continue;
    }
    directories.push({
      name: entry.name,
      path: rel ? `${rel}/${entry.name}` : entry.name,
    });
  }
  directories.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const depth = rel ? rel.split('/').filter(Boolean).length : 0;
  return {
    root: publicRoot(root),
    path: rel,
    parent: rel ? rel.split('/').slice(0, -1).join('/') : null,
    directories,
    writable: root.writable,
    maxDepthReached: depth >= 10,
  };
}

export { publicRoot };

/** 把邮箱相对路径解析为根目录内的绝对路径（不访问文件系统）。 */
export function resolveWithinStorage(storage, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) {
    throw new AppError(400, 'BAD_STORED_PATH', '文件路径为空');
  }
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || normalized.split('/').some((s) => s === '..')) {
    throw new AppError(400, 'BAD_STORED_PATH', '文件路径不合法');
  }
  const abs = path.resolve(storage.root, normalized);
  if (!isWithin(storage.root, abs)) {
    throw new AppError(400, 'BAD_STORED_PATH', '文件路径超出授权目录');
  }
  return abs;
}

/** 解析 active 文件的真实路径，拒绝符号链接与目录逃逸。 */
export async function resolveActivePath(storage, file) {
  if (file.storage_area !== 'shared') throw new AppError(400, 'BAD_STORED_PATH', '文件不在共享区');
  const candidate = resolveWithinStorage(storage, file.relative_path);
  const parentReal = await fsp.realpath(path.dirname(candidate));
  if (!isWithin(storage.root, parentReal)) {
    throw new AppError(400, 'BAD_STORED_PATH', '文件所在目录超出授权目录');
  }
  const finalPath = path.join(parentReal, path.basename(candidate));
  const st = await fsp.lstat(finalPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new AppError(400, 'BAD_STORED_PATH', '目标不是普通文件');
  }
  return finalPath;
}

export function recyclePath(storage, file) {
  if (!isUuidLike(file.id)) throw new AppError(500, 'BAD_FILE_ID', '文件 ID 不合法');
  return path.join(storage.recycleDir, file.id);
}

export function tempPathFor(storage, fileId) {
  if (!isUuidLike(fileId)) throw new AppError(500, 'BAD_FILE_ID', '文件 ID 不合法');
  return path.join(storage.tmpDir, `${fileId}.part`);
}

export async function pathExists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function removeQuiet(p) {
  try {
    await fsp.rm(p, { force: true });
  } catch {
    // ignore
  }
}

/**
 * 原子移动（跨设备时回退为：复制到目标目录临时名 → rename → 删除源）。
 * 无论走哪条路径，最终文件在目标目录内以一次 rename 出现，不会出现半截文件。
 */
export async function moveFile(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
    return;
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
  }
  const part = `${dest}.part-${crypto.randomBytes(6).toString('hex')}`;
  try {
    await fsp.copyFile(src, part, fs.constants.COPYFILE_EXCL);
    await fsp.rename(part, dest);
  } catch (err) {
    await removeQuiet(part);
    throw err;
  }
  await removeQuiet(src);
}

export function getUsedBytes(db) {
  return Number(
    db
      .prepare("SELECT COALESCE(SUM(size), 0) AS used FROM files WHERE status IN ('active', 'recycled', 'staging')")
      .get().used || 0,
  );
}

/**
 * 上传收尾：落库（staging）→ 原子移动到收件箱目录 → 标记 active。
 * 失败时回滚令牌累计与上传会话计数。必须在 storageMutex 串行区内调用。
 */
export async function finalizeUpload(ctx, input) {
  const { fileId, mailboxId, tokenId, sessionId, tempPath, originalName, storedName, size, mime, sha256, category } = input;
  if (!isUuidLike(fileId)) throw new AppError(500, 'BAD_FILE_ID', '文件 ID 不合法');
  const db = ctx.db;
  const mailboxRow = db.prepare('SELECT * FROM mailboxes WHERE id = ?').get(mailboxId);
  if (!mailboxRow) throw new AppError(404, 'MAILBOX_NOT_FOUND', '投递箱不存在');
  if (mailboxRow.status !== 'active') throw new AppError(409, 'MAILBOX_DISABLED', '投递箱已停用');
  const mailboxRootId = mailboxRow.root_id || PRIMARY_ROOT_ID;
  const mailboxRoot = await resolveStorageRoot(ctx, mailboxRootId);
  const targetDirReal = await safeEnsureMailboxDir({ root: mailboxRoot.path }, mailboxRow.target_dir);
  const relativePath = `${mailboxRow.target_dir}/${storedName}`;
  const dest = path.join(targetDirReal, storedName);
  if (await pathExists(dest)) {
    throw new AppError(500, 'STORAGE_COLLISION', '目标文件名冲突，请重试');
  }

  const now = nowIso();
  const expireAt = addDaysIso(mailboxRow.default_expire_days);

  // 1) 先在数据库中占位并扣减额度（同步事务，不跨 await）
  transaction(db, () => {
    const nowTx = nowIso();
    const settings = getSettings(db);
    const token = db.prepare('SELECT * FROM tokens WHERE id = ?').get(tokenId);
    if (!token) throw new AppError(404, 'TOKEN_INVALID', '令牌无效');
    if (token.mailbox_id !== mailboxId) throw new AppError(403, 'TOKEN_INVALID', '令牌与投递箱不匹配');
    if (token.status !== 'active') throw new AppError(410, 'TOKEN_INACTIVE', '二维码已失效');
    if (token.expires_at <= nowTx) throw new AppError(410, 'TOKEN_EXPIRED', '二维码已过期');
    const mailbox = db.prepare('SELECT * FROM mailboxes WHERE id = ?').get(mailboxId);
    if (!mailbox || mailbox.status !== 'active') throw new AppError(409, 'MAILBOX_DISABLED', '投递箱已停用');
    const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(sessionId);
    if (!session || session.token_id !== tokenId || session.status !== 'open') {
      throw new AppError(410, 'SESSION_EXPIRED', '上传会话已结束，请重新扫描二维码');
    }
    if (Number(token.used_bytes) + size > Number(token.max_total_size)) {
      throw new AppError(413, 'TOKEN_QUOTA_EXCEEDED', '本次投递容量不足，无法继续上传');
    }
    const used = getUsedBytes(db);
    if (used + size > Number(settings.global_quota_bytes)) {
      throw new AppError(507, 'GLOBAL_QUOTA_EXCEEDED', 'NAS 存储配额已满，请联系管理员');
    }
    db.prepare(
      `INSERT INTO files
       (id, mailbox_id, token_id, upload_session_id, root_id, original_name, stored_name, relative_path, storage_area,
        size, mime, sha256, status, category, expire_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'shared', ?, ?, ?, 'staging', ?, ?, ?, ?)`,
    ).run(
      fileId,
      mailboxId,
      tokenId,
      sessionId,
      mailboxRootId,
      originalName,
      storedName,
      relativePath,
      size,
      mime,
      sha256,
      category,
      expireAt,
      nowTx,
      nowTx,
    );
    const updatedToken = db
      .prepare(
        `UPDATE tokens SET used_bytes = used_bytes + ?
         WHERE id = ? AND status = 'active' AND expires_at > ? AND used_bytes + ? <= max_total_size`,
      )
      .run(size, tokenId, nowTx, size);
    if (updatedToken.changes !== 1) throw new AppError(413, 'TOKEN_QUOTA_EXCEEDED', '本次投递容量不足，无法继续上传');
    const updatedSession = db
      .prepare(
        `UPDATE upload_sessions
         SET file_count = file_count + 1, total_bytes = total_bytes + ?, last_activity_at = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(size, nowTx, sessionId);
    if (updatedSession.changes !== 1) throw new AppError(410, 'SESSION_EXPIRED', '上传会话已结束，请重新扫描二维码');
  });

  // 2) 原子移动到收件箱目录
  try {
    await moveFile(tempPath, dest);
  } catch (err) {
    transaction(db, () => {
      const row = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
      if (row) {
        db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
        db.prepare('UPDATE tokens SET used_bytes = MAX(0, used_bytes - ?) WHERE id = ?').run(size, tokenId);
        db.prepare(
          `UPDATE upload_sessions
           SET file_count = MAX(0, file_count - 1), total_bytes = MAX(0, total_bytes - ?), last_activity_at = ?
           WHERE id = ?`,
        ).run(size, nowIso(), sessionId);
      }
    });
    await removeQuiet(tempPath);
    throw new AppError(500, 'MOVE_FAILED', '文件写入收件箱失败，请检查目录权限后重试');
  }

  // 3) 标记 active
  db.prepare("UPDATE files SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), fileId);
  writeAudit(db, {
    actor: 'visitor',
    action: 'file.upload',
    target: fileId,
    detail: { mailboxId, rootId: mailboxRootId, originalName, size, mime, category },
    ipHash: ctx.db.prepare('SELECT ip_hash FROM upload_sessions WHERE id = ?').get(sessionId)?.ip_hash || null,
  });
  const tokenAfter = db.prepare('SELECT used_bytes, max_total_size FROM tokens WHERE id = ?').get(tokenId);
  return {
    file: db.prepare('SELECT * FROM files WHERE id = ?').get(fileId),
    tokenRemainingBytes: Math.max(0, Number(tokenAfter.max_total_size) - Number(tokenAfter.used_bytes)),
    expireAt,
  };
}

/**
 * 启动时恢复崩溃遗留的 staging 记录：
 *  - 目标文件已存在且大小正确 → 视为上传完成，标记 active
 *  - 否则删除残缺文件并回滚令牌/会话计数
 */
export async function recoverStaging(ctx) {
  const db = ctx.db;
  db.prepare('UPDATE upload_sessions SET active_uploads = 0 WHERE active_uploads <> 0').run();
  const rows = db.prepare("SELECT * FROM files WHERE status = 'staging'").all();
  for (const row of rows) {
    try {
      const tempPath = tempPathFor(ctx.layout, row.id);
      const root = await resolveStorageRoot(ctx, row.root_id || PRIMARY_ROOT_ID);
      const candidate = resolveWithinStorage({ root: root.path }, row.relative_path);
      let activated = false;
      let st = null;
      try {
        st = await fsp.stat(candidate);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      if (st && st.isFile() && st.size === Number(row.size)) {
        db.prepare("UPDATE files SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
        writeAudit(db, {
          actor: 'system',
          action: 'file.recover',
          target: row.id,
          detail: { mailboxId: row.mailbox_id, size: row.size },
        });
        activated = true;
      } else if (st && st.isFile()) {
        await removeQuiet(candidate);
      }
      await removeQuiet(tempPath);
      if (!activated) {
        transaction(db, () => {
          db.prepare(
            `UPDATE tokens SET used_bytes = MAX(0, used_bytes - ?)
             WHERE id = ?`,
          ).run(row.size, row.token_id);
          db.prepare(
            `UPDATE upload_sessions
             SET file_count = MAX(0, file_count - 1), total_bytes = MAX(0, total_bytes - ?)
             WHERE id = ?`,
          ).run(row.size, row.upload_session_id);
          db.prepare('DELETE FROM files WHERE id = ?').run(row.id);
        });
      }
    } catch (err) {
      console.error(`[warn] 恢复 staging 文件失败 ${row.id}:`, err.message);
    }
  }
}

export { addDaysIso };
