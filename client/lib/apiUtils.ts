/**
 * Client helpers for same-origin Next.js API routes (`/api/...`).
 * Browser sessions use the httpOnly cookie; credentials are always included.
 */

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || '/api';

class ApiError extends Error {
  code?: string;
  /** Full parsed JSON error body, when available (e.g. appointment conflicts[]). */
  details?: Record<string, unknown>;

  constructor(
    message: string,
    public status: number,
    code?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

type AuthRedirectHandler = (payload: { code: string; message: string }) => void;

let authRedirectHandler: AuthRedirectHandler | null = null;

export function setAuthRedirectHandler(handler: AuthRedirectHandler | null) {
  authRedirectHandler = handler;
}

const COMPANY_ID_KEY = 'selectedCompanyId';

export function getSelectedCompanyId(): string | null {
  if (typeof window === 'undefined') return null;
  const value = localStorage.getItem(COMPANY_ID_KEY);
  return value && value.trim() ? value.trim() : null;
}

export function setSelectedCompanyId(companyId: string | null) {
  if (typeof window === 'undefined') return;
  if (companyId) localStorage.setItem(COMPANY_ID_KEY, companyId);
  else localStorage.removeItem(COMPANY_ID_KEY);
}

function buildAuthHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const companyId = getSelectedCompanyId();
  if (companyId) {
    headers['x-company-id'] = companyId;
  }
  return headers;
}

function resolveUrl(endpoint: string): string {
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  if (BASE_URL.startsWith('http')) {
    return `${BASE_URL.replace(/\/$/, '')}${path}`;
  }
  return `${BASE_URL.replace(/\/$/, '')}${path}`;
}

async function parseError(
  res: Response
): Promise<{ message: string; code?: string; body?: Record<string, unknown> }> {
  const contentType = res.headers.get('content-type') || '';
  try {
    if (!contentType.includes('application/json')) {
      const text = await res.text();
      if (res.status === 404 || /could not be found|404/i.test(text)) {
        return {
          message: `API route not found (${res.status}). Restart the app with npm run dev if you just added endpoints.`,
        };
      }
      return { message: `API request failed with status ${res.status}` };
    }

    const errorData = (await res.json()) as {
      message?: string;
      code?: string;
      details?: {
        hint?: string;
        username?: string;
        [key: string]: unknown;
      };
      // Legacy top-level fields (pre-standardization).
      hint?: string;
      username?: string;
      [key: string]: unknown;
    };
    const details = errorData.details && typeof errorData.details === 'object' ? errorData.details : {};
    const username =
      typeof details.username === 'string'
        ? details.username
        : typeof errorData.username === 'string'
          ? errorData.username
          : undefined;
    const hint =
      typeof details.hint === 'string'
        ? details.hint
        : typeof errorData.hint === 'string'
          ? errorData.hint
          : undefined;

    const parts = [errorData.message || `API request failed with status ${res.status}`];
    if (username) {
      parts.push(`(user: ${username})`);
    }
    if (hint) {
      parts.push(hint);
    }
    return { message: parts.join(' '), code: errorData.code, body: errorData };
  } catch {
    return { message: `API request failed with status ${res.status}` };
  }
}

function clearLocalSessionHints() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('authToken');
  localStorage.removeItem('userUsername');
  localStorage.removeItem('sessionId');
  localStorage.removeItem('selectedCompanyId');
  try {
    sessionStorage.removeItem('rbac_access_cache_v1');
    sessionStorage.removeItem('rbac_access_cache_v2');
  } catch {
    // ignore
  }
}

function handleUnauthorized(message: string, code?: string) {
  if (typeof window === 'undefined') return;
  clearLocalSessionHints();
  const reason = code || 'EXPIRED';
  if (authRedirectHandler) {
    authRedirectHandler({ code: reason, message });
  } else if (!window.location.pathname.startsWith('/login')) {
    window.location.href = `/login?reason=${encodeURIComponent(reason)}`;
  }
}

async function request<T>(method: string, endpoint: string, bodyData?: object): Promise<T> {
  const res = await fetch(resolveUrl(endpoint), {
    method,
    headers: buildAuthHeaders(),
    credentials: 'include',
    body: bodyData ? JSON.stringify(bodyData) : undefined,
  });

  if (!res.ok) {
    const parsed = await parseError(res);
    if (
      res.status === 401 ||
      (res.status === 403 && parsed.code === 'NOT_VERIFIED')
    ) {
      handleUnauthorized(parsed.message, parsed.code);
    }
    throw new ApiError(parsed.message, res.status, parsed.code, parsed.body);
  }

  return res.json() as Promise<T>;
}

export async function apiGet<T>(endpoint: string): Promise<T> {
  return request<T>('GET', endpoint);
}

export async function apiPost<T>(endpoint: string, bodyData: object = {}): Promise<T> {
  return request<T>('POST', endpoint, bodyData);
}

export async function apiPut<T>(endpoint: string, bodyData: object): Promise<T> {
  return request<T>('PUT', endpoint, bodyData);
}

export async function apiPatch<T>(endpoint: string, bodyData: object): Promise<T> {
  return request<T>('PATCH', endpoint, bodyData);
}

export async function apiDelete<T>(endpoint: string, bodyData?: object): Promise<T> {
  return request<T>('DELETE', endpoint, bodyData);
}

export { ApiError, clearLocalSessionHints, getSelectedCompanyId, setSelectedCompanyId };
