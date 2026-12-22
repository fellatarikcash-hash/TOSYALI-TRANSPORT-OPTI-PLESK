/**
 * Client HTTP natif pour l'API backend PHP / MySQL Plesk (/api/...).
 * Le jeton d'authentification Bearer est conservé exclusivement en mémoire vive.
 */

export const API_BASE_URL = 'https://TRANSPORT.OPTI.geocimetiere.org/api';

let memoryAuthToken: string | null = null;

export function setApiAuthToken(token: string | null): void {
  memoryAuthToken = token && token.trim().length > 0 ? token.trim() : null;
}

export function getApiAuthToken(): string | null {
  return memoryAuthToken;
}

export function clearApiAuthToken(): void {
  memoryAuthToken = null;
}

export function buildApiUrl(path: string): string {
  if (!path) return API_BASE_URL;
  const clean = path.startsWith('/') ? path : `/${path}`;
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
  if (!skipAuth && memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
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

  if (!response.ok) {
    const errMsg =
      parsed?.error ||
      parsed?.message ||
      `Erreur API HTTP ${response.status}`;
    throw new ApiError(errMsg, response.status, parsed?.code);
  }

  return parsed as T;
}

export async function apiFetchBlob(
  path: string,
  options: Omit<RequestInit, 'body'> = {}
): Promise<Blob> {
  const url = buildApiUrl(path);
  const headers = new Headers(options.headers || undefined);
  if (memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new ApiError(`Échec téléchargement HTTP ${response.status}`, response.status);
  }
  return await response.blob();
}
