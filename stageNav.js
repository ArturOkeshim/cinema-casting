import { apiUrl, resolveApiBase } from './authApi.js';
import { resetAllAppData } from './resetAll.js';
import {
  downloadSessionBackupZip,
  pickAndImportSessionBackup,
  uploadSessionToServer,
  getActiveRehearsalId,
} from './sessionBackup.js';
import { loadBlocks, loadRole, loadRehearsalCursor, loadPartnerAudioReady } from './flowState.js';
import { buildSequence } from './rehearsalSequence.js';

/**
 * Общая панель этапов: Сценарий → Роль → Запись → Репетиция → Итог.
 * @param {'script'|'role'|'record'|'rehearsal'|'result'} current
 * @param {{ prependTo?: ParentNode }} [opts] — куда вставить шапку; по умолчанию document.body
 *   (чтобы padding у main не отодвигал её от верха экрана)
 */
export function initStageNav(current, opts = {}) {
  if (document.getElementById('stageNavBar')) return;

  const stages = [
    { id: 'script', label: 'Сценарий', href: './index.html' },
    { id: 'role', label: 'Выбор роли', href: './blocks.html' },
    { id: 'record', label: 'Запись реплик', href: './prep.html' },
    { id: 'rehearsal', label: 'Репетиция', href: './rehearsal.html' },
    { id: 'result', label: 'Итог', href: './result.html' },
  ];

  const styleId = 'stageNavStyles';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      /* static (default) = обычный блок в потоке страницы: при скролле уезжает вверх вместе с контентом.
         Не путать с sticky (прилипает) и fixed (всегда на экране). */
      .stage-nav-wrap {
        position: static;
        margin: 0 0 8px;
        padding: 6px 0 8px;
        background: transparent;
        border-bottom: none;
      }
      .stage-nav-top {
        max-width: 1200px;
        width: 100%;
        margin: 0 auto 10px;
        padding: 0 clamp(12px, 3vw, 40px);
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 6px;
      }
      .stage-nav-auth {
        display: flex;
        justify-content: flex-end;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      /* One row: stages left, action buttons right */
      .stage-nav-main {
        max-width: 1200px;
        width: 100%;
        margin: 0 auto;
        padding: 0 clamp(12px, 3vw, 40px);
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 16px;
      }
      /* Main content no longer needs a large top pad — the nav already occupies the top. */
      main.wrap,
      main.layout {
        padding-top: 12px !important;
      }
      .stage-nav-stages {
        display: flex;
        justify-content: flex-start;
        align-items: center;
        min-width: 0;
        flex: 1 1 auto;
      }
      .stage-nav-tools {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex: 0 0 auto;
      }
      .stage-nav {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0;
        justify-content: flex-start;
      }
      /* Step blocks + arrows = clear path through the flow */
      .stage-nav a {
        display: inline-block;
        padding: 6px 11px;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 600;
        text-decoration: none;
        color: #9aa8d8;
        background: rgba(26, 34, 64, 0.45);
        border: 1px solid #2a355f;
        transition: color 0.15s, border-color 0.15s, background 0.15s;
      }
      .stage-nav a:hover {
        color: #e7ecff;
        border-color: #46588e;
        background: rgba(26, 34, 64, 0.75);
      }
      .stage-nav a.current {
        color: #e7ecff;
        background: rgba(79, 124, 255, 0.18);
        border-color: #4f7cff;
        box-shadow: inset 0 0 0 1px rgba(79, 124, 255, 0.25);
      }
      .stage-nav a.locked {
        opacity: 0.4;
        cursor: not-allowed;
      }
      .stage-nav a.locked:hover {
        color: #9aa8d8;
        border-color: #2a355f;
        background: rgba(26, 34, 64, 0.45);
      }
      .stage-nav-sep {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0 5px;
        color: #5b6a9a;
        font-size: 13px;
        font-weight: 700;
        line-height: 1;
        user-select: none;
      }
      .stage-nav-reset {
        border: 1px solid #7f1d1d;
        border-radius: 999px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
        background: rgba(127, 29, 29, 0.35);
        color: #fecaca;
        flex-shrink: 0;
      }
      .stage-nav-reset:hover {
        background: rgba(127, 29, 29, 0.55);
        color: #fff;
      }
      .stage-nav-reset:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .stage-nav-save,
      .stage-nav-load,
      .stage-nav-help {
        border: 1px solid #4f7cff;
        border-radius: 999px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
        background: #4f7cff;
        color: #fff;
        flex-shrink: 0;
      }
      .stage-nav-load,
      .stage-nav-help {
        background: rgba(79, 124, 255, 0.22);
        color: #dbe4ff;
      }
      .stage-nav-save:hover,
      .stage-nav-load:hover,
      .stage-nav-help:hover {
        background: #3b6af0;
        border-color: #3b6af0;
        color: #fff;
      }
      .stage-nav-load:hover,
      .stage-nav-help:hover {
        background: rgba(79, 124, 255, 0.38);
      }
      .stage-nav-save:disabled,
      .stage-nav-load:disabled,
      .stage-nav-help:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .stage-nav-help {
        width: 36px;
        height: 36px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        font-weight: 800;
      }
      .stage-nav-help-modal {
        position: fixed;
        inset: 0;
        z-index: 2100;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(2, 8, 24, 0.72);
      }
      .stage-nav-help-modal.is-open {
        display: flex;
      }
      .stage-nav-help-modal__panel {
        width: min(520px, 100%);
        border-radius: 14px;
        border: 1px solid #2a355f;
        background: #151b31;
        color: #e7ecff;
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.35);
      }
      .stage-nav-help-modal__header {
        padding: 14px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        border-bottom: 1px solid #2a355f;
      }
      .stage-nav-help-modal__title {
        margin: 0;
        font-size: 18px;
      }
      .stage-nav-help-modal__close {
        border: 1px solid #3d4d8a;
        border-radius: 8px;
        width: 30px;
        height: 30px;
        padding: 0;
        background: #1a2240;
        color: #e7ecff;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .stage-nav-help-modal__content {
        padding: 14px 16px 16px;
        color: #c7d0f6;
        font-size: 14px;
        line-height: 1.55;
      }
      .stage-nav-help-modal__content p {
        margin: 0 0 10px;
      }
      .stage-nav-help-modal__content p:last-child {
        margin-bottom: 0;
      }
      .stage-nav-help-modal__content strong {
        color: #e7ecff;
      }
      .auth-modal-root[hidden] {
        display: none !important;
      }
      .auth-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: 2200;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(2, 8, 24, 0.72);
      }
      .auth-modal-panel {
        width: min(460px, 100%);
        border-radius: 14px;
        border: 1px solid #2a355f;
        background: #151b31;
        color: #e7ecff;
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.35);
        padding: 16px;
      }
      .auth-modal-header {
        margin: 0 0 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .auth-modal-header h1 {
        margin: 0;
        font-size: 20px;
      }
      .auth-close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 1px solid #3d4d8a;
        border-radius: 8px;
        width: 24px;
        height: 24px;
        background: #1a2240;
        color: #e7ecff;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .auth-label {
        display: block;
        margin: 0 0 6px;
        font-size: 13px;
        color: #c7d0f6;
      }
      .auth-input {
        width: 100%;
        margin: 0 0 10px;
        border: 1px solid #3d4d8a;
        border-radius: 10px;
        background: #0f1633;
        color: #e7ecff;
        padding: 10px 12px;
        font-size: 14px;
      }
      .auth-password-wrap {
        position: relative;
        margin: 0 0 10px;
      }
      .auth-password-wrap .auth-input {
        margin: 0;
        padding-right: 88px;
      }
      .auth-password-toggle {
        position: absolute;
        top: 50%;
        right: 8px;
        transform: translateY(-50%);
        border: 0;
        background: transparent;
        color: #9fc0ff;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        padding: 4px 6px;
      }
      .auth-password-toggle:hover {
        color: #c7d4ff;
      }
      .auth-submit-btn {
        display: block;
        width: 100%;
        border: 1px solid #4f7cff;
        border-radius: 10px;
        background: #4f7cff;
        color: #fff;
        padding: 10px 14px;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        white-space: normal;
      }
      .auth-forgot-btn {
        display: block;
        margin: 8px 0 0;
        border: 0;
        background: none;
        padding: 0;
        color: #9db0ff;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .auth-privacy {
        display: flex;
        gap: 10px;
        align-items: flex-start;
        margin: 12px 0 0;
        color: #c7d0f6;
        font-size: 13px;
        line-height: 1.4;
        cursor: pointer;
      }
      .auth-privacy[hidden] {
        display: none !important;
      }
      .auth-privacy input {
        margin-top: 3px;
        flex: 0 0 auto;
      }
      .auth-privacy a {
        color: #9fc0ff;
      }
      .auth-required-mark {
        color: #fca5a5;
        font-weight: 700;
      }
      .auth-forgot-btn[hidden],
      .auth-fields-reset[hidden] {
        display: none !important;
      }
      .auth-register-hint {
        margin: 12px 0 6px;
        color: #c7d0f6;
        font-size: 13px;
      }
      .auth-register-btn {
        display: block;
        width: 100%;
        border: 1px solid #3d4d8a;
        border-radius: 10px;
        background: rgba(79, 124, 255, 0.12);
        color: #c7d4ff;
        padding: 9px 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        white-space: normal;
      }
      .auth-error[hidden] {
        display: none !important;
      }
      .auth-error {
        margin: 10px 0 0;
        color: #fca5a5;
        font-size: 13px;
      }
      .auth-otp-hint {
        margin: 0 0 10px;
        color: #c7d0f6;
        font-size: 13px;
        line-height: 1.4;
      }
      .auth-fields-login,
      .auth-fields-otp {
        display: block;
      }
      .auth-fields-login[hidden],
      .auth-fields-otp[hidden] {
        display: none !important;
      }
      .auth-resend-btn {
        display: block;
        width: 100%;
        margin: 8px 0 0;
        border: 1px solid #3d4d8a;
        border-radius: 10px;
        background: transparent;
        color: #c7d4ff;
        padding: 9px 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .auth-resend-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }
      .stage-nav-user {
        color: #c7d0f6;
        font-size: 12px;
        font-weight: 600;
        max-width: min(220px, 34vw);
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .stage-nav-user[hidden] {
        display: none !important;
      }
      .stage-nav-login,
      .stage-nav-logout,
      .stage-nav-account {
        border: 1px solid #16a34a;
        border-radius: 999px;
        padding: 5px 12px;
        font-size: 12px;
        font-weight: 600;
        font-family: inherit;
        cursor: pointer;
        background: #16a34a;
        color: #ffffff;
        flex-shrink: 0;
        white-space: nowrap;
        overflow: visible;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
      }
      .stage-nav-account {
        border-color: #3d4d8a;
        background: rgba(79, 124, 255, 0.18);
        color: #c7d4ff;
      }
      .stage-nav-logout {
        border-color: #7f1d1d;
        background: #991b1b;
      }
      .stage-nav-account[hidden],
      .stage-nav-login[hidden],
      .stage-nav-logout[hidden] {
        display: none !important;
      }
      .stage-nav-login:hover {
        background: #15803d;
        border-color: #15803d;
        color: #fff;
      }
      .stage-nav-logout:hover {
        background: #7f1d1d;
        border-color: #7f1d1d;
        color: #fff;
      }
      .stage-nav-account:hover {
        background: rgba(79, 124, 255, 0.28);
        color: #fff;
      }
      .stage-nav-mobile {
        display: none;
        width: min(280px, 100%);
      }
      .stage-nav-mobile__arrow[hidden] {
        display: block;
        visibility: hidden;
      }
      @media (max-width: 768px) {
        .stage-nav-wrap {
          padding: 4px 0 6px;
          margin-bottom: 6px;
        }
        .stage-nav-top {
          margin-bottom: 8px;
          padding: 0 10px;
        }
        .stage-nav-main {
          padding: 0 10px;
        }
        main.wrap,
        main.layout {
          padding-top: 10px !important;
        }
        .stage-nav-user {
          max-width: min(120px, 28vw);
        }
        .stage-nav-login,
        .stage-nav-logout,
        .stage-nav-account {
          font-size: 12px;
          padding: 5px 10px;
        }
        .stage-nav-main {
          padding: 0 6px;
          gap: 6px;
          flex-wrap: nowrap;
        }
        .stage-nav-tools {
          gap: 5px;
        }
        .stage-nav-save,
        .stage-nav-load,
        .stage-nav-reset,
        .stage-nav-help {
          width: 34px;
          height: 34px;
          padding: 0;
          border-radius: 8px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 0;
          line-height: 1;
        }
        .stage-nav-save::before,
        .stage-nav-load::before,
        .stage-nav-reset::before {
          font-size: 15px;
        }
        .stage-nav-save::before {
          content: "💾";
        }
        .stage-nav-load::before {
          content: "📂";
        }
        .stage-nav-reset::before {
          content: "🗑";
        }
        .stage-nav-help {
          font-size: 15px;
        }
        /* Full stepper hides; one current step + arrows */
        .stage-nav {
          display: none;
        }
        .stage-nav-mobile {
          display: grid;
          grid-template-columns: 28px 1fr 28px;
          align-items: center;
          gap: 4px;
          width: min(180px, 48vw);
        }
        .stage-nav-mobile__arrow {
          width: 28px;
          height: 28px;
          border: 1px solid #2a355f;
          border-radius: 7px;
          background: rgba(26, 34, 64, 0.45);
          color: #c7d0f6;
          font-size: 14px;
          font-weight: 700;
          line-height: 1;
          cursor: pointer;
          padding: 0;
        }
        .stage-nav-mobile__current {
          text-align: center;
          font-size: 12px;
          font-weight: 600;
          color: #c7d0f6;
          background: rgba(26, 34, 64, 0.45);
          border: 1px solid #2a355f;
          border-radius: 7px;
          padding: 5px 4px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          min-width: 0;
        }
      }
    `;
    document.head.appendChild(style);
  }

  const nav = document.createElement('div');
  nav.className = 'stage-nav-wrap';
  nav.id = 'stageNavBar';

  const topBar = document.createElement('div');
  topBar.className = 'stage-nav-top';

  const mainRow = document.createElement('div');
  mainRow.className = 'stage-nav-main';

  const stagesRow = document.createElement('div');
  stagesRow.className = 'stage-nav-stages';

  const toolsRow = document.createElement('div');
  toolsRow.className = 'stage-nav-tools';

  const inner = document.createElement('nav');
  inner.className = 'stage-nav';
  inner.setAttribute('aria-label', 'Этапы пробы');


  const blocks = loadBlocks();
  const role = loadRole();
  const hasBlocks = Array.isArray(blocks) && blocks.length > 0;
  const hasRole = Boolean(role && role.trim());
  const isPartnerAudioReady = loadPartnerAudioReady();
  const sequence = hasBlocks && hasRole ? buildSequence(blocks, role) : [];
  const cursor = loadRehearsalCursor();
  const isRehearsalDone = sequence.length > 0 && cursor >= sequence.length;
  const resolveLastAvailableHref = () => {
    const latestBlocks = loadBlocks();
    const latestRole = loadRole();
    const latestHasBlocks = Array.isArray(latestBlocks) && latestBlocks.length > 0;
    const latestHasRole = Boolean(latestRole && latestRole.trim());
    const latestPartnerAudioReady = loadPartnerAudioReady();
    const latestSequence =
      latestHasBlocks && latestHasRole ? buildSequence(latestBlocks, latestRole) : [];
    const latestCursor = loadRehearsalCursor();
    const latestRehearsalDone =
      latestSequence.length > 0 && latestCursor >= latestSequence.length;

    if (!latestHasBlocks) return './index.html';
    if (!latestHasRole) return './blocks.html';
    if (!latestPartnerAudioReady) return './prep.html';
    if (!latestRehearsalDone) return './rehearsal.html';
    return './result.html';
  };
  const stageStates = [];

  stages.forEach((s, index) => {
    const a = document.createElement('a');
    a.href = s.href;
    a.textContent = s.label;

    let isLocked = false;
    if (s.id === 'role') {
      isLocked = !hasBlocks;
    } else if (s.id === 'record') {
      isLocked = !hasBlocks || !hasRole;
    } else if (s.id === 'rehearsal') {
      isLocked = !hasBlocks || !hasRole || !isPartnerAudioReady;
    } else if (s.id === 'result') {
      isLocked = !isRehearsalDone;
    }

    if (isLocked) {
      a.classList.add('locked');
      a.setAttribute('aria-disabled', 'true');
      a.setAttribute('tabindex', '-1');
      a.addEventListener('click', (e) => e.preventDefault());
    }

    if (s.id === current) {
      a.classList.add('current');
      a.setAttribute('aria-current', 'step');
    }

    stageStates.push({
      id: s.id,
      label: s.label,
      href: s.href,
      isLocked,
      isCurrent: s.id === current,
    });

    inner.appendChild(a);

    // Arrow between steps so the path reads as a sequence.
    if (index < stages.length - 1) {
      const sep = document.createElement('span');
      sep.className = 'stage-nav-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '→';
      inner.appendChild(sep);
    }
  });
  

  /*
  Создаем мобильную версию навигации
  */
  const mobileNav = document.createElement('div');
  mobileNav.className = 'stage-nav-mobile';

  const prevBtn = document.createElement('button');
  prevBtn.type='button';
  prevBtn.className='stage-nav-mobile__arrow';
  prevBtn.textContent = '←';
  const nextBtn = document.createElement('button');
  nextBtn.type='button';
  nextBtn.className='stage-nav-mobile__arrow';
  nextBtn.textContent='→';

  const currentLabel = document.createElement('span');
  currentLabel.className='stage-nav-mobile__current';
  

  const currentIndex = stageStates.findIndex((x)=> x.isCurrent);
  const currentStage = currentIndex >= 0 ? stageStates[currentIndex] : null;
  currentLabel.textContent = currentStage ? currentStage.label : 'Этап';

  const prevStage = (currentIndex-1) >= 0 ? stageStates[(currentIndex-1)] : null;
  if (!prevStage || prevStage.isLocked) {
    prevBtn.hidden = true;
  } else {
    prevBtn.addEventListener('click', ()=> {
      window.location.href= prevStage.href;
    })
  }
  const nextStage = (currentIndex+1) < stageStates.length ? stageStates[(currentIndex+1)] : null;
  if (!nextStage || nextStage.isLocked) {
    nextBtn.hidden = true;
  } else {
    nextBtn.addEventListener('click', ()=> {
      window.location.href= nextStage.href;
    })
  };

  mobileNav.appendChild(prevBtn);
  mobileNav.appendChild(currentLabel);
  mobileNav.appendChild(nextBtn);
  stagesRow.appendChild(inner);
  stagesRow.appendChild(mobileNav);

  /*
  Здесь создадим кнопки для логина
  */
  function createAuthModal() {
    const authModal = document.createElement('div');
    authModal.className = 'auth-modal-root';
    authModal.hidden = true;
    authModal.innerHTML =
    ` <div class="auth-modal-overlay">
        <div class="auth-modal-panel">
          <header class="auth-modal-header">
            <h1 class="auth-modal-title">Войти</h1>
            <button type="button" class="auth-close-btn" aria-label="Закрыть">×</button>
          </header>
          <div class="auth-fields-login">
            <label class="auth-label" for="authEmailInput">Email</label>
            <input id="authEmailInput" type="email" class="auth-input" autocomplete="email" />
            <label class="auth-label" for="authPasswordInput">Пароль</label>
            <div class="auth-password-wrap">
              <input id="authPasswordInput" type="password" class="auth-input" autocomplete="current-password" />
              <button type="button" class="auth-password-toggle" aria-label="Показать пароль">Показать</button>
            </div>
          </div>
          <div class="auth-fields-otp" hidden>
            <p class="auth-otp-hint">Мы отправили код на вашу почту. Введите его ниже.</p>
            <label class="auth-label" for="authOtpInput">Код из письма</label>
            <input id="authOtpInput" type="text" inputmode="numeric" maxlength="6" class="auth-input" autocomplete="one-time-code" />
            <button type="button" class="auth-resend-btn">Отправить код ещё раз</button>
          </div>
          <div class="auth-fields-reset" hidden>
            <label class="auth-label" for="authNewPasswordInput">Новый пароль</label>
            <input id="authNewPasswordInput" type="password" class="auth-input" autocomplete="new-password" />
            <label class="auth-label" for="authNewPasswordRepeatInput">Повторите пароль</label>
            <input id="authNewPasswordRepeatInput" type="password" class="auth-input" autocomplete="new-password" />
          </div>
          <label class="auth-privacy" hidden>
            <input id="authPrivacyCheckbox" type="checkbox" />
            <span><span class="auth-required-mark" aria-hidden="true">*</span> Я согласен(на) на обработку персональных данных самозанятым Мищенко&nbsp;А.&nbsp;С. (ИНН&nbsp;772647818513) и принимаю
              <a href="./privacy.html" target="_blank" rel="noopener noreferrer">политику обработки персональных данных</a>
            </span>
          </label>
          <button type="button" class="auth-forgot-btn">Забыли пароль?</button>
          <button type="button" class="auth-submit-btn">Войти</button>
          <p class="auth-register-hint">Нет аккаунта?</p>
          <button type="button" class="auth-register-btn">Перейти к регистрации</button>
          <p class="auth-error" hidden></p>
        </div>
      </div>
    `;

    const overlay = authModal.querySelector('.auth-modal-overlay');
    const closeBtn = authModal.querySelector('.auth-close-btn');
    const closeAuthModal = () => {
      authModal.hidden = true;
    };

    closeBtn?.addEventListener('click', closeAuthModal);
    overlay?.addEventListener('click', (event) => {
      if (event.target === overlay) closeAuthModal();
    });

    return authModal;
  }
  
  const authModal = createAuthModal();
  const authTitleEl = authModal.querySelector('.auth-modal-title');
  const authEmailInput = authModal.querySelector('#authEmailInput');
  const authPasswordInput = authModal.querySelector('#authPasswordInput');
  const authPasswordToggle = authModal.querySelector('.auth-password-toggle');
  const authOtpInput = authModal.querySelector('#authOtpInput');
  const authLoginFields = authModal.querySelector('.auth-fields-login');
  const authOtpFields = authModal.querySelector('.auth-fields-otp');
  const authSubmitBtn = authModal.querySelector('.auth-submit-btn');
  const authHintEl = authModal.querySelector('.auth-register-hint');
  const authRegisterBtn = authModal.querySelector('.auth-register-btn');
  const authResendBtn = authModal.querySelector('.auth-resend-btn');
  const authForgotBtn = authModal.querySelector('.auth-forgot-btn');
  const authResetFields = authModal.querySelector('.auth-fields-reset');
  const authNewPasswordInput = authModal.querySelector('#authNewPasswordInput');
  const authNewPasswordRepeatInput = authModal.querySelector('#authNewPasswordRepeatInput');
  const authPasswordWrap = authModal.querySelector('.auth-password-wrap');
  const authPrivacyLabel = authModal.querySelector('.auth-privacy');
  const authPrivacyCheckbox = authModal.querySelector('#authPrivacyCheckbox');
  const authErrorEl = authModal.querySelector('.auth-error');

  // Clicking the policy link must not toggle the checkbox.
  authPrivacyLabel?.querySelector('a')?.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  authPasswordToggle?.addEventListener('click', () => {
    if (!authPasswordInput) return;
    const showPlain = authPasswordInput.type === 'password';
    // LEARNING NOTE: switching input type between password and text shows/hides the value.
    authPasswordInput.type = showPlain ? 'text' : 'password';
    authPasswordToggle.textContent = showPlain ? 'Скрыть' : 'Показать';
    authPasswordToggle.setAttribute(
      'aria-label',
      showPlain ? 'Скрыть пароль' : 'Показать пароль',
    );
  });
  // LEARNING NOTE: three screens in one modal — login, register, otp.
  let authMode = 'login';
  const setAuthMode = (mode) => {
    if (mode === 'register') authMode = 'register';
    else if (mode === 'otp') authMode = 'otp';
    else if (mode === 'forgot') authMode = 'forgot';
    else if (mode === 'reset') authMode = 'reset';
    else authMode = 'login';

    const isRegister = authMode === 'register';
    const isOtp = authMode === 'otp';
    const isForgot = authMode === 'forgot';
    const isReset = authMode === 'reset';

    if (authLoginFields) authLoginFields.hidden = isOtp || isReset;
    if (authOtpFields) authOtpFields.hidden = !(isOtp || isReset);
    if (authResetFields) authResetFields.hidden = !isReset;
    if (authPasswordWrap) authPasswordWrap.hidden = isForgot;
    // Checkbox only on registration — must be unchecked until the user ticks it.
    if (authPrivacyLabel) authPrivacyLabel.hidden = !isRegister;
    if (isRegister && authPrivacyCheckbox) authPrivacyCheckbox.checked = false;
    const passwordLabel = authModal.querySelector('label[for="authPasswordInput"]');
    if (passwordLabel) passwordLabel.hidden = isForgot;
    if (authHintEl) authHintEl.hidden = isOtp || isReset;
    if (authRegisterBtn) authRegisterBtn.hidden = isOtp || isReset;
    if (authForgotBtn) authForgotBtn.hidden = authMode !== 'login';
    const otpHint = authModal.querySelector('.auth-otp-hint');
    if (otpHint) {
      otpHint.textContent = isReset
        ? 'Мы отправили код на почту. Введите его и задайте новый пароль.'
        : 'Мы отправили код на вашу почту. Введите его ниже.';
    }

    if (authTitleEl) {
      if (isReset) authTitleEl.textContent = 'Новый пароль';
      else if (isForgot) authTitleEl.textContent = 'Сброс пароля';
      else if (isOtp) authTitleEl.textContent = 'Подтверждение email';
      else if (isRegister) authTitleEl.textContent = 'Регистрация';
      else authTitleEl.textContent = 'Войти';
    }
    if (authSubmitBtn) {
      if (isReset) authSubmitBtn.textContent = 'Сохранить пароль';
      else if (isForgot) authSubmitBtn.textContent = 'Отправить код';
      else if (isOtp) authSubmitBtn.textContent = 'Подтвердить код';
      else if (isRegister) authSubmitBtn.textContent = 'Зарегистрироваться';
      else authSubmitBtn.textContent = 'Войти';
    }
    if (authHintEl) {
      if (isForgot) authHintEl.textContent = 'Вспомнили пароль?';
      else if (isRegister) authHintEl.textContent = 'Уже есть аккаунт?';
      else authHintEl.textContent = 'Нет аккаунта?';
    }
    if (authRegisterBtn) {
      if (isForgot) authRegisterBtn.textContent = 'Вернуться ко входу';
      else if (isRegister) authRegisterBtn.textContent = 'Перейти ко входу';
      else authRegisterBtn.textContent = 'Перейти к регистрации';
    }
    if (authErrorEl) {
      authErrorEl.hidden = true;
      authErrorEl.textContent = '';
    }
  };
  const openAuthModal = () => {
    setAuthMode('login');
    if (authErrorEl) {
      authErrorEl.hidden = true;
      authErrorEl.textContent = '';
    }
    authModal.hidden = false;
    authEmailInput?.focus();
  };
  const closeAuthModal = () => {
    authModal.hidden = true;
  };
  const openOtpStep = (email) => {
    if (authEmailInput && email) authEmailInput.value = email;
    if (authOtpInput) authOtpInput.value = '';
    setAuthMode('otp');
    authModal.hidden = false;
    authOtpInput?.focus();
  };

  const AUTH_TOKEN_KEY = 'cc_auth_token';
  const AUTH_EMAIL_KEY = 'cc_auth_email';
  const AUTH_API_BASE = resolveApiBase();
  const getAuthUrl = (path) => apiUrl(path);

  const loginBtn = document.createElement('button');
  loginBtn.type = 'button';
  loginBtn.className = 'stage-nav-login';
  loginBtn.textContent = 'Войти';

  const userEmailEl = document.createElement('span');
  userEmailEl.className = 'stage-nav-user';
  userEmailEl.hidden = true;

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'stage-nav-logout';
  logoutBtn.textContent = 'Выйти';
  logoutBtn.title = 'Выйти из аккаунта';
  logoutBtn.hidden = true;

  const accountLink = document.createElement('a');
  accountLink.className = 'stage-nav-account';
  accountLink.href = './account.html';
  accountLink.textContent = 'Мои пробы';
  accountLink.title = 'Личный кабинет: сохранённые пробы';
  accountLink.hidden = true;

  let isAuthorized = false;
  let currentEmail = '';
  const getStoredToken = () => window.localStorage.getItem(AUTH_TOKEN_KEY) || '';
  const setStoredAuth = (token, email) => {
    window.localStorage.setItem(AUTH_TOKEN_KEY, token);
    window.localStorage.setItem(AUTH_EMAIL_KEY, email);
  };
  const clearStoredAuth = () => {
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
    window.localStorage.removeItem(AUTH_EMAIL_KEY);
  };
  const setAuthUiState = (authorized, email = '') => {
    isAuthorized = authorized;
    currentEmail = email;
    loginBtn.hidden = authorized;
    logoutBtn.hidden = !authorized;
    userEmailEl.hidden = !authorized;
    userEmailEl.textContent = email;
    userEmailEl.title = email;
    accountLink.hidden = !authorized;
    // saveBtn is created below; updateSaveButtonHint is assigned once it exists.
    if (typeof updateSaveButtonHint === 'function') updateSaveButtonHint();
    window.dispatchEvent(
      new CustomEvent('cc-auth-change', { detail: { authorized, email } }),
    );
  };
  let updateSaveButtonHint = () => {};
  const showAuthError = (message) => {
    if (!authErrorEl) return;
    authErrorEl.hidden = false;
    authErrorEl.textContent = message;
  };
  const getValidationMessage = (payload) => {
    const details = Array.isArray(payload?.detail) ? payload.detail : [];
    if (!details.length) return 'Проверьте введенные данные.';
    const first = details[0];
    return String(first?.msg || first?.message || 'Проверьте введенные данные.');
  };
  const fetchCurrentUserEmail = async (token) => {
    const response = await fetch(getAuthUrl('/me'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    return String(data?.email || '').trim();
  };
  const handleLogout = async () => {
    const token = getStoredToken();
    if (token) {
      try {
        await fetch(getAuthUrl('/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        /* ignore network errors on logout */
      }
    }
    clearStoredAuth();
    setAuthUiState(false, '');
  };
  const readErrorPayload = async (response) => {
    try {
      return await response.json();
    } catch {
      return null;
    }
  };
  const handleLogin = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    const password = String(authPasswordInput?.value || '');
    if (!email || !password) {
      showAuthError('Введите email и пароль.');
      return;
    }
    if (authErrorEl) {
      authErrorEl.hidden = true;
      authErrorEl.textContent = '';
    }
    if (authSubmitBtn) authSubmitBtn.disabled = true;
    try {
      const loginResponse = await fetch(getAuthUrl('/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!loginResponse.ok) {
        const payload = await readErrorPayload(loginResponse);
        if (loginResponse.status === 403) {
          const detail = payload?.detail;
          const detailCode = detail && typeof detail === 'object' ? detail.code : '';
          if (detailCode === 'email_not_verified') {
            openOtpStep(detail.email || email);
            showAuthError('Подтвердите email кодом из письма.');
            return;
          }
        }
        if (loginResponse.status === 401) {
          throw new Error('Неверный email или пароль.');
        }
        if (loginResponse.status === 429) {
          throw new Error('Слишком много попыток входа. Попробуйте позже.');
        }
        throw new Error(`Ошибка входа: HTTP ${loginResponse.status}`);
      }
      const loginData = await loginResponse.json();
      const token = String(loginData?.access_token || '').trim();
      if (!token) throw new Error('Сервер не вернул токен.');
      const userEmail = await fetchCurrentUserEmail(token);
      if (!userEmail) throw new Error('Не удалось получить профиль пользователя.');
      setStoredAuth(token, userEmail);
      setAuthUiState(true, userEmail);
      if (authPasswordInput) authPasswordInput.value = '';
      closeAuthModal();
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка входа.');
    } finally {
      if (authSubmitBtn) authSubmitBtn.disabled = false;
    }
  };
  const handleRegister = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    const password = String(authPasswordInput?.value || '');
    if (!email || !password) {
      showAuthError('Введите email и пароль.');
      return;
    }
    // LEARNING NOTE: consent must be an explicit user action (unchecked by default).
    if (!authPrivacyCheckbox?.checked) {
      showAuthError('Чтобы зарегистрироваться, отметьте согласие с политикой персональных данных.');
      return;
    }
    if (authErrorEl) {
      authErrorEl.hidden = true;
      authErrorEl.textContent = '';
    }
    if (authSubmitBtn) authSubmitBtn.disabled = true;
    try {
      const registerResponse = await fetch(getAuthUrl('/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!registerResponse.ok) {
        if (registerResponse.status === 409) {
          setAuthMode('login');
          throw new Error('Этот email уже зарегистрирован. Войдите или нажмите «Забыли пароль?».');
        }
        if (registerResponse.status === 422) {
          const payload = await readErrorPayload(registerResponse);
          throw new Error(getValidationMessage(payload));
        }
        if (registerResponse.status === 429) {
          throw new Error('Подождите немного и запросите код снова.');
        }
        if (registerResponse.status === 502) {
          throw new Error('Не удалось отправить письмо. Попробуйте ещё раз позже.');
        }
        throw new Error(`Ошибка регистрации: HTTP ${registerResponse.status}`);
      }
      const registerData = await registerResponse.json().catch(() => ({}));
      if (authPasswordInput) authPasswordInput.value = '';
      openOtpStep(email);
      if (registerData?.email_send_failed) {
        showAuthError('Письмо не отправилось. Нажмите «Отправить код ещё раз».');
      } else {
        showAuthError(registerData?.message || 'Код отправлен на почту.');
      }
      if (authErrorEl) authErrorEl.hidden = false;
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка регистрации.');
    } finally {
      if (authSubmitBtn) authSubmitBtn.disabled = false;
    }
  };
  const handleVerifyOtp = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    const code = String(authOtpInput?.value || '').trim();
    if (!email || !code) {
      showAuthError('Введите email и код из письма.');
      return;
    }
    if (authErrorEl) {
      authErrorEl.hidden = true;
      authErrorEl.textContent = '';
    }
    if (authSubmitBtn) authSubmitBtn.disabled = true;
    try {
      const verifyResponse = await fetch(getAuthUrl('/verify-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      if (!verifyResponse.ok) {
        if (verifyResponse.status === 400) {
          throw new Error('Неверный или просроченный код.');
        }
        if (verifyResponse.status === 422) {
          const payload = await readErrorPayload(verifyResponse);
          throw new Error(getValidationMessage(payload));
        }
        throw new Error(`Ошибка подтверждения: HTTP ${verifyResponse.status}`);
      }
      const verifyData = await verifyResponse.json();
      const token = String(verifyData?.access_token || '').trim();
      const userEmail = String(verifyData?.email || email).trim();
      if (!token) throw new Error('Сервер не вернул токен.');
      setStoredAuth(token, userEmail);
      setAuthUiState(true, userEmail);
      if (authOtpInput) authOtpInput.value = '';
      closeAuthModal();
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка подтверждения.');
    } finally {
      if (authSubmitBtn) authSubmitBtn.disabled = false;
    }
  };
  const handleForgotPassword = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    if (!email) {
      showAuthError('Введите email.');
      return;
    }
    if (authSubmitBtn) authSubmitBtn.disabled = true;
    try {
      const response = await fetch(getAuthUrl('/forgot-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!response.ok && response.status !== 429) {
        throw new Error(`Не удалось отправить код: HTTP ${response.status}`);
      }
      if (authOtpInput) authOtpInput.value = '';
      if (authNewPasswordInput) authNewPasswordInput.value = '';
      if (authNewPasswordRepeatInput) authNewPasswordRepeatInput.value = '';
      setAuthMode('reset');
      showAuthError('Если такой email есть в системе, мы отправили код. Проверьте почту.');
      if (authErrorEl) authErrorEl.hidden = false;
      authOtpInput?.focus();
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка сброса пароля.');
    } finally {
      if (authSubmitBtn) authSubmitBtn.disabled = false;
    }
  };
  const handleResetPassword = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    const code = String(authOtpInput?.value || '').trim();
    const newPassword = String(authNewPasswordInput?.value || '');
    const repeatPassword = String(authNewPasswordRepeatInput?.value || '');
    if (!email || !code || !newPassword) {
      showAuthError('Введите код и новый пароль.');
      return;
    }
    if (newPassword !== repeatPassword) {
      showAuthError('Пароли не совпадают.');
      return;
    }
    if (authSubmitBtn) authSubmitBtn.disabled = true;
    try {
      const response = await fetch(getAuthUrl('/reset-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code, new_password: newPassword }),
      });
      if (!response.ok) {
        if (response.status === 400) {
          throw new Error('Неверный или просроченный код.');
        }
        if (response.status === 422) {
          const payload = await readErrorPayload(response);
          throw new Error(getValidationMessage(payload));
        }
        throw new Error(`Ошибка сброса пароля: HTTP ${response.status}`);
      }
      const data = await response.json();
      const token = String(data?.access_token || '').trim();
      const userEmail = String(data?.email || email).trim();
      if (!token) throw new Error('Сервер не вернул токен.');
      setStoredAuth(token, userEmail);
      setAuthUiState(true, userEmail);
      if (authOtpInput) authOtpInput.value = '';
      if (authNewPasswordInput) authNewPasswordInput.value = '';
      if (authNewPasswordRepeatInput) authNewPasswordRepeatInput.value = '';
      closeAuthModal();
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка сброса пароля.');
    } finally {
      if (authSubmitBtn) authSubmitBtn.disabled = false;
    }
  };
  const handleResendOtp = async () => {
    const email = String(authEmailInput?.value || '').trim().toLowerCase();
    if (!email) {
      showAuthError('Сначала укажите email.');
      return;
    }
    if (authResendBtn) authResendBtn.disabled = true;
    try {
      const resendPath = authMode === 'reset' ? '/forgot-password' : '/resend-otp';
      const resendResponse = await fetch(getAuthUrl(resendPath), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!resendResponse.ok) {
        if (resendResponse.status === 429) {
          throw new Error('Подождите около минуты перед повторной отправкой.');
        }
        throw new Error(`Не удалось отправить код: HTTP ${resendResponse.status}`);
      }
      showAuthError('Новый код отправлен на почту.');
      if (authErrorEl) authErrorEl.hidden = false;
    } catch (error) {
      showAuthError(error instanceof Error ? error.message : 'Ошибка повторной отправки.');
    } finally {
      if (authResendBtn) authResendBtn.disabled = false;
    }
  };
  const bootstrapAuthUi = async () => {
    const token = getStoredToken();
    const cachedEmail = String(window.localStorage.getItem(AUTH_EMAIL_KEY) || '').trim();
    if (!token) {
      setAuthUiState(false, '');
      return;
    }
    if (cachedEmail) {
      setAuthUiState(true, cachedEmail);
    }
    try {
      const userEmail = await fetchCurrentUserEmail(token);
      if (!userEmail) throw new Error('Empty email');
      setStoredAuth(token, userEmail);
      setAuthUiState(true, userEmail);
    } catch {
      clearStoredAuth();
      setAuthUiState(false, '');
    }
  };

  authSubmitBtn?.addEventListener('click', () => {
    if (authMode === 'otp') {
      handleVerifyOtp();
      return;
    }
    if (authMode === 'register') {
      handleRegister();
      return;
    }
    if (authMode === 'forgot') {
      handleForgotPassword();
      return;
    }
    if (authMode === 'reset') {
      handleResetPassword();
      return;
    }
    handleLogin();
  });
  authEmailInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    if (authMode === 'forgot') handleForgotPassword();
  });
  authPasswordInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      if (authMode === 'register') {
        handleRegister();
        return;
      }
      handleLogin();
    }
  });
  authNewPasswordRepeatInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') handleResetPassword();
  });
  authOtpInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      handleVerifyOtp();
    }
  });
  authResendBtn?.addEventListener('click', () => {
    handleResendOtp();
  });
  authForgotBtn?.addEventListener('click', () => {
    setAuthMode('forgot');
    authEmailInput?.focus();
  });
  authRegisterBtn?.addEventListener('click', () => {
    if (authMode === 'forgot' || authMode === 'register') {
      setAuthMode('login');
      return;
    }
    setAuthMode('register');
  });
  loginBtn.addEventListener('click', () => {
    openAuthModal();
  });
  logoutBtn.addEventListener('click', () => {
    handleLogout();
  });

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'stage-nav-save';
  saveBtn.setAttribute('aria-label', 'Сохранить пробу');
  updateSaveButtonHint = () => {
    if (isAuthorized) {
      saveBtn.textContent = 'Сохранить на сервер';
      saveBtn.title =
        'Сохранить текущий снимок пробы в ваш аккаунт (можно и частично готовый)';
    } else {
      saveBtn.textContent = 'Сохранить пробу';
      saveBtn.title = 'Войдите, чтобы сохранить пробу в аккаунт';
    }
  };
  updateSaveButtonHint();
  saveBtn.addEventListener('click', async () => {
    if (!isAuthorized) {
      openAuthModal();
      return;
    }
    const token = getStoredToken();
    if (!token) {
      openAuthModal();
      return;
    }
    saveBtn.disabled = true;
    try {
      const updatingId = getActiveRehearsalId();
      const result = await uploadSessionToServer(AUTH_API_BASE, token, '', updatingId);
      const audioCount = Number(result?.audio_count || 0);
      const limits = result?.limits;
      const limitsLine = limits
        ? `\nЛимит: ${limits.used_rehearsals}/${limits.max_rehearsals} проб, ` +
          `${limits.used_audio_seconds}/${limits.max_audio_seconds} сек аудио.`
        : '';
      const modeLine = updatingId ? 'Обновлена существующая проба' : 'Создана новая проба';
      const goCabinet = window.confirm(
        `${modeLine}${result?.title ? `: «${result.title}»` : ''}.\n` +
          `Аудиофайлов: ${audioCount}.${limitsLine}\n\nПерейти в «Мои пробы»?`,
      );
      if (goCabinet) window.location.href = './account.html';
    } catch (e) {
      console.error(e);
      window.alert(
        e instanceof Error
          ? e.message
          : 'Не удалось сохранить пробу на сервер. Проверьте вход и что backend запущен.',
      );
    } finally {
      saveBtn.disabled = false;
    }
  });

  const loadBtn = document.createElement('button');
  loadBtn.type = 'button';
  loadBtn.className = 'stage-nav-load';
  loadBtn.textContent = 'Загрузить пробу';
  loadBtn.setAttribute('aria-label', 'Загрузить пробу');
  loadBtn.title = 'Подставить пробу из файла на компьютере (заменит текущие данные). Обычно удобнее «Мои пробы».';
  loadBtn.addEventListener('click', () => {
    const ok = window.confirm(
      'Заменить текущие данные пробы содержимым файла с компьютера?\n\n' +
        'Чтобы вернуться к пробе из аккаунта, лучше откройте «Мои пробы» после входа.'
    );
    if (!ok) return;
    pickAndImportSessionBackup({
      onSuccess() {
        window.location.href = resolveLastAvailableHref();
      },
      onError(msg) {
        window.alert(`Не удалось загрузить пробу: ${msg}`);
      },
    });
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'stage-nav-reset';
  resetBtn.textContent = 'Сбросить всё';
  resetBtn.setAttribute('aria-label', 'Сбросить всё');
  resetBtn.title = 'Очистить текст сценария, разбор, роль и все аудиозаписи';
  resetBtn.addEventListener('click', async () => {
    const ok = window.confirm(
      'Удалить все данные этой пробы?\n\n' +
        'Очистятся текст сцены, разбор на блоки, выбранная роль, записи партнёров и ваших реплик. ' +
        'Действие нельзя отменить.'
    );
    if (!ok) return;
    resetBtn.disabled = true;
    try {
      await resetAllAppData();
      window.location.href = './index.html';
    } catch (e) {
      console.error(e);
      resetBtn.disabled = false;
      window.alert('Не удалось выполнить сброс. Попробуйте ещё раз.');
    }
  });

  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'stage-nav-help';
  helpBtn.textContent = '?';
  helpBtn.setAttribute('aria-label', 'Пояснение по кнопкам');
  helpBtn.title = 'Как работают кнопки';

  const helpModal = document.createElement('div');
  helpModal.className = 'stage-nav-help-modal';
  helpModal.setAttribute('aria-hidden', 'true');
  helpModal.innerHTML = `
    <div class="stage-nav-help-modal__panel" role="dialog" aria-modal="true" aria-labelledby="stageNavHelpTitle">
      <div class="stage-nav-help-modal__header">
        <h2 id="stageNavHelpTitle" class="stage-nav-help-modal__title">Как пользоваться кнопками</h2>
        <button type="button" class="stage-nav-help-modal__close" aria-label="Закрыть окно">×</button>
      </div>
      <div class="stage-nav-help-modal__content">
        <p>Без регистрации можно спокойно репетировать прямо в браузере. Если <strong>зарегистрируетесь и войдёте</strong>, сможете сохранять пробы на сервер и возвращаться к ним позже — когда удобно.</p>
        <p><strong>Сохранить пробу:</strong> кладёт текущую работу в ваш аккаунт (можно и незавершённую). Без входа откроется окно регистрации / входа.</p>
        <p><strong>Мои пробы:</strong> после входа здесь список сохранённых проб — откройте любую и продолжите с того места, где остановились.</p>
        <p><strong>Загрузить пробу:</strong> редкий случай — подставить в браузер пробу из файла на компьютере. Обычно достаточно «Мои пробы».</p>
        <p><strong>Сбросить всё:</strong> очищает только текущую работу в этом браузере. Пробы в аккаунте не удаляет.</p>
      </div>
    </div>
  `;

  const closeHelpModal = () => {
    helpModal.classList.remove('is-open');
    helpModal.setAttribute('aria-hidden', 'true');
  };

  helpBtn.addEventListener('click', () => {
    helpModal.classList.add('is-open');
    helpModal.setAttribute('aria-hidden', 'false');
  });

  const helpModalCloseBtn = helpModal.querySelector('.stage-nav-help-modal__close');
  if (helpModalCloseBtn) {
    helpModalCloseBtn.addEventListener('click', closeHelpModal);
  }

  helpModal.addEventListener('click', (event) => {
    if (event.target === helpModal) {
      closeHelpModal();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && helpModal.classList.contains('is-open')) {
      closeHelpModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !authModal.hidden) {
      authModal.hidden = true;
    }
  });
  

  const authBar = document.createElement('div');
  authBar.className = 'stage-nav-auth';
  authBar.appendChild(accountLink);
  authBar.appendChild(userEmailEl);
  authBar.appendChild(loginBtn);
  authBar.appendChild(logoutBtn);
  topBar.appendChild(authBar);

  toolsRow.appendChild(helpBtn);
  toolsRow.appendChild(saveBtn);
  toolsRow.appendChild(loadBtn);
  toolsRow.appendChild(resetBtn);

  mainRow.appendChild(stagesRow);
  mainRow.appendChild(toolsRow);

  // Account on top; one main row: stages (left) + actions (right)
  nav.appendChild(topBar);
  nav.appendChild(mainRow);
  nav.appendChild(helpModal);

  nav.classList.add('stage-nav--full')

  // Mount on body by default so page padding (.wrap / .layout) does not push
  // the whole header down from the top of the screen.
  const target = opts.prependTo ?? document.body;
  if (target === document.body) {
    document.body.insertBefore(nav, document.body.firstChild);
  } else {
    target.insertBefore(nav, target.firstChild);
  }
  document.body.appendChild(authModal);
  bootstrapAuthUi();
}
