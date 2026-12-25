const $ = (id) => document.getElementById(id);

const els = {
  appShell: $('appShell'),
  authView: $('authView'),
  consoleView: $('consoleView'),
  pageHead: $('pageHead'),
  view: $('view'),
  nav: $('nav'),
  logoutBtn: $('logoutBtn'),
  modalRoot: $('modalRoot'),
  toastRegion: $('toastRegion'),
  printArea: $('printArea'),
};

const UI_DEFAULTS = {
  public_base_url: '',
  default_max_file_size: 2 * 1024 ** 3,
  default_max_token_total: 2 * 1024 ** 3,
  default_file_expire_days: 30,
  default_token_ttl_seconds: 1800,
  ip_rate_limit_per_min: 10,
  token_rate_limit_per_min: 60,
  global_rate_limit_per_min: 600,
  extension_blacklist: '',
  recycle_days: 7,
  global_quota_bytes: 50 * 1024 ** 3,
  upload_concurrency: 2,
  one_time_idle_seconds: 300,
  one_time_auto_complete_seconds: 30,
  admin_session_hours: 12,
  audit_retention_days: 180,
  ai_enabled: 0,
};

const state = {
  csrf: null,
  version: '',
  runtime: null,
  settings: null,
  authMode: null,
  route: { name: 'mailboxes' },
  renderSeq: 0,
  mailboxes: [],
  stats: null,
  tokens: [],
  mailboxDetail: null,
  fileFilters: { status: 'active', mailboxId: '', category: '', search: '', fromDate: '', toDate: '' },
  filePage: 1,
  filePageSize: 20,
  files: [],
  fileTotal: 0,
  fileTotalPages: 1,
  fileSelected: new Set(),
  audit: { logs: [], page: 1, pageSize: 30, total: 0, action: '' },
};

const ICON_PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M20 20v.01"/>',
  edit: '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 7.5 3 3"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  restore: '<path d="M4 9a8 8 0 1 1 2.3 6.7M4 4v5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-.7 5.5M20 4v7h-7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  print: '<path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>',
  inbox: '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M5.5 5h13l2 8v5a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 18v-5l2-8Z"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  warning: '<path d="M12 9v4M12 17v.1"/><path d="M10.3 4.2 2.7 17.5A1.7 1.7 0 0 0 4.2 20h15.6a1.7 1.7 0 0 0 1.5-2.5L13.7 4.2a2 2 0 0 0-3.4 0Z"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};

function icon(name, cls = 'icon') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtBytes(n) {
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

function mbToBytes(value) {
  return Math.round(Number(value) * 1024 * 1024);
}

function bytesToMb(bytes) {
  return Math.max(1, Math.round(Number(bytes) / (1024 * 1024)));
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function toDatetimeLocal(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extensionOf(name) {
  const base = String(name || '');
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

function categoryLabel(cat) {
  return { image: '图片', video: '视频', document: '文档', other: '其他' }[cat] || '其他';
}

function categoryBadge(cat) {
  return `<span class="badge badge-gray">${esc(categoryLabel(cat))}</span>`;
}

const TOKEN_STATUS = {
  unused: ['未使用', 'badge-green'],
  active: ['有效', 'badge-green'],
  in_use: ['使用中', 'badge-blue'],
  used: ['已使用', 'badge-gray'],
  expired: ['已过期', 'badge-gold'],
  revoked: ['已撤销', 'badge-red'],
  invalid: ['无效', 'badge-red'],
};

function tokenStatusBadge(status) {
  const [label, cls] = TOKEN_STATUS[status] || ['未知', 'badge-gray'];
  return `<span class="badge ${cls}"><span class="dot"></span>${esc(label)}</span>`;
}

const FILE_STATUS = {
  staging: ['处理中', 'badge-gold'],
  active: ['有效', 'badge-green'],
  recycled: ['回收站', 'badge-gold'],
  deleted: ['已删除', 'badge-gray'],
};

function fileStatusBadge(status) {
  const [label, cls] = FILE_STATUS[status] || ['未知', 'badge-gray'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function toast(message, type = 'success', timeoutMs) {
  const node = document.createElement('div');
  node.className = `toast ${type === 'success' ? '' : type}`.trim();
  node.textContent = message;
  els.toastRegion.append(node);
  const ms = timeoutMs ?? (type === 'error' ? 6500 : 3600);
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 210);
  }, ms);
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

let modalState = null;

function closeModal() {
  if (!modalState) return;
  const { backdrop, previousFocus } = modalState;
  modalState = null;
  backdrop.remove();
  document.body.style.overflow = '';
  if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) {
    previousFocus.focus({ preventScroll: true });
  }
}

function openModal({ title, body = '', foot = '', size = '', onMount = null }) {
  closeModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <div class="modal-head">
        <h2 id="modalTitle">${esc(title)}</h2>
        <button type="button" class="icon-btn modal-close" data-modal-close aria-label="关闭">×</button>
      </div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  els.modalRoot.append(backdrop);
  document.body.style.overflow = 'hidden';
  const modal = backdrop.querySelector('.modal');
  const previousFocus = document.activeElement;
  const close = () => closeModal();
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));
  modalState = { backdrop, modal, close, previousFocus };
  if (onMount) onMount(modal, close);
  const target =
    modal.querySelector('[autofocus]') ||
    modal.querySelector('input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)');
  if (target) setTimeout(() => target.focus({ preventScroll: true }), 0);
}

document.addEventListener('keydown', (event) => {
  if (!modalState) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    modalState.close();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...modalState.modal.querySelectorAll(
    'a[href], button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

function confirmDialog({ title, messageHtml, confirmText = '确认', danger = false, onConfirm }) {
  openModal({
    title,
    size: 'modal-sm',
    body: `<p class="confirm-text">${messageHtml}</p>`,
    foot: `
      <button type="button" class="btn btn-secondary" data-modal-close>取消</button>
      <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirmOk">${esc(confirmText)}</button>`,
    onMount(modal, close) {
      const ok = modal.querySelector('#confirmOk');
      ok.addEventListener('click', async () => {
        ok.disabled = true;
        try {
          await onConfirm(close);
        } catch (err) {
          ok.disabled = false;
          toast(err.message || '操作失败', 'error');
        }
      });
    },
  });
}

// ---------------------------------------------------------------------------
// API & auth
// ---------------------------------------------------------------------------

function handleUnauthenticated() {
  if (state.authMode) return;
  state.csrf = null;
  closeModal();
  state.authMode = null;
  els.consoleView.classList.add('hidden');
  els.appShell.classList.add('auth-mode');
  els.authView.classList.remove('hidden');
  showAuth('login', '登录状态已失效，请重新登录。');
}

async function api(pathname, { method = 'GET', body, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (state.csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    h['x-csrf-token'] = state.csrf;
  }
  const res = await fetch(pathname, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `请求失败（${res.status}）`);
    err.code = data?.error?.code || `HTTP_${res.status}`;
    err.status = res.status;
    err.data = data;
    if (res.status === 401) {
      handleUnauthenticated();
    }
    throw err;
  }
  return data;
}

function showAuth(mode, message = '') {
  state.authMode = mode;
  state.csrf = null;
  closeModal();
  document.body.style.overflow = '';
  els.appShell.classList.add('auth-mode');
  els.consoleView.classList.add('hidden');
  els.authView.classList.remove('hidden');
  const setup = mode === 'setup';
  els.authView.innerHTML = `
    <div class="auth-wrap">
      <section class="auth-art" aria-label="NAS 小邮局">
        <div class="auth-brand">
          <img src="/assets/logo.svg" alt="" width="38" height="38">
          <span>NAS 小邮局</span>
        </div>
        <div>
          <h1>让家人朋友，<br>把文件<em>寄到 NAS</em>。</h1>
          <p>投递者不用注册账号，不用安装 App，也不用拥有 NAS。扫一扫二维码，选好文件就能送达。</p>
          <ul class="auth-points">
            <li>每个家庭成员都有独立的投递箱</li>
            <li>支持一次性二维码与自动过期清理</li>
            <li>默认本地运行，文件不离开这台 NAS</li>
          </ul>
        </div>
        <div class="eyebrow" style="color:#e7c68b">LOCAL FIRST · PRIVATE BY DEFAULT</div>
      </section>
      <section class="auth-card">
        <h2>${setup ? '初始化管理员' : '管理员登录'}</h2>
        <p class="auth-desc">${
          setup
            ? '第一次使用，请先用安装码设置一个管理员口令。之后所有投递箱和文件都由你管理。'
            : '输入管理员口令，进入投递箱与文件管理端。'
        }</p>
        <form class="auth-form" id="authForm" novalidate>
          ${
            setup
              ? `<div class="field">
                   <label for="setupCode">安装码</label>
                   <input class="input" id="setupCode" name="setupCode" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="例如 ABCD-1234-EFGH-5678" required>
                 </div>`
              : ''
          }
          <div class="field">
            <label for="password">${setup ? '管理员口令' : '管理员口令'}</label>
            <input class="input" id="password" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" placeholder="${setup ? '至少 8 位' : '请输入口令'}" required>
          </div>
          ${
            setup
              ? `<div class="field">
                   <label for="confirmPassword">确认口令</label>
                   <input class="input" id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" placeholder="再输入一次" required>
                 </div>`
              : ''
          }
          <p class="auth-error" id="authError" role="alert">${esc(message)}</p>
          <button class="btn btn-primary btn-xl btn-block" id="authSubmit" type="submit">${setup ? '设置并进入管理端' : '进入管理端'}</button>
        </form>
        <div class="auth-help">
          ${
            setup
              ? '安装码在 NAS 应用/容器第一次启动日志中输出，只对本次启动有效。使用 <code>docker compose logs postoffice</code> 或应用日志即可查看。'
              : '若忘记口令，可在 NAS 上重置应用数据（会同时丢失投递箱和文件记录）；请先备份数据库。'
          }
        </div>
        <p class="auth-foot">默认本地运行 · 文件不会发送到第三方云服务</p>
      </section>
    </div>`;

  const form = $('authForm');
  const errorEl = $('authError');
  const submit = $('authSubmit');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const password = form.password.value;
    if (setup) {
      const code = form.setupCode.value.trim();
      if (!code) {
        errorEl.textContent = '请填写安装码。';
        form.setupCode.focus();
        return;
      }
      if (password.length < 8) {
        errorEl.textContent = '管理员口令至少 8 位。';
        form.password.focus();
        return;
      }
      if (password !== form.confirmPassword.value) {
        errorEl.textContent = '两次输入的口令不一致。';
        form.confirmPassword.focus();
        return;
      }
    } else if (!password) {
      errorEl.textContent = '请输入管理员口令。';
      form.password.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = setup ? '正在初始化…' : '正在登录…';
    try {
      const res = await fetch(setup ? '/api/admin/setup' : '/api/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(setup ? { setupCode: form.setupCode.value.trim(), password } : { password }),
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errorEl.textContent = data?.error?.message || '操作失败，请稍后再试。';
        submit.disabled = false;
        submit.textContent = setup ? '设置并进入管理端' : '进入管理端';
        return;
      }
      state.csrf = data.csrfToken;
      state.authMode = null;
      await bootConsole();
    } catch {
      errorEl.textContent = '无法连接 NAS，请检查网络后重试。';
      submit.disabled = false;
      submit.textContent = setup ? '设置并进入管理端' : '进入管理端';
    }
  });
  setTimeout(() => (form.setupCode || form.password)?.focus(), 0);
}

async function bootConsole() {
  try {
    const [me, settingsData] = await Promise.all([api('/api/admin/me'), api('/api/admin/settings')]);
    state.csrf = me.csrfToken || state.csrf;
    state.version = me.version;
    state.runtime = me.runtime;
    state.settings = { ...UI_DEFAULTS, ...settingsData.settings };
  } catch (err) {
    if (!state.authMode) {
      showAuth('login', err.status === 401 ? '登录状态已失效，请重新登录。' : '无法连接 NAS，请确认服务已经启动。');
    }
    return;
  }
  state.authMode = null;
  els.appShell.classList.remove('auth-mode');
  els.authView.classList.add('hidden');
  els.consoleView.classList.remove('hidden');
  document.body.style.overflow = '';
  if (!window.location.hash) {
    window.history.replaceState(null, '', '#/mailboxes');
  }
  renderRoute();
}

async function handleLogout() {
  try {
    await api('/api/admin/logout', { method: 'POST' });
  } catch {
    // 忽略网络失败，本地仍然退出
  }
  state.csrf = null;
  state.authMode = null;
  showAuth('login', '');
}

// ---------------------------------------------------------------------------
// Header & route
// ---------------------------------------------------------------------------

function isCurrent(seq) {
  return seq === state.renderSeq;
}

function setPageHeader({ title, subtitleHtml = '', backHref = '', backText = '', actions = '' }) {
  els.pageHead.innerHTML = `
    <div>
      ${backHref ? `<a class="back-link" href="${esc(backHref)}">${icon('arrowLeft')} ${esc(backText)}</a>` : ''}
      <h1>${esc(title)}</h1>
      ${subtitleHtml ? `<p class="subtitle">${subtitleHtml}</p>` : ''}
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}`;
}

function loadingHtml(text = '正在加载…') {
  return `<div class="table-card"><div class="loading-block"><span class="spinner" aria-hidden="true"></span>${esc(text)}</div></div>`;
}

function renderViewError(seq, err) {
  if (!isCurrent(seq) || err.status === 401) return;
  els.view.innerHTML = `
    <div class="table-card">
      <div class="empty-state">
        <div class="empty-icon">${icon('warning')}</div>
        <h3>加载失败</h3>
        <p>${esc(err.message || '请稍后重试。')}</p>
        <button class="btn btn-secondary" id="viewRetry" type="button">${icon('refresh')} 重新加载</button>
      </div>
    </div>`;
  $('viewRetry')?.addEventListener('click', () => renderRoute());
}

function parseRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  if (parts[0] === 'mailboxes' && parts[1] && parts[2] === 'tokens') {
    return { name: 'tokens', mailboxId: parts[1] };
  }
  if (['mailboxes', 'files', 'settings', 'audit'].includes(parts[0])) {
    return { name: parts[0] };
  }
  return { name: 'mailboxes' };
}

function setActiveNav(routeName) {
  for (const link of els.nav.querySelectorAll('.nav-item')) {
    link.classList.toggle('active', link.dataset.route === routeName);
  }
}

function renderRoute() {
  if (!state.csrf) return;
  const route = parseRoute();
  state.route = route;
  closeModal();
  setActiveNav(route.name === 'tokens' ? 'mailboxes' : route.name);
  const seq = ++state.renderSeq;
  window.scrollTo({ top: 0, behavior: 'auto' });
  if (route.name === 'mailboxes') renderMailboxes(seq);
  else if (route.name === 'tokens') renderTokens(route.mailboxId, seq);
  else if (route.name === 'files') renderFiles(seq);
  else if (route.name === 'settings') renderSettings(seq);
  else if (route.name === 'audit') renderAudit(seq);
}

// ---------------------------------------------------------------------------
// Mailboxes
// ---------------------------------------------------------------------------

function mailboxCardHtml(mailbox) {
  const active = mailbox.status === 'active';
  return `
    <article class="mailbox-card" data-mailbox-id="${esc(mailbox.id)}">
      <div class="mailbox-top">
        <div>
          <h3 class="mailbox-name">${esc(mailbox.name)}</h3>
          <div class="mailbox-target">${icon('folder')} ${esc(mailbox.rootName || '主共享文件夹')} / ${esc(mailbox.targetDir)}</div>
        </div>
        <span class="badge ${active ? 'badge-green' : 'badge-gray'}"><span class="dot"></span>${active ? '启用中' : '已停用'}</span>
      </div>
      <dl class="mailbox-meta">
        <div><dt>有效文件</dt><dd>${mailbox.fileCount} 个${mailbox.recycleCount ? ` · 回收站 ${mailbox.recycleCount}` : ''}</dd></div>
        <div><dt>有效二维码</dt><dd>${mailbox.activeTokenCount} 张</dd></div>
        <div><dt>单文件上限</dt><dd>${esc(fmtBytes(mailbox.maxFileSize))}</dd></div>
        <div><dt>单令牌累计</dt><dd>${esc(fmtBytes(mailbox.maxTokenTotal))}</dd></div>
        <div><dt>默认保存</dt><dd>${mailbox.defaultExpireDays} 天</dd></div>
        <div><dt>一次性二维码</dt><dd>${mailbox.oneTimeEnabled ? '已开启' : '未开启'}</dd></div>
      </dl>
      <div class="mailbox-actions">
        <button class="btn btn-primary btn-sm" type="button" data-mailbox-action="tokens">${icon('qr')} 二维码</button>
        <button class="btn btn-secondary btn-sm" type="button" data-mailbox-action="edit">${icon('edit')} 编辑</button>
        <button class="btn btn-secondary btn-sm" type="button" data-mailbox-action="toggle">${active ? '停用' : '启用'}</button>
        <span class="spacer"></span>
        <button class="btn btn-danger-soft btn-sm" type="button" data-mailbox-action="delete">${icon('trash')} 删除</button>
      </div>
    </article>`;
}

function statsHtml(stats) {
  const used = Number(stats.usedBytes || 0);
  const quota = Number(stats.globalQuotaBytes || 0);
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  return `
    <section class="stats-grid" aria-label="概览">
      <div class="stat-card">
        <div class="stat-label">今日上传</div>
        <div class="stat-value">${Number(stats.todayUploads || 0)}</div>
        <div class="stat-sub">今天送达 NAS 的文件数</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">有效文件</div>
        <div class="stat-value">${Number(stats.activeFiles || 0)}</div>
        <div class="stat-sub">回收站中还有 ${Number(stats.recycledFiles || 0)} 个</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">活跃投递箱</div>
        <div class="stat-value">${Number(stats.activeMailboxes || 0)}<span style="font-size:.6em;font-weight:600;color:var(--muted)"> / ${Number(stats.totalMailboxes || 0)}</span></div>
        <div class="stat-sub">还有 ${Number(stats.activeTokens || 0)} 张有效二维码</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">已用空间</div>
        <div class="stat-value" style="font-size:1.3rem">${esc(fmtBytes(used))}</div>
        <div class="stat-sub">配额 ${esc(fmtBytes(quota))} · 已用 ${pct}%</div>
        <div class="quota-bar" role="progressbar" aria-label="存储配额使用率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="quota-fill" style="width:${pct}%"></div></div>
      </div>
    </section>`;
}

async function renderMailboxes(seq) {
  setPageHeader({
    title: '投递箱',
    subtitleHtml: '给家人、朋友或同事开一个专属收件箱。扫码即可投递，不用账号，也不用装 App。',
    actions: `<button class="btn btn-primary" id="newMailboxBtn" type="button">${icon('plus')} 新建投递箱</button>`,
  });
  $('newMailboxBtn')?.addEventListener('click', () => openMailboxModal(null));
  els.view.innerHTML = loadingHtml('正在读取投递箱…');
  try {
    const [mailboxData, statsData] = await Promise.all([
      api('/api/admin/mailboxes'),
      api('/api/admin/stats'),
    ]);
    if (!isCurrent(seq)) return;
    state.mailboxes = mailboxData.mailboxes;
    state.stats = statsData.stats;
    els.view.innerHTML = `
      ${statsHtml(state.stats)}
      <div class="section-head">
        <div>
          <h2 class="section-title">全部投递箱</h2>
          <p class="section-subtitle">${state.mailboxes.length ? `共 ${state.mailboxes.length} 个投递箱，每个投递箱都可单独生成二维码。` : '还没有投递箱。'}</p>
        </div>
      </div>
      ${
        state.mailboxes.length
          ? `<div class="mailbox-grid">${state.mailboxes.map(mailboxCardHtml).join('')}</div>`
          : `<div class="table-card"><div class="empty-state">
               <div class="empty-icon">${icon('inbox')}</div>
               <h3>还没有投递箱</h3>
               <p>先创建一个投递箱并绑定授权目录，再为它生成二维码。家人或朋友扫码就能上传文件。</p>
               <button class="btn btn-primary" id="emptyCreateMailbox" type="button">${icon('plus')} 创建第一个投递箱</button>
             </div></div>`
      }`;
    $('emptyCreateMailbox')?.addEventListener('click', () => openMailboxModal(null));
    els.view.querySelector('.mailbox-grid')?.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-mailbox-action]');
      if (!button) return;
      const card = button.closest('[data-mailbox-id]');
      const mailbox = state.mailboxes.find((m) => m.id === card?.dataset.mailboxId);
      if (!mailbox) return;
      const action = button.dataset.mailboxAction;
      if (action === 'tokens') {
        window.location.hash = `#/mailboxes/${encodeURIComponent(mailbox.id)}/tokens`;
      } else if (action === 'edit') {
        openMailboxModal(mailbox);
      } else if (action === 'toggle') {
        button.disabled = true;
        try {
          await api(`/api/admin/mailboxes/${mailbox.id}`, {
            method: 'PUT',
            body: { status: mailbox.status === 'active' ? 'disabled' : 'active' },
          });
          toast(mailbox.status === 'active' ? '投递箱已停用' : '投递箱已启用');
          renderRoute();
        } catch (err) {
          button.disabled = false;
          toast(err.message, 'error');
        }
      } else if (action === 'delete') {
        confirmDialog({
          title: '删除投递箱',
          messageHtml: `确定删除投递箱 <strong>${esc(mailbox.name)}</strong> 吗？<br><span class="muted">只有文件全部彻底删除后才可删除投递箱；NAS 上的目录本身不会被删除。</span>`,
          confirmText: '删除',
          danger: true,
          async onConfirm(close) {
            await api(`/api/admin/mailboxes/${mailbox.id}`, { method: 'DELETE' });
            close();
            toast('投递箱已删除');
            renderRoute();
          },
        });
      }
    });
  } catch (err) {
    renderViewError(seq, err);
  }
}

function rootNameFromId(rootId) {
  if (!rootId || rootId === 'primary') return '共享文件夹';
  if (rootId.startsWith('extra:')) return rootId.slice('extra:'.length) || '已授权文件夹';
  return rootId;
}

async function openMailboxModal(mailbox) {
  const editing = !!mailbox;
  const s = state.settings || UI_DEFAULTS;
  const initial = editing
    ? {
        name: mailbox.name,
        rootId: mailbox.rootId || 'primary',
        targetDir: mailbox.targetDir,
        maxFileSize: bytesToMb(mailbox.maxFileSize),
        maxTokenTotal: bytesToMb(mailbox.maxTokenTotal),
        defaultExpireDays: mailbox.defaultExpireDays,
        oneTimeEnabled: mailbox.oneTimeEnabled,
      }
    : {
        name: '',
        rootId: 'primary',
        targetDir: '',
        maxFileSize: bytesToMb(s.default_max_file_size),
        maxTokenTotal: bytesToMb(s.default_max_token_total),
        defaultExpireDays: Number(s.default_file_expire_days),
        oneTimeEnabled: true,
      };

  let roots = [];
  let rootsLoadFailed = false;
  try {
    const data = await api('/api/admin/storage/roots');
    roots = data.roots || [];
  } catch (err) {
    rootsLoadFailed = true;
    if (!state.authMode) toast(err.message || '读取共享文件夹失败', 'error');
    roots = [];
  }
  const ensureRoot = (id, name, available = true) => {
    if (!roots.some((r) => r.id === id)) {
      roots.push({
        id,
        name: name || rootNameFromId(id),
        kind: id === 'primary' ? 'primary' : 'extra',
        available,
        writable: available,
        isPrimary: id === 'primary',
      });
    }
  };
  // 只有接口本身失败时才兜底加回主根；正常情况完全以接口返回的共享文件夹列表为准
  // （整卷根 volumeN 已在服务端过滤，重复文件夹名已在服务端去重）。
  if (rootsLoadFailed) ensureRoot('primary', '', true);
  if (editing) ensureRoot(initial.rootId, mailbox.rootName || rootNameFromId(initial.rootId), true);
  roots.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'primary' ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), 'zh-CN');
  });
  const rootById = new Map(roots.map((r) => [r.id, r]));
  if (!rootById.has(initial.rootId)) {
    initial.rootId = roots[0]?.id || initial.rootId;
  }
  const rootOptions = roots
    .map((r) => {
      const label = `${r.name}${r.available ? '' : '（不可用）'}`;
      const selectable = r.available || r.id === initial.rootId;
      return `<option value="${esc(r.id)}" ${r.id === initial.rootId ? 'selected' : ''} ${selectable ? '' : 'disabled'}>${esc(label)}</option>`;
    })
    .join('');
  const initialRoot = rootById.get(initial.rootId);
  const initialLocationText = initial.targetDir
    ? `${initialRoot?.name || rootNameFromId(initial.rootId)} / ${initial.targetDir}${
        initialRoot && !initialRoot.available ? '（当前不可用）' : ''
      }`
    : '点击选择共享文件夹和子目录';

  openModal({
    title: editing ? '编辑投递箱' : '新建投递箱',
    size: 'modal-lg',
    body: `
      <form id="mailboxForm" class="form-grid" novalidate>
        <div class="field full">
          <label for="mbName">投递箱名称</label>
          <input class="input" id="mbName" name="mbName" type="text" maxlength="80" value="${esc(initial.name)}" placeholder="例如：家庭照片箱" required>
        </div>
        <div class="field full">
          <span class="field-label">存放位置</span>
          <button type="button" class="path-picker" id="mbLocationPicker" aria-expanded="false">
            <span class="path-picker-icon">${icon('folder')}</span>
            <span class="path-picker-text" id="mbLocationText">${esc(initialLocationText)}</span>
            <span class="path-picker-action">选择目录</span>
          </button>
          <input type="hidden" id="mbRoot" name="mbRoot" value="${esc(initial.rootId)}">
          <input type="hidden" id="mbTargetDir" name="mbTargetDir" value="${esc(initial.targetDir)}">
          <span class="hint">点击后会列出已授权给应用的共享文件夹及其子目录。也可以输入新的子目录名称：保存投递箱时会自动创建该子目录，并把它作为扫码上传文件的存放位置。</span>
        </div>
        <div class="field full hidden" id="mbBrowser">
          <div class="dir-browser">
            <div class="dir-browser-head">
              <div class="dir-browser-top">
                <label class="sr-only" for="mbRootSelect">共享文件夹</label>
                <select class="select dir-root-select" id="mbRootSelect">${rootOptions}</select>
                <button class="btn btn-secondary btn-sm" id="mbBrowserRefresh" type="button">${icon('refresh')} 刷新</button>
              </div>
              <div class="dir-browser-actions">
                <button class="btn btn-primary btn-sm" id="mbBrowserChoose" type="button">选择当前目录</button>
              </div>
            </div>
            <div class="dir-breadcrumbs" id="mbBreadcrumbs" aria-label="当前目录路径"></div>
            <div class="dir-browser-path" id="mbBrowserPath">/</div>
            <div class="dir-browser-list" id="mbBrowserList"></div>
            <div class="dir-new-row">
              <input class="input" id="mbNewDirName" type="text" maxlength="100" placeholder="新建子目录名称（例如：2026旅行）" spellcheck="false">
              <button class="btn btn-secondary btn-sm" id="mbUseNewDir" type="button">在此新建</button>
            </div>
            <p class="dir-browser-hint" id="mbBrowserHint"></p>
          </div>
        </div>
        <div class="field">
          <label for="mbMaxFile">单文件大小上限</label>
          <div class="input-group"><input class="input" id="mbMaxFile" name="mbMaxFile" type="number" inputmode="numeric" min="1" step="1" value="${esc(initial.maxFileSize)}" required><span class="unit">MB</span></div>
        </div>
        <div class="field">
          <label for="mbMaxToken">单令牌累计上限</label>
          <div class="input-group"><input class="input" id="mbMaxToken" name="mbMaxToken" type="number" inputmode="numeric" min="1" step="1" value="${esc(initial.maxTokenTotal)}" required><span class="unit">MB</span></div>
        </div>
        <div class="field">
          <label for="mbExpireDays">默认文件保存天数</label>
          <div class="input-group"><input class="input" id="mbExpireDays" name="mbExpireDays" type="number" inputmode="numeric" min="1" max="3650" step="1" value="${esc(initial.defaultExpireDays)}" required><span class="unit">天</span></div>
        </div>
        <div class="field">
          <span class="field-label">一次性二维码</span>
          <label class="switch" for="mbOneTime">
            <input id="mbOneTime" name="mbOneTime" type="checkbox" ${initial.oneTimeEnabled ? 'checked' : ''}>
            <span class="switch-track"></span>
            <span>允许生成一次性二维码</span>
          </label>
          <span class="hint">同一会话内可连续上传多个文件，会话结束后二维码立即失效。</span>
        </div>
        <p class="full small" id="mailboxFormError" role="alert" style="min-height:20px;color:var(--danger);margin:0"></p>
      </form>`,
    foot: `
      <button type="button" class="btn btn-secondary" data-modal-close>取消</button>
      <button type="submit" form="mailboxForm" class="btn btn-primary" id="mailboxSaveBtn">${editing ? '保存修改' : '创建投递箱'}</button>`,
    onMount(modal) {
      const form = modal.querySelector('#mailboxForm');
      const errorEl = modal.querySelector('#mailboxFormError');
      const saveBtn = modal.querySelector('#mailboxSaveBtn');
      const rootInput = modal.querySelector('#mbRoot');
      const targetInput = modal.querySelector('#mbTargetDir');
      const locationPicker = modal.querySelector('#mbLocationPicker');
      const locationText = modal.querySelector('#mbLocationText');
      const browserBox = modal.querySelector('#mbBrowser');
      const rootSelect = modal.querySelector('#mbRootSelect');
      const breadcrumbsEl = modal.querySelector('#mbBreadcrumbs');
      const pathEl = modal.querySelector('#mbBrowserPath');
      const listEl = modal.querySelector('#mbBrowserList');
      const hintEl = modal.querySelector('#mbBrowserHint');
      const chooseBtn = modal.querySelector('#mbBrowserChoose');
      const refreshBtn = modal.querySelector('#mbBrowserRefresh');
      const newDirInput = modal.querySelector('#mbNewDirName');
      const useNewDirBtn = modal.querySelector('#mbUseNewDir');
      const browser = { rootId: initial.rootId, path: '', data: null, error: '', loading: false, requestId: 0 };

      function rootLabel(id) {
        return rootById.get(id)?.name || rootNameFromId(id);
      }

      function updateLocationDisplay() {
        const targetDir = targetInput.value.trim();
        const root = rootById.get(rootInput.value);
        if (!targetDir) {
          locationText.textContent = '点击选择共享文件夹和子目录';
          locationPicker.classList.remove('has-value');
          return;
        }
        locationText.textContent = `${root?.name || rootNameFromId(rootInput.value)} / ${targetDir}${
          root && !root.available ? '（当前不可用）' : ''
        }`;
        locationPicker.classList.add('has-value');
      }

      function setBrowserVisible(visible) {
        browserBox.classList.toggle('hidden', !visible);
        locationPicker.setAttribute('aria-expanded', visible ? 'true' : 'false');
        const action = locationPicker.querySelector('.path-picker-action');
        if (action) action.textContent = visible ? '收起目录' : '选择目录';
      }

      function renderBrowser() {
        const data = browser.data;
        const crumbs = [];
        crumbs.push(
          `<button class="crumb-btn" type="button" data-browse-path="">${esc(rootLabel(browser.rootId))}</button>`,
        );
        let acc = '';
        for (const segment of String(browser.path || '').split('/').filter(Boolean)) {
          acc = acc ? `${acc}/${segment}` : segment;
          crumbs.push(
            `<span class="crumb-sep">/</span><button class="crumb-btn" type="button" data-browse-path="${esc(acc)}">${esc(segment)}</button>`,
          );
        }
        breadcrumbsEl.innerHTML = crumbs.join('');
        pathEl.textContent = `/${browser.path || ''}`;
        if (rootSelect.value !== browser.rootId) rootSelect.value = browser.rootId;
        if (browser.loading) {
          listEl.innerHTML =
            '<div class="dir-empty"><span class="spinner" style="display:inline-block;vertical-align:middle;margin-right:6px"></span>正在读取目录…</div>';
          hintEl.textContent = '正在读取已授权的共享文件夹…';
          chooseBtn.disabled = true;
          newDirInput.disabled = true;
          useNewDirBtn.disabled = true;
          return;
        }
        if (browser.error) {
          listEl.innerHTML = `<div class="dir-empty">${esc(browser.error)}</div>`;
          hintEl.textContent = '请检查应用的可访问文件夹设置；如果该共享文件夹不可用，请重启应用或重新授权后再试。';
          chooseBtn.disabled = true;
          newDirInput.disabled = true;
          useNewDirBtn.disabled = true;
          return;
        }
        if (!data) {
          listEl.innerHTML = '';
          hintEl.textContent = '';
          chooseBtn.disabled = true;
          newDirInput.disabled = true;
          useNewDirBtn.disabled = true;
          return;
        }
        const dirs = data.directories || [];
        if (!dirs.length) {
          listEl.innerHTML =
            '<div class="dir-empty">这个目录下没有子文件夹。你可以在下方输入新的子目录名称，保存时会自动创建；也可以直接选择当前目录（如果是子目录）。</div>';
        } else {
          listEl.innerHTML = dirs
            .map(
              (d) =>
                `<button class="dir-item" type="button" data-dir-path="${esc(d.path)}" ${data.maxDepthReached ? 'disabled' : ''}>${icon('folder')}<span>${esc(d.name)}</span></button>`,
            )
            .join('');
        }
        const canPick = !!browser.path && data.writable;
        chooseBtn.disabled = !canPick;
        const canCreate = data.writable && !data.maxDepthReached;
        newDirInput.disabled = !canCreate;
        useNewDirBtn.disabled = !canCreate;
        const parts = [
          '选择已有子目录后点“选择当前目录”；输入新的子目录名称后点“在此新建”，保存投递箱时会自动创建该子目录。',
        ];
        if (!data.writable) parts.push('当前共享文件夹为只读，无法上传；请到绿联云应用设置中授予读写权限。');
        if (data.maxDepthReached) parts.push('目录层级已达上限（10 层）。');
        const rootInfo = rootById.get(browser.rootId);
        if (rootInfo && !rootInfo.available) parts.push('该共享文件夹当前不可用，可能是平台尚未授权完成或链接不可读。');
        hintEl.textContent = parts.join(' ');
      }

      async function loadDirs(rootId, path, { fallback = false } = {}) {
        const requestId = ++browser.requestId;
        browser.rootId = rootId;
        browser.path = path || '';
        browser.error = '';
        browser.loading = true;
        browser.data = null;
        renderBrowser();
        try {
          const data = await api(
            `/api/admin/storage/dirs?root=${encodeURIComponent(rootId)}&path=${encodeURIComponent(path || '')}`,
          );
          if (requestId !== browser.requestId) return;
          browser.data = data;
          browser.path = data.path || '';
          browser.error = '';
        } catch (err) {
          if (requestId !== browser.requestId) return;
          if (fallback && path) {
            browser.loading = false;
            await loadDirs(rootId, '', { fallback: false });
            return;
          }
          browser.error = err.message || '读取目录失败';
          browser.path = path || '';
        } finally {
          if (requestId === browser.requestId) {
            browser.loading = false;
            renderBrowser();
          }
        }
      }

      function openBrowser() {
        const startPath = targetInput.value.trim();
        setBrowserVisible(true);
        rootSelect.value = rootInput.value;
        if (!startPath) loadDirs(rootInput.value, '');
        else loadDirs(rootInput.value, startPath, { fallback: true });
      }

      function closeBrowser() {
        setBrowserVisible(false);
        errorEl.textContent = '';
      }

      function validateNewDirName(name) {
        if (!name) return '请输入新子目录名称。';
        if (name === '.' || name === '..' || name.startsWith('.')) return '新目录名不能是 . 或 ..，也不能以点开头。';
        if (name.startsWith('#')) return '新目录名不能以 # 开头（系统保留目录）。';
        if (/[\\/]/.test(name)) return '新目录名不能包含斜杠。';
        if (/[<>:"|?*\u0000-\u001f]/.test(name)) return '新目录名包含非法字符。';
        if (/[. ]$/.test(name)) return '新目录名不能以空格或点结尾。';
        if (name.length > 100) return '新目录名过长。';
        if (name.toLowerCase() === '.postoffice') return '该名称为应用保留目录。';
        return '';
      }

      locationPicker.addEventListener('click', () => {
        if (browserBox.classList.contains('hidden')) openBrowser();
        else closeBrowser();
      });

      rootSelect.addEventListener('change', () => {
        loadDirs(rootSelect.value, '');
      });

      refreshBtn.addEventListener('click', () => loadDirs(browser.rootId, browser.path || ''));

      listEl.addEventListener('click', (event) => {
        const item = event.target.closest('[data-dir-path]');
        if (!item || item.disabled) return;
        loadDirs(browser.rootId, item.dataset.dirPath);
      });

      breadcrumbsEl.addEventListener('click', (event) => {
        const crumb = event.target.closest('[data-browse-path]');
        if (!crumb) return;
        loadDirs(browser.rootId, crumb.dataset.browsePath || '');
      });

      chooseBtn.addEventListener('click', () => {
        if (!browser.path) return;
        rootInput.value = browser.rootId;
        targetInput.value = browser.path;
        closeBrowser();
        updateLocationDisplay();
        locationPicker.focus({ preventScroll: true });
      });

      useNewDirBtn.addEventListener('click', () => {
        const name = newDirInput.value.trim();
        const validation = validateNewDirName(name);
        if (validation) {
          hintEl.textContent = validation;
          newDirInput.focus();
          return;
        }
        const current = browser.path || '';
        const depth = current ? current.split('/').filter(Boolean).length : 0;
        if (depth >= 10) {
          hintEl.textContent = '目录层级已达上限（10 层）。';
          return;
        }
        const combined = current ? `${current}/${name}` : name;
        if (combined.length > 300) {
          hintEl.textContent = '目录路径过长，请缩短名称或选择更浅的目录。';
          return;
        }
        rootInput.value = browser.rootId;
        targetInput.value = combined;
        newDirInput.value = '';
        closeBrowser();
        updateLocationDisplay();
        locationPicker.focus({ preventScroll: true });
      });

      updateLocationDisplay();

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorEl.textContent = '';
        const name = form.mbName.value.trim();
        const rootId = rootInput.value;
        const targetDir = targetInput.value.trim();
        const maxFile = Number(form.mbMaxFile.value);
        const maxToken = Number(form.mbMaxToken.value);
        const expireDays = Number(form.mbExpireDays.value);
        if (!name) {
          errorEl.textContent = '请填写投递箱名称。';
          form.mbName.focus();
          return;
        }
        const selectedRoot = rootById.get(rootId);
        if (selectedRoot && !selectedRoot.available) {
          errorEl.textContent = '所选共享文件夹当前不可用，请换一个文件夹或到绿联云应用设置中重新授权。';
          locationPicker.focus();
          return;
        }
        if (!targetDir) {
          errorEl.textContent = '请点击“存放位置”选择共享文件夹和子目录，或新建一个子目录。';
          locationPicker.focus();
          return;
        }
        if (!Number.isFinite(maxFile) || maxFile < 0.001) {
          errorEl.textContent = '单文件上限必须大于 0 MB。';
          form.mbMaxFile.focus();
          return;
        }
        if (!Number.isFinite(maxToken) || maxToken < 0.001) {
          errorEl.textContent = '单令牌累计上限必须大于 0 MB。';
          form.mbMaxToken.focus();
          return;
        }
        if (!Number.isInteger(expireDays) || expireDays < 1 || expireDays > 3650) {
          errorEl.textContent = '保存天数必须是 1–3650 的整数。';
          form.mbExpireDays.focus();
          return;
        }
        saveBtn.disabled = true;
        const payload = {
          name,
          rootId,
          targetDir,
          maxFileSize: mbToBytes(maxFile),
          maxTokenTotal: mbToBytes(maxToken),
          defaultExpireDays: expireDays,
          oneTimeEnabled: form.mbOneTime.checked,
        };
        try {
          if (editing) {
            await api(`/api/admin/mailboxes/${mailbox.id}`, { method: 'PUT', body: payload });
          } else {
            await api('/api/admin/mailboxes', { method: 'POST', body: payload });
          }
          closeModal();
          toast(editing ? '投递箱已更新' : '投递箱已创建');
          renderRoute();
        } catch (err) {
          errorEl.textContent = err.message || '保存失败，请稍后重试。';
          saveBtn.disabled = false;
        }
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Tokens / QR
// ---------------------------------------------------------------------------

function tokenTypeLabel(type) {
  return type === 'one_time' ? '一次性' : '普通';
}

function tokenHistoryHtml(tokens) {
  if (!tokens.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('qr')}</div>
      <h3>还没有生成二维码</h3>
      <p>在左侧选择类型和有效期，生成第一张投递二维码。生成后可在本页历史记录中再次查看、下载或打印。</p>
    </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>类型</th><th>备注</th><th>状态</th><th>已用容量</th><th>创建时间</th><th>有效期至</th><th>操作</th>
          </tr>
        </thead>
        <tbody>
          ${tokens
            .map((token) => {
              const revocable = token.displayStatus === 'unused' || token.displayStatus === 'in_use' || token.status === 'active';
              const actions = [];
              if (token.secretReplayable) {
                actions.push(`<button class="link-action" type="button" data-token-show="${esc(token.id)}">显示二维码</button>`);
              }
              if (revocable) {
                actions.push(`<button class="link-action danger" type="button" data-token-revoke="${esc(token.id)}" data-token-type="${esc(token.type)}">撤销</button>`);
              }
              return `
                <tr>
                  <td><span class="badge ${token.type === 'one_time' ? 'badge-stamp' : 'badge-gray'}">${tokenTypeLabel(token.type)}</span></td>
                  <td>${token.label ? esc(token.label) : '<span class="muted">—</span>'}</td>
                  <td>${tokenStatusBadge(token.displayStatus)}</td>
                  <td class="num">${esc(fmtBytes(token.usedBytes))} <span class="muted">/ ${esc(fmtBytes(token.maxTotalSize))}</span></td>
                  <td class="num">${esc(fmtDate(token.createdAt))}</td>
                  <td class="num">${esc(fmtDate(token.expiresAt))}</td>
                  <td>${actions.length ? `<div class="actions-row">${actions.join('')}</div>` : '<span class="muted">—</span>'}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
}

async function renderTokens(mailboxId, seq) {
  setPageHeader({
    title: '二维码',
    subtitleHtml: '正在读取投递箱…',
    backHref: '#/mailboxes',
    backText: '返回投递箱',
  });
  els.view.innerHTML = loadingHtml('正在读取二维码…');
  try {
    const [mailboxData, tokenData] = await Promise.all([
      api(`/api/admin/mailboxes/${encodeURIComponent(mailboxId)}`),
      api(`/api/admin/tokens?mailboxId=${encodeURIComponent(mailboxId)}`),
    ]);
    if (!isCurrent(seq)) return;
    state.mailboxDetail = mailboxData.mailbox;
    state.tokens = tokenData.tokens;
    const mailbox = state.mailboxDetail;
    const s = state.settings || UI_DEFAULTS;
    const defaultTtlMinutes = Math.round(Number(s.default_token_ttl_seconds || 1800) / 60);
    setPageHeader({
      title: `二维码 · ${mailbox.name}`,
      subtitleHtml: `为「${esc(mailbox.name)}」生成投递入口。已生成的二维码可在下方历史记录中再次显示、下载或打印；旧版本生成的二维码无法恢复。`,
      backHref: '#/mailboxes',
      backText: '返回投递箱',
      actions: `<a class="btn btn-secondary" href="#/files">查看文件</a>`,
    });
    els.view.innerHTML = `
      <div class="token-layout">
        <section class="panel-card">
          <h2>生成新二维码</h2>
          <p class="desc">投递者扫码即可打开上传页，无需登录。二维码链接包含一次性密钥，请只发给可信的人。</p>
          <form class="token-create" id="tokenForm" novalidate>
            <div class="field">
              <span class="field-label">二维码类型</span>
              <div class="segmented" id="tokenTypeSeg" role="group" aria-label="二维码类型">
                <button type="button" class="seg-btn active" data-type="normal" aria-pressed="true">普通二维码</button>
                <button type="button" class="seg-btn" data-type="one_time" aria-pressed="false" ${mailbox.oneTimeEnabled ? '' : 'disabled title="该投递箱未开启一次性二维码"'}>一次性二维码</button>
              </div>
            </div>
            <div class="field">
              <label for="tokenTtl">有效期</label>
              <div class="input-group"><input class="input" id="tokenTtl" type="number" inputmode="numeric" min="10" max="120" step="1" value="${esc(Math.min(120, Math.max(10, defaultTtlMinutes)))}" required><span class="unit">分钟</span></div>
              <span class="hint">可设置 10 分钟–2 小时。一次性二维码首次成功上传的会话结束后立即失效。</span>
            </div>
            <div class="field">
              <label for="tokenLabel">备注（可选）</label>
              <input class="input" id="tokenLabel" type="text" maxlength="80" placeholder="例如：给妈妈 / 周末聚会">
            </div>
            <p class="small" id="tokenFormError" role="alert" style="min-height:20px;color:var(--danger);margin:0"></p>
            <button class="btn btn-primary btn-xl" type="submit" id="tokenCreateBtn">${icon('qr')} 生成二维码</button>
          </form>
          <div class="notice-box" style="margin-top:14px">
            ${icon('warning')}
            <span>二维码包含访问密钥，服务端保存令牌哈希，并可由内部密钥重新生成同一链接；生成后可在右侧历史记录中点击“显示二维码”再次查看、下载或打印。旧版本生成的二维码无法恢复。</span>
          </div>
        </section>
        <section class="panel-card">
          <div class="section-head" style="margin-bottom:12px">
            <div>
              <h2>历史二维码</h2>
              <p class="section-subtitle">二维码状态会随使用、过期或撤销实时变化。</p>
            </div>
          </div>
          <div id="tokenHistory">${tokenHistoryHtml(state.tokens)}</div>
          <div class="table-foot" style="margin:14px -20px -20px;border-radius:0 0 18px 18px">
            <span>普通二维码在有效期内可重复使用；一次性二维码在成功会话结束后失效。</span>
          </div>
        </section>
      </div>`;

    const form = $('tokenForm');
    let selectedType = 'normal';
    $('tokenTypeSeg')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.seg-btn');
      if (!btn || btn.disabled) return;
      selectedType = btn.dataset.type;
      for (const item of $('tokenTypeSeg').querySelectorAll('.seg-btn')) {
        item.classList.toggle('active', item === btn);
        item.setAttribute('aria-pressed', item === btn ? 'true' : 'false');
      }
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorEl = $('tokenFormError');
      const createBtn = $('tokenCreateBtn');
      errorEl.textContent = '';
      const ttlMinutes = Number($('tokenTtl').value);
      if (!Number.isInteger(ttlMinutes) || ttlMinutes < 10 || ttlMinutes > 120) {
        errorEl.textContent = '有效期必须是 10–120 分钟的整数。';
        $('tokenTtl').focus();
        return;
      }
      if (selectedType === 'one_time' && !mailbox.oneTimeEnabled) {
        errorEl.textContent = '该投递箱未开启一次性二维码。';
        return;
      }
      createBtn.disabled = true;
      try {
        const payload = await api('/api/admin/tokens', {
          method: 'POST',
          body: {
            mailboxId: mailbox.id,
            type: selectedType,
            ttlSeconds: ttlMinutes * 60,
            label: $('tokenLabel').value.trim(),
          },
        });
        $('tokenLabel').value = '';
        openQrModal(mailbox, payload);
        await refreshTokenHistory(mailbox.id);
      } catch (err) {
        errorEl.textContent = err.message || '生成失败，请稍后重试。';
      } finally {
        createBtn.disabled = false;
      }
    });

    els.view.querySelector('.token-layout')?.addEventListener('click', async (event) => {
      const showBtn = event.target.closest('[data-token-show]');
      if (showBtn) {
        showBtn.disabled = true;
        try {
          const payload = await api(`/api/admin/tokens/${encodeURIComponent(showBtn.dataset.tokenShow)}/qrcode`);
          openQrModal(mailbox, payload, { replayed: true });
        } catch (err) {
          toast(err.message || '无法再次展示二维码', 'error');
        } finally {
          showBtn.disabled = false;
        }
        return;
      }
      const revokeBtn = event.target.closest('[data-token-revoke]');
      if (!revokeBtn) return;
      const tokenId = revokeBtn.dataset.tokenRevoke;
      const type = revokeBtn.dataset.tokenType;
      confirmDialog({
        title: '撤销二维码',
        messageHtml: `确定撤销这张${type === 'one_time' ? '一次性' : '普通'}二维码吗？<br><span class="muted">撤销后，已经打开的上传页也会立即失效，正在上传的文件会被拒绝。</span>`,
        confirmText: '撤销',
        danger: true,
        async onConfirm(close) {
          await api(`/api/admin/tokens/${tokenId}/revoke`, { method: 'POST' });
          close();
          toast('二维码已撤销');
          await refreshTokenHistory(mailbox.id);
        },
      });
    });
  } catch (err) {
    renderViewError(seq, err);
  }
}

async function refreshTokenHistory(mailboxId) {
  try {
    const data = await api(`/api/admin/tokens?mailboxId=${encodeURIComponent(mailboxId)}`);
    state.tokens = data.tokens;
    const container = $('tokenHistory');
    if (container) container.innerHTML = tokenHistoryHtml(state.tokens);
  } catch (err) {
    toast(err.message || '刷新二维码状态失败', 'error');
  }
}

function dataUrlToBlob(dataUrl) {
  const [meta, base64] = String(dataUrl).split(',');
  const mime = /data:([^;]+)/.exec(meta || '')?.[1] || 'application/octet-stream';
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.append(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function printQr(mailbox, payload) {
  const token = payload.token;
  els.printArea.innerHTML = `
    <div class="print-card">
      <h1>NAS 小邮局 · ${esc(mailbox.name)}</h1>
      <p>请扫码打开上传页，无需注册账号，也不用安装 App。</p>
      <img src="${esc(payload.qrDataUrl)}" alt="投递二维码">
      <p>${token.type === 'one_time' ? '一次性二维码' : '普通二维码'} · 有效期至 ${esc(fmtDate(payload.token.expiresAt))}</p>
      <p>${token.type === 'one_time' ? '首次成功上传的会话结束后，二维码立即失效。' : '在有效期内可重复使用，管理员可随时撤销。'}</p>
      <p class="print-link">${esc(payload.link)}</p>
    </div>`;
  window.print();
}

function openQrModal(mailbox, payload, { replayed = false } = {}) {
  const token = payload.token;
  const warningLines = [
    replayed
      ? '这是已生成的二维码，可再次复制链接、下载或打印。'
      : '二维码已生成，之后可在二维码历史记录中点击“显示二维码”再次查看、下载或打印。',
    ...(payload.warnings || []),
  ];
  openModal({
    title: replayed ? '已生成的二维码' : '二维码已生成',
    size: 'modal-lg',
    body: `
      <div class="qr-modal-body">
        <div class="qr-box">
          <img class="qr-image" src="${esc(payload.qrDataUrl)}" alt="${esc(mailbox.name)} 的投递二维码">
        </div>
        <div class="qr-details">
          <h3>${esc(mailbox.name)}</h3>
          <p class="meta">${token.type === 'one_time' ? '一次性二维码' : '普通二维码'} · 有效期至 ${esc(fmtDate(token.expiresAt))} · 本次可上传 ${esc(fmtBytes(token.maxTotalSize))}</p>
          <div class="link-box" id="qrLinkBox">${esc(payload.link)}</div>
          <div class="qr-actions">
            <button class="btn btn-secondary" type="button" id="qrCopyBtn">${icon('copy')} 复制链接</button>
            <button class="btn btn-secondary" type="button" id="qrDownloadBtn">${icon('download')} 下载二维码</button>
            <button class="btn btn-secondary" type="button" id="qrPrintBtn">${icon('print')} 打印</button>
          </div>
          <div class="qr-warning">
            ${warningLines.map((line, index) => `<p class="${index === 0 ? 'strong' : ''}">${esc(line)}</p>`).join('')}
            <p>提示：二维码内容是一个指向 NAS 的上传链接。请确认手机与 NAS 网络互通；生产环境建议配置 HTTPS 反向代理。</p>
          </div>
        </div>
      </div>`,
    foot: `<button type="button" class="btn btn-primary" data-modal-close>我已保存</button>`,
    onMount(modal) {
      modal.querySelector('#qrCopyBtn')?.addEventListener('click', async () => {
        const ok = await copyText(payload.link);
        toast(ok ? '链接已复制' : '复制失败，请手动选择链接复制', ok ? 'success' : 'error');
      });
      modal.querySelector('#qrDownloadBtn')?.addEventListener('click', () => {
        const blob = dataUrlToBlob(payload.qrDataUrl);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nas-post-office-${token.id}.svg`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      });
      modal.querySelector('#qrPrintBtn')?.addEventListener('click', () => printQr(mailbox, payload));
    },
  });
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const FILE_STATUS_TOP = [
  ['active', '有效文件'],
  ['recycled', '回收站'],
  ['deleted', '已删除'],
  ['all', '全部'],
];

function fileActionsHtml(file) {
  const actions = [];
  if (file.status !== 'deleted') {
    actions.push(`<a class="link-action" href="/api/admin/files/${esc(file.id)}/download" download="${esc(file.originalName)}">下载</a>`);
  }
  if (file.status === 'active') {
    actions.push(`<button class="link-action" type="button" data-file-action="edit" data-file-id="${esc(file.id)}">编辑</button>`);
    actions.push(`<button class="link-action danger" type="button" data-file-action="recycle" data-file-id="${esc(file.id)}">删除</button>`);
  } else if (file.status === 'recycled') {
    actions.push(`<button class="link-action" type="button" data-file-action="restore" data-file-id="${esc(file.id)}">恢复</button>`);
    actions.push(`<button class="link-action danger" type="button" data-file-action="purge" data-file-id="${esc(file.id)}">彻底删除</button>`);
  } else if (file.status === 'deleted') {
    actions.push('<span class="muted">已彻底删除</span>');
  }
  return `<div class="actions-row">${actions.join('')}</div>`;
}

function filesTableHtml(files) {
  if (!files.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('archive')}</div>
      <h3>这里还没有文件</h3>
      <p>${state.fileFilters.status === 'recycled' ? '回收站是空的。到期或手动删除的文件会先在这里保留，再自动彻底删除。' : '生成二维码并让家人朋友扫码投递，收到的文件会出现在这里。'}</p>
    </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:34px"><input type="checkbox" id="selectAllFiles" aria-label="选择当前页全部文件"></th>
            <th>文件</th><th>投递箱</th><th>大小</th><th>上传时间</th><th>有效期 / 清理时间</th><th>分类</th><th>状态</th><th>操作</th>
          </tr>
        </thead>
        <tbody>
          ${files
            .map((file) => {
              const ext = extensionOf(file.originalName);
              return `
                <tr data-file-row="${esc(file.id)}">
                  <td><input type="checkbox" class="file-check" data-file-id="${esc(file.id)}" aria-label="选择 ${esc(file.originalName)}"></td>
                  <td>
                    <div class="filename-cell">
                      <span class="file-ext ${esc(file.category)}">${esc(ext ? ext.slice(0, 4) : 'FILE')}</span>
                      <div><div class="filename">${esc(file.originalName)}</div><div class="cell-sub">${esc(file.mime || '')}</div></div>
                    </div>
                  </td>
                  <td>${esc(file.mailboxName || '—')}</td>
                  <td class="num">${esc(fmtBytes(file.size))}</td>
                  <td class="num">${esc(fmtDate(file.createdAt))}</td>
                  <td class="num">${
                    file.status === 'recycled'
                      ? `清理于<br>${esc(fmtDate(file.purgeAt))}`
                      : file.status === 'deleted'
                        ? `删除于<br>${esc(fmtDate(file.deletedAt))}`
                        : esc(fmtDate(file.expireAt))
                  }</td>
                  <td>${categoryBadge(file.category)}</td>
                  <td>${fileStatusBadge(file.status)}</td>
                  <td>${fileActionsHtml(file)}</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
}

function fileBulkBarHtml() {
  const status = state.fileFilters.status;
  const buttons = [];
  if (status === 'active' || status === 'all') {
    buttons.push('<button class="btn btn-secondary btn-sm" type="button" data-bulk="recycle">移入回收站</button>');
  }
  if (status === 'recycled' || status === 'all') {
    buttons.push('<button class="btn btn-secondary btn-sm" type="button" data-bulk="restore">恢复</button>');
    buttons.push('<button class="btn btn-danger-soft btn-sm" type="button" data-bulk="purge">彻底删除</button>');
  }
  return `<div class="bulk-bar hidden" id="bulkBar">
    <span>已选择 <strong id="bulkCount">0</strong> 个文件</span>
    ${buttons.join('')}
  </div>`;
}

function filePaginationHtml() {
  const pages = state.fileTotalPages;
  return `<div class="table-foot">
    <span>共 ${state.fileTotal} 个文件 · 第 ${state.filePage} / ${pages} 页</span>
    <div class="pagination">
      <button class="btn btn-secondary btn-sm" type="button" id="filesPrev" ${state.filePage <= 1 ? 'disabled' : ''}>${icon('chevronLeft')} 上一页</button>
      <span>${state.filePage} / ${pages}</span>
      <button class="btn btn-secondary btn-sm" type="button" id="filesNext" ${state.filePage >= pages ? 'disabled' : ''}>下一页 ${icon('chevronRight')}</button>
    </div>
  </div>`;
}

async function renderFiles(seq) {
  setPageHeader({
    title: '文件',
    subtitleHtml: '查看收到的文件，修正分类或有效期，并把不需要的文件从回收站彻底清理。',
  });
  els.view.innerHTML = loadingHtml('正在读取文件…');
  state.fileSelected = new Set();
  try {
    const mailboxData = await api('/api/admin/mailboxes');
    if (!isCurrent(seq)) return;
    const filters = state.fileFilters;
    const params = new URLSearchParams({
      status: filters.status,
      page: String(state.filePage),
      pageSize: String(state.filePageSize),
    });
    if (filters.mailboxId) params.set('mailboxId', filters.mailboxId);
    if (filters.category) params.set('type', filters.category);
    if (filters.search) params.set('search', filters.search);
    if (filters.fromDate) {
      const d = new Date(`${filters.fromDate}T00:00:00`);
      if (!Number.isNaN(d.getTime())) params.set('from', d.toISOString());
    }
    if (filters.toDate) {
      const d = new Date(`${filters.toDate}T23:59:59.999`);
      if (!Number.isNaN(d.getTime())) params.set('to', d.toISOString());
    }
    const [filesData] = await Promise.all([api(`/api/admin/files?${params.toString()}`)]);
    if (!isCurrent(seq)) return;
    const mailboxes = mailboxData.mailboxes;
    state.files = filesData.files;
    state.fileTotal = filesData.total;
    state.fileTotalPages = filesData.totalPages;

    els.view.innerHTML = `
      <form class="toolbar" id="fileFilterForm" novalidate>
        <div class="field status-field">
          <label for="fileStatusSeg">状态</label>
          <div class="segmented" id="fileStatusSeg" role="group" aria-label="文件状态">
            ${FILE_STATUS_TOP.map(
              ([value, label]) =>
                `<button type="button" class="seg-btn ${filters.status === value ? 'active' : ''}" data-status="${value}">${label}</button>`,
            ).join('')}
          </div>
        </div>
        <div class="field">
          <label for="fileMailbox">投递箱</label>
          <select class="select" id="fileMailbox">
            <option value="">全部投递箱</option>
            ${mailboxes
              .map(
                (m) =>
                  `<option value="${esc(m.id)}" ${filters.mailboxId === m.id ? 'selected' : ''}>${esc(m.name)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="fileCategory">类型</label>
          <select class="select" id="fileCategory">
            <option value="">全部类型</option>
            ${['image', 'video', 'document', 'other']
              .map(
                (cat) =>
                  `<option value="${cat}" ${filters.category === cat ? 'selected' : ''}>${categoryLabel(cat)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="fileDateFrom">上传日期从</label>
          <input class="input" id="fileDateFrom" type="date" value="${esc(filters.fromDate)}">
        </div>
        <div class="field">
          <label for="fileDateTo">到</label>
          <input class="input" id="fileDateTo" type="date" value="${esc(filters.toDate)}">
        </div>
        <div class="field grow">
          <label for="fileSearch">原始文件名</label>
          <input class="input" id="fileSearch" type="search" placeholder="输入文件名关键字" value="${esc(filters.search)}">
        </div>
        <div class="toolbar-actions">
          <button class="btn btn-secondary" type="submit">${icon('search')} 筛选</button>
          <button class="btn btn-secondary" type="button" id="fileResetBtn">${icon('refresh')} 重置</button>
        </div>
      </form>
      ${fileBulkBarHtml()}
      <div class="table-card" id="filesTableCard">
        ${filesTableHtml(state.files)}
        ${state.fileTotal > 0 ? filePaginationHtml() : ''}
      </div>`;

    $('fileStatusSeg')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.seg-btn');
      if (!btn || btn.disabled) return;
      state.fileFilters.status = btn.dataset.status;
      state.filePage = 1;
      renderRoute();
    });
    $('fileMailbox')?.addEventListener('change', (event) => {
      state.fileFilters.mailboxId = event.target.value;
      state.filePage = 1;
      renderRoute();
    });
    $('fileCategory')?.addEventListener('change', (event) => {
      state.fileFilters.category = event.target.value;
      state.filePage = 1;
      renderRoute();
    });
    $('fileDateFrom')?.addEventListener('change', (event) => {
      state.fileFilters.fromDate = event.target.value;
      state.filePage = 1;
      renderRoute();
    });
    $('fileDateTo')?.addEventListener('change', (event) => {
      state.fileFilters.toDate = event.target.value;
      state.filePage = 1;
      renderRoute();
    });
    $('fileFilterForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      state.fileFilters.search = $('fileSearch').value.trim();
      state.filePage = 1;
      renderRoute();
    });
    $('fileResetBtn')?.addEventListener('click', () => {
      state.fileFilters = { status: 'active', mailboxId: '', category: '', search: '', fromDate: '', toDate: '' };
      state.filePage = 1;
      renderRoute();
    });
    $('filesPrev')?.addEventListener('click', () => {
      if (state.filePage > 1) {
        state.filePage -= 1;
        renderRoute();
      }
    });
    $('filesNext')?.addEventListener('click', () => {
      if (state.filePage < state.fileTotalPages) {
        state.filePage += 1;
        renderRoute();
      }
    });

    bindFilesInteractions();
  } catch (err) {
    renderViewError(seq, err);
  }
}

function updateBulkBar() {
  const bar = $('bulkBar');
  if (!bar) return;
  const count = state.fileSelected.size;
  bar.classList.toggle('hidden', count === 0);
  const countEl = $('bulkCount');
  if (countEl) countEl.textContent = String(count);
}

function bindFilesInteractions() {
  const tableCard = $('filesTableCard');
  const bulkBar = $('bulkBar');

  tableCard?.addEventListener('change', (event) => {
    if (event.target?.id === 'selectAllFiles') {
      const checked = event.target.checked;
      for (const checkbox of tableCard.querySelectorAll('.file-check')) {
        checkbox.checked = checked;
        const id = checkbox.dataset.fileId;
        if (checked) state.fileSelected.add(id);
        else state.fileSelected.delete(id);
      }
      updateBulkBar();
    } else if (event.target?.classList?.contains('file-check')) {
      const id = event.target.dataset.fileId;
      if (event.target.checked) state.fileSelected.add(id);
      else state.fileSelected.delete(id);
      const all = [...tableCard.querySelectorAll('.file-check')];
      const selectAll = $('selectAllFiles');
      if (selectAll) {
        selectAll.checked = all.length > 0 && all.every((c) => c.checked);
      }
      updateBulkBar();
    }
  });

  tableCard?.addEventListener('click', async (event) => {
    const fileAction = event.target.closest('[data-file-action]');
    if (fileAction) {
      const file = state.files.find((f) => f.id === fileAction.dataset.fileId);
      if (!file) return;
      const action = fileAction.dataset.fileAction;
      if (action === 'edit') {
        openFileEditModal(file);
      } else if (action === 'recycle') {
        confirmDialog({
          title: '移入回收站',
          messageHtml: `确定把 <strong>${esc(file.originalName)}</strong> 移入回收站吗？<br><span class="muted">回收站中的文件会在 ${state.settings?.recycle_days ?? 7} 天后自动彻底删除。</span>`,
          confirmText: '移入回收站',
          async onConfirm(close) {
            await api(`/api/admin/files/${file.id}/recycle`, { method: 'POST' });
            close();
            toast('文件已移入回收站');
            renderRoute();
          },
        });
      } else if (action === 'restore') {
        fileAction.disabled = true;
        try {
          await api(`/api/admin/files/${file.id}/restore`, { method: 'POST' });
          toast('文件已恢复到原投递箱');
          renderRoute();
        } catch (err) {
          fileAction.disabled = false;
          toast(err.message, 'error');
        }
      } else if (action === 'purge') {
        confirmDialog({
          title: '彻底删除文件',
          messageHtml: `确定彻底删除 <strong>${esc(file.originalName)}</strong> 吗？<br><span class="muted">此操作无法恢复，文件会从 NAS 和数据库中移除。</span>`,
          confirmText: '彻底删除',
          danger: true,
          async onConfirm(close) {
            await api(`/api/admin/files/${file.id}/purge`, { method: 'POST' });
            close();
            toast('文件已彻底删除');
            renderRoute();
          },
        });
      }
      return;
    }
  });

  bulkBar?.addEventListener('click', async (event) => {
    const bulkBtn = event.target.closest('[data-bulk]');
    if (!bulkBtn) return;
    const action = bulkBtn.dataset.bulk;
    const ids = [...state.fileSelected];
    if (!ids.length) return;
    const labels = { recycle: '移入回收站', restore: '恢复到原投递箱', purge: '彻底删除' };
    const dangers = { recycle: false, restore: false, purge: true };
    confirmDialog({
      title: `批量${labels[action]}`,
      messageHtml: `确定对选中的 <strong>${ids.length}</strong> 个文件执行“${labels[action]}”吗？${
        action === 'purge' ? '<br><span class="muted">彻底删除后无法恢复。</span>' : ''
      }`,
      confirmText: labels[action],
      danger: dangers[action],
      async onConfirm(close) {
        const result = await api('/api/admin/files/batch', { method: 'POST', body: { ids, action } });
        close();
        const failedNote = result.failed ? `，${result.failed} 个失败：${(result.results.filter((r) => !r.ok)[0]?.error?.message || '请查看文件状态')}` : '';
        toast(`${result.succeeded} 个文件已${labels[action]}${failedNote}`, result.failed ? 'warn' : 'success');
        renderRoute();
      },
    });
  });
}

function openFileEditModal(file) {
  openModal({
    title: '编辑文件信息',
    body: `
      <form id="fileEditForm" class="form-grid" novalidate>
        <div class="field full">
          <span class="field-label">原始文件名</span>
          <div class="cell-main">${esc(file.originalName)}</div>
          <span class="hint">保存在收件箱中的实际文件名为 UUID，原始名称仅保存在数据库里。</span>
        </div>
        <div class="field">
          <label for="fileEditCategory">分类</label>
          <select class="select" id="fileEditCategory" name="fileEditCategory">
            ${['image', 'video', 'document', 'other']
              .map(
                (cat) =>
                  `<option value="${cat}" ${file.category === cat ? 'selected' : ''}>${categoryLabel(cat)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="fileEditExpire">文件有效期</label>
          <input class="input" id="fileEditExpire" name="fileEditExpire" type="datetime-local" value="${esc(toDatetimeLocal(file.expireAt))}" required>
          <span class="hint">到期后会移入回收站。</span>
        </div>
        <p class="full small" id="fileEditError" role="alert" style="min-height:20px;color:var(--danger);margin:0"></p>
      </form>`,
    foot: `
      <button type="button" class="btn btn-secondary" data-modal-close>取消</button>
      <button type="submit" form="fileEditForm" class="btn btn-primary" id="fileEditSaveBtn">保存</button>`,
    onMount(modal) {
      const form = modal.querySelector('#fileEditForm');
      const errorEl = modal.querySelector('#fileEditError');
      const save = modal.querySelector('#fileEditSaveBtn');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorEl.textContent = '';
        const local = form.fileEditExpire.value;
        const expireDate = new Date(local);
        if (!local || Number.isNaN(expireDate.getTime())) {
          errorEl.textContent = '请选择有效的有效期时间。';
          form.fileEditExpire.focus();
          return;
        }
        save.disabled = true;
        try {
          await api(`/api/admin/files/${file.id}`, {
            method: 'PATCH',
            body: {
              category: form.fileEditCategory.value,
              expireAt: expireDate.toISOString(),
            },
          });
          closeModal();
          toast('文件信息已更新');
          renderRoute();
        } catch (err) {
          errorEl.textContent = err.message || '保存失败';
          save.disabled = false;
        }
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function settingsFormHtml(settings, runtime) {
  const s = settings || UI_DEFAULTS;
  const quotaPct =
    s.global_quota_bytes && state.stats
      ? Math.min(100, Math.round((Number(state.stats.usedBytes) / Number(s.global_quota_bytes)) * 100))
      : null;
  return `
    <form class="settings-layout" id="settingsForm" novalidate>
      <section class="settings-card">
        <h2>上传与有效期</h2>
        <p class="desc">这些默认值用于新建投递箱或生成新二维码；每个投递箱仍可单独设置自己的限制。</p>
        <div class="form-grid-3">
          <div class="field">
            <label for="sMaxFile">默认单文件上限</label>
            <div class="input-group"><input class="input" id="sMaxFile" type="number" min="1" step="1" inputmode="numeric" value="${esc(bytesToMb(s.default_max_file_size))}"><span class="unit">MB</span></div>
          </div>
          <div class="field">
            <label for="sMaxToken">默认单令牌累计上限</label>
            <div class="input-group"><input class="input" id="sMaxToken" type="number" min="1" step="1" inputmode="numeric" value="${esc(bytesToMb(s.default_max_token_total))}"><span class="unit">MB</span></div>
          </div>
          <div class="field">
            <label for="sQuota">全局存储配额</label>
            <div class="input-group"><input class="input" id="sQuota" type="number" min="1" step="1" inputmode="numeric" value="${esc(bytesToMb(s.global_quota_bytes))}"><span class="unit">MB</span></div>
            <span class="hint">${quotaPct === null ? '达到配额后拒绝新上传。' : `当前已用 ${quotaPct}%。`}</span>
          </div>
          <div class="field">
            <label for="sExpireDays">默认文件保存天数</label>
            <div class="input-group"><input class="input" id="sExpireDays" type="number" min="1" max="3650" step="1" inputmode="numeric" value="${esc(s.default_file_expire_days)}"><span class="unit">天</span></div>
          </div>
          <div class="field">
            <label for="sTokenTtl">默认令牌有效期</label>
            <div class="input-group"><input class="input" id="sTokenTtl" type="number" min="10" max="120" step="1" inputmode="numeric" value="${esc(Math.round(Number(s.default_token_ttl_seconds) / 60))}"><span class="unit">分钟</span></div>
          </div>
          <div class="field">
            <label for="sConcurrency">浏览器并发上传数</label>
            <div class="input-group"><input class="input" id="sConcurrency" type="number" min="1" max="6" step="1" inputmode="numeric" value="${esc(s.upload_concurrency)}"><span class="unit">个</span></div>
          </div>
          <div class="field">
            <label for="sIdle">一次性会话空闲失效</label>
            <div class="input-group"><input class="input" id="sIdle" type="number" min="30" max="86400" step="1" inputmode="numeric" value="${esc(s.one_time_idle_seconds)}"><span class="unit">秒</span></div>
          </div>
          <div class="field">
            <label for="sAuto">一次性会话自动结束</label>
            <div class="input-group"><input class="input" id="sAuto" type="number" min="0" max="3600" step="1" inputmode="numeric" value="${esc(s.one_time_auto_complete_seconds)}"><span class="unit">秒</span></div>
            <span class="hint">首次成功上传后开始计时，0 表示不自动结束。</span>
          </div>
        </div>
      </section>

      <section class="settings-card">
        <h2>限流与安全</h2>
        <p class="desc">限流按每分钟统计，失败的上传尝试也会计数。扩展名黑名单用于拦截常见可执行与主动内容文件。</p>
        <div class="form-grid">
          <div class="field">
            <label for="sIpRate">每个 IP 每分钟上传次数</label>
            <input class="input" id="sIpRate" type="number" min="1" max="100000" step="1" inputmode="numeric" value="${esc(s.ip_rate_limit_per_min)}">
          </div>
          <div class="field">
            <label for="sTokenRate">每张二维码每分钟上传次数</label>
            <input class="input" id="sTokenRate" type="number" min="1" max="100000" step="1" inputmode="numeric" value="${esc(s.token_rate_limit_per_min)}">
          </div>
          <div class="field">
            <label for="sGlobalRate">全局每分钟上传次数</label>
            <input class="input" id="sGlobalRate" type="number" min="1" max="1000000" step="1" inputmode="numeric" value="${esc(s.global_rate_limit_per_min)}">
          </div>
          <div class="field">
            <label for="sRecycleDays">回收站保留天数</label>
            <div class="input-group"><input class="input" id="sRecycleDays" type="number" min="1" max="365" step="1" inputmode="numeric" value="${esc(s.recycle_days)}"><span class="unit">天</span></div>
          </div>
          <div class="field">
            <label for="sAdminSession">管理员登录有效期</label>
            <div class="input-group"><input class="input" id="sAdminSession" type="number" min="1" max="168" step="1" inputmode="numeric" value="${esc(s.admin_session_hours)}"><span class="unit">小时</span></div>
          </div>
          <div class="field">
            <label for="sAuditDays">审计日志保留天数</label>
            <div class="input-group"><input class="input" id="sAuditDays" type="number" min="1" max="3650" step="1" inputmode="numeric" value="${esc(s.audit_retention_days)}"><span class="unit">天</span></div>
          </div>
          <div class="field full">
            <label for="sPublicBaseUrl">上传链接主机地址</label>
            <input class="input" id="sPublicBaseUrl" type="url" maxlength="2048" placeholder="例如 https://nas.example.com" value="${esc(s.public_base_url || '')}" spellcheck="false">
            <span class="hint">用于生成二维码里的上传链接，只填写协议、域名和端口。留空时，UPK 安装包会优先尝试使用 NAS 直连端口（可避开手机端绿联云 App 的入口网关限制）；仍无法访问或使用 HTTPS 反向代理时，请在这里填写明确的地址。</span>
          </div>
          <div class="field full">
            <label for="sBlacklist">扩展名黑名单（逗号分隔）</label>
            <textarea class="textarea" id="sBlacklist" rows="3" spellcheck="false">${esc(s.extension_blacklist || '')}</textarea>
            <span class="hint">例如：exe,bat,cmd,msi,scr,ps1,jar,sh,apk,html,svg。留空则不限制扩展名（仍会按文件内容检测并拦截可执行内容）。</span>
          </div>
        </div>
        <div class="notice-box" style="margin-top:15px">
          ${icon('warning')}
          <span>修改上传链接主机地址后，请重新生成二维码，旧二维码内的链接不会自动更新。</span>
        </div>
      </section>

      <section class="settings-card">
        <h2>AI 自动分类</h2>
        <p class="desc">当前版本默认使用本地规则按文件类型归类（图片 / 视频 / 文档 / 其他），不会上传任何文件内容到外部服务。</p>
        <label class="switch disabled" for="sAi">
          <input id="sAi" type="checkbox" disabled>
          <span class="switch-track"></span>
          <span>云端 AI 智能分类（P2，默认关闭，当前未启用）</span>
        </label>
        <div class="notice-box info" style="margin-top:13px">
          ${icon('clock')}
          <span>云端 AI 属于后续版本能力。开启前需要显式同意并配置 API Key；当前版本不会发出任何 AI 外网请求。</span>
        </div>
      </section>

      <section class="settings-card">
        <h2>保存设置</h2>
        <p class="desc">保存后立即生效。已在运行中的上传会继续使用开始时的限制，新请求使用新设置。</p>
        <p class="small" id="settingsError" role="alert" style="min-height:20px;color:var(--danger);margin:0 0 8px"></p>
        <div class="form-actions" style="margin-top:0">
          <button class="btn btn-primary btn-xl" type="submit" id="settingsSaveBtn">保存设置</button>
        </div>
      </section>

      <section class="settings-card">
        <h2>运行环境</h2>
        <p class="desc">数据库位于应用安装目录，不放在共享目录；临时文件与回收站位于共享授权目录的 <code>.postoffice</code> 隔离区，保证与收件箱在同一文件系统内原子移动。</p>
        <dl class="runtime-list">
          <dt>版本</dt><dd>${esc(state.version || '—')}</dd>
          ${runtime?.appBuild || state.runtime?.appBuild ? `<dt>UPK 构建</dt><dd>${esc(runtime?.appBuild || state.runtime?.appBuild)}</dd>` : ''}
          <dt>数据库加密</dt><dd>${runtime?.databaseEncrypted || state.runtime?.databaseEncrypted ? '已启用（加密 SQLite + 本地密钥文件）' : '—'}</dd>
          <dt>共享授权目录</dt><dd>${esc(runtime?.sharedRoot || state.runtime?.sharedRoot || '—')}</dd>
          <dt>应用数据目录</dt><dd>${esc(runtime?.dataDir || state.runtime?.dataDir || '—')}</dd>
          <dt>反向代理信任</dt><dd>${state.runtime?.trustProxy ? '已信任 X-Forwarded-*（TRUST_PROXY）' : '未启用（直连）'}</dd>
          <dt>Node.js</dt><dd>${esc(state.runtime?.node || '—')}</dd>
        </dl>
      </section>
    </form>

    <section class="settings-card">
      <h2>修改管理员口令</h2>
      <p class="desc">修改成功后所有管理端会话都会失效，需要使用新口令重新登录。此操作不会影响上传页和已生成二维码。</p>
      <form class="form-grid" id="passwordForm" novalidate>
        <div class="field">
          <label for="pwCurrent">当前口令</label>
          <input class="input" id="pwCurrent" type="password" autocomplete="current-password" required>
        </div>
        <div class="field">
          <label for="pwNew">新口令</label>
          <input class="input" id="pwNew" type="password" autocomplete="new-password" placeholder="至少 8 位" required>
        </div>
        <div class="field">
          <label for="pwConfirm">确认新口令</label>
          <input class="input" id="pwConfirm" type="password" autocomplete="new-password" required>
        </div>
        <div class="field" style="justify-content:flex-end">
          <button class="btn btn-secondary" type="submit" id="passwordSaveBtn">修改口令</button>
        </div>
        <p class="full small" id="passwordError" role="alert" style="min-height:20px;color:var(--danger);margin:0"></p>
      </form>
    </section>`;
}

async function renderSettings(seq) {
  setPageHeader({
    title: '设置',
    subtitleHtml: '调整默认限制、限流、回收站与安全选项。所有设置保存在应用数据库中，不会写入共享目录。',
  });
  els.view.innerHTML = loadingHtml('正在读取设置…');
  try {
    const data = await api('/api/admin/settings');
    if (!isCurrent(seq)) return;
    state.settings = { ...UI_DEFAULTS, ...data.settings };
    state.runtime = { ...state.runtime, ...data.runtime };
    els.view.innerHTML = settingsFormHtml(state.settings, data.runtime);
    bindSettings();
  } catch (err) {
    renderViewError(seq, err);
  }
}

function bindSettings() {
  const form = $('settingsForm');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorEl = $('settingsError');
      const saveBtn = $('settingsSaveBtn');
      errorEl.textContent = '';
      const num = (id) => Number($(id).value);
      const values = {
        default_max_file_size: mbToBytes(num('sMaxFile')),
        default_max_token_total: mbToBytes(num('sMaxToken')),
        global_quota_bytes: mbToBytes(num('sQuota')),
        default_file_expire_days: num('sExpireDays'),
        default_token_ttl_seconds: num('sTokenTtl') * 60,
        upload_concurrency: num('sConcurrency'),
        one_time_idle_seconds: num('sIdle'),
        one_time_auto_complete_seconds: num('sAuto'),
        ip_rate_limit_per_min: num('sIpRate'),
        token_rate_limit_per_min: num('sTokenRate'),
        global_rate_limit_per_min: num('sGlobalRate'),
        recycle_days: num('sRecycleDays'),
        admin_session_hours: num('sAdminSession'),
        audit_retention_days: num('sAuditDays'),
        public_base_url: $('sPublicBaseUrl').value.trim(),
        extension_blacklist: $('sBlacklist').value.trim(),
      };
      for (const [key, value] of Object.entries(values)) {
        if (['public_base_url', 'extension_blacklist'].includes(key)) continue;
        if (!Number.isFinite(value)) {
          errorEl.textContent = '请检查数字设置，确保都是有效数字。';
          return;
        }
      }
      saveBtn.disabled = true;
      try {
        const data = await api('/api/admin/settings', { method: 'PUT', body: { settings: values } });
        state.settings = { ...UI_DEFAULTS, ...data.settings };
        toast('设置已保存');
        // 以服务端规范化后的值刷新表单展示
        if ($('sPublicBaseUrl')) $('sPublicBaseUrl').value = state.settings.public_base_url || '';
        if ($('sBlacklist')) $('sBlacklist').value = state.settings.extension_blacklist || '';
      } catch (err) {
        errorEl.textContent = err.message || '保存失败，请稍后重试。';
      } finally {
        saveBtn.disabled = false;
      }
    });
  }

  const pwForm = $('passwordForm');
  if (pwForm) {
    pwForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorEl = $('passwordError');
      errorEl.textContent = '';
      const current = $('pwCurrent').value;
      const next = $('pwNew').value;
      const confirm = $('pwConfirm').value;
      if (!current) {
        errorEl.textContent = '请输入当前口令。';
        return;
      }
      if (next.length < 8) {
        errorEl.textContent = '新口令至少 8 位。';
        return;
      }
      if (next !== confirm) {
        errorEl.textContent = '两次输入的新口令不一致。';
        return;
      }
      const btn = $('passwordSaveBtn');
      btn.disabled = true;
      try {
        await api('/api/admin/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
        toast('管理员口令已修改，请重新登录');
        state.csrf = null;
        state.authMode = null;
        showAuth('login', '管理员口令已修改，请使用新口令重新登录。');
      } catch (err) {
        errorEl.textContent = err.message || '修改失败';
        btn.disabled = false;
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

async function renderAudit(seq) {
  setPageHeader({
    title: '审计日志',
    subtitleHtml: '记录管理端操作、文件上传与清理动作。日志不保存令牌明文和文件内容，IP 以摘要形式保存。',
  });
  els.view.innerHTML = loadingHtml('正在读取审计日志…');
  try {
    const params = new URLSearchParams({
      page: String(state.audit.page),
      pageSize: String(state.audit.pageSize),
    });
    if (state.audit.action.trim()) params.set('action', state.audit.action.trim());
    const data = await api(`/api/admin/audit?${params.toString()}`);
    if (!isCurrent(seq)) return;
    state.audit.logs = data.logs;
    state.audit.total = data.total;
    const totalPages = Math.max(1, Math.ceil(data.total / state.audit.pageSize));
    els.view.innerHTML = `
      <form class="toolbar" id="auditFilterForm">
        <div class="field grow">
          <label for="auditAction">动作筛选</label>
          <input class="input" id="auditAction" type="text" placeholder="例如 file.upload、token.create" value="${esc(state.audit.action)}">
        </div>
        <div class="toolbar-actions">
          <button class="btn btn-secondary" type="submit">${icon('search')} 筛选</button>
        </div>
      </form>
      <div class="table-card">
        ${
          data.logs.length
            ? `<div class="table-scroll">
                <table class="data-table">
                  <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th><th>详情</th><th>IP 摘要</th></tr></thead>
                  <tbody>
                    ${data.logs
                      .map((log) => {
                        let detail = '—';
                        if (log.detail !== null && log.detail !== undefined) {
                          try {
                            detail = JSON.stringify(log.detail, null, 2);
                          } catch {
                            detail = String(log.detail);
                          }
                        }
                        return `<tr>
                          <td class="num">${esc(fmtDate(log.createdAt))}</td>
                          <td>${esc(log.actor)}</td>
                          <td><span class="mono">${esc(log.action)}</span></td>
                          <td><span class="mono">${esc(log.target || '—')}</span></td>
                          <td><pre class="detail-json">${esc(detail)}</pre></td>
                          <td class="mono" title="${esc(log.ipHash || '')}">${esc(log.ipHash ? `${log.ipHash.slice(0, 10)}…` : '—')}</td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
            : `<div class="empty-state">
                <div class="empty-icon">${icon('clock')}</div>
                <h3>暂无日志</h3>
                <p>创建投递箱、生成二维码、上传文件或修改设置后，操作记录会显示在这里。</p>
              </div>`
        }
        <div class="table-foot">
          <span>共 ${data.total} 条日志 · 第 ${state.audit.page} / ${totalPages} 页</span>
          <div class="pagination">
            <button class="btn btn-secondary btn-sm" type="button" id="auditPrev" ${state.audit.page <= 1 ? 'disabled' : ''}>${icon('chevronLeft')} 上一页</button>
            <span>${state.audit.page} / ${totalPages}</span>
            <button class="btn btn-secondary btn-sm" type="button" id="auditNext" ${state.audit.page >= totalPages ? 'disabled' : ''}>下一页 ${icon('chevronRight')}</button>
          </div>
        </div>
      </div>`;
    $('auditFilterForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      state.audit.action = $('auditAction').value.trim();
      state.audit.page = 1;
      renderRoute();
    });
    $('auditPrev')?.addEventListener('click', () => {
      if (state.audit.page > 1) {
        state.audit.page -= 1;
        renderRoute();
      }
    });
    $('auditNext')?.addEventListener('click', () => {
      if (state.audit.page < totalPages) {
        state.audit.page += 1;
        renderRoute();
      }
    });
  } catch (err) {
    renderViewError(seq, err);
  }
}

// ---------------------------------------------------------------------------
// Event wiring & boot
// ---------------------------------------------------------------------------

async function init() {
  els.logoutBtn.addEventListener('click', handleLogout);
  window.addEventListener('hashchange', () => renderRoute());
  els.nav.addEventListener('click', (event) => {
    const link = event.target.closest('.nav-item');
    if (link && link.hash && link.hash === window.location.hash) {
      event.preventDefault();
      renderRoute();
    }
  });
  try {
    const res = await fetch('/api/admin/status', { credentials: 'same-origin', cache: 'no-store' });
    const data = await res.json();
    if (data.authenticated) {
      state.csrf = data.csrfToken;
      await bootConsole();
    } else {
      showAuth(data.setupRequired ? 'setup' : 'login', '');
    }
  } catch {
    showAuth('login', '无法连接 NAS，请确认服务已经启动。');
  }
}

// Do not query the admin API (or show login/setup) until this browser has
// recorded an explicit first-use acknowledgement of the privacy notice.
window.POPrivacyConsent.whenAccepted(init);
