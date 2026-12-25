/*
 * First-use privacy notice.
 *
 * This is a classic head script on purpose: it runs before the page renders so
 * an accepted browser does not flash the notice, while a first-time browser
 * stays behind the blocking notice until the user explicitly agrees.
 * The choice is stored only in this browser's localStorage.
 */
(function initPrivacyConsent() {
  'use strict';

  const STORAGE_KEY = 'po_privacy_consent';
  const POLICY_VERSION = '2026-12-25';
  const ACCEPTED_EVENT = 'po:privacy-consent';
  const root = document.documentElement;
  let accepted = readConsent();
  let gate = null;

  function readConsent() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const record = JSON.parse(raw);
      return Boolean(
        record &&
        record.policyVersion === POLICY_VERSION &&
        typeof record.acceptedAt === 'string' &&
        !Number.isNaN(Date.parse(record.acceptedAt)),
      );
    } catch {
      return false;
    }
  }

  function syncRootState() {
    root.classList.toggle('privacy-pending', !accepted);
    root.classList.toggle('privacy-accepted', accepted);
  }

  function setAppInert(value) {
    for (const el of Array.from(document.body.children)) {
      if (el === gate || el.tagName === 'SCRIPT' || el.tagName === 'NOSCRIPT') continue;
      el.inert = value;
    }
  }

  function buildGate() {
    const surface = document.body.dataset.privacySurface || '本应用';
    gate = document.createElement('div');
    gate.id = 'privacyConsent';
    gate.className = 'privacy-gate';
    gate.innerHTML = `
      <section class="privacy-gate-card" role="dialog" aria-modal="true" aria-labelledby="privacyGateTitle" aria-describedby="privacyGateDesc">
        <div class="privacy-gate-brand">
          <img src="/assets/logo.svg" alt="" width="42" height="42">
          <div>
            <strong>NAS 小邮局</strong>
            <span>首次使用确认</span>
          </div>
        </div>
        <h2 id="privacyGateTitle">使用前，请先阅读隐私政策</h2>
        <p id="privacyGateDesc" class="privacy-gate-lead">这是一个默认运行在你自己 NAS 上的本地文件投递应用。在进入<span data-privacy-surface></span>前，请先了解以下数据处理方式：</p>
        <ul class="privacy-gate-points">
          <li><strong>文件留在本地</strong><span>你上传的文件只保存在管理员指定的 NAS 共享文件夹，不经过开发者或第三方云服务。</span></li>
          <li><strong>不接入追踪</strong><span>应用不使用统计、广告或追踪 SDK；只在本地保存维持服务所必需的账号、上传与安全记录。</span></li>
          <li><strong>由你决定是否同意</strong><span>点击“同意并继续”后，本浏览器会保存所同意的政策版本和确认时间；这些信息不会上传。</span></li>
        </ul>
        <div class="privacy-gate-links">
          <a href="/privacy" target="_blank" rel="noopener">阅读完整《隐私政策》</a>
          <span aria-hidden="true">·</span>
          <a href="/support" target="_blank" rel="noopener">查看技术支持</a>
        </div>
        <div class="privacy-gate-actions" data-privacy-actions>
          <button class="btn btn-primary privacy-gate-primary" type="button" data-privacy-agree>同意并继续</button>
          <button class="btn btn-secondary privacy-gate-secondary" type="button" data-privacy-decline>暂不同意</button>
        </div>
        <div class="privacy-gate-denied hidden" data-privacy-denied role="status">
          <p>你选择了暂不同意。未同意前无法继续进入<span data-privacy-surface></span>；你可以先阅读隐私政策、关闭本页，或重新选择。</p>
          <div class="privacy-gate-actions">
            <button class="btn btn-primary privacy-gate-primary" type="button" data-privacy-retry>重新选择</button>
            <a class="btn btn-secondary privacy-gate-secondary" href="/privacy" target="_blank" rel="noopener">阅读隐私政策</a>
          </div>
        </div>
        <p class="privacy-gate-foot">未同意前，无法进入<span data-privacy-surface></span>或使用其核心功能。</p>
      </section>`;

    for (const el of gate.querySelectorAll('[data-privacy-surface]')) {
      el.textContent = surface;
    }

    const actions = gate.querySelector('[data-privacy-actions]');
    const denied = gate.querySelector('[data-privacy-denied]');
    const agreeBtn = gate.querySelector('[data-privacy-agree]');
    const declineBtn = gate.querySelector('[data-privacy-decline]');
    const retryBtn = gate.querySelector('[data-privacy-retry]');

    agreeBtn.addEventListener('click', () => {
      accepted = true;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          policyVersion: POLICY_VERSION,
          acceptedAt: new Date().toISOString(),
        }));
      } catch {
        // If storage is unavailable, consent still applies to this page view.
      }
      syncRootState();
      setAppInert(false);
      gate.remove();
      gate = null;
      window.dispatchEvent(new CustomEvent(ACCEPTED_EVENT));
    });

    declineBtn.addEventListener('click', () => {
      actions.classList.add('hidden');
      denied.classList.remove('hidden');
      retryBtn.focus();
    });

    retryBtn.addEventListener('click', () => {
      denied.classList.add('hidden');
      actions.classList.remove('hidden');
      agreeBtn.focus();
    });

    document.body.appendChild(gate);
  }

  syncRootState();

  window.POPrivacyConsent = Object.freeze({
    policyVersion: POLICY_VERSION,
    isAccepted: () => accepted,
    whenAccepted(callback) {
      if (accepted) {
        callback();
        return;
      }
      window.addEventListener(ACCEPTED_EVENT, () => callback(), { once: true });
    },
  });

  document.addEventListener('DOMContentLoaded', () => {
    if (accepted) return;
    buildGate();
    setAppInert(true);
    gate.querySelector('[data-privacy-agree]').focus();
  });
})();
