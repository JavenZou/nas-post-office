import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { getDirectPublicOrigin } from '../src/util.js';
import {
  ADMIN_PASSWORD,
  makeApp,
  adminLogin,
  adminFetch,
  cookiesFrom,
  mergeCookies,
  createMailbox,
  createToken,
  openUploadPage,
  rawUpload,
  completeUpload,
  jpegBuffer,
  pdfBuffer,
  cleanupSession,
  listenSafe,
} from './helpers.js';

async function setup(t, options = {}) {
  const env = await makeApp(options);
  t.after(async () => env.close());
  const session = await adminLogin(env.baseUrl);
  assert.equal(session.res.status, 200, '管理员登录应成功');
  return { ...env, session };
}

test('管理员首次安装、登录、CSRF 与数据库 WAL', async (t) => {
  const env = await makeApp({ adminPassword: '', setupCode: 'ABCD-1234-EFGH-5678' });
  t.after(async () => env.close());

  let res = await fetch(`${env.baseUrl}/api/admin/status`);
  let data = await res.json();
  assert.equal(data.setupRequired, true);
  assert.equal(data.authenticated, false);

  res = await fetch(`${env.baseUrl}/api/admin/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ setupCode: 'WRONG-CODE', password: 'a-strong-password' }),
  });
  assert.equal(res.status, 403);

  res = await fetch(`${env.baseUrl}/api/admin/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ setupCode: 'ABCD-1234-EFGH-5678', password: 'a-strong-password' }),
  });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.ok(data.csrfToken);
  const cookie = cookiesFrom(res);
  assert.match(cookie, /po_admin=/);

  res = await fetch(`${env.baseUrl}/api/admin/status`, { headers: { cookie } });
  data = await res.json();
  assert.equal(data.authenticated, true);

  // 未登录管理接口
  res = await fetch(`${env.baseUrl}/api/admin/mailboxes`);
  assert.equal(res.status, 401);

  const session = { cookie, csrf: data.csrfToken };
  // 缺少 CSRF
  res = await fetch(`${env.baseUrl}/api/admin/mailboxes`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', targetDir: 'x' }),
  });
  assert.equal(res.status, 403);

  const wal = env.app.db.prepare('PRAGMA journal_mode').get();
  assert.equal(String(wal.journal_mode).toLowerCase(), 'wal');
  const busy = env.app.db.prepare('PRAGMA busy_timeout').get();
  assert.ok(Number(busy.timeout ?? busy.busy_timeout ?? 0) >= 5000);
  assert.ok(session.csrf);
});

test('管理端设置校验、投递箱路径穿越防护与默认限制', async (t) => {
  const { baseUrl, session, app, sharedRoot, root } = await setup(t);

  let res = await adminFetch(baseUrl, session, '/api/admin/settings');
  let data = await res.json();
  assert.equal(data.settings.default_token_ttl_seconds, 1800);
  assert.equal(data.settings.ip_rate_limit_per_min, 10);
  assert.equal(data.settings.ai_enabled, 0);
  assert.equal(data.settings.recycle_days, 7);

  res = await adminFetch(baseUrl, session, '/api/admin/settings', {
    method: 'PUT',
    body: { ip_rate_limit_per_min: 25, default_token_ttl_seconds: 900 },
  });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.settings.ip_rate_limit_per_min, 25);
  assert.equal(data.settings.default_token_ttl_seconds, 900);

  res = await adminFetch(baseUrl, session, '/api/admin/settings', {
    method: 'PUT',
    body: { default_token_ttl_seconds: 60 },
  });
  assert.equal(res.status, 400);
  res = await adminFetch(baseUrl, session, '/api/admin/settings', {
    method: 'PUT',
    body: { ai_enabled: 1 },
  });
  assert.equal(res.status, 400);

  for (const targetDir of ['../evil', 'a/../../evil', '/etc/passwd', 'C:/Windows', '.postoffice/tmp', 'a//b', '.hidden']) {
    res = await adminFetch(baseUrl, session, '/api/admin/mailboxes', {
      method: 'POST',
      body: { name: '坏目录', targetDir },
    });
    assert.equal(res.status, 400, `targetDir=${targetDir} 应被拒绝`);
  }
  await assert.rejects(fsp.access(path.join(root, 'evil')));
  await assert.rejects(fsp.access(path.join(root, 'data', 'evil')));

  const mailbox = await createMailbox(baseUrl, session);
  const dirStat = await fsp.stat(path.join(sharedRoot, 'Family', 'Uploads'));
  assert.equal(dirStat.isDirectory(), true);
  assert.equal(mailbox.maxFileSize, 2 * 1024 * 1024);
  assert.equal(mailbox.status, 'active');
  assert.equal(mailbox.oneTimeEnabled, true);

  res = await adminFetch(baseUrl, session, `/api/admin/mailboxes/${mailbox.id}`, {
    method: 'PUT',
    body: { name: '家庭投递箱（改）', maxFileSize: 3 * 1024 * 1024 },
  });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.mailbox.name, '家庭投递箱（改）');
  assert.equal(data.mailbox.maxFileSize, 3 * 1024 * 1024);
  assert.ok(app);
});

test('符号链接逃逸授权目录被拒绝', async (t) => {
  const { baseUrl, session, sharedRoot, root } = await setup(t);
  const outside = path.join(root, 'outside');
  await fsp.mkdir(outside, { recursive: true });
  const link = path.join(sharedRoot, 'escape-link');
  try {
    await fsp.symlink(outside, link, 'junction');
  } catch (err) {
    t.skip(`当前环境不能创建符号链接/目录联接: ${err.code}`);
    return;
  }
  try {
    const res = await adminFetch(baseUrl, session, '/api/admin/mailboxes', {
      method: 'POST',
      body: { name: '逃逸测试', targetDir: 'escape-link/evil' },
    });
    const data = await res.json();
    assert.equal(res.status, 400, JSON.stringify(data));
    await assert.rejects(fsp.access(path.join(outside, 'evil')));
  } finally {
    // 先移除目录联接，避免 Windows 下递归清理临时目录失败
    await fsp.rmdir(link).catch(() => {});
  }
});

test('令牌只存哈希、二维码生成、信息接口与撤销', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id, { type: 'normal', ttlSeconds: 600 });
  assert.ok(token.link.includes(`/u/${token.tokenId}#`));
  assert.match(token.qrSvg, /<svg/);
  assert.match(token.qrDataUrl, /^data:image\/svg\+xml;base64,/);
  assert.equal(token.token.status, 'active');
  assert.ok(token.warnings.some((w) => w.includes('HTTPS') || w.includes('主机地址')));

  const dbRow = app.db.prepare('SELECT * FROM tokens WHERE id = ?').get(token.tokenId);
  assert.equal(dbRow.token_hash.length, 64);
  assert.ok(!dbRow.token_hash.includes(token.secret));
  assert.ok(!Object.values(dbRow).some((v) => typeof v === 'string' && v.includes(token.secret)));

  const listed = await adminFetch(baseUrl, session, `/api/admin/tokens?mailboxId=${mailbox.id}`);
  const listData = await listed.json();
  assert.equal(listed.status, 200);
  assert.equal(listData.tokens.length, 1);
  assert.equal(listData.tokens[0].displayStatus, 'unused');
  assert.ok(!JSON.stringify(listData).includes(token.secret));

  const page = await openUploadPage(baseUrl, token);
  assert.equal(page.res.status, 200);
  assert.equal(page.data.mailboxName, mailbox.name);
  assert.equal(page.data.maxFileSize, mailbox.maxFileSize);
  assert.ok(page.data.blockedExtensions.includes('exe'));
  assert.equal(page.data.oneTime, false);
  assert.match(page.cookie, new RegExp(`po_us_${token.tokenId}=`));

  const revoked = await adminFetch(baseUrl, session, `/api/admin/tokens/${token.tokenId}/revoke`, { method: 'POST' });
  assert.equal(revoked.status, 200);

  const after = await openUploadPage(baseUrl, token);
  assert.equal(after.res.status, 410);
  assert.equal(after.data.error.code, 'TOKEN_REVOKED');

  // 令牌 TTL 越界
  const badTtl = await adminFetch(baseUrl, session, '/api/admin/tokens', {
    method: 'POST',
    body: { mailboxId: mailbox.id, type: 'normal', ttlSeconds: 60 },
  });
  assert.equal(badTtl.status, 400);
});

test('普通令牌上传：落盘 UUID、保留原始文件名、下载、回收站与恢复', async (t) => {
  const { baseUrl, session, sharedRoot, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);
  const content = jpegBuffer(4096);

  let res = await rawUpload(baseUrl, token, page.cookie, '照片 1.jpg', content);
  let data = await res.json();
  assert.equal(res.status, 201, JSON.stringify(data));
  assert.equal(data.file.originalName, '照片 1.jpg');
  assert.equal(data.file.size, content.length);
  assert.equal(data.file.mime, 'image/jpeg');
  assert.equal(data.file.category, 'image');
  const fileId = data.file.id;

  const row = app.db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  assert.equal(row.status, 'active');
  assert.equal(row.original_name, '照片 1.jpg');
  assert.match(row.stored_name, new RegExp(`^${fileId}\\.jpg$`));
  assert.equal(row.relative_path, `Family/Uploads/${row.stored_name}`);
  assert.equal(row.sha256.length, 64);
  const storedAbs = path.join(sharedRoot, 'Family', 'Uploads', row.stored_name);
  assert.deepEqual(await fsp.readFile(storedAbs), content);

  res = await adminFetch(baseUrl, session, `/api/admin/files?mailboxId=${mailbox.id}&status=active`);
  data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.total, 1);
  assert.equal(data.files[0].originalName, '照片 1.jpg');

  res = await adminFetch(baseUrl, session, `/api/admin/files/${fileId}/download`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  const downloaded = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(downloaded, content);

  // 手动移入回收站
  res = await adminFetch(baseUrl, session, `/api/admin/files/${fileId}/recycle`, { method: 'POST' });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.file.status, 'recycled');
  const recycleFile = path.join(sharedRoot, '.postoffice', 'recycle', fileId);
  assert.ok((await fsp.stat(recycleFile)).isFile());
  await assert.rejects(fsp.access(storedAbs));

  // 恢复
  res = await adminFetch(baseUrl, session, `/api/admin/files/${fileId}/restore`, { method: 'POST' });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.file.status, 'active');
  assert.deepEqual(await fsp.readFile(storedAbs), content);

  // 修改分类与有效期
  res = await adminFetch(baseUrl, session, `/api/admin/files/${fileId}`, {
    method: 'PATCH',
    body: { category: 'document', expireAt: new Date(Date.now() + 86400000).toISOString() },
  });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.file.category, 'document');

  // 彻底删除 active 文件（permanent=1）
  res = await adminFetch(baseUrl, session, `/api/admin/files/${fileId}?permanent=1`, { method: 'DELETE' });
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.file.status, 'deleted');
  await assert.rejects(fsp.access(storedAbs));

  // 审计日志存在且不含令牌密钥
  const audit = await adminFetch(baseUrl, session, '/api/admin/audit?pageSize=100');
  const auditData = await audit.json();
  assert.ok(auditData.logs.some((l) => l.action === 'file.upload'));
  assert.ok(auditData.logs.some((l) => l.action === 'file.download'));
  assert.ok(!JSON.stringify(auditData).includes(token.secret));
});

test('一次性令牌：同一会话多文件，complete 后失效', async (t) => {
  const { baseUrl, session } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id, { type: 'one_time' });
  const page = await openUploadPage(baseUrl, token);
  assert.equal(page.data.oneTime, true);

  for (let i = 0; i < 2; i += 1) {
    const res = await rawUpload(baseUrl, token, page.cookie, `photo-${i}.jpg`, jpegBuffer(1500));
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    assert.equal(data.sessionFileCount, i + 1);
    assert.equal(data.oneTime, true);
  }
  const complete = await completeUpload(baseUrl, token, page.cookie);
  const completeData = await complete.json();
  assert.equal(complete.status, 200);
  assert.equal(completeData.tokenStatus, 'used');

  const info = await openUploadPage(baseUrl, token);
  assert.equal(info.res.status, 410);
  assert.equal(info.data.error.code, 'TOKEN_USED');

  const again = await rawUpload(baseUrl, token, page.cookie, 'third.jpg', jpegBuffer(500));
  assert.equal(again.status, 410);
  const againData = await again.json();
  assert.equal(againData.error.code, 'TOKEN_USED');

  const list = await adminFetch(baseUrl, session, `/api/admin/tokens?mailboxId=${mailbox.id}`);
  const listData = await list.json();
  assert.equal(listData.tokens[0].displayStatus, 'used');
});

test('multipart/form-data 流式上传', async (t) => {
  const { baseUrl, session } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);
  const form = new FormData();
  form.append('file', new Blob([pdfBuffer(3000)], { type: 'application/pdf' }), '办公 文档.pdf');
  const res = await fetch(`${baseUrl}/api/upload/${token.tokenId}`, {
    method: 'POST',
    headers: { 'x-upload-token': token.secret, cookie: page.cookie },
    body: form,
  });
  const data = await res.json();
  assert.equal(res.status, 201, JSON.stringify(data));
  assert.equal(data.file.originalName, '办公 文档.pdf');
  assert.equal(data.file.mime, 'application/pdf');
  assert.equal(data.file.category, 'document');
});

test('大小限制、黑名单、伪装可执行内容与空文件均被拒绝且不落盘', async (t) => {
  const { baseUrl, session, sharedRoot, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session, { maxFileSize: 1024, maxTokenTotal: 1024 * 1024 });
  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);

  let res = await rawUpload(baseUrl, token, page.cookie, 'big.jpg', jpegBuffer(2048));
  let data = await res.json();
  assert.equal(res.status, 413);
  assert.equal(data.error.code, 'FILE_TOO_LARGE');

  res = await rawUpload(baseUrl, token, page.cookie, 'virus.exe', Buffer.from('MZ fake'));
  data = await res.json();
  assert.equal(res.status, 415);
  assert.equal(data.error.code, 'FILE_TYPE_BLOCKED');

  res = await rawUpload(baseUrl, token, page.cookie, 'fake.jpg', Buffer.from('MZ this is executable content'));
  data = await res.json();
  assert.equal(res.status, 415);
  assert.equal(data.error.code, 'FILE_TYPE_BLOCKED');

  res = await rawUpload(baseUrl, token, page.cookie, 'empty.txt', Buffer.alloc(0));
  data = await res.json();
  assert.equal(res.status, 400);
  assert.equal(data.error.code, 'EMPTY_FILE');

  const totalFiles = app.db.prepare('SELECT COUNT(*) AS c FROM files').get().c;
  assert.equal(Number(totalFiles), 0);
  const targetDir = path.join(sharedRoot, 'Family', 'Uploads');
  const entries = await fsp.readdir(targetDir);
  assert.deepEqual(entries, []);
  const tempEntries = await fsp.readdir(path.join(sharedRoot, '.postoffice', 'tmp'));
  assert.deepEqual(tempEntries, []);
});

test('按 IP 限流：失败也计数，超限返回 429', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  await adminFetch(baseUrl, session, '/api/admin/settings', {
    method: 'PUT',
    body: { ip_rate_limit_per_min: 2 },
  });
  app.ctx.rateLimiter.clear();
  const page = await openUploadPage(baseUrl, token);

  let res = await rawUpload(baseUrl, token, page.cookie, 'a.jpg', jpegBuffer(600));
  assert.equal(res.status, 201);
  res = await rawUpload(baseUrl, token, page.cookie, 'b.jpg', jpegBuffer(600));
  assert.equal(res.status, 201);
  res = await rawUpload(baseUrl, token, page.cookie, 'c.jpg', jpegBuffer(600));
  const data = await res.json();
  assert.equal(res.status, 429);
  assert.equal(data.error.code, 'RATE_LIMITED');
  assert.ok(Number(res.headers.get('retry-after')) >= 1);
});

test('5 个并发上传会话成功，SQLite 不锁死', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session, {
    maxFileSize: 2 * 1024 * 1024,
    maxTokenTotal: 20 * 1024 * 1024,
  });
  const buffers = Array.from({ length: 5 }, () => jpegBuffer(4096));
  const tokens = [];
  for (let i = 0; i < 5; i += 1) {
    const token = await createToken(baseUrl, session, mailbox.id);
    const page = await openUploadPage(baseUrl, token);
    tokens.push({ token, page });
  }
  const responses = await Promise.all(
    tokens.map(({ token, page }, i) => rawUpload(baseUrl, token, page.cookie, `concurrent-${i}.jpg`, buffers[i])),
  );
  for (const res of responses) {
    assert.equal(res.status, 201, await res.text());
  }
  const rows = app.db.prepare("SELECT * FROM files WHERE status = 'active'").all();
  assert.equal(rows.length, 5);
  const expectedBytes = buffers.reduce((sum, b) => sum + b.length, 0);
  const totalUsed = app.db.prepare('SELECT COALESCE(SUM(used_bytes), 0) AS n FROM tokens').get().n;
  assert.equal(Number(totalUsed), expectedBytes);
  const sessions = app.db.prepare('SELECT * FROM upload_sessions WHERE file_count > 0').all();
  assert.equal(sessions.length, 5);
  for (const s of sessions) {
    assert.equal(Number(s.file_count), 1);
    assert.equal(Number(s.active_uploads), 0);
  }
  const busy = app.db.prepare('PRAGMA busy_timeout').get();
  assert.ok(Number(busy.timeout ?? busy.busy_timeout ?? 0) >= 5000);
});

test('文件到期移入回收站，回收站到期后物理删除', async (t) => {
  const { baseUrl, session, app, sharedRoot } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);
  const res = await rawUpload(baseUrl, token, page.cookie, 'photo.jpg', jpegBuffer(1000));
  const data = await res.json();
  assert.equal(res.status, 201);
  const fileId = data.file.id;
  const row = app.db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);

  // 投递箱仍有文件（含回收站）时不能删除
  let del = await adminFetch(baseUrl, session, `/api/admin/mailboxes/${mailbox.id}`, { method: 'DELETE' });
  assert.equal(del.status, 409);

  app.db.prepare('UPDATE files SET expire_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), fileId);
  let result = await cleanupSession(app);
  assert.ok(result.filesRecycled >= 1);
  let after = app.db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  assert.equal(after.status, 'recycled');
  assert.ok(after.purge_at);
  const recycledPath = path.join(sharedRoot, '.postoffice', 'recycle', fileId);
  assert.ok((await fsp.stat(recycledPath)).isFile());

  app.db.prepare('UPDATE files SET purge_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), fileId);
  result = await cleanupSession(app);
  assert.ok(result.filesPurged >= 1);
  after = app.db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  assert.equal(after.status, 'deleted');
  assert.ok(after.deleted_at);
  await assert.rejects(fsp.access(recycledPath));
  await assert.rejects(fsp.access(path.join(sharedRoot, row.relative_path)));

  // 仅剩已彻底删除的历史记录时，允许删除投递箱（应用会清理其已删除历史行）
  del = await adminFetch(baseUrl, session, `/api/admin/mailboxes/${mailbox.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('令牌过期、一次性会话空闲失效与清理任务', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);

  const normal = await createToken(baseUrl, session, mailbox.id);
  app.db.prepare('UPDATE tokens SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), normal.tokenId);
  const expiredInfo = await openUploadPage(baseUrl, normal);
  assert.equal(expiredInfo.res.status, 410);
  assert.equal(expiredInfo.data.error.code, 'TOKEN_EXPIRED');
  assert.equal(app.db.prepare('SELECT status FROM tokens WHERE id = ?').get(normal.tokenId).status, 'expired');

  const oneTime = await createToken(baseUrl, session, mailbox.id, { type: 'one_time' });
  const page = await openUploadPage(baseUrl, oneTime);
  const upload = await rawUpload(baseUrl, oneTime, page.cookie, 'once.jpg', jpegBuffer(700));
  assert.equal(upload.status, 201);
  const sessionRow = app.db
    .prepare('SELECT * FROM upload_sessions WHERE token_id = ?')
    .get(oneTime.tokenId);
  app.db
    .prepare('UPDATE upload_sessions SET last_activity_at = ?, active_uploads = 0 WHERE id = ?')
    .run(new Date(Date.now() - 10 * 60 * 1000).toISOString(), sessionRow.id);
  const result = await cleanupSession(app);
  assert.ok(result.sessionsEnded >= 1);
  assert.equal(app.db.prepare('SELECT status FROM tokens WHERE id = ?').get(oneTime.tokenId).status, 'used');
  const info = await openUploadPage(baseUrl, oneTime);
  assert.equal(info.res.status, 410);
  assert.equal(info.data.error.code, 'TOKEN_USED');
});

test('批量操作与统计、审计', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);
  const ids = [];
  for (let i = 0; i < 3; i += 1) {
    const res = await rawUpload(baseUrl, token, page.cookie, `batch-${i}.jpg`, jpegBuffer(800));
    const data = await res.json();
    assert.equal(res.status, 201);
    ids.push(data.file.id);
  }
  // 上传时间筛选
  let res = await adminFetch(
    baseUrl,
    session,
    `/api/admin/files?status=active&from=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`,
  );
  let data = await res.json();
  assert.equal(data.total, 0);
  res = await adminFetch(
    baseUrl,
    session,
    `/api/admin/files?status=active&from=${encodeURIComponent(new Date(Date.now() - 86400000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`,
  );
  data = await res.json();
  assert.equal(data.total, 3);
  res = await adminFetch(baseUrl, session, '/api/admin/files/batch', {
    method: 'POST',
    body: { ids, action: 'recycle' },
  });
  data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.succeeded, 3);
  assert.equal(data.failed, 0);

  res = await adminFetch(baseUrl, session, '/api/admin/files/batch', {
    method: 'POST',
    body: { ids, action: 'purge' },
  });
  data = await res.json();
  assert.equal(data.succeeded, 3, JSON.stringify(data));

  res = await adminFetch(baseUrl, session, '/api/admin/stats');
  data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.stats.activeFiles, 0);
  assert.equal(data.stats.recycledFiles, 0);
  assert.equal(data.stats.usedBytes, 0);

  res = await adminFetch(baseUrl, session, '/api/admin/audit?pageSize=100');
  data = await res.json();
  assert.ok(data.logs.some((l) => l.action === 'file.upload'));
  assert.ok(data.logs.some((l) => l.action === 'token.create'));
  const storedToken = app.db.prepare('SELECT * FROM tokens WHERE id = ?').get(token.tokenId);
  assert.ok(!JSON.stringify(data).includes(token.secret));
  assert.ok(storedToken.token_hash);
});

test('修改管理员口令后旧会话失效，并需要重新登录', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  let res = await adminFetch(baseUrl, session, '/api/admin/password', {
    method: 'POST',
    body: { currentPassword: 'wrong-password', newPassword: 'new-strong-password' },
  });
  assert.equal(res.status, 401);
  res = await adminFetch(baseUrl, session, '/api/admin/password', {
    method: 'POST',
    body: { currentPassword: ADMIN_PASSWORD, newPassword: 'new-strong-password' },
  });
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.reauthRequired, true);

  res = await adminFetch(baseUrl, session, '/api/admin/me');
  assert.equal(res.status, 401);

  const newLogin = await adminLogin(baseUrl, 'new-strong-password');
  assert.equal(newLogin.res.status, 200);
  const oldLogin = await adminLogin(baseUrl, ADMIN_PASSWORD);
  assert.equal(oldLogin.res.status, 401);

  const sessions = app.db.prepare('SELECT COUNT(*) AS c FROM admin_sessions').get().c;
  assert.ok(Number(sessions) >= 1);
});

test('应用重启后令牌、文件记录与管理员会话可恢复，清理任务继续工作', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'postoffice-restart-'));
  const options = {
    dataDir: path.join(root, 'data'),
    sharedRoot: path.join(root, 'shared'),
    adminPassword: ADMIN_PASSWORD,
    quiet: true,
    cleanupOnStart: false,
    cleanupIntervalMs: 0,
    logRequests: false,
  };
  let app = await createApp(options);
  let closed = false;
  t.after(async () => {
    if (!closed) await app.close().catch(() => {});
    await fsp.rm(root, { recursive: true, force: true });
  });
  try {
    let port = await listenSafe(app);
    let baseUrl = `http://127.0.0.1:${port}`;
    let session = await adminLogin(baseUrl);
    const mailbox = await createMailbox(baseUrl, session);
    const token = await createToken(baseUrl, session, mailbox.id);
    const page = await openUploadPage(baseUrl, token);
    const upload = await rawUpload(baseUrl, token, page.cookie, 'restart.jpg', jpegBuffer(1500));
    const uploadData = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(uploadData));

    await app.close();
    closed = true;

    app = await createApp(options);
    closed = false;
    port = await listenSafe(app);
    baseUrl = `http://127.0.0.1:${port}`;

    // 重启后旧管理员会话、文件列表与上传令牌仍有效
    const filesRes = await adminFetch(baseUrl, session, `/api/admin/files?mailboxId=${mailbox.id}&status=active`);
    const filesData = await filesRes.json();
    assert.equal(filesRes.status, 200, JSON.stringify(filesData));
    assert.equal(filesData.total, 1);
    assert.equal(filesData.files[0].originalName, 'restart.jpg');

    const info = await openUploadPage(baseUrl, token);
    assert.equal(info.res.status, 200);

    // 清理任务在重启后仍能处理到期文件
    app.db
      .prepare('UPDATE files SET expire_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), uploadData.file.id);
    const result = await cleanupSession(app);
    assert.ok(result.filesRecycled >= 1);
    assert.equal(app.db.prepare('SELECT status FROM files WHERE id = ?').get(uploadData.file.id).status, 'recycled');
  } finally {
    if (!closed) {
      await app.close().catch(() => {});
      closed = true;
    }
  }
});

test('平台网关 Host 自动转换为应用直连地址，显式公开地址优先', async (t) => {
  const cfg = { publicPort: 29090, publicScheme: 'http' };
  assert.equal(getDirectPublicOrigin({ headers: { host: '192.168.1.10:9999' } }, cfg), 'http://192.168.1.10:29090');
  assert.equal(getDirectPublicOrigin({ headers: { host: '192.168.1.10' } }, cfg), 'http://192.168.1.10:29090');
  assert.equal(
    getDirectPublicOrigin({ headers: { host: '192.168.1.10:29090' } }, cfg),
    'http://192.168.1.10:29090',
  );
  assert.equal(
    getDirectPublicOrigin({ headers: { host: 'nas.example.com' } }, cfg),
    'http://nas.example.com:29090',
  );
  assert.equal(
    getDirectPublicOrigin({ headers: { host: 'nas.example.com:8443' } }, cfg),
    'http://nas.example.com:29090',
  );
  assert.equal(getDirectPublicOrigin({ headers: { host: '192.168.1.10:9999' } }, {}), '');

  const { baseUrl, session, app } = await setup(t, { publicPort: 29090, publicScheme: 'http' });
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id);
  assert.equal(new URL(token.link).origin, 'http://127.0.0.1:29090');
  assert.ok(token.warnings.some((w) => w.includes('http://127.0.0.1:29090')));

  // 设置里的公开地址优先级高于自动地址
  const setRes = await adminFetch(baseUrl, session, '/api/admin/settings', {
    method: 'PUT',
    body: { public_base_url: 'https://nas.example.com' },
  });
  assert.equal(setRes.status, 200);
  const token2 = await createToken(baseUrl, session, mailbox.id);
  assert.equal(new URL(token2.link).origin, 'https://nas.example.com');
  assert.ok(app);
});

test('可访问文件夹：列出多个共享根、浏览子目录并向额外授权目录上传', async (t) => {
  const { baseUrl, session, app, extraRootsDir, sharedRoot } = await setup(t, { extraRoot1: '/volume1/我的照片' });
  const photosRoot = path.join(extraRootsDir, 'Photos');
  await fsp.mkdir(path.join(photosRoot, '2026', 'Trip'), { recursive: true });
  await fsp.mkdir(path.join(extraRootsDir, 'extra-1', 'Album2026'), { recursive: true });

  let res = await adminFetch(baseUrl, session, '/api/admin/storage/roots');
  let data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  const primaryRoot = data.roots.find((r) => r.id === 'primary');
  const photos = data.roots.find((r) => r.id === 'extra:Photos');
  const extraDir = data.roots.find((r) => r.id === 'extra:extra-1');
  assert.ok(primaryRoot?.isPrimary);
  assert.equal(primaryRoot.name, '主共享文件夹');
  assert.ok(photos);
  assert.equal(photos.name, 'Photos');
  assert.equal(photos.available, true);
  assert.equal(photos.writable, true);
  assert.equal(typeof photos.path, 'undefined', 'API 不应暴露容器内物理路径');
  assert.ok(extraDir, '额外安装参数目录应显示为共享根');
  assert.equal(extraDir.name, '我的照片');
  assert.equal(extraDir.available, true);

  res = await adminFetch(baseUrl, session, `/api/admin/storage/dirs?root=${encodeURIComponent('extra:extra-1')}`);
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.deepEqual(data.directories.map((d) => d.name), ['Album2026']);

  res = await adminFetch(baseUrl, session, `/api/admin/storage/dirs?root=${encodeURIComponent('extra:Photos')}`);
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.deepEqual(data.directories.map((d) => d.name), ['2026']);
  assert.equal(data.path, '');
  assert.equal(data.parent, null);

  res = await adminFetch(
    baseUrl,
    session,
    `/api/admin/storage/dirs?root=${encodeURIComponent('extra:Photos')}&path=2026`,
  );
  data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.deepEqual(data.directories.map((d) => d.name), ['Trip']);
  assert.equal(data.parent, '');

  // 不允许用浏览接口或 mailbox 接口逃出根目录
  res = await adminFetch(
    baseUrl,
    session,
    `/api/admin/storage/dirs?root=${encodeURIComponent('extra:Photos')}&path=${encodeURIComponent('../..')}`,
  );
  assert.equal(res.status, 400);
  res = await adminFetch(baseUrl, session, '/api/admin/mailboxes', {
    method: 'POST',
    body: { name: '无效根', rootId: 'extra:Missing', targetDir: 'x' },
  });
  assert.equal(res.status, 404);

  const mailbox = await createMailbox(baseUrl, session, {
    name: '额外目录投递箱',
    rootId: 'extra:Photos',
    targetDir: '2026/Trip/Inbox',
  });
  assert.equal(mailbox.rootId, 'extra:Photos');
  assert.equal(mailbox.rootName, 'Photos');
  const createdDir = path.join(photosRoot, '2026', 'Trip', 'Inbox');
  assert.equal((await fsp.stat(createdDir)).isDirectory(), true);

  const token = await createToken(baseUrl, session, mailbox.id);
  const page = await openUploadPage(baseUrl, token);
  const content = jpegBuffer(2500);
  res = await rawUpload(baseUrl, token, page.cookie, '额外目录照片.jpg', content);
  data = await res.json();
  assert.equal(res.status, 201, JSON.stringify(data));
  const row = app.db.prepare('SELECT * FROM files WHERE id = ?').get(data.file.id);
  assert.equal(row.root_id, 'extra:Photos');
  const stored = path.join(createdDir, row.stored_name);
  assert.deepEqual(await fsp.readFile(stored), content);
  await assert.rejects(fsp.access(path.join(sharedRoot, '2026', 'Trip', 'Inbox', row.stored_name)));

  const filesRes = await adminFetch(baseUrl, session, `/api/admin/files?mailboxId=${mailbox.id}&status=active`);
  const filesData = await filesRes.json();
  assert.equal(filesData.total, 1);
  assert.equal(filesData.files[0].rootId, 'extra:Photos');

  // 下载、回收、恢复到额外根目录
  res = await adminFetch(baseUrl, session, `/api/admin/files/${data.file.id}/download`);
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), content);
  res = await adminFetch(baseUrl, session, `/api/admin/files/${data.file.id}/recycle`, { method: 'POST' });
  assert.equal(res.status, 200);
  await assert.rejects(fsp.access(stored));
  res = await adminFetch(baseUrl, session, `/api/admin/files/${data.file.id}/restore`, { method: 'POST' });
  const restoreData = await res.json();
  assert.equal(res.status, 200, JSON.stringify(restoreData));
  assert.equal(restoreData.file.status, 'active');
  assert.equal(restoreData.file.rootId, 'extra:Photos');
  assert.deepEqual(await fsp.readFile(stored), content);
});

test('共享根列表隐藏整卷目录、按文件夹名去重并显示主文件夹真实名称', async (t) => {
  const { baseUrl, session, extraRootsDir } = await setup(t, {
    primaryRootLabel: '/volume1/照片库',
    extraRoot1: '/volume1/照片库',
    extraRoot2: '/volume1',
  });
  await fsp.mkdir(path.join(extraRootsDir, 'extra-1'), { recursive: true });
  await fsp.mkdir(path.join(extraRootsDir, 'extra-2'), { recursive: true });

  const res = await adminFetch(baseUrl, session, '/api/admin/storage/roots');
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.deepEqual(data.roots.map((r) => r.name), ['照片库']);
  assert.equal(data.roots[0].id, 'primary');
  assert.equal(data.roots[0].name, '照片库');
});

test('目录浏览跳过 # 开头的系统目录，且不能把它设为投递箱目标', async (t) => {
  const { baseUrl, session, sharedRoot } = await setup(t);
  await fsp.mkdir(path.join(sharedRoot, '#recycle'), { recursive: true });
  await fsp.mkdir(path.join(sharedRoot, 'Family'), { recursive: true });

  let res = await adminFetch(baseUrl, session, '/api/admin/storage/dirs?root=primary');
  let data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.deepEqual(data.directories.map((d) => d.name), ['Family']);

  res = await adminFetch(baseUrl, session, '/api/admin/mailboxes', {
    method: 'POST',
    body: { name: '回收站目录', targetDir: '#recycle' },
  });
  assert.equal(res.status, 400);
  data = await res.json();
  assert.equal(data.error.code, 'INVALID_TARGET_DIR');

  res = await adminFetch(
    baseUrl,
    session,
    `/api/admin/storage/dirs?root=primary&path=${encodeURIComponent('#recycle')}`,
  );
  assert.equal(res.status, 400);
});

test('已生成二维码可再次展示，旧随机密钥令牌提示无法恢复', async (t) => {
  const { baseUrl, session, app } = await setup(t);
  const mailbox = await createMailbox(baseUrl, session);
  const token = await createToken(baseUrl, session, mailbox.id, { label: '再次展示测试' });

  let res = await adminFetch(baseUrl, session, `/api/admin/tokens?mailboxId=${mailbox.id}`);
  let data = await res.json();
  const listed = data.tokens.find((item) => item.id === token.tokenId);
  assert.equal(listed.secretReplayable, true);
  assert.ok(!JSON.stringify(data).includes(token.secret));

  res = await adminFetch(baseUrl, session, `/api/admin/tokens/${token.tokenId}/qrcode`);
  const replay = await res.json();
  assert.equal(res.status, 200, JSON.stringify(replay));
  assert.equal(replay.replayed, true);
  assert.equal(new URL(replay.link).hash.slice(1), token.secret);
  assert.match(replay.qrSvg, /<svg/);
  assert.match(replay.qrDataUrl, /^data:image\/svg\+xml;base64,/);
  assert.ok(!JSON.stringify(replay).includes('token_hash'));

  const auditRes = await adminFetch(baseUrl, session, '/api/admin/audit?pageSize=100');
  const auditData = await auditRes.json();
  assert.ok(auditData.logs.some((log) => log.action === 'token.reveal' && log.target === token.tokenId));
  assert.ok(!JSON.stringify(auditData).includes(token.secret));

  // 模拟旧版本随机密钥生成的令牌：哈希不匹配派生密钥
  const oldToken = await createToken(baseUrl, session, mailbox.id, { label: '旧令牌' });
  app.db.prepare('UPDATE tokens SET token_hash = ? WHERE id = ?').run('0'.repeat(64), oldToken.tokenId);
  res = await adminFetch(baseUrl, session, `/api/admin/tokens?mailboxId=${mailbox.id}`);
  data = await res.json();
  const oldListed = data.tokens.find((item) => item.id === oldToken.tokenId);
  assert.equal(oldListed.secretReplayable, false);
  res = await adminFetch(baseUrl, session, `/api/admin/tokens/${oldToken.tokenId}/qrcode`);
  data = await res.json();
  assert.equal(res.status, 409);
  assert.equal(data.error.code, 'TOKEN_SECRET_UNAVAILABLE');
});

test('数据库已加密，管理员口令只存 scrypt 哈希，内部密钥不在数据库中', async (t) => {
  const { app, dataDir } = await setup(t);
  const dbPath = path.join(dataDir, 'postoffice.db');
  const dbBytes = await fsp.readFile(dbPath);
  assert.notEqual(dbBytes.subarray(0, 16).toString('latin1'), 'SQLite format 3\u0000');

  const keyPath = path.join(dataDir, 'secrets.key');
  const secrets = JSON.parse(await fsp.readFile(keyPath, 'utf8'));
  for (const key of ['token_pepper', 'ip_hash_salt', 'audit_secret', 'db_key']) {
    assert.match(secrets[key], /^[0-9a-f]{64}$/);
  }
  const internalRows = app.db
    .prepare("SELECT key FROM settings WHERE key IN ('token_pepper', 'ip_hash_salt', 'audit_secret')")
    .all();
  assert.equal(internalRows.length, 0);
  assert.ok(!dbBytes.includes(Buffer.from(secrets.token_pepper)), '数据库文件中不应出现明文 token_pepper');

  const admin = app.db.prepare('SELECT password_hash, password_salt, password_params FROM admin_users WHERE id = 1').get();
  assert.equal(admin.password_hash.length, 128);
  assert.ok(!admin.password_hash.includes(ADMIN_PASSWORD));
  assert.ok(!dbBytes.includes(Buffer.from(ADMIN_PASSWORD)), '数据库文件中不应出现管理员明文口令');
  assert.match(admin.password_params, /"N":16384/);
});

test('内置隐私政策与技术支持页面可访问，桌面窗口嵌入时按配置放开 frame-ancestors', async (t) => {
  const { baseUrl, app } = await setup(t);
  assert.ok(app);

  let res = await fetch(`${baseUrl}/privacy`);
  let html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /隐私政策/);
  assert.match(html, /管理员口令/);
  assert.match(html, /build 13/);
  assert.match(html, /javen\.zou@outlook\.com/);
  assert.match(html, /po_privacy_consent/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);

  res = await fetch(`${baseUrl}/support`);
  html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /技术支持/);
  assert.match(html, /secrets\.key/);
  assert.match(html, /javen\.zou@outlook\.com/);
  assert.match(html, /隐私政策确认/);

  res = await fetch(`${baseUrl}/assets/privacy-consent.js`);
  const consentScript = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.match(consentScript, /po_privacy_consent/);
  assert.match(consentScript, /POLICY_VERSION = '2026-12-25'/);
  assert.match(consentScript, /whenAccepted/);

  res = await fetch(`${baseUrl}/u/abcdefgh12345678`);
  html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /class="privacy-pending"/);
  assert.match(html, /data-privacy-surface="文件投递页"/);
  assert.match(html, /src="\/assets\/privacy-consent\.js"/);

  const embedded = await setup(t, { allowEmbed: true });
  res = await fetch(`${embedded.baseUrl}/admin/`);
  assert.equal(res.status, 200);
  html = await res.text();
  assert.match(html, /class="privacy-pending"/);
  assert.match(html, /src="\/assets\/privacy-consent\.js"/);
  assert.equal(res.headers.get('x-frame-options'), null);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /http:\/\/127\.0\.0\.1:\*/);
});

test('旧版明文数据库升级为加密数据库时保留内部密钥与已有令牌', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'postoffice-legacy-encrypt-'));
  const dataDir = path.join(root, 'data');
  const sharedRoot = path.join(root, 'shared');
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.mkdir(sharedRoot, { recursive: true });
  const dbPath = path.join(dataDir, 'postoffice.db');
  const pepper = crypto.randomBytes(32).toString('hex');
  const ipSalt = crypto.randomBytes(32).toString('hex');
  const auditSecret = crypto.randomBytes(32).toString('hex');
  const tokenId = 'legacy-token-0001';
  const secret = 'legacy-upload-secret';
  const tokenHash = crypto.createHmac('sha256', pepper).update(secret).digest('hex');
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();

  const raw = new DatabaseSync(dbPath);
  raw.exec(fs.readFileSync(path.join(process.cwd(), 'src', 'migrations', '001_init.sql'), 'utf8'));
  raw.exec(fs.readFileSync(path.join(process.cwd(), 'src', 'migrations', '002_shared_roots.sql'), 'utf8'));
  raw.exec('PRAGMA user_version = 2');
  const insertSetting = raw.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  insertSetting.run('token_pepper', pepper);
  insertSetting.run('ip_hash_salt', ipSalt);
  insertSetting.run('audit_secret', auditSecret);
  raw
    .prepare(
      `INSERT INTO mailboxes
       (id, name, target_dir, max_file_size, max_token_total, default_expire_days, one_time_enabled, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('mb-legacy-encrypt', '旧版加密迁移', 'Legacy/Inbox', 1024 * 1024, 2 * 1024 * 1024, 30, 1, 'active', now, now);
  raw
    .prepare(
      `INSERT INTO tokens
       (id, token_hash, mailbox_id, type, label, expires_at, max_total_size, used_bytes, status, created_at)
       VALUES (?, ?, ?, 'normal', NULL, ?, ?, 0, 'active', ?)`,
    )
    .run(tokenId, tokenHash, 'mb-legacy-encrypt', expiresAt, 1024 * 1024, now);
  raw.close();

  const app = await createApp({
    dataDir,
    sharedRoot,
    adminPassword: 'legacy-password-123',
    quiet: true,
    cleanupOnStart: false,
    cleanupIntervalMs: 0,
    logRequests: false,
  });
  let closed = false;
  t.after(async () => {
    if (!closed) await app.close().catch(() => {});
    await fsp.rm(root, { recursive: true, force: true });
  });
  try {
    const dbBytes = await fsp.readFile(dbPath);
    assert.notEqual(dbBytes.subarray(0, 16).toString('latin1'), 'SQLite format 3\u0000');
    const secrets = JSON.parse(await fsp.readFile(path.join(dataDir, 'secrets.key'), 'utf8'));
    assert.equal(secrets.token_pepper, pepper);
    assert.equal(secrets.ip_hash_salt, ipSalt);
    assert.equal(secrets.audit_secret, auditSecret);
    const leftover = app.db
      .prepare("SELECT key FROM settings WHERE key IN ('token_pepper', 'ip_hash_salt', 'audit_secret')")
      .all();
    assert.equal(leftover.length, 0);

    const port = await listenSafe(app);
    const page = await openUploadPage(`http://127.0.0.1:${port}`, { tokenId, secret });
    assert.equal(page.res.status, 200);
    assert.equal(page.data.mailboxName, '旧版加密迁移');
  } finally {
    if (!closed) {
      await app.close().catch(() => {});
      closed = true;
    }
  }
});

test('v1 数据库自动迁移到多共享根结构，旧投递箱仍可上传', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'postoffice-migrate-'));
  const dataDir = path.join(root, 'data');
  const sharedRoot = path.join(root, 'shared');
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.mkdir(sharedRoot, { recursive: true });
  const dbPath = path.join(dataDir, 'postoffice.db');
  const raw = new DatabaseSync(dbPath);
  raw.exec(fs.readFileSync(path.join(process.cwd(), 'src', 'migrations', '001_init.sql'), 'utf8'));
  raw.exec('PRAGMA user_version = 1');
  const now = new Date().toISOString();
  raw
    .prepare(
      `INSERT INTO mailboxes
       (id, name, target_dir, max_file_size, max_token_total, default_expire_days, one_time_enabled, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('mb-legacy', '旧投递箱', 'Legacy/Inbox', 1024 * 1024, 2 * 1024 * 1024, 30, 1, 'active', now, now);
  raw.close();

  const app = await createApp({
    dataDir,
    sharedRoot,
    adminPassword: 'legacy-password-123',
    quiet: true,
    cleanupOnStart: false,
    cleanupIntervalMs: 0,
    logRequests: false,
  });
  let closed = false;
  t.after(async () => {
    if (!closed) await app.close().catch(() => {});
    await fsp.rm(root, { recursive: true, force: true });
  });
  try {
    const port = await listenSafe(app);
    const baseUrl = `http://127.0.0.1:${port}`;
    const session = await adminLogin(baseUrl, 'legacy-password-123');
    assert.equal(session.res.status, 200);
    let res = await adminFetch(baseUrl, session, '/api/admin/mailboxes/mb-legacy');
    let data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.mailbox.rootId, 'primary');
    assert.equal(data.mailbox.targetDir, 'Legacy/Inbox');
    const fileCols = app.db.prepare('PRAGMA table_info(files)').all().map((c) => c.name);
    assert.ok(fileCols.includes('root_id'));

    const token = await createToken(baseUrl, session, 'mb-legacy');
    const page = await openUploadPage(baseUrl, token);
    const content = jpegBuffer(1200);
    res = await rawUpload(baseUrl, token, page.cookie, '旧箱照片.jpg', content);
    data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    const row = app.db.prepare('SELECT * FROM files WHERE id = ?').get(data.file.id);
    assert.equal(row.root_id, 'primary');
    assert.deepEqual(await fsp.readFile(path.join(sharedRoot, 'Legacy', 'Inbox', row.stored_name)), content);
  } finally {
    if (!closed) {
      await app.close().catch(() => {});
      closed = true;
    }
  }
});
