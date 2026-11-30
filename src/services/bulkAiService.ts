// Sapa banyak, AI per orang: one personal text per recipient, written from that person's notes.
// Privacy: the AI never gets a real name, number or the contact list. Names inside notes are replaced
// by {nama} on the phone, people are sent as opaque ids (p1, p2...), and {nama} is filled in locally.
// Quota: 10 people per call, and results are cached on the phone so reopening Tinjau costs nothing.
import type { Contact } from '../types/crm';
import { upcomingImportantDates } from '../utils/importantDates';
import { DEFAULT_WORKER_PROXY_URL, NAME_PLACEHOLDER, type SapaLanguage } from './aiDraftService';

export type BulkStyle = 'santai' | 'sopan' | 'hangat';
export interface BulkAiOptions { goal: string; style: BulkStyle; language: SapaLanguage }

const BATCH = 10;
const CACHE_KEY = 'sapa_banyak_ai_cache';
const CACHE_MAX = 300;
const CONSENT_KEY = 'sapa_banyak_ai_consent';

export function hasAiConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === '1';
  } catch {
    return false;
  }
}
export function giveAiConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, '1');
  } catch {
    // Ignore localStorage failures
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace the person's own name (full, and each word of 3+ letters) by {nama}. */
export function redactName(text: string, name: string): string {
  const parts = [name.trim(), ...name.trim().split(/\s+/)].filter((p) => p.length >= 3);
  let out = text;
  for (const p of parts) out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRe(p)}(?![\\p{L}])`, 'giu'), NAME_PLACEHOLDER);
  return out.replace(/(\{nama\}\s*)+/g, `${NAME_PLACEHOLDER} `).replace(/\s+([,.!?])/g, '$1').trim();
}

/** What the AI may know about one person, or null when there are no notes worth writing from. */
export function personNotes(contact: Contact, now = new Date()): Record<string, string | string[]> | null {
  const clean = (s?: string) => (s?.trim() ? redactName(s.trim(), contact.name) : '');
  const notes: Record<string, string | string[]> = {};
  const kabar = clean(contact.lastUpdateNotes);
  const topik = clean(contact.possibleFollowUpTopic);
  const kenal = clean(contact.metContext);
  const fakta = (contact.facts ?? []).map((f) => clean(f.text)).filter(Boolean);
  const dates = upcomingImportantDates([contact], now, 7).map((e) =>
    e.inDays === 0 ? `${e.label} hari ini` : `${e.label} ${e.inDays} hari lagi`
  );
  if (kabar) notes.kabar = kabar;
  if (topik) notes.bahan_obrolan = topik;
  if (fakta.length) notes.fakta = fakta;
  if (kenal) notes.kenal_di = kenal;
  if (dates.length) notes.tanggal_penting = dates;
  if (!Object.keys(notes).length) return null;
  if (contact.associations.length) notes.label = contact.associations.join(', ');
  if (contact.lastContactedDate) {
    const days = Math.round((now.getTime() - new Date(contact.lastContactedDate).getTime()) / 86_400_000);
    if (days >= 0) notes.terakhir_disapa = `${days} hari lalu`;
  }
  return notes;
}

/** A usable AI text: has {nama}, a sane length, and no other {braces} left. */
export function checkAiText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t.includes(NAME_PLACEHOLDER) || t.length < 20 || t.length > 700) return null;
  if (t.replace(/\{nama\}/g, '').includes('{') || t.replace(/\{nama\}/g, '').includes('}')) return null;
  return t;
}

const STYLE: Record<BulkStyle, string> = {
  santai: 'santai dan akrab seperti ke teman dekat',
  sopan: 'sopan dan hormat, cocok untuk guru atau orang yang lebih tua',
  hangat: 'hangat dan penuh perhatian',
};

export function buildBulkPrompt(opts: BulkAiOptions, people: { id: string; notes: Record<string, string | string[]> }[]): string {
  return [
    `Tulis pesan WhatsApp pribadi untuk ${people.length} orang. Tiap orang mendapat pesannya sendiri.`,
    `Tujuan pengirim: ${opts.goal.trim() || 'sekadar menyapa dan menanyakan kabar'}.`,
    `Bahasa: ${opts.language === 'tr' ? 'Turki' : 'Indonesia'}. Gaya: ${STYLE[opts.style]}.`,
    `Aturan:`,
    `- Tulis ${NAME_PLACEHOLDER} persis di tempat nama penerima (biasanya di sapaan pembuka). Jangan menulis nama lain.`,
    `- Pakai HANYA fakta dari catatan orang itu. Jangan mengarang kejadian, angka, atau tempat.`,
    `- Sambungkan tujuan pengirim dengan wajar. 2-4 kalimat. Emoji paling banyak satu.`,
    `- Jangan menyebut nama pengirim. Jangan pakai kurung kurawal selain ${NAME_PLACEHOLDER}.`,
    `Orang (catatan dari pengirim):`,
    ...people.map((p) => `${p.id}: ${JSON.stringify(p.notes)}`),
    `KEMBALIKAN HANYA JSON ARRAY murni, satu objek untuk tiap orang: [{"id": "p1", "text": "pesan..."}]`,
  ].join('\n');
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const cacheKey = (opts: BulkAiOptions, notes: object) => hash(JSON.stringify([opts.goal.trim(), opts.style, opts.language, notes]));

function readCache(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function writeCache(add: Record<string, string>): void {
  try {
    const all = { ...readCache(), ...add };
    const keys = Object.keys(all);
    // shortcut: drops the oldest-inserted keys past 300 entries; fine for one owner's campaigns.
    for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) delete all[k];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    // Ignore localStorage failures (full storage only costs a new AI call next time)
  }
}

async function callAi(prompt: string, proxyUrl?: string): Promise<{ id?: string; text?: string }[]> {
  const isTestEnv = typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
  const endpoint = proxyUrl || (!isTestEnv ? DEFAULT_WORKER_PROXY_URL : undefined);
  if (!endpoint) return [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, temperature: 0.8 }),
      });
      if (resp.status === 503 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      if (!resp.ok) return [];
      const data = await resp.json();
      const raw = data?.choices?.[0]?.message?.content || data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof raw !== 'string') return [];
      const arr = JSON.parse(raw.replace(/```json/gi, '').replace(/```/g, '').trim());
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  return [];
}

export type BulkAiResult = { text: string | null; source: 'ai' | 'cache' | 'no_notes' | 'failed' };

/**
 * AI text (with {nama}) per contact id. People without notes get `no_notes`, failed checks `failed`:
 * the caller uses the plain template for both. `onProgress(done, total)` after every batch.
 */
export async function generateBulkTexts(
  contacts: Contact[],
  opts: BulkAiOptions,
  onProgress?: (done: number, total: number) => void,
  options: { skipCache?: boolean; proxyUrl?: string; now?: Date } = {}
): Promise<Map<string, BulkAiResult>> {
  const result = new Map<string, BulkAiResult>();
  const cache = options.skipCache ? {} : readCache();
  const todo: { contact: Contact; notes: Record<string, string | string[]>; key: string }[] = [];
  for (const contact of contacts) {
    const notes = personNotes(contact, options.now);
    if (!notes) {
      result.set(contact.id, { text: null, source: 'no_notes' });
      continue;
    }
    const key = cacheKey(opts, notes);
    if (cache[key]) result.set(contact.id, { text: cache[key], source: 'cache' });
    else todo.push({ contact, notes, key });
  }
  const fresh: Record<string, string> = {};
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const answers = await callAi(buildBulkPrompt(opts, batch.map((p, j) => ({ id: `p${j + 1}`, notes: p.notes }))), options.proxyUrl);
    batch.forEach((p, j) => {
      const text = checkAiText(answers.find((a) => a?.id === `p${j + 1}`)?.text);
      result.set(p.contact.id, text ? { text, source: 'ai' } : { text: null, source: 'failed' });
      if (text) fresh[p.key] = text;
    });
    onProgress?.(Math.min(i + BATCH, todo.length), todo.length);
  }
  if (Object.keys(fresh).length) writeCache(fresh);
  return result;
}
