import { setConnection } from './connection';

const SERVER_URL_STORAGE_KEY = 'poms_server_url';
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRY_DELAYS = [400, 1200, 3000];

let memoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setMemoryAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getMemoryAuthToken(): string | null {
  return memoryAuthToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getServerBaseUrl(): string {
  try {
    const raw = window.localStorage.getItem(SERVER_URL_STORAGE_KEY) || '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setServerBaseUrl(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean) {
      window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getServerBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  const targetUrl = resolveApiUrl(url);
  // Every changing request carries ONE idempotency key reused by every retry: if the answer was lost on a flaky network the server returns the stored answer
  // instead of creating a second record. Reads are simply retried. Nothing is reported as saved before the server has answered.
  const method = (options.method || 'GET').toUpperCase();
  const mutating = method !== 'GET' && method !== 'HEAD';
  if (mutating && !headers.has('Idempotency-Key')) headers.set('Idempotency-Key', newKey());
  let res: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(targetUrl, { ...options, credentials: getServerBaseUrl() ? 'include' : 'same-origin', headers });
      if ([502, 503, 504].includes(res.status) && attempt < RETRY_DELAYS.length) { setConnection('reconnecting'); await sleep(RETRY_DELAYS[attempt]); continue; }
      setConnection('online');
      break;
    } catch {
      if (attempt < RETRY_DELAYS.length) { setConnection('reconnecting'); await sleep(RETRY_DELAYS[attempt]); continue; }
      setConnection(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'reconnecting');
      const error = new Error(mutating ? 'انقطع الاتصال بالسيرفر ولم يتم تأكيد الحفظ. بياناتك ما زالت على الشاشة؛ تحقق من الاتصال ثم أعد المحاولة (لن يتكرر السجل).' : 'تعذر الاتصال بالسيرفر. جارٍ إعادة المحاولة تلقائياً.') as Error & { code?: string };
      error.code = 'network';
      throw error;
    }
  }

  if (res.status === 401 && memoryAuthToken && unauthorizedHandler) {
    unauthorizedHandler();
  }

  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const errMsg = (data && (data.error || data.message)) || `فشل الطلب (${res.status})`;
    const error = new Error(errMsg) as Error & { status?: number; code?: string };
    error.status = res.status;
    if (data && typeof data.code === 'string') {
      error.code = data.code;
    }
    throw error;
  }

  return data as T;
}

export async function downloadAuthorizedFile(url: string, fallbackFileName: string, method: 'GET' | 'POST' = 'GET'): Promise<void> {
  const headers = new Headers({ 'X-Requested-With': 'XMLHttpRequest' });
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  const targetUrl = resolveApiUrl(url);
  const res = await fetch(targetUrl, {
    method,
    credentials: getServerBaseUrl() ? 'include' : 'same-origin',
    headers,
  });
  if (res.status === 401 && memoryAuthToken && unauthorizedHandler) {
    unauthorizedHandler();
  }
  if (!res.ok) {
    throw new Error('تعذر تحميل الملف المطلوب أو لا تملك صلاحية الوصول إليه.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objUrl);
}
