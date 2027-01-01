import { readFile } from 'fs/promises';
import path from 'path';
import type {
  ApiResponse,
  DevotionalAudio,
  DevotionalReading,
  HealthResponse,
  ImportResult,
  ManualSendResult,
  ReadingInput,
  Recipient,
  RecipientType,
  SchedulerStatus
} from '@devocional/shared';

export type ApiClientConfig = {
  baseUrl: string;
  token?: string;
  user?: string;
  password?: string;
  fetch?: typeof fetch;
};

export type RecipientInput = { chatId: string; name: string; type: RecipientType };

export type ReadingUpdate = Partial<ReadingInput>;

export type WhatsAppStatus = { connected: boolean; qr: string | null; message: string };

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

type RequestOptions = { method?: string; body?: unknown; auth?: boolean; form?: FormData };

const errorMessage = (payload: unknown, status: number): string => {
  if (payload && typeof payload === 'object') {
    const { error, message } = payload as { error?: unknown; message?: unknown };
    if (typeof error === 'string') return error;
    if (typeof message === 'string') return message;
  }
  return `A API respondeu com status ${status}`;
};

export class DevocionalApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private token: string | undefined;

  constructor(private readonly config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = config.fetch ?? fetch;
    this.token = config.token?.trim() || undefined;
  }

  public health() {
    return this.request<HealthResponse>('/health', { auth: false });
  }

  public schedulerStatus() {
    return this.request<SchedulerStatus>('/scheduler/status', { auth: false });
  }

  public startScheduler() {
    return this.request<ApiResponse>('/scheduler/start', { method: 'POST' });
  }

  public stopScheduler() {
    return this.request<ApiResponse>('/scheduler/stop', { method: 'POST' });
  }

  public whatsappStatus(reconnect = false) {
    return this.request<WhatsAppStatus>(reconnect ? '/qr?reconnect=true' : '/qr');
  }

  public async listReadings(range: { from?: string; to?: string } = {}) {
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    const query = params.size ? `?${params}` : '';
    const result = await this.request<{ data: DevotionalReading[] }>(`/readings${query}`, { auth: false });
    return result.data;
  }

  public async getReading(date: string) {
    const result = await this.request<ApiResponse<DevotionalReading>>(`/readings/${date}`, { auth: false });
    return result.data!;
  }

  public async createReading(input: ReadingInput) {
    const result = await this.request<ApiResponse<DevotionalReading>>('/readings', { method: 'POST', body: input });
    return result.data!;
  }

  public async updateReading(date: string, input: ReadingUpdate) {
    const current = await this.getReading(date);
    const merged = {
      date: input.date ?? current.date,
      passage: input.passage ?? current.passage,
      title: input.title ?? current.title,
      description: input.description ?? current.description,
      link: input.link ?? current.link
    };
    const result = await this.request<ApiResponse<DevotionalReading>>(`/readings/${date}`, { method: 'PUT', body: merged });
    return result.data!;
  }

  public async deleteReading(date: string) {
    await this.request<null>(`/readings/${date}`, { method: 'DELETE' });
  }

  public async importReadings(readings: ReadingInput[]) {
    return this.request<ImportResult>('/readings/import', { method: 'POST', body: readings });
  }

  public async uploadAudio(date: string, filePath: string) {
    const data = await readFile(filePath);
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(data)]), path.basename(filePath));
    const result = await this.request<ApiResponse<DevotionalAudio>>(`/readings/${date}/audio`, { method: 'PUT', form });
    return result.data!;
  }

  public async deleteAudio(date: string) {
    await this.request<ApiResponse>(`/readings/${date}/audio`, { method: 'DELETE' });
  }

  public async sendReading(date: string, recipientIds: number[]) {
    const result = await this.request<ApiResponse<ManualSendResult[]>>(`/readings/${date}/send`, {
      method: 'POST',
      body: { recipientIds }
    });
    return result.data!;
  }

  public sendToday() {
    return this.request<ApiResponse>('/send', { method: 'POST' });
  }

  public async listRecipients() {
    const result = await this.request<{ data: Recipient[] }>('/recipients');
    return result.data;
  }

  public getRecipient(id: number) {
    return this.request<Recipient>(`/recipients/${id}`);
  }

  public createRecipient(input: RecipientInput) {
    return this.request<Recipient>('/recipients', { method: 'POST', body: this.recipientPayload(input) });
  }

  public async updateRecipient(id: number, input: Partial<RecipientInput>) {
    const current = await this.getRecipient(id);
    const merged: RecipientInput = {
      chatId: input.chatId ?? current.chatId,
      name: input.name ?? current.name,
      type: input.type ?? current.type
    };
    return this.request<Recipient>(`/recipients/${id}`, { method: 'PUT', body: this.recipientPayload(merged) });
  }

  public async deleteRecipient(id: number) {
    await this.request<ApiResponse>(`/recipients/${id}`, { method: 'DELETE' });
  }

  private recipientPayload({ chatId, name, type }: RecipientInput) {
    return { chat_id: chatId, name, type };
  }

  private async request<T>(pathname: string, options: RequestOptions = {}): Promise<T> {
    const auth = options.auth ?? true;
    if (auth && !this.token) await this.login();
    let response = await this.send(pathname, options, auth);
    if (response.status === 401 && auth && this.canLogin()) {
      await this.login();
      response = await this.send(pathname, options, auth);
    }
    if (response.status === 204) return null as T;
    const text = await response.text();
    const payload: unknown = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, errorMessage(payload, response.status));
    return payload as T;
  }

  private async send(pathname: string, options: RequestOptions, auth: boolean) {
    const headers: Record<string, string> = {};
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    let body: BodyInit | undefined;
    if (options.form) body = options.form;
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    try {
      return await this.fetchImpl(`${this.baseUrl}${pathname}`, { method: options.method ?? 'GET', headers, body });
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`Não foi possível falar com a API em ${this.baseUrl} (${cause}). Confira se ela está rodando e o DEVOCIONAL_API_URL.`);
    }
  }

  private canLogin() {
    return Boolean(this.config.user && this.config.password);
  }

  private async login() {
    if (!this.canLogin()) {
      throw new ApiError(401, 'Sem credenciais: defina DEVOCIONAL_API_TOKEN ou DEVOCIONAL_ADMIN_USER e DEVOCIONAL_ADMIN_PASSWORD.');
    }
    const response = await this.fetchImpl(`${this.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: this.config.user, password: this.config.password })
    });
    const payload = (await response.json()) as { token?: string; error?: string };
    if (!response.ok || !payload.token) throw new ApiError(response.status, payload.error ?? 'Falha no login da API');
    this.token = payload.token;
  }
}
