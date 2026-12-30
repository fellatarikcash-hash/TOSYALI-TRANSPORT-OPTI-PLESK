/**
 * Client HTTP natif pour l'API backend PHP / MySQL Plesk (/api/...).
 * Le jeton d'authentification Bearer est conservé exclusivement en mémoire vive.
 */

export const API_BASE_URL =
  typeof window !== 'undefined'
    ? window.location.hostname.toLowerCase().includes('geocimetiere.org')
      ? '/api'
      : (import.meta.env.VITE_API_BASE_URL || 'https://transport.opti.geocimetiere.org/api')
    : (process.env.VITE_API_BASE_URL || '/api');

const TOKEN_STORAGE_KEY = 'transportoptim_api_token';
let memoryAuthToken: string | null = null;

export function setApiAuthToken(token: string | null): void {
  memoryAuthToken = token && token.trim().length > 0 ? token.trim() : null;
  if (typeof window !== 'undefined') {
    try {
      if (memoryAuthToken) {
        localStorage.setItem(TOKEN_STORAGE_KEY, memoryAuthToken);
        sessionStorage.setItem(TOKEN_STORAGE_KEY, memoryAuthToken);
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }
}

export function getApiAuthToken(): string | null {
  if (memoryAuthToken) return memoryAuthToken;
  if (typeof window !== 'undefined') {
    try {
      const stored =
        localStorage.getItem(TOKEN_STORAGE_KEY) ||
        sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (stored && stored.trim().length > 0) {
        memoryAuthToken = stored.trim();
        return memoryAuthToken;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function clearApiAuthToken(): void {
  memoryAuthToken = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function buildApiUrl(path: string): string {
  if (!path) return API_BASE_URL;
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE_URL.startsWith('http://') || API_BASE_URL.startsWith('https://')) {
    if (clean === '/api') return API_BASE_URL;
    if (clean.startsWith('/api/')) {
      return `${API_BASE_URL}${clean.slice(4)}`;
    }
    return `${API_BASE_URL}${clean}`;
  }
  if (clean === '/api' || clean.startsWith('/api/')) {
    return clean;
  }
  return `${API_BASE_URL}${clean}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function isNetworkOfflineError(err: any): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err && typeof err === 'object' && Number(err.status) === 503) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('fetch failed') ||
    msg.includes('mysql') && msg.includes('indisponible')
  );
}

export function isMissingTableError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42S02' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes("doesn't exist") ||
    msg.includes('table absente') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: any;
  timeoutMs?: number;
  skipAuth?: boolean;
  rawBody?: BodyInit | null;
}

export async function apiFetch<T = any>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { body, rawBody, timeoutMs = 15000, skipAuth = false, headers: customHeaders, ...rest } = options;
  const url = buildApiUrl(path);
  const headers = new Headers(customHeaders || undefined);

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  const token = getApiAuthToken();
  if (!skipAuth && token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let payload: BodyInit | undefined;
  if (rawBody !== undefined && rawBody !== null) {
    payload = rawBody;
  } else if (body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    payload = JSON.stringify(body);
  }

  let signal = rest.signal;
  if (!signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    signal = AbortSignal.timeout(timeoutMs);
  }

  const response = await fetch(url, {
    ...rest,
    headers,
    body: payload,
    signal,
    credentials: 'same-origin',
  });

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new ApiError(
      'Réponse HTML inattendue reçue depuis /api (API PHP non configurée sur cet environnement).',
      503,
      'API_UNAVAILABLE'
    );
  }

  let parsed: any = null;
  if (response.status !== 204) {
    if (contentType.includes('application/json')) {
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
    } else {
      const text = await response.text();
      parsed = text ? { message: text } : null;
    }
  }

  if (response.status === 401 && !skipAuth) {
    clearApiAuthToken();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('transportoptim:auth-expired'));
      } catch {
        // ignore
      }
    }
  }

  if (!response.ok) {
    const rawErrMsg =
      parsed?.error ||
      parsed?.message ||
      `Erreur API HTTP ${response.status}`;
    const lowerErr = String(rawErrMsg).toLowerCase();
    if (lowerErr.includes('imunify360') || lowerErr.includes('bot-protection')) {
      throw new ApiError(
        "Accès à l'API Plesk bloqué par la protection anti-bot Imunify360. Demandez à Icosnet d'exclure /api/*.",
        response.status,
        'BOT_PROTECTION_BLOCKED'
      );
    }
    throw new ApiError(rawErrMsg, response.status, parsed?.code);
  }

  return parsed as T;
}

export async function apiFetchBlob(
  path: string,
  options: Omit<RequestInit, 'body'> = {}
): Promise<Blob> {
  const url = buildApiUrl(path);
  const headers = new Headers(options.headers || undefined);
  const token = getApiAuthToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  if (response.status === 401) {
    clearApiAuthToken();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('transportoptim:auth-expired'));
      } catch {
        // ignore
      }
    }
  }
  if (!response.ok) {
    throw new ApiError(`Échec téléchargement HTTP ${response.status}`, response.status);
  }
  return await response.blob();
}
