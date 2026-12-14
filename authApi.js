/**
 * Where the browser should send /login, /register, /rehearsals.
 *
 * One server process serves both the pages and the API, so we use the same
 * origin (empty base → `/login` on the current host).
 *
 * Override for debugging a separate API:
 *   localStorage.setItem('AUTH_API_BASE', 'http://127.0.0.1:8000')
 */
const AUTH_API_BASE_STORAGE_KEY = 'AUTH_API_BASE';

export function resolveApiBase() {
  const stored = String(window.localStorage.getItem(AUTH_API_BASE_STORAGE_KEY) || '').trim();
  if (stored) {
    return stored.replace(/\/$/, '');
  }
  return '';
}

export function apiUrl(path) {
  const base = resolveApiBase();
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}
