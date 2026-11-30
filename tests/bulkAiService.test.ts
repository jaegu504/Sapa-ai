import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { checkAiText, generateBulkTexts, personNotes, redactName } from '../src/services/bulkAiService';
import type { Contact } from '../src/types/crm';

const contact = (id: string, over: Partial<Contact> = {}): Contact => ({
  id, name: 'Andi Pratama', phoneNumber: '+628111', associations: ['Alumni'], isProfessional: false,
  lastContactedDate: null, followUpCycleDays: 15, nextSpecificFollowUp: null, metContext: '',
  lastUpdateNotes: '', possibleFollowUpTopic: '', createdAt: '', updatedAt: '', ...over,
});
const opts = { goal: 'ajak kumpul Sabtu', style: 'santai' as const, language: 'id' as const };

describe('bulkAiService privacy and checks', () => {
  it('replaces the person name in notes with {nama}', () => {
    expect(redactName('Andi lagi kejar tenggat, kata Pratama', 'Andi Pratama')).toBe('{nama} lagi kejar tenggat, kata {nama}');
    expect(redactName('Pandi ke pasar', 'Andi Pratama')).toBe('Pandi ke pasar');
  });

  it('sends no name or number, and nothing for people without notes', () => {
    expect(personNotes(contact('a'))).toBeNull();
    const notes = personNotes(contact('a', { lastUpdateNotes: 'Andi kejar tenggat proyek desain', metContext: 'asrama 2019' }));
    const json = JSON.stringify(notes);
    expect(json).not.toContain('Andi');
    expect(json).not.toContain('628111');
    expect(notes?.kabar).toBe('{nama} kejar tenggat proyek desain');
  });

  it('rejects texts without {nama}, too short, or with other variables', () => {
    expect(checkAiText('Eh {nama}, apa kabar? Sabtu kumpul yuk.')).toBeTruthy();
    expect(checkAiText('Eh Andi, apa kabar? Sabtu kumpul yuk.')).toBeNull();
    expect(checkAiText('Hai {nama} {topik} yuk kumpul Sabtu ini.')).toBeNull();
    expect(checkAiText('{nama}')).toBeNull();
  });
});

describe('generateBulkTexts', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('batches 10 per call, falls back on bad answers and caches good ones', async () => {
    const people = Array.from({ length: 12 }, (_, i) => contact(`c${i}`, { lastUpdateNotes: `kabar ${i}` }));
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const prompt: string = JSON.parse(init.body).prompt;
      const ids = [...prompt.matchAll(/^(p\d+):/gm)].map((m) => m[1]);
      const arr = ids.map((id) => ({ id, text: id === 'p2' ? 'tanpa nama' : `Halo {nama}, gimana kabarnya? (${id})` }));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(arr) } }] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await generateBulkTexts(people, opts, undefined, { proxyUrl: 'https://ai.test/' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.get('c0')?.source).toBe('ai');
    expect(res.get('c1')?.source).toBe('failed');
    const again = await generateBulkTexts(people.slice(0, 1), opts, undefined, { proxyUrl: 'https://ai.test/' });
    expect(again.get('c0')?.source).toBe('cache');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
