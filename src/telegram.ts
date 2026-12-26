import {
  TelegramApiResponse,
  TelegramBotCommand,
  TelegramFileResult,
  TelegramForceReply,
  TelegramInlineKeyboardMarkup,
  TelegramInlineQueryResultArticle,
  TelegramParseMode,
} from './types';

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

export interface SendMessageOptions {
  parseMode?: TelegramParseMode;
  replyMarkup?: TelegramInlineKeyboardMarkup | TelegramForceReply;
}

export function getTelegramApiUrl(
  token: string,
  methodName: string,
  params?: Record<string, string | number | boolean | null | undefined>
): string {
  const url = new URL(`https://api.telegram.org/bot${token}/${methodName}`);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function splitMessage(text: string, maxLength = TELEGRAM_MAX_MESSAGE_LENGTH): string[] {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf('\n\n', maxLength);
    if (splitAt <= 0) splitAt = remaining.lastIndexOf('\n', maxLength);
    if (splitAt <= 0) splitAt = remaining.lastIndexOf(' ', maxLength);
    if (splitAt <= 0) splitAt = maxLength;

    chunks.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

function truncateForEdit(text: string, maxLength = TELEGRAM_MAX_MESSAGE_LENGTH): string {
  if (text.length <= maxLength) return text;
  const suffix = '\n…';
  return `${text.slice(0, maxLength - suffix.length).trimEnd()}${suffix}`;
}

function isMessageNotModified(res: TelegramApiResponse): boolean {
  return (
    !res.ok &&
    res.error_code === 400 &&
    typeof res.description === 'string' &&
    res.description.toLowerCase().includes('message is not modified')
  );
}

async function postTelegramJson<T = unknown>(
  token: string,
  methodName: string,
  body: Record<string, unknown>
): Promise<TelegramApiResponse<T>> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${methodName}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as TelegramApiResponse<T>;
}

export async function sendMessage(
  token: string,
  chatId: number,
  text: string,
  options: SendMessageOptions = {}
): Promise<TelegramApiResponse> {
  const chunks = splitMessage(text);
  let lastResponse: TelegramApiResponse = { ok: false, description: 'Empty message' };

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: chunks[i],
    };
    if (options.parseMode) body.parse_mode = options.parseMode;
    if (isLast && options.replyMarkup) body.reply_markup = options.replyMarkup;

    lastResponse = await postTelegramJson(token, 'sendMessage', body);
  }

  return lastResponse;
}

// Uses POST so long Unicode sloks never hit URL length limits.
export async function sendPlainText(
  token: string,
  chatId: number,
  text: string,
  parseMode?: TelegramParseMode
): Promise<TelegramApiResponse> {
  return sendMessage(token, chatId, text, { parseMode });
}

export async function sendMessageWithMarkup(
  token: string,
  chatId: number,
  text: string,
  replyMarkup: TelegramInlineKeyboardMarkup | TelegramForceReply,
  parseMode?: TelegramParseMode
): Promise<TelegramApiResponse> {
  return sendMessage(token, chatId, text, { replyMarkup, parseMode });
}

export async function editMessageText(
  token: string,
  chatId: number,
  messageId: number,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup,
  parseMode?: TelegramParseMode
): Promise<TelegramApiResponse> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text: truncateForEdit(text),
  };
  if (replyMarkup) body.reply_markup = replyMarkup;
  if (parseMode) body.parse_mode = parseMode;

  const res = await postTelegramJson(token, 'editMessageText', body);
  // Telegram returns 400 when a user taps a button rendering identical text and markup.
  if (isMessageNotModified(res)) {
    return { ok: true };
  }
  return res;
}

export async function answerCallbackQuery(
  token: string,
  callbackQueryId: string,
  text?: string
): Promise<TelegramApiResponse> {
  const body: Record<string, unknown> = { callback_query_id: callbackQueryId };
  if (text) body.text = text;
  return postTelegramJson(token, 'answerCallbackQuery', body);
}

export async function answerInlineQuery(
  token: string,
  inlineQueryId: string,
  results: TelegramInlineQueryResultArticle[],
  cacheTime = 300
): Promise<TelegramApiResponse> {
  return postTelegramJson(token, 'answerInlineQuery', {
    inline_query_id: inlineQueryId,
    results,
    cache_time: cacheTime,
  });
}

export async function setMyCommands(
  token: string,
  commands: TelegramBotCommand[]
): Promise<TelegramApiResponse> {
  return postTelegramJson(token, 'setMyCommands', { commands });
}

export async function getFile(
  token: string,
  fileId: string
): Promise<TelegramApiResponse<TelegramFileResult>> {
  const url = getTelegramApiUrl(token, 'getFile', { file_id: fileId });
  const res = await fetch(url);
  return (await res.json()) as TelegramApiResponse<TelegramFileResult>;
}

// Upstream URL embeds the bot token; never expose it to users.
export function getFileDownloadUrl(token: string, filePath: string): string {
  const encodedPath = filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `https://api.telegram.org/file/bot${token}/${encodedPath}`;
}

export function getProxyFileDownloadUrl(
  baseUrl: string,
  filePath: string,
  fileName?: string,
  signature?: { exp: number; sig: string }
): string {
  const cleanBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
  const cleanPath = filePath.replace(/^\/+/, '');
  const prefix = cleanBase ? `${cleanBase}/file/${cleanPath}` : `/file/${cleanPath}`;
  const pathUrl = fileName ? `${prefix}/${encodeURIComponent(fileName.trim())}` : prefix;

  if (!signature) return pathUrl;
  return `${pathUrl}?exp=${encodeURIComponent(String(signature.exp))}&sig=${encodeURIComponent(signature.sig)}`;
}

export async function setWebhook(
  token: string,
  webhookUrl: string,
  secretToken?: string
): Promise<TelegramApiResponse> {
  const body: Record<string, unknown> = { url: webhookUrl };
  if (secretToken) body.secret_token = secretToken;
  return postTelegramJson(token, 'setWebhook', body);
}

export async function deleteWebhook(
  token: string,
  dropPendingUpdates = false
): Promise<TelegramApiResponse> {
  return postTelegramJson(token, 'deleteWebhook', {
    drop_pending_updates: dropPendingUpdates,
  });
}
