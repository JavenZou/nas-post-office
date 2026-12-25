const $ = (id) => document.getElementById(id);

const els = {
  loadingView: $('loadingView'),
  errorView: $('errorView'),
  errorTitle: $('errorTitle'),
  errorMessage: $('errorMessage'),
  retryBtn: $('retryBtn'),
  uploadView: $('uploadView'),
  mailboxEyebrow: $('mailboxEyebrow'),
  mailboxName: $('mailboxName'),
  maxFileSize: $('maxFileSize'),
  remaining: $('remaining'),
  expireDays: $('expireDays'),
  oneTimeNote: $('oneTimeNote'),
  dropZone: $('dropZone'),
  fileInput: $('fileInput'),
  pickBtn: $('pickBtn'),
  limitHint: $('limitHint'),
  allowedHint: $('allowedHint'),
  blockedHint: $('blockedHint'),
  selection: $('selection'),
  fileCount: $('fileCount'),
  addMoreBtn: $('addMoreBtn'),
  clearBtn: $('clearBtn'),
  fileList: $('fileList'),
  uploadBtn: $('uploadBtn'),
  banner: $('banner'),
  successView: $('successView'),
  successTitle: $('successTitle'),
  successMessage: $('successMessage'),
  autoCompleteNote: $('autoCompleteNote'),
  continueBtn: $('continueBtn'),
  finishBtn: $('finishBtn'),
  doneView: $('doneView'),
  doneTitle: $('doneTitle'),
  doneMessage: $('doneMessage'),
  doneBtn: $('doneBtn'),
  elderToggle: $('elderToggle'),
  elderLabel: $('elderLabel'),
};

const state = {
  tokenId: '',
  secret: '',
  info: null,
  files: [],
  nextFileId: 1,
  uploading: false,
  finishing: false,
  completed: false,
  fatalCode: null,
  fatalMessage: '',
  batchSuccess: 0,
  batchFailed: 0,
  sessionHadSuccess: false,
  autoTimer: null,
  autoRemaining: 0,
  tokenStatusAfterFinish: 'active',
};

const TOKEN_FATAL_CODES = new Set([
  'TOKEN_INVALID',
  'TOKEN_EXPIRED',
  'TOKEN_USED',
  'TOKEN_REVOKED',
  'MAILBOX_DISABLED',
  'SESSION_EXPIRED',
]);

const RETRYABLE_CODES = new Set([
  'RATE_LIMITED',
  'NETWORK',
  'UPLOAD_ABORTED',
  'UPLOAD_FAILED',
  'MOVE_FAILED',
]);

const ERROR_COPY = {
  TOKEN_INVALID: ['二维码无效', '这个投递链接不完整或已经失效，请重新扫描管理员提供的二维码。'],
  TOKEN_EXPIRED: ['二维码已过期', '请让管理员重新生成二维码后再试。'],
  TOKEN_USED: ['二维码已使用', '这是一次性二维码，本次投递结束后就已失效。'],
  TOKEN_REVOKED: ['二维码已撤销', '管理员已经撤销了这张二维码。'],
  MAILBOX_DISABLED: ['投递箱已停用', '请联系管理员重新启用投递箱。'],
  ROOT_UNAVAILABLE: ['共享文件夹不可用', '投递箱绑定的共享文件夹当前不可用，请联系管理员重新授权。'],
  RATE_LIMITED: ['操作有点频繁', '请稍等片刻再试。'],
  FILE_TOO_LARGE: ['文件太大', '单个文件超过了投递箱允许的大小。'],
  TOKEN_QUOTA_EXCEEDED: ['本次容量已用完', '这张二维码可上传的总大小已经达到上限。'],
  GLOBAL_QUOTA_EXCEEDED: ['NAS 空间已满', '请管理员清理空间或调整配额后再试。'],
  FILE_TYPE_BLOCKED: ['不支持这种文件', '为了安全，这类文件不能通过投递箱上传。'],
  EMPTY_FILE: ['文件是空的', '空文件无法上传，请换一个文件。'],
  UPLOAD_ABORTED: ['上传中断', '请检查网络连接后重试。'],
  NETWORK: ['无法连接 NAS', '请确认手机和 NAS 在同一个网络，或稍后再试。'],
  SESSION_EXPIRED: ['投递会话已结束', '请重新扫描二维码。'],
  MSG_MISSING: ['没有选择文件', '请先选择至少一个文件。'],
};

function formatBytes(n) {
  const value = Number(n);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = value;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${units[i]}`;
}

function errorCopy(code, fallback) {
  const known = ERROR_COPY[code];
  if (known) return { title: known[0], message: known[1] };
  return {
    title: '投递遇到问题',
    message: fallback || '请稍后重试；如果问题持续出现，请联系 NAS 管理员。',
  };
}

function makeError(code, fallback) {
  const copy = errorCopy(code, fallback);
  const error = new Error(copy.message);
  error.code = code || 'UNKNOWN';
  error.title = copy.title;
  error.userMessage = copy.message;
  return error;
}

function showOnly(view) {
  for (const el of [els.loadingView, els.errorView, els.uploadView, els.successView, els.doneView]) {
    el.classList.toggle('hidden', el !== view);
  }
}

function setErrorView(code, fallback, { retry = false } = {}) {
  const copy = errorCopy(code, fallback);
  els.errorTitle.textContent = copy.title;
  els.errorMessage.textContent = copy.message;
  els.retryBtn.classList.toggle('hidden', !retry);
  showOnly(els.errorView);
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function setBanner(type, text) {
  els.banner.className = `alert alert-${type}`;
  els.banner.textContent = text;
  els.banner.classList.remove('hidden');
}

function hideBanner() {
  els.banner.classList.add('hidden');
  els.banner.textContent = '';
}

async function readErrorResponse(res) {
  let data = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }
  const code = data?.error?.code || `HTTP_${res.status}`;
  const message = data?.error?.message || '';
  return makeError(code, message);
}

function tokenIdFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function secretFromHash() {
  try {
    return decodeURIComponent(window.location.hash.replace(/^#/, ''));
  } catch {
    return '';
  }
}

async function loadInfo() {
  if (!state.tokenId || !state.secret) {
    setErrorView('TOKEN_INVALID', '链接不完整，请重新扫描二维码。');
    return;
  }
  showOnly(els.loadingView);
  try {
    const res = await fetch(`/api/upload/${encodeURIComponent(state.tokenId)}`, {
      headers: { 'X-Upload-Token': state.secret },
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      const err = await readErrorResponse(res);
      setErrorView(err.code, err.userMessage, { retry: res.status === 429 || res.status >= 500 });
      return;
    }
    state.info = await res.json();
    renderInfo();
    showOnly(els.uploadView);
  } catch {
    setErrorView('NETWORK', '', { retry: true });
  }
}

function renderInfo() {
  const info = state.info;
  document.title = `${info.mailboxName} · NAS 小邮局`;
  els.mailboxName.textContent = info.mailboxName;
  els.mailboxEyebrow.textContent = info.mailboxName;
  els.maxFileSize.textContent = formatBytes(info.maxFileSize);
  els.expireDays.textContent = `${info.fileExpireDays} 天`;
  renderRemaining();
  els.oneTimeNote.classList.toggle('hidden', !info.oneTime);
  if (info.oneTime) {
    const span = els.oneTimeNote.querySelector('span');
    const auto = Number(info.oneTimeAutoCompleteSeconds) || 0;
    if (span) {
      span.textContent =
        auto > 0
          ? `这是一次性二维码：本次投递结束后会立即失效（成功上传后若不再继续操作，约 ${auto} 秒自动结束）。`
          : '这是一次性二维码：本次投递结束后会立即失效。';
    }
  }
  const blocked = info.blockedExtensions || [];
  els.blockedHint.textContent = blocked.length
    ? `默认不支持：${blocked.map((x) => `.${x}`).join('、')} 等可执行或主动内容文件；管理员可在设置中调整。`
    : '管理员未限制文件扩展名，请仍然只上传可信文件。';
  els.allowedHint.textContent = `单个文件不超过 ${formatBytes(info.maxFileSize)}，一次可以选择多个文件。`;
  els.limitHint.textContent = `最大 ${formatBytes(info.maxFileSize)} · 本次剩余 ${formatBytes(info.tokenRemainingBytes)}`;
  if (Number(info.tokenRemainingBytes) <= 0) {
    setBanner('warn', '本次投递容量已经用完，无法继续选择或上传文件。');
  }
  refreshControls();
}

function renderRemaining() {
  if (!state.info) return;
  els.remaining.textContent = formatBytes(state.info.tokenRemainingBytes);
  els.limitHint.textContent = `最大 ${formatBytes(state.info.maxFileSize)} · 本次剩余 ${formatBytes(state.info.tokenRemainingBytes)}`;
}

function extensionOf(name) {
  const base = String(name || '');
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

function addFiles(fileList) {
  if (!state.info || state.uploading) return;
  if (Number(state.info.tokenRemainingBytes) <= 0) {
    setBanner('warn', '本次投递容量已经用完，无法再添加文件。');
    return;
  }
  const blocked = new Set(state.info.blockedExtensions || []);
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  let invalid = 0;
  for (const file of incoming) {
    const ext = extensionOf(file.name);
    let error = null;
    if (!file.size) error = '空文件无法上传';
    else if (file.size > Number(state.info.maxFileSize)) {
      error = `超过单文件上限 ${formatBytes(state.info.maxFileSize)}`;
    } else if (ext && blocked.has(ext)) {
      error = `不支持 .${ext} 类型文件`;
    }
    if (error) invalid += 1;
    state.files.push({
      id: state.nextFileId++,
      file,
      status: error ? 'error' : 'pending',
      progress: 0,
      error,
      retryable: false,
      node: null,
      xhr: null,
    });
  }
  renderFiles();
  if (state.files.length) {
    hideBanner();
  }
  const pendingTotal = state.files
    .filter((item) => item.status === 'pending')
    .reduce((sum, item) => sum + item.file.size, 0);
  if (pendingTotal > Number(state.info.tokenRemainingBytes)) {
    setBanner(
      'warn',
      `所选文件合计 ${formatBytes(pendingTotal)}，超过了本次剩余容量 ${formatBytes(state.info.tokenRemainingBytes)}，超出部分会上传失败。`,
    );
  } else if (invalid > 0 && !state.files.some((item) => item.status === 'pending')) {
    setBanner('error', '没有可上传的文件，请查看下方文件提示。');
  }
}

function renderFiles() {
  els.fileList.replaceChildren();
  for (const item of state.files) {
    const li = document.createElement('li');
    li.className = 'file-item';
    li.dataset.id = String(item.id);

    const glyph = document.createElement('div');
    glyph.className = 'file-glyph';
    const ext = extensionOf(item.file.name);
    glyph.textContent = ext ? ext.toUpperCase().slice(0, 4) : 'FILE';

    const main = document.createElement('div');
    main.className = 'file-main';

    const top = document.createElement('div');
    top.className = 'file-top';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = item.file.name;
    name.title = item.file.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = formatBytes(item.file.size);
    top.append(name, size);

    const status = document.createElement('div');
    status.className = 'file-status';

    const track = document.createElement('div');
    track.className = 'progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', `${item.file.name} 上传进度`);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(item.progress || 0));
    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    bar.style.width = `${item.progress || 0}%`;
    track.append(bar);

    main.append(top, status, track);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn file-remove';
    remove.setAttribute('aria-label', `移除 ${item.file.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      if (state.uploading) return;
      state.files = state.files.filter((x) => x.id !== item.id);
      hideBanner();
      renderFiles();
    });

    li.append(glyph, main, remove);
    els.fileList.append(li);
    item.node = { li, status, track, bar, remove };
    updateFileNode(item);
  }
  refreshControls();
}

function updateFileNode(item) {
  if (!item.node) return;
  const { li, status, track, bar, remove } = item.node;
  li.classList.toggle('is-error', item.status === 'error');
  li.classList.toggle('is-done', item.status === 'done');
  status.classList.toggle('error', item.status === 'error');
  status.classList.toggle('done', item.status === 'done');
  const pct = Math.max(0, Math.min(100, Math.round(item.progress || 0)));
  bar.style.width = `${pct}%`;
  track.setAttribute('aria-valuenow', String(pct));
  if (item.status === 'pending') {
    status.textContent = '等待上传';
  } else if (item.status === 'uploading') {
    status.textContent = pct >= 100 ? '正在校验并保存…' : `正在上传 ${pct}%`;
  } else if (item.status === 'done') {
    status.textContent = '已送达 NAS';
  } else if (item.status === 'error') {
    status.textContent = item.error || '上传失败';
  }
  remove.classList.toggle('hidden', state.uploading || item.status === 'uploading');
}

function candidateItems() {
  return state.files.filter(
    (item) => item.status === 'pending' || (item.status === 'error' && item.retryable),
  );
}

function refreshControls() {
  const files = state.files;
  const candidates = candidateItems();
  const remaining = Number(state.info?.tokenRemainingBytes ?? 0);
  els.selection.classList.toggle('hidden', files.length === 0);
  // 选中文件后收起大选择区，让“开始上传”成为唯一主按钮；需要加文件时用“继续添加”
  els.dropZone.classList.toggle('hidden', files.length > 0);
  els.fileCount.textContent = String(files.length);
  els.pickBtn.disabled = state.uploading || remaining <= 0;
  els.fileInput.disabled = state.uploading || remaining <= 0;
  els.addMoreBtn.disabled = state.uploading;
  els.clearBtn.disabled = state.uploading;
  els.uploadBtn.disabled = state.uploading || candidates.length === 0 || remaining <= 0;

  if (state.uploading) {
    els.uploadBtn.textContent = '正在上传，请稍候…';
  } else if (candidates.length === 0) {
    els.uploadBtn.textContent = '开始上传';
  } else {
    const retryOnly = files.every((item) => item.status === 'pending' || item.status === 'error') &&
      files.some((item) => item.status === 'error' && item.retryable) &&
      !files.some((item) => item.status === 'pending');
    els.uploadBtn.textContent = retryOnly
      ? `重试未完成文件（${candidates.length}）`
      : `开始上传（${candidates.length} 个文件）`;
  }
  for (const item of files) updateFileNode(item);
}

function uploadOne(item) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    item.xhr = xhr;
    xhr.open('POST', `/api/upload/${encodeURIComponent(state.tokenId)}`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Upload-Token', state.secret);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(item.file.name));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    item.status = 'uploading';
    item.progress = 0;
    item.error = null;
    updateFileNode(item);

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      const pct = Math.min(99, Math.floor((event.loaded / event.total) * 100));
      if (pct !== item.progress) {
        item.progress = pct;
        updateFileNode(item);
      }
    });

    xhr.addEventListener('load', () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data?.file) {
        item.progress = 100;
        resolve(data);
        return;
      }
      const code = data?.error?.code || `HTTP_${xhr.status}`;
      const err = makeError(code, data?.error?.message);
      if (code === 'RATE_LIMITED') {
        const retry = Number(xhr.getResponseHeader('Retry-After'));
        if (Number.isFinite(retry) && retry > 0) {
          err.userMessage = `操作有点频繁，请 ${retry} 秒后再试。`;
        }
      }
      reject(err);
    });
    xhr.addEventListener('error', () => reject(makeError('NETWORK')));
    xhr.addEventListener('abort', () => reject(makeError('UPLOAD_ABORTED')));
    xhr.addEventListener('timeout', () => reject(makeError('UPLOAD_ABORTED')));
    xhr.send(item.file);
  });
}

async function startUpload() {
  if (state.uploading || !state.info) return;
  const candidates = candidateItems();
  if (!candidates.length) return;
  state.uploading = true;
  state.batchSuccess = 0;
  state.batchFailed = 0;
  state.fatalCode = null;
  state.fatalMessage = '';
  hideBanner();
  els.uploadBtn.disabled = true;
  for (const item of candidates) {
    item.status = 'pending';
    item.progress = 0;
    item.error = null;
    item.retryable = false;
    updateFileNode(item);
  }
  refreshControls();
  state.uploadBtnLabel = els.uploadBtn.textContent;

  let index = 0;
  const concurrency = Math.max(1, Math.min(Number(state.info.uploadConcurrency) || 2, candidates.length));
  async function worker() {
    while (!state.fatalCode) {
      const item = candidates[index];
      index += 1;
      if (!item) break;
      try {
        const data = await uploadOne(item);
        item.status = 'done';
        item.progress = 100;
        item.error = null;
        item.fileId = data.file?.id;
        state.batchSuccess += 1;
        state.sessionHadSuccess = true;
        if (typeof data.tokenRemainingBytes === 'number') {
          state.info.tokenRemainingBytes = data.tokenRemainingBytes;
          renderRemaining();
        }
      } catch (err) {
        item.status = 'error';
        item.error = err.userMessage || err.message || '上传失败';
        item.retryable = RETRYABLE_CODES.has(err.code);
        state.batchFailed += 1;
        if (TOKEN_FATAL_CODES.has(err.code)) {
          state.fatalCode = err.code;
          state.fatalMessage = err.userMessage || err.message;
        }
      }
      updateFileNode(item);
      refreshControls();
      if (state.info.tokenRemainingBytes <= 0) {
        // 容量已满：保留当前状态，后续文件由服务器进一步拒绝
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  state.uploading = false;

  for (const item of candidates) {
    if (item.status === 'pending') {
      item.status = 'error';
      item.error = state.fatalMessage || '上传已取消';
      item.retryable = false;
      updateFileNode(item);
    }
  }
  refreshControls();

  if (state.fatalCode && state.batchSuccess === 0) {
    showOnly(els.errorView);
    setErrorView(state.fatalCode, state.fatalMessage, { retry: false });
    return;
  }
  if (state.batchSuccess > 0) {
    showSuccess();
    return;
  }
  if (state.fatalCode) {
    setBanner('error', state.fatalMessage || '二维码已失效，请重新扫码。');
    return;
  }
  if (state.batchFailed > 0) {
    setBanner('error', `有 ${state.batchFailed} 个文件没有上传成功，请查看文件提示后重试。`);
    const retryable = candidates.some((item) => item.retryable);
    if (!retryable) els.uploadBtn.disabled = true;
  }
}

function cancelAutoComplete() {
  if (state.autoTimer) {
    clearInterval(state.autoTimer);
    state.autoTimer = null;
  }
}

function updateAutoNote() {
  if (!state.info || !state.info.oneTime) {
    els.autoCompleteNote.classList.add('hidden');
    return;
  }
  els.autoCompleteNote.classList.remove('hidden');
  const auto = Number(state.info.oneTimeAutoCompleteSeconds) || 0;
  if (auto <= 0) {
    els.autoCompleteNote.textContent = '点击“完成投递”后，这张一次性二维码会立即失效。';
    return;
  }
  if (state.autoRemaining > 0) {
    els.autoCompleteNote.textContent = `本次投递将在 ${state.autoRemaining} 秒后自动结束，二维码随之失效。点击“继续上传”可继续添加文件。`;
  } else {
    els.autoCompleteNote.textContent = '正在结束本次投递…';
  }
}

function startAutoComplete() {
  cancelAutoComplete();
  if (!state.info?.oneTime) {
    updateAutoNote();
    return;
  }
  const auto = Number(state.info.oneTimeAutoCompleteSeconds) || 0;
  state.autoRemaining = auto;
  if (auto <= 0) {
    updateAutoNote();
    return;
  }
  updateAutoNote();
  state.autoTimer = setInterval(() => {
    state.autoRemaining -= 1;
    updateAutoNote();
    if (state.autoRemaining <= 0) {
      cancelAutoComplete();
      finishDelivery(true);
    }
  }, 1000);
}

function showSuccess() {
  cancelAutoComplete();
  state.finishing = false;
  els.continueBtn.disabled = false;
  els.finishBtn.disabled = false;
  els.finishBtn.textContent = state.info.oneTime ? '完成投递' : '完成';
  els.continueBtn.classList.toggle('hidden', state.batchFailed > 0 && state.batchSuccess === 0);
  const failedNote =
    state.batchFailed > 0 ? `另有 ${state.batchFailed} 个文件没有上传成功，可点击“继续上传”重新选择。` : '';
  els.successTitle.textContent = '已送达';
  els.successMessage.textContent = `成功投递 ${state.batchSuccess} 个文件到「${state.info.mailboxName}」。${failedNote}`;
  showOnly(els.successView);
  window.scrollTo({ top: 0, behavior: 'auto' });
  startAutoComplete();
  els.finishBtn.focus({ preventScroll: true });
}

async function finishDelivery(automatic = false) {
  if (state.finishing || state.completed) return;
  state.finishing = true;
  cancelAutoComplete();
  els.finishBtn.disabled = true;
  els.continueBtn.disabled = true;
  if (automatic) els.autoCompleteNote.textContent = '正在结束本次投递…';
  try {
    const res = await fetch(
      `/api/upload/${encodeURIComponent(state.tokenId)}/complete`,
      {
        method: 'POST',
        headers: { 'X-Upload-Token': state.secret },
        credentials: 'same-origin',
        cache: 'no-store',
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data?.error || {};
      throw makeError(err.code || `HTTP_${res.status}`, err.message);
    }
    state.completed = true;
    state.tokenStatusAfterFinish = data.tokenStatus || 'active';
    showDone(data.tokenStatus || 'active');
  } catch (err) {
    state.finishing = false;
    els.finishBtn.disabled = false;
    els.continueBtn.disabled = false;
    if (!els.autoCompleteNote.classList.contains('hidden')) {
      els.autoCompleteNote.textContent = `自动结束没有成功（${err.userMessage || err.message}），请点击“完成投递”手动重试。`;
    } else {
      setBanner('error', `未能结束投递：${err.userMessage || err.message}`);
    }
  }
}

function showDone(tokenStatus) {
  els.doneTitle.textContent = '投递完成';
  const oneTime = !!state.info?.oneTime;
  if (tokenStatus === 'used' || oneTime) {
    els.doneMessage.textContent = '一次性二维码已失效，二维码对应的投递会话已经结束。感谢使用 NAS 小邮局。';
    els.doneBtn.textContent = '关闭页面';
    els.doneBtn.dataset.mode = 'close';
  } else if (tokenStatus === 'active') {
    els.doneMessage.textContent = '本次上传会话已结束。这张普通二维码在有效期内仍然可用，需要时可重新打开链接继续投递。';
    els.doneBtn.textContent = '继续投递';
    els.doneBtn.dataset.mode = 'again';
  } else {
    els.doneMessage.textContent = '二维码已失效。感谢使用 NAS 小邮局。';
    els.doneBtn.textContent = '关闭页面';
    els.doneBtn.dataset.mode = 'close';
  }
  els.doneBtn.disabled = false;
  showOnly(els.doneView);
  els.doneBtn.focus({ preventScroll: true });
}

function continueUpload() {
  cancelAutoComplete();
  hideBanner();
  state.finishing = false;
  state.files = [];
  state.batchSuccess = 0;
  state.batchFailed = 0;
  state.fatalCode = null;
  renderFiles();
  showOnly(els.uploadView);
  renderRemaining();
  if (Number(state.info.tokenRemainingBytes) <= 0) {
    setBanner('warn', '本次投递容量已经用完，无法继续选择文件。');
  }
  refreshControls();
  els.pickBtn.focus({ preventScroll: true });
}

function bindEvents() {
  els.retryBtn.addEventListener('click', () => window.location.reload());
  els.pickBtn.addEventListener('click', () => els.fileInput.click());
  els.addMoreBtn.addEventListener('click', () => {
    if (!state.uploading && Number(state.info?.tokenRemainingBytes ?? 0) > 0) els.fileInput.click();
  });
  els.fileInput.addEventListener('change', () => {
    addFiles(els.fileInput.files);
    els.fileInput.value = '';
  });
  els.clearBtn.addEventListener('click', () => {
    if (state.uploading) return;
    state.files = [];
    hideBanner();
    renderFiles();
  });
  els.uploadBtn.addEventListener('click', startUpload);
  els.continueBtn.addEventListener('click', continueUpload);
  els.finishBtn.addEventListener('click', () => finishDelivery(false));
  els.doneBtn.addEventListener('click', () => {
    if (els.doneBtn.dataset.mode === 'again') {
      window.location.reload();
    } else {
      window.close();
      els.doneBtn.disabled = true;
      els.doneBtn.textContent = '可以关闭此页面了';
    }
  });

  // 拖拽上传
  for (const target of [document.body, els.dropZone]) {
    target.addEventListener('dragover', (event) => {
      if (!state.info || state.uploading || Number(state.info.tokenRemainingBytes) <= 0) return;
      if (!els.uploadView || els.uploadView.classList.contains('hidden')) return;
      event.preventDefault();
      els.dropZone.classList.add('dragging');
    });
    target.addEventListener('dragleave', (event) => {
      if (event.target === els.dropZone || !els.dropZone.contains(event.relatedTarget)) {
        els.dropZone.classList.remove('dragging');
      }
    });
    target.addEventListener('drop', (event) => {
      if (!state.info || state.uploading) return;
      if (!els.uploadView || els.uploadView.classList.contains('hidden')) return;
      event.preventDefault();
      els.dropZone.classList.remove('dragging');
      if (event.dataTransfer?.files?.length) addFiles(event.dataTransfer.files);
    });
  }

  // 长辈模式
  let elder = false;
  try {
    elder = window.localStorage.getItem('po_elder') === '1';
  } catch {
    elder = false;
  }
  function applyElder(value) {
    document.body.classList.toggle('elder', value);
    els.elderToggle.setAttribute('aria-pressed', value ? 'true' : 'false');
    els.elderLabel.textContent = value ? '标准模式' : '长辈模式';
  }
  applyElder(elder);
  els.elderToggle.addEventListener('click', () => {
    elder = !document.body.classList.contains('elder');
    applyElder(elder);
    try {
      window.localStorage.setItem('po_elder', elder ? '1' : '0');
    } catch {
      // 忽略隐私模式下的存储失败
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.uploading) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  // 一次性二维码：用户成功上传后直接关闭/刷新页面，也结束本次会话
  window.addEventListener('pagehide', () => {
    if (
      state.info?.oneTime &&
      state.sessionHadSuccess &&
      !state.completed &&
      state.secret &&
      !state.uploading
    ) {
      try {
        fetch(`/api/upload/${encodeURIComponent(state.tokenId)}/complete`, {
          method: 'POST',
          headers: { 'X-Upload-Token': state.secret },
          credentials: 'same-origin',
          keepalive: true,
        }).catch(() => {});
      } catch {
        // 页面正在卸载，忽略失败
      }
    }
  });
}

function init() {
  state.tokenId = tokenIdFromPath();
  state.secret = secretFromHash();
  bindEvents();
  loadInfo();
}

// Do not validate the token, create an upload session or accept files until
// this browser has recorded an explicit first-use acknowledgement.
window.POPrivacyConsent.whenAccepted(init);
