// Sapa banyak: turn one template into each person's own text, and decide who must be left out.
// Pure functions, run on the phone: names and notes never leave it except as the final text.
import type { Contact } from '../types/crm';

export const BULK_VARIABLES = ['{nama}', '{panggilan}', '{kabar}', '{topik}', '{kenal}'] as const;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * Fill {nama} {panggilan} {kabar} {topik} {kenal} (any case) and pick one option of every {a|b|c}.
 * `missing` lists the variables that had no value for this person, so Tinjau can flag them.
 */
export function renderBulkText(template: string, contact: Contact, random: () => number = Math.random): { text: string; missing: string[] } {
  const values: Record<string, string> = {
    nama: contact.name.trim(),
    panggilan: contact.nickname?.trim() || firstName(contact.name),
    kabar: contact.lastUpdateNotes?.trim() ?? '',
    topik: contact.possibleFollowUpTopic?.trim() ?? '',
    kenal: contact.metContext?.trim() ?? '',
  };
  const missing: string[] = [];
  let text = template.replace(/\{(nama|panggilan|kabar|topik|kenal)\}/gi, (_, key: string) => {
    const v = values[key.toLowerCase()];
    if (!v && !missing.includes(`{${key.toLowerCase()}}`)) missing.push(`{${key.toLowerCase()}}`);
    return v;
  });
  text = text.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, options: string) => {
    const list = options.split('|');
    return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
  });
  return { text: text.replace(/[ \t]{2,}/g, ' ').trim(), missing };
}

export type BulkSkipReason = 'no_bulk' | 'no_phone' | 'recent';

/** Why this person must not get a bulk message now, or null when they may. */
export function bulkSkipReason(contact: Contact, gapDays: number, now = new Date()): BulkSkipReason | null {
  if (contact.noBulk) return 'no_bulk';
  if (contact.phoneNumber.replace(/\D/g, '').length < 8) return 'no_phone';
  if (gapDays > 0 && contact.lastBulkAt) {
    const days = (now.getTime() - new Date(contact.lastBulkAt).getTime()) / 86_400_000;
    if (days < gapDays) return 'recent';
  }
  return null;
}
