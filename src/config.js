import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const PUBLIC_DIR = path.join(APP_ROOT, 'public');

export const KIB = 1024;
export const MIB = 1024 * KIB;
export const GIB = 1024 * MIB;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 设置项默认值。数值以字节 / 秒 / 天存储，设置表中保存为字符串。 */
export const DEFAULT_SETTINGS = Object.freeze({
  public_base_url: '',
  default_max_file_size: 2 * GIB,
  default_max_token_total: 2 * GIB,
  default_file_expire_days: 30,
  default_token_ttl_seconds: 1800,
  ip_rate_limit_per_min: 10,
  token_rate_limit_per_min: 60,
  global_rate_limit_per_min: 600,
  extension_blacklist:
    'exe,bat,cmd,msi,scr,ps1,jar,sh,apk,com,pif,vbs,vbe,js,jse,wsf,wsh,hta,lnk,html,htm,svg,xhtml,swf',
  recycle_days: 7,
  global_quota_bytes: 50 * GIB,
  upload_concurrency: 2,
  one_time_idle_seconds: 300,
  one_time_auto_complete_seconds: 30,
  admin_session_hours: 12,
  audit_retention_days: 180,
  // P2 能力，MVP 固定关闭，仅作为配置占位
  ai_enabled: 0,
});

/** 仅服务端内部使用的设置键，管理端 API 不可读写。 */
export const INTERNAL_SETTING_KEYS = new Set([
  'schema_version',
  'token_pepper',
  'ip_hash_salt',
  'audit_secret',
]);

/**
 * 设置校验规则。kind:
 *  - string: 字符串
 *  - int: 整数
 *  - bytes: 字节数
 *  - bool: 0/1
 *  - csv: 逗号分隔列表
 */
export const SETTING_RULES = {
  public_base_url: { kind: 'string', maxLength: 2048 },
  default_max_file_size: { kind: 'bytes', min: 1 * KIB, max: 100 * GIB },
  default_max_token_total: { kind: 'bytes', min: 1 * KIB, max: 100 * GIB },
  default_file_expire_days: { kind: 'int', min: 1, max: 3650 },
  default_token_ttl_seconds: { kind: 'int', min: 600, max: 7200 },
  ip_rate_limit_per_min: { kind: 'int', min: 1, max: 100000 },
  token_rate_limit_per_min: { kind: 'int', min: 1, max: 100000 },
  global_rate_limit_per_min: { kind: 'int', min: 1, max: 1000000 },
  extension_blacklist: { kind: 'csv', maxItems: 200 },
  recycle_days: { kind: 'int', min: 1, max: 365 },
  global_quota_bytes: { kind: 'bytes', min: 1 * KIB, max: 100 * 1024 * GIB },
  upload_concurrency: { kind: 'int', min: 1, max: 6 },
  one_time_idle_seconds: { kind: 'int', min: 30, max: 86400 },
  one_time_auto_complete_seconds: { kind: 'int', min: 0, max: 3600 },
  admin_session_hours: { kind: 'int', min: 1, max: 168 },
  audit_retention_days: { kind: 'int', min: 1, max: 3650 },
  ai_enabled: { kind: 'bool' },
};

export const TOKEN_TTL_MIN = 600;
export const TOKEN_TTL_MAX = 7200;

export function defaultSettings() {
  return { ...DEFAULT_SETTINGS };
}

export function parseSettingValue(key, raw) {
  const rule = SETTING_RULES[key];
  if (!rule) throw new Error(`未知设置项: ${key}`);
  switch (rule.kind) {
    case 'string':
      return typeof raw === 'string' ? raw : String(raw);
    case 'int': {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) return NaN;
      return n;
    }
    case 'bytes': {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) return NaN;
      return n;
    }
    case 'bool':
      return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
    case 'csv':
      return typeof raw === 'string' ? raw : '';
    default:
      return raw;
  }
}

/**
 * 校验并规范化单个设置项。非法时抛出带中文说明的 Error。
 * 返回用于存库的字符串。
 */
export function normalizeSetting(key, raw) {
  const rule = SETTING_RULES[key];
  if (!rule) throw new Error(`未知设置项: ${key}`);
  if (rule.kind === 'string') {
    if (typeof raw !== 'string') throw new Error(`${key} 必须是字符串`);
    const v = raw.trim();
    if (v.length > rule.maxLength) throw new Error(`${key} 超过最大长度`);
    if (key === 'public_base_url' && v) {
      let url;
      try {
        url = new URL(v);
      } catch {
        throw new Error('上传链接主机地址不是有效的 URL');
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('上传链接主机地址只支持 http/https');
      }
      if (url.username || url.password) {
        throw new Error('上传链接主机地址不能包含用户名或密码');
      }
      if (url.search || url.hash) {
        throw new Error('上传链接主机地址不能包含查询参数或片段');
      }
      if (url.pathname && url.pathname !== '/' && url.pathname !== '') {
        throw new Error('上传链接主机地址请只填写协议、域名和端口，不要包含路径');
      }
      return url.origin;
    }
    return v;
  }
  if (rule.kind === 'bool') {
    if (![true, false, 0, 1, '0', '1', 'true', 'false'].includes(raw)) {
      throw new Error(`${key} 必须是 0 或 1`);
    }
    const n = raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
    if (key === 'ai_enabled' && n === 1) {
      throw new Error('AI 分类属于 P2 能力，当前版本默认且只能关闭');
    }
    return String(n);
  }
  if (rule.kind === 'csv') {
    if (typeof raw !== 'string') throw new Error(`${key} 必须是逗号分隔的字符串`);
    const items = raw
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
      .filter(Boolean);
    const uniq = [...new Set(items)];
    if (uniq.length > rule.maxItems) throw new Error(`${key} 条目过多`);
    for (const item of uniq) {
      if (!/^[a-z0-9][a-z0-9+_-]{0,15}$/.test(item)) {
        throw new Error(`扩展名不合法: ${item}`);
      }
    }
    return uniq.join(',');
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new Error(`${key} 必须是整数`);
  if (n < rule.min || n > rule.max) {
    throw new Error(`${key} 超出允许范围 ${rule.min}–${rule.max}`);
  }
  return String(n);
}

export function parseBlacklist(value) {
  return new Set(
    String(value || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const portRaw = overrides.port ?? env.PORT ?? 8080;
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT 配置不合法');
  }
  const dataDir = path.resolve(
    overrides.dataDir ?? env.POSTOFFICE_DATA_DIR ?? path.join(APP_ROOT, 'data'),
  );
  const sharedRoot = path.resolve(
    overrides.sharedRoot ??
      env.POSTOFFICE_SHARED_ROOT ??
      env.UGAPP_SHARED_DIR ??
      path.join(APP_ROOT, 'shared'),
  );
  const extraRootsRaw =
    overrides.extraRootsDir ??
    env.POSTOFFICE_EXTRA_ROOTS_DIR ??
    (env.UGAPP_SHARED_DIR && env.POSTOFFICE_SHARED_ROOT ? env.UGAPP_SHARED_DIR : '');
  const extraRootsDir = extraRootsRaw ? path.resolve(extraRootsRaw) : '';
  const publicPortRaw = overrides.publicPort ?? env.POSTOFFICE_PUBLIC_PORT ?? '';
  let publicPort = null;
  if (publicPortRaw !== '' && publicPortRaw !== null && publicPortRaw !== undefined) {
    const p = Number(publicPortRaw);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error('POSTOFFICE_PUBLIC_PORT 配置不合法');
    }
    publicPort = p;
  }
  const publicSchemeRaw = String(overrides.publicScheme ?? env.POSTOFFICE_PUBLIC_SCHEME ?? '').trim().toLowerCase();
  if (publicSchemeRaw && !['http', 'https'].includes(publicSchemeRaw)) {
    throw new Error('POSTOFFICE_PUBLIC_SCHEME 只支持 http 或 https');
  }
  const extraRootLabels = {};
  for (let i = 1; i <= 4; i += 1) {
    const raw = overrides[`extraRoot${i}`] ?? env[`POSTOFFICE_EXTRA_ROOT_${i}`];
    if (typeof raw === 'string' && raw.trim()) {
      const base = path.basename(raw.trim().replace(/\\/g, '/').replace(/\/+$/, ''));
      if (base) extraRootLabels[`extra-${i}`] = base;
    }
  }
  const appBuild = String(overrides.appBuild ?? env.POSTOFFICE_APP_BUILD ?? '').trim();
  const allowEmbed =
    overrides.allowEmbed !== undefined
      ? !!overrides.allowEmbed
      : /^(1|true|yes)$/i.test(env.POSTOFFICE_ALLOW_EMBED || '');
  const frameAncestors = String(overrides.frameAncestors ?? env.POSTOFFICE_FRAME_ANCESTORS ?? '').trim();
  const primaryLabelRaw = String(
    overrides.primaryRootLabel ?? env.POSTOFFICE_PRIMARY_ROOT_LABEL ?? '',
  ).trim();
  const primaryRootLabel = primaryLabelRaw
    ? path.basename(primaryLabelRaw.replace(/\\/g, '/').replace(/\/+$/, ''))
    : '';
  return {
    host: overrides.host ?? env.HOST ?? '0.0.0.0',
    port,
    dataDir,
    sharedRoot,
    extraRootsDir,
    publicBaseUrl: overrides.publicBaseUrl ?? env.POSTOFFICE_PUBLIC_BASE_URL ?? '',
    publicPort,
    publicScheme: publicSchemeRaw || '',
    extraRootLabels,
    primaryRootLabel,
    appBuild,
    allowEmbed,
    frameAncestors,
    adminPassword: overrides.adminPassword ?? env.POSTOFFICE_ADMIN_PASSWORD ?? '',
    setupCode: overrides.setupCode ?? env.POSTOFFICE_SETUP_CODE ?? '',
    trustProxy:
      overrides.trustProxy ??
      /^(1|true|yes)$/i.test(env.TRUST_PROXY || '') ??
      false,
    logRequests: overrides.logRequests ?? env.POSTOFFICE_LOG_REQUESTS !== '0',
    cleanupIntervalMs:
      overrides.cleanupIntervalMs ?? Number(env.POSTOFFICE_CLEANUP_INTERVAL_MS || 60000),
    cleanupOnStart: overrides.cleanupOnStart ?? true,
    quiet: overrides.quiet ?? false,
    publicDir: overrides.publicDir ?? PUBLIC_DIR,
  };
}
