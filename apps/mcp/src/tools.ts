import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { DevocionalApiClient } from './client.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato YYYY-MM-DD').describe('Data no formato YYYY-MM-DD');
const recipientId = z.number().int().positive().describe('ID numérico do destinatário');
const recipientType = z.enum(['group', 'person']).describe('"group" para grupo do WhatsApp, "person" para contato individual');

const readingFields = {
  passage: z.string().min(1).describe('Passagem bíblica, ex.: "João 3:16-21"'),
  title: z.string().optional().describe('Título do devocional'),
  description: z.string().optional().describe('Descrição ou texto do devocional'),
  link: z.string().optional().describe('Link do devocional (ex.: Notion, Spotify)')
};

const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: value === undefined || value === null ? 'OK' : JSON.stringify(value, null, 2) }]
});

const failure = (error: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }]
});

const run = <A>(handler: (args: A) => Promise<unknown>) => async (args: A): Promise<CallToolResult> => {
  try {
    return json(await handler(args));
  } catch (error) {
    return failure(error);
  }
};

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const SENDS_MESSAGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;

export const registerTools = (server: McpServer, api: DevocionalApiClient) => {
  server.registerTool('get_status', {
    title: 'Status do app',
    description: 'Mostra a saúde da API, a conexão com o WhatsApp e o estado do agendador de envio diário.',
    annotations: READ_ONLY
  }, run(async () => ({ health: await api.health(), scheduler: await api.schedulerStatus() })));

  server.registerTool('list_readings', {
    title: 'Listar leituras',
    description: 'Lista as leituras agendadas (data, passagem, título, áudio, status de publicação). Filtra por intervalo de datas, inclusive.',
    inputSchema: { from: date.optional(), to: date.optional() },
    annotations: READ_ONLY
  }, run(({ from, to }: { from?: string; to?: string }) => api.listReadings({ from, to })));

  server.registerTool('get_reading', {
    title: 'Ver leitura',
    description: 'Mostra uma leitura pela data, incluindo os grupos em que já foi publicada.',
    inputSchema: { date },
    annotations: READ_ONLY
  }, run(({ date }: { date: string }) => api.getReading(date)));

  server.registerTool('create_reading', {
    title: 'Criar leitura',
    description: 'Agenda uma nova leitura para uma data. Falha se já existir leitura nessa data.',
    inputSchema: { date, ...readingFields },
    annotations: WRITE
  }, run((input: { date: string; passage: string; title?: string; description?: string; link?: string }) => api.createReading(input)));

  server.registerTool('update_reading', {
    title: 'Editar leitura',
    description: 'Altera uma leitura existente. Só os campos informados mudam. Use new_date para mover a leitura (e o áudio) para outra data.',
    inputSchema: {
      date,
      new_date: date.optional().describe('Nova data, se a leitura deve mudar de dia'),
      passage: readingFields.passage.optional(),
      title: readingFields.title,
      description: readingFields.description,
      link: readingFields.link
    },
    annotations: WRITE
  }, run(({ date, new_date, ...fields }: { date: string; new_date?: string; passage?: string; title?: string; description?: string; link?: string }) =>
    api.updateReading(date, { ...fields, date: new_date })));

  server.registerTool('delete_reading', {
    title: 'Excluir leitura',
    description: 'Exclui a leitura de uma data, junto com o áudio e o histórico de publicações dela. Não pode ser desfeito.',
    inputSchema: { date },
    annotations: DESTRUCTIVE
  }, run(({ date }: { date: string }) => api.deleteReading(date)));

  server.registerTool('import_readings', {
    title: 'Importar leituras',
    description: 'Importa várias leituras de uma vez. Datas que já têm leitura, ou itens inválidos, são ignorados.',
    inputSchema: {
      readings: z.array(z.object({ date, ...readingFields })).min(1).describe('Lista de leituras a importar')
    },
    annotations: WRITE
  }, run(({ readings }: { readings: { date: string; passage: string; title?: string; description?: string; link?: string }[] }) =>
    api.importReadings(readings)));

  server.registerTool('upload_audio', {
    title: 'Enviar áudio da leitura',
    description: 'Anexa (ou substitui) o áudio de uma leitura a partir de um arquivo local (mp3, m4a, ogg...). A API converte para nota de voz.',
    inputSchema: {
      date,
      file_path: z.string().min(1).describe('Caminho absoluto do arquivo de áudio nesta máquina')
    },
    annotations: WRITE
  }, run(({ date, file_path }: { date: string; file_path: string }) => api.uploadAudio(date, file_path)));

  server.registerTool('delete_audio', {
    title: 'Remover áudio da leitura',
    description: 'Remove o áudio anexado à leitura de uma data.',
    inputSchema: { date },
    annotations: DESTRUCTIVE
  }, run(({ date }: { date: string }) => api.deleteAudio(date)));

  server.registerTool('list_recipients', {
    title: 'Listar destinatários',
    description: 'Lista os grupos e contatos do WhatsApp que recebem o devocional, com seus IDs.',
    annotations: READ_ONLY
  }, run(() => api.listRecipients()));

  server.registerTool('create_recipient', {
    title: 'Adicionar destinatário',
    description: 'Cadastra um grupo ou contato do WhatsApp para receber o devocional diário.',
    inputSchema: {
      chat_id: z.string().min(1).describe('ID do chat no WhatsApp, ex.: 1203630...@g.us (grupo) ou 55119...@s.whatsapp.net (pessoa)'),
      name: z.string().min(1).describe('Nome de exibição'),
      type: recipientType
    },
    annotations: WRITE
  }, run(({ chat_id, name, type }: { chat_id: string; name: string; type: 'group' | 'person' }) =>
    api.createRecipient({ chatId: chat_id, name, type })));

  server.registerTool('update_recipient', {
    title: 'Editar destinatário',
    description: 'Altera um destinatário. Só os campos informados mudam.',
    inputSchema: {
      id: recipientId,
      chat_id: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      type: recipientType.optional()
    },
    annotations: WRITE
  }, run(({ id, chat_id, name, type }: { id: number; chat_id?: string; name?: string; type?: 'group' | 'person' }) =>
    api.updateRecipient(id, { chatId: chat_id, name, type })));

  server.registerTool('delete_recipient', {
    title: 'Remover destinatário',
    description: 'Remove um destinatário; ele deixa de receber o devocional.',
    inputSchema: { id: recipientId },
    annotations: DESTRUCTIVE
  }, run(({ id }: { id: number }) => api.deleteRecipient(id)));

  server.registerTool('send_reading', {
    title: 'Enviar leitura',
    description: 'Envia AGORA, pelo WhatsApp, a leitura de uma data aos destinatários escolhidos. Mensagem enviada não pode ser desfeita: confirme com o usuário antes.',
    inputSchema: {
      date,
      recipient_ids: z.array(recipientId).min(1).describe('IDs dos destinatários (veja list_recipients)')
    },
    annotations: SENDS_MESSAGE
  }, run(({ date, recipient_ids }: { date: string; recipient_ids: number[] }) => api.sendReading(date, recipient_ids)));

  server.registerTool('send_today_to_all', {
    title: 'Enviar devocional de hoje a todos',
    description: 'Dispara AGORA o devocional de hoje para TODOS os destinatários, como o envio automático faz. Não pode ser desfeito: confirme com o usuário antes.',
    annotations: SENDS_MESSAGE
  }, run(() => api.sendToday()));

  server.registerTool('whatsapp_status', {
    title: 'Conexão do WhatsApp',
    description: 'Mostra se o WhatsApp está conectado. Se não estiver e houver QR code, devolve a imagem para escanear. reconnect=true força uma nova conexão (derruba a sessão atual).',
    inputSchema: { reconnect: z.boolean().optional().describe('Forçar reconexão e gerar novo QR code') },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }, async ({ reconnect }: { reconnect?: boolean }): Promise<CallToolResult> => {
    try {
      const status = await api.whatsappStatus(reconnect ?? false);
      const content: CallToolResult['content'] = [{ type: 'text', text: JSON.stringify({ connected: status.connected, message: status.message }, null, 2) }];
      const qr = status.qr?.match(/^data:(image\/[a-z]+);base64,(.+)$/);
      if (qr) content.push({ type: 'image', mimeType: qr[1]!, data: qr[2]! });
      return { content };
    } catch (error) {
      return failure(error);
    }
  });

  server.registerTool('set_scheduler', {
    title: 'Ligar/desligar envio automático',
    description: 'Liga ou desliga o agendador que envia o devocional todo dia no horário configurado.',
    inputSchema: { running: z.boolean().describe('true liga, false desliga') },
    annotations: { ...WRITE, idempotentHint: true }
  }, run(async ({ running }: { running: boolean }) => {
    await (running ? api.startScheduler() : api.stopScheduler());
    return api.schedulerStatus();
  }));
};
