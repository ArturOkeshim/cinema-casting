/**
 * Where the browser should send /login, /register, /rehearsals.
 *
 * Locally frontend is :5500 and API is :8000, so we cannot use the page origin.
 * On the real site (fastroles.ru) nginx and the API share one origin.
 *
 * Override for debugging:
 *   localStorage.setItem('AUTH_API_BASE', 'http://127.0.0.1:8000')
 */
const AUTH_API_BASE_STORAGE_KEY = 'AUTH_API_BASE';

export function resolveApiBase() {
  const stored = String(window.localStorage.getItem(AUTH_API_BASE_STORAGE_KEY) || '').trim();
  if (stored) {
    return stored.replace(/\/$/, '');
  }

  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (isLocal) {
    return 'http://127.0.0.1:8000';
  }

  // Same host as the page: https://fastroles.ru/login etc.
  return '';
}

export function apiUrl(path) {
  const base = resolveApiBase();
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}
