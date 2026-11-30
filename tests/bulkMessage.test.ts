import { describe, it, expect } from 'vitest';
import { bulkSkipReason, renderBulkText } from '../src/utils/bulkMessage';
import { mascotPhase } from '../src/components/sapaBanyak/SapaBanyakFlowSheet';
import type { Contact } from '../src/types/crm';
import type { Campaign } from '../src/services/sapaBanyakService';

const contact = (over: Partial<Contact> = {}): Contact => ({
  id: 'c1', name: 'Budi Santoso', phoneNumber: '+628123456789', associations: [], isProfessional: false,
  lastContactedDate: null, followUpCycleDays: 15, nextSpecificFollowUp: null, metContext: 'Asrama 2019',
  lastUpdateNotes: '', possibleFollowUpTopic: 'proyek desain', createdAt: '', updatedAt: '', ...over,
});

describe('renderBulkText', () => {
  it('fills variables and flags the empty ones', () => {
    const r = renderBulkText('Halo {Panggilan}, {nama}! Soal {topik}? {kabar}', contact(), () => 0);
    expect(r.text).toBe('Halo Budi, Budi Santoso! Soal proyek desain?');
    expect(r.missing).toEqual(['{kabar}']);
  });

  it('uses the nickname and picks one spintax option', () => {
    expect(renderBulkText('{Halo|Hai} {panggilan}', contact({ nickname: 'Mas Budi' }), () => 0.99).text).toBe('Hai Mas Budi');
  });
});

describe('bulkSkipReason', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  it('respects "jangan kirim", missing numbers and the gap', () => {
    expect(bulkSkipReason(contact({ noBulk: true }), 7, now)).toBe('no_bulk');
    expect(bulkSkipReason(contact({ phoneNumber: '' }), 7, now)).toBe('no_phone');
    expect(bulkSkipReason(contact({ lastBulkAt: '2026-11-27T12:00:00Z' }), 7, now)).toBe('recent');
    expect(bulkSkipReason(contact({ lastBulkAt: '2026-11-27T12:00:00Z' }), 0, now)).toBeNull();
    expect(bulkSkipReason(contact({ lastBulkAt: '2026-11-20T12:00:00Z' }), 7, now)).toBeNull();
  });
});

describe('mascotPhase', () => {
  const base: Campaign = { id: 'x', title: '', state: 'running', total: 2, sent: 0, failed: 0, skipped: 0, items: [] };
  it('maps the server state to a mascot scene', () => {
    expect(mascotPhase({ ...base, phase: 'typing' }, 0)).toBe(0);
    expect(mascotPhase({ ...base, phase: 'waiting' }, 100_000)).toBe(2);
    expect(mascotPhase({ ...base, state: 'cooling' }, 0)).toBe(3);
    expect(mascotPhase({ ...base, state: 'done' }, 0)).toBe(4);
    const items = [{ id: 'i', ref: 'c1', name: 'Budi', phone: '62', status: 'sent' as const, error: null, sentAt: 1000 }];
    expect(mascotPhase({ ...base, phase: 'waiting', items }, 3000)).toBe(1);
  });
});
