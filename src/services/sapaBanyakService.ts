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
  | 'offline' | 'unreachable' | 'asleep' | 'suspended' | 'bad_password' | 'too_many' | 'not_web' | 'gateway' | 'outdated' | 'server';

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
    // A pasted page link (".../app/login", ".../health") still means the server itself.
    const path = u.pathname.replace(/\/+$/, '').replace(/\/(app|health)(\/.*)?$/, '');
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return '';
  }
}

// A sleeping Render free server can take ~50 s to wake up.
const TIMEOUT_MS = 70_000;

/** Turn an HTTP status + body into the error the user sees. Exported for the test. */
export function errorFor(status: number, code: string, text: string): SapaBanyakError {
  // Servers from before Sapa banyak ignore the Bearer header and ask for a browser login instead.
  if (status === 401 && code === 'LOGIN_REQUIRED') return new SapaBanyakError('outdated', code);
  if (status === 401) return new SapaBanyakError('bad_password', code);
  if (status === 429) return new SapaBanyakError('too_many', code);
  if (/suspended/i.test(text)) return new SapaBanyakError('suspended', code);
  if (!code && [502, 503, 504].includes(status)) return new SapaBanyakError('asleep');
  if (!code && status === 404) return new SapaBanyakError('not_web');
  return new SapaBanyakError('server', code || String(status));
}

async function call<T>(link: ServerLink, path: string, body?: unknown, method?: 'PUT'): Promise<T> {
  let res: Response;
  const ctrl = new AbortController(); // not AbortSignal.timeout: missing in older Android WebViews
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    res = await fetch(`${link.url}/app/api${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        Authorization: `Bearer ${link.password}`,
        ...(body === undefined ? {} : { 'Content-Type': body instanceof Blob ? body.type || 'application/octet-stream' : 'application/json' }),
      },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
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

export async function testServer(link: ServerLink): Promise<{ ok: boolean; version?: string }> {
  try {
    return await call<{ ok: boolean; version?: string }>(link, '/me');
  } catch (err) {
    // The Kirimrasa Android app's own gateway server has no web part: say so instead of a vague error.
    if (err instanceof SapaBanyakError && err.kind === 'not_web' && (await isGatewayOnly(link.url))) throw new SapaBanyakError('gateway');
    throw err;
  }
}

async function isGatewayOnly(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/`);
    const data = await res.json();
    return typeof data?.service === 'string' && /gateway/i.test(data.service);
  } catch {
    return false;
  }
}
export const getWaAccounts = (link: ServerLink) => call<WaAccount[]>(link, '/accounts');
export const requestPairingCode = (link: ServerLink, id: WaAccountId, phone: string) =>
  // `linked`: the number is already logged in on the server (e.g. in the Kirimrasa app); no code needed
  call<{ code?: string; linked?: boolean }>(link, `/accounts/${id}/pair`, { phone });
export const disconnectWa = (link: ServerLink, id: WaAccountId) => call<{ ok: boolean }>(link, `/accounts/${id}/disconnect`, {});

// ---------- send safety (Kirimrasa's "Keamanan pengiriman", stored on the server) ----------

export type SpeedPreset = 'CONSERVATIVE' | 'OPTIMAL' | 'TURBO' | 'CUSTOM';
export interface AntiBan { preset: SpeedPreset; customMinSec: number; customMaxSec: number; typingSim: boolean; pauseMin: number; batchSize: number }
/** Same seconds between contacts as Kirimrasa (lib/message.js). */
export const SPEED_PRESETS: Record<Exclude<SpeedPreset, 'CUSTOM'>, [number, number]> = { CONSERVATIVE: [35, 75], OPTIMAL: [25, 65], TURBO: [15, 30] };
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
/** Kirimrasa's own limits: 10-295 s minimum, maximum at least minimum + 5 (up to 300), break 1-60 min every 5-100 messages. */
export function sanitizeAntiBan(a: AntiBan): AntiBan {
  const min = clampInt(a.customMinSec, 10, 295);
  return {
    preset: (['CONSERVATIVE', 'OPTIMAL', 'TURBO', 'CUSTOM'] as const).includes(a.preset) ? a.preset : 'OPTIMAL',
    customMinSec: min,
    customMaxSec: clampInt(a.customMaxSec, min + 5, 300),
    typingSim: a.typingSim !== false,
    pauseMin: clampInt(a.pauseMin, 1, 60),
    batchSize: clampInt(a.batchSize, 5, 100),
  };
}
export const delayRange = (a: AntiBan): [number, number] => (a.preset === 'CUSTOM' ? [a.customMinSec, a.customMaxSec] : SPEED_PRESETS[a.preset]);
export const getAntiBan = async (link: ServerLink) => (await call<{ antiBan: AntiBan }>(link, '/settings')).antiBan;
export const saveAntiBan = async (link: ServerLink, antiBan: AntiBan) =>
  (await call<{ antiBan: AntiBan }>(link, '/settings', { antiBan: sanitizeAntiBan(antiBan) }, 'PUT')).antiBan;

/** Wakes a linked account and says whether it can send now (Kirimrasa's "Tes kesiapan"). */
export const checkWa = (link: ServerLink, id: WaAccountId) => call<{ ready: boolean }>(link, `/accounts/${id}/check`, {});

const ACCOUNTS_CACHE_KEY = 'sapa_banyak_accounts';
const PHONE_KEY = 'sapa_banyak_wa_phone_';
/** Last known accounts, shown at once while the (maybe sleeping) server answers. */
export function getCachedAccounts(): WaAccount[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(ACCOUNTS_CACHE_KEY) || 'null');
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
export function cacheAccounts(list: WaAccount[] | null): void {
  try {
    if (list) localStorage.setItem(ACCOUNTS_CACHE_KEY, JSON.stringify(list));
    else localStorage.removeItem(ACCOUNTS_CACHE_KEY);
  } catch {
    // Ignore localStorage failures
  }
}
/** The number last used to link this account, so "Sambungkan" does not ask for it again. */
export function getRememberedPhone(id: WaAccountId): string {
  try {
    return localStorage.getItem(PHONE_KEY + id) || '';
  } catch {
    return '';
  }
}
export function rememberPhone(id: WaAccountId, phone: string): void {
  try {
    localStorage.setItem(PHONE_KEY + id, phone);
  } catch {
    // Ignore localStorage failures
  }
}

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
    case 'outdated': return t('Server Kirimrasa Web masih versi lama. Buka dasbor Render → layanan kirimrasa → Manual Deploy → Deploy latest commit, tunggu selesai, lalu coba lagi.');
    case 'gateway': return t('Ini server gateway aplikasi Kirimrasa yang belum diperbarui untuk Sapa banyak. Buka Render → layanan gateway → Manual Deploy → Deploy latest commit, lalu pakai API_KEY dari aplikasi Kirimrasa sebagai kata sandi.');
    case 'not_web': return t('Alamat ini bukan server Kirimrasa Web, atau APP_PASSWORD belum diatur di server.');
  }
  switch (e.code) {
    case 'INVALID_PHONE': return t('Nomor tidak valid. Tulis dengan kode negara, misal 62812… atau 90532….');
    case 'ALREADY_CONNECTED': return t('Akun ini sudah tersambung.');
    case 'SHARED_SESSION': return t('WhatsApp ini dipakai bersama aplikasi Kirimrasa. Putuskan dari aplikasi Kirimrasa supaya aplikasinya tidak ikut keluar.');
    case 'PAIR_FAILED': return t('Gagal meminta kode. Coba lagi sebentar lagi.');
    case 'FILE_TOO_LARGE': return t('Lampiran terlalu besar. Maksimal 16 MB per file.');
    case 'UPLOAD_MISSING': return t('Lampiran hilang dari server. Pilih lagi lalu kirim ulang.');
  }
  return t('Server bermasalah ({code}). Coba lagi nanti.', { code: e.code || '?' });
}

// ---------- campaign (phase 3) ----------

export type CampaignState = 'idle' | 'running' | 'paused' | 'cooling' | 'done' | 'stopped';
export interface CampaignItem {
  id: string;
  ref: string | null;
  name: string;
  phone: string;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';
  error: string | null;
  sentAt?: number | null;
  deliveredAt?: number;
  readAt?: number;
  reply?: { text: string; at: number };
  optOut?: boolean;
}
export interface Campaign {
  id: string;
  title: string;
  state: CampaignState;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  delivered?: number;
  read?: number;
  replied?: number;
  optedOut?: number;
  current?: string | null;
  phase?: 'waiting' | 'typing' | 'sending' | 'cooldown' | null;
  nextAt?: number | null;
  purged?: boolean;
  items: CampaignItem[];
}
export interface DirectRecipient { ref: string; phone: string; name: string; bubbles: string[] }

export const isFinished = (c: Pick<Campaign, 'state'>) => c.state === 'done' || c.state === 'stopped';

export interface UploadMeta { id: string; name: string; mime: string; size: number }
export interface CampaignAttachment { uploadId: string; name: string; mime: string; size: number; bubbleIndex: number }
/** Raw file upload (max 16 MB on the server); returns the id campaigns refer to. */
export const uploadFile = (link: ServerLink, file: Blob, name: string) =>
  call<UploadMeta>(link, `/uploads?name=${encodeURIComponent(name)}`, file);

export const startCampaign = (link: ServerLink, account: WaAccountId | 'dual', recipients: DirectRecipient[], attachments: CampaignAttachment[] = []) =>
  call<{ id: string }>(link, '/campaign', { account, attachments, recipients });
export interface BulkReply { ref: string | null; phone: string; name: string; campaignId: string; text: string; at: number; optOut: boolean }
/** Replies to every kept campaign (the server keeps them 7 days), newest first. */
export const getReplies = (link: ServerLink, since = 0) => call<BulkReply[]>(link, `/replies?since=${since}`);

export type BulkAccount = WaAccountId | 'dual';
const ACCOUNT_KEY = 'sapa_banyak_account';
export function getPreferredAccount(): BulkAccount | null {
  try {
    const v = localStorage.getItem(ACCOUNT_KEY);
    return v === 'personal' || v === 'business' || v === 'dual' ? v : null;
  } catch {
    return null;
  }
}
export function setPreferredAccount(a: BulkAccount): void {
  try {
    localStorage.setItem(ACCOUNT_KEY, a);
  } catch {
    // Ignore localStorage failures
  }
}

/** The Kirimrasa Web contact list (for "Impor dari Kirimrasa"). */
export const getServerContacts = (link: ServerLink) =>
  call<{ name: string; phone: string; nickname?: string; tags?: string[]; relationship?: string; context?: string }[]>(link, '/contacts');

export const getCurrentCampaign = (link: ServerLink) => call<Campaign>(link, '/campaign');
export const getCampaign = (link: ServerLink, id: string) => call<Campaign>(link, `/campaign/${encodeURIComponent(id)}`);
export const campaignAction = (link: ServerLink, action: 'pause' | 'resume' | 'stop') => call<unknown>(link, `/campaign/${action}`, {});

/** The campaign Sapa started last: kept so progress and logging survive closing the app. */
export interface ActiveCampaign {
  id: string;
  title: string;
  /** Contact ids already logged as greeted / marked "jangan kirim", so a poll never logs twice. */
  logged: string[];
  optedOut: string[];
  dismissed?: boolean;
}
const ACTIVE_KEY = 'sapa_banyak_campaign';

export function getActiveCampaign(): ActiveCampaign | null {
  try {
    const v = JSON.parse(localStorage.getItem(ACTIVE_KEY) || 'null');
    return v && typeof v.id === 'string' ? { logged: [], optedOut: [], ...v } : null;
  } catch {
    return null;
  }
}

export function saveActiveCampaign(c: ActiveCampaign | null): void {
  try {
    if (c) localStorage.setItem(ACTIVE_KEY, JSON.stringify(c));
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
    // Ignore localStorage failures
  }
}

// ---------- respecting recipients ----------

const LIMIT_KEY = 'sapa_banyak_daily_limit';
const GAP_KEY = 'sapa_banyak_gap_days';
const DAY_KEY = 'sapa_banyak_day';
export const DAILY_LIMIT_OPTIONS = [20, 30, 50, 80, 100];
export const GAP_DAY_OPTIONS = [0, 3, 7, 14, 30];

function readNumber(key: string, allowed: number[], fallback: number): number {
  try {
    const n = Number(localStorage.getItem(key));
    return allowed.includes(n) && localStorage.getItem(key) !== null ? n : fallback;
  } catch {
    return fallback;
  }
}
function writeNumber(key: string, n: number): void {
  try {
    localStorage.setItem(key, String(n));
  } catch {
    // Ignore localStorage failures
  }
}

export const getDailyLimit = () => readNumber(LIMIT_KEY, DAILY_LIMIT_OPTIONS, 50);
export const setDailyLimit = (n: number) => writeNumber(LIMIT_KEY, n);
export const getGapDays = () => readNumber(GAP_KEY, GAP_DAY_OPTIONS, 7);
export const setGapDays = (n: number) => writeNumber(GAP_KEY, n);

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Messages queued today from this phone (counted when a campaign starts). */
export function getSentToday(): number {
  try {
    const v = JSON.parse(localStorage.getItem(DAY_KEY) || 'null');
    return v?.date === localDay() && Number.isFinite(v.count) ? v.count : 0;
  } catch {
    return 0;
  }
}

export function addSentToday(n: number): void {
  try {
    localStorage.setItem(DAY_KEY, JSON.stringify({ date: localDay(), count: getSentToday() + n }));
  } catch {
    // Ignore localStorage failures
  }
}
