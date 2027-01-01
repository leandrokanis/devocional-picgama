import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ApiError, DevocionalApiClient } from './client.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
type Route = (call: Call) => { status: number; body?: unknown };

const fakeApi = (route: Route) => {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const call: Call = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body };
    calls.push(call);
    const { status, body: responseBody } = route(call);
    return new Response(status === 204 ? null : JSON.stringify(responseBody ?? {}), { status });
  }) as typeof fetch;
  return { calls, fetchImpl };
};

const reading = { date: '2027-01-02', passage: 'João 1', title: 'Antigo', description: 'Desc', link: 'https://x' };

describe('DevocionalApiClient', () => {
  it('sends the configured token as a bearer header', async () => {
    const { calls, fetchImpl } = fakeApi(() => ({ status: 200, body: { data: [] } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api/', token: 'tok', fetch: fetchImpl });

    await api.listRecipients();

    expect(calls[0]!.url).toBe('http://api/recipients');
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
  });

  it('logs in with admin credentials when no token is set', async () => {
    const { calls, fetchImpl } = fakeApi(({ url }) =>
      url.endsWith('/auth/login') ? { status: 200, body: { success: true, token: 'fresh' } } : { status: 200, body: { data: [] } });
    const api = new DevocionalApiClient({ baseUrl: 'http://api', user: 'admin', password: 'pw', fetch: fetchImpl });

    await api.listRecipients();

    expect(calls[0]!.body).toEqual({ user: 'admin', password: 'pw' });
    expect(calls[1]!.headers.Authorization).toBe('Bearer fresh');
  });

  it('logs in again once when the token was rejected', async () => {
    let attempts = 0;
    const { calls, fetchImpl } = fakeApi(({ url }) => {
      if (url.endsWith('/auth/login')) return { status: 200, body: { token: 'new' } };
      attempts += 1;
      return attempts === 1 ? { status: 401, body: { error: 'Unauthorized' } } : { status: 200, body: { data: [] } };
    });
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'stale', user: 'admin', password: 'pw', fetch: fetchImpl });

    await api.listRecipients();

    expect(calls.map((call) => call.headers.Authorization)).toEqual(['Bearer stale', undefined, 'Bearer new']);
  });

  it('explains how to authenticate when there are no credentials', async () => {
    const { fetchImpl } = fakeApi(() => ({ status: 200 }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', fetch: fetchImpl });

    await expect(api.listRecipients()).rejects.toThrow(/DEVOCIONAL_API_TOKEN/);
  });

  it('reads public routes without authenticating', async () => {
    const { calls, fetchImpl } = fakeApi(() => ({ status: 200, body: { data: [reading] } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', fetch: fetchImpl });

    const readings = await api.listReadings({ from: '2027-01-01', to: '2027-01-31' });

    expect(readings).toEqual([reading]);
    expect(calls[0]!.url).toBe('http://api/readings?from=2027-01-01&to=2027-01-31');
  });

  it('keeps the fields that were not given when updating a reading', async () => {
    const { calls, fetchImpl } = fakeApi(({ method }) =>
      ({ status: 200, body: { success: true, data: method === 'GET' ? reading : { ...reading, title: 'Novo' } } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    await api.updateReading('2027-01-02', { title: 'Novo' });

    expect(calls[1]).toMatchObject({ method: 'PUT', url: 'http://api/readings/2027-01-02', body: { ...reading, title: 'Novo' } });
  });

  it('keeps the fields that were not given when updating a recipient', async () => {
    const recipient = { id: 3, chatId: '123@g.us', name: 'Célula', type: 'group' };
    const { calls, fetchImpl } = fakeApi(() => ({ status: 200, body: recipient }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    await api.updateRecipient(3, { name: 'Célula Centro' });

    expect(calls[1]!.body).toEqual({ chat_id: '123@g.us', name: 'Célula Centro', type: 'group' });
  });

  it('sends the chosen recipients for a manual send', async () => {
    const { calls, fetchImpl } = fakeApi(() => ({ status: 200, body: { success: true, data: [] } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    await api.sendReading('2027-01-02', [1, 2]);

    expect(calls[0]).toMatchObject({ method: 'POST', url: 'http://api/readings/2027-01-02/send', body: { recipientIds: [1, 2] } });
  });

  it('uploads a local audio file as multipart form data', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'devocional-mcp-'));
    const file = path.join(dir, 'audio.mp3');
    await writeFile(file, 'fake-mp3');
    const { calls, fetchImpl } = fakeApi(() => ({ status: 200, body: { success: true, data: { originalName: 'audio.mp3' } } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    await api.uploadAudio('2027-01-02', file);

    const form = calls[0]!.body as FormData;
    const sent = form.get('file') as File;
    expect(calls[0]!.method).toBe('PUT');
    expect(sent.name).toBe('audio.mp3');
    expect(await sent.text()).toBe('fake-mp3');
  });

  it('surfaces the API error message and status', async () => {
    const { fetchImpl } = fakeApi(() => ({ status: 409, body: { success: false, error: 'A reading already exists for 2027-01-02' } }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    const error = await api.createReading(reading).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: 'A reading already exists for 2027-01-02' });
  });

  it('says which URL it could not reach when the API is down', async () => {
    const fetchImpl = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    const api = new DevocionalApiClient({ baseUrl: 'http://casaos:4000', fetch: fetchImpl });

    await expect(api.health()).rejects.toThrow(/http:\/\/casaos:4000.*DEVOCIONAL_API_URL/);
  });

  it('accepts an empty 204 response when deleting a reading', async () => {
    const { fetchImpl } = fakeApi(() => ({ status: 204 }));
    const api = new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl });

    await expect(api.deleteReading('2027-01-02')).resolves.toBeUndefined();
  });
});
