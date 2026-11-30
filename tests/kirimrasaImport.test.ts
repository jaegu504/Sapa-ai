import { describe, it, expect, beforeEach } from 'vitest';
import { crmDb } from '../src/db/crmDatabase';
import { applyKirimrasaImport, parseKirimrasaCsv, planKirimrasaImport, toSapaPhone } from '../src/services/kirimrasaImport';
import { getLabels } from '../src/services/labelService';
import type { Contact } from '../src/types/crm';

const CSV = '﻿name,phone,nickname,company,custom1,tags,Konteks,Hubungan\n' +
  'Budi Santoso,628123456789,Mas Budi,,,VIP;alumni,"Lagi bangun rumah, ""pelan-pelan""\nsemoga lancar",Kenalan lama\n' +
  'Ayşe Yılmaz,905321234567,,,,Ihvan,,\n' +
  'Tanpa Nomor,,,,,,,\n';

const existing = (over: Partial<Contact> = {}): Contact => ({
  id: 'old', name: 'Budi', phoneNumber: '+628123456789', associations: ['Teman', 'Alumni'], isProfessional: false,
  lastContactedDate: null, followUpCycleDays: 15, nextSpecificFollowUp: null, metContext: '',
  lastUpdateNotes: 'kabar lama', possibleFollowUpTopic: '', createdAt: '', updatedAt: '', ...over,
});

describe('Kirimrasa import', () => {
  beforeEach(async () => {
    localStorage.clear();
    await crmDb.contacts.clear();
  });

  it('parses the export with quotes, newlines and Turkish names', () => {
    const rows = parseKirimrasaCsv(CSV);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ nickname: 'Mas Budi', tags: ['VIP', 'alumni'], relationship: 'Kenalan lama' });
    expect(rows[0].context).toBe('Lagi bangun rumah, "pelan-pelan"\nsemoga lancar');
    expect(rows[1].name).toBe('Ayşe Yılmaz');
    expect(toSapaPhone('628123456789')).toBe('+628123456789');
  });

  it('plans counts and labels, then fills only blanks on existing contacts', async () => {
    const rows = parseKirimrasaCsv(CSV);
    const plan = planKirimrasaImport(rows, [existing()]);
    expect(plan).toMatchObject({ total: 2, fresh: 1, existing: 1, invalid: 1 });
    expect(plan.labels.find((l) => l.name === 'Ihvan')?.exists).toBe(true);

    await crmDb.contacts.put(existing());
    const res = await applyKirimrasaImport(rows);
    expect(res).toEqual({ added: 1, updated: 1 });
    const budi = await crmDb.contacts.get('old');
    expect(budi?.lastUpdateNotes).toBe('kabar lama');
    expect(budi?.nickname).toBe('Mas Budi');
    expect(budi?.possibleFollowUpTopic).toContain('bangun rumah');
    // "alumni" merges with Sapa's existing "Alumni" on the contact; labels are added once.
    expect(budi?.associations.filter((a) => a.toLowerCase() === 'alumni')).toHaveLength(1);
    expect(getLabels()).toEqual(expect.arrayContaining(['VIP', 'Kenalan lama']));
    expect(getLabels().filter((l) => l === 'Ihvan')).toHaveLength(1);
  });
});
