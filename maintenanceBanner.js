import { initMetrika } from './analytics.js';

initMetrika();

const BANNER_ID = 'maintenanceBanner';
const TOGGLE_ID = 'maintenanceBannerToggle';
const LS_HIDDEN_KEY = 'maintenanceBannerHidden';

if (!document.getElementById(BANNER_ID)) {
  const banner = document.createElement('aside');
  banner.id = BANNER_ID;
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.innerHTML = `
    <button type="button" class="maintenance-banner__close" aria-label="Скрыть плашку">×</button>
    <div class="maintenance-banner__title">
      <span class="maintenance-banner__badge">Beta</span>
      Cinema Casting — закрытое тестирование
    </div>
    <div class="maintenance-banner__text">
      Ищем первых актёров для бета-теста. Сервис бесплатный, без регистрации.
    </div>
    <div class="maintenance-banner__text maintenance-banner__text--compact">
      Нашли баг или есть идея? Напишите:
    </div>
    <div class="maintenance-banner__contacts">
      <a href="https://t.me/artemmish" target="_blank" rel="noopener noreferrer">Telegram: @artemmish</a>
      <a href="mailto:artem.mishchenko16@gmail.com">artem.mishchenko16@gmail.com</a>
    </div>
  `;

  const toggleBtn = document.createElement('button');
  toggleBtn.id = TOGGLE_ID;
  toggleBtn.type = 'button';
  toggleBtn.setAttribute('aria-label', 'Показать информацию о бете');
  toggleBtn.textContent = 'β';

  const style = document.createElement('style');
  style.textContent = `
    #${BANNER_ID} {
      position: fixed;
      right: 12px;
      bottom: 12px;
      z-index: 3000;
      width: min(380px, calc(100vw - 24px));
      border: 1px solid #3a3a3a;
      border-radius: 12px;
      background: #171717;
      color: #f4f4f4;
      padding: 12px 14px;
      font-family: Inter, Segoe UI, Roboto, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.4;
    }

    #${BANNER_ID}.is-hidden {
      display: none;
    }

    #${BANNER_ID} .maintenance-banner__close {
      position: absolute;
      top: 6px;
      right: 8px;
      border: none;
      background: transparent;
      color: #a3a3a3;
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
      padding: 2px 4px;
    }

    #${BANNER_ID} .maintenance-banner__close:hover {
      color: #f4f4f4;
    }

    #${BANNER_ID} .maintenance-banner__title {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-weight: 700;
      margin-bottom: 6px;
      color: #f4f4f4;
      padding-right: 20px;
    }

    #${BANNER_ID} .maintenance-banner__badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      background: transparent;
      border: 1px solid #5c5c5c;
      color: #f4f4f4;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }

    #${BANNER_ID} .maintenance-banner__text {
      color: #d4d4d4;
      margin-bottom: 6px;
    }

    #${BANNER_ID} .maintenance-banner__text--compact {
      margin-bottom: 4px;
      font-size: 12px;
    }

    #${BANNER_ID} .maintenance-banner__contacts {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    #${BANNER_ID} a {
      color: #f4f4f4;
      text-decoration: underline;
      text-underline-offset: 2px;
      word-break: break-word;
    }

    #${BANNER_ID} a:hover {
      color: #ffffff;
      text-decoration: underline;
    }

    #${TOGGLE_ID} {
      position: fixed;
      right: 12px;
      bottom: 12px;
      z-index: 3001;
      width: 42px;
      height: 42px;
      border: 1px solid #5c5c5c;
      border-radius: 999px;
      background: #171717;
      color: #f4f4f4;
      cursor: pointer;
      display: none;
      font-size: 16px;
      font-weight: 800;
      line-height: 1;
    }

    #${TOGGLE_ID}.is-visible {
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
  `;

  const setHidden = (hidden) => {
    banner.classList.toggle('is-hidden', hidden);
    toggleBtn.classList.toggle('is-visible', hidden);
    localStorage.setItem(LS_HIDDEN_KEY, hidden ? '1' : '0');
  };

  banner.querySelector('.maintenance-banner__close')?.addEventListener('click', () => setHidden(true));
  toggleBtn.addEventListener('click', () => setHidden(false));

  const savedHidden = localStorage.getItem(LS_HIDDEN_KEY) === '1';
  if (savedHidden) setHidden(true);

  document.head.appendChild(style);
  document.body.appendChild(banner);
  document.body.appendChild(toggleBtn);
}
