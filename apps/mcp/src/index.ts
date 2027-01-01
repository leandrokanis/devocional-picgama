#!/usr/bin/env node
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DevocionalApiClient } from './client.js';
import { registerTools } from './tools.js';

const repoEnvFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env');
if (existsSync(repoEnvFile)) process.loadEnvFile(repoEnvFile);

const env = (...names: string[]) => names.map((name) => process.env[name]?.trim()).find(Boolean);

// DEVOCIONAL_* vence; sem ele, usa as mesmas variáveis que a API lê do .env da raiz (útil em dev local).
const api = new DevocionalApiClient({
  baseUrl: env('DEVOCIONAL_API_URL') ?? 'http://localhost:4000',
  token: env('DEVOCIONAL_API_TOKEN', 'AUTH_TOKEN'),
  user: env('DEVOCIONAL_ADMIN_USER', 'ADMIN_USER'),
  password: env('DEVOCIONAL_ADMIN_PASSWORD', 'ADMIN_PASSWORD')
});

const server = new McpServer(
  { name: 'devocional-picgama', version: '1.0.0' },
  {
    instructions:
      'Controla o app Devocional Picgama: leituras agendadas, áudio, destinatários do WhatsApp, envios e agendador. ' +
      'Datas sempre em YYYY-MM-DD. Antes de send_reading ou send_today_to_all, mostre ao usuário o que será enviado e para quem, e peça confirmação.'
  }
);

registerTools(server, api);
await server.connect(new StdioServerTransport());
