import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  DEFAULT_SETTINGS,
  INTERNAL_SETTING_KEYS,
  SETTING_RULES,
  normalizeSetting,
  parseSettingValue,
} from './config.js';
import { hashPassword, checkPasswordPolicy } from './security.js';
import { nowIso, truncate } from './util.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const SECRET_FILE_NAME = 'secrets.key';
const SECRET_KEYS = ['token_pepper', 'ip_hash_salt', 'audit_secret', 'db_key'];
const LEGACY_INTERNAL_KEYS = ['token_pepper', 'ip_hash_salt', 'audit_secret'];
const secretStores = new WeakMap();

function randomSecretHex() {
  return crypto.randomBytes(32).toString('hex');
}

function isValidSecret(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

function readSecretFile(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('密钥文件格式不正确');
    }
    return parsed;
  } catch (err) {
    throw new Error(
      `无法读取密钥文件 ${filePath}：${err.message}。请从备份恢复 secrets.key，否则加密数据库无法打开。`,
    );
  }
}

function writeSecretFile(filePath, secrets) {
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(tempPath, 0o600);
  } catch {
    // Windows 上无 Unix 权限位，忽略
  }
  fs.renameSync(tempPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
}

function readLegacySecrets(db) {
  const out = {};
  if (!db) return out;
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
    if (!table) return out;
    for (const key of LEGACY_INTERNAL_KEYS) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      if (isValidSecret(row?.value)) out[key] = row.value;
    }
  } catch {
    // 旧数据库结构异常时交由后续打开流程报错
  }
  return out;
}

function loadSecrets(keyPath, { legacyDb = null, create = false, strict = false } = {}) {
  const exists = fs.existsSync(keyPath);
  if (!exists && !create) {
    throw new Error(
      `数据库已加密，但未找到密钥文件 ${keyPath}。请恢复应用数据目录中的 secrets.key；没有密钥文件无法打开数据库。`,
    );
  }
  let secrets = exists ? readSecretFile(keyPath) : {};
  if (strict) {
    for (const key of SECRET_KEYS) {
      if (!isValidSecret(secrets[key])) {
        throw new Error(`密钥文件缺少有效的 ${key}，无法打开加密数据库。请恢复完整的 secrets.key。`);
      }
    }
    return secrets;
  }
  const legacy = readLegacySecrets(legacyDb);
  let changed = !exists;
  for (const key of SECRET_KEYS) {
    if (isValidSecret(secrets[key])) continue;
    secrets[key] = isValidSecret(legacy[key]) ? legacy[key] : randomSecretHex();
    changed = true;
  }
  if (changed) writeSecretFile(keyPath, secrets);
  return secrets;
}

function cleanupLegacySecrets(db) {
  if (!db) return;
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get();
    if (!table) return;
    db.prepare(
      "DELETE FROM settings WHERE key IN ('token_pepper', 'ip_hash_salt', 'audit_secret')",
    ).run();
  } catch {
    // ignore
  }
}

function isPlaintextSqlite(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    const bytes = fs.readSync(fd, header, 0, 16, 0);
    return bytes === 16 && header.toString('latin1') === 'SQLite format 3\u0000';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function hardenDataPermissions(dataDir, dbPath, keyPath) {
  try {
    fs.chmodSync(dataDir, 0o700);
  } catch {
    // Windows 上忽略
  }
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, keyPath]) {
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // 文件尚未创建或平台不支持
    }
  }
}

function secretFor(db, name) {
  const secrets = secretStores.get(db);
  const value = secrets?.[name];
  if (!isValidSecret(value)) throw new Error(`${name} 未初始化`);
  return value;
}

function openEncryptedDatabase(dbPath, dbKey) {
  const db = new Database(dbPath);
  try {
    db.pragma(`key='${dbKey}'`);
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('secure_delete = ON');
    // 触发一次真实读取，密钥不正确时尽早报错
    db.prepare('PRAGMA user_version').get();
    return db;
  } catch (err) {
    try {
      db.close();
    } catch {
      // ignore
    }
    throw new Error(
      `无法打开加密数据库：${err.message}。请确认应用数据目录中的 secrets.key 完整且未被替换。`,
    );
  }
}

export function openDatabase(config) {
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(config.dataDir, 'postoffice.db');
  const keyPath = path.join(config.dataDir, SECRET_FILE_NAME);

  let exists = fs.existsSync(dbPath);
  if (exists) {
    try {
      if (fs.statSync(dbPath).size === 0) {
        fs.rmSync(dbPath, { force: true });
        fs.rmSync(`${dbPath}-wal`, { force: true });
        fs.rmSync(`${dbPath}-shm`, { force: true });
        exists = false;
      }
    } catch {
      // ignore
    }
  }

  let secrets;
  if (exists && isPlaintextSqlite(dbPath)) {
    // 旧版本未加密数据库：迁移内部密钥到 secrets.key，然后原地加密。
    const plain = new Database(dbPath);
    try {
      secrets = loadSecrets(keyPath, { legacyDb: plain, create: true });
      cleanupLegacySecrets(plain);
      try {
        plain.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore
      }
      try {
        plain.pragma('journal_mode = DELETE');
      } catch {
        // ignore
      }
      plain.pragma(`rekey='${secrets.db_key}'`);
    } finally {
      try {
        plain.close();
      } catch {
        // ignore
      }
    }
    // 清除可能残留的明文 WAL/SHM。
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  } else if (exists) {
    secrets = loadSecrets(keyPath, { create: false, strict: true });
  } else {
    secrets = loadSecrets(keyPath, { create: true });
  }

  const db = openEncryptedDatabase(dbPath, secrets.db_key);
  secretStores.set(db, secrets);
  runMigrations(db);
  seedDefaults(db, config);
  cleanupLegacySecrets(db);
  hardenDataPermissions(config.dataDir, dbPath, keyPath);
  return db;
}

function runMigrations(db) {
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+.*\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const version = Number(file.match(/^(\d+)/)[1]);
    if (version <= current) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw new Error(`数据库迁移失败 ${file}: ${err.message}`);
    }
  }
}

function seedDefaults(db, config) {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insert.run(key, String(value));
  }
  if (config.publicBaseUrl) {
    try {
      const normalized = normalizeSetting('public_base_url', config.publicBaseUrl);
      const row = db.prepare("SELECT value FROM settings WHERE key = 'public_base_url'").get();
      if (row && !row.value) {
        db.prepare("UPDATE settings SET value = ? WHERE key = 'public_base_url'").run(normalized);
      }
    } catch (err) {
      console.warn(`[warn] POSTOFFICE_PUBLIC_BASE_URL 无效，已忽略: ${err.message}`);
    }
  }

  if (config.adminPassword) {
    const existing = db.prepare('SELECT id FROM admin_users WHERE id = 1').get();
    if (!existing) {
      checkPasswordPolicy(config.adminPassword);
      const pw = hashPassword(config.adminPassword);
      const now = nowIso();
      db.prepare(
        `INSERT INTO admin_users (id, password_hash, password_salt, password_params, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)`,
      ).run(pw.hash, pw.salt, pw.params, now, now);
    }
  }
}

export function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return DEFAULT_SETTINGS[key];
  const rule = SETTING_RULES[key];
  if (INTERNAL_SETTING_KEYS.has(key) || !rule) return row.value;
  const parsed = parseSettingValue(key, row.value);
  return Number.isNaN(parsed) ? DEFAULT_SETTINGS[key] : parsed;
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const rule = SETTING_RULES[key];
    if (!rule || !map.has(key)) {
      out[key] = fallback;
      continue;
    }
    const parsed = parseSettingValue(key, map.get(key));
    out[key] = Number.isNaN(parsed) ? fallback : parsed;
  }
  return out;
}

export function updateSettings(db, patch) {
  const keys = Object.keys(patch || {});
  const statements = [];
  for (const key of keys) {
    if (INTERNAL_SETTING_KEYS.has(key)) continue;
    if (!SETTING_RULES[key]) {
      const err = new Error(`未知设置项: ${key}`);
      err.code = 'UNKNOWN_SETTING';
      throw err;
    }
    const normalized = normalizeSetting(key, patch[key]);
    statements.push([key, normalized]);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const stmt = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    for (const [key, value] of statements) stmt.run(key, value);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  return getSettings(db);
}

export function getAdminUser(db) {
  return db.prepare('SELECT * FROM admin_users WHERE id = 1').get() || null;
}

export function createOrUpdateAdmin(db, password) {
  checkPasswordPolicy(password);
  const pw = hashPassword(password);
  const now = nowIso();
  const existing = getAdminUser(db);
  if (existing) {
    db.prepare(
      'UPDATE admin_users SET password_hash = ?, password_salt = ?, password_params = ?, updated_at = ? WHERE id = 1',
    ).run(pw.hash, pw.salt, pw.params, now);
  } else {
    db.prepare(
      `INSERT INTO admin_users (id, password_hash, password_salt, password_params, created_at, updated_at)
       VALUES (1, ?, ?, ?, ?, ?)`,
    ).run(pw.hash, pw.salt, pw.params, now, now);
  }
}

export function hashTokenSecret(db, secret) {
  const pepper = secretFor(db, 'token_pepper');
  return crypto.createHmac('sha256', pepper).update(String(secret)).digest('hex');
}

/**
 * 由内部密钥和令牌 ID 派生可恢复的上传密钥，用于“已生成二维码再次展示”。
 * 仅保存 HMAC 哈希；旧版本随机生成密钥的令牌无法恢复。
 */
export function deriveTokenSecret(db, tokenId) {
  const pepper = secretFor(db, 'token_pepper');
  const key = crypto
    .createHmac('sha256', pepper)
    .update('nas-post-office/token-secret/v1')
    .digest();
  return crypto.createHmac('sha256', key).update(String(tokenId)).digest('base64url');
}

export function hashIp(db, ip) {
  const salt = secretFor(db, 'ip_hash_salt');
  return crypto.createHmac('sha256', salt).update(String(ip)).digest('hex').slice(0, 32);
}

export function writeAudit(db, { actor, action, target = null, detail = null, ipHash = null }) {
  let detailText = null;
  if (detail !== null && detail !== undefined) {
    try {
      detailText = typeof detail === 'string' ? detail : JSON.stringify(detail);
    } catch {
      detailText = String(detail);
    }
    detailText = truncate(detailText, 4000);
  }
  db.prepare(
    'INSERT INTO audit_logs (actor, action, target, detail, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(truncate(actor, 64), truncate(action, 64), target ? truncate(target, 128) : null, detailText, ipHash, nowIso());
}

/** 同步事务：fn 内不得 await，否则会让其他请求共享同一事务连接。 */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

export function databasePath(config) {
  return path.join(config.dataDir, 'postoffice.db');
}
