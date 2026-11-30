// Move contacts from Kirimrasa into Sapa: its CSV export (or the linked server's contact list).
// Mapping: nickname → Panggilan, Konteks → Bahan obrolan, Hubungan + tags → labels.
// Existing Sapa contacts (same number) only get blanks filled and labels added; nothing is overwritten.
import { crmDb } from '../db/crmDatabase';
import type { Contact } from '../types/crm';
import { normalizePhoneNumber } from '../utils/phone';
import { addLabel, getLabels, saveLabels } from './labelService';
import { getDefaultCycleDays } from './settingsService';

export interface KirimrasaContact { name: string; phone: string; nickname: string; tags: string[]; relationship: string; context: string; company?: string }

/**
 * The Kirimrasa Android backup ("kirimrasa-cadangan-YYYY-MM-DD.json", Pengaturan → Cadangkan):
 * { app: "kirimrasa", format: 1, contacts: [{ name, phone, nickname, nickname2, company, custom1, tags, lookupKey,
 *   relationship, context }], tags: [{ name, color }], prefs }. Settings and the server key are not used by Sapa.
 * Returns null when the text is not such a backup.
 */
export function parseKirimrasaBackup(text: string): { contacts: KirimrasaContact[]; tags: string[] } | null {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const b = data as { app?: unknown; contacts?: unknown; tags?: unknown };
  if (!b || b.app !== 'kirimrasa' || !Array.isArray(b.contacts)) return null;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const contacts = b.contacts
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => ({
      name: str(c.name),
      phone: str(c.phone),
      nickname: str(c.nickname),
      tags: Array.isArray(c.tags) ? c.tags.map(str).filter(Boolean) : [],
      relationship: str(c.relationship),
      context: str(c.context),
      company: str(c.company),
    }));
  const tags = Array.isArray(b.tags) ? b.tags.map((t) => str((t as { name?: unknown })?.name)).filter(Boolean) : [];
  return { contacts, tags };
}

/** A backup (.json) or Kirimrasa Web's contact export (.csv). */
export function parseKirimrasaFile(text: string): KirimrasaContact[] {
  return text.trimStart().replace(/^\uFEFF/, '').startsWith('{') ? parseKirimrasaBackup(text)?.contacts ?? [] : parseKirimrasaCsv(text);
}

const RELATIONSHIP_LABELS: Record<string, string> = { OLD_FRIEND: 'Kenalan lama', NETWORK: 'Relasi', PROSPECT: 'Calon pelanggan' };
const RELATIONSHIP_ALIASES: Record<string, string> = {
  old_friend: 'Kenalan lama', 'kenalan lama': 'Kenalan lama', 'eski tanıdık': 'Kenalan lama',
  network: 'Relasi', relasi: 'Relasi', 'iş bağlantısı': 'Relasi',
  prospect: 'Calon pelanggan', 'calon pelanggan': 'Calon pelanggan', 'potansiyel müşteri': 'Calon pelanggan',
};
const relationshipLabel = (v: string) => RELATIONSHIP_LABELS[v.trim()] ?? RELATIONSHIP_ALIASES[v.trim().toLocaleLowerCase('tr-TR')] ?? (v.trim() || '');

/** RFC 4180 CSV (quotes, "" escapes, newlines inside quotes); `;` when the header has no comma. */
export function parseCsvRows(text: string): string[][] {
  const src = text.replace(/^/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Kirimrasa's own export: name, phone, nickname, company, custom1, tags, Konteks, Hubungan (ID/TR headers). */
export function parseKirimrasaCsv(text: string): KirimrasaContact[] {
  const [header, ...rows] = parseCsvRows(text);
  if (!header) return [];
  const h = header.map((x) => x.trim().toLocaleLowerCase('tr-TR'));
  const col = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const iName = col('name', 'nama', 'ad');
  const iPhone = col('phone', 'telepon', 'nomor', 'whatsapp', 'telefon');
  const iNick = col('nickname', 'panggilan', 'takma ad');
  const iTags = col('tags', 'tag', 'label', 'etiketler');
  const iCtx = col('konteks', 'context', 'bağlam');
  const iRel = col('hubungan', 'relationship', 'ilişki');
  if (iPhone < 0) return [];
  return rows.map((r) => ({
    name: (r[iName] ?? '').trim(),
    phone: (r[iPhone] ?? '').trim(),
    nickname: iNick >= 0 ? (r[iNick] ?? '').trim() : '',
    tags: iTags >= 0 ? (r[iTags] ?? '').split(';').map((x) => x.trim()).filter(Boolean) : [],
    relationship: iRel >= 0 ? (r[iRel] ?? '').trim() : '',
    context: iCtx >= 0 ? (r[iCtx] ?? '').trim() : '',
  }));
}

/** Kirimrasa stores "628123..." (digits with country code); Sapa keeps "+628123...". */
export function toSapaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (/^\d{8,15}$/.test(phone.trim()) && !digits.startsWith('0')) return `+${digits}`;
  return normalizePhoneNumber(phone);
}

const labelsOf = (k: KirimrasaContact) => {
  const rel = relationshipLabel(k.relationship);
  return [...new Set([...k.tags, ...(rel ? [rel] : [])])];
};

export interface ImportPlan {
  total: number;
  fresh: number;
  existing: number;
  invalid: number;
  labels: { name: string; count: number; exists: boolean }[];
}

export function planKirimrasaImport(rows: KirimrasaContact[], current: Contact[], sapaLabels = getLabels()): ImportPlan {
  const known = new Set(current.map((c) => c.phoneNumber));
  const seen = new Set<string>();
  let fresh = 0;
  let existing = 0;
  let invalid = 0;
  const counts = new Map<string, number>();
  for (const k of rows) {
    const phone = toSapaPhone(k.phone);
    if (phone.replace(/\D/g, '').length < 8) {
      invalid++;
      continue;
    }
    if (seen.has(phone)) continue;
    seen.add(phone);
    if (known.has(phone)) existing++;
    else fresh++;
    for (const l of labelsOf(k)) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const lower = sapaLabels.map((l) => l.toLowerCase());
  return {
    total: fresh + existing,
    fresh,
    existing,
    invalid,
    labels: [...counts].map(([name, count]) => ({ name, count, exists: lower.includes(name.toLowerCase()) })).sort((a, b) => b.count - a.count),
  };
}

/** Writes the import; returns how many were added and updated. */
export async function applyKirimrasaImport(rows: KirimrasaContact[]): Promise<{ added: number; updated: number }> {
  // Labels: new names join Sapa's list; same name in another case uses Sapa's spelling.
  let labels = getLabels();
  const canonical = (name: string) => labels.find((l) => l.toLowerCase() === name.toLowerCase()) ?? name;
  for (const k of rows) for (const l of labelsOf(k)) labels = addLabel(labels, l) ?? labels;
  saveLabels(labels);

  const all = await crmDb.contacts.toArray();
  const byPhone = new Map(all.map((c) => [c.phoneNumber, c]));
  const nowIso = new Date().toISOString();
  let added = 0;
  let updated = 0;
  for (const k of rows) {
    const phone = toSapaPhone(k.phone);
    if (phone.replace(/\D/g, '').length < 8) continue;
    const tags = labelsOf(k).map(canonical);
    const old = byPhone.get(phone);
    if (old) {
      const have = old.associations.map((x) => x.toLowerCase());
      const associations = [...old.associations, ...tags.filter((x) => !have.includes(x.toLowerCase()))];
      const patch: Partial<Contact> = {};
      if (associations.length !== old.associations.length) patch.associations = associations;
      if (!old.nickname && k.nickname) patch.nickname = k.nickname;
      if (!old.possibleFollowUpTopic && k.context) patch.possibleFollowUpTopic = k.context;
      if (/^\+?\d+$/.test(old.name.replace(/\s/g, '')) && k.name) patch.name = k.name;
      if (Object.keys(patch).length) {
        const next = { ...old, ...patch, updatedAt: nowIso };
        await crmDb.contacts.put(next);
        byPhone.set(phone, next);
        updated++;
      }
      continue;
    }
    const contact: Contact = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `c_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      name: k.name || phone,
      phoneNumber: phone,
      associations: tags,
      isProfessional: false,
      lastContactedDate: null,
      followUpCycleDays: getDefaultCycleDays(),
      nextSpecificFollowUp: null,
      metContext: '',
      lastUpdateNotes: '',
      possibleFollowUpTopic: k.context,
      ...(k.company ? { facts: [{ text: k.company, date: nowIso.slice(0, 10) }] } : {}),
      ...(k.nickname ? { nickname: k.nickname } : {}),
      source: 'manual',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await crmDb.contacts.add(contact);
    byPhone.set(phone, contact);
    added++;
  }
  return { added, updated };
}
