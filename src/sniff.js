/**
 * 基于文件内容的 MIME 识别（不信任客户端声明的 Content-Type）。
 * 只识别常见家庭/办公文件类型；无法识别时回退到扩展名映射或 octet-stream。
 */

const EXT_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  flv: 'video/x-flv',
  ts: 'video/mp2t',
  wmv: 'video/x-ms-wmv',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  pdf: 'application/pdf',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  log: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  srt: 'application/x-subrip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',
  dmg: 'application/octet-stream',
};

/** 检测到这些 MIME 时一律拒绝（即使扩展名被改过）。 */
export const BLOCKED_MIME_TYPES = new Set([
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-elf',
  'application/x-sharedlib',
  'application/x-mach-binary',
  'application/java-archive',
  'application/java-vm',
  'application/x-msi',
  'application/x-ms-installer',
  'application/x-bat',
  'application/x-sh',
  'text/x-shellscript',
  'application/javascript',
  'text/javascript',
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/x-shockwave-flash',
]);

function startsWith(buf, bytes) {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

function ascii(buf, start, end) {
  return buf.subarray(start, end).toString('latin1');
}

function extOf(name) {
  const base = String(name || '');
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

function looksLikeText(buf) {
  if (!buf.length) return false;
  let suspicious = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i];
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) suspicious += 1;
  }
  return suspicious / buf.length < 0.02;
}

/**
 * @param {Buffer} buf 文件头部（至少 512 字节，若文件更小则全部）
 * @param {string} filename 原始文件名，仅用于在内容识别不确定时补充判断
 * @returns {string} MIME
 */
export function detectMime(buf, filename = '') {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const ext = extOf(filename);
  const extMime = EXT_MIME[ext] || '';

  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(b, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))
    return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (startsWith(b, [0x42, 0x4d])) return 'image/bmp';
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a]))
    return 'image/tiff';
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12);
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand === 'M4A ' || brand === 'M4B ' || ext === 'm4a') return 'audio/mp4';
    return 'video/mp4';
  }
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    if (ext === 'webm') return 'video/webm';
    if (ext === 'mka') return 'audio/x-matroska';
    return 'video/x-matroska';
  }
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'AVI ') return 'video/x-msvideo';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return 'audio/wav';
  if (startsWith(b, [0x4f, 0x67, 0x67, 0x53])) {
    if (ext === 'ogv') return 'video/ogg';
    return 'audio/ogg';
  }
  if (startsWith(b, [0x66, 0x4c, 0x61, 0x43])) return 'audio/flac';
  if (startsWith(b, [0x49, 0x44, 0x33]) || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0))
    return 'audio/mpeg';
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf';
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]) || startsWith(b, [0x50, 0x4b, 0x07, 0x08])) {
    if (['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'].includes(ext) && extMime) return extMime;
    return 'application/zip';
  }
  if (startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return 'application/vnd.rar';
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return 'application/x-7z-compressed';
  if (startsWith(b, [0x1f, 0x8b])) return 'application/gzip';
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (['doc', 'xls', 'ppt', 'msg'].includes(ext) && extMime) return extMime;
    return 'application/x-ole-storage';
  }
  if (startsWith(b, [0x7f, 0x45, 0x4c, 0x46])) return 'application/x-elf';
  if (startsWith(b, [0x4d, 0x5a])) return 'application/x-msdownload';
  if (startsWith(b, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(b, [0xfe, 0xed, 0xfa, 0xcf]) || startsWith(b, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(b, [0xcf, 0xfa, 0xed, 0xfe]))
    return 'application/java-vm';
  if (startsWith(b, [0xca, 0xfe, 0xba, 0xbe])) return 'application/java-vm';
  if (b.length >= 2 && b[0] === 0x23 && b[1] === 0x21) {
    const head = ascii(b, 0, Math.min(b.length, 64)).toLowerCase();
    if (head.includes('sh') || head.includes('bash') || head.includes('zsh')) return 'text/x-shellscript';
  }
  if (ext === 'svg' && looksLikeText(b)) return 'image/svg+xml';

  if (looksLikeText(b)) {
    // 文本类型按扩展名细化；未知文本按 text/plain 保存
    if (extMime.startsWith('text/') || ['application/json', 'application/xml', 'application/x-subrip'].includes(extMime)) {
      return extMime;
    }
    return 'text/plain';
  }

  // 内容无法确定时，仅对无歧义的扩展名做回退
  if (extMime) return extMime;
  return 'application/octet-stream';
}

/** 本地规则分类（P1 能力，MVP 已内置简单版本）。 */
export function classifyLocal(mime, filename) {
  const m = String(mime || '');
  const ext = extOf(filename);
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  const docMimes = [
    'application/pdf',
    'application/msword',
    'application/vnd.ms-excel',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.',
    'application/vnd.oasis.opendocument.',
    'application/rtf',
    'application/epub+zip',
    'application/x-ole-storage',
  ];
  const docExt = new Set([
    'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub',
    'txt', 'md', 'csv', 'log', 'json', 'xml', 'srt',
  ]);
  if (m.startsWith('text/') || ['application/json', 'application/xml', 'application/x-subrip'].includes(m)) return 'document';
  if (docMimes.some((d) => m.startsWith(d))) return 'document';
  if (docExt.has(ext)) return 'document';
  return 'other';
}

export const CATEGORIES = ['image', 'video', 'document', 'other'];
export const CATEGORY_LABELS = {
  image: '图片',
  video: '视频',
  document: '文档',
  other: '其他',
};
