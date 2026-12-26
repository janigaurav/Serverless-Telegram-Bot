import { Env, TelegramBotCommand, TelegramUpdate } from './types';
import { deleteWebhook, setMyCommands, setWebhook } from './telegram';
import { handleFileDownload, timingSafeEqual } from './proxy';
import { onUpdate } from './handlers';

const WEBHOOK_PATH = '/';

export const BOT_COMMANDS: TelegramBotCommand[] = [
  { command: 'getslok', description: 'Browse chapters or fetch a specific slok' },
  { command: 'randomslok', description: 'Fetch a random Bhagavad Gita slok' },
  { command: 'help', description: 'Show usage guide' },
  { command: 'start', description: 'Start the bot' },
];

export function getBotToken(env?: Env): string {
  return env?.TOKEN || '';
}

export function getWebhookSecret(env?: Env): string {
  return env?.SECRET || '';
}

export function getAdminSecret(env?: Env): string {
  return env?.ADMIN_SECRET || env?.SECRET || '';
}

export function getWorkerBaseUrl(url: URL, env?: Env): string {
  if (env?.WORKER_URL) {
    return env.WORKER_URL.replace(/\/+$/, '');
  }
  const protocol =
    url.host.includes('localhost') || url.host.includes('127.0.0.1')
      ? url.protocol
      : 'https:';
  return `${protocol}//${url.host}`;
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(body, null, 2), { status, headers });
}

function isAuthorizedAdmin(request: Request, expectedSecret: string): boolean {
  const authHeader = request.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    return timingSafeEqual(bearer, expectedSecret);
  }
  const adminHeader = request.headers.get('X-Admin-Secret');
  if (adminHeader) {
    return timingSafeEqual(adminHeader.trim(), expectedSecret);
  }
  return false;
}

export async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const token = getBotToken(env);
  const secret = getWebhookSecret(env);
  const adminSecret = getAdminSecret(env);
  const workerBaseUrl = getWorkerBaseUrl(url, env);

  if (url.pathname === WEBHOOK_PATH) {
    if (request.method === 'GET') {
      return jsonResponse({ ok: true, status: 'running' });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, POST' },
      });
    }
    return handleWebhook(request, token, secret, ctx, workerBaseUrl);
  }

  if (url.pathname === '/registerWebhook') {
    return registerWebhook(request, url, token, secret, adminSecret, workerBaseUrl, WEBHOOK_PATH);
  }

  if (url.pathname === '/unRegisterWebhook') {
    return unRegisterWebhook(request, token, adminSecret);
  }

  if (url.pathname.startsWith('/file/') || url.pathname === '/file') {
    if (request.method !== 'GET') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET' },
      });
    }
    return handleFileDownload(url, token, secret || undefined);
  }

  return new Response('No handler for this request', { status: 404 });
}

export async function handleWebhook(
  request: Request,
  token: string,
  secret: string,
  ctx: ExecutionContext,
  workerBaseUrl?: string
): Promise<Response> {
  if (!secret) {
    return new Response('Webhook secret not configured', { status: 500 });
  }

  const receivedSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!timingSafeEqual(receivedSecret, secret)) {
    return new Response('Unauthorized', { status: 403 });
  }

  try {
    const update = (await request.json()) as TelegramUpdate;
    ctx.waitUntil(onUpdate(update, token, workerBaseUrl, secret));
    return new Response('Ok', { status: 200 });
  } catch (err) {
    console.error('Error parsing update:', err instanceof Error ? err.message : String(err));
    return new Response('Bad Request', { status: 400 });
  }
}

export async function registerWebhook(
  request: Request,
  requestUrl: URL,
  token: string,
  secret: string,
  adminSecret: string,
  workerBaseUrl?: string,
  suffix = WEBHOOK_PATH
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST' },
    });
  }
  if (!adminSecret) {
    return jsonResponse({ ok: false, error: 'ADMIN_SECRET or SECRET is not configured.' }, 500);
  }
  if (!isAuthorizedAdmin(request, adminSecret)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 403);
  }
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'TOKEN is missing. Set it with "wrangler secret put TOKEN".' },
      400
    );
  }
  if (!secret) {
    return jsonResponse(
      { ok: false, error: 'SECRET is missing. Set it with "wrangler secret put SECRET".' },
      400
    );
  }

  const baseUrl = workerBaseUrl || getWorkerBaseUrl(requestUrl);
  const webhookUrl = `${baseUrl}${suffix}`;
  const [webhookRes, commandsRes] = await Promise.all([
    setWebhook(token, webhookUrl, secret),
    setMyCommands(token, BOT_COMMANDS),
  ]);

  const ok = webhookRes.ok && commandsRes.ok;
  return jsonResponse({ ok, webhook: webhookRes, commands: commandsRes }, ok ? 200 : 400);
}

export async function unRegisterWebhook(
  request: Request,
  token: string,
  adminSecret: string
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'POST' },
    });
  }
  if (!adminSecret) {
    return jsonResponse({ ok: false, error: 'ADMIN_SECRET or SECRET is not configured.' }, 500);
  }
  if (!isAuthorizedAdmin(request, adminSecret)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 403);
  }
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'TOKEN is missing. Set it with "wrangler secret put TOKEN".' },
      400
    );
  }

  const res = await deleteWebhook(token);
  return jsonResponse(res, res.ok ? 200 : 400);
}

export default {
  async fetch(
    request: Request,
    env: Env = {},
    ctx: ExecutionContext
  ): Promise<Response> {
    return handleRequest(request, env, ctx);
  },
};
