import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { DevocionalApiClient } from './client.js';
import { registerTools } from './tools.js';

const connect = async (fetchImpl: typeof fetch) => {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  registerTools(server, new DevocionalApiClient({ baseUrl: 'http://api', token: 'tok', fetch: fetchImpl }));
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
};

const respond = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe('MCP tools', () => {
  it('marks destructive and message-sending tools so the host can ask first', async () => {
    const client = await connect(respond({}));

    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));

    expect(byName.list_readings!.annotations?.readOnlyHint).toBe(true);
    expect(byName.delete_reading!.annotations?.destructiveHint).toBe(true);
    expect(byName.send_reading!.annotations?.openWorldHint).toBe(true);
  });

  it('returns API data as JSON text', async () => {
    const client = await connect(respond({ data: [{ id: 1, name: 'Célula' }] }));

    const result = await client.callTool({ name: 'list_recipients', arguments: {} });

    expect(result.isError).toBeFalsy();
    expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toEqual([{ id: 1, name: 'Célula' }]);
  });

  it('reports API failures as tool errors instead of crashing', async () => {
    const client = await connect(respond({ success: false, error: 'No reading found for this date' }, 404));

    const result = await client.callTool({ name: 'get_reading', arguments: { date: '2027-01-02' } });

    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]!.text).toBe('No reading found for this date');
  });

  it('returns the WhatsApp QR code as an image', async () => {
    const client = await connect(respond({ success: true, connected: false, qr: 'data:image/png;base64,QUJD', message: 'Scan' }));

    const result = await client.callTool({ name: 'whatsapp_status', arguments: {} });

    expect(result.content).toContainEqual({ type: 'image', mimeType: 'image/png', data: 'QUJD' });
  });
});
