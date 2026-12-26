import { TelegramMessage } from './types';
import { getFileDownloadUrl } from './telegram';

export const MAX_TELEGRAM_FILE_SIZE = 20 * 1024 * 1024;
export const DEFAULT_FILE_URL_TTL_SECONDS = 24 * 60 * 60;

const TELEGRAM_FILE_PATH_RE = /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/;
const HEX_SIG_RE = /^[a-f0-9]{64}$/;

export function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const len = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;

  for (let i = 0; i < len; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export function isValidTelegramFilePath(filePath: string): boolean {
  if (!filePath || filePath.includes('..') || !TELEGRAM_FILE_PATH_RE.test(filePath)) {
    return false;
  }
  return true;
}

export function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

async function computeHmacHex(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function signFilePath(
  filePath: string,
  secret: string,
  ttlSeconds = DEFAULT_FILE_URL_TTL_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<{ exp: number; sig: string }> {
  const exp = nowSeconds + ttlSeconds;
  const sig = await computeHmacHex(`${filePath}:${exp}`, secret);
  return { exp, sig };
}

export async function verifyFileSignature(
  filePath: string,
  expRaw: string | null,
  sigRaw: string | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!expRaw || !sigRaw || !/^\d+$/.test(expRaw)) return false;
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp < nowSeconds) return false;

  const sig = sigRaw.toLowerCase();
  if (!HEX_SIG_RE.test(sig)) return false;

  const expected = await computeHmacHex(`${filePath}:${exp}`, secret);
  return timingSafeEqual(sig, expected);
}

export interface ExtractedMedia {
  fileId: string;
  fileName?: string;
  fileSize?: number;
  kind: 'document' | 'photo' | 'audio' | 'video' | 'voice' | 'video_note' | 'sticker';
}

export function extractMedia(message: TelegramMessage): ExtractedMedia | null {
  if (message.document) {
    return {
      fileId: message.document.file_id,
      fileName: message.document.file_name,
      fileSize: message.document.file_size,
      kind: 'document',
    };
  }
  if (message.photo && message.photo.length > 0) {
    const largest = message.photo[message.photo.length - 1];
    return {
      fileId: largest.file_id,
      fileSize: largest.file_size,
      kind: 'photo',
    };
  }
  if (message.audio) {
    return {
      fileId: message.audio.file_id,
      fileName: message.audio.file_name || message.audio.title,
      fileSize: message.audio.file_size,
      kind: 'audio',
    };
  }
  if (message.video) {
    return {
      fileId: message.video.file_id,
      fileName: message.video.file_name,
      fileSize: message.video.file_size,
      kind: 'video',
    };
  }
  if (message.voice) {
    return {
      fileId: message.voice.file_id,
      fileSize: message.voice.file_size,
      kind: 'voice',
    };
  }
  if (message.video_note) {
    return {
      fileId: message.video_note.file_id,
      fileSize: message.video_note.file_size,
      kind: 'video_note',
    };
  }
  if (message.sticker) {
    return {
      fileId: message.sticker.file_id,
      fileSize: message.sticker.file_size,
      kind: 'sticker',
    };
  }
  return null;
}

export async function handleFileDownload(
  url: URL,
  token: string,
  signingSecret?: string
): Promise<Response> {
  let filePath = '';
  let customFileName =
    url.searchParams.get('name')?.trim() ||
    url.searchParams.get('filename')?.trim() ||
    '';

  try {
    if (url.searchParams.has('path')) {
      filePath = decodeURIComponent(url.searchParams.get('path') || '').trim();
    } else if (url.pathname.startsWith('/file/')) {
      const rawPath = url.pathname.slice('/file/'.length);
      const parts = rawPath.split('/').filter(Boolean);

      // Telegram file paths are `<category>/<file_identifier>`; trailing segments carry the display filename.
      if (parts.length >= 3) {
        filePath = `${decodeURIComponent(parts[0])}/${decodeURIComponent(parts[1])}`.trim();
        if (!customFileName) {
          customFileName = decodeURIComponent(parts.slice(2).join('/'));
        }
      } else {
        filePath = parts.map((part) => decodeURIComponent(part)).join('/').trim();
      }
    }
  } catch {
    return new Response('Invalid file path', { status: 400 });
  }

  if (!isValidTelegramFilePath(filePath)) {
    return new Response('Invalid file path', { status: 400 });
  }

  if (signingSecret) {
    const valid = await verifyFileSignature(
      filePath,
      url.searchParams.get('exp'),
      url.searchParams.get('sig'),
      signingSecret
    );
    if (!valid) {
      return new Response('Invalid or expired download link', { status: 403 });
    }
  }

  if (!token) {
    return new Response('Bot token not configured', { status: 500 });
  }

  try {
    const telegramUrl = getFileDownloadUrl(token, filePath);
    const response = await fetch(telegramUrl);

    if (!response.ok) {
      return new Response('Failed to retrieve file from Telegram', {
        status: response.status,
      });
    }

    const headers = new Headers();
    const contentType = response.headers.get('Content-Type');
    if (contentType) headers.set('Content-Type', contentType);

    const contentLength = response.headers.get('Content-Length');
    if (contentLength) headers.set('Content-Length', contentLength);

    headers.set('X-Content-Type-Options', 'nosniff');

    const fallbackFileName = filePath.split('/').pop() || 'file';
    const targetFileName = customFileName
      ? customFileName.split(/[/\\]/).pop() || fallbackFileName
      : fallbackFileName;

    const asciiFileName = targetFileName
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\r\n]/g, '_');
    const utf8FileName = encodeRfc5987(targetFileName);

    headers.set(
      'Content-Disposition',
      `attachment; filename="${asciiFileName}"; filename*=UTF-8''${utf8FileName}`
    );

    return new Response(response.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    console.error('Error proxying file download:', err instanceof Error ? err.message : String(err));
    return new Response('Internal error retrieving file', { status: 500 });
  }
}
