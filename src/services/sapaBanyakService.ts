// "Sapa banyak" (bulk greeting): settings kept on this device plus the calls to the owner's own
// Kirimrasa Web server (`/app/api/*`, Bearer = APP_PASSWORD or API_KEY). Nothing here is sent to
// the AI or hard-coded: the address and password come only from what the user typed.
import { t } from '../i18n';

const ENABLED_KEY = 'sapa_banyak_enabled';
const SERVER_KEY = 'sapa_banyak_server';

export type WaAccountId = 'personal' | 'business';
export type WaStatus = 'CONNECTED' | 'STANDBY' | 'CONNECTING' | 'PAIRING' | 'DISCONNECTED';
export interface WaAccount { id: WaAccountId; status: WaStatus; phone: string | null }
export interface ServerLink { url: string; password: string }

export type SapaBanyakErrorKind =
  | 'offline' | 'unreachable' | 'asleep' | 'suspended' | 'bad_password' | 'too_many' | 'not_web' | 'server';

export class SapaBanyakError extends Error {
  constructor(public kind: SapaBanyakErrorKind, public code = '') {
    super(code || kind);
  }
}

export function isSapaBanyakEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSapaBanyakEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  } catch {
    // Ignore localStorage failures
  }
}

export function getServerLink(): ServerLink | null {
  try {
    const v = JSON.parse(localStorage.getItem(SERVER_KEY) || 'null');
    return v && typeof v.url === 'string' && typeof v.password === 'string' && v.url && v.password ? v : null;
  } catch {
    return null;
  }
}

export function saveServerLink(link: ServerLink | null): void {
  try {
    if (link) localStorage.setItem(SERVER_KEY, JSON.stringify(link));
    else localStorage.removeItem(SERVER_KEY);
  } catch {
    // Ignore localStorage failures
  }
}

/** "kirimrasa.onrender.com/app/" -> "https://kirimrasa.onrender.com". Empty when it is not a web address. */
export function normalizeServerUrl(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    const path = u.pathname.replace(/\/+$/, '').replace(/\/app$/, '');
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return '';
  }
}

// A sleeping Render free server can take ~50 s to wake up.
const TIMEOUT_MS = 70_000;

/** Turn an HTTP status + body into the error the user sees. Exported for the test. */
export function errorFor(status: number, code: string, text: string): SapaBanyakError {
  if (status === 401) return new SapaBanyakError('bad_password', code);
  if (status === 429) return new SapaBanyakError('too_many', code);
  if (/suspended/i.test(text)) return new SapaBanyakError('suspended', code);
  if (!code && [502, 503, 504].includes(status)) return new SapaBanyakError('asleep');
  if (!code && status === 404) return new SapaBanyakError('not_web');
  return new SapaBanyakError('server', code || String(status));
}

async function call<T>(link: ServerLink, path: string, body?: unknown): Promise<T> {
  let res: Response;
  const ctrl = new AbortController(); // not AbortSignal.timeout: missing in older Android WebViews
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    res = await fetch(`${link.url}/app/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${link.password}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new SapaBanyakError('offline');
    if (ctrl.signal.aborted) throw new SapaBanyakError('asleep');
    throw new SapaBanyakError('unreachable');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text().catch(() => '');
  let data: { code?: string } | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    // HTML error page (Render, proxy) or empty body
  }
  if (!res.ok) throw errorFor(res.status, typeof data?.code === 'string' ? data.code : '', text);
  if (data === null) throw new SapaBanyakError('not_web');
  return data as T;
}

export const testServer = (link: ServerLink) => call<{ ok: boolean; version?: string }>(link, '/me');
export const getWaAccounts = (link: ServerLink) => call<WaAccount[]>(link, '/accounts');
export const requestPairingCode = (link: ServerLink, id: WaAccountId, phone: string) =>
  call<{ code: string }>(link, `/accounts/${id}/pair`, { phone });
export const disconnectWa = (link: ServerLink, id: WaAccountId) => call<{ ok: boolean }>(link, `/accounts/${id}/disconnect`, {});

/** STANDBY = linked, socket idle until the next send. */
export const isLinked = (a: WaAccount) => a.status === 'CONNECTED' || a.status === 'STANDBY';

export function errorText(err: unknown): string {
  const e = err instanceof SapaBanyakError ? err : new SapaBanyakError('server');
  switch (e.kind) {
    case 'offline': return t('HP tidak tersambung ke internet. Nyalakan data atau WiFi, lalu coba lagi.');
    case 'unreachable': return t('Server tidak bisa dihubungi. Periksa alamatnya, atau tunggu sebentar lalu coba lagi.');
    case 'asleep': return t('Server sedang tidur atau sibuk. Tunggu sekitar satu menit, lalu coba lagi.');
    case 'suspended': return t('Server sedang dihentikan oleh penyedia (Render). Buka dasbor Render untuk menyalakannya lagi.');
    case 'bad_password': return t('Kata sandi salah. Periksa APP_PASSWORD atau API_KEY server.');
    case 'too_many': return t('Terlalu banyak percobaan. Tunggu satu menit, lalu coba lagi.');
    case 'not_web': return t('Alamat ini bukan server Kirimrasa Web, atau APP_PASSWORD belum diatur di server.');
  }
  switch (e.code) {
    case 'INVALID_PHONE': return t('Nomor tidak valid. Tulis dengan kode negara, misal 62812… atau 90532….');
    case 'ALREADY_CONNECTED': return t('Akun ini sudah tersambung.');
    case 'PAIR_FAILED': return t('Gagal meminta kode. Coba lagi sebentar lagi.');
  }
  return t('Server bermasalah ({code}). Coba lagi nanti.', { code: e.code || '?' });
}
