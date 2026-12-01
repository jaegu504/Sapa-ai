import { describe, it, expect, vi, afterEach } from 'vitest';
import { delayRange, sanitizeAntiBan, errorFor, getWaAccounts, normalizeServerUrl, SapaBanyakError, testServer } from '../src/services/sapaBanyakService';

const link = { url: 'https://kr.example.com', password: 'pw' };

describe('sapaBanyakService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('normalizes the server address', () => {
    expect(normalizeServerUrl(' kr.example.com/app/ ')).toBe('https://kr.example.com');
    expect(normalizeServerUrl('http://10.0.0.2:3000')).toBe('http://10.0.0.2:3000');
    expect(normalizeServerUrl('https://kirimrasa-ab12.onrender.com/app/login')).toBe('https://kirimrasa-ab12.onrender.com');
    expect(normalizeServerUrl('kirimrasa-ab12.onrender.com/health')).toBe('https://kirimrasa-ab12.onrender.com');
    expect(normalizeServerUrl('')).toBe('');
  });

  it('maps server answers to errors the user can act on', () => {
    expect(errorFor(401, 'BAD_TOKEN', '').kind).toBe('bad_password');
    expect(errorFor(401, 'LOGIN_REQUIRED', '').kind).toBe('outdated');
    expect(errorFor(429, 'TOO_MANY_TRIES', '').kind).toBe('too_many');
    expect(errorFor(503, '', '<html>').kind).toBe('asleep');
    expect(errorFor(503, '', 'This service has been suspended').kind).toBe('suspended');
    expect(errorFor(404, '', 'Cannot GET').kind).toBe('not_web');
    expect(errorFor(400, 'INVALID_PHONE', '').code).toBe('INVALID_PHONE');
  });

  it('sends the password as a Bearer header and reads accounts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ id: 'personal', status: 'STANDBY', phone: '62812' }])));
    vi.stubGlobal('fetch', fetchMock);
    const accounts = await getWaAccounts(link);
    expect(accounts[0].status).toBe('STANDBY');
    expect(fetchMock.mock.calls[0][0]).toBe('https://kr.example.com/app/api/accounts');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer pw');
  });

  it('reports an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(testServer(link)).rejects.toMatchObject({ kind: 'unreachable' } satisfies Partial<SapaBanyakError>);
  });

  it('keeps send safety inside Kirimrasa limits', () => {
    const a = sanitizeAntiBan({ preset: 'CUSTOM', customMinSec: 3, customMaxSec: 4, typingSim: true, pauseMin: 0, batchSize: 500 });
    expect(a).toMatchObject({ customMinSec: 10, customMaxSec: 15, pauseMin: 1, batchSize: 100 });
    expect(delayRange({ ...a, preset: 'OPTIMAL' })).toEqual([25, 65]);
  });

  it('recognises the Kirimrasa app gateway server', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.endsWith('/app/api/me') ? new Response('Cannot GET /app/api/me', { status: 404 })
        : new Response(JSON.stringify({ service: 'Kirimrasa WhatsApp Gateway', status: 'UP' }))));
    await expect(testServer(link)).rejects.toMatchObject({ kind: 'gateway' });
  });
});
