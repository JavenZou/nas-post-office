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
            <span>隐私与信任</span>
          </div>
        </div>
        <h2 id="privacyGateTitle">开始之前，请了解这件事。</h2>
        <p id="privacyGateDesc" class="privacy-gate-lead">NAS 小邮局由一台私人 NAS 提供文件投递服务。进入<span data-privacy-surface></span>前，请确认你了解文件会去哪里、谁能查看。</p>
        <ul class="privacy-gate-points">
          <li><strong>文件保存在哪里？</strong><span>你选择的文件会保存到这台私人 NAS 的授权共享文件夹，不经过开发者或第三方云服务。</span></li>
          <li><strong>谁可以查看文件？</strong><span>拥有管理权限的 NAS 管理员可以查看和管理投递的文件。请不要上传密码、证件或其他不适合分享的敏感信息。</span></li>
          <li><strong>由你决定是否继续</strong><span>应用不使用统计、广告或追踪 SDK。点击同意后，本浏览器会保存政策版本与确认时间，这些信息不会上传。</span></li>
        </ul>
        <div class="privacy-gate-links">
          <a href="/privacy" target="_blank" rel="noopener">阅读完整《隐私政策》</a>
          <span aria-hidden="true">·</span>
          <a href="/support" target="_blank" rel="noopener">查看技术支持</a>
        </div>
        <div class="privacy-gate-actions" data-privacy-actions>
          <button class="btn btn-primary privacy-gate-primary" type="button" data-privacy-agree>我已了解，继续</button>
          <button class="btn btn-secondary privacy-gate-secondary" type="button" data-privacy-decline>暂不同意</button>
        </div>
        <div class="privacy-gate-denied hidden" data-privacy-denied role="status">
          <p>你选择了暂不同意。未同意前无法进入<span data-privacy-surface></span>；你可以先阅读完整的隐私政策、关闭本页，或重新选择。</p>
          <div class="privacy-gate-actions">
            <button class="btn btn-primary privacy-gate-primary" type="button" data-privacy-retry>重新选择</button>
            <a class="btn btn-secondary privacy-gate-secondary" href="/privacy" target="_blank" rel="noopener">阅读隐私政策</a>
          </div>
        </div>
        <p class="privacy-gate-foot">请仅在你信任此投递入口及其管理者的情况下继续。完整的处理方式与保存期限见《隐私政策》。</p>
      </section>`;

    for (const el of gate.querySelectorAll('[data-privacy-surface]')) {
      el.textContent = surface;
    }
    const isUploader = surface.includes('投递');
    gate.querySelector('[data-privacy-agree]').textContent = isUploader ? '我已了解，继续投递' : '我已了解，进入管理端';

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
