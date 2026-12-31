const DEFAULT_SHARED_BACKEND = 'https://hash3media.ai.studio';

function resolveApiBase(): string {
  const configured = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '').trim();
  if (configured) return configured.replace(/\/$/, '');
  if (typeof window !== 'undefined') {
    const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    const isCapacitorNative = Boolean(cap?.isNativePlatform?.());
    const isCapacitorOrigin =
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'ionic:' ||
      (window.location.hostname === 'localhost' && window.location.port === '');
    if (isCapacitorNative || isCapacitorOrigin) {
      return DEFAULT_SHARED_BACKEND;
    }
  }
  return '';
}

export const API_BASE = resolveApiBase();
const AUTH_TOKEN_KEY = 'hash3_auth_token_v1';
const CACHED_USER_KEY = 'hash3_cached_user_v1';
const LOGGED_OUT_KEY = 'hash3_explicit_logout_v1';
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 1 full year (>= 1 month persistence)

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function writeCookie(name: string, value: string, maxAgeSeconds = COOKIE_MAX_AGE_SECONDS) {
  if (typeof document === 'undefined') return;
  try {
    const expires = new Date(Date.now() + maxAgeSeconds * 1000).toUTCString();
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const sameSite = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; Expires=${expires}; ${sameSite}`;
  } catch {
    // Ignore cookie errors
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
    return null;
  } catch {
    return null;
  }
}

function eraseCookie(name: string) {
  if (typeof document === 'undefined') return;
  try {
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const sameSite = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
    document.cookie = `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; ${sameSite}`;
  } catch {
    // Ignore cookie errors
  }
}

export function setExplicitLoggedOut(flag: boolean) {
  try {
    if (flag) {
      localStorage.setItem(LOGGED_OUT_KEY, '1');
      writeCookie(LOGGED_OUT_KEY, '1');
    } else {
      localStorage.removeItem(LOGGED_OUT_KEY);
      eraseCookie(LOGGED_OUT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function isExplicitlyLoggedOut(): boolean {
  try {
    return localStorage.getItem(LOGGED_OUT_KEY) === '1' || readCookie(LOGGED_OUT_KEY) === '1';
  } catch {
    return readCookie(LOGGED_OUT_KEY) === '1';
  }
}

function readStoredToken(): string | null {
  try {
    const fromLs = localStorage.getItem(AUTH_TOKEN_KEY);
    if (fromLs) {
      writeCookie(AUTH_TOKEN_KEY, fromLs);
      return fromLs;
    }
    const fromCookie = readCookie(AUTH_TOKEN_KEY);
    if (fromCookie) {
      localStorage.setItem(AUTH_TOKEN_KEY, fromCookie);
      return fromCookie;
    }
    return null;
  } catch {
    return readCookie(AUTH_TOKEN_KEY);
  }
}

let memoryToken: string | null = readStoredToken();

export function setAuthToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      writeCookie(AUTH_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      eraseCookie(AUTH_TOKEN_KEY);
    }
  } catch {
    if (token) writeCookie(AUTH_TOKEN_KEY, token);
    else eraseCookie(AUTH_TOKEN_KEY);
  }
}

export function getAuthToken(): string | null {
  if (!memoryToken) memoryToken = readStoredToken();
  return memoryToken;
}

export function saveCachedUser<T>(user: T | null) {
  try {
    if (user) {
      const fullJson = JSON.stringify(user);
      localStorage.setItem(CACHED_USER_KEY, fullJson);
      // Store compact cookie copy (< 3 KB) so browser cookies retain user identity too
      const clone = { ...(user as Record<string, unknown>) };
      if (typeof clone.avatar_url === 'string' && clone.avatar_url.length > 260) {
        clone.avatar_url = '';
      }
      if (typeof clone.bio === 'string' && clone.bio.length > 140) {
        clone.bio = clone.bio.slice(0, 140);
      }
      const compactJson = JSON.stringify(clone);
      if (compactJson.length <= 3200) {
        writeCookie(CACHED_USER_KEY, compactJson);
      }
    } else {
      localStorage.removeItem(CACHED_USER_KEY);
      eraseCookie(CACHED_USER_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readCachedUser<T>(): T | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY) || readCookie(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    const fromCookie = readCookie(CACHED_USER_KEY);
    if (!fromCookie) return null;
    try {
      return JSON.parse(fromCookie) as T;
    } catch {
      return null;
    }
  }
}

export function resolveMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/media/') && API_BASE) {
    return `${API_BASE}${trimmed}`;
  }
  return trimmed;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'Hash3MediaApp',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `Request failed (${res.status})`,
      res.status
    );
  }
  return data as T;
}

export function createRealtimeSocket(token: string): WebSocket | null {
  try {
    const parsedBase = API_BASE ? new URL(API_BASE) : null;
    const isSecure = parsedBase
      ? parsedBase.protocol === 'https:'
      : window.location.protocol === 'https:';
    const proto = isSecure ? 'wss:' : 'ws:';
    const baseHost = parsedBase ? parsedBase.host : window.location.host;
    return new WebSocket(`${proto}//${baseHost}/ws?token=${encodeURIComponent(token)}`);
  } catch {
    return null;
  }
}
