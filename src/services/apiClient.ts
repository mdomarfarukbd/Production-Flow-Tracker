/**
 * Unified API client with triple-layer token-only persistence (no role stored in client storage),
 * automatic Authorization: Bearer + X-Requested-With headers, and sliding token renewal.
 */

const TOKEN_KEY = 'tpl_auth_token';

function readCookieToken(): string | null {
  try {
    const match = document.cookie.match(new RegExp('(?:^|; )' + TOKEN_KEY + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function writeCookieToken(token: string): void {
  try {
    document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; path=/; max-age=2592000; SameSite=Lax`;
  } catch {}
}

function clearCookieToken(): void {
  try {
    document.cookie = `${TOKEN_KEY}=; path=/; max-age=0; SameSite=Lax`;
    // Purge legacy role/user keys so client is never the source of truth for role
    document.cookie = 'tpl_auth_role=; path=/; max-age=0; SameSite=Lax';
    document.cookie = 'tpl_auth_user=; path=/; max-age=0; SameSite=Lax';
  } catch {}
}

export function getAuthToken(): string | null {
  try {
    return (
      localStorage.getItem(TOKEN_KEY) ||
      sessionStorage.getItem(TOKEN_KEY) ||
      readCookieToken()
    );
  } catch {
    return null;
  }
}

export function persistAuthToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(TOKEN_KEY, token);
    writeCookieToken(token);
    // Clean legacy keys if present
    localStorage.removeItem('tpl_auth_role');
    localStorage.removeItem('tpl_auth_user');
    sessionStorage.removeItem('tpl_auth_role');
    sessionStorage.removeItem('tpl_auth_user');
  } catch {}
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem('tpl_auth_role');
    localStorage.removeItem('tpl_auth_user');
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem('tpl_auth_role');
    sessionStorage.removeItem('tpl_auth_user');
    clearCookieToken();
  } catch {}
}

let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });

  // Capture sliding session token renewal
  const refreshed = res.headers.get('X-Session-Token');
  if (refreshed) {
    persistAuthToken(refreshed);
  }

  if (res.status === 401 && token && typeof input === 'string' && !input.includes('/api/login')) {
    clearAuthToken();
    onUnauthorizedCallback?.();
  }

  return res;
}
