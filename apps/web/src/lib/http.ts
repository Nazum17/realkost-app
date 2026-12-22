/**
 * Inti request ke API.
 *  - Sesi memakai cookie HttpOnly dari server: JavaScript tidak pernah melihat token sesi,
 *    dan tidak ada token yang disimpan di localStorage/sessionStorage.
 *  - Token CSRF hanya disimpan di memori (variabel modul) dan dikirim di header X-CSRF-Token.
 *    Setelah muat ulang halaman, token diambil lagi lewat GET /auth/me.
 */

export interface FieldIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = 'UNKNOWN',
    public readonly issues: FieldIssue[] = [],
    /** Detail mentah dari server (mis. daftar syarat yang belum terpenuhi). */
    public readonly details?: unknown,
  ) {
    super(message);
  }
  /** Pesan per field dari validasi server, mis. { email: 'Format email tidak valid.' }. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const i of this.issues) if (i.path && !out[i.path]) out[i.path] = i.message;
    return out;
  }
}

let csrfToken: string | null = null;
export const setCsrfToken = (token: string | null) => {
  csrfToken = token;
};

type Params = Record<string, string | number | boolean | undefined>;

/**
 * Deteksi "server sedang bangun". Hosting gratis menidurkan API saat sepi; request pertama bisa
 * butuh puluhan detik. Request yang lebih lama dari SLOW_MS menyalakan penanda ini (dibaca banner
 * di AppLayout) sampai semua request lambat selesai.
 */
const SLOW_MS = 3500;
let slowCount = 0;
const slowListeners = new Set<() => void>();
const emitSlow = () => slowListeners.forEach((l) => l());
export const serverWaking = {
  subscribe(listener: () => void) {
    slowListeners.add(listener);
    return () => slowListeners.delete(listener);
  },
  get: () => slowCount > 0,
};

async function trackSlow<T>(work: Promise<T>): Promise<T> {
  let marked = false;
  const timer = setTimeout(() => {
    marked = true;
    slowCount += 1;
    emitSlow();
  }, SLOW_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    if (marked) {
      slowCount -= 1;
      emitSlow();
    }
  }
}

/** Balasan proxy saat API belum siap. Hanya GET (idempoten) yang dicoba ulang otomatis. */
const RETRYABLE = new Set([502, 503, 504]);
const RETRY_DELAYS = [2000, 4000, 8000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function request<T>(
  method: string,
  path: string,
  opts: { params?: Params; body?: unknown; form?: FormData; headers?: Record<string, string> } = {},
): Promise<T> {
  const url = new URL(`/api/v1${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.params ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = { ...opts.headers, Accept: 'application/json' };
  if (opts.body !== undefined && !opts.form) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  const send = () =>
    fetch(url, {
      method,
      credentials: 'include',
      headers,
      body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });

  const res = await trackSlow(
    (async () => {
      for (let attempt = 0; ; attempt += 1) {
        const canRetry = method === 'GET' && attempt < RETRY_DELAYS.length;
        try {
          const r = await send();
          // 503 milik aplikasi (mis. PAYMENT_NOT_CONFIGURED) berformat JSON aplikasi dan tidak dicoba ulang.
          if (canRetry && RETRYABLE.has(r.status) && r.headers.get('x-realkost-upstream') === 'unavailable') {
            await sleep(RETRY_DELAYS[attempt]!);
            continue;
          }
          return r;
        } catch {
          if (canRetry) {
            await sleep(RETRY_DELAYS[attempt]!);
            continue;
          }
          throw new ApiError(0, 'Tidak bisa terhubung ke server. Periksa koneksi internetmu.', 'NETWORK');
        }
      }
    })(),
  );

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as
    | ({ error?: { code?: string; message?: string; details?: unknown } } & Record<string, unknown>)
    | null;
  if (!res.ok) {
    const err = data?.error;
    const issues = Array.isArray(err?.details) ? (err.details as FieldIssue[]) : [];
    throw new ApiError(res.status, err?.message ?? 'Terjadi kesalahan. Coba lagi.', err?.code, issues, err?.details);
  }
  return data as T;
}

export const http = {
  get: <T>(path: string, params?: Params, headers?: Record<string, string>) => request<T>('GET', path, { params, headers }),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, { body }),
  patch: <T>(path: string, body: unknown = {}) => request<T>('PATCH', path, { body }),
  put: <T>(path: string, body: unknown = {}) => request<T>('PUT', path, { body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** multipart/form-data (unggah foto). Browser mengisi Content-Type + boundary sendiri. */
  upload: <T>(path: string, form: FormData) => request<T>('POST', path, { form }),
};
